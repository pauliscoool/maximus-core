// Second half of the Update now button (server/app-install.js). Runs on its own while the dashboard is stopped:
// swaps in the new version, starts it, and puts the old one back if the new one does not answer.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn, execFileSync } from 'child_process';

const { root, port, sha, isGit, newModules, manager, pid } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const work = path.join(root, '.update');
const stage = path.join(work, 'new');
const old = path.join(work, 'old');
const windows = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (text) => fs.appendFileSync(path.join(work, 'update.log'), `${new Date().toISOString()} ${text}\n`);
const say = (status) => {
  log(JSON.stringify(status));
  fs.writeFileSync(path.join(work, 'status.json.tmp'), JSON.stringify({ ...status, at: Date.now() }));
  fs.renameSync(path.join(work, 'status.json.tmp'), path.join(work, 'status.json'));
};
const plist = path.join(os.homedir(), 'Library/LaunchAgents/dev.maximus.core.plist');
const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
const alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };

let server = pid;
async function stop() {
  if (manager === 'systemd') run('systemctl', '--user', 'stop', 'maximus-core.service');
  else if (manager === 'launchd') run('launchctl', 'unload', plist);
  else {
    try { process.kill(server); } catch {}
    for (let i = 0; i < 50 && alive(server); i++) await sleep(200);
    try { process.kill(server, 'SIGKILL'); } catch {}
  }
  await sleep(1000); // native/bin's program ends with the server; a running program can't be replaced
  // Windows can't replace files in use, and open terminals use the packages.
  if (windows && newModules) {
    const script = `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*${root.replace(/'/g, "''")}\\server\\terminal-daemon.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`;
    try { run('powershell', '-NoProfile', '-Command', script); } catch (err) { log(`closing terminals: ${err.message}`); }
  }
}

function start() {
  if (manager === 'systemd') return run('systemctl', '--user', 'start', 'maximus-core.service');
  if (manager === 'launchd') return run('launchctl', 'load', plist);
  const out = fs.openSync(path.join(root, 'server.log'), 'a');
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
  child.on('error', (err) => log(err.message));
  child.unref();
  server = child.pid;
  fs.writeFileSync(path.join(root, 'server.pid'), `${server}\n`);
}

async function answers() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://localhost:${port}/api/ready`, { signal: AbortSignal.timeout(3000) });
      if (res.ok && (await res.json()).ok) return true;
    } catch {}
    if (manager === 'none' && !alive(server)) return false; // it stopped by itself
    await sleep(1000);
  }
  return false;
}

// Antivirus and closing programs hold files for a moment on Windows.
async function move(from, to) {
  for (let tries = 0; ; tries++) {
    try { return fs.renameSync(from, to); } catch (err) {
      if (tries >= 40 || !['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'].includes(err.code)) throw err;
      await sleep(500);
    }
  }
}

const undo = [];
async function swap() {
  if (newModules) {
    const modules = path.join(root, 'node_modules');
    const kept = path.join(work, 'old_modules');
    await move(modules, kept);
    undo.push(async () => {
      if (fs.existsSync(modules)) await move(modules, path.join(work, `failed_modules_${Date.now()}`));
      await move(kept, modules);
    });
    await move(path.join(stage, 'node_modules'), modules);
  }
  if (isGit) {
    const before = run('git', 'rev-parse', 'HEAD');
    undo.push(() => run('git', 'reset', '--keep', before));
    run('git', 'merge', '--ff-only', '--quiet', sha);
    return;
  }
  // shortcut: files a new version no longer has stay behind in ZIP copies; delete them here if one ever gets in the way.
  const files = fs.readdirSync(stage, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.relative(stage, path.join(e.parentPath, e.name))).filter((f) => !f.startsWith('node_modules'));
  undo.push(() => {
    for (const f of files) {
      if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(root, f));
      else fs.rmSync(path.join(root, f), { force: true });
    }
  });
  // Every old file is saved before the first one is replaced.
  for (const f of files) {
    if (!fs.existsSync(path.join(root, f))) continue;
    fs.mkdirSync(path.dirname(path.join(old, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(old, f));
  }
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.copyFileSync(path.join(stage, f), path.join(root, f));
  }
}

try {
  await sleep(1500); // lets the page read "Restarting" first
  await stop();
  say({ state: 'running', percent: 90, step: 'Putting the new version in place' });
  await swap();
  run(process.execPath, 'scripts/write-env.mjs');
  say({ state: 'running', percent: 95, step: 'Starting the new version' });
  start();
  if (!await answers()) throw new Error('the new version did not start');
  say({ state: 'done', percent: 100, sha });
} catch (err) {
  log(err.stack);
  say({ state: 'running', percent: 95, step: 'Something went wrong, putting the old version back' });
  let failure = `The update did not work (${err.message.split('\n')[0]}). You are back on the version you had.`;
  try {
    await stop();
    for (const step of undo.reverse()) await step();
  } catch (undoError) {
    log(undoError.stack);
    failure = 'The update did not work and the old version could not be put back. Run the installer again; your data is safe.';
  }
  try { start(); } catch (startError) { log(startError.stack); }
  await answers();
  say({ state: 'failed', error: failure });
}
for (const name of fs.readdirSync(work)) {
  if (!['status.json', 'update.log'].includes(name)) {
    try { fs.rmSync(path.join(work, name), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch (err) { log(err.message); }
  }
}
