// Checks a fresh install end to end: owner account, sign-in, dashboard numbers, Files and a real terminal.
// Run from the app folder after the installer: node scripts/smoke-test.mjs
import fs from 'fs';
import assert from 'assert/strict';
import WebSocket from 'ws';

const port = fs.readFileSync('.env', 'utf8').match(/^PORT=(\d+)/m)[1];
const base = `http://localhost:${port}`;
const account = { name: 'Smoke Test', email: 'smoke@example.com', password: 'smoke-test-password' };
const form = (data) => ({ method: 'POST', redirect: 'manual', body: new URLSearchParams(data) });

const state = await (await fetch(`${base}/api/auth/bootstrap`)).json();
if (!state.hasUsers) {
  const code = fs.readFileSync('setup-code.txt', 'utf8').trim();
  assert.equal((await fetch(`${base}/auth/setup`, form({ ...account, code }))).status, 200, 'creating the owner');
}
assert.equal((await fetch(`${base}/api/drives`)).status, 401, 'signed-out visitors are refused');

const login = await fetch(`${base}/auth/login`, form(account));
assert.match(login.headers.get('location') || '', /dashboard/, 'signing in');
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const get = async (url) => {
  const res = await fetch(base + url, { headers: { cookie } });
  assert.equal(res.status, 200, `${url} -> ${res.status} ${await res.clone().text().catch(() => '')}`);
  return res;
};

for (const page of ['/dashboard', '/terminal', '/files', '/settings', '/updates', '/optimize', '/startup', '/projects', '/tailscale', '/server-desktop']) await get(page);
const metrics = await (await get('/api/metrics')).json();
assert.ok(metrics && !metrics.error, 'dashboard numbers');
const { drives } = await (await get('/api/drives')).json();
const home = drives.find((d) => d.system);
assert.ok(home, 'Files knows where the home folder is');
await get(`/api/files?path=${encodeURIComponent(home.path)}`);
console.log('pages, dashboard and files: OK');

const updates = await (await get('/api/app-updates')).json();
assert.equal(updates.hours >= 1 && updates.hours <= 24, true, 'update check interval');

const push = async (url, body) => (await fetch(base + url, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status;
const subscription = { endpoint: 'https://example.invalid/push', keys: { p256dh: 'x', auth: 'y' } };
assert.equal(await push('/api/dash-push/subscribe', { subscription }), 200, 'turning notifications on');
assert.equal(await push('/api/dash-push/unsubscribe', { endpoint: subscription.endpoint }), 200, 'turning notifications off');
console.log('notifications: OK');

const command = process.platform === 'win32' ? 'cmd /v /c "set /a x=40+2 >nul & echo maximus-!x!"' : 'echo maximus-$((40+2))';
await new Promise((done, fail) => {
  const ws = new WebSocket(`ws://localhost:${port}/ws/terminal?id=smoke`, { headers: { cookie } });
  let output = '';
  let typed = false;
  const timer = setTimeout(() => fail(new Error(`no terminal answer. Got: ${JSON.stringify(output.slice(-600))}`)), 60_000);
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw);
    if (msg.type !== 'output') return;
    output += msg.data;
    if (!typed) {
      typed = true;
      setTimeout(() => ws.send(JSON.stringify({ type: 'input', data: `${command}\r` })), 4000);
    }
    if (output.includes('maximus-42')) { clearTimeout(timer); ws.close(); done(); }
  });
  ws.on('close', (c, reason) => c === 1008 && fail(new Error(`terminal refused: ${reason}`)));
  ws.on('error', fail);
});
console.log('terminal: OK');
process.exit(0);
