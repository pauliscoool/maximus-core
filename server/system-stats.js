/**
 * How busy this computer is: processor, memory, disks, network, graphics card, and which programs use them.
 * The reading is done by a small Rust program (native/stats, built into native/bin). Where there is no build for the
 * system, or it cannot start, the slower readers at the end of this file answer instead.
 */
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';
import { promisify } from 'util';
import { IS_WINDOWS, appRoot } from './platform.js';
import { SAMPLE_MS, getMetricsHistory, readCpu, readNet, record, startMetricsHistory } from './metrics-history.js';
import { load } from './settings.js';

const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── The Rust helper: one question per line, one line of JSON back ──
export const HELPER = path.join(appRoot(), 'native', 'bin', `${process.platform}-${IS_WINDOWS ? 'x64' : process.arch}`, IS_WINDOWS ? 'maximus-stats.exe' : 'maximus-stats');
const ANSWER_MS = 8000;
const RETRY_MS = 60000;
let helper = null;
let waiting = [];
let retryAt = 0;

function dropHelper(child) {
  if (helper !== child) return;
  helper = null;
  retryAt = Date.now() + RETRY_MS;
  for (const done of waiting.splice(0)) done(null);
}

function startHelper() {
  try { fs.chmodSync(HELPER, 0o755); } catch {} // a ZIP download loses it
  const child = spawn(HELPER, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  child.on('error', () => dropHelper(child));
  child.on('exit', () => dropHelper(child));
  child.stdin.on('error', () => {});
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let answer = null;
    try { answer = JSON.parse(line); } catch {}
    waiting.shift()?.(answer);
  });
  return child;
}

/** The helper's answer, or null when there is no helper. */
function ask(question) {
  if (!helper) {
    if (Date.now() < retryAt || !fs.existsSync(HELPER)) return Promise.resolve(null);
    helper = startHelper();
  }
  const child = helper;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); dropHelper(child); }, ANSWER_MS);
    waiting.push((answer) => { clearTimeout(timer); resolve(answer); });
    child.stdin.write(`${question}\n`);
  });
}

// ── When a number is live ──
// Busy (15% or more): every new reading is shown. Quiet: the average of the last 30 seconds, every 30 seconds.
// Going quiet takes 10 seconds under 12%, so a number near the limit does not switch back and forth.
export const LIVE_FROM = 15;
export const QUIET_UNDER = 12;
export const QUIET_AFTER_MS = 10000;
export const QUIET_EVERY_MS = 30000;
const WATCHED_MS = 2500;
const NET_FLOOR = 1e6; // a "busy" network is measured against its last hour, but at least 1 MB/s

export function judge(state, value, percent, t, liveFrom = LIVE_FROM) {
  state.sum = (state.sum || 0) + value;
  state.count = (state.count || 0) + 1;
  if (percent >= liveFrom) { state.live = true; state.lowSince = null; }
  else if (state.live && percent < liveFrom * QUIET_UNDER / LIVE_FROM) {
    state.lowSince ??= t;
    if (t - state.lowSince >= QUIET_AFTER_MS) state.live = false;
  } else state.lowSince = null;
  if (state.live || state.at == null || t - state.at >= QUIET_EVERY_MS) {
    state.value = state.live ? value : state.sum / state.count;
    state.at = t;
    state.sum = state.count = 0;
  }
  return state;
}

/** What the owner chose on the settings page: hidden cards, from how much use a card is live, and the graph to start with. */
export function dashboardChoices() {
  const d = load().dashboard || {};
  return {
    hide: Array.isArray(d.hide) ? d.hide.filter((k) => typeof k === 'string') : [],
    liveFrom: Number.isFinite(d.liveFrom) && d.liveFrom >= 0 && d.liveFrom <= 50 ? d.liveFrom : LIVE_FROM, // 0: always live
    graph: ['cpu', 'mem', 'netrx', 'nettx', 'load'].includes(d.graph) ? d.graph : 'cpu',
    range: [10, 30, 60].includes(d.range) ? d.range : 60,
  };
}

const cores = os.cpus().length || 1;
const share = (part, whole) => (whole ? (part / whole) * 100 : null);
const cards = {};

/** Each card's value and how busy that is in percent; null hides the card. */
function measures(s) {
  const peak = (key) => getMetricsHistory().samples.reduce((m, x) => Math.max(m, x[key] || 0), NET_FLOOR);
  const same = (v) => (v == null ? null : [v, v]);
  return {
    cpu: same(s.cpu),
    mem: same(share(s.mem.used, s.mem.total)),
    disk: s.drives[0] ? same(share(s.drives[0].used, s.drives[0].size)) : null,
    load: s.load ? [s.load[0], share(s.load[0], cores)] : null,
    netrx: [s.net.rx, share(s.net.rx, peak('rx'))],
    nettx: [s.net.tx, share(s.net.tx, peak('tx'))],
    gpu: same(s.gpu?.util ?? null),
    vram: s.gpu?.memTotal ? same(share(s.gpu.memUsed, s.gpu.memTotal)) : null,
  };
}

