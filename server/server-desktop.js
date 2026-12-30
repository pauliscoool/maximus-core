// Server Desktop: this computer's own screen in the dashboard, for the owner only.
//   1. Nothing is installed or started until the owner does it on the page.
//   2. Linux: the streaming program (Selkies, MPL-2.0) sits in its own folder, runs without administrator rights and listens
//      on a private socket file: it has no network port, so the only way in is through the dashboard's sign-in.
//      Windows and macOS: desktop-vnc.js.
//   3. Every page, picture and live connection goes through the owner check, and ends when that sign-in ends.
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import express from 'express';
import zlib from 'zlib';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as vnc from './desktop-vnc.js';
import { dataDir } from './platform.js';
import { sameOrigin } from './private-access.js';
import { ownerSocket } from './users.js';

const VERSION = '2.3.2';
const FROM = 'https://files.pythonhosted.org/packages/';
const NEEDS_MB = 400;
const DOWNLOADS = { // [address, SHA-256] of the official Selkies packages
  'x64-gnu': ['54/f7/b833046cc18fa9a42d015d8b3e1b9093b576aebb74a8e385715ade49d338/selkies-2.3.2-py3-none-manylinux_2_17_x86_64.whl', '58dbd798a36d83e8ffeb5902ef590e82ec3c1bdba43768294439b0654a3e4182'],
  'arm64-gnu': ['e2/34/e251232172bf28cd63127b2682bf3cd5e38994abf043102e60e61b5992ea/selkies-2.3.2-py3-none-manylinux_2_28_aarch64.whl', 'd9efac094bddd48b9f9006419a2a7e0d0f2c64a630cf7fcfede45b6070d9bdb9'],
  'x64-musl': ['87/3d/a89a23bc351f9a670dfb6a4ed03839961f2828c39df858d37cde2203d6b1/selkies-2.3.2-py3-none-musllinux_1_2_x86_64.whl', 'bf9b313da1c77af8ce8e838c830434ec89b6a700340a97951abda3856bd84e16'],
  'arm64-musl': ['c3/92/6a676f9496e1961e5b6e530c0b4fe56a872433614cde25bc69759fe8138a/selkies-2.3.2-py3-none-musllinux_1_2_aarch64.whl', 'b753bf279b8b9f8891284db2a87abc83e354a946f0b065c3f77a344836c763cd'],
};
const VIEW = '/api/server-desktop/view';
const HOME = path.join(dataDir(), 'server-desktop'); // everything this feature puts on the computer
const APP = path.join(HOME, `selkies-${VERSION}`);
const PROGRAM = path.join(APP, 'bin', 'selkies');
const SETTINGS = path.join(HOME, 'settings.json');
const PID = path.join(HOME, 'pid');
const LINUX = process.platform === 'linux';
const run = promisify(execFile);
const inflate = promisify(zlib.inflateRaw);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const plain = (message) => Object.assign(new Error(message), { plain: true });

// ── The owner's choices ──────────────────────────────────────────────────────
const DEFAULTS = { ready: false, quality: 'auto', screen: '', lookOnly: false, clipboard: true, sound: false, autoStart: true, stopIdle: true, normalSize: null };
// Always a bit rate, never "constant quality" (crf): with a graphics card that came out blurrier than the default, and it can not
// slow down for a weak connection. The bit rate is the most it may use (kbit/s). max-qp is the blurriest a moving picture may get.
const QUALITY = {
  auto: ['--video-bitrate=20000-20000'],
  sharp: ['--video-bitrate=40000-40000', '--video-max-qp=22', '--video-paintover-crf=10-10', '--framerate=30-30'],
  smooth: ['--video-bitrate=10000-10000', '--framerate=60-60'],
  save: ['--rate-control-mode=cbr', '--video-bitrate=1200-1200', '--framerate=15-15'],
};
const CHOICES = { // what the page may change, and to what
  quality: (v) => Object.hasOwn(QUALITY, v),
  screen: (v) => typeof v === 'string' && /^[\w.:-]{0,40}$/.test(v),
  ...Object.fromEntries(['lookOnly', 'clipboard', 'sound', 'autoStart', 'stopIdle'].map((k) => [k, (v) => typeof v === 'boolean'])),
};
const RESTARTS = ['quality', 'clipboard', 'sound'];
function settings() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS, 'utf8')) }; } catch { return { ...DEFAULTS }; }
}
function save(change) {
  const next = { ...settings(), ...change };
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });
  fs.writeFileSync(`${SETTINGS}.tmp`, JSON.stringify(next, null, 2));
  fs.renameSync(`${SETTINGS}.tmp`, SETTINGS);
  return next;
}

