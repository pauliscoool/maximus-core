// Runs one project command outside the dashboard, so an app keeps running while the dashboard restarts.
// node host.js <job.json>   The job file says what to run; how it ended is written back into it.
import fs from 'node:fs';
import net from 'node:net';
import { execFile } from 'node:child_process';
import * as pty from 'node-pty';

const file = process.argv[2];
const job = JSON.parse(fs.readFileSync(file, 'utf8'));
const WIN = process.platform === 'win32';
const KEEP = 400_000; // characters of output
let out = '';
const clients = new Set();

// cmd.exe, not PowerShell: it knows && and leaves quotes alone.
const child = WIN
  ? pty.spawn(process.env.ComSpec || 'cmd.exe', `/d /s /c "${job.command}"`, { cols: job.cols, rows: job.rows, cwd: job.cwd, env: job.env })
  : pty.spawn('/bin/sh', ['-c', job.command], { name: 'xterm-256color', cols: job.cols, rows: job.rows, cwd: job.cwd, env: job.env });

const save = (more) => {
  const { env, ...rest } = job; // the environment is only needed once and may hold keys
  fs.writeFileSync(file, JSON.stringify({ ...rest, pid: child.pid, host: process.pid, ...more }), { mode: 0o600 });
};
const tell = (msg) => { const line = `${JSON.stringify(msg)}\n`; for (const c of clients) c.write(line); };

child.onData((data) => {
  out = (out + data).slice(-KEEP);
  tell({ type: 'out', data });
});
let stopping = false;
child.onExit(({ exitCode, signal }) => {
  const end = { exitCode: stopping ? null : exitCode || (signal ? 128 + signal : 0), stopped: stopping, endedAt: Date.now() };
  try { fs.writeFileSync(`${file}.log`, out, { mode: 0o600 }); } catch {}
  try { save(end); } catch {} // the project may have been deleted meanwhile
  tell({ type: 'exit', ...end });
  setTimeout(() => process.exit(0), 150);
});

/** The command and everything it started. */
function kill(signal) {
  if (WIN) return execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  try { process.kill(-child.pid, signal); } catch {}
}
function stop() {
  if (stopping) return;
  stopping = true;
  kill('SIGINT');
  setTimeout(() => kill('SIGTERM'), 1500);
  setTimeout(() => kill('SIGKILL'), 4000);
}
process.on('SIGTERM', stop);

const server = net.createServer((socket) => {
  clients.add(socket);
  socket.write(`${JSON.stringify({ type: 'out', data: out, replay: true })}\n`);
  let rest = '';
  socket.setEncoding('utf8').on('data', (text) => {
    const lines = (rest + text).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'input') child.write(msg.data);
      else if (msg.type === 'resize') try { child.resize(msg.cols, msg.rows); } catch {}
      else if (msg.type === 'stop') stop();
    }
  });
  socket.on('close', () => clients.delete(socket)).on('error', () => {});
});
if (!WIN) try { fs.unlinkSync(job.sock); } catch {}
server.listen(job.sock, () => {
  if (!WIN) fs.chmodSync(job.sock, 0o600);
  save({ ready: true });
});
