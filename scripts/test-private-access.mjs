// The dashboard may only open on this computer or over https through Tailscale. Uses a pretend `tailscale` command, so
// it never touches the real one. Run: node scripts/test-private-access.mjs
import assert from 'assert/strict';
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-access-'));
const stateFile = path.join(dir, 'state.json');
const write = (s) => fs.writeFileSync(stateFile, JSON.stringify(s));
const read = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
fs.writeFileSync(path.join(dir, 'fake.cjs'), `
const fs = require('fs'), file = ${JSON.stringify(stateFile)}, s = JSON.parse(fs.readFileSync(file, 'utf8')), a = process.argv.slice(2).join(' ');
const out = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v));
const name = 'my-pc.tail1234.ts.net';
if (a === 'status --json') out({ BackendState: s.backend, AuthURL: s.auth || '', Self: { DNSName: name + '.', OS: 'linux', KeyExpiry: '2030-01-02T00:00:00Z' }, Peer: s.peers || {} });
else if (a === 'up') {
  s.ups = (s.ups || 0) + 1;
  if (s.mode === 'denied') { console.error('Access denied: checkprefs access denied\\nUse sudo tailscale up'); process.exit(1); }
  const link = s.backend !== 'Stopped';
  if (!link) s.backend = 'Running';
  fs.writeFileSync(file, JSON.stringify(s));
  if (link) { console.error('\\nTo authenticate, visit:\\n\\n\\thttps://login.tailscale.com/a/abc123\\n'); setTimeout(() => {}, 60000); }
}
else if (a === 'serve status --json') out(s.config);
else if (a.startsWith('serve --bg')) {
  if (s.mode === 'approve') { out('Serve is not enabled on your tailnet.\\nTo enable, visit:\\n\\n\\thttps://login.tailscale.com/f/serve?node=abc\\n'); setTimeout(() => {}, 60000); }
  else if (s.mode === 'denied') { console.error('sending serve config: Access denied: serve config denied\\nUse sudo tailscale set --operator=$USER'); process.exit(1); }
  else {
    const [, kind, port, to] = a.match(/--(https?)=(\\d+) (\\S+)/);
    s.config.TCP = { ...s.config.TCP, [port]: { [kind.toUpperCase()]: true } };
    s.config.Web = { ...s.config.Web, [name + ':' + port]: { Handlers: { '/': { Proxy: to } } } };
    if (s.config.AllowFunnel) delete s.config.AllowFunnel[name + ':' + port];
    s.ran = [...(s.ran || []), a];
    fs.writeFileSync(file, JSON.stringify(s));
  }
}`);
const windows = process.platform === 'win32';
if (windows) {
  // execFile only starts real programs there, so the Tailscale command itself is checked on Linux and macOS.
} else {
  fs.writeFileSync(path.join(dir, 'tailscale'), `#!/bin/sh\nexec "${process.execPath}" "${dir}/fake.cjs" "$@"\n`, { mode: 0o755 });
  process.env.PATH = `${dir}:${process.env.PATH}`;
}
const { checkRequest, createPrivateServer, listenPrivately, accessState, attachPrivateAccess } = await import('../server/private-access.js');