// ── The one reader: every 5 seconds for the history, faster while someone looks ──
let last = null;
let first = null;
let watchedAt = 0;
let recordedAt = 0;
let batch = [];

const mean = (list) => { const n = list.filter((v) => v != null); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null; };
const round = (v, digits = 0) => (v == null ? null : Math.round(v * 10 ** digits) / 10 ** digits);

async function read() {
  const fresh = !helper;
  let s = await ask('now');
  if (s && fresh) { await sleep(500); s = await ask('now'); } // speeds need two looks
  s ||= await slowNow();
  s.t = Date.now();
  if (s.cpu == null) {
    if (last) return;
    await sleep(500);
    return read();
  }
  last = s;
  const { liveFrom } = dashboardChoices();
  for (const [key, m] of Object.entries(measures(s))) {
    if (m) judge(cards[key] ||= {}, m[0], m[1], s.t, liveFrom);
    else delete cards[key];
  }
  batch.push(s);
  if (s.t - recordedAt >= SAMPLE_MS - 500) {
    record({
      t: s.t, c: round(mean(batch.map((b) => b.cpu)), 1), m: round(mean(batch.map((b) => share(b.mem.used, b.mem.total))), 1),
      l: round(s.load?.[0] ?? 0, 2), rx: round(mean(batch.map((b) => b.net.rx))), tx: round(mean(batch.map((b) => b.net.tx))),
      io: round(mean(batch.map((b) => b.io.read + b.io.write))),
      ...(s.gpu?.util != null && { g: round(s.gpu.util) }), ...(s.gpu?.memTotal && { v: round(share(s.gpu.memUsed, s.gpu.memTotal), 1) }),
    });
    recordedAt = s.t;
    batch = [];
  }
}

export function startSystemStats() {
  if (first) return;
  startMetricsHistory();
  const loop = async () => {
    try { await read(); } catch (err) { console.error('[stats]', err.message); }
    setTimeout(loop, Date.now() - watchedAt < WATCHED_MS * 6 ? WATCHED_MS : SAMPLE_MS).unref();
  };
  first = loop();
}

/** What the cards show now, and which of them are live. */
export async function getLiveStats() {
  watchedAt = Date.now();
  if (!last) await first;
  const { cpu: _, ...now } = last;
  return { ...now, platform: process.platform, coreCount: cores, everyMs: WATCHED_MS, choices: dashboardChoices(), cards: Object.fromEntries(Object.entries(cards).map(([k, c]) => [k, { value: round(c.value, 2), live: Boolean(c.live), at: c.at }])) };
}

// ── Programs ──
const NEEDS = { netrx: 'apps net', nettx: 'apps net', gpu: 'apps gpu', vram: 'apps gpu' };
const scans = {}; // question -> { at, result }
const STALE_MS = 20000;
const APART_MS = 700;
let looks = Promise.resolve();
let lookedAt = 0;

/** One look at a time and never right after another: over a few milliseconds the percentages mean nothing. */
function look(question) {
  const next = looks.then(async () => {
    await sleep(Math.max(0, lookedAt + APART_MS - Date.now()));
    try { return (await ask(question)) || await slowApps(); } finally { lookedAt = Date.now(); }
  });
  looks = next.catch(() => {});
  return next;
}

/** Every program with what it uses, for one card. Speeds are measured between two looks, so the first one takes a moment. */
export async function getPrograms(card) {
  const question = NEEDS[card] || 'apps';
  const scan = scans[question] ||= { at: 0 };
  if (scan.result && Date.now() - scan.at < 1000) return scan.result;
  scan.result = (async () => {
    if (Date.now() - scan.at > STALE_MS) await look(question);
    const { apps } = await look(question);
    scan.at = Date.now();
    return apps;
  })();
  scan.at = Date.now();
  scan.result.catch(() => { scan.at = 0; scan.result = null; });
  return scan.result;
}

/** The older summary, still used by the top row, the terminal page and My Apps. */
export async function getMetrics() {
  if (!last) await first;
  const s = last;
  const apps = [...await getPrograms('cpu').catch(() => [])].sort((a, b) => b.cpu - a.cpu).slice(0, 5);
  const MB = 1024 * 1024;
  return {
    cpu: { model: os.cpus()[0]?.model || 'Unknown', cores, percent: Math.round(s.cpu ?? 0), loadavg: os.loadavg().map((l) => l.toFixed(2)) },
    mem: { total: s.mem.total, free: s.mem.total - s.mem.used, used: s.mem.used, percent: Math.round(share(s.mem.used, s.mem.total)) },
    disk: s.drives[0] || {}, net: s.net,
    gpu: s.gpu && { name: s.gpu.name, temp: s.gpu.temp, util: s.gpu.util ?? 0, memUsed: Math.round(s.gpu.memUsed / MB), memTotal: Math.round(s.gpu.memTotal / MB) },
    processes: apps.map((a) => ({ name: a.n, hint: a.h, cpu: a.cpu, mem: share(a.mem, s.mem.total) })),
    uptime: os.uptime(), hostname: os.hostname(), platform: os.platform(), arch: os.arch(), user: os.userInfo().username,
  };
}

