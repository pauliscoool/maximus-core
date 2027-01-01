// Shows a running app on the owner's other devices. The app itself only answers this computer; this is a door in front of it that
// opens for the signed-in owner only, reached over https through Tailscale. Never public: no Funnel, and it listens on 127.0.0.1.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { findCli } from '../cli-path.js';
import { dataDir } from '../platform.js';
import { listening } from './run.js';

const run = promisify(execFile);
const FILE = path.join(dataDir(), 'project-previews.json'); // the doors this dashboard opened, so a crash leaves none behind
const FIRST = 9510, LAST = 9589;
const doors = new Map(); // project -> { door, server, port }

const tailscale = () => findCli('tailscale') || ['/Applications/Tailscale.app/Contents/MacOS/Tailscale', 'C:\\Program Files\\Tailscale\\tailscale.exe'].find((f) => fs.existsSync(f));
async function ts(...args) {
  const bin = tailscale();
  if (!bin) throw new Error('Tailscale is not on this computer.');
  try { return (await run(bin, args, { timeout: 15_000, windowsHide: true })).stdout; } catch (err) {
    const said = `${err.stderr || ''}${err.stdout || ''}`;
    throw new Error(/denied|operator/i.test(said) ? 'Tailscale does not let the dashboard do this. Run once in a terminal: sudo tailscale set --operator=$USER' : said.trim().split('\n')[0] || 'Tailscale did not answer.');
  }
}
const mine = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return []; } };
const remember = (list) => fs.writeFileSync(FILE, JSON.stringify(list));
async function shut(door) {
  const serve = JSON.parse(await ts('serve', 'status', '--json') || '{}');
  const goes = Object.entries(serve.Web || {}).find(([host]) => host.endsWith(`:${door}`))?.[1]?.Handlers?.['/']?.Proxy;
  if (goes === `http://127.0.0.1:${door}`) await ts('serve', `--https=${door}`, 'off'); // only if it is still ours
  remember(mine().filter((d) => d !== door));
}

/** `mayEnter(req)` resolves true for the signed-in owner. */
export function createPreviews({ mayEnter }) {
  const strip = (cookie = '') => cookie.split(/;\s*/).filter((c) => c && !/^(connect\.sid|maximus[\w.-]*|sid)=/i.test(c)).join('; ');
  function pass(req, port, host) {
    const headers = { ...req.headers, host: `localhost:${port}` };
    if (headers.origin) headers.origin = `http://localhost:${port}`;
    if (headers.cookie) headers.cookie = strip(headers.cookie); // the app never sees the dashboard's sign-in
    if (!headers.cookie) delete headers.cookie;
    for (const h of Object.keys(headers)) if (/^(x-forwarded-|tailscale-)/.test(h)) delete headers[h];
    return { host, port, path: req.url, method: req.method, headers };
  }

  async function open(project, port) {
    const old = doors.get(project);
    if (old) { old.port = port; return old.door; }
    const serve = JSON.parse(await ts('serve', 'status', '--json') || '{}'), taken = new Set([...Object.keys(serve.TCP || {}).map(Number), ...[...doors.values()].map((d) => d.door)]);
    for (const c of Object.values(serve.Foreground || {})) for (const p of Object.keys(c.TCP || {})) taken.add(Number(p));
    let door = FIRST;
    while (taken.has(door) || await listening(door)) if (++door > LAST) throw new Error('Too many previews are open. Stop a project first.');
    const entry = { door, port };
    entry.server = http.createServer(async (req, res) => {
      if (!await mayEnter(req)) return res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Sign in to the dashboard first, then open this preview from Projects.');
      const host = await listening(entry.port);
      if (!host) return res.writeHead(502, { 'Content-Type': 'text/html; charset=utf-8' }).end('<meta http-equiv="refresh" content="2"><body style="font:15px system-ui;padding:2em">The app is not answering right now. This page tries again by itself.');
      const up = http.request(pass(req, entry.port, host), (from) => {
        const headers = { ...from.headers };
        if (headers.location) headers.location = headers.location.replace(new RegExp(`^https?://(localhost|127\\.0\\.0\\.1):${entry.port}`), '');
        res.writeHead(from.statusCode, headers);
        from.pipe(res);
      }).on('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
      res.on('close', () => up.destroy());
      req.pipe(up);
    }).on('upgrade', async (req, socket, head) => {
      socket.on('error', () => {});
      const host = await mayEnter(req) && await listening(entry.port);
      if (!host) return socket.destroy();
      http.request(pass(req, entry.port, host)).on('upgrade', (from, other, first) => {
        socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(from.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
        if (first.length) socket.write(first);
        if (head.length) other.write(head);
        other.on('error', () => socket.destroy()).on('close', () => socket.destroy()).pipe(socket).pipe(other);
        socket.on('close', () => other.destroy());
      }).on('response', () => socket.destroy()).on('error', () => socket.destroy()).end();
    });
    await new Promise((resolve, reject) => entry.server.on('error', reject).listen(door, '127.0.0.1', resolve));
    doors.set(project, entry);
    remember([...mine(), door]);
    try { await ts('serve', '--bg', '--yes', `--https=${door}`, `http://127.0.0.1:${door}`); } catch (err) { await close(project); throw err; }
    return door;
  }
  async function close(project) {
    const entry = doors.get(project);
    if (!entry) return;
    doors.delete(project);
    entry.server.close();
    entry.server.closeAllConnections();
    try { await shut(entry.door); } catch (err) { console.warn('[projects] preview not closed:', err.message); }
  }
  /** At the start: doors left open by a dashboard that was stopped. */
  const tidy = async () => { for (const door of mine()) try { await shut(door); } catch {} };
  return { open, close, tidy, doorOf: (project) => doors.get(project)?.door || null };
}
