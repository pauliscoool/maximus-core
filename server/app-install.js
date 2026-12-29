// The Update now button. While the dashboard keeps running it downloads the newest version and its packages into
// .update/; then scripts/apply-update.mjs stops the dashboard, swaps the files, starts it again, and puts the old
// version back if the new one does not answer.
import fs from 'fs';
import path from 'path';
import { spawn, execFileSync } from 'child_process';
import { appRoot, IS_WINDOWS } from './platform.js';

const REPO = 'pauliscoool/maximus-core';
const STALE_MS = 3 * 60_000;
const workDir = (root) => path.join(root, '.update');
const statusFile = (root) => path.join(workDir(root), 'status.json');

export function readInstall(root = appRoot(), now = Date.now()) {
  let status;
  try { status = JSON.parse(fs.readFileSync(statusFile(root), 'utf8')); } catch { return { state: 'idle' }; }
  // Whoever was writing it is gone: the computer was switched off, or the dashboard was stopped.
  if (status.state === 'running' && now - status.at > STALE_MS) {
    return { ...status, state: 'failed', error: 'The update was interrupted. Try again.' };
  }
  return status;
}

export function writeInstall(root, status) {
  fs.mkdirSync(workDir(root), { recursive: true });
  const temp = `${statusFile(root)}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ ...status, at: Date.now() }));
  fs.renameSync(temp, statusFile(root));
}

// Node's own folder comes first, so npm is the one that belongs to the Node.js running the dashboard.
const env = () => {
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  return { ...process.env, [key]: path.dirname(process.execPath) + path.delimiter + (process.env[key] || '') };
};

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, env: env(), ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { output = (output + d).slice(-4000); });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 0) return resolve(output);
      console.warn(`[update] ${command} ${args.join(' ')} failed:\n${output}`);
      reject(new Error(`${command} stopped with an error. Details are in the server log.`));
    });
  });
}

const git = (root, ...args) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim();

/** Git installs move forward with git, so they stay a normal clone. Refuses rather than losing someone's own changes. */
export function prepareGit(root, sha, remote = `https://github.com/${REPO}.git`) {
  const changed = git(root, 'status', '--porcelain', '--untracked-files=no');
  if (changed) {
    const files = changed.split('\n').map((l) => l.trim().replace(/^\S+\s+/, '')).slice(0, 5).join(', ');
    throw new Error(`These files were changed by hand, so updating would lose that: ${files}. Commit or undo the changes first.`);
  }
  git(root, 'fetch', '--quiet', remote, 'main');
  try { git(root, 'merge-base', '--is-ancestor', 'HEAD', sha); } catch {
    throw new Error("This copy has commits of its own, so it can't update by itself. Merge the main branch by hand.");
  }
}

async function latest() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'maximus-core' }, signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}. Try again later.`);
  return (await res.json()).sha;
}

async function download(sha, file) {
  const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/${sha}`, { signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`The download failed (${res.status}). Try again later.`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

function serviceManager() {
  if (process.env.XPC_SERVICE_NAME === 'dev.maximus.core') return 'launchd';
  if (process.platform !== 'linux') return 'none';
  try {
    const pid = execFileSync('systemctl', ['--user', 'show', '-p', 'MainPID', '--value', 'maximus-core.service'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return Number(pid) === process.pid ? 'systemd' : 'none';
  } catch { return 'none'; }
}

export async function install({ root = appRoot(), port, getLatest = latest, getArchive = download, remote } = {}) {
  let status = { state: 'running', percent: 2, step: 'Looking for the newest version' };
  const say = (percent, step) => { status = { ...status, percent, step }; writeInstall(root, status); };
  say(status.percent, status.step);
  // Installing packages gives no numbers, so the bar creeps towards the end of that step; this also shows it is alive.
  const alive = setInterval(() => say(status.creep ? Math.min(82, status.percent + 1) : status.percent, status.step), 2000);
  try {
    const work = workDir(root);
    const stage = path.join(work, 'new');
    for (const old of ['new', 'old', 'old_modules']) fs.rmSync(path.join(work, old), { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });

    const sha = await getLatest();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('GitHub sent an answer that makes no sense. Try again later.');
    const isGit = fs.existsSync(path.join(root, '.git'));
    if (isGit) prepareGit(root, sha, remote);

    say(12, 'Downloading');
    const archive = path.join(work, 'new.tar.gz');
    await getArchive(sha, archive);
    say(25, 'Unpacking');
    // Windows has its own tar; one from Git would read C: as a computer name.
    const tar = IS_WINDOWS ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    await run(tar, ['-xzf', archive, '-C', stage, '--strip-components=1']);
    fs.rmSync(archive);
    if (fs.readFileSync(path.join(stage, 'build-commit.txt'), 'utf8').trim() !== sha || !fs.existsSync(path.join(stage, 'server', 'index.js'))) {
      throw new Error('The download is incomplete. Try again.');
    }

    const lock = (dir) => fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8').replace(/\r\n/g, '\n');
    // The version number is in the lock file too; only a change in the packages themselves needs a new set.
    const packages = (dir) => { const { packages: p } = JSON.parse(lock(dir)); delete p[''].version; return JSON.stringify(p); };
    const newModules = packages(stage) !== packages(root);
    if (newModules) {
      status.creep = true;
      say(30, 'Installing packages');
      await run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: stage, shell: IS_WINDOWS });
      status.creep = false;
      if (process.platform === 'darwin') {
        const prebuilds = path.join(stage, 'node_modules', 'node-pty', 'prebuilds');
        for (const d of fs.readdirSync(prebuilds)) if (d.startsWith('darwin')) fs.chmodSync(path.join(prebuilds, d, 'spawn-helper'), 0o755);
      }
    }

    say(85, 'Restarting');
    const manager = serviceManager();
    const job = path.join(work, 'job.json');
    fs.writeFileSync(job, JSON.stringify({ root, port, sha, isGit, newModules, manager, pid: process.pid }));
    const helper = [process.execPath, path.join(root, 'scripts', 'apply-update.mjs'), job];
    if (manager === 'systemd') {
      // Outside the dashboard's own service, or stopping the service would stop the update too.
      await run('systemd-run', ['--user', '--collect', '--quiet', `--unit=maximus-core-update-${Date.now()}`, ...helper]);
    } else {
      spawn(helper[0], helper.slice(1), { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env: env() }).unref();
    }
  } catch (err) {
    writeInstall(root, { state: 'failed', error: err.message });
  } finally {
    clearInterval(alive);
  }
}

export function attachInstallRoutes(app) {
  app.get('/api/app-updates/install', (req, res) => res.json(readInstall()));
  app.post('/api/app-updates/install', (req, res) => {
    if (readInstall().state !== 'running') {
      writeInstall(appRoot(), { state: 'running', percent: 1, step: 'Starting' });
      install({ port: req.socket.localPort });
    }
    res.status(202).json(readInstall());
  });
}
