/**
 * The Optimize page: how this computer is doing, cleaning up, a schedule for it, what starts with the computer, a speed test.
 * The looking and deleting is done by the Rust helper (native/stats/src/clean.rs), which only knows its own fixed list of
 * places: this file passes names from that list, never a path. State: optimize.json.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { dataDir } from './platform.js';
import { HELPER, dashboardChoices, getLiveStats, getPrograms } from './system-stats.js';
import { getMetricsHistory } from './metrics-history.js';

export const GROUPS = ['browser', 'temp', 'thumbs', 'apps', 'dev', 'crash', 'trash'];
const EVERY = ['off', 'day', 'week', 'month'];
const FILE = path.join(dataDir(), 'optimize.json');
const DAY = 86400000;
const START = {
  every: 'off', day: 0, hour: 12, since: 0, autoAt: 0,
  kinds: GROUPS.filter((g) => g !== 'trash'), // emptying the trash is for good, so that is a choice
  last: {}, runs: [], speed: [], seen: null, off: [],
};

export function readState() {
  try { return { ...START, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { ...START }; }
}
function change(fn) {
  const state = readState();
  fn(state);
  fs.writeFileSync(`${FILE}.tmp`, JSON.stringify(state));
  fs.renameSync(`${FILE}.tmp`, FILE);
  return state;
}

// ── The helper, one job at a time and behind everything else this computer does ──
let line = Promise.resolve();
export function helper(...args) {
  const next = line.then(() => new Promise((resolve, reject) => {
    const child = execFile(HELPER, args, { timeout: 20 * 60000, maxBuffer: 1e7, windowsHide: true }, (err, out) => {
      let answer = null;
      try { answer = JSON.parse(out); } catch {}
      if (answer && !answer.error) resolve(answer);
      else reject(new Error(answer?.error || err?.message || 'No answer'));
    });
    if (args[0] !== 'speed') try { os.setPriority(child.pid, 10); } catch {}
  }));
  line = next.catch(() => {});
  return next;
}

// ── Schedule ──
/** The closest moment the schedule names, looking back (-1) or ahead (1) from `now`. */
export function slot({ every, day, hour }, now, way) {
  if (every === 'off') return null;
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  for (let i = 0; i < 70; i++) {
    const fits = every === 'day' || (every === 'week' ? d.getDay() === day : d.getDate() === 1);
    if (fits && (way < 0 ? d <= now : d > now)) return d.getTime();
    d.setDate(d.getDate() + way);
  }
  return null;
}
/** A time that passed while the computer was off counts until it is done, once. */
export const isDue = (s, now) => { const at = slot(s, now, -1); return at != null && at > Math.max(s.since, s.autoAt); };

let cleaning = false;
export async function clean(groups, auto = false) {
  cleaning = true;
  try {
    const result = await helper('clean', ...groups);
    const at = Date.now();
    change((s) => {
      const freed = {};
      for (const g of result.groups) {
        if (!groups.includes(g.id)) continue;
        freed[g.id] = g.freed;
        s.last = { ...s.last, [g.id]: { at, left: g.size + g.waiting } };
      }
      if (auto) s.autoAt = at;
      const sum = (key) => result.groups.reduce((n, g) => n + g[key], 0);
      s.runs = [{ at, auto, freed: sum('freed'), gone: sum('gone'), failed: sum('failed'), groups: freed }, ...s.runs].slice(0, 30);
    });
    return readState().runs[0];
  } finally { cleaning = false; }
}

async function tick() {
  const s = readState();
  if (cleaning || !s.kinds.length || !isDue(s, Date.now()) || !fs.existsSync(HELPER)) return;
  try { await clean(s.kinds, true); } catch (err) {
    console.error('[optimize]', err.message);
    change((x) => { x.autoAt = Date.now(); }); // tried; the next time is the next one on the schedule
  }
}

// ── What the page shows ──
/** Marks programs that are new in the list, and those switched off here that are on again. */
export function markStartup(list, state, now) {
  const first = !state.seen;
  const seen = {};
  for (const p of list) {
    seen[p.id] = state.seen?.[p.id] ?? (first ? 0 : now);
    p.isNew = p.on && now - seen[p.id] < 7 * DAY;
    p.back = p.on && state.off.includes(p.id);
  }
  return seen;
}

export async function switchStartup(id, on) {
  const { startup } = await helper('startup', on ? 'on' : 'off', id);
  markStartup(startup, change((s) => { s.off = s.off.filter((x) => x !== id).concat(on ? [] : id); }), Date.now());
  return { startup };
}

