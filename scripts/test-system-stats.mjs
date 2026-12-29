// The system numbers (server/system-stats.js): when a card is live, the Rust helper, and the readers used without it.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
process.env.ASSISTANT_DATA_DIR = dir;
const { judge, attachSystemStats } = await import(`../server/system-stats.js`);

// Live from 15%, quiet after 10 seconds under 12%, and quiet means the average of 30 seconds.
const card = {};
const at = (t, v) => { judge(card, v, v, t * 1000); return [card.live || false, card.value]; };
assert.deepEqual(at(0, 5), [false, 5], 'the first reading shows at once');
assert.deepEqual(at(5, 14.9), [false, 5], 'under 15%: nothing moves');
assert.deepEqual(at(30, 7.1), [false, 11], 'then the average');
assert.deepEqual(at(32, 15), [true, 15], '15% is live');
assert.deepEqual(at(34, 13), [true, 13], 'between 12 and 15 it stays live');
assert.deepEqual(at(36, 3), [true, 3]);
assert.deepEqual(at(40, 13), [true, 13], 'a short dip does not count');
assert.deepEqual(at(42, 3), [true, 3]);
assert.deepEqual(at(52, 3), [false, 3], 'quiet again');
assert.deepEqual(at(60, 4), [false, 3]);
assert.equal(judge({}, 0, 0, 0, 0).live, true, 'from 0%: always live');

// Every route, with the helper (when this system has a build) or without it.
const routes = {};
attachSystemStats({ get: (p, fn) => { routes[p] = fn; } });
const get = (p, query = {}) => new Promise((resolve, reject) => {
  routes[p]({ query }, { set() {}, json: resolve, status: () => ({ json: (e) => reject(new Error(e.error)) }) });
});
const now = await get('/api/metrics/now');
assert.ok(now.mem.used > 0 && now.mem.used < now.mem.total && now.drives[0].size > 0, 'memory and disk');
for (const key of ['cpu', 'mem', 'disk', 'netrx', 'nettx']) assert.ok(now.cards[key].value >= 0, key);
const busy = setInterval(() => { const end = Date.now() + 40; while (Date.now() < end); }, 50); // this test is a busy program
const { apps } = await get('/api/metrics/apps', { for: 'cpu' });
clearInterval(busy);
const me = apps.find((a) => a.p.some((p) => p[0] === process.pid));
assert.ok(me && me.mem > 1e6, 'this test is in the list');
assert.ok(apps.every((a) => a.cpu >= 0 && a.cpu <= 101 && a.n && a.c >= 1), 'sane numbers');
if (process.platform === 'linux') assert.ok(me.cpu > 1, `it is busy: ${me.cpu}`);
// Two windows asking at once: each still measures over a real stretch of time.
const both = await Promise.all(['cpu', 'netrx', 'gpu'].map((k) => get('/api/metrics/apps', { for: k })));
for (const b of both) assert.ok(b.apps.reduce((m, a) => m + a.cpu, 0) <= 105, 'no nonsense percentages');
const old = await get('/api/metrics');
assert.ok(old.cpu.percent >= 0 && old.mem.percent > 0 && old.processes.length && old.disk.size > 0, 'the older summary');
assert.ok((await get('/api/netspeed')).rxSec >= 0);
await new Promise((r) => setTimeout(r, 3500));
assert.ok((await get('/api/metrics/history')).samples.length >= 1, 'history');
console.log('ok');
process.exit(0);
