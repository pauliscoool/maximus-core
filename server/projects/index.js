// The Projects page: a code editor for real folders on this computer, with running, previews, packages and languages.
// Everything here can run programs, so every route and socket is for the signed-in owner only, asked from the dashboard itself.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { cp, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { findCli } from '../cli-path.js';
import { dataDir, isProtectedPath, isTerminalPathAllowed, userHome, IS_WINDOWS as WIN } from '../platform.js';
import { create, duplicate, emptyOldTrash, everyFile, inside, listFolder, move, plainError, readText, replaceInFiles, restore, saveText, searchFiles, SKIP, trash, watch } from './files.js';
import { ACTIONS, branches, branchOf, clone, savedText, status as gitStatus } from './git.js';
import { attachLanguageServers, format, getServer, languageHelp } from './lsp.js';
import { createPreviews } from './preview.js';
import { createRuns, freePort, getRun, runsOf, runView } from './run.js';
import { changeRequirements, detect, packageCommand, packages, validPackage } from './tasks.js';
import { cleanEnv, hasTool, installTools, listTools, removeTool, toolName, which } from './tools.js';

const TEMPLATES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'project-templates');
const FILE = path.join(dataDir(), 'projects.json');
const LANG = {
  ts: 'typescript', tsx: 'typescript', mts: 'typescript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', py: 'python', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', scala: 'scala',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', rb: 'ruby', php: 'php', lua: 'lua', zig: 'zig', swift: 'swift', dart: 'dart', jl: 'julia', nim: 'nim', cr: 'crystal', gleam: 'gleam', ex: 'elixir', exs: 'elixir',
  pl: 'perl', r: 'r', sh: 'shell', html: 'html', css: 'css', scss: 'css', vue: 'vue', svelte: 'svelte', astro: 'astro', sql: 'sql', ipynb: 'python',
};

// ── What is remembered ───────────────────────────────────────────────────────
let data;
function load() {
  if (data) return data;
  try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (err) {
    if (err.code !== 'ENOENT') { try { fs.copyFileSync(FILE, `${FILE}.broken`); } catch {} }
    data = {};
  }
  data.projects ||= [];
  data.categories ||= [];
  data.prefs ||= {};
  return data;
}
function save() {
  fs.writeFileSync(`${FILE}.new`, JSON.stringify(data, null, 1), { mode: 0o600 });
  fs.renameSync(`${FILE}.new`, FILE);
}
function home() {
  if (load().folder) return data.folder;
  const at = ['Projects', 'projects'].map((n) => path.join(userHome(), n));
  return at.find((d) => fs.existsSync(d)) || at[0];
}
const project = (id) => { const p = load().projects.find((x) => x.id === id); if (!p) throw plainError('That project is not on the list any more.', 404); return p; };
const rootOf = (p) => { if (!fs.existsSync(p.path)) throw plainError('The folder of this project is gone. It was moved or deleted.', 410); return p.path; };
const tidyPath = (full) => (full.startsWith(userHome() + path.sep) ? `~/${path.relative(userHome(), full).split(path.sep).join('/')}` : full);
const slug = (s) => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const CATEGORIES = ['website', 'app', 'game', 'bot', 'api', 'script', 'data', 'desktop', 'other'];
const KIND = { web: 'website', api: 'api', game: 'game', bot: 'bot', data: 'data', script: 'script', language: 'script' };

/** Folders made in the projects folder by other programs join the list by themselves. */
function findNew() {
  const dir = home(), known = new Set(load().projects.map((p) => p.path)), gone = new Set(data.hidden || []);
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
  let added = false;
  for (const d of list) {
    const full = path.join(dir, d.name);
    if (!d.isDirectory() || d.name.startsWith('.') || known.has(full) || gone.has(full)) continue;
    try { if (!fs.readdirSync(full).length) continue; } catch { continue; }
    add(full, {});
    added = true;
  }
  if (added) save();
}
function add(full, more) {
  const p = { id: `p${randomBytes(5).toString('hex')}`, title: path.basename(full), path: full, category: '', created: Date.now(), opened: 0, pinned: false, ...more };
  data.hidden = (data.hidden || []).filter((h) => h !== full);
  data.projects.push(p);
  return p;
}
/** May this folder become a project? */
function checkFolder(raw) {
  const text = String(raw || '').trim();
  let full = path.resolve(text === '~' || text.startsWith('~/') ? path.join(userHome(), text.slice(1)) : text);
  if (!text) throw plainError('Choose a folder.');
  try { full = fs.realpathSync(full); if (!fs.statSync(full).isDirectory()) throw new Error(); } catch { throw plainError('There is no folder at that place.', 404); }
  if (full === path.parse(full).root || full === userHome()) throw plainError('That is the whole drive or your whole home folder. Choose a folder inside it.');
  if (!isTerminalPathAllowed(full, { write: true })) throw plainError('The dashboard may not change files there.', 403);
  if (full === dataDir() || dataDir().startsWith(full + path.sep)) throw plainError('The dashboard keeps its own files there.', 403);
  if (path.relative(userHome(), full).split(path.sep)[0].startsWith('.') && !path.relative(userHome(), full).startsWith('..')) throw plainError('That folder holds settings of other programs.', 403);
  return full;
}

