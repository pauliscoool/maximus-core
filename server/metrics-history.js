/**
 * Always-on host metrics history. The dashboard used to build its 1-hour graphs in the
 * browser, so they only had data while a tab was open. system-stats.js records a reading
 * every 5s; this keeps the last hour, and persists it so a dashboard restart doesn't wipe the graph.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { IS_LINUX, IS_WINDOWS, dataDir } from './platform.js';

const run = promisify(execFile);

export const SAMPLE_MS = 5000;
const WINDOW_MS = 60 * 60 * 1000;
const MAX_SAMPLES = Math.ceil(WINDOW_MS / SAMPLE_MS) + 12;
const PERSIST_MS = 30000;
const FILE = () => path.join(dataDir(), 'metrics-history.json');

let samples = [];
let persistTimer = null;
let dirty = false;

export function readCpu() {
  if (!IS_LINUX) {
    let idle = 0, total = 0;
    for (const c of os.cpus()) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    return { idle, total };
  }
  const line = fs.readFileSync('/proc/stat', 'utf8').split('\n', 1)[0];
  const p = line.trim().split(/\s+/).slice(1).map(Number);
  // user nice system idle iowait irq softirq steal
  const idle = (p[3] || 0) + (p[4] || 0);
  const total = p.slice(0, 8).reduce((a, b) => a + (b || 0), 0);
  return { idle, total };
}

/** Total bytes in and out since boot, from the text each system gives. */
export function parseNet(text, platform = process.platform) {
  let rx = 0, tx = 0;
  if (platform === 'win32') {
    // `netstat -e`: the first row with two numbers is bytes, whatever language Windows speaks.
    const m = /(\d+)[ \t]+(\d+)[ \t]*\r?$/m.exec(text);
    return m ? { rx: Number(m[1]), tx: Number(m[2]) } : null;
  }
  for (const l of text.split('\n')) {
    if (platform === 'darwin') {
      // `netstat -ibn`: one <Link#n> row per interface; the address column can be missing, so count from the end.
      if (!l.includes('<Link#') || l.startsWith('lo')) continue;
      const n = l.trim().split(/\s+/);
      rx += Number(n.at(-5)) || 0;
      tx += Number(n.at(-2)) || 0;
      continue;
    }
    if (!l.includes(':') || l.trim().startsWith('lo:')) continue;
    const n = l.split(':')[1].trim().split(/\s+/);
    rx += Number(n[0]) || 0;
    tx += Number(n[8]) || 0;
  }
  return { rx, tx };
}

export async function readNet() {
  if (IS_LINUX) return parseNet(fs.readFileSync('/proc/net/dev', 'utf8'));
  return parseNet((await run('netstat', [IS_WINDOWS ? '-e' : '-ibn'], { timeout: 4000, windowsHide: true })).stdout);
}

/** Adds one reading: { t, c: cpu %, m: memory %, l: load, rx, tx, io: bytes a second, g: graphics %, v: its memory % }. */
export function record(reading) {
  samples.push(reading);
  const cutoff = reading.t - WINDOW_MS - SAMPLE_MS * 12;
  while (samples.length > MAX_SAMPLES || (samples.length && samples[0].t < cutoff)) samples.shift();
  dirty = true;
}

function persist() {
  if (!dirty) return;
  dirty = false;
  fs.writeFile(FILE(), JSON.stringify(samples), () => {});
}

export function startMetricsHistory() {
  if (persistTimer) return;
  try {
    const saved = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    const cutoff = Date.now() - WINDOW_MS;
    if (Array.isArray(saved)) samples = saved.filter(s => s && s.t >= cutoff);
  } catch {}
  persistTimer = setInterval(persist, PERSIST_MS);
  persistTimer.unref?.();
  const saveNow = () => { try { fs.writeFileSync(FILE(), JSON.stringify(samples)); } catch {} };
  process.on('exit', saveNow);
  // A restart ends the program with a signal, which skips 'exit' and lost the last readings.
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { saveNow(); process.kill(process.pid, signal); });
}

export function getMetricsHistory(sinceMs = 0) {
  const cutoff = Date.now() - WINDOW_MS;
  return {
    intervalMs: SAMPLE_MS,
    windowMs: WINDOW_MS,
    now: Date.now(),
    samples: samples.filter(s => s.t >= cutoff && s.t > sinceMs),
  };
}
