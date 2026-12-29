// Nothing the dashboard starts may open a window on Windows. Run: node scripts/test-hide-windows.mjs
import assert from 'node:assert/strict';
import cp, { ChildProcess } from 'node:child_process';
import fs from 'node:fs';

const asked = [];
const real = ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn = function record(options) { asked.push(options.windowsHide); return real.call(this, options); };
await import('../server/hide-windows.js');
const node = process.execPath;
const ends = (child) => new Promise((done) => { child.on('close', done); });
await Promise.all([
  ends(cp.spawn(node, ['-v'])),
  ends(cp.spawn(node, ['-v'], { windowsHide: false, detached: true })),
  ends(cp.execFile(node, ['-v'])),
  ends(cp.exec(`"${node}" -v`)),
  ends(cp.fork(import.meta.filename.replace('test-hide-windows', 'collect-strings'), ['--help'], { silent: true })),
]);
assert.deepEqual(asked, [true, true, true, true, true]);

const server = new URL('../server/', import.meta.url);
for (const file of ['index.js', 'terminal-daemon.js']) {
  assert.match(fs.readFileSync(new URL(file, server), 'utf8'), /^import '\.\/hide-windows\.js';/, `${file} loads it first`);
}
for (const file of fs.readdirSync(server).filter((f) => f.endsWith('.js'))) {
  for (const line of fs.readFileSync(new URL(file, server), 'utf8').split('\n')) {
    if (/\b(exec|execFile|spawn)Sync\(/.test(line) && !line.includes("'systemctl'")) assert.match(line, /windowsHide: true/, `${file}: ${line.trim()}`);
  }
}
console.log('no windows on Windows: OK');
