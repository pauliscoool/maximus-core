// The Network page: interfaces, live connections, listening ports and Tailscale devices, on Linux, macOS and Windows.
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import { IS_LINUX, IS_WINDOWS } from './platform.js';
import { readNet } from './metrics-history.js';
import { tailscaleStatus } from './private-access.js';

const run = (cmd, args, timeout = 5000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout) => resolve(stdout || ''));
});
/** "1.2.3.4:80", "[::1]:80" and macOS's "1.2.3.4.80". */
const splitAddr = (a, sep = ':') => { const i = a.lastIndexOf(sep); return { ip: a.slice(0, i).replace(/^\[|\]$/g, ''), port: a.slice(i + 1) }; };
const row = (l, r, proc) => ({ localPort: l.port, remoteIP: r.ip, remotePort: r.port, proc });

/** `ss -tnpH` text. Listening rows carry the state column, established ones do not. */
export function parseSs(established, listening) {
  const proc = (col) => (/\(\("([^"]+)"/.exec(col || '') || [])[1] || '';
  const lines = (t) => t.split('\n').filter(Boolean).map((l) => l.trim().split(/\s+/));
  return {
    connections: lines(established).map((c) => row(splitAddr(c[2] || ''), splitAddr(c[3] || ''), proc(c[4]))),
    listening: lines(listening).map((c) => { const l = splitAddr(c[3] || ''); return { addr: l.ip, port: Number(l.port), proc: proc(c[5]) }; }),
  };
}

/** `netstat -ano` (Windows, any language) or `netstat -an -p tcp` (macOS). */
export function parseNetstat(text, windows) {
  const connections = [], listening = [];
  for (const line of text.split('\n')) {
    const c = line.trim().split(/\s+/);
    if (!/^tcp/i.test(c[0])) continue;
    const [local, remote] = windows ? [splitAddr(c[1] || ''), splitAddr(c[2] || '')] : [splitAddr(c[3] || '', '.'), splitAddr(c[4] || '', '.')];
    if (remote.port === '0' || remote.port === '*') listening.push({ addr: local.ip, port: Number(local.port), proc: '' });
    else if (!/WAIT|SYN|CLOS|FIN|LAST/i.test(c[windows ? 3 : 5] || '')) connections.push(row(local, remote, ''));
  }
  return { connections, listening };
}

async function interfaces() {
  const ips = Object.fromEntries(Object.entries(os.networkInterfaces())
    .map(([name, list]) => [name, { ip: list.find((a) => a.family === 'IPv4')?.address || '', up: 'UP' }]));
  if (!IS_LINUX) {
    // shortcut: one total for all networks, split it per interface if somebody needs that on macOS or Windows
    const all = await readNet().catch(() => null);
    const main = Object.entries(ips).find(([, i]) => i.ip && !i.ip.startsWith('127.'));
    return all ? [{ name: 'All networks', ...all, ...main?.[1] }] : [];
  }
  return fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).map((l) => {
    const [name, rest] = l.split(':');
    if (!rest) return null;
    const f = rest.trim().split(/\s+/).map(Number);
    return { name: name.trim(), rx: f[0], tx: f[8], ...ips[name.trim()] };
  }).filter((i) => i && i.name !== 'lo' && !/^(veth|br-|docker)/.test(i.name));
}

async function sockets() {
  if (IS_LINUX) return parseSs(...await Promise.all([run('ss', ['-tnpH', 'state', 'established']), run('ss', ['-tlnpH'])]));
  return parseNetstat(await run('netstat', IS_WINDOWS ? ['-ano'] : ['-an', '-p', 'tcp']), IS_WINDOWS);
}

async function tailscale() {
  const { data } = await tailscaleStatus();
  if (!data?.Self) return null;
  const peer = (p) => ({ name: (p.DNSName || p.HostName || '').split('.')[0], ip: (p.TailscaleIPs || [])[0] || '', os: p.OS || '', online: !!p.Online, exit: !!p.ExitNode });
  return {
    state: data.BackendState,
    self: peer({ ...data.Self, Online: true }),
    peers: Object.values(data.Peer || {}).map(peer).sort((a, b) => b.online - a.online || a.name.localeCompare(b.name)),
  };
}

export function attachNetworkOverview(app, requireAuth) {
  app.get('/api/network/overview', requireAuth, async (req, res) => {
    const [ifaces, { connections, listening }, ts] = await Promise.all([
      interfaces().catch(() => []), sockets(), tailscale().catch(() => null)]);
    res.set('Cache-Control', 'no-store').json({
      interfaces: ifaces, connections, listening: listening.filter((l) => l.port).sort((a, b) => a.port - b.port), tailscale: ts, now: Date.now(),
    });
  });
}