// ── This computer ────────────────────────────────────────────────────────────
const isSocket = (file) => { try { return fs.statSync(file).isSocket(); } catch { return false; } };
const KEEP = ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'PULSE_SERVER', 'XDG_CURRENT_DESKTOP'];

/** Which screen an environment belongs to, or null: 'x11 :0', 'wayland /run/user/1000/wayland-0'. */
export function screenOf(env, exists = isSocket) {
  const wayland = env.WAYLAND_DISPLAY && path.resolve(env.XDG_RUNTIME_DIR || '/', env.WAYLAND_DISPLAY);
  if (wayland && exists(wayland)) return `wayland ${wayland}`;
  const number = /^:(\d+)(\.\d+)?$/.exec(env.DISPLAY || '')?.[1]; // never a screen of another computer (ssh -X)
  return number && exists(`/tmp/.X11-unix/X${number}`) ? `x11 :${number}` : null;
}
/** The dashboard often runs in the background, outside the desktop: the desktop's own programs know how to reach it. */
export function pickSession(environments, exists) {
  const found = new Map();
  for (const env of environments) {
    const key = screenOf(env, exists);
    if (!key) continue;
    const s = found.get(key) || found.set(key, { key, count: 0, env: {} }).get(key);
    s.count += 1;
    for (const k of KEEP) s.env[k] ||= env[k];
  }
  const best = [...found.values()].sort((a, b) => b.count - a.count)[0]; // the real desktop has the most programs
  if (!best) return null;
  const [type, address] = best.key.split(' ');
  return { type, env: { ...best.env, ...(type === 'wayland' ? { WAYLAND_DISPLAY: address } : { DISPLAY: address, WAYLAND_DISPLAY: undefined }) } };
}
let known = { at: 0 };
function session() {
  if (Date.now() - known.at < 5000) return known.value;
  let value = pickSession([process.env]);
  if (!value) {
    const mine = process.getuid();
    const all = [];
    for (const pid of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        if (fs.statSync(`/proc/${pid}`).uid !== mine) continue;
        all.push(Object.fromEntries(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').map((line) => line.split(/=(.*)/s, 2))));
      } catch {} // it just ended, or it does not let anyone look
    }
    value = pickSession(all);
  }
  known = { at: Date.now(), value };
  return value;
}

/** Reads `xrandr --query`: the whole picture and the screens in it, with the sizes each one can show. */
export function parseScreens(text) {
  const whole = /current (\d+) x (\d+)/.exec(text);
  const screens = [];
  let last = null;
  for (const line of text.split('\n')) {
    const head = /^(\S+) (connected|disconnected)( primary)?(?: (\d+)x(\d+)\+(\d+)\+(\d+))?/.exec(line);
    if (head) {
      last = head[2] === 'connected' && head[4] ? { name: head[1], primary: Boolean(head[3]), width: +head[4], height: +head[5], x: +head[6], y: +head[7], sizes: [] } : null;
      if (last) screens.push(last);
    } else if (last) {
      const size = /^\s+(\d+)x(\d+)\s/.exec(line);
      if (size && !last.sizes.some((s) => s.width === +size[1] && s.height === +size[2])) last.sizes.push({ width: +size[1], height: +size[2] });
    }
  }
  return whole ? { width: +whole[1], height: +whole[2], screens } : null;
}
async function screens(s) {
  if (s?.type !== 'x11') return null; // Wayland gives out no list, and moves its screens itself
  try { return parseScreens((await run('xrandr', ['--query'], { env: { ...process.env, ...s.env }, timeout: 5000 })).stdout); } catch { return null; }
}

const VENDOR = { '0x10de': 'NVIDIA', '0x1002': 'AMD', '0x8086': 'Intel' };
function graphics() {
  try {
    const names = fs.readdirSync('/sys/class/drm').filter((n) => /^card\d+$/.test(n))
      .map((n) => { try { return VENDOR[fs.readFileSync(`/sys/class/drm/${n}/device/vendor`, 'utf8').trim()]; } catch { return null; } });
    return [...new Set(names.filter(Boolean))].join(' + ');
  } catch { return ''; }
}
const kind = () => `${process.arch}-${process.report.getReport().header.glibcVersionRuntime ? 'gnu' : 'musl'}`;
let system;
function systemName() {
  try { system ??= /^PRETTY_NAME="?([^"\n]+)/m.exec(fs.readFileSync('/etc/os-release', 'utf8'))?.[1]; } catch {}
  return system || `${os.type()} ${os.release()}`;
}

