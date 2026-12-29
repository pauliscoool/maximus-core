// The Optimize page: the schedule, what came back, the real cleaner in a home folder made for this test, and the page in a
// real headless browser. Run: PLAYWRIGHT_FROM=/path/to/package.json node scripts/test-optimize.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optimize-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const realHome = os.homedir();
Object.assign(process.env, { HOME: dir, USERPROFILE: dir, LOCALAPPDATA: path.join(dir, 'Local'), APPDATA: path.join(dir, 'Roaming'), ASSISTANT_DATA_DIR: path.join(dir, 'data') });
delete process.env.XDG_CONFIG_HOME;
fs.mkdirSync(process.env.ASSISTANT_DATA_DIR);
const { advise, attachOptimize, isDue, markStartup, readState, slot } = await import('../server/optimize.js');
const { HELPER, startSystemStats } = await import('../server/system-stats.js');

// ── Schedule: Wednesday, 10 June 2026, 15:00 ──
const now = new Date(2026, 5, 10, 15).getTime(), at = (...d) => new Date(2026, ...d).getTime();
assert.equal(slot({ every: 'off' }, now, 1), null);
assert.deepEqual([-1, 1].map((w) => slot({ every: 'day', hour: 12 }, now, w)), [at(5, 10, 12), at(5, 11, 12)]);
assert.deepEqual([-1, 1].map((w) => slot({ every: 'week', day: 1, hour: 20 }, now, w)), [at(5, 8, 20), at(5, 15, 20)]);
assert.deepEqual([-1, 1].map((w) => slot({ every: 'month', hour: 3 }, now, w)), [at(5, 1, 3), at(6, 1, 3)]);
const weekly = { every: 'week', day: 1, hour: 20, since: at(5, 1), autoAt: 0 };
assert.equal(isDue(weekly, now), true, 'the computer was off on Monday: clean now');
assert.equal(isDue({ ...weekly, autoAt: at(5, 8, 21) }, now), false, 'once is enough');
assert.equal(isDue({ ...weekly, since: at(5, 9) }, now), false, 'a new schedule starts with its next time');

// ── What starts with the computer ──
const list = () => ['a', 'b'].map((id) => ({ id, on: true }));
const first = list();
const seen = markStartup(first, { seen: null, off: [] }, now);
assert.ok(first.every((p) => !p.isNew), 'nothing is new the first time');
const second = [...list(), { id: 'c', on: true }];
markStartup(second, { seen, off: ['b'] }, now);
assert.deepEqual(second.map((p) => [p.isNew, p.back]), [[false, false], [false, true], [true, false]]);

// ── Advice for a small, full computer and for a healthy one ──
const GB = 2 ** 30, pc = (used, avail) => ({ mem: { total: 4 * GB, used: used * GB }, swap: { used: 2 * GB }, drives: [{ mount: '/', size: 100 * GB, avail: avail * GB }], cores: 4, liveFrom: 15, cpu: 20, startup: 12, cleanable: 3e9 });
assert.deepEqual(advise(pc(3.8, 3)).map((i) => `${i.id} ${i.level}`), ['memory bad', 'disk bad', 'swap warn', 'startup warn', 'clean warn', 'calm tip', 'cpu ok']);
assert.ok(advise({ ...pc(1, 60), startup: 3, cleanable: 0, liveFrom: 50 }).every((i) => i.level === 'ok'));

// ── The real cleaner. Never "temp" here: that is this computer's own folder. ──
const routes = {};
startSystemStats();
attachOptimize({ get: (p, fn) => { routes[p] = fn; }, post: (p, fn) => { routes[p] = fn; } });
const call = (p, body) => new Promise((resolve) => { let code = 200; const res = { set() {}, status(c) { code = c; return res; }, json: (j) => resolve({ code, ...j }) }; routes[`/api/optimize${p}`]({ body }, res); });
if (process.platform === 'linux' && fs.existsSync(HELPER)) {
  const put = (p, size = 300_000) => { const f = path.join(dir, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size, 7)); return f; };
  const mine = put('Documents/letter.txt'), thumb = put('.cache/thumbnails/large/1.png'), trash = put('.local/share/Trash/files/old.txt');
  put('.config/autostart/music.desktop');
  fs.writeFileSync(path.join(dir, '.config/autostart/music.desktop'), '[Desktop Entry]\nName=Music\nExec=music\n');
  const group = (look, id) => look.groups.find((g) => g.id === id);
  let look = await call('/look');
  assert.ok(group(look, 'thumbs').size >= 300_000 && fs.existsSync(thumb), 'looking deletes nothing');
  const run = await call('/clean', { groups: ['thumbs'] });
  assert.ok(run.freed >= 300_000 && run.gone === 1 && !fs.existsSync(thumb));
  assert.ok(fs.existsSync(mine) && fs.existsSync(trash), 'only what was ticked');
  put('.cache/thumbnails/large/2.png', 500_000);
  look = await call('/look');
  assert.ok(group(look, 'thumbs').back >= 500_000 && group(look, 'trash').back === undefined, 'it says what came back');
  assert.equal(readState().runs.length, 1);

  assert.equal(look.startup.find((p) => p.name === 'Music').on, true);
  const off = await call('/startup', { id: 'music.desktop', on: false });
  assert.equal(off.startup.find((p) => p.name === 'Music').on, false);
  assert.match(fs.readFileSync(path.join(dir, '.config/autostart/music.desktop'), 'utf8'), /Hidden=true/);
  assert.equal((await call('/startup', { id: '../../Documents/letter.txt', on: false })).code, 500, 'only programs from the list');
}
for (const groups of [[], ['../..'], ['documents'], 'temp', undefined]) assert.equal((await call('/clean', { groups })).code, 400, `refused: ${groups}`);
for (const bad of [{ every: 'hour' }, { hour: 24 }, { day: '1' }, { kinds: ['/'] }]) assert.equal((await call('/schedule', bad)).code, 400);
const set = await call('/schedule', { every: 'week', day: 3, hour: 9, kinds: ['thumbs'] });
assert.ok(set.next > Date.now() && set.kinds.length === 1 && !isDue(readState(), Date.now()));
console.log('PASS schedule, cleaner and startup');

