// Server Desktop on Windows and Mac: a dashboard that thinks it runs there, with stand-ins for the Windows installer, the
// settings of the Mac and a small VNC server that checks passwords for real. Runs on Linux.
// Run: PLAYWRIGHT_FROM=<package.json next to playwright> node scripts/test-server-desktop-vnc.mjs [folder for pictures]
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcrypt';
import Database from 'better-sqlite3';
import WebSocket from 'ws';

if (process.platform !== 'linux') { console.log('This test pretends to be Windows and a Mac, and does that on Linux only.'); process.exit(0); }
const { chromium, devices } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const pictures = process.argv[2];
const app = path.resolve(import.meta.dirname, '..');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, check, ms = 8000) => { for (const end = Date.now() + ms; !await check(); await sleep(50)) assert.ok(Date.now() < end, `waited too long: ${what}`); };
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/** A VNC server with a plain picture. `login`: { password } as TightVNC asks for it, or { username, password } as a Mac does. */
function vncServer(port, login) {
  const heard = [], open = new Set();
  const server = net.createServer(async (socket) => {
    open.add(socket);
    socket.on('error', () => {}).on('close', () => open.delete(socket));
    let have = Buffer.alloc(0), wake = () => {};
    socket.on('data', (d) => { have = Buffer.concat([have, d]); wake(); });
    const read = async (n) => { while (have.length < n) await new Promise((ok) => { wake = ok; }); const part = have.subarray(0, n); have = have.subarray(n); return part; };
    const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(v, i * 2)); return b; };
    socket.write('RFB 003.008\n');
    await read(12);
    socket.write(Buffer.from([1, login.username ? 30 : 2]));
    await read(1);
    let right;
    if (login.username) {
      const dh = crypto.getDiffieHellman('modp2'), size = 128, full = (b) => Buffer.concat([Buffer.alloc(size - b.length), b]);
      dh.generateKeys();
      socket.write(Buffer.concat([u16(2, size), full(dh.getPrime()), full(dh.getPublicKey())]));
      const [secret, theirs] = [await read(128), await read(size)];
      const cipher = crypto.createDecipheriv('aes-128-ecb', crypto.createHash('md5').update(full(dh.computeSecret(theirs))).digest(), null).setAutoPadding(false);
      const plain = Buffer.concat([cipher.update(secret), cipher.final()]);
      right = [0, 64].map((at) => plain.toString('utf8', at, plain.indexOf(0, at))).join() === `${login.username},${login.password}`;
    } else {
      const challenge = crypto.randomBytes(16);
      socket.write(challenge);
      const key = Buffer.from([...login.password.padEnd(8, '\0')].map((c) => parseInt([...c.charCodeAt(0).toString(2).padStart(8, '0')].reverse().join(''), 2)));
      const cipher = crypto.createCipheriv('des-ede3-ecb', Buffer.concat([key, key, key]), null).setAutoPadding(false); // three times the same key is plain DES
      right = cipher.update(challenge).equals(await read(16));
    }
    if (!right) return socket.end(Buffer.concat([Buffer.from([0, 0, 0, 1, 0, 0, 0, 2]), Buffer.from('no')]));
    socket.write(Buffer.alloc(4));
    await read(1);
    socket.write(Buffer.concat([u16(320, 200), Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 0, 8, 16, 0, 0, 0, 0, 0, 0, 4]), Buffer.from('test')]));
    for (;;) {
      const [type] = await read(1);
      if (type === 0) await read(19);
      else if (type === 2) await read((await read(3)).readUInt16BE(1) * 4);
      else if (type === 3) { if (!(await read(9))[0]) socket.write(Buffer.concat([Buffer.from([0, 0]), u16(1, 0, 0, 320, 200, 0, 0), Buffer.alloc(320 * 200 * 4, Buffer.from([30, 90, 140, 0]))])); }
      else if (type === 4) { const b = await read(7); if (b[0]) heard.push(['key', b.readUInt32BE(3)]); }
      else if (type === 5) { const b = await read(5); if (b[0] === 1) heard.push(['click', b.readUInt16BE(1), b.readUInt16BE(3)]); }
      else if (type === 6) { const size = (await read(7)).readInt32BE(3); if (size > 0) heard.push(['paste', (await read(size)).toString('latin1')]); else await read(-size); }
      else return socket.destroy();
    }
  }).listen(port, '127.0.0.1');
  return { heard, copy: (words) => { for (const s of open) { const b = Buffer.alloc(8); b[0] = 3; b.writeUInt32BE(words.length, 4); s.write(Buffer.concat([b, Buffer.from(words, 'latin1')])); } }, close: () => { server.close(); for (const s of open) s.destroy(); } };
}

