// Starts, follows and stops what projects run. Each run is a host.js of its own, so it outlives the dashboard.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { dataDir, IS_LINUX, IS_WINDOWS as WIN } from '../platform.js';
import { findPorts, findProblems } from './fixes.js';
import { cleanEnv, toolName } from './tools.js';

const exec = promisify(execFile);
const DIR = path.join(dataDir(), 'project-runs');
const HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'host.js');
const KEEP = 400_000;
const runs = new Map(); // "project/task" -> run
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const answers = (host, port) => new Promise((resolve) => {
  const s = net.connect({ host, port }).setTimeout(600);
  s.on('connect', () => { s.destroy(); resolve(true); }).on('error', () => resolve(false)).on('timeout', () => { s.destroy(); resolve(false); });
});
/** Where something listens on this port: an address, or null. */
export const listening = async (port) => ((await answers('127.0.0.1', port)) ? '127.0.0.1' : (await answers('::1', port)) ? '::1' : null);
const canListen = (port, host) => new Promise((resolve) => {
  const s = net.createServer().on('error', (err) => resolve(err.code === 'EADDRNOTAVAIL' || err.code === 'EAFNOSUPPORT')).listen({ port, host, exclusive: true }, () => s.close(() => resolve(true)));
});
/** A port nothing uses, `wish` if it is free. 127.0.0.1 only: listening everywhere makes the Windows firewall ask. */
export async function freePort(wish, taken = []) {
  for (let i = 0, port = wish || 4300 + Math.floor(Math.random() * 600); i < 400; i++, port = 4300 + Math.floor(Math.random() * 600)) {
    if (!taken.includes(port) && !(await listening(port)) && await canListen(port, '127.0.0.1') && await canListen(port, '::1')) return port;
  }
  throw new Error('No free port was found.');
}

export const runView = (r) => ({ project: r.project, task: r.task, name: r.name, command: r.command, state: r.state, exitCode: r.exitCode ?? null, startedAt: r.startedAt, endedAt: r.endedAt || null, port: r.port || null, problems: r.problems });
export const runsOf = (project) => [...runs.values()].filter((r) => r.project === project);
export const getRun = (project, task) => runs.get(`${project}/${task}`);

