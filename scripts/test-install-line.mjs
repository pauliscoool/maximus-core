// The install line from the README, run on a computer that already has a copy: it must bring that copy up to date
// wherever it is, keep the data, and never throw away the owner's own changes. GitHub is a folder here.
// Run: node scripts/test-install-line.mjs (Linux and macOS)
import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert/strict';
import { spawnSync, execFileSync } from 'child_process';
import { findUpdates } from '../server/app-updates.js';

if (process.platform === 'win32') { console.log('install.sh is not for Windows: skipped'); process.exit(0); }
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'install-line-'));
const script = fs.readFileSync(path.resolve(import.meta.dirname, '../install.sh'));
const write = (dir, files) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
};
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' }).trim();
const app = (version) => ({ version, 'scripts/write-env.mjs': '', 'install.sh': 'echo "installer of $(cat "$(dirname "$0")/version")"', '.gitignore': '.env\n*.db\n' });
const data = { '.env': 'PORT=4000', 'data.db': 'chats' };
const commit = (dir, version) => { write(dir, app(version)); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', version); };

const github = path.join(temp, 'github');
fs.mkdirSync(github);
git(github, 'init', '-q', '-b', 'main');
commit(github, 'first'); commit(github, 'newest');
const archive = path.join(temp, 'main.tar.gz');
git(github, 'archive', '--prefix=maximus-core-main/', '-o', archive, 'main');
const bin = path.join(temp, 'bin');
write(bin, { curl: '#!/bin/sh\ncp "$ARCHIVE" "$4"\n' }); // curl -fsSL <url> -o <file>
fs.chmodSync(path.join(bin, 'curl'), 0o755);
write(temp, { gitconfig: `[url "${github}"]\n\tinsteadOf = https://github.com/pauliscoool/maximus-core\n`, 'broken.tar.gz': fs.readFileSync(archive).subarray(0, 200) });

// Each case is its own computer: `make` puts a copy on it, `folder` is where, `service` whether setup registered it.
function run(name, { make, folder = 'maximus-core', service = false, download = archive } = {}) {
  const home = path.join(temp, name);
  const dir = path.join(home, folder);
  fs.mkdirSync(home);
  if (make) { make(dir); write(dir, data); }
  if (service) write(home, { '.config/systemd/user/maximus-core.service': `[Service]\nWorkingDirectory=${dir}\n` });
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, ARCHIVE: download, GIT_CONFIG_GLOBAL: path.join(temp, 'gitconfig') };
  delete env.MAXIMUS_DIR;
  const { status, stdout, stderr } = spawnSync('bash', { cwd: home, input: script, env, encoding: 'utf8' });
  if (make) for (const [file, text] of Object.entries(data)) assert.equal(read(dir, file), text, `${name}: ${file} changed`);
  return { status, out: stdout + stderr, dir, home };
}
const updated = (r, name) => {
  assert.equal(r.status, 0, `${name}: ${r.out}`);
  assert.equal(read(r.dir, 'version'), 'newest', name);
  assert.match(r.out, /installer of newest/, name);
};
const refused = (r, name, why, version) => {
  assert.notEqual(r.status, 0, name);
  assert.match(r.out, why, name);
  assert.equal(read(r.dir, 'version'), version, name);
};
const zip = (dir) => write(dir, app('old'));
const clone = (dir) => git(temp, 'clone', '-q', github, dir);

updated(run('fresh'), 'fresh');
updated(run('zip', { make: zip }), 'zip');
const moved = run('zip in another folder', { make: zip, folder: 'My apps/dashboard', service: true });
updated(moved, 'zip in another folder');
assert.ok(!fs.existsSync(path.join(moved.home, 'maximus-core')), 'a second copy was made');

updated(run('clone', { make: (dir) => { clone(dir); git(dir, 'reset', '-q', '--hard', 'HEAD~1'); } }), 'clone');
// A copy whose history GitHub no longer has.
const lost = run('lost clone', { make: (dir) => { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q', '-b', 'main'); commit(dir, 'old'); } });
updated(lost, 'lost clone');
assert.equal(git(lost.dir, 'rev-parse', 'HEAD'), git(github, 'rev-parse', 'main'));
assert.equal(git(lost.dir, 'status', '--porcelain'), '');
assert.equal(git(lost.dir, 'show', `${git(lost.dir, 'branch', '--list', 'before-update-*').trim()}:version`), 'old');

refused(run('own commits', { make: (dir) => { clone(dir); commit(dir, 'mine'); } }), 'own commits', /commits of its own/, 'mine');
refused(run('changed by hand', { make: (dir) => { clone(dir); write(dir, { version: 'mine' }); } }), 'changed by hand', /changed by hand[^]*version/, 'mine');
refused(run('broken download', { make: zip, download: path.join(temp, 'broken.tar.gz') }), 'broken download', /download failed/, 'old');

await assert.rejects(findUpdates('a'.repeat(40), async () => ({ status: 404, ok: false })), /install line from the README/);

fs.rmSync(temp, { recursive: true, force: true });
console.log('install line: ok');
