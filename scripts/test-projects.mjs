// The Projects page's server side: real files, runs, Git and searches in a home folder made for this test.
// node scripts/test-projects.mjs   (the page itself: test-projects-page.mjs)
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-')), at = (...p) => path.join(dir, ...p);
fs.mkdirSync(at('data')); fs.mkdirSync(at('home'));
Object.assign(process.env, { HOME: at('home'), USERPROFILE: at('home'), ASSISTANT_DATA_DIR: at('data'), ALLOWED_ROOTS: at('home'), SECRET_KEY_OF_THE_DASHBOARD: 'hush' });
const express = (await import('express')).default, { WebSocket } = await import('ws');
const { attachProjects } = await import('../server/projects/index.js');
const { findPorts, findProblems, npmName } = await import('../server/projects/fixes.js');

// ── What went wrong ──
const ctx = { own: (f) => (/^(src\/|main|app)/.test(f.replace(/^\.\//, '')) ? f.replace(/^\.\//, '') : null), listed: ['vite'], manager: 'npm', toolName: (t) => t };
const first = (text) => findProblems(text, ctx).at(0);
assert.deepEqual(first("Error: Cannot find module 'left-pad'\nRequire stack:\n- src/a.js").fix, { label: 'Install left-pad', do: 'packages', names: ['left-pad'] });
assert.equal(first("[vite] Internal server error: Failed to resolve import \"@scope/x/y\" from \"src/App.tsx\".").fix.names[0], '@scope/x');
assert.equal(first("Cannot find module './nope.js'").fix, undefined);
assert.equal(first("Cannot find package 'vite'").fix.do, 'install');
assert.equal(first("ModuleNotFoundError: No module named 'cv2.aruco'").fix.names[0], 'opencv-python');
assert.equal(first('Error: listen EADDRINUSE: address already in use :::3000').title, 'Port 3000 is already taken');
assert.equal(first('Port 5173 is in use, trying another one...'), undefined);
assert.equal(first('sh: 1: cargo: not found').fix.tool, 'rust');
assert.equal(first('sh: 1: vite: not found').fix.do, 'install');
assert.deepEqual(first('Traceback (most recent call last):\n  File "main.py", line 7, in <module>\n    x()\nNameError: name \'x\' is not defined').at, { path: 'main.py', line: 7, column: 1 });
assert.deepEqual(first('\x1b[31msrc/a.ts(3,9): error TS2322: Type string is not number.\x1b[0m').at, { path: 'src/a.ts', line: 3, column: 9 });
assert.deepEqual(first('TypeError: x is not a function\n    at go (src/a.js:12:5)').at, { path: 'src/a.js', line: 12, column: 5 });
assert.deepEqual(findProblems('TypeError: bad\n    at file:///home/me/My%20app/index.js:3:7', { ...ctx, own: (f) => f.replace('./', ''), roots: ['/home/me/My app'] })[0].at, { path: 'index.js', line: 3, column: 7 });
assert.equal(first('all good\n0 errors'), undefined);
assert.deepEqual(findPorts('  ➜  Local:   \x1b[36mhttp://localhost:\x1b[1m5174\x1b[22m/\x1b[39m'), [5174]);
assert.deepEqual(['node:fs', './a', '@/x', 'a/b', '@a/b/c', 'C:\\x'].map(npmName), [null, null, null, 'a', '@a/b', null]);

// ── The routes ──
const app = express(), server = http.createServer(app);
const as = (req, res, next) => { req.session = { boss: req.headers['x-as'] !== 'nobody' && !/who=nobody/.test(req.url) }; next(); };
app.use(as, express.json({ limit: '10mb' }));
const { attachSocket } = attachProjects(app, { sessionMiddleware: as, isOwner: (req) => req.session.boss });
attachSocket(server);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const host = `127.0.0.1:${server.address().port}`, origin = `http://${host}`;
const ask = async (method, url, body, headers = {}) => {
  step = `${method} ${url}`;
  const res = await fetch(`${origin}/api/projects${url}`, { method, headers: { Origin: origin, ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const ok = async (...a) => { const r = await ask(...a); assert.equal(r.status, 200, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
const no = async (status, ...a) => { const r = await ask(...a); assert.equal(r.status, status, `${a[0]} ${a[1]}: ${JSON.stringify(r.body)}`); return r.body; };
const until = async (what, test, ms = 15_000) => { step = what; for (const end = Date.now() + ms; Date.now() < end;) { const v = await test(); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } throw new Error(`waited too long: ${what}`); };
let failed = true, step = '';
setTimeout(() => { console.error(`stuck at: ${step}`); process.exit(1); }, 50_000).unref();
const socks = [];
const listen = (id, more = '') => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://${host}/ws/projects?id=${id}${more}`, { origin: more.includes('evil') ? 'https://evil.example' : origin }), got = [];
  socks.push(ws);
  ws.on('message', (m) => got.push(JSON.parse(m))).on('open', () => resolve({ ws, got })).on('error', reject);
});
try {
  await no(401, 'GET', '', undefined, { 'x-as': 'nobody' });
  await no(403, 'POST', '', { title: 'x' }, { Origin: 'https://evil.example' });
  await no(403, 'GET', '', undefined, { 'Sec-Fetch-Site': 'cross-site' });
  await assert.rejects(listen('', '&who=nobody'));
  await assert.rejects(listen('', '&evil'));

  const list = await ok('GET', '/templates');
  assert.ok(list.length > 5 && list.every((t) => t.name && t.files.length && t.sketch.length), 'the starting points load');
  const site = await ok('POST', '', { title: 'My "first" Site', template: 'website' }), root = at('home/Projects/my-first-site');
  assert.equal(site.full, root);
  assert.equal(site.category, 'website');
  assert.ok(!/\{\{(name|title)\}\}/.test(fs.readFileSync(path.join(root, 'index.html'), 'utf8')));
  assert.ok(fs.existsSync(path.join(root, '.git')));
  assert.equal((await ok('POST', '', { title: 'My first site', template: 'empty' })).full, `${root}-2`, 'never on top of another one');

  // Files
  const P = `/${site.id}`, q = encodeURIComponent;
  await no(403, 'GET', `${P}/file?path=${q('../../../etc/hostname')}`);
  fs.symlinkSync('/etc', path.join(root, 'out'));
  await no(403, 'GET', `${P}/file?path=out/hostname`);
  await no(403, 'PUT', `${P}/file`, { path: 'out/x', text: '' });
  fs.unlinkSync(path.join(root, 'out'));
  await ok('POST', `${P}/create`, { path: 'src/deep/a.js' });
  await no(409, 'POST', `${P}/create`, { path: 'src/deep/a.js' });
  for (const bad of ['a/../b', 'x//y', '']) assert.notEqual((await ask('POST', `${P}/create`, { path: bad })).status, 200);
  const live = await listen(site.id);
  await until('hello', () => live.got.find((m) => m.type === 'hello'));
  await new Promise((r) => setTimeout(r, 200));
  const saved = await ok('PUT', `${P}/file`, { path: 'src/deep/a.js', text: 'const ünï = "Needle";\nneedle();\n' });
  await until('the change is noticed', () => live.got.find((m) => m.type === 'files' && m.paths.includes('src/deep/a.js')));
  fs.writeFileSync(path.join(root, 'src/deep/a.js'), 'const other = "Needle";\nneedle();\n'); fs.utimesSync(path.join(root, 'src/deep/a.js'), new Date(), new Date(Date.now() + 5000));
  assert.equal((await no(409, 'PUT', `${P}/file`, { path: 'src/deep/a.js', text: 'x', mtime: saved.mtime })).changed, true, 'work of another program is not overwritten');
  fs.writeFileSync(path.join(root, 'latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  assert.equal((await ok('GET', `${P}/file?path=latin.txt`)).kind, 'binary', 'text that UTF-8 would damage is not opened');
  assert.equal((await ok('POST', `${P}/search`, { text: 'needle' })).total, 2);
  assert.equal((await ok('POST', `${P}/search`, { text: 'needle', cases: true })).total, 1);
  assert.equal((await ok('POST', `${P}/search`, { text: 'needle(', cases: true })).total, 1);
  await no(400, 'POST', `${P}/search`, { text: '(', regex: true });
  await ok('POST', `${P}/replace`, { text: '(N)eedle', regex: true, cases: true, to: '$1$$x' });
  assert.match(fs.readFileSync(path.join(root, 'src/deep/a.js'), 'utf8'), /"N\$x"/);
  const gone = await ok('POST', `${P}/trash`, { paths: ['src'] });
  assert.ok(!fs.existsSync(path.join(root, 'src')));
  await ok('POST', `${P}/restore`, gone);
  assert.ok(fs.existsSync(path.join(root, 'src/deep/a.js')), 'undo');
  await ok('POST', `${P}/move`, { moves: [['src/deep', 'src/Deep']] });
  await no(400, 'POST', `${P}/move`, { moves: [['src', 'src/in/it']] });
  assert.equal((await ok('POST', `${P}/duplicate`, { path: 'index.html' })).path, 'index copy.html');
  const up = await fetch(`${origin}/api/projects${P}/upload?path=pic/a.bin`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/octet-stream' }, body: Buffer.from([0, 1, 2]) });
  assert.equal(up.status, 200);
  assert.equal(fs.statSync(path.join(root, 'pic/a.bin')).size, 3);
  const raw = await fetch(`${origin}/api/projects${P}/raw?path=index.html`, { headers: { Origin: origin } });
  assert.match(raw.headers.get('content-security-policy'), /sandbox/);

  // Git
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' };
  let git = await ok('GET', `${P}/git`);
  assert.ok(git.repo && git.files.every((f) => f.state === 'new'));
  await no(400, 'POST', `${P}/git/commit`, { message: '', all: true });
  await ok('POST', `${P}/git/who`, { name: 'Test', email: 'test@example.com' });
  await ok('POST', `${P}/git/commit`, { message: '--amend "quotes" `x`', all: true });
  git = await ok('GET', `${P}/git`);
  assert.deepEqual([git.files.length, git.commits[0].title, git.branch], [0, '--amend "quotes" `x`', 'main']);
  fs.appendFileSync(path.join(root, 'index.html'), '<!-- more -->');
  await ok('POST', `${P}/git/stage`, { paths: ['index.html'] });
  assert.equal((await ok('GET', `${P}/git`)).files[0].staged, true);
  await ok('POST', `${P}/git/unstage`, { paths: ['index.html'] });
  const back = await ok('POST', `${P}/git/discard`, { paths: ['index.html'] });
  assert.ok(!fs.readFileSync(path.join(root, 'index.html'), 'utf8').includes('more') && back.undo.length === 1);
  await no(400, 'POST', `${P}/git/switch`, { branch: '--force', create: true });
  await ok('POST', `${P}/git/switch`, { branch: 'feature/x', create: true });
  assert.deepEqual((await ok('GET', `${P}/git/branches`)).sort(), ['feature/x', 'main']);
  await no(404, 'POST', `${P}/git/constructor`, {});

  // Running: a live page, a program that fails, one that is stopped
  const run = await ok('POST', `${P}/run`, {});
  assert.equal(run.state, 'running');
  const port = (await until('the port', () => live.got.findLast((m) => m.type === 'run' && m.run.port))).run.port;
  const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  assert.match(page, /__reload/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/.git/HEAD`)).status, 404, 'hidden files are not served');
  await ok('POST', `${P}/stop`, {});
  assert.equal((await ok('GET', P)).runs.find((r) => r.task === 'run').state, 'stopped');
  await until('the port is free', () => fetch(`http://127.0.0.1:${port}/`).then(() => false, () => true));

  const py = at('home/Projects/hand made'); // made by another program
  fs.mkdirSync(py); fs.writeFileSync(path.join(py, 'index.js'), 'console.log(JSON.stringify([process.env.SECRET_KEY_OF_THE_DASHBOARD ?? "clean", process.env.MINE]));\nconst a = require("./lib");\n'); fs.writeFileSync(path.join(py, 'lib.js'), 'module.exports = nope;\n');
  const hand = (await ok('GET', '')).projects.find((p) => p.full === py);
  assert.ok(hand, 'folders made elsewhere join by themselves');
  assert.ok(hand.sketch.length && hand.lang === 'javascript');
  await ok('PATCH', `/${hand.id}`, { env: { MINE: 'yes', 'bad-name': 'x' }, pinned: true });
  const two = await listen(hand.id);
  await ok('POST', `/${hand.id}/run`, {});
  const over = (await until('it fails', () => two.got.findLast((m) => m.type === 'run' && m.run.state === 'failed' && m.run.problems.length))).run;
  assert.deepEqual([over.exitCode, over.problems[0].title, over.problems[0].at.path, over.problems[0].at.line], [1, 'nope is not defined', 'lib.js', 1]);
  const said = two.got.filter((m) => m.type === 'out').map((m) => m.data).join('');
  assert.match(said, /\["clean","yes"\]/, 'the keys of the dashboard do not reach a project, its own do');
  await ok('POST', `/${hand.id}/run`, { command: 'sleep 73181 & sleep 73182; echo never' });
  await new Promise((r) => setTimeout(r, 400));
  await ok('POST', `/${hand.id}/stop`, { task: 'command' });
  assert.ok(!/^sleep 7318[12]$/m.test(execFileSync('ps', ['-eo', 'args']).toString()), 'everything it started ends too');
  await no(400, 'POST', `/${hand.id}/packages`, { action: 'add', names: ['x; rm -rf /'] });
  await no(400, 'POST', `/${hand.id}/packages`, { action: 'add', names: ['--global'] });

  // Opening a folder, and taking a project away again
  for (const bad of ['~', '/', '/etc', at('home/nope')]) assert.notEqual((await ask('POST', '', { from: 'folder', path: bad })).status, 200, bad);
  fs.mkdirSync(at('home/.secret'));
  await no(403, 'POST', '', { from: 'folder', path: '~/.secret' });
  await no(400, 'POST', '', { from: 'git', url: 'ext::sh -c touch% /tmp/x' });
  fs.mkdirSync(at('home/else/where'), { recursive: true });
  assert.equal((await ok('POST', '', { from: 'folder', path: '~/else/where' })).title, 'where');
  const del = await ok('DELETE', `/${hand.id}?files=1`);
  assert.ok(!fs.existsSync(py) && !(await ok('GET', '')).projects.some((p) => p.full === py));
  await ok('POST', '/undo', del);
  assert.ok(fs.existsSync(path.join(py, 'lib.js')));
  const off = (await ok('GET', '')).projects.find((p) => p.full === py);
  assert.ok(off.pinned);
  await ok('DELETE', `/${off.id}`);
  assert.ok(fs.existsSync(py) && !(await ok('GET', '')).projects.some((p) => p.full === py), 'off the list, still on the drive');
  await ok('PUT', '/prefs', { theme: 'x' });
  assert.equal(fs.statSync(at('data/projects.json')).mode & 0o077, 0);
  assert.ok((await ok('GET', '/tools')).find((t) => t.id === 'node').here);
  failed = false;
  console.log('ok');
} catch (err) { console.error(step, err); } finally {
  for (const ws of socks) ws.terminate();
  for (const p of (await ask('GET', '')).body.projects || []) for (const task of ['run', 'command']) await ask('POST', `/${p.id}/stop`, { task });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}