// ── Install ──────────────────────────────────────────────────────────────────
/** Unpacks a Selkies package: programs to bin/, the rest beside it. A package is a zip; its bytes were checked before. */
export async function unpack(zip, to) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip file');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const [method, size, nameLength, extra, comment] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32)];
    const mode = zip.readUInt32LE(at + 38) >>> 16;
    const start = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + extra + comment;
    const part = /^[^/]+\.(?:data\/(scripts|data)|dist-info\/(licenses))\/(.*[^/])$/.exec(name);
    if (!part || part[3].split('/').includes('..')) continue;
    const file = path.join(to, part[1] === 'scripts' ? 'bin' : part[2] || '', part[3]);
    const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const bytes = zip.subarray(from, from + size);
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, method ? await inflate(bytes) : bytes, { mode: part[1] === 'scripts' || mode & 0o111 ? 0o755 : 0o644 });
  }
}

let installing = null; // { percent, say } while it runs, { message } when it failed
/** The file behind an address, if it is exactly the one that was checked before. */
async function download(address, sum) {
  const res = await fetch(address, { signal: AbortSignal.timeout(20 * 60_000) }).catch(() => null);
  if (!res?.ok) throw plain('The download did not start. Check the internet connection of this computer, then try again.');
  const total = Number(res.headers.get('content-length')) || 48e6;
  const parts = [];
  let got = 0;
  try {
    for await (const part of res.body) {
      parts.push(part);
      got += part.length;
      installing.percent = Math.min(90, Math.round(got / total * 90));
    }
  } catch { throw plain('The download stopped halfway. Try again.'); }
  const bytes = Buffer.concat(parts);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== sum) throw plain('The download was damaged or changed on the way, so nothing was installed. Try again.');
  return bytes;
}
async function install() {
  const fresh = path.join(HOME, 'new');
  installing = { percent: 0, say: 'Downloading' };
  try {
    if (vnc.WINDOWS) {
      const bytes = await download(...vnc.TIGHTVNC);
      installing = { percent: 92, say: 'Asking' };
      await vnc.installTightVnc(HOME, bytes);
      installing = null;
      return;
    }
    const [address, sum] = DOWNLOADS[kind()];
    const zip = await download(FROM + address, sum);
    installing = { percent: 92, say: 'Unpacking' };
    await fs.promises.rm(fresh, { recursive: true, force: true });
    await unpack(zip, fresh);
    await fs.promises.rm(APP, { recursive: true, force: true });
    await fs.promises.rename(fresh, APP);
    for (const name of await fs.promises.readdir(HOME)) { // an older version of the program
      if (name.startsWith('selkies-') && path.join(HOME, name) !== APP) await fs.promises.rm(path.join(HOME, name), { recursive: true, force: true });
    }
    installing = null;
  } catch (err) {
    console.error('[server-desktop]', err);
    await fs.promises.rm(fresh, { recursive: true, force: true }).catch(() => {});
    installing = { message: err.plain ? err.message : err.code === 'ENOSPC' ? 'The disk is full. Make some room, then try again.' : 'Installing did not work. Try again.' };
  }
}

// ── The streaming program ────────────────────────────────────────────────────
let program = null; // { child, socket, folder, up: promise }
let watchers = 0;
let idle = null;