// ── The page ──
process.env.HOME = realHome; // the browser lives there
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || `${realHome}/schoolwork-agent/`)('playwright');
const client = new URL('../client/', import.meta.url), TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html' };
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(5000);
  const errors = [], sent = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let state = { canClean: true, every: 'off', day: 0, hour: 12, kinds: ['browser', 'trash'], runs: [], speed: [], next: null };
  let startup = [{ id: 'x', name: '<b>Music</b>', cmd: 'music', on: true, can: true, back: true }, { id: 'y', name: 'All', cmd: '', on: true, can: false }];
  const groups = [{ id: 'browser', size: 5e8, files: 9, waiting: 2e8, apps: ['Chrome'], back: 1e8, cleanedAt: Date.now() - 9e8 }, { id: 'temp', size: 3e9, files: 1, waiting: 0, apps: [] }, { id: 'trash', size: 1e8, files: 1, waiting: 0, apps: [] }];
  const look = () => ({ canClean: true, groups, admin: [{ id: 'apt', size: 5e8 }], startup, programs: [{ name: 'chrome', hint: '', count: 9, mem: 2e9 }], check: advise(pc(3.8, 3)) });
  await page.route('**/*', async (r) => {
    const { pathname } = new URL(r.request().url()), body = r.request().method() === 'POST' ? r.request().postDataJSON() : null;
    if (body) sent.push([pathname.replace('/api/optimize', ''), body]);
    if (pathname === '/api/optimize') return r.fulfill({ json: state });
    if (pathname === '/api/optimize/look') return r.fulfill({ json: look() });
    if (pathname === '/api/optimize/schedule') { state = { ...state, ...body, next: body.every === 'off' ? null : Date.now() + 9e7 }; return r.fulfill({ json: state }); }
    if (pathname === '/api/optimize/clean') return r.fulfill({ json: { freed: 6e8, failed: 2 } });
    if (pathname === '/api/optimize/startup') { startup = startup.map((p) => (p.id === body.id ? { ...p, on: body.on, back: false } : p)); return r.fulfill({ json: { startup } }); }
    if (pathname === '/api/optimize/speed') return r.fulfill({ json: { speed: [{ at: 1, one: 110, all: 400, memory: 6, disk: 90 }, { at: 0, one: 100, all: 400, memory: 6, disk: null }] } });
    if (pathname.startsWith('/api/')) return r.fulfill({ json: {} });
    const file = pathname === '/optimize' ? 'optimize.html' : pathname.slice(1);
    try { return r.fulfill({ body: await readFile(new URL(file, client)), contentType: TYPES[file.split('.').pop()] || 'application/octet-stream' }); } catch { return r.fulfill({ status: 404, body: '' }); }
  });
  await page.goto('http://dash.test/optimize');
  await page.waitForSelector('#clean .op-size');
  await page.waitForSelector('.shared-side.open [data-shared-app=optimize]');
  assert.equal(await page.textContent('.op-verdict'), '5 things to look at');
  const clean = await page.textContent('#clean .op-list');
  assert.match(clean, /Close Chrome to clean 191 MB more\. 95 MB came back since/);
  assert.match(clean, /sudo apt clean/);

  // The trash asks once more; only ticked groups are sent.
  assert.equal(await page.textContent('#go'), 'Clean 572 MB');
  await page.click('#go');
  assert.equal(await page.textContent('#go'), 'Yes, empty the trash too');
  assert.equal(sent.length, 0, 'nothing is deleted yet');
  await page.click('#go');
  await page.waitForFunction(() => /Freed 572 MB. 2 files/.test(document.querySelector('#done').textContent));
  assert.deepEqual(sent.shift(), ['/clean', { groups: ['browser', 'trash'] }]);
  await page.waitForFunction(() => !document.querySelector('#again').disabled);
  await page.click('#clean li:nth-child(3) .op-text');
  await page.waitForFunction(() => document.querySelector('#go').textContent === 'Clean 477 MB');
  assert.deepEqual(sent.shift(), ['/schedule', { kinds: ['browser'] }]);

  await page.click('.op-seg [value=week]');
  await page.waitForSelector('#day:visible');
  assert.match(await page.textContent('#next'), /^Next time: /);
  sent.length = 0;
  assert.equal(await page.locator('#startup b b').count(), 0, 'a name is only ever text');
  await page.click('#startup .op-switch:not(:disabled)');
  await page.waitForSelector('#startup [aria-checked=false]');
  assert.deepEqual(sent.shift(), ['/startup', { id: 'x', on: false }]);
  await page.click('#test');
  await page.waitForSelector('.op-speed dd');
  assert.match(await page.textContent('.op-speed'), /10% faster than last time.*An SSD would help most/s);

  await page.setViewportSize({ width: 360, height: 760 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'fits a small phone');
  assert.deepEqual(errors, []);
  console.log('PASS Optimize page');
} finally { await browser.close(); }
process.exit(0);
