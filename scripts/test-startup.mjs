// The Startup Apps page: autostart files in a home folder made for this test, with stand-ins for systemctl and docker, and
// the page in a real headless browser. Nothing of this computer is changed. PLAYWRIGHT_FROM=/path/to/package.json node scripts/test-startup.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

if (process.platform !== 'linux') { console.log('SKIP: Linux only'); process.exit(0); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const realHome = os.homedir(), at = (...p) => path.join(dir, ...p);
const put = (p, text, mode) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.writeFileSync(at(p), text, { mode }); };
Object.assign(process.env, { HOME: dir, ASSISTANT_DATA_DIR: at('data'), PATH: `${at('bin')}:${process.env.PATH}` });
for (const k of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME']) delete process.env[k];
fs.mkdirSync(at('data'));
const units = [['mine', at('.config/systemd/user/mine.service'), 'enabled'], ['theirs', '/usr/lib/systemd/user/theirs.service', 'enabled']];
put('bin/systemctl', `#!/bin/sh
echo "$@" >> ${at('asked')}
case "$*" in
  "--user --no-pager list-unit-files"*) printf '${units.map(([n, , s]) => `${n}.service ${s} enabled\\n`).join('')}';;
  "--user --no-pager show"*) printf '${units.map(([n, f, s]) => `Id=${n}.service\\nDescription=The ${n} one\\nFragmentPath=${f}\\nActiveState=active\\nUnitFileState=${s}\\nActiveEnterTimestampMonotonic=9000000\\n`).join('\\n')}';;
esac
`, 0o755);
put('bin/docker', `#!/bin/sh
case "$1" in ps) echo abc;; inspect) printf '"/web"\\t"nginx"\\t"always"\\t"2026-01-01T00:00:00Z"\\t true\\n"/once"\\t"x"\\t"no"\\t"2026-01-01T00:00:00Z"\\tfalse\\n';; esac
`, 0o755);
const { attachStartup, delayed, later, value, withValues, words } = await import('../server/startup.js');

// ── Exec lines ──
assert.deepEqual(words('app --name "My App" %U 100%%'), ['app', '--name', 'My App', '100%']);
assert.equal(words('app "open'), null);
const wrote = at('out');
put('bin/say', `#!/bin/sh\nfor a in "$@"; do printf '%s|' "$a"; done > ${wrote}\n`, 0o755);
for (const args of [['plain'], ['with space', 'a;b', 'x&y', '(z)', '*', '#c', '~'], ["it's", 'ok'], ['100%', '-x=1']]) {
  const exec = `say ${args.map((a) => `"${a.replace(/%/g, '%%')}"`).join(' ')}`, line = later(exec, 0);
  execFileSync(words(line)[0], words(line).slice(1));
  assert.equal(fs.readFileSync(wrote, 'utf8'), args.map((a) => `${a}|`).join(''), line);
}
for (const odd of ['say "\\\\$HOME"', 'say "`id`"', 'say "a\\\\\\\\b"', 'say "open', '']) assert.equal(later(odd, 5), null, `not guessed: ${odd}`);
const plain = '[Desktop Entry]\nName=A\nExec=a "b c"\n\n[Desktop Action x]\nExec=other\n';
assert.equal(value(delayed(plain, 5), 'Exec'), `sh -c "sleep 5; exec a 'b c'"`);
assert.equal(delayed(delayed(delayed(plain, 5), 10), 0), withValues(plain, { Exec: 'a "b c"' }), 'back to what it was');
assert.match(delayed(plain, 5), /\[Desktop Action x\]\nExec=other/);

// ── The routes ──
const entry = (name, more = '') => `[Desktop Entry]\nType=Application\nName=${name}\nExec=${name.toLowerCase()}\n${more}`;
put('.config/autostart/a.desktop', entry('Alpha', 'Icon=alpha\n'));
put('.config/autostart/b.desktop', entry('Beta'));
put('.config/autostart/c.desktop', entry('Gamma', 'Hidden=true\n'));
put('.config/autostart/d.desktop', entry('Delta', 'X-GNOME-Autostart-Delay=7\n'));
put('.local/share/icons/hicolor/64x64/apps/alpha.png', 'picture');
put('.local/share/applications/new.desktop', entry('Newcomer', 'Icon=/etc/hostname\n'));
put('secret.desktop', entry('Secret'));
const routes = {};
attachStartup({ get: (p, fn) => { routes[p] = fn; }, post: (p, fn) => { routes[p] = fn; } });
const call = (p, body, query = {}) => new Promise((resolve) => {
  let code = 200;
  const res = { set() {}, type: () => res, status(c) { code = c; return res; }, json: (j) => resolve({ code, ...j }), sendStatus: (c) => resolve({ code: c }), sendFile: (f) => resolve({ code, file: f }) };
  routes[`/api/startup${p}`]({ body, query }, res);
});
const mine = (o) => o.apps.filter((a) => ['a', 'b', 'c', 'd'].includes(a.id[0]) && a.removable), text = (id) => fs.readFileSync(at('.config/autostart', id), 'utf8');
let o = await call('');
assert.deepEqual(mine(o).map((a) => `${a.name} ${a.on} ${a.delay}`), ['Alpha true 0', 'Beta true 0', 'Delta true 7', 'Gamma false 0']);
assert.deepEqual(o.services.map((s) => `${s.id} ${s.can} ${s.part}`).sort(), ['docker:web false false', 'user:mine.service true false', 'user:theirs.service false true']);
o = await call('/order', { ids: ['d.desktop', 'b.desktop', 'a.desktop'], gap: 10 });
const turn = (id) => o.apps.filter((a) => a.on && a.can).findIndex((a) => a.id === id);
assert.ok(turn('d.desktop') < turn('b.desktop') && turn('b.desktop') < turn('a.desktop'));
assert.equal(value(text('d.desktop'), 'X-GNOME-Autostart-Delay'), '', 'one delay, not two');
assert.equal(value(text('b.desktop'), 'Exec'), 'sh -c "sleep 10; exec beta"');
o = await call('/switch', { id: 'd.desktop', on: false });
assert.equal(mine(o).find((a) => a.id === 'b.desktop').delay, 0, 'the next one moves up');
assert.equal(mine(o).find((a) => a.id === 'b.desktop').cmd, 'beta', 'the page shows the real command');

const before = text('a.desktop');
o = await call('/remove', { id: 'a.desktop' });
assert.ok(!fs.existsSync(at('.config/autostart/a.desktop')) && o.removed[0].name === 'Alpha');
o = await call('/back', { id: 'a.desktop' });
assert.equal(value(text('a.desktop'), 'X-Maximus-Exec') || value(text('a.desktop'), 'Exec'), 'alpha');
assert.equal(o.removed.length, 0);
assert.equal(text('a.desktop'), before);

assert.deepEqual((await call('/installed')).apps.filter((a) => a.id === 'new.desktop').map((a) => a.name), ['Newcomer']);
o = await call('/add', { app: 'new.desktop' });
assert.ok(o.apps.some((a) => a.name === 'Newcomer' && a.on && a.removable));
o = await call('/add', { name: 'My script', command: 'run "a b" 50%' });
assert.equal(o.apps.find((a) => a.id === 'my-script.desktop').cmd, 'run "a b" 50%%');
assert.equal((await call('/icon', null, { id: 'a.desktop' })).file, at('.local/share/icons/hicolor/64x64/apps/alpha.png'));
assert.equal((await call('/icon', null, { id: 'new.desktop' })).code, 404, 'only pictures are sent');

await call('/switch', { id: 'user:mine.service', on: false });
assert.match(fs.readFileSync(at('asked'), 'utf8'), /--user disable -- mine\.service/);
for (const [p, body] of [['/switch', { id: 'user:theirs.service', on: false }], ['/switch', { id: 'user:--now', on: false }], ['/switch', { id: '../../secret.desktop', on: false }], ['/switch', { id: 'a.desktop' }],
  ['/remove', { id: '../../secret.desktop' }], ['/remove', {}], ['/order', { ids: ['../../secret.desktop'], gap: 5 }], ['/order', { ids: [], gap: 3 }], ['/back', { id: 'a.desktop' }],
  ['/add', { app: '../../../secret.desktop' }], ['/add', { app: 'new.desktop' }], ['/add', { name: 'x\nExec=evil', command: 'x' }], ['/add', { name: 'x', command: 'x\nHidden=true' }]]) {
  assert.equal((await call(p, body)).code, 400, `refused: ${p} ${JSON.stringify(body)}`);
}
assert.ok(fs.existsSync(at('secret.desktop')));
console.log('PASS startup files, order and refusals');

// ── The page ──
process.env.HOME = realHome; // the browser lives there
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${realHome}/schoolwork-agent/`)('playwright');
const client = new URL('../client/', import.meta.url), TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', svg: 'image/svg+xml' };
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(5000);
  const errors = [], sent = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const app = (id, name, more) => ({ id, name, note: '', cmd: id, on: true, part: false, can: true, removable: true, delay: 0, fixed: false, ...more });
  const state = { system: 'linux', pauses: [0, 2, 5, 10, 20, 30], gap: 0, removed: [], apps: [app('1', '<b>Music</b>'), app('2', 'Mail'), app('3', 'Chat'), app('4', 'Old', { on: false }), app('5', 'Keyring', { part: true, can: false })],
    services: [{ id: 'user:web.service', name: 'web', note: 'Website', on: true, can: true, running: true, after: 12 }, { id: 'docker:db', name: 'db', note: 'postgres', on: true, docker: true, can: false, running: true, at: Date.now(), command: 'docker update --restart=no db' }] };
  await page.route('**/*', async (r) => {
    const { pathname } = new URL(r.request().url()), body = r.request().method() === 'POST' ? r.request().postDataJSON() : null, api = pathname.replace('/api/startup', '');
    if (body) sent.push([api, body]);
    if (pathname === '/api/startup/icon') return r.fulfill({ status: 404 });
    if (pathname === '/api/startup/installed') return r.fulfill({ json: { apps: [{ id: 'fx', name: 'Firefox', note: 'Browser' }, { id: 'gm', name: 'Gimp', note: '' }] } });
    if (pathname.startsWith('/api/startup')) {
      if (api === '/order') { state.gap = body.gap; state.apps.sort((a, b) => (body.ids.indexOf(a.id) + 1 || 99) - (body.ids.indexOf(b.id) + 1 || 99)); state.apps.filter((a) => a.on && a.can).forEach((a, i) => { a.delay = i * body.gap; }); }
      if (api === '/switch') { const s = [...state.apps, ...state.services].find((a) => a.id === body.id); s.on = body.on; }
      if (api === '/remove') { state.removed = [{ id: body.id, name: 'Mail' }]; state.apps = state.apps.filter((a) => a.id !== body.id); }
      return r.fulfill({ json: state });
    }
    if (pathname.startsWith('/api/')) return r.fulfill({ json: {} });
    const file = pathname === '/startup' ? 'startup.html' : pathname.slice(1);
    try { return r.fulfill({ body: await readFile(new URL(file, client)), contentType: TYPES[file.split('.').pop()] || 'application/octet-stream' }); } catch { return r.fulfill({ status: 404, body: '' }); }
  });
  const names = () => page.$$eval('#on b', (els) => els.map((e) => e.textContent));
  await page.goto('http://dash.test/startup');
  await page.waitForSelector('.shared-side.open [data-shared-app=startup]');
  assert.equal(await page.textContent('.op-verdict'), '3 apps start when you sign in');
  assert.deepEqual(await names(), ['<b>Music</b>', 'Mail', 'Chat'], 'a name is only ever text');
  await page.waitForSelector('#on .st-logo .ph-app-window');

  // Drag the last app to the top. Without a pause everything starts at once, so the page sets one and says so.
  await page.waitForTimeout(500);
  const from = await page.locator('#on li:nth-child(3) .st-grip').boundingBox(), to = await page.locator('#on li:nth-child(1)').boundingBox();
  await page.mouse.move(from.x + 10, from.y + 15);
  await page.mouse.down();
  for (let i = 1; i <= 12; i += 1) await page.mouse.move(from.x + 10, from.y + 15 + ((to.y - from.y) * i) / 12);
  await page.mouse.up();
  await page.waitForFunction(() => /5 seconds apart/.test(document.querySelector('#say').textContent));
  assert.deepEqual(sent.shift(), ['/order', { ids: ['3', '1', '2', '4'], gap: 5 }]);
  assert.deepEqual(await page.$$eval('#on .st-text-time', (els) => els.map((e) => e.textContent)), ['Starts right away', 'Starts after 5 seconds', 'Starts after 10 seconds']);
  await page.focus('#on li:nth-child(1) .st-grip');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.querySelector('#on b').textContent !== 'Chat');
  assert.deepEqual(sent.shift(), ['/order', { ids: ['1', '3', '2', '4'], gap: 5 }]);
  await page.waitForFunction(() => document.activeElement.classList.contains('st-grip') && document.activeElement.closest('li').dataset.id === '3');
  await page.click('#pause button:text-is("20 s")');
  await page.waitForSelector('#on >> text=Starts after 40 seconds');
  sent.length = 0;

  await page.click('#on [data-id="2"] [title="Remove from startup"]');
  await page.waitForSelector('#removed >> text=Put back');
  await page.click('#off .op-switch');
  await page.waitForSelector('#off-box', { state: 'hidden' });
  assert.deepEqual(sent.splice(0), [['/remove', { id: '2' }], ['/switch', { id: '4', on: true }]]);
  assert.equal(await page.locator('#services .op-switch').count(), 1);
  await page.click('#services .op-seg >> text=Containers');
  assert.equal(await page.locator('#services .op-switch').count(), 0);
  await page.click('#services .op-seg >> text=System');
  assert.match(await page.textContent('.st-long'), /Keyring/);

  await page.click('#add');
  await page.fill('#find', 'fire');
  assert.deepEqual(await page.$$eval('.st-pick b', (els) => els.map((e) => e.textContent)), ['Firefox']);
  await page.click('.st-pick button');
  await page.waitForSelector('#adder', { state: 'hidden' });
  assert.deepEqual(sent.shift(), ['/add', { app: 'fx' }]);

  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/startup-test.png` });
  await page.setViewportSize({ width: 360, height: 760 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a small phone');
  assert.deepEqual(errors, []);
  console.log('PASS Startup Apps page');
} finally { await browser.close(); }
process.exit(0);