// ── The cards ────────────────────────────────────────────────────────────────
const WORD = /(\/\/.*|#(?![0-9a-f]{3,8}\b).*|<!--.*|\/\*.*?(?:\*\/|$)|--\s.*)|("(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?)|\b(\d[\w.]*)\b|\b(import|from|export|default|const|let|var|function|return|if|else|for|while|class|def|async|await|new|type|interface|struct|enum|impl|fn|pub|use|mod|package|func|go|defer|public|private|static|void|int|self|this|None|True|False|true|false|null|try|catch|except|with|as|in|match|case|switch|end|do|local|then|require|include|namespace|using|print)\b|([\w$]+)(?=\()|([^\s\w]+|[\w$]+)/g;
/** The shape of some code: for each line [gap, length, kind, …]. The card draws it small, like the map beside an editor. */
function sketch(text) {
  const lines = text.replace(/\t/g, '  ').split('\n');
  let from = lines.findIndex((l) => l.trim() && !/^\s*(\/\/|#|\/\*|\*|<!)/.test(l));
  if (from < 0) from = 0;
  return lines.slice(from, from + 70).map((line) => {
    const out = [];
    let at = 0;
    for (const m of line.slice(0, 90).matchAll(WORD)) {
      const kind = m[1] ? 1 : m[2] ? 2 : m[3] ? 3 : m[4] ? 4 : m[5] ? 5 : 0;
      out.push(m.index - at, m[0].length, kind);
      at = m.index + m[0].length;
    }
    return out;
  });
}
const FIRST = [/^src\/(app|main|index|lib)\.[jt]sx?$/i, /^src\/(app|main)\.(vue|svelte|rs)$/i, /^(src\/)?app\/page\.[jt]sx$/, /^src\/pages\/index\.astro$/, /^(main|app|bot|server|index|program)\.(py|go|rb|c|cpp|java|cs|lua|zig|kt|ts|js|php|sh|jl|nim|cr|dart)$/i, /^src\/index\.[jt]s$/, /^script\.js$/, /^index\.html$/];
const cards = new Map(); // id -> { stamp, … }
async function look(p) {
  let files = [], newest = 0;
  try { files = await everyFile(p.path, 3000); } catch {}
  const sizes = {};
  await Promise.all(files.slice(0, 3000).map(async (f) => {
    const info = await stat(path.join(p.path, f)).catch(() => null);
    if (!info) return;
    newest = Math.max(newest, info.mtimeMs);
    const lang = LANG[path.extname(f).slice(1).toLowerCase()];
    if (lang) sizes[lang] = (sizes[lang] || 0) + Math.min(info.size, 200_000);
  }));
  const all = Object.values(sizes).reduce((a, b) => a + b, 0) || 1;
  const langs = Object.entries(sizes).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([lang, n]) => [lang, Math.round(n / all * 100)]);
  const ofLang = files.filter((f) => LANG[path.extname(f).slice(1).toLowerCase()] === langs[0]?.[0]);
  const shown = FIRST.map((re) => files.find((f) => re.test(f))).find(Boolean) || ofLang[0] || files.find((f) => /^readme/i.test(f)) || files[0];
  let code = [];
  if (shown) try { const text = await readFile(path.join(p.path, shown)); if (!text.subarray(0, 2000).includes(0)) code = sketch(text.subarray(0, 20_000).toString('utf8')); } catch {}
  const found = detect(p.path, p.command);
  return { langs, lang: p.icon || found.lang || langs[0]?.[0] || '', files: files.length, changed: newest, sketch: code, web: found.web, runs: Boolean(found.main) };
}
async function card(p) {
  const there = fs.existsSync(p.path), old = cards.get(p.id);
  if (there && (!old || Date.now() - old.at > 15_000)) cards.set(p.id, { at: Date.now(), ...await look(p) });
  const { at, ...info } = cards.get(p.id) || {}, run = getRun(p.id, 'run');
  return { id: p.id, title: p.title, about: p.about || '', path: tidyPath(p.path), full: p.path, category: p.category || 'other', pinned: p.pinned, created: p.created, opened: p.opened, gone: !there, branch: there ? branchOf(p.path) : null, run: run ? runView(run) : null, ...info };
}

// ── Starting points ──────────────────────────────────────────────────────────
async function templates() {
  const out = [];
  for (const id of await readdir(TEMPLATES).catch(() => [])) try {
    const t = JSON.parse(await readFile(path.join(TEMPLATES, id, 'template.json'), 'utf8')), files = await everyFile(path.join(TEMPLATES, id, 'files'));
    const first = files.includes(t.open) ? t.open : files[0];
    out.push({ id, ...t, files: files.map(realName), sketch: sketch((await readFile(path.join(TEMPLATES, id, 'files', first), 'utf8')).slice(0, 20_000)) });
  } catch (err) { if (err.code !== 'ENOENT') console.warn(`[projects] template ${id}:`, err.message); }
  return out.sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));
}
const realName = (f) => f.replace(/(^|\/)_(gitignore|env|npmrc|dockerignore|env\.example)$/, '$1.$2');
async function fill(dir, words) {
  for (const f of await everyFile(dir)) {
    const full = path.join(dir, f), raw = await readFile(full);
    if (!raw.subarray(0, 4000).includes(0)) {
      const text = raw.toString('utf8'), next = text.replace(/\{\{(name|title)\}\}/g, (_, k) => (k !== 'title' || f.endsWith('.md') ? words[k] : /\.(json|toml)$/.test(f) ? JSON.stringify(words[k]).slice(1, -1) : words[k].replace(/[&<>{}]/g, (c) => `&#${c.charCodeAt(0)};`))) // the rest is HTML, JSX, Vue…;
      if (next !== text) await writeFile(full, next);
    }
    if (realName(f) !== f) await rename(full, path.join(dir, realName(f)));
  }
}
function newFolder(title) {
  const base = slug(title) || 'project', dir = home();
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) { const full = path.join(dir, n > 1 ? `${base}-${n}` : base); if (!fs.existsSync(full)) return full; }
}

