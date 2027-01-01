// Files of a project: lists, search, changes that can be undone, and watching for edits made in other programs.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { dataDir, IS_LINUX } from '../platform.js';

const TRASH = path.join(dataDir(), 'project-trash'), TRASH_DAYS = 30;
/** Folders full of things that programs made. Shown in the tree, but never searched, counted or watched. */
export const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', 'target', 'dist', 'build', '.build', '.next', '.nuxt', '.svelte-kit', '.astro', '.output', '.cache', '.parcel-cache', '.turbo', 'coverage', 'vendor', 'bin', 'obj', '.gradle', '.idea', '.zig-cache', 'zig-out', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.dart_tool', '.bundle']);
export const plainError = (message, status = 400) => Object.assign(new Error(message), { status });

/** A path inside the project as a full path. Links that lead out of it are refused. */
export function inside(root, rel = '') {
  if (typeof rel !== 'string' || rel.includes('\0')) throw plainError('That path is not valid.');
  const full = path.resolve(root, rel.replace(/^[/\\]+/, ''));
  if (full !== root && !full.startsWith(root + path.sep)) throw plainError('That is outside the project.', 403);
  let there = full;
  while (!fs.existsSync(there) && there !== root) there = path.dirname(there);
  const real = fs.realpathSync(there), base = fs.realpathSync(root);
  if (real !== base && !real.startsWith(base + path.sep)) throw plainError('That is a link to a place outside the project.', 403);
  return full;
}
const rel = (root, full) => path.relative(root, full).split(path.sep).join('/');
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;

export async function listFolder(root, at) {
  const dir = inside(root, at);
  const all = await readdir(dir, { withFileTypes: true }).catch(() => { throw plainError('That folder is gone.', 404); });
  const list = all.filter((d) => d.name !== '.git' && d.name !== '.DS_Store').slice(0, 5000).map((d) => {
    let folder = d.isDirectory();
    if (d.isSymbolicLink()) try { folder = fs.statSync(path.join(dir, d.name)).isDirectory(); } catch {}
    return { name: d.name, folder, ...(SKIP.has(d.name) && folder && { dim: true }) };
  });
  return list.sort((a, b) => b.folder - a.folder || byName(a.name, b.name));
}

/** Every file worth searching, as relative paths. */
export async function everyFile(root, most = 20_000) {
  const out = [], dirs = [root];
  while (dirs.length && out.length < most) {
    const dir = dirs.shift();
    let list = [];
    try { list = await readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const d of list) {
      if (d.isDirectory()) { if (!SKIP.has(d.name)) dirs.push(path.join(dir, d.name)); } else if (d.isFile() && d.name !== '.DS_Store') out.push(rel(root, path.join(dir, d.name)));
    }
  }
  return out.slice(0, most);
}

const MOST = 4 * 1024 * 1024;
const PICTURES = /\.(png|jpe?g|gif|webp|avif|ico|bmp|svg)$/i, SOUND = /\.(mp3|wav|ogg|m4a|flac)$/i, VIDEO = /\.(mp4|webm|mov)$/i;
export async function readText(root, at) {
  const full = inside(root, at), info = await stat(full).catch(() => { throw plainError('That file is gone.', 404); });
  if (!info.isFile()) throw plainError('That is not a file.');
  const base = { path: at, mtime: info.mtimeMs, size: info.size }, kind = PICTURES.test(at) ? 'picture' : SOUND.test(at) ? 'sound' : VIDEO.test(at) ? 'video' : '';
  if (kind && !/\.svg$/i.test(at)) return { ...base, kind };
  if (info.size > MOST) return { ...base, kind: 'large' };
  const data = await readFile(full);
  if (data.subarray(0, 8000).includes(0)) return { ...base, kind: 'binary' };
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data); } catch { return { ...base, kind: 'binary' }; } // saving it as UTF-8 would damage it
  return { ...base, kind: 'text', text };
}
export async function saveText(root, at, text, mtime) {
  const full = inside(root, at);
  const info = await stat(full).catch(() => null);
  if (info && !info.isFile()) throw plainError('That is not a file.');
  if (mtime && info && Math.abs(info.mtimeMs - mtime) > 1) throw Object.assign(plainError('Another program changed this file.', 409), { changed: true });
  if (mtime && !info) throw Object.assign(plainError('This file was deleted.', 409), { gone: true });
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, text);
  return { mtime: (await stat(full)).mtimeMs };
}