/** The speaker this computer plays on now. Without its name, Selkies would make a silent one and switch the computer to it. */
async function speaker(s) {
  try {
    const { stdout } = await run('pactl', ['info'], { env: { ...process.env, ...s.env, LC_ALL: 'C' }, timeout: 5000 });
    return /^Default Sink: ([\w.:-]+)$/m.exec(stdout)?.[1] || '';
  } catch { return ''; }
}

// It is made for desktops of its own. This one belongs to somebody, so everything that would change it is off:
// the text size (a phone would ask for huge letters), light and dark, the screen size and the default speaker.
function flags(s, socket, sink) {
  const own = settings();
  const no = ['microphone-enabled', 'webcam-enabled', 'gamepad-enabled', 'printing-enabled', 'file-dialogs', 'second-screen', 'command-enabled', 'enable-basic-auth', 'enable-https', 'enable-resize', 'ui-show-sidebar', 'ui-show-logo'];
  return [
    `--unix-socket=${socket}`, `--subfolder=${VIEW}`, '--file-transfers=none', '--quarantine-xdg=targeted', '--color-scheme=off', '--scaling-dpi=96', ...no.map((name) => `--${name}=false`),
    `--audio-enabled=${own.sound && sink !== ''}`, ...(sink ? [`--audio-device-name=${sink}.monitor`] : []), `--enable-clipboard=${own.clipboard}`, ...QUALITY[own.quality],
    ...(s.type === 'wayland' ? ['--wayland=true', `--wayland-host-display=${s.env.WAYLAND_DISPLAY}`] : []),
  ];
}
function childEnv(s, folder) {
  const { XDG_RUNTIME_DIR: runtime, PULSE_SERVER: pulse, XAUTHORITY, ...rest } = s.env;
  // No PATH: the tools that change a desktop (xrdb, gsettings, xfconf-query) can't be found, so they can't be used.
  const env = { PATH: folder, LANG: process.env.LANG || 'C.UTF-8', USER: os.userInfo().username, HOME: path.join(HOME, 'home'), ...rest };
  env.XAUTHORITY = XAUTHORITY || path.join(os.homedir(), '.Xauthority');
  env.XDG_RUNTIME_DIR = folder; // its small socket files stay out of the desktop's own folder
  env.PULSE_SERVER = pulse || (runtime ? `unix:${runtime}/pulse/native` : undefined);
  if (s.type === 'wayland' && runtime) env.PIPEWIRE_RUNTIME_DIR = runtime;
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined));
}
// A dashboard that was killed can't stop its program. The number is only trusted when it still is that program.
function stopLeftover() {
  try {
    const [pid, folder] = fs.readFileSync(PID, 'utf8').split('\n');
    fs.rmSync(PID);
    if (folder.startsWith(path.join(os.tmpdir(), 'maximus-desktop-'))) fs.rmSync(folder, { recursive: true, force: true });
    if (Number(pid) > 1 && fs.readlinkSync(`/proc/${pid}/exe`).startsWith(fs.realpathSync(HOME) + path.sep)) process.kill(Number(pid), 'SIGKILL');
  } catch {}
}
const answers = (socket) => new Promise((ok) => {
  http.get({ socketPath: socket, path: `${VIEW}/`, headers: { host: 'localhost' }, timeout: 2000 }, (res) => { res.resume(); ok(res.statusCode === 200); })
    .on('timeout', function late() { this.destroy(); }).on('error', () => ok(false));
});

