// The Logs page: a quick snapshot, then a live stream of new lines. Linux journal, macOS log, Windows event log, and this
// dashboard's own log everywhere.
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { IS_LINUX, IS_WINDOWS, appRoot } from './platform.js';

const journal = (...args) => ({
  snapshot: (n) => ['journalctl', ['-n', String(n), '--no-pager', '-o', 'short-iso', ...args]],
  stream: ['journalctl', ['-f', '-n', '0', '--no-pager', '-o', 'short-iso', ...args]],
});
const macLog = (...args) => ({
  snapshot: () => ['log', ['show', '--last', '5m', '--style', 'syslog', ...args]],
  stream: ['log', ['stream', '--style', 'syslog', ...args]],
});
// Windows has no live event log command: the snapshot is what there is.
const winLog = (log) => ({
  snapshot: (n) => ['powershell', ['-NoProfile', '-Command',
    `[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-WinEvent -LogName '${log}' -MaxEvents ${n} | Sort-Object TimeCreated | ForEach-Object { '{0:yyyy-MM-ddTHH:mm:ss} {1}: {2} {3}' -f $_.TimeCreated, $_.ProviderName, $_.LevelDisplayName, (($_.Message -split '\\r?\\n')[0]) }`]],
});
const file = (...names) => ({ file: names.find((f) => fs.existsSync(f)) || names[0] });

/** What a source runs or reads on this computer; null when it has none. */
function source(name) {
  // systemd keeps the output of a service it runs; every other way of starting writes server.log.
  if (name === 'app') return IS_LINUX && process.env.JOURNAL_STREAM ? journal('--user', '-u', 'maximus-core') : file(path.join(appRoot(), 'server.log'));
  if (name === 'nginx') return file('/var/log/nginx/access.log', '/opt/homebrew/var/log/nginx/access.log', '/usr/local/var/log/nginx/access.log');
  if (IS_LINUX) {
    return {
      journal: journal(), kernel: journal('-k'),
      network: journal('_TRANSPORT=kernel', '+', '_SYSTEMD_UNIT=tailscaled.service', '+', '_SYSTEMD_UNIT=NetworkManager.service'),
    }[name];
  }
  if (IS_WINDOWS) return { journal: winLog('System'), kernel: null, network: winLog('Microsoft-Windows-NetworkProfile/Operational') }[name];
  return { journal: macLog(), kernel: macLog('--process', '0'), network: macLog('--process', 'configd') }[name];
}

const clean = (text) => text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('-- '));
const TAIL_BYTES = 512 * 1024;

/** The last `n` lines of a file, without reading a huge one whole. */
export function tailFile(name, n) {
  const fd = fs.openSync(name, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    const from = Math.max(0, size - TAIL_BYTES);
    const buf = Buffer.alloc(size - from);
    fs.readSync(fd, buf, 0, buf.length, from);
    const lines = clean(buf.toString('utf8'));
    return (from ? lines.slice(1) : lines).slice(-n); // a cut first line is not a line
  } finally { fs.closeSync(fd); }
}

/** Calls `line` for everything added to the file from now on. Returns the stop function. */
export function followFile(name, line, every = 1000) {
  const size = () => { try { return fs.statSync(name).size; } catch { return 0; } };
  let at = size(), rest = '';
  const timer = setInterval(() => {
    const now = size();
    if (now < at) { at = 0; rest = ''; } // emptied or replaced
    if (now === at) return;
    try {
      const fd = fs.openSync(name, 'r');
      const buf = Buffer.alloc(Math.min(now - at, TAIL_BYTES));
      fs.readSync(fd, buf, 0, buf.length, now - buf.length);
      fs.closeSync(fd);
      at = now;
      const lines = (rest + buf.toString('utf8')).split(/\r?\n/);
      rest = lines.pop();
      lines.filter((l) => l.trim()).forEach(line);
    } catch {}
  }, every);
  return () => clearInterval(timer);
}

const KNOWN = ['journal', 'app', 'nginx', 'network', 'kernel'];
const NONE = 'This log does not exist on this computer';

export function attachLogRoutes(app, requireAuth) {
  app.get('/api/logs/:source', requireAuth, (req, res) => {
    if (!KNOWN.includes(req.params.source)) return res.status(400).json({ error: 'Unknown source' });
    const n = Math.min(Math.max(parseInt(req.query.n, 10) || 300, 1), 1000);
    const src = source(req.params.source);
    if (!src) return res.json({ lines: [NONE] });
    if (src.file) {
      try { return res.json({ lines: tailFile(src.file, n) }); } catch { return res.json({ lines: [NONE] }); }
    }
    execFile(...src.snapshot(n), { timeout: 15000, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
      res.json({ lines: err && !stdout ? [NONE] : clean(stdout).slice(-n) });
    });
  });

  app.get('/api/logs/:source/stream', requireAuth, (req, res) => {
    if (!KNOWN.includes(req.params.source)) return res.status(400).end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n: connected\n\n');
    const send = (line) => res.write(`data: ${JSON.stringify(line)}\n\n`);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000);
    let stop = () => {};
    req.on('close', () => { clearInterval(heartbeat); stop(); });

    const src = source(req.params.source);
    if (src?.file) { stop = followFile(src.file, send); return; }
    if (!src?.stream) return; // nothing live here: stay open so the page does not keep reconnecting
    const child = spawn(...src.stream, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    stop = () => child.kill();
    let rest = '';
    child.stdout.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      clean(lines.join('\n')).forEach(send);
    });
    child.on('error', () => {}); // no such command on this computer: the snapshot already says so
    child.on('exit', () => { clearInterval(heartbeat); res.end(); });
  });
}