// Who gets in
const from = (headers, remoteAddress = '127.0.0.1') => checkRequest({ headers, socket: { remoteAddress } });
const phone = { host: 'my-pc.tail1234.ts.net', 'x-forwarded-for': '100.101.102.103', 'x-forwarded-host': 'my-pc.tail1234.ts.net', 'x-forwarded-proto': 'https' };
assert.equal(from({ host: 'localhost:3000' }), 'ok');
assert.equal(from({ host: '127.0.0.1:3000' }), 'ok');
assert.equal(from({ host: '[::1]:3000' }, '::1'), 'ok');
assert.equal(from(phone), 'ok');
assert.equal(from({ ...phone, host: 'my-pc.tail1234.ts.net:8443' }), 'ok');
assert.equal(from({ ...phone, 'x-forwarded-for': 'fd7a:115c:a1e0::1234' }), 'ok');
assert.equal(from({ ...phone, 'x-forwarded-proto': 'http' }), 'https');
assert.equal(from({ ...phone, 'x-forwarded-proto': undefined, host: 'my-pc' }), 'https');
for (const [why, headers, ip] of [
  ['the same Wi-Fi', { host: '192.168.1.20:3000' }, '192.168.1.30'],
  ['a Wi-Fi address in the name', { host: '192.168.1.20:3000' }],
  ['a website pointing its name at this computer', { host: 'evil.example' }],
  ['no name at all', {}],
  ['Tailscale Funnel', { ...phone, 'tailscale-funnel-request': '?1' }],
  ['Funnel without its header', { ...phone, 'x-forwarded-for': '203.0.113.9' }],
  ['a Cloudflare tunnel', { host: 'localhost:3000', 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': '203.0.113.9' }],
  ['ngrok that rewrites the name', { host: 'localhost:3000', 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'https' }],
  ['another proxy pretending', { ...phone, via: '1.1 proxy' }],
  ['several addresses in one header', { ...phone, 'x-forwarded-for': '100.101.102.103, 203.0.113.9' }],
  ['another domain', { ...phone, host: 'dash.example.com' }],
  ['a lookalike domain', { ...phone, host: 'my-pc.ts.net.example.com' }],
]) assert.equal(from(headers, ip), 'blocked', why);
console.log('who gets in: OK');

// A real server
const port = await new Promise((r) => { const s = net.createServer().listen(0, () => { const { port: p } = s.address(); s.close(() => r(p)); }); });
const routes = {};
const server = createPrivateServer((req, res) => { res.end('dashboard'); });
server.on('upgrade', (req, socket) => { if (!socket.destroyed) socket.end('HTTP/1.1 101 Terminal\r\n\r\n'); });
await new Promise((r) => { listenPrivately(port, r); });
const ask = (headers, url = '/files?a=1', method = 'GET') => new Promise((done, fail) => {
  http.request({ host: '127.0.0.1', port, path: url, method, headers }, (res) => {
    let body = '';
    res.on('data', (c) => { body += c; }).on('end', () => done({ status: res.statusCode, to: res.headers.location, body }));
  }).on('error', fail).end();
});
const upgrade = (headers) => new Promise((done) => {
  const socket = net.connect(port, '127.0.0.1', () => socket.write(`GET /ws/terminal HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n`));
  let got = '';
  socket.on('data', (c) => { got += c; }).on('close', () => done(got)).on('error', () => {});
});
const opens = (host) => new Promise((done) => { const s = net.connect(port, host, () => { s.destroy(); done(true); }).on('error', () => done(false)); s.setTimeout(1500, () => { s.destroy(); done(false); }); });

assert.equal((await ask({ host: `localhost:${port}` })).body, 'dashboard');
assert.equal((await ask(phone)).body, 'dashboard');
assert.equal((await ask({ host: 'evil.example' })).status, 403);
assert.match(await upgrade({ Host: `localhost:${port}` }), /101/);
assert.equal(await upgrade({ Host: 'evil.example' }), '', 'a terminal never opens for a blocked visitor');
for (const list of Object.values(os.networkInterfaces())) {
  for (const { address, family, internal } of list) {
    if (!internal && family === 'IPv4') assert.equal(await opens(address), false, 'not reachable on a network address');
  }
}
console.log('listens on this computer only: OK');

// Setting up Tailscale
if (!windows) {
  attachPrivateAccess({ get: (url, fn) => { routes[url] = fn; }, post: (url, fn) => { routes[url] = fn; } }, port);
  const call = (url) => new Promise((done) => { routes[url]({ query: {} }, { json: done, status: () => ({ json: done }) }); });
  const enable = () => call('/api/private-access/enable');
  const other = { TCP: { 443: { HTTPS: true } }, Web: { 'my-pc.tail1234.ts.net:443': { Handlers: { '/': { Proxy: 'http://127.0.0.1:1' } } } } };

  write({ backend: 'NeedsLogin', auth: 'https://login.tailscale.com/a/xyz', config: {} });
  assert.deepEqual(await accessState(port), { step: 'signin', platform: process.platform, url: 'https://login.tailscale.com/a/xyz' });
  // What the page does by itself
  write({ backend: 'NeedsLogin', config: {} });
  const signin = { step: 'signin', platform: process.platform, url: 'https://login.tailscale.com/a/abc123' };
  assert.deepEqual(await Promise.all([enable(), enable()]), [signin, signin], 'gets the sign-in link');
  assert.equal(read().ups, 1, 'asks for one link, not one for every look');
  write({ backend: 'Starting', config: {} });
  assert.equal((await call('/api/private-access')).step, 'start');
  write({ backend: 'Stopped', config: {} });
  assert.equal((await call('/api/private-access')).step, 'off');
  assert.equal(read().ups, undefined, 'looking never switches Tailscale on');
  assert.equal((await enable()).step, 'enable', 'connects again');
  if (process.platform === 'linux') {
    write({ backend: 'Stopped', mode: 'denied', config: {} });
    assert.equal((await enable()).step, 'permission');
  }
  write({ backend: 'Running', mode: 'approve', config: {} });
  assert.deepEqual(await enable(), { step: 'approve', url: 'https://login.tailscale.com/f/serve?node=abc' });
  if (process.platform === 'linux') {
    write({ backend: 'Running', mode: 'denied', config: {} });
    assert.equal((await enable()).step, 'permission');
  }
  write({ backend: 'Running', config: {} });
  assert.deepEqual(await call('/api/private-access'), { step: 'enable' });
  const self = { name: 'my-pc', os: 'linux', online: true, seen: 0, expires: Date.parse('2030-01-02') };
  assert.deepEqual(await enable(), { step: 'ready', url: 'https://my-pc.tail1234.ts.net', self, devices: [] });
  assert.deepEqual(read().ran.map((r) => r.split(' ')[2]), ['--https=443', '--http=80']);
  assert.deepEqual(await ask({ ...phone, host: 'my-pc', 'x-forwarded-proto': 'http' }), { status: 302, to: 'https://my-pc.tail1234.ts.net/files?a=1', body: '' }, 'http goes to https');
  assert.equal((await ask({ ...phone, 'x-forwarded-proto': 'http' }, '/api/x', 'POST')).status, 403, 'nothing is accepted over http');

  write({ backend: 'Running', config: other });
  assert.deepEqual(await enable(), { step: 'ready', url: 'https://my-pc.tail1234.ts.net:8443', self, devices: [] }, 'leaves another service on 443 alone');
  assert.equal(read().config.Web['my-pc.tail1234.ts.net:443'].Handlers['/'].Proxy, 'http://127.0.0.1:1');

  const s = read();
  write({ ...s, config: { ...s.config, AllowFunnel: { 'my-pc.tail1234.ts.net:8443': true, 'my-pc.tail1234.ts.net:443': true } } });
  await accessState(port);
  assert.deepEqual(read().config.AllowFunnel, { 'my-pc.tail1234.ts.net:443': true }, 'Funnel is switched off for the dashboard, and only there');

  const seen = '2026-12-01T00:00:00Z';
  write({ ...read(), peers: {
    a: { DNSName: 'old-tablet.tail1234.ts.net.', OS: 'android', Online: false, LastSeen: seen },
    b: { DNSName: 'my-phone.tail1234.ts.net.', OS: 'iOS', Online: true, LastSeen: seen },
    c: { DNSName: 'a-friend.other.ts.net.', OS: 'linux', Online: true, ShareeNode: true },
  } });
  assert.deepEqual((await accessState(port)).devices, [
    { name: 'my-phone', os: 'iOS', online: true, seen: 0 }, { name: 'old-tablet', os: 'android', online: false, seen: Date.parse(seen) },
  ]);
  assert.equal((await call('/api/private-access/test')).ok, false, 'the pretend address does not answer');
  console.log('Tailscale setup: OK');
}

// Taking the lock out stops the dashboard
const run = (code) => spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: path.resolve(import.meta.dirname, '..'), timeout: 10_000 }).status;
assert.equal(run("import { assertPrivate } from './server/private-access.js'; assertPrivate();"), 1);
assert.equal(run("import { assertPrivate, createPrivateServer } from './server/private-access.js'; createPrivateServer(() => {}).listen(0, '0.0.0.0', () => { assertPrivate(); process.exit(0); });"), 1);
assert.equal(run("import { assertPrivate, createPrivateServer, listenPrivately } from './server/private-access.js'; createPrivateServer(() => {}); listenPrivately(0, () => { assertPrivate(); process.exit(0); });"), 0);
const index = fs.readFileSync(new URL('../server/index.js', import.meta.url), 'utf8');
assert.ok(index.includes('createPrivateServer(app)') && !/\.listen\(|createServer\(/.test(index), 'server/index.js starts only through the lock');
console.log('the lock cannot be taken out quietly: OK');

fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