let starting = null;
function start() {
  if (!LINUX) return vnc.start(HOME);
  return program ? program.up : (starting ||= launch().finally(() => { starting = null; })); // two pages that open at once get the same program
}
async function launch() {
  const s = session();
  if (!s) throw plain('Nobody is signed in to the desktop of this computer.');
  if (!fs.existsSync(PROGRAM)) throw plain('Server Desktop is not installed.');
  const sink = settings().sound ? await speaker(s) : '';
  clearTimeout(idle); // from before
  stopLeftover();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'maximus-desktop-')); // 0700: no other account can look inside
  const socket = path.join(folder, 'view');
  fs.mkdirSync(path.join(HOME, 'home'), { recursive: true });
  const child = spawn(PROGRAM, flags(s, socket, sink), { cwd: folder, env: childEnv(s, folder), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const mine = { child, socket, folder };
  program = mine;
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (d) => { said = (said + d).slice(-4000); });
  const ended = new Promise((ok) => {
    child.on('error', (err) => { said += err.message; ok(); });
    child.on('exit', ok);
  }).then(() => {
    if (program === mine) program = null;
    fs.rmSync(folder, { recursive: true, force: true });
    mine.over = true;
  });
  mine.ended = ended;
  if (child.pid) fs.writeFileSync(PID, `${child.pid}\n${folder}`);
  mine.up = (async () => {
    for (let i = 0; i < 75; i++) {
      if (mine.over) break;
      if (await answers(socket)) { rest(); return; }
      await Promise.race([wait(200), ended]);
    }
    console.error(`[server-desktop] did not start: ${said}`);
    stop();
    throw plain('The desktop program did not start on this computer. Try again, or restart the computer once.');
  })();
  return mine.up;
}
async function stop() {
  const old = program;
  if (!old) return;
  program = null;
  old.child.kill();
  const force = setTimeout(() => old.child.kill('SIGKILL'), 4000);
  await old.ended;
  clearTimeout(force);
}
function stopNow() {
  if (!program) return;
  program.child.kill();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); // it sometimes hangs while it stops, and nobody is left to look after it
  program.child.kill('SIGKILL');
  fs.rmSync(program.folder, { recursive: true, force: true });
}
process.on('exit', stopNow);
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { stopNow(); process.kill(process.pid, signal); });

/** Nobody is watching: the program stops after a minute, so it costs nothing. */
function rest() {
  clearTimeout(idle);
  if (watchers || !settings().stopIdle) return;
  idle = setTimeout(() => { if (!watchers) stop(); }, 60_000);
  idle.unref();
}

// ── The way in ───────────────────────────────────────────────────────────────
function passOn(headers) {
  const { cookie, authorization, 'accept-encoding': encoding, ...rest } = headers; // your sign-in stays in the dashboard
  return { ...rest, host: 'localhost' };
}
function view(req, res) {
  if (!['GET', 'HEAD'].includes(req.method)) return res.status(405).end();
  if (!program) return res.status(503).end();
  const up = http.request({ socketPath: program.socket, path: req.originalUrl, method: req.method, headers: passOn(req.headers) }, (from) => {
    res.writeHead(from.statusCode, from.headers);
    from.pipe(res);
  });
  up.on('error', () => (res.headersSent ? res.destroy() : res.status(502).end()));
  res.on('close', () => up.destroy());
  up.end();
}

