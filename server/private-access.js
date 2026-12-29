// The dashboard can run commands on this computer, so it is reachable in exactly two ways: from this computer, or over
// https through Tailscale on the owner's own devices. There is no setting that changes this, on purpose.
//   1. It only listens on this computer (127.0.0.1 and ::1), never on Wi-Fi or the internet.
//   2. Every request and terminal connection is checked: anything that came through a tunnel, another proxy, Tailscale
//      Funnel or under a foreign name is refused, and plain http from another device is sent to https.
//   3. If Funnel is ever switched on for the dashboard, it is switched off again.
//   4. If someone takes this lock out of server/index.js, the dashboard stops (assertPrivate, checked every minute).
import fs from 'fs';
import http from 'http';
import net from 'net';
import os from 'os';
import { execFile } from 'child_process';

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);
// Added by proxies and tunnels. A browser on this computer sends none of them.
const PROXY_HEADERS = [
  'forwarded', 'via', 'x-real-ip', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-server',
  'x-original-host', 'true-client-ip', 'cdn-loop', 'cf-connecting-ip', 'cf-ray', 'cf-visitor',
];
const TAILSCALE_ONLY = new Set(['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto']);

const tailnet = new net.BlockList();
tailnet.addSubnet('100.64.0.0', 10, 'ipv4');
tailnet.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6');
const onTailnet = (ip) => Boolean(net.isIP(ip)) && tailnet.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

/** 'ok', 'https' (right visitor, but not encrypted) or 'blocked'. */
export function checkRequest(req) {
  if (!LOOPBACK.test(req.socket?.remoteAddress || '')) return 'blocked';
  const h = req.headers;
  if (Object.keys(h).some((k) => k.startsWith('tailscale-funnel'))) return 'blocked';
  const host = String(h.host || '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const proxied = PROXY_HEADERS.filter((k) => h[k] !== undefined);
  if (!proxied.length) return LOCAL_NAMES.has(host) ? 'ok' : 'blocked';
  if (proxied.some((k) => !TAILSCALE_ONLY.has(k))) return 'blocked';
  // Tailscale's own names: machine.tailnet.ts.net, or just "machine".
  if (!host.endsWith('.ts.net') && !/^[a-z0-9-]+$/.test(host)) return 'blocked';
  if (host === 'localhost' || !onTailnet(String(h['x-forwarded-for'] || ''))) return 'blocked';
  return h['x-forwarded-proto'] === 'https' ? 'ok' : 'https';
}

const page = (title, text) => `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${title}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0d0d;color:#fff;font:16px/1.5 system-ui,sans-serif">
<main style="max-width:420px;padding:24px"><h1 style="font-size:22px">${title}</h1><p style="color:#b5b5b5">${text}</p></main></html>`;

let server = null;
let origin = ''; // this computer's https address, once Tailscale serves the dashboard

/** The only way server/index.js starts listening. */
export function createPrivateServer(app) {
  server = http.createServer((req, res) => {
    const verdict = checkRequest(req);
    if (verdict === 'ok') return app(req, res);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (verdict === 'https' && origin && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(302, { Location: origin + (req.url.startsWith('/') ? req.url : '/') });
      return res.end();
    }
    res.writeHead(403);
    res.end(verdict === 'https'
      ? page('This page needs https', 'Open the address that starts with https:// instead. You find it in Settings, Private access.')
      : page('This dashboard is private', 'It only opens on its own computer, or through Tailscale on the owner’s devices.'));
  });
  server.prependListener('upgrade', (req, socket) => { if (checkRequest(req) !== 'ok') socket.destroy(); });
  return server;
}

export function listenPrivately(port, ready) {
  server.listen(port, '127.0.0.1', ready);
  // "localhost" is ::1 first on some computers, and Windows waits before trying the other one.
  net.createServer((socket) => server.emit('connection', socket)).on('error', () => {}).listen(port, '::1');
}

/** Called every minute by the updater, which AI agents may not change. */
export function assertPrivate() {
  const { address } = server?.address() || {};
  if (LOOPBACK.test(address || '')) return;
  console.error('Stopped: the private-access lock was taken out of server/index.js, so other people could reach this computer.');
  process.exit(1);
}

// ── Tailscale ────────────────────────────────────────────────────────────────
const PLACES = [
  'tailscale',
  'C:\\Program Files\\Tailscale\\tailscale.exe',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/usr/local/bin/tailscale',
  '/opt/homebrew/bin/tailscale',
];

/** Runs the Tailscale command. `code` is 'ENOENT' when it isn't installed; `until` ends a command that would wait. */
function tailscale(args, { until, timeout = 15_000 } = {}) {
  const run = (file) => new Promise((done) => {
    const options = { timeout, windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: '1' } };
    const child = execFile(file, args, options, (err, stdout, stderr) => done({ code: err ? err.code ?? 'stopped' : 0, stdout, text: `${stdout}\n${stderr}` }));
    let seen = '';
    const watch = (chunk) => { seen += chunk; if (until?.test(seen)) child.kill(); };
    child.stdout?.on('data', watch);
    child.stderr?.on('data', watch);
  });
  return PLACES.filter((p) => p === 'tailscale' || fs.existsSync(p))
    .reduce(async (last, file) => ((await last).code === 'ENOENT' ? run(file) : last), Promise.resolve({ code: 'ENOENT', stdout: '', text: '' }));
}
const json = async (...args) => { const r = await tailscale(args); try { return { ...r, data: JSON.parse(r.stdout) }; } catch { return { ...r, data: null }; } };
export const tailscaleStatus = () => json('status', '--json');

