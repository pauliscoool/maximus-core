// Updates pretend installs for real: a ZIP copy, a git clone, a new version that won't start (the old one must come
// back) and a copy changed by hand (must be refused). Run: node scripts/test-app-install.mjs
import fs from 'fs';
import os from 'os';
import net from 'net';
import path from 'path';
import assert from 'assert/strict';
import { spawn, execFileSync } from 'child_process';

const here = path.resolve(import.meta.dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'install-test-'));
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
const write = (dir, files) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
};
// A tiny app with the real updater inside. `dep` changes the packages, so node_modules has to be replaced as well.
const app = (version, { sha = '', broken = false, dep = '1.0.0' } = {}) => ({
  'package.json': JSON.stringify({ name: 'app', version, type: 'module', dependencies: { dep: 'file:dep' } }),
  'package-lock.json': JSON.stringify({ name: 'app', version, lockfileVersion: 3, requires: true, packages: {
    '': { name: 'app', version, dependencies: { dep: 'file:dep' } }, dep: { version: dep }, 'node_modules/dep': { resolved: 'dep', link: true } } }),
  'dep/package.json': JSON.stringify({ name: 'dep', version: dep }),
  '.gitignore': 'node_modules/\n.update/\nserver.log\nserver.pid\ndata.txt\n',
  'build-commit.txt': sha,
  'scripts/write-env.mjs': '',
  'scripts/apply-update.mjs': fs.readFileSync(path.join(here, 'scripts/apply-update.mjs')),
  'server/platform.js': fs.readFileSync(path.join(here, 'server/platform.js')),
  'server/app-install.js': fs.readFileSync(path.join(here, 'server/app-install.js')),
  'server/index.js': broken ? 'process.exit(1)' : `
    import http from 'http'; import fs from 'fs'; import { install, readInstall } from './app-install.js';
    const test = JSON.parse(fs.readFileSync(new URL('../data.txt', import.meta.url)));
    http.createServer((req, res) => {
      if (req.url === '/go') install({ port: test.port, remote: test.remote, getLatest: async () => test.sha, getArchive: async (s, f) => fs.copyFileSync(test.archive, f) });
      res.end(JSON.stringify({ ok: true, version: '${version}', install: readInstall() }));
    }).listen(test.port);`,
});
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

const hasGit = (() => { try { git(temp, '--version'); return true; } catch { return false; } })();
if (!hasGit) console.log('no git here: skipping the clone cases');

async function update(name, { useGit = false, broken = false, dep = '1.0.0', edit = false }) {
  const root = path.join(temp, name);
  const next = path.join(temp, `${name}-next`);
  let sha = 'b'.repeat(40);
  write(root, app('1', { sha: 'a'.repeat(40) }));
  if (useGit) {
    git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-qm', '1');
    git(temp, 'clone', '-q', root, next);
    write(next, app('2', { broken, dep })); git(next, 'commit', '-qam', '2');
    sha = git(next, 'rev-parse', 'HEAD');
    write(next, { 'build-commit.txt': sha }); // GitHub stamps this into its archives
  } else write(next, app('2', { sha, broken, dep }));
  execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: root, stdio: 'ignore', shell: process.platform === 'win32' });
  fs.writeFileSync(path.join(root, 'node_modules', 'from'), 'old');
  const archive = path.join(temp, `${name}.tar.gz`);
  execFileSync(tar, ['-czf', archive, '--exclude=.git', '-C', temp, `${name}-next`]);
  const port = await freePort();
  write(root, { 'data.txt': JSON.stringify({ port, sha, archive, remote: next }) });
  if (edit) fs.appendFileSync(path.join(root, 'server/platform.js'), '\n// mine\n');

  const ask = async (url = '/') => (await fetch(`http://localhost:${port}${url}`)).json();
  const first = spawn(process.execPath, ['server/index.js'], { cwd: root, stdio: 'ignore', detached: true });
  first.unref();
  const until = async (ok) => {
    for (let i = 0; i < 600; i++) {
      const got = await ask().catch(() => null);
      if (got && ok(got)) return got;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`${name}: no result. ${fs.readFileSync(path.join(root, '.update/update.log'), 'utf8')}`);
  };
  await until(() => true);
  await ask('/go');
  const end = await until((s) => ['done', 'failed'].includes(s.install.state));
  const files = { ...end, root, sha, modules: fs.existsSync(path.join(root, 'node_modules/from')) ? 'old' : 'new' };
  const pid = path.join(root, 'server.pid');
  process.kill(fs.existsSync(pid) ? Number(fs.readFileSync(pid, 'utf8')) : first.pid); // an update that never started leaves the first one
  return files;
}

const [zip, zipModules, clone, broken, edited] = await Promise.all([
  update('zip', {}),
  update('zip-modules', { dep: '2.0.0' }),
  hasGit && update('clone', { useGit: true, dep: '2.0.0' }),
  update('broken', { broken: true, dep: '2.0.0' }),
  hasGit && update('edited', { useGit: true, edit: true }),
]);
for (const [name, r] of Object.entries({ zip, zipModules, ...(clone && { clone }) })) {
  assert.equal(r.install.state, 'done', `${name}: ${r.install.error}`);
  assert.equal(r.version, '2', `${name} runs the new version`);
}
assert.equal(zip.modules, 'old', 'unchanged packages are not downloaded again');
assert.equal(zipModules.modules, 'new', 'changed packages are replaced');
if (clone) {
  assert.equal(git(clone.root, 'rev-parse', 'HEAD'), clone.sha, 'a clone moves to the new commit');
  assert.equal(git(clone.root, 'status', '--porcelain'), '', 'and stays clean');
}
assert.ok(fs.existsSync(path.join(zip.root, 'data.txt')), 'data is kept');

assert.equal(broken.install.state, 'failed');
assert.equal(broken.version, '1', 'a version that does not start is replaced by the old one');
assert.equal(broken.modules, 'old', 'with its own packages');

if (edited) {
  assert.equal(edited.install.state, 'failed');
  assert.match(edited.install.error, /platform\.js/, "someone's own changes are named and left alone");
  assert.match(fs.readFileSync(path.join(edited.root, 'server/platform.js'), 'utf8'), /mine/);
}
fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
console.log('PASS one-click update');
process.exit(0);