const browser = await chromium.launch({ args: ['--no-sandbox'] });
async function check(platform) {
  const windows = platform === 'win32';
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-test-')));
  const data = path.join(dir, 'data'), tools = path.join(dir, 'tools'), program = path.join(dir, 'TightVNC/tvnserver.exe'), home = path.join(data, 'server-desktop');
  for (const d of [data, tools]) fs.mkdirSync(d);
  const db = new Database(path.join(data, 'users.db'));
  db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, passwordHash TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch()))");
  db.prepare('INSERT INTO users (firstName, email, passwordHash) VALUES (?,?,?)').run('Olive', 'owner@example.com', bcrypt.hashSync('owner-password', 4));
  db.close();

  // Stand-ins: they write down what they were asked, and end with the number in `code`.
  const asked = path.join(dir, 'asked.jsonl'), code = path.join(dir, 'code'), clipboard = path.join(dir, 'clipboard');
  for (const name of ['powershell', 'open', 'pbcopy', 'pbpaste']) fs.writeFileSync(path.join(tools, name), `#!${process.execPath}
const fs = require('fs'), args = process.env.SD_ARGS, said = '${name}' + process.argv.join(' ');
if (/SetDataObject|^pbcopy/.test(said)) { fs.writeFileSync('${clipboard}', fs.readFileSync(0)); process.exit(0); }
if (/Get-Clipboard|^pbpaste/.test(said)) { process.stdout.write(fs.readFileSync('${clipboard}')); process.exit(0); }
if ('${name}' === 'powershell' && !args) process.exit(0);
const end = fs.existsSync('${code}') ? Number(fs.readFileSync('${code}', 'utf8')) : 0;
fs.appendFileSync('${asked}', JSON.stringify(args || process.argv.slice(2).join(' ')) + '\\n');
if (args && !end) { if (args.startsWith('/i')) { fs.mkdirSync('${path.dirname(program)}'); fs.writeFileSync('${program}', ''); } else fs.rmSync('${path.dirname(program)}', { recursive: true }); }
process.exit(end);`, { mode: 0o755 });
  const requests = () => (fs.existsSync(asked) ? fs.readFileSync(asked, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const [port, macPort] = [await freePort(), await freePort()];
  const early = path.join(dir, 'early.mjs');
  const bytes = 'the real installer';
  fs.writeFileSync(early, `import net from 'net'; import crypto from 'crypto'; import { createRequire } from 'module';
const require = createRequire('${app}/package.json'); // built for this computer, so they load before it pretends
require('bcrypt'); require('node-pty'); new (require('better-sqlite3'))(':memory:').close();
Object.defineProperty(process, 'platform', { value: '${platform}' });
Object.defineProperty(process, 'arch', { value: 'x64' });
const { fetch: f } = globalThis, { connect } = net, { createHash } = crypto;
net.connect = (...a) => connect(...(a[0] === 5900 ? [${macPort}, ...a.slice(1)] : a));
globalThis.fetch = (u, o) => (String(u).startsWith('https://www.tightvnc.com/') ? Promise.resolve(new Response('${bytes}')) : f(u, o));
crypto.createHash = (...a) => { const h = createHash(...a), { update } = h; h.update = (d, ...b) => (String(d) === '${bytes}' ? { digest: () => '1e62d0c6a61ea0cbe8427c1ed4a926e84c53b0da85bf97056bd2261a88ac8bf8' } : update.call(h, d, ...b)); return h; };`);
  const base = `http://localhost:${port}`;
  const server = spawn(process.execPath, ['--import', pathToFileURL(early).href, 'server/index.js'], { cwd: app, env: { ...process.env, HOME: dir, USERPROFILE: dir, ProgramFiles: dir, ASSISTANT_DATA_DIR: data, ALLOWED_ROOTS: dir, PORT: String(port), SESSION_COOKIE_SECURE: 'false', PATH: `${tools}:${process.env.PATH}` } });
  let log = '', screen, context;
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => { log += d; });
  try {
    await until('the dashboard', () => fetch(`${base}/api/ready`).then((r) => r.ok, () => false), 20_000);
    context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
    context.setDefaultTimeout(8000);
    const API = `${base}/api/server-desktop`, wrong = [];
    assert.equal((await context.request.get(API)).status(), 401);
    assert.notEqual((await context.request.get(`${API}/novnc/core/rfb.js`)).status(), 200, 'nothing without signing in');
    assert.equal((await context.request.post(`${API}/clipboard`, { data: {} })).status(), 401);
    await context.request.post(`${base}/auth/login`, { data: { email: 'owner@example.com', password: 'owner-password' } });
    const state = async () => (await context.request.get(API)).json();
    const page = await context.newPage();
    page.on('pageerror', (e) => wrong.push(e.message));
    const shot = (p, name) => pictures && p.screenshot({ path: path.join(pictures, `${platform}-${name}.png`) });
    const live = (p) => p.locator('#live[data-is=live]').waitFor({ state: 'attached' });

    // ── The guide ──
    if (windows) { // somebody else's TightVNC
      fs.mkdirSync(path.dirname(program)); fs.writeFileSync(program, '');
      assert.equal((await state()).problem, 'taken');
      await context.request.post(`${API}/install`, { data: {} });
      assert.deepEqual(requests(), [], 'it is left alone');
      fs.rmSync(path.dirname(program), { recursive: true });
    }
    await page.goto(`${base}/server-desktop`);
    await page.getByText('(Beta)').waitFor();
    await shot(page, 'guide');
    let login = { username: 'olive', password: 'mac password' };
    if (windows) {
      fs.writeFileSync(code, '91'); // "No" to the question of Windows
      await page.getByRole('button', { name: 'Install' }).click();
      await page.getByText('Windows was not given permission').waitFor();
      assert.ok(!fs.existsSync(path.join(home, 'vnc.json')));
      fs.rmSync(code);
      await page.getByRole('button', { name: 'Try again' }).click();
      await until('the installer', () => requests().length === 2);
      const args = requests()[1], value = (k) => new RegExp(` SET_${k}=1 VALUE_OF_${k}=(\\S+)`).exec(args)?.[1];
      assert.deepEqual(['LOOPBACKONLY', 'ALLOWLOOPBACK', 'ACCEPTHTTPCONNECTIONS', 'USEVNCAUTHENTICATION', 'USECONTROLAUTHENTICATION', 'ENABLEFILETRANSFERS'].map(value), ['1', '1', '0', '1', '1', '0'], 'only this computer gets in, with the password');
      assert.match(args, / SERVER_ADD_FIREWALL_EXCEPTION=0 /);
      assert.equal(value('PASSWORD').length, 8);
      login = { password: value('PASSWORD') };
      screen = vncServer(Number(value('RFBPORT')), login);
    } else {
      await page.getByRole('button', { name: 'Open the settings on the Mac' }).click();
      await until('the settings', () => requests()[0]?.includes('Services_ScreenSharing'));
      screen = vncServer(macPort, login);
      const box = page.locator('.sd-login');
      await box.getByLabel('Account name').fill('olive', { timeout: 12_000 });
      await box.getByLabel('Password').fill('not this');
      await shot(page, 'sign-in');
      await box.getByRole('button').click();
      await page.getByText('That name or password is not right.').waitFor();
      await box.getByLabel('Account name').fill('olive');
      await box.getByLabel('Password').fill(login.password);
      await box.getByRole('button').click();
    }
    await page.getByText('It works.').waitFor({ timeout: 12_000 });
    await shot(page, 'test');
    await page.getByRole('button', { name: 'This is my desktop' }).click();
    await live(page); // the Mac does not ask a second time in the same page
    await page.locator('#stage .sd-say').waitFor({ state: 'hidden' });
    assert.ok(!JSON.stringify(await state()).includes(login.password), 'the password is not in the state');
    assert.ok(!fs.readdirSync(home).some((f) => !windows && fs.readFileSync(path.join(home, f), 'utf8').includes(login.password)), 'the password of a Mac is not saved');

    // ── Mouse, keyboard, copy and paste ──
    const heard = (kind) => screen.heard.filter(([k]) => k === kind).map(([, ...rest]) => rest);
    const b = await page.locator('#stage').boundingBox();
    await page.evaluate(() => navigator.clipboard.writeText('from here'));
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await until('a click', () => heard('click').length);
    const [cx, cy] = heard('click')[0];
    assert.ok(Math.abs(cx - 160) <= 1 && Math.abs(cy - 100) <= 1, `the mouse is at ${cx},${cy}`);
    await until('pasting', () => heard('paste').some(([t]) => t === 'from here'));
    await page.keyboard.type('hi');
    await until('typing', () => heard('key').map(([k]) => String.fromCharCode(k)).join('') === 'hi');
    screen.copy('from there');
    await until('copying', async () => await page.evaluate(() => navigator.clipboard.readText()) === 'from there');
    await page.evaluate(() => navigator.clipboard.writeText('Привет 👍')); // letters VNC does not know
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    await until('pasting Russian', () => fs.existsSync(clipboard) && fs.readFileSync(clipboard, 'utf8') === 'Привет 👍');
    fs.writeFileSync(clipboard, 'Щука');
    screen.copy('????');
    await until('copying Russian', async () => await page.evaluate(() => navigator.clipboard.readText()) === 'Щука');
    assert.ok(!heard('paste').some(([t]) => t.includes('?')));
    await page.locator('#gear').click();
    await shot(page, 'settings');
    assert.equal(await page.getByRole('switch', { name: 'Sound' }).count() + await page.getByRole('switch', { name: 'Stop when nobody' }).count(), 0, 'only what works here');
    await page.getByRole('switch', { name: 'Look only' }).click();
    await until('look only', async () => (await state()).settings.lookOnly);
    await sleep(200);
    const clicks = heard('click').length;
    await page.mouse.click(b.x + 200, b.y + b.height / 2);
    await sleep(200);
    assert.equal(heard('click').length, clicks, 'look only: the mouse does nothing');
    await page.getByRole('switch', { name: 'Look only' }).click();
    await until('look only off', async () => !(await state()).settings.lookOnly);

    // ── Who gets in ──
    const cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
    const connect = (headers) => new Promise((ok) => { const ws = new WebSocket(`ws://localhost:${port}/api/server-desktop/view/live`, { headers }); ws.on('message', () => { ws.close(); ok(true); }).on('error', () => ok(false)).on('close', () => ok(false)); });
    assert.deepEqual([await connect({}), await connect({ cookie, origin: 'https://evil.example' }), await connect({ cookie, origin: base })], [false, false, true]);

    if (windows) { // no second sign-in, so the phone is quick to try here
      const phone = await browser.newContext({ ...devices['Pixel 7'], storageState: await context.storageState(), reducedMotion: 'reduce' });
      const p = await phone.newPage();
      p.on('pageerror', (e) => wrong.push(e.message));
      await p.goto(`${base}/server-desktop`);
      await live(p);
      await shot(p, 'phone');
      screen.heard.length = 0;
      await p.getByRole('button', { name: 'Keyboard' }).first().tap();
      await p.keyboard.insertText('teh');
      await p.keyboard.press('Backspace'); await p.keyboard.press('Backspace');
      await p.keyboard.insertText('he é');
      await p.keyboard.press('Enter');
      await until('the phone keyboard', () => heard('key').length >= 10);
      assert.deepEqual(heard('key').map(([k]) => (k > 0xff00 ? k.toString(16) : String.fromCharCode(k))), ['t', 'e', 'h', 'ff08', 'ff08', 'h', 'e', ' ', 'é', 'ff0d']);
      await phone.close();
    }

    // ── Removing ──
    if (windows) {
      fs.writeFileSync(code, '91');
      let said = '';
      page.on('dialog', (d) => { if (d.type() === 'alert') said = d.message(); d.accept(); });
      await page.getByRole('button', { name: 'Remove Server Desktop' }).click();
      await until('the refusal', () => said.includes('still installed'));
      assert.ok((await state()).installed && fs.existsSync(path.join(home, 'vnc.json')), 'a "No" changes nothing');
      fs.rmSync(code);
      await live(page);
      await page.locator('#gear').click();
    } else page.on('dialog', (d) => d.accept());
    await page.getByRole('button', { name: 'Remove Server Desktop' }).click();
    await until('removing', () => !fs.existsSync(home));
    if (windows) { assert.match(requests().at(-1), /^\/x ".*tightvnc\.msi" \/qn/); assert.ok(!fs.existsSync(program)); }
    assert.deepEqual(wrong, []);
    console.log(`${windows ? 'Windows' : 'Mac'}: everything works.`);
  } catch (err) {
    console.error(platform, log.split('\n').slice(-15).join('\n'));
    if (pictures) for (const p of context?.pages() || []) await p.screenshot({ path: path.join(pictures, `${platform}-failed.png`) }).catch(() => {});
    throw err;
  } finally {
    await context?.close();
    screen?.close();
    server.kill();
    await sleep(300);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const results = await Promise.allSettled(['win32', 'darwin'].map(check));
await browser.close();
for (const r of results) if (r.status === 'rejected') console.error(r.reason);
process.exit(results.some((r) => r.status === 'rejected') ? 1 : 0);