const target = (port) => `http://127.0.0.1:${port}`;
const isOurs = (proxy, port) => [target(port), `http://localhost:${port}`].includes(String(proxy || '').replace(/\/$/, ''));
/** The addresses in Tailscale's serve settings that lead to this dashboard. */
function served(config, port) {
  return Object.entries(config?.Web || {}).flatMap(([address, web]) => {
    const [name, p] = [address.slice(0, address.lastIndexOf(':')), Number(address.slice(address.lastIndexOf(':') + 1))];
    if (!isOurs(web.Handlers?.['/']?.Proxy, port)) return [];
    return [{
      address, port: p, https: Boolean(config.TCP?.[p]?.HTTPS), funnel: Boolean(config.AllowFunnel?.[address]),
      alone: Object.keys(web.Handlers).length === 1, url: `https://${name}${p === 443 ? '' : `:${p}`}`,
    }];
  });
}

/** What the owner has to do next: install, signin, enable, or ready with the https address. */
export async function accessState(port) {
  const { code, data } = await json('status', '--json');
  if (code === 'ENOENT') return { step: 'install', platform: process.platform };
  if (data?.BackendState !== 'Running') {
    return { step: 'signin', platform: process.platform, url: /^https:\/\/\S+$/.test(data?.AuthURL || '') ? data.AuthURL : '' };
  }
  const config = (await json('serve', 'status', '--json')).data;
  const found = served(config, port);
  for (const open of found.filter((s) => s.funnel && s.alone)) {
    console.warn('[private-access] Tailscale Funnel was on for the dashboard. Turned it off.');
    await tailscale(['serve', '--bg', `--https=${open.port}`, target(port)]); // "serve" replaces "funnel" on that port
  }
  origin = found.find((s) => s.https)?.url || '';
  return origin ? { step: 'ready', url: origin } : { step: 'enable', config };
}

async function enable(port) {
  const state = await accessState(port);
  if (state.step !== 'enable') return state;
  const taken = (p) => Boolean(state.config?.TCP?.[p]);
  const httpsPort = [443, 8443, 10000, 8444].find((p) => !taken(p));
  if (!httpsPort) return { step: 'failed', message: 'Tailscale already uses every usual https port on this computer.' };

  const link = /https:\/\/login\.tailscale\.com\/f\/\S+/;
  const result = await tailscale(['serve', '--bg', `--https=${httpsPort}`, target(port)], { until: link, timeout: 30_000 });
  if (link.test(result.text)) return { step: 'approve', url: result.text.match(link)[0] };
  if (/access denied|operator|must be root|permission/i.test(result.text) && process.platform === 'linux') {
    return { step: 'permission', command: `sudo tailscale set --operator=${os.userInfo().username}` };
  }
  if (result.code !== 0) return { step: 'failed', message: result.text.trim().split('\n').slice(-3).join(' ').slice(0, 300) || 'Tailscale did not answer.' };
  // Typing the name without https lands on the dashboard too, which answers with the https address.
  if (!taken(80)) await tailscale(['serve', '--bg', '--http=80', target(port)]);
  const ready = await accessState(port);
  // The first https visit makes the certificate, which takes a few seconds. Do it now, not when the owner opens the page.
  if (ready.url) fetch(`${ready.url}/api/ready`, { signal: AbortSignal.timeout(90_000) }).catch(() => {});
  return ready;
}

/** Routes for Settings and the setup screen. Everything under /api already needs a sign-in. */
export function attachPrivateAccess(app, port) {
  const answer = (work) => async (req, res) => {
    try {
      const { config, ...state } = await work(port);
      res.json(state);
    } catch (err) {
      res.status(500).json({ step: 'failed', message: err.message });
    }
  };
  app.get('/api/private-access', answer(accessState));
  app.post('/api/private-access/enable', answer(enable));
  const look = () => accessState(port).catch(() => {});
  look();
  setInterval(look, 5 * 60_000).unref();
}