// ── Other programs ───────────────────────────────────────────────────────────
const EDITORS = [['vscode', 'VS Code', 'code', 'vscode'], ['cursor', 'Cursor', 'cursor', 'cursor'], ['windsurf', 'Windsurf', 'windsurf', 'windsurf'], ['vscodium', 'VSCodium', 'codium', 'vscodium'], ['zed', 'Zed', 'zed', 'zed']];
const AIS = [['claude', 'Claude Code', 'claude', 'claude'], ['codex', 'Codex', 'codex', 'codex'], ['cursor-agent', 'Cursor', 'cursor-agent', 'cursor-app'], ['opencode', 'OpenCode', 'opencode', 'opencode']];
const isHere = (cmd) => Boolean(findCli(cmd) || (WIN && which(cmd)));

// ── Online package lists. Only the words typed into the search go out. ──
async function searchOnline(manager, q) {
  const get = async (url) => { const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'package-search' }, signal: AbortSignal.timeout(8000) }); if (res.status === 404) return null; if (!res.ok) throw plainError('The package list did not answer. Try again.', 502); return res.json(); };
  const e = encodeURIComponent(q);
  switch (manager) {
    case 'npm': return (await get(`https://registry.npmjs.org/-/v1/search?size=20&text=${e}`)).objects.map(({ package: p, downloads }) => ({ name: p.name, version: p.version, about: p.description || '', uses: downloads?.monthly || 0 }));
    case 'pip': { const p = /^[\w.-]+$/.test(q) ? await get(`https://pypi.org/pypi/${e}/json`) : null; return p ? [{ name: p.info.name, version: p.info.version, about: p.info.summary || '' }] : []; }
    case 'cargo': return (await get(`https://crates.io/api/v1/crates?per_page=20&q=${e}`)).crates.map((c) => ({ name: c.name, version: c.max_stable_version || c.max_version, about: c.description || '', uses: c.recent_downloads }));
    case 'bundler': return (await get(`https://rubygems.org/api/v1/search.json?query=${e}`)).slice(0, 20).map((g) => ({ name: g.name, version: g.version, about: g.info || '', uses: g.downloads }));
    case 'composer': return (await get(`https://packagist.org/search.json?per_page=20&q=${e}`)).results.map((g) => ({ name: g.name, version: '', about: g.description || '', uses: g.downloads }));
    case 'nuget': return (await get(`https://azuresearch-usnc.nuget.org/query?take=20&q=${e}`)).data.map((g) => ({ name: g.id, version: g.version, about: g.description || '', uses: g.totalDownloads }));
    case 'go': { const clean = q.replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`), p = /^[\w.-]+\.[a-z]+\/[\w./!~-]+$/.test(clean) ? await get(`https://proxy.golang.org/${clean}/@latest`).catch(() => null) : null; return p ? [{ name: q, version: p.Version, about: '' }] : []; }
    default: return [];
  }
}