export function attachSystemStats(app) {
  startSystemStats();
  const answer = (get) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await get(req)); } catch (err) { res.status(500).json({ error: err.message }); }
  };
  app.get('/api/metrics/history', answer((req) => getMetricsHistory(Number(req.query.since) || 0)));
  app.get('/api/metrics/now', answer(getLiveStats));
  app.get('/api/metrics/apps', answer(async (req) => ({ apps: await getPrograms(String(req.query.for || 'cpu')) })));
  app.get('/api/metrics', answer(getMetrics));
  app.get('/api/netspeed', answer(async () => { if (!last) await first; return { rxSec: last.net.rx, txSec: last.net.tx }; }));
}

// ── Without the Rust helper ──
let cpuBefore = null;
let netBefore = null;
let card = { at: 0, value: null };

async function slowGpu() {
  if (process.platform === 'darwin') return null;
  if (Date.now() - card.at < 15000) return card.value;
  card = { at: Date.now(), value: null };
  try {
    const { stdout } = await run('nvidia-smi', ['--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { timeout: 2500, windowsHide: true });
    const f = stdout.split('\n')[0].split(', ');
    const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
    card.value = { name: f[0], temp: n(f[1]), util: n(f[2]), memUsed: (n(f[3]) || 0) * 1024 * 1024, memTotal: (n(f[4]) || 0) * 1024 * 1024 };
  } catch {}
  return card.value;
}

async function slowNow() {
  const c = readCpu();
  const cpu = cpuBefore && c.total > cpuBefore.total ? (1 - (c.idle - cpuBefore.idle) / (c.total - cpuBefore.total)) * 100 : null;
  cpuBefore = c;
  const net = { rx: 0, tx: 0, link: 0 };
  const n = await readNet().catch(() => null);
  const t = Date.now();
  if (n && netBefore && t > netBefore.t) for (const k of ['rx', 'tx']) net[k] = Math.max(0, ((n[k] - netBefore[k]) * 1000) / (t - netBefore.t));
  if (n) netBefore = { ...n, t };
  const mount = IS_WINDOWS ? `${process.env.SystemDrive || 'C:'}\\` : '/';
  const d = await fs.promises.statfs(mount).catch(() => null);
  return {
    cpu, cores: [], net, io: { read: 0, write: 0 }, gpu: await slowGpu(), load: IS_WINDOWS ? null : os.loadavg(),
    mem: { total: os.totalmem(), used: os.totalmem() - os.freemem(), cached: 0 }, swap: { total: 0, used: 0 },
    drives: d ? [{ mount, size: d.blocks * d.bsize, used: (d.blocks - d.bfree) * d.bsize, avail: d.bavail * d.bsize }] : [],
  };
}

let timesBefore = { at: 0, by: new Map() };
/** `ps` or PowerShell output, one program per line: pid, processor seconds, memory in bytes, user, name. */
async function slowApps() {
  const { stdout } = IS_WINDOWS
    ? await run('powershell', ['-NoProfile', '-Command', 'Get-Process | ForEach-Object { "$($_.Id) $([math]::Round($_.TotalProcessorTime.TotalSeconds, 2).ToString([cultureinfo]::InvariantCulture)) $($_.WorkingSet64) - $($_.Name)" }'], { timeout: 7000, windowsHide: true, maxBuffer: 1e7 })
    : await run('ps', ['-axo', 'pid=,time=,rss=,user=,comm='], { timeout: 4000, maxBuffer: 1e7, env: { ...process.env, LC_ALL: 'C' } });
  const t = Date.now();
  const secs = timesBefore.at ? (t - timesBefore.at) / 1000 : 0;
  const by = new Map();
  const groups = new Map();
  for (const line of stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\S*)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!m || m[1] === '0') continue;
    const used = m[2].split(/[-:]/).reduce((a, b, i, all) => a + (Number(b) || 0) * [1, 60, 3600, 86400][all.length - 1 - i], 0);
    by.set(m[1], used);
    const cpu = secs ? Math.min(100, Math.max(0, ((used - (timesBefore.by.get(m[1]) ?? used)) / secs / cores) * 100)) : 0;
    const mem = Number(m[3]) * (IS_WINDOWS ? 1 : 1024);
    const name = path.basename(m[5]);
    const g = groups.get(name) || { n: name, h: '', u: m[4] === '-' ? '' : m[4], c: 0, cpu: 0, mem: 0, load: 0, r: 0, w: 0, rx: 0, tx: 0, g: 0, v: 0, p: [] };
    g.c += 1; g.cpu += cpu; g.mem += mem; g.load += (cpu / 100) * cores;
    g.p.push([Number(m[1]), cpu, mem, (cpu / 100) * cores, 0, 0, 0, 0, 0, 0]);
    groups.set(name, g);
  }
  timesBefore = { at: t, by };
  for (const g of groups.values()) g.p = g.p.sort((a, b) => b[1] - a[1]).slice(0, 40);
  return { apps: [...groups.values()] };
}
