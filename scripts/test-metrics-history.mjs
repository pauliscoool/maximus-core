// The history behind the dashboard graphs: reads traffic on each system, answers "since", survives a restart.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'metrics-'));
process.env.ASSISTANT_DATA_DIR = dir;
const now = Date.now();
fs.writeFileSync(path.join(dir, 'metrics-history.json'), JSON.stringify([
  { t: now - 2 * 60 * 60 * 1000, c: 1, m: 1, l: 1, rx: 1, tx: 1 }, // too old: dropped
  { t: now - 60_000, c: 42, m: 50, l: 1, rx: 10, tx: 20 },
]));
const { parseNet, record, startMetricsHistory, getMetricsHistory } = await import('../server/metrics-history.js');

assert.deepEqual(parseNet(`Inter-|   Receive  |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999 1 0 0 0 0 0 0 999 1 0 0 0 0 0 0
  eth0: 1000 1 0 0 0 0 0 0 200 1 0 0 0 0 0 0
 wlan0: 30 1 0 0 0 0 0 0 4 1 0 0 0 0 0 0`, 'linux'), { rx: 1030, tx: 204 });
assert.deepEqual(parseNet(`Name  Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0   16384 <Link#1>                        5000     0     999999     5000     0     999999     0
en0   1500  <Link#6>    00:00:00:00:00:00   9000     0       7000     8000     0        600     0
en0   1500  192.0.2       192.0.2.10        9000     -       7000     8000     -        600     -
utun0 1380  <Link#9>                          10     0         50       10     0          5     0`, 'darwin'), { rx: 7050, tx: 605 });
assert.deepEqual(parseNet('Schnittstellenstatistik\r\n\r\n           Empfangen   Gesendet\r\n\r\nBytes      123456      7890\r\nUnicastpakete   55   66\r\n', 'win32'), { rx: 123456, tx: 7890 });
assert.equal(parseNet('nothing', 'win32'), null);

startMetricsHistory();
assert.deepEqual(getMetricsHistory().samples.map((s) => s.c), [42]);
record({ t: now + 1, c: 7, m: 50, l: 1, rx: 0, tx: 0 });
assert.deepEqual(getMetricsHistory(now).samples.map((s) => s.c), [7]);
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
// Stopped with a signal, as every restart does: the newest reading is saved and the program still ends by that signal.
const { spawnSync } = await import('node:child_process');
const stopped = spawnSync(process.execPath, ['--input-type=module', '-e', `import { record, startMetricsHistory } from ${JSON.stringify(new URL('../server/metrics-history.js', import.meta.url).href)};
startMetricsHistory(); record({ t: Date.now(), c: 77, m: 50, l: 1, rx: 0, tx: 0 }); process.kill(process.pid, 'SIGTERM'); setTimeout(() => {}, 5000);`], { env: process.env, timeout: 10000 });
if (process.platform !== 'win32') {
  assert.equal(stopped.signal, 'SIGTERM');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'metrics-history.json'), 'utf8')).at(-1).c, 77);
}
console.log('ok');
process.exit(0);