const PREFS = 40_000; // characters, the page checks the rest itself

export function attachProjects(app, { sessionMiddleware, isOwner, ownerSocket = isOwner }) {
  const sockets = new Set(); // each has .project ('' on the list)
  const say = (ws, msg) => { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); };
  function tell(msg, id) {
    for (const ws of sockets) if (msg.type === 'run' || id === undefined || ws.project === id) say(ws, { ...msg, project: id });
  }
  const contextOf = (id) => {
    const p = load().projects.find((x) => x.id === id);
    if (!p) return { own: () => null };
    const real = (() => { try { return fs.realpathSync(p.path); } catch { return p.path; } })(), found = packagesCache(p);
    return {
      roots: [p.path, real], manager: found.manager, listed: found.items.map((i) => i.name), toolName,
      own(file) {
        let at = file.replace(/^\.[/\\]/, '').replace(/^webpack:\/\/\/?(?:\.\/)?/, '');
        for (const root of [p.path, real]) if (at.startsWith(root + path.sep)) at = at.slice(root.length + 1);
        at = at.split('\\').join('/');
        return path.isAbsolute(at) || at.startsWith('..') || at.split('/').some((n) => SKIP.has(n)) || !fs.existsSync(path.join(p.path, at)) ? null : at;
      },
    };
  };
  const known = new Map();
  const packagesCache = (p) => { const k = known.get(p.id); if (k && Date.now() - k.at < 3000) return k.list; const list = packages(p.path); known.set(p.id, { at: Date.now(), list }); return list; };
  const runs = createRuns({ tell, contextOf });

  // ── Who may ask ──
  const own = (req) => {
    const { origin, host, 'x-forwarded-host': forwarded, 'sec-fetch-site': site } = req.headers;
    if (site && site !== 'same-origin' && site !== 'none') return false;
    if (!origin) return true;
    try { const from = new URL(origin).host; return from === host || from === forwarded; } catch { return false; }
  };
  const session = (req) => new Promise((resolve) => sessionMiddleware(req, { getHeader() {}, setHeader() {}, writeHead() {}, end() {}, on() {} }, () => resolve(req)));
  const previews = createPreviews({ mayEnter: async (req) => isOwner(await session(req)) });
  app.use('/api/projects', (req, res, next) => {
    if (!isOwner(req)) return res.status(req.session?.userId || req.session?.mcUserId ? 403 : 401).json({ error: 'Only the owner of this dashboard can use Projects.' });
    if (!own(req)) return res.status(403).json({ error: 'Open the dashboard and try again.' });
    res.set('Cache-Control', 'no-store');
    next();
  });
  const on = (method, at, work) => app[method](`/api/projects${at}`, async (req, res) => {
    try { const out = await work(req, res); if (!res.headersSent) res.json(out ?? { ok: true }); } catch (err) {
      if (!err.status) console.error('[projects]', err);
      if (!res.headersSent) res.status(err.status || 500).json({ error: err.status ? err.message : err.code === 'EACCES' || err.code === 'EPERM' ? 'This computer does not allow that here.' : err.code === 'ENOSPC' ? 'The drive is full.' : `That did not work: ${err.message}`, changed: err.changed, gone: err.gone, missing: err.missing });
    }
  });
  const inProject = (method, at, work) => on(method, `/:id${at}`, (req, res) => { const p = project(req.params.id); return work(p, rootOf(p), req, res); });

  // ── The list ──
  on('get', '', async () => {
    findNew();
    return {
      folder: tidyPath(home()), categories: [...CATEGORIES, ...data.categories], prefs: data.prefs, projects: await Promise.all(data.projects.map(card)),
      editors: EDITORS.map(([id, name, cmd, scheme]) => ({ id, name, scheme, here: isHere(cmd) })), ais: AIS.filter(([, , cmd]) => isHere(cmd)).map(([id, name, cmd, icon]) => ({ id, name, cmd, icon })), user: os.userInfo().username, windows: WIN,
    };
  });
  on('get', '/templates', templates);
  on('get', '/tools', listTools);
  const toolSaid = (msg) => tell({ type: 'tool', ...msg });
  on('post', '/tools', (req) => { const ids = [].concat(req.body?.ids || []); if (!ids.length) throw plainError('Choose a language.'); try { installTools(ids, toolSaid); } catch (err) { throw plainError(err.message); } });
  on('delete', '/tools/:tool', async (req) => { try { await removeTool(req.params.tool); } catch (err) { throw plainError(err.message); } });
  on('get', '/helpers', languageHelp);
  on('post', '/helpers/:lang', async (req) => { await getServer(req.params.lang); return languageHelp(); });
  on('put', '/prefs', (req) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || JSON.stringify(req.body).length > PREFS) throw plainError('Those choices can’t be saved.');
    load().prefs = req.body; save();
  });
  on('post', '/categories', (req) => {
    const name = String(req.body?.name || '').trim().slice(0, 30);
    if (!name) throw plainError('Type a name.');
    if ([...CATEGORIES, ...load().categories].some((c) => c.toLowerCase() === name.toLowerCase())) throw plainError('There is already one with that name.', 409);
    data.categories.push(name); save();
    return { name };
  });
  on('delete', '/categories/:name', (req) => {
    load().categories = data.categories.filter((c) => c !== req.params.name);
    for (const p of data.projects) if (p.category === req.params.name) p.category = '';
    save();
  });
  on('put', '/folder', (req) => {
    const text = String(req.body?.path || '').trim(), full = path.resolve(text.startsWith('~') ? path.join(userHome(), text.slice(1)) : text);
    if (!text || full === userHome() || !isTerminalPathAllowed(full, { write: true }) || isProtectedPath(full)) throw plainError('Choose a folder inside your home folder.');
    fs.mkdirSync(full, { recursive: true });
    load().folder = checkFolder(full); save();
    return { folder: tidyPath(data.folder) };
  });
  on('get', '/browse', async (req) => {
    const text = String(req.query.path || '~'), full = path.resolve(text === '~' || text.startsWith('~/') ? path.join(userHome(), text.slice(1)) : text);
    if (!isTerminalPathAllowed(full)) throw plainError('The dashboard may not look there.', 403);
    const list = await readdir(full, { withFileTypes: true }).catch(() => { throw plainError('That folder can’t be opened.', 404); });
    return { path: tidyPath(full) === full && full === userHome() ? '~' : tidyPath(full), up: isTerminalPathAllowed(path.dirname(full)) && full !== path.dirname(full) ? (path.dirname(full) === userHome() ? '~' : tidyPath(path.dirname(full))) : null, folders: list.filter((d) => d.isDirectory() && !d.name.startsWith('.') && !SKIP.has(d.name)).map((d) => d.name).sort((a, b) => a.localeCompare(b)).slice(0, 500) };
  });

  // ── Making one ──
  on('post', '', async (req) => {
    const b = req.body || {}, title = String(b.title || '').trim().slice(0, 80), category = [...CATEGORIES, ...load().categories].includes(b.category) ? b.category : '';
    let p;
    if (b.from === 'folder') {
      const full = checkFolder(b.path), old = data.projects.find((x) => x.path === full);
      p = old || add(full, { title: title || path.basename(full), category });
    } else if (b.from === 'git') {
      const url = String(b.url || '').trim(), full = newFolder(title || path.basename(url).replace(/\.git$/, ''));
      try { await clone(url, full); } catch (err) { fs.rmSync(full, { recursive: true, force: true }); throw err; } // a folder that did not exist before
      p = add(full, { title: title || path.basename(full), category });
    } else {
      if (!title) throw plainError('Give the project a name.');
      const full = newFolder(title);
      let t = null;
      if (b.template && b.template !== 'empty') {
        if (!/^[a-z0-9-]+$/.test(b.template) || !fs.existsSync(path.join(TEMPLATES, b.template, 'template.json'))) throw plainError('That starting point does not exist.');
        t = JSON.parse(await readFile(path.join(TEMPLATES, b.template, 'template.json'), 'utf8'));
        await cp(path.join(TEMPLATES, b.template, 'files'), full, { recursive: true });
        await fill(full, { name: path.basename(full), title });
      } else { fs.mkdirSync(full); await writeFile(path.join(full, 'README.md'), `# ${title}\n`); }
      if (b.git !== false && hasTool('git')) await ACTIONS.init(full).catch(() => {});
      p = add(full, { title, category: category || KIND[t?.category] || '', about: t?.name || '', open: t?.open ? [realName(t.open)] : ['README.md'] });
    }
    save();
    return card(p);
  });
  on('patch', '/:id', async (req) => {
    const p = project(req.params.id), b = req.body || {};
    if (typeof b.title === 'string') { if (!b.title.trim()) throw plainError('Type a name.'); p.title = b.title.trim().slice(0, 80); }
    if (typeof b.pinned === 'boolean') p.pinned = b.pinned;
    if (typeof b.category === 'string' && [...CATEGORIES, ...data.categories].includes(b.category)) p.category = b.category;
    if (typeof b.command === 'string') p.command = b.command.trim().slice(0, 2000);
    if (b.env && typeof b.env === 'object') p.env = Object.fromEntries(Object.entries(b.env).filter(([k, v]) => /^[A-Za-z_]\w{0,100}$/.test(k) && typeof v === 'string').slice(0, 100));
    if (b.port === null || (Number.isInteger(b.port) && b.port > 1023 && b.port < 65536)) p.port = b.port;
    if (b.layout && typeof b.layout === 'object' && JSON.stringify(b.layout).length < 20_000) p.layout = b.layout; // open files and panel sizes
    save();
    cards.delete(p.id);
    return card(p);
  });
  /** `files: true` puts the folder in the trash, otherwise it only leaves the list. */
  on('delete', '/:id', async (req) => {
    const p = project(req.params.id);
    await runs.forget(p.id);
    await previews.close(p.id);
    let undo = null;
    if (req.query.files === '1' && fs.existsSync(p.path)) {
      checkFolder(p.path);
      undo = await trash(p.path);
    } else if (path.dirname(p.path) === home()) data.hidden = [...(data.hidden || []), p.path];
    data.projects = data.projects.filter((x) => x !== p);
    save();
    return { undo, project: p };
  });
  on('post', '/undo', async (req) => { // a deleted project comes back with its settings
    const { undo, project: p } = req.body || {};
    if (typeof p?.path !== 'string' || load().projects.some((x) => x.path === p.path)) throw plainError('It is already back.');
    if (undo) await restore(undo, (from) => from === p.path);
    const back = add(checkFolder(p.path), { title: String(p.title || path.basename(p.path)).slice(0, 80), category: String(p.category || ''), pinned: p.pinned === true, created: Number(p.created) || Date.now() });
    save();
    return card(back);
  });

  // ── One project ──
  inProject('get', '', async (p, root) => {
    p.opened = Date.now(); save();
    const { lang, langs } = await card(p), found = detect(root, p.command);
    return { id: p.id, title: p.title, full: fs.realpathSync(root), path: tidyPath(root), category: p.category || 'other', lang, langs, layout: p.layout || null, open: p.open || null, command: p.command || '', env: p.env || {}, port: p.port || null, tasks: taskView(found), runs: runsOf(p.id).map(runView) };
  });
  const taskView = (f) => ({ kind: f.kind, lang: f.lang, manager: f.manager, web: f.web, ready: f.ready, main: f.main && (f.kind === 'static' && !f.main.custom ? 'Live page, reloads when you save' : f.main.command), tasks: f.tasks, tools: f.tools, missing: f.missing.map((id) => ({ id, name: toolName(id) })) });
  inProject('get', '/tasks', (p, root) => taskView(detect(root, p.command)));
  inProject('get', '/files', (p, root, req) => listFolder(root, String(req.query.path || '')));
  inProject('get', '/all', async (p, root) => ({ files: await everyFile(root) }));
  inProject('get', '/file', (p, root, req) => readText(root, String(req.query.path || '')));
  inProject('put', '/file', async (p, root, req) => {
    const { path: at, text, mtime } = req.body || {};
    if (typeof text !== 'string' || !at) throw plainError('There is nothing to save.');
    return saveText(root, at, text, Number(mtime) || 0);
  });
  inProject('get', '/raw', (p, root, req, res) => new Promise((resolve, reject) => {
    const full = inside(root, String(req.query.path || ''));
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) throw plainError('That file is gone.', 404);
    // Somebody else's SVG or HTML must not run as part of the dashboard.
    res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
    if (req.query.download) res.attachment(path.basename(full));
    res.sendFile(full, { dotfiles: 'allow' }, (err) => (err && !res.headersSent ? reject(err) : resolve()));
  }));
  inProject('post', '/create', async (p, root, req) => { await create(root, req.body?.path, Boolean(req.body?.folder)); });
  inProject('post', '/move', async (p, root, req) => { for (const [from, to] of req.body?.moves || []) await move(root, from, to); });
  inProject('post', '/duplicate', async (p, root, req) => ({ path: await duplicate(root, req.body?.path) }));
  inProject('post', '/trash', async (p, root, req) => {
    const undo = [];
    for (const at of req.body?.paths || []) { const full = inside(root, at); if (full === root) throw plainError('Delete the project from its menu.'); undo.push(await trash(full)); }
    return { undo };
  });
  inProject('post', '/restore', async (p, root, req) => { for (const id of [...req.body?.undo || []].reverse()) await restore(String(id), (from) => from.startsWith(root + path.sep)); });
  inProject('post', '/upload', async (p, root, req) => {
    const at = String(req.query.path || ''), full = inside(root, at);
    if (!at || fs.existsSync(full)) throw plainError('There is already one with that name.', 409);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    try { await pipeline(req, fs.createWriteStream(full, { flags: 'wx' })); } catch (err) { if (err.code !== 'EEXIST') fs.rmSync(full, { force: true }); throw err; }
  });
  const query = (b) => { if (typeof b?.text !== 'string' || !b.text || b.text.length > 1000) throw plainError('Type what to look for.'); return { text: b.text, regex: Boolean(b.regex), cases: Boolean(b.cases), word: Boolean(b.word) }; };
  inProject('post', '/search', (p, root, req) => searchFiles(root, query(req.body)));
  inProject('post', '/replace', (p, root, req) => { if (typeof req.body?.to !== 'string') throw plainError('Type the new text.'); return replaceInFiles(root, query(req.body), req.body.to, Array.isArray(req.body.only) ? req.body.only : null); });
  inProject('post', '/format', (p, root, req) => format(root, String(req.body?.path || ''), String(req.body?.text ?? '')));

  // ── Git ──
  inProject('get', '/git', async (p, root) => ({ here: hasTool('git'), ...(hasTool('git') ? await gitStatus(root) : { repo: false }) }));
  inProject('get', '/git/branches', (p, root) => branches(root));
  inProject('get', '/git/saved', async (p, root, req) => ({ text: await savedText(root, String(req.query.path || '')) }));
  inProject('post', '/git/:action', async (p, root, req) => {
    if (!Object.hasOwn(ACTIONS, req.params.action)) throw plainError('Git can’t do that here.', 404);
    const out = await ACTIONS[req.params.action](root, req.body || {});
    return { ...(typeof out === 'object' ? out : {}), status: await gitStatus(root) };
  });

  // ── Running ──
  async function start(p, root, { task = 'run', command, newPort = false, cols, rows } = {}, title) {
    const found = detect(root, p.command);
    let what, name;
    if (command) { task = 'command'; what = String(command).slice(0, 4000); name = title || (what.length > 32 ? `${what.slice(0, 30)}…` : what); }
    else if (task === 'install') { what = found.install; name = 'Install packages'; }
    else if (task === 'run') { what = found.main?.command; name = 'App'; }
    else { const t = found.tasks.find((x) => x.id === task); what = t?.command; name = t?.name; }
    if (!what) throw plainError(task === 'run' ? 'The dashboard can’t tell how this project starts. Type the command in Run settings.' : 'This project has nothing like that.');
    if (found.missing.length && task !== 'command') throw Object.assign(plainError(`${found.missing.map(toolName).join(' and ')} is not installed yet.`, 409), { missing: found.missing.map((id) => ({ id, name: toolName(id) })) });
    if (!['install', 'command'].includes(task) && !found.ready && found.install) what = `${found.install} && ${what}`;
    if (getRun(p.id, task)?.state === 'running') await runs.stop(p.id, task);
    const needsPort = task === 'run' && (found.web || what.includes('$PORT'));
    if (needsPort) {
      const taken = load().projects.filter((x) => x !== p).map((x) => x.port).filter(Boolean);
      if (newPort) taken.push(p.port);
      const port = await freePort(newPort ? null : p.port, taken);
      if (port !== p.port) { p.port = port; save(); }
    }
    return runView(await runs.start({ project: p.id, task, name, command: what, cwd: root, web: needsPort, port: needsPort ? p.port : null, env: p.env, cols: Math.min(400, Number(cols) || 100), rows: Math.min(200, Number(rows) || 30), onEnd: () => { known.delete(p.id); cards.delete(p.id); if (task === 'run') previews.close(p.id); } }));
  }
  inProject('post', '/run', (p, root, req) => start(p, root, req.body || {}));
  on('post', '/:id/stop', (req) => runs.stop(project(req.params.id).id, String(req.body?.task || 'run')));
  inProject('post', '/preview', async (p) => {
    const run = getRun(p.id, 'run');
    if (run?.state !== 'running' || !run.port) throw plainError('The app is not running.', 409);
    try { return { door: await previews.open(p.id, run.port) }; } catch (err) { throw plainError(err.message); }
  });
  inProject('get', '/packages', (p, root) => packages(root));
  inProject('get', '/packages/search', async (p, root, req) => { const q = String(req.query.q || '').trim().slice(0, 100); return q ? searchOnline(detect(root).manager, q).catch((err) => { throw err.status ? err : plainError('The package list can’t be reached. Is this computer online?', 502); }) : []; });
  inProject('post', '/packages', async (p, root, req) => {
    const { action, names, dev } = req.body || {};
    if (!['add', 'remove'].includes(action) || !Array.isArray(names) || !names.length || names.length > 30 || !names.every(validPackage)) throw plainError('That is not the name of a package.');
    const found = detect(root);
    let command;
    if (found.manager === 'pip') { changeRequirements(root, action, names); command = action === 'add' ? detect(root).install : `${found.install?.startsWith('python') ? `${found.install} && ` : ''}${WIN ? '.venv\\Scripts\\python.exe' : '.venv/bin/python'} -m pip uninstall -y ${names.join(' ')}`; }
    else command = packageCommand(root, action, names, { dev: Boolean(dev) }, found);
    if (!command) throw plainError('This kind of project has no packages here.');
    known.delete(p.id);
    return start(p, root, { command }, 'Packages');
  });
  inProject('post', '/open-in', (p, root, req) => {
    const editor = EDITORS.find(([id]) => id === req.body?.editor), bin = editor && (findCli(editor[2]) || which(editor[2]));
    if (!bin) throw plainError('That program is not installed on this computer.');
    const files = req.body.path ? ['-g', `${inside(root, req.body.path)}:${Number(req.body.line) || 1}`] : [];
    spawn(bin, [root, ...(editor[0] === 'zed' ? files.slice(1) : files)], { env: cleanEnv(), detached: true, stdio: 'ignore', shell: /\.(cmd|bat)$/.test(bin) }).on('error', () => {}).unref();
  });

  // ── Live connection ──
  const watching = new Map(); // project -> { stop, count }
  function follow(id) {
    const w = watching.get(id);
    if (w) { w.count++; return; }
    watching.set(id, { count: 1, stop: watch(project(id).path, (paths) => { cards.delete(id); tell({ type: 'files', paths }, id); }) });
  }
  function leave(id) { const w = watching.get(id); if (w && !--w.count) { w.stop(); watching.delete(id); } }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  const languageSockets = attachLanguageServers({ project, rootOf });
  setInterval(() => { for (const ws of wss.clients) { if (ws.quiet) ws.terminate(); else { ws.quiet = true; ws.ping(); } } }, 30_000).unref();
  wss.on('connection', (ws) => ws.on('pong', () => { ws.quiet = false; }).on('message', () => { ws.quiet = false; }).on('error', () => {}));
  function attachSocket(server) {
    server.on('upgrade', async (req, socket, head) => {
      const url = new URL(req.url, 'http://x');
      if (!url.pathname.startsWith('/ws/projects')) return;
      socket.on('error', () => {});
      if (!own(req) || !req.headers.origin || !ownerSocket(await session(req), socket)) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
        const id = url.searchParams.get('id') || '';
        try { if (id) rootOf(project(id)); } catch { return ws.close(4004, 'gone'); }
        if (url.pathname === '/ws/projects/language') return languageSockets(ws, id, url.searchParams.get('lang'));
        ws.project = id;
        sockets.add(ws);
        if (id) follow(id);
        ws.on('close', () => { sockets.delete(ws); if (id) leave(id); });
        say(ws, { type: 'hello', runs: (id ? runsOf(id) : []).map((r) => ({ ...runView(r), out: r.out })) });
        ws.on('message', (raw) => {
          let m;
          try { m = JSON.parse(raw); } catch { return; }
          if (!id) return;
          if (m.type === 'input' && typeof m.data === 'string') runs.send(id, String(m.task), { type: 'input', data: m.data });
          if (m.type === 'resize' && m.cols > 1 && m.cols < 500 && m.rows > 1 && m.rows < 300) runs.send(id, String(m.task), { type: 'resize', cols: Math.floor(m.cols), rows: Math.floor(m.rows) });
        });
      });
    });
  }
  load();
  previews.tidy().catch(() => {});
  runs.restore().catch((err) => console.warn('[projects]', err.message));
  emptyOldTrash().catch(() => {});
  return { attachSocket };
}