const goodName = (at) => { if (!at || at.split('/').some((n) => !n.trim() || n === '.' || n === '..' || n.length > 200 || /[\x00-\x1f]/.test(n) || (process.platform === 'win32' && /[<>:"|?*]/.test(n)))) throw plainError('That name can’t be used.'); return at; };
export async function create(root, at, folder) {
  const full = inside(root, goodName(at));
  if (fs.existsSync(full)) throw plainError('There is already one with that name.', 409);
  await mkdir(folder ? full : path.dirname(full), { recursive: true });
  if (!folder) await writeFile(full, '', { flag: 'wx' });
}
export async function move(root, from, to) {
  const a = inside(root, from), b = inside(root, goodName(to));
  if (a === root) throw plainError('The project itself is renamed from its menu.');
  if (a === b) return;
  if (b.startsWith(a + path.sep)) throw plainError('A folder can’t go into itself.');
  const same = a.toLowerCase() === b.toLowerCase(); // only upper and lower case change
  if (fs.existsSync(b) && !same) throw plainError('There is already one with that name.', 409);
  await mkdir(path.dirname(b), { recursive: true });
  await rename(a, b);
}
export async function duplicate(root, at) {
  const full = inside(root, at), ext = fs.statSync(full).isDirectory() ? '' : path.extname(full), stem = full.slice(0, full.length - ext.length);
  let to, n = 1;
  do to = `${stem} copy${n > 1 ? ` ${n}` : ''}${ext}`; while (fs.existsSync(to) && ++n);
  await cp(full, to, { recursive: true, errorOnExist: true, verbatimSymlinks: true });
  return rel(root, to);
}

// ── Deleted things are kept for a month, so every delete has an Undo ──
async function carry(from, to) {
  try { await rename(from, to); } catch (err) {
    if (err.code !== 'EXDEV') throw err; // another drive
    await cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    await rm(from, { recursive: true, force: true });
  }
}
export async function trash(full) {
  const id = `${Date.now()}-${randomBytes(4).toString('hex')}`, dir = path.join(TRASH, id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path.join(dir, 'from.json'), JSON.stringify({ from: full }));
  await carry(full, path.join(dir, 'item'));
  return id;
}
export async function restore(id, allowed) {
  if (!/^\d+-[0-9a-f]{8}$/.test(id)) throw plainError('There is nothing to bring back.');
  const dir = path.join(TRASH, id);
  let from;
  try { ({ from } = JSON.parse(await readFile(path.join(dir, 'from.json'), 'utf8'))); } catch { throw plainError('It is no longer in the trash.', 404); }
  if (!allowed(from)) throw plainError('That belongs somewhere else.', 403);
  if (fs.existsSync(from)) throw plainError('There is already one with that name.', 409);
  await mkdir(path.dirname(from), { recursive: true });
  await carry(path.join(dir, 'item'), from);
  await rm(dir, { recursive: true, force: true });
  return from;
}
export async function emptyOldTrash() {
  for (const id of await readdir(TRASH).catch(() => [])) if (Date.now() - Number(id.split('-')[0]) > TRASH_DAYS * 864e5) await rm(path.join(TRASH, id), { recursive: true, force: true });
}

// ── Search in files ──
export function searchPattern({ text, regex, cases, word }) {
  let source = regex ? text : text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (word) source = `\\b(?:${source})\\b`;
  try { return new RegExp(source, `g${cases ? '' : 'i'}m`); } catch { throw plainError('That pattern is not complete.'); }
}
async function smallText(full) {
  const file = await open(full).catch(() => null);
  if (!file) return null;
  try {
    const { size } = await file.stat();
    if (size > 1_000_000) return null;
    const data = await file.readFile();
    return data.subarray(0, 4000).includes(0) ? null : data.toString('utf8');
  } finally { await file.close(); }
}
export async function searchFiles(root, options) {
  const re = searchPattern(options), until = Date.now() + 4000, files = [];
  let total = 0, cut = false;
  for (const at of await everyFile(root)) {
    if (total >= 2000 || Date.now() > until) { cut = true; break; }
    const text = await smallText(path.join(root, at));
    if (!text) continue;
    const hits = [];
    let n = 0;
    for (const [i, line] of text.split('\n').entries()) {
      if (line.length > 5000) continue;
      re.lastIndex = 0;
      for (let m; (m = re.exec(line)) && hits.length < 200;) {
        if (!m[0]) { re.lastIndex++; continue; }
        const from = Math.max(0, m.index - 40);
        hits.push({ line: i + 1, column: m.index + 1, length: m[0].length, text: line.slice(from, m.index + m[0].length + 120), at: m.index - from });
        n++;
      }
    }
    if (n) { files.push({ path: at, hits }); total += n; }
  }
  return { files, total, cut };
}
export async function replaceInFiles(root, options, to, only) {
  const re = searchPattern(options), changed = [];
  let total = 0;
  for (const at of only || await everyFile(root)) {
    const full = inside(root, at), text = await smallText(full);
    if (text === null) continue;
    let n = 0;
    // $1 means something only in a pattern.
    const next = text.replace(re, (...m) => { n++; return options.regex ? to.replace(/\$(\$|&|\d)/g, (_, k) => (k === '$' ? '$' : k === '&' ? m[0] : m[Number(k)] ?? '')) : to; });
    if (n && next !== text) { await writeFile(full, next); changed.push(at); total += n; }
  }
  return { files: changed, total };
}

// ── Edits made elsewhere ──
/** Calls `tell(paths)` with the files that changed, soon after they did. Returns a function that stops it. */
export function watch(root, tell) {
  const watched = new Map(), paths = new Set();
  let timer, over = false;
  const hit = (full) => {
    const at = rel(root, full), parts = at.split('/');
    if (parts[0] === '.git') { if (!/^\.git\/(HEAD|index|MERGE_HEAD|refs\/heads\/.*)$/.test(at)) return; } else if (parts.slice(0, -1).some((n) => SKIP.has(n))) return;
    paths.add(at);
    clearTimeout(timer);
    timer = setTimeout(() => { if (!over) tell([...paths].slice(0, 500)); paths.clear(); }, 120);
  };
  const seen = (dir) => (_, name) => {
    if (!name) return hit(dir);
    const full = path.join(dir, String(name));
    hit(full);
    if (IS_LINUX && !SKIP.has(String(name))) look(full);
  };
  async function look(dir) {
    if (over || watched.size >= 3000 || watched.has(dir)) return;
    try {
      const list = await readdir(dir, { withFileTypes: true }); // fails for a file
      if (over || watched.has(dir)) return;
      watched.set(dir, fs.watch(dir, seen(dir)).on('error', () => { watched.get(dir)?.close(); watched.delete(dir); }));
      for (const d of list) if (d.isDirectory() && !SKIP.has(d.name)) await look(path.join(dir, d.name));
    } catch {}
  }
  if (IS_LINUX) { look(root); look(path.join(root, '.git')); } // Linux can only watch folder by folder
  else try { watched.set(root, fs.watch(root, { recursive: true }, seen(root)).on('error', () => {})); } catch {}
  return () => { over = true; clearTimeout(timer); for (const w of watched.values()) w.close(); };
}