/** What helps this computer, worst first. The page has the words. */
export function advise({ mem, swap, drives, cores, liveFrom, cpu, startup, cleanable }) {
  const used = (mem.used / mem.total) * 100, items = [];
  const add = (id, level, ...values) => items.push({ id, level, values });
  add('memory', used >= 88 ? 'bad' : used >= 75 ? 'warn' : 'ok', Math.round(used), mem.total);
  if (used >= 75 && swap.used > mem.total / 4) add('swap', 'warn', swap.used);
  for (const d of drives) {
    const free = d.avail / d.size;
    if (d === drives[0] || free < 0.12) add(d === drives[0] ? 'disk' : 'drive', free >= 0.12 ? 'ok' : free < 0.05 && d === drives[0] ? 'bad' : 'warn', d.avail, d.mount);
  }
  if (cpu != null) add('cpu', cpu >= 85 ? 'bad' : cpu >= 60 ? 'warn' : 'ok', Math.round(cpu), cores);
  if (startup != null) add('startup', startup > 8 ? 'warn' : 'ok', startup);
  if (cleanable > 1e9) add('clean', 'warn', cleanable);
  if (mem.total < 5e9 && liveFrom < 50) add('calm', 'tip', mem.total);
  return items.sort((a, b) => ['bad', 'warn', 'tip', 'ok'].indexOf(a.level) - ['bad', 'warn', 'tip', 'ok'].indexOf(b.level));
}

let looking = null;
function look() {
  looking ||= (async () => {
    const [now, apps] = await Promise.all([getLiveStats(), getPrograms('mem').catch(() => [])]);
    const canClean = fs.existsSync(HELPER);
    const found = canClean ? await helper('clean') : { groups: [], admin: [] };
    const startup = canClean ? (await helper('startup')).startup : null;
    const state = readState();
    if (startup) {
      const seen = markStartup(startup, state, Date.now());
      if (JSON.stringify(seen) !== JSON.stringify(state.seen)) change((s) => { s.seen = seen; });
    }
    for (const g of found.groups) {
      const last = state.last[g.id];
      if (last) Object.assign(g, { cleanedAt: last.at, back: Math.max(0, g.size + g.waiting - last.left) });
    }
    const hour = getMetricsHistory().samples.map((x) => x.c).filter((c) => c != null);
    return {
      canClean, ...found, startup,
      cores: now.coreCount, memory: now.mem,
      check: advise({
        mem: now.mem, swap: now.swap, drives: now.drives, cores: now.coreCount, liveFrom: dashboardChoices().liveFrom,
        cpu: hour.length ? hour.reduce((a, b) => a + b, 0) / hour.length : null,
        startup: startup && startup.filter((p) => p.on).length,
        cleanable: found.groups.filter((g) => g.id !== 'trash').reduce((n, g) => n + g.size, 0),
      }),
      programs: [...apps].sort((a, b) => b.mem - a.mem).slice(0, 6).map((a) => ({ name: a.n, hint: a.h, count: a.c, mem: a.mem })),
    };
  })().finally(() => { looking = null; });
  return looking;
}

const overview = () => {
  const { every, day, hour, kinds, runs, speed } = readState();
  return { canClean: fs.existsSync(HELPER), cleaning, every, day, hour, kinds, runs, speed, next: slot({ every, day, hour }, Date.now(), 1) };
};
class Refused extends Error {}
const names = (list) => {
  if (!Array.isArray(list) || list.some((g) => !GROUPS.includes(g))) throw new Refused('Unknown choice');
  return [...new Set(list)];
};

export function attachOptimize(app) {
  const answer = (get) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await get(req.body || {})); } catch (err) { res.status(err instanceof Refused ? 400 : 500).json({ error: err.message }); }
  };
  app.get('/api/optimize', answer(overview));
  app.get('/api/optimize/look', answer(look));
  app.post('/api/optimize/clean', answer(async (body) => {
    const groups = names(body.groups);
    if (!groups.length) throw new Refused('Nothing chosen');
    if (cleaning) throw new Refused('Already cleaning');
    return clean(groups);
  }));
  app.post('/api/optimize/schedule', answer((body) => {
    change((s) => {
      if (body.kinds !== undefined) s.kinds = names(body.kinds);
      if (body.every !== undefined) { if (!EVERY.includes(body.every)) throw new Refused('Unknown choice'); s.every = body.every; }
      for (const [key, max] of [['day', 6], ['hour', 23]]) {
        if (body[key] === undefined) continue;
        if (!Number.isInteger(body[key]) || body[key] < 0 || body[key] > max) throw new Refused('Unknown choice');
        s[key] = body[key];
      }
      if (['every', 'day', 'hour'].some((k) => body[k] !== undefined)) s.since = Date.now(); // starts with the next time, not a past one
    });
    return overview();
  }));
  app.post('/api/optimize/startup', answer(async ({ id, on }) => {
    if (typeof id !== 'string' || typeof on !== 'boolean') throw new Refused('Unknown choice');
    return switchStartup(id, on);
  }));
  app.post('/api/optimize/speed', answer(async () => {
    const space = await fs.promises.statfs(dataDir());
    if (space.bavail * space.bsize < 1e9) throw new Refused('The speed test needs 1 GB of free disk space');
    const result = { at: Date.now(), ...await helper('speed', dataDir()) };
    return { speed: change((s) => { s.speed = [result, ...s.speed].slice(0, 10); }).speed };
  }));
  setInterval(tick, 5 * 60000).unref();
}