/** The live connection: picture out, mouse and keyboard in. */
export function attachDesktopSocket(server, sessionMiddleware) {
  server.on('upgrade', (req, socket, head) => {
    if (!(req.url || '').startsWith(`${VIEW}/`) || socket.destroyed) return;
    socket.on('error', () => socket.destroy());
    if (!sameOrigin(req.headers)) return socket.destroy();
    const res = { getHeader() {}, setHeader() {}, end() {} };
    sessionMiddleware(req, res, () => {
      if (!ownerSocket(req, socket)) return socket.destroy();
      if (!LINUX) return vnc.join(HOME, req, socket, head);
      if (!program) return socket.destroy();
      const up = http.request({ socketPath: program.socket, path: req.url, headers: { ...passOn(req.headers), origin: 'http://localhost', connection: 'Upgrade', upgrade: 'websocket' } });
      up.on('error', () => socket.destroy());
      up.on('response', () => socket.destroy()); // it said no
      up.on('upgrade', (from, live, first) => {
        const lines = [];
        for (let i = 0; i < from.rawHeaders.length; i += 2) lines.push(`${from.rawHeaders[i]}: ${from.rawHeaders[i + 1]}`);
        socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('\r\n')}\r\n\r\n`);
        if (first.length) socket.write(first);
        watchers += 1;
        live.on('error', () => socket.destroy()).on('close', () => socket.destroy());
        socket.on('close', () => { watchers -= 1; live.destroy(); rest(); });
        live.pipe(socket).pipe(live);
        if (socket.destroyed) live.destroy();
      });
      up.end(head);
    });
  });
}

async function state() {
  const s = LINUX ? session() : null;
  const own = settings();
  const { bavail, bsize } = await fs.promises.statfs(dataDir());
  const free = Math.round(bavail * bsize / 1e6);
  const installed = LINUX ? fs.existsSync(PROGRAM) : await vnc.installed(HOME);
  const problem = LINUX ? (!DOWNLOADS[kind()] ? 'processor' : !s ? 'nodesktop' : !installed && free < NEEDS_MB ? 'space' : '')
    : vnc.WINDOWS ? (process.arch !== 'x64' ? 'processor' : vnc.taken(HOME) && !installing ? 'taken' : '') : vnc.MAC ? '' : 'system';
  return {
    step: problem ? 'check' : installing ? (installing.message ? 'installfailed' : 'installing') : !installed ? 'install' : own.ready ? 'ready' : 'test',
    problem, message: installing?.message, percent: installing?.percent, say: installing?.say,
    installed, settings: own, running: Boolean(program), watchers,
    computer: { platform: process.platform, name: os.hostname(), system: LINUX ? systemName() : vnc.WINDOWS ? os.version() : vnc.MAC ? 'macOS' : os.type(), graphics: LINUX ? graphics() : '', free, session: s?.type || '', desktop: s?.env.XDG_CURRENT_DESKTOP || '', picture: await screens(s), sound: Boolean(s && await speaker(s)) },
  };
}

async function setSize({ screen, width, height }) {
  const s = session();
  const one = (await screens(s))?.screens.find((x) => x.name === screen);
  if (!one?.sizes.some((x) => x.width === width && x.height === height)) throw plain('This screen cannot show that size.');
  if (one.width === width && one.height === height) return;
  const { normalSize } = settings();
  if (!normalSize) save({ normalSize: { screen, width: one.width, height: one.height } }); // so Remove can put it back
  await run('xrandr', ['--output', screen, '--mode', `${width}x${height}`], { env: { ...process.env, ...s.env }, timeout: 10_000 });
}

async function remove() {
  await stop();
  await vnc.remove(HOME);
  const { normalSize } = settings();
  if (normalSize) await setSize(normalSize).catch(() => {}); // that screen may be unplugged by now
  await fs.promises.rm(HOME, { recursive: true, force: true });
  installing = null;
}

/** Routes for the Server Desktop page. users.js keeps every /api route it does not list for the owner. */
export function attachServerDesktop(app) {
  stopLeftover();
  const answer = (work) => async (req, res) => {
    try {
      const more = await work(req.body || {});
      res.json({ ...await state(), ...more });
    } catch (err) {
      if (!err.plain) console.error('[server-desktop]', err);
      res.status(err.plain ? 400 : 500).json({ error: err.plain ? err.message : 'That did not work. Try again.' });
    }
  };
  app.get('/api/server-desktop', answer(() => {}));
  app.post('/api/server-desktop/install', answer(async () => {
    if (vnc.MAC) return vnc.openMacSettings();
    if ((await state()).step.startsWith('install') && (!installing || installing.message)) install(); // goes on by itself; the page asks how far it is
  }));
  app.post('/api/server-desktop/start', answer(start));
  if (!LINUX) app.post('/api/server-desktop/clipboard', answer(({ text }) => vnc.clipboard(text)));
  app.post('/api/server-desktop/stop', answer(stop));
  app.post('/api/server-desktop/done', answer(() => { save({ ready: true }); }));
  app.post('/api/server-desktop/size', answer(setSize));
  app.post('/api/server-desktop/remove', answer(() => {
    if (installing && !installing.message) throw plain('It is still installing. Wait until that is done.');
    return remove();
  }));
  app.put('/api/server-desktop/settings', answer(async (body) => {
    const change = Object.fromEntries(Object.entries(body).filter(([k, v]) => Object.hasOwn(CHOICES, k) && CHOICES[k](v)));
    const before = settings();
    save(change);
    rest();
    if (program && RESTARTS.some((k) => k in change && change[k] !== before[k])) { await stop(); await start(); }
  }));
  if (LINUX) app.use(VIEW, view);
  else app.use('/api/server-desktop/novnc', express.static(path.join(import.meta.dirname, '../node_modules/@novnc/novnc'))); // draws the picture in the page
}