/** `tell(msg, project)` gets { type: 'run' | 'out' }, `contextOf(project)` what findProblems needs. */
export function createRuns({ tell, contextOf }) {
  const changed = (r) => tell({ type: 'run', run: runView(r) }, r.project);

  function read(r) {
    clearTimeout(r.reading);
    r.reading = setTimeout(async () => {
      const before = JSON.stringify([r.port, r.problems]);
      r.problems = findProblems(r.out, contextOf(r.project));
      if (r.state === 'running' && !r.port) for (const port of [...findPorts(r.out).reverse(), ...(r.web ? [r.wanted] : [])]) if (port && await listening(port)) { r.port = port; break; }
      if (before !== JSON.stringify([r.port, r.problems])) changed(r);
    }, 250);
  }
  function ended(r, { exitCode = null, stopped = false, endedAt = Date.now() } = {}) {
    if (r.state !== 'running') return;
    Object.assign(r, { state: stopped || exitCode === null ? 'stopped' : exitCode ? 'failed' : 'done', exitCode, endedAt, port: null, socket: null });
    clearInterval(r.looking);
    read(r);
    changed(r);
    r.onEnd?.(r);
  }
  function follow(r) {
    return new Promise((resolve, reject) => {
      const socket = net.connect(r.sock);
      let rest = '';
      socket.setEncoding('utf8').on('connect', () => { r.socket = socket; resolve(); }).on('error', reject).on('data', (text) => {
        const lines = (rest + text).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.type === 'exit') { ended(r, msg); continue; }
          r.out = msg.replay ? msg.data : (r.out + msg.data).slice(-KEEP);
          tell({ type: 'out', task: r.task, data: msg.data, replay: Boolean(msg.replay) }, r.project);
          read(r);
        }
      }).on('close', () => { if (r.socket === socket) setTimeout(() => ended(r, lastWords(r)), 300); }); // not for a try that came too early
      let looks = 0;
      clearInterval(r.looking);
      r.looking = setInterval(() => { if (r.port || ++looks > 180) clearInterval(r.looking); else if (r.web) read(r); }, 1000); // an app that says no address
    });
  }
  const lastWords = (r) => { try { const s = JSON.parse(fs.readFileSync(r.file, 'utf8')); return s.endedAt ? s : {}; } catch { return {}; } };

  async function start({ project, task, name = task, command, cwd, web = false, port, env = {}, cols = 100, rows = 30, onEnd }) {
    const key = `${project}/${task}`, old = runs.get(key);
    if (old?.state === 'running') throw new Error('It is already running.');
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    const file = path.join(DIR, `${project}.${task}.json`), id = randomBytes(8).toString('hex');
    const sock = WIN ? `\\\\.\\pipe\\maximus-run-${id}` : path.join(os.tmpdir(), `maximus-run-${id}.sock`);
    const wanted = port || null, asked = command.replaceAll('$PORT', String(wanted || ''));
    const r = { project, task, name, command, state: 'running', startedAt: Date.now(), web, wanted, out: '', problems: [], file, sock, onEnd };
    fs.rmSync(`${file}.log`, { force: true });
    fs.writeFileSync(file, JSON.stringify({ project, task, name, web, wanted, label: command, command: asked, cwd, sock, startedAt: r.startedAt, cols, rows, env: cleanEnv({ ...(wanted && { PORT: String(wanted) }), FORCE_COLOR: '1', PYTHONUNBUFFERED: '1', BROWSER: 'none', ...env }) }), { mode: 0o600 });
    runs.set(key, r);
    changed(r);
    try {
      await launch(file, id);
      for (let i = 0; ; i++) {
        try { await follow(r); break; } catch (err) {
          if (lastWords(r).endedAt) { try { r.out = fs.readFileSync(`${file}.log`, 'utf8'); } catch {} tell({ type: 'out', task, data: r.out, replay: true }, project); ended(r, lastWords(r)); break; }
          if (i > 80) throw err;
          await wait(75);
        }
      }
    } catch (err) {
      ended(r, { exitCode: 1 });
      throw new Error(`It could not be started: ${err.message}`);
    }
    return r;
  }
  /** As a unit of its own on Linux: children of the dashboard's service would end with it. */
  async function launch(file, id) {
    const env = cleanEnv();
    if (IS_LINUX) try {
      const most = Math.round(os.totalmem() * 0.6 / 1048576);
      return await exec('systemd-run', ['--user', '--collect', '--quiet', `--unit=maximus-run-${id}`, '-p', `MemoryMax=${most}M`, '-p', 'KillMode=mixed', '-p', 'TimeoutStopSec=6', process.execPath, HOST, file], { env, timeout: 8000 });
    } catch {}
    spawn(process.execPath, [HOST, file], { env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }

  const send = (project, task, msg) => getRun(project, task)?.socket?.write(`${JSON.stringify(msg)}\n`);
  async function stop(project, task) {
    const r = getRun(project, task);
    if (r?.state !== 'running') return;
    send(project, task, { type: 'stop' });
    for (let i = 0; i < 60 && r.state === 'running'; i++) await wait(100);
    ended(r, { stopped: true });
  }
  async function forget(project) {
    for (const r of runsOf(project)) { await stop(project, r.task); runs.delete(`${project}/${r.task}`); fs.rmSync(r.file, { force: true }); fs.rmSync(`${r.file}.log`, { force: true }); }
  }

  /** After a restart of the dashboard: find the ones that kept running. */
  async function restore() {
    let files = [];
    try { files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')); } catch {}
    await Promise.all(files.map(async (f) => {
      const file = path.join(DIR, f);
      let s;
      try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; }
      const r = { project: s.project, task: s.task, name: s.name, command: s.label, state: 'running', startedAt: s.startedAt, web: s.web, wanted: s.wanted, out: '', problems: [], file, sock: s.sock };
      runs.set(`${s.project}/${s.task}`, r);
      try { if (s.endedAt) throw new Error('over'); await follow(r); } catch {
        try { r.out = fs.readFileSync(`${file}.log`, 'utf8'); } catch {}
        const end = lastWords(r);
        ended(r, end.endedAt ? end : { stopped: true, endedAt: s.startedAt });
      }
    }));
  }
  return { start, stop, send, forget, restore, toolName };
}
