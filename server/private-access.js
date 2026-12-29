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
import path from 'path';
import { execFile, spawn } from 'child_process';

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

/** For live connections: another website (or another app on this computer) must not open one with your cookie. */
export const sameOrigin = ({ origin, host, 'x-forwarded-host': forwarded }) => {
  if (!origin) return true; // not a browser
  try {
    const from = new URL(origin).host;
    return from === host || from === forwarded;
  } catch { return false; }
};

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

/** Runs the Tailscale command. `code` is 'ENOENT' when it isn't installed; `until` ends a
 *  command that would wait, `seen` gets what it wrote so far. */
function tailscale(args, { until, seen: tell, timeout = 15_000 } = {}) {
  const run = (file) => new Promise((done) => {
    const options = { timeout, windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: '1' } };
    const child = execFile(file, args, options, (err, stdout, stderr) => done({ code: err ? err.code ?? 'stopped' : 0, stdout, text: `${stdout}\n${stderr}` }));
    let seen = '';
    const watch = (chunk) => { seen += chunk; tell?.(seen); if (until?.test(seen)) child.kill(); };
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

const SIGN_IN = /https:\/\/login\.tailscale\.com\/a\/[\w-]+/;
const APPROVE = /https:\/\/login\.tailscale\.com\/f\/\S+/;
const platform = process.platform;
let installing = null; // Windows only: { asking } while it runs, { message } when it failed

/** This computer and the owner's other devices, for the Tailscale page. */
function devicesOf(data) {
  const device = (d) => ({ name: (d.DNSName || d.HostName || '').split('.')[0], os: d.OS || '', online: Boolean(d.Online), seen: Date.parse(d.LastSeen) || 0 });
  return {
    self: { ...device(data.Self || {}), online: true, expires: Date.parse(data.Self?.KeyExpiry) || 0 },
    devices: Object.values(data.Peer || {}).filter((d) => !d.ShareeNode).map(device)
      .map((d) => ({ ...d, seen: d.online ? 0 : Math.max(0, d.seen) })) // a time that keeps moving would redraw the page
      .sort((a, b) => b.online - a.online || a.name.localeCompare(b.name)),
  };
}

/** Where the setup is: install, installing, start, signin, off, enable, or ready with the https address. */
export async function accessState(port) {
  const { code, data } = await json('status', '--json');
  if (code === 'ENOENT') {
    if (installing?.message) return { step: 'installfailed', platform, message: installing.message };
    return installing ? { step: 'installing', platform, asking: installing.asking } : { step: 'install', platform };
  }
  if (!data || ['NoState', 'Starting'].includes(data.BackendState)) return { step: 'start', platform };
  if (data.BackendState === 'Stopped') return { step: 'off', platform };
  if (data.BackendState !== 'Running') {
    return { step: 'signin', platform, url: /^https:\/\/\S+$/.test(data.AuthURL || '') ? data.AuthURL : '' };
  }
  const config = (await json('serve', 'status', '--json')).data;
  const found = served(config, port);
  for (const open of found.filter((s) => s.funnel && s.alone)) {
    console.warn('[private-access] Tailscale Funnel was on for the dashboard. Turned it off.');
    await tailscale(['serve', '--bg', `--https=${open.port}`, target(port)]); // "serve" replaces "funnel" on that port
  }
  origin = found.find((s) => s.https)?.url || '';
  return origin ? { step: 'ready', url: origin, ...devicesOf(data) } : { step: 'enable', config };
}

/** Downloads Tailscale's own Windows setup, checks who signed it, and starts it. Windows asks the owner to allow it. */
async function installOnWindows() {
  installing = { asking: false };
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tailscale-setup-'));
    const file = path.join(dir, 'tailscale-setup.exe');
    const res = await fetch('https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe', { signal: AbortSignal.timeout(10 * 60_000) });
    if (!res.ok) throw new Error('Could not download Tailscale. Check the internet connection.');
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    installing = { asking: true };
    const script = [
      "$ErrorActionPreference = 'Stop'",
      '$s = Get-AuthenticodeSignature $env:TS_SETUP',
      "if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'O=\"?Tailscale') { exit 90 }",
      "try { $p = Start-Process $env:TS_SETUP -ArgumentList '/quiet' -Verb RunAs -PassThru -Wait } catch { exit 91 }",
      'exit $p.ExitCode',
    ].join('; ');
    const code = await new Promise((done) => {
      execFile('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15 * 60_000, env: { ...process.env, TS_SETUP: file } }, (err) => done(err ? err.code ?? 1 : 0));
    });
    if (code === 90) throw new Error('The download was not signed by Tailscale, so it was not opened.');
    if (code === 91) throw new Error('Windows asked for permission and did not get it. Try again and choose Yes.');
    const missing = (await tailscale(['version'])).code === 'ENOENT';
    if (missing || (code !== 0 && code !== 3010)) throw new Error(`Tailscale's setup stopped with code ${code}.`); // 3010: worked, wants a restart
    installing = null;
  } catch (err) {
    installing = { message: err.name === 'TimeoutError' || err.message === 'fetch failed' ? 'Could not download Tailscale. Check the internet connection.' : err.message };
  } finally {
    if (dir) try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

let opened = 0;
/** Tailscale's own window has to run on Windows and macOS before it connects. */
function openApp() {
  if (Date.now() - opened < 60_000) return; // the page asks every few seconds
  opened = Date.now();
  const [file, ...args] = platform === 'win32' ? ['C:\\Program Files\\Tailscale\\tailscale-ipn.exe'] : ['open', '-a', 'Tailscale'];
  spawn(file, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

let signingIn = null; // one sign-in at a time; it waits up to ten minutes for the owner
/** Asks Tailscale for a sign-in link and waits until the owner has signed in. Not "tailscale login": that adds this computer again. */
function signIn() {
  signingIn ||= new Promise((link) => {
    tailscale(['up'], { seen: (text) => { if (SIGN_IN.test(text)) link(text.match(SIGN_IN)[0]); }, timeout: 10 * 60_000 })
      .then(() => { signingIn = null; link(''); });
  });
  return signingIn;
}

const needsRoot = (text) => platform === 'linux' && /access denied|operator|must be root|permission|use sudo/i.test(text);
const permission = { step: 'permission', command: `sudo tailscale set --operator=${os.userInfo().username}` };

/** Does the next step that needs no person, and answers with what is left. The page calls it until it is ready. */
async function advance(port, req) {
  const state = await accessState(port);
  // Only a press installs. The page also asks here to see how far it is, and after a "No" that would ask Windows again and again.
  if (['install', 'installfailed'].includes(state.step) && platform === 'win32' && req.query.press) {
    if (!installing || installing.message) installOnWindows();
    return { step: 'installing', platform, asking: false };
  }
  if (state.step === 'start' && platform !== 'linux') openApp();
  if (state.step === 'signin' && !state.url) {
    const late = new Promise((done) => { setTimeout(done, 20_000, ''); });
    return { ...state, url: await Promise.race([signIn(), late]) };
  }
  if (state.step === 'off') {
    const result = await tailscale(['up'], { until: SIGN_IN, timeout: 30_000 });
    if (needsRoot(result.text)) return permission;
    return accessState(port);
  }
  return state.step === 'enable' ? enable(port, state) : state;
}

async function enable(port, state) {
  const taken = (p) => Boolean(state.config?.TCP?.[p]);
  const httpsPort = [443, 8443, 10000, 8444].find((p) => !taken(p));
  if (!httpsPort) return { step: 'failed', message: 'Tailscale already uses every usual https port on this computer.' };

  const result = await tailscale(['serve', '--bg', `--https=${httpsPort}`, target(port)], { until: APPROVE, timeout: 30_000 });
  if (APPROVE.test(result.text)) return { step: 'approve', url: result.text.match(APPROVE)[0] };
  if (needsRoot(result.text)) return permission;
  if (result.code !== 0) return { step: 'failed', message: result.text.trim().split('\n').slice(-3).join(' ').slice(0, 300) || 'Tailscale did not answer.' };
  // Typing the name without https lands on the dashboard too, which answers with the https address.
  if (!taken(80)) await tailscale(['serve', '--bg', '--http=80', target(port)]);
  const ready = await accessState(port);
  // The first https visit makes the certificate, which takes a few seconds. Do it now, not when the owner opens the page.
  if (ready.url) fetch(`${ready.url}/api/ready`, { signal: AbortSignal.timeout(90_000) }).catch(() => {});
  return ready;
}

/** Opens the https address the way a phone does, so a broken certificate or address shows up here first. */
async function test(port) {
  const state = await accessState(port);
  if (state.step !== 'ready') return { ok: false, step: state.step };
  const from = Date.now();
  try {
    const res = await fetch(`${state.url}/api/ready`, { signal: AbortSignal.timeout(60_000) });
    return { ok: res.ok, step: 'ready', ms: Date.now() - from };
  } catch {
    return { ok: false, step: 'ready' };
  }
}

/** Routes for the Tailscale page, Settings and the setup screen. Everything under /api already needs a sign-in. */
export function attachPrivateAccess(app, port) {
  const answer = (work) => async (req, res) => {
    try {
      const { config, ...state } = await work(port, req);
      res.json(state);
    } catch (err) {
      res.status(500).json({ step: 'failed', message: err.message });
    }
  };
  app.get('/api/private-access', answer(accessState));
  app.post('/api/private-access/enable', answer(advance));
  app.post('/api/private-access/test', answer(test));
  const look = () => accessState(port).catch(() => {});
  look();
  setInterval(look, 5 * 60_000).unref();
}
