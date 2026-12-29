// The Logs and Network pages: reading a log file, following it, and the connection lists of all three systems.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tailFile, followFile } from '../server/log-sources.js';
import { parseNetstat, parseSs } from '../server/network-overview.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logs-'));
const log = path.join(dir, 'server.log');
fs.writeFileSync(log, 'one\r\ntwo\n\nthree\n');
assert.deepEqual(tailFile(log, 2), ['two', 'three']);
fs.writeFileSync(log, `${'x'.repeat(99)}\n`.repeat(20_000)); // 2 MB: only the end is read, and no cut line
assert.ok(tailFile(log, 1000).every((l) => l.length === 99));

const wait = () => new Promise((r) => setTimeout(r, 60));
const got = [];
const stop = followFile(log, (l) => got.push(l), 10);
fs.appendFileSync(log, 'new a\nhal'); await wait();
fs.appendFileSync(log, 'f\n'); await wait();
fs.writeFileSync(log, 'fresh\n'); await wait(); // replaced by an update
stop();
assert.deepEqual(got, ['new a', 'half', 'fresh']);

assert.deepEqual(parseSs(
  '0 0 192.0.2.5:51000 198.51.100.7:443 users:(("node",pid=1,fd=2))\n0 0 [2001:db8::1]:22 [2001:db8::2]:60000',
  'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=1,fd=3))\n'), {
  connections: [
    { localPort: '51000', remoteIP: '198.51.100.7', remotePort: '443', proc: 'node' },
    { localPort: '22', remoteIP: '2001:db8::2', remotePort: '60000', proc: '' }],
  listening: [{ addr: '127.0.0.1', port: 3000, proc: 'node' }],
});
assert.deepEqual(parseNetstat(`
Aktive Verbindungen
  Proto  Lokale Adresse         Remoteadresse          Status           PID
  TCP    0.0.0.0:135            0.0.0.0:0              ABHÖREN          1000
  TCP    [::]:445               [::]:0                 ABHÖREN          4
  TCP    192.0.2.5:51000        198.51.100.7:443       HERGESTELLT      2000
  TCP    192.0.2.5:51001        198.51.100.7:443       TIME_WAIT        0
  UDP    0.0.0.0:53             *:*                                     1
`, true), {
  connections: [{ localPort: '51000', remoteIP: '198.51.100.7', remotePort: '443', proc: '' }],
  listening: [{ addr: '0.0.0.0', port: 135, proc: '' }, { addr: '::', port: 445, proc: '' }],
});
assert.deepEqual(parseNetstat(`Active Internet connections (including servers)
Proto Recv-Q Send-Q  Local Address          Foreign Address        (state)
tcp4       0      0  192.0.2.5.52345        198.51.100.7.443       ESTABLISHED
tcp4       0      0  127.0.0.1.3000         *.*                    LISTEN
tcp46      0      0  *.8080                 *.*                    LISTEN
`, false), {
  connections: [{ localPort: '52345', remoteIP: '198.51.100.7', remotePort: '443', proc: '' }],
  listening: [{ addr: '127.0.0.1', port: 3000, proc: '' }, { addr: '*', port: 8080, proc: '' }],
});
fs.rmSync(dir, { recursive: true });
console.log('logs and network: ok');
