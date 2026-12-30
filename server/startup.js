/**
 * The Startup Apps page: every program that starts with this computer, its order, and switching, adding and removing.
 * Linux: the autostart files every desktop reads. An app is only ever named by an id from the list read here, never by a path.
 * Windows: the list and the switches of the Rust helper. State (pause, order, what was removed): startup.json.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { dataDir, IS_LINUX, IS_WINDOWS } from './platform.js';
import { helper, switchStartup } from './optimize.js';

const run = promisify(execFile);
const FILE = path.join(dataDir(), 'startup.json');
const EVERYONE = '/etc/xdg/autostart';
export const PAUSES = [0, 2, 5, 10, 20, 30];
class Refused extends Error {}

const readState = () => { try { return { gap: 0, order: [], removed: [], ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { return { gap: 0, order: [], removed: [] }; } };
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}
const change = (fn) => { const s = readState(); fn(s); write(FILE, JSON.stringify(s)); };

// ── Autostart files (Linux) ──────────────────────────────────────────────────
const absolute = (p) => (p && path.isAbsolute(p) ? p : null);
const own = () => path.join(absolute(process.env.XDG_CONFIG_HOME) || path.join(os.homedir(), '.config'), 'autostart');
const inEntry = (text) => { const l = text.split(/\r?\n/), a = l.findIndex((x) => x.trim() === '[Desktop Entry]'); let z = l.findIndex((x, i) => i > a && x.trim().startsWith('[')); if (z < 0) z = l.length; return { l, a, z: a < 0 ? a : z }; };
export function value(text, key) {
  const { l, a, z } = inEntry(text);
  for (let i = a + 1; i < z; i++) { const at = l[i].indexOf('='); if (at > 0 && l[i].slice(0, at).trim() === key) return l[i].slice(at + 1).trim(); }
  return '';
}
/** The same file with these lines changed. null takes a line out. */
export function withValues(text, values) {
  const { l, a, z } = inEntry(text);
  const kept = l.slice(a + 1, z).filter((x) => !Object.hasOwn(values, x.split('=')[0].trim()));
  while (kept.length && !kept.at(-1).trim()) kept.pop();
  const added = Object.entries(values).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`);
  return [...l.slice(0, a + 1), ...kept, ...added, ...(z < l.length ? ['', ...l.slice(z)] : [''])].join('\n');
}
/** The words of an Exec line, without its %U and the like. null when it can't be read. */
export function words(exec) {
  const s = exec.replace(/\\\\/g, '\\'), out = [];
  for (let i = 0; i < s.length;) {
    if (/\s/.test(s[i])) { i += 1; continue; }
    let word = '', quoted = false;
    while (i < s.length && !/\s/.test(s[i])) {
      const q = s[i];
      if (q !== '"' && q !== "'") { word += q; i += 1; continue; }
      quoted = true;
      for (i += 1; s[i] !== q; i += 1) {
        if (i >= s.length) return null;
        if (q === '"' && s[i] === '\\' && '"`$\\'.includes(s[i + 1])) i += 1;
        word += s[i];
      }
      i += 1;
    }
    if (quoted || !/^%[a-zA-Z]$/.test(word)) out.push(word.replace(/%%/g, '%'));
  }
  return out;
}
/**
 * The line that starts a program some seconds later. Only some desktops know X-GNOME-Autostart-Delay, a shell works on all.
 * null for a command with $, ` or \ in it: systemd (KDE, newer GNOME) and GLib (Cinnamon, MATE, XFCE) read those differently.
 */
export function later(exec, seconds) {
  const args = words(exec);
  if (!args?.length || args.some((a) => /[$`\\\n]/.test(a))) return null;
  // ' inside '…' would need a backslash, so a word with one goes in "…" and one with both kinds can't be delayed.
  if (args.some((a) => a.includes("'") && a.includes('"'))) return null;
  const shell = args.map((a) => (/^[\w@+=:,./-]+$/.test(a) ? a : a.includes("'") ? `"${a}"` : `'${a}'`)).join(' ');
  return `sh -c "sleep ${seconds}; exec ${shell.replace(/%/g, '%%').replace(/"/g, '\\\\"')}"`;
}
const delayOf = (text) => Number(value(text, 'X-Maximus-Delay') || value(text, 'X-GNOME-Autostart-Delay')) || 0;
const commandOf = (text) => value(text, 'X-Maximus-Exec') || value(text, 'Exec');
/** The file with its program starting after so many seconds. The command it had stays in the file, to go back to. */
export function delayed(text, seconds) {
  const exec = commandOf(text), wait = seconds ? later(exec, seconds) : null;
  return withValues(text, { Exec: wait || exec, 'X-GNOME-Autostart-Delay': null, 'X-Maximus-Exec': wait && exec, 'X-Maximus-Delay': wait && String(seconds) });
}

const readDir = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.desktop')); } catch { return []; } };
const readFile = (f) => { try { const t = fs.readFileSync(f, 'utf8'); return inEntry(t).a < 0 ? null : t; } catch { return null; } };
function autostart() {
  const all = new Map();
  for (const id of readDir(EVERYONE)) {
    const text = readFile(path.join(EVERYONE, id));
    // Parts of the desktop itself (keyring, sound, screen lock) are marked hidden or for one desktop: shown, never changed.
    if (text) all.set(id, { id, text, system: true, part: value(text, 'NoDisplay') === 'true' || value(text, 'OnlyShowIn') !== '' });
  }
  for (const id of readDir(own())) {
    const text = readFile(path.join(own(), id)), was = all.get(id);
    if (text) all.set(id, { id, text, system: Boolean(was), part: Boolean(was?.part) });
  }
  return all;
}
const isOn = (text) => value(text, 'Hidden') !== 'true' && value(text, 'X-GNOME-Autostart-enabled') !== 'false';

// ── Programs that are installed, and logos ───────────────────────────────────
const shares = () => [absolute(process.env.XDG_DATA_HOME) || path.join(os.homedir(), '.local/share'), path.join(os.homedir(), '.local/share/flatpak/exports/share'), '/var/lib/flatpak/exports/share', '/usr/local/share', '/usr/share', '/var/lib/snapd/desktop'];
function installed() {
  const all = new Map();
  for (const dir of shares()) for (const id of readDir(path.join(dir, 'applications'))) {
    const text = !all.has(id) && readFile(path.join(dir, 'applications', id));
    if (text) all.set(id, { id, text });
  }
  return [...all.values()];
}
const program = (exec) => { const w = words(exec) || []; return path.basename(w.find((x) => x !== 'env' && !/^\w+=/.test(x)) || ''); };
function iconName(app) {
  const name = value(app.text, 'Icon');
  if (name) return name;
  const all = installed(), bin = program(commandOf(app.text));
  const same = all.find((x) => x.id === app.id) || (bin && !['sh', 'bash'].includes(bin) && all.find((x) => program(value(x.text, 'Exec')) === bin));
  return same ? value(same.text, 'Icon') : '';
}
const IMAGE = /\.(png|svg|jpe?g|webp)$/i, SIZES = ['128', '96', '64', '256', '48', 'scalable', '512', '32'];
const found = new Map();
function iconFile(name) {
  if (!name) return null;
  if (path.isAbsolute(name)) return IMAGE.test(name) && fs.existsSync(name) ? name : null;
  if (!/^[\w.+-]+$/.test(name)) return null;
  if (found.has(name)) return found.get(name);
  const file = IMAGE.test(name) ? [name] : [`${name}.png`, `${name}.svg`];
  const first = ['hicolor', 'Papirus', 'breeze', 'Mint-Y', 'Yaru', 'Adwaita', 'gnome'];
  const places = shares().flatMap((dir) => {
    let themes = [];
    try { themes = fs.readdirSync(path.join(dir, 'icons')); } catch {}
    themes.sort((a, b) => (first.indexOf(a) + 1 || 99) - (first.indexOf(b) + 1 || 99) || a.localeCompare(b));
    return themes.map((t) => path.join(dir, 'icons', t));
  });
  const tries = function* () {
    for (const theme of places) for (const s of SIZES) for (const sub of [`${/\d/.test(s) ? `${s}x${s}` : s}/apps`, `apps/${s}`]) for (const f of file) yield path.join(theme, sub, f);
    for (const dir of shares()) for (const f of file) yield path.join(dir, 'pixmaps', f);
  };
  let hit = null;
  for (const f of tries()) if (fs.existsSync(f)) { hit = f; break; }
  if (hit) found.set(name, hit); // a miss is looked up again: the program may get installed
  return hit;
}
/** Windows: the picture inside the program's own file. */
const PICTURE = 'Add-Type -AssemblyName System.Drawing; $f=$env:MAXIMUS_ICON_OF; if ($f -like "*.lnk") { $f=(New-Object -ComObject WScript.Shell).CreateShortcut($f).TargetPath }; $m=New-Object IO.MemoryStream; [Drawing.Icon]::ExtractAssociatedIcon($f).ToBitmap().Save($m,[Drawing.Imaging.ImageFormat]::Png); [Convert]::ToBase64String($m.ToArray())';
async function windowsIcon(cmd) {
  if (found.has(cmd)) return found.get(cmd);
  const exe = cmd.replace(/%(\w+)%/g, (all, k) => process.env[k] || all).match(/^"([^"]+)"|^(.+?\.(?:exe|lnk))(?=\s|$)/i);
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PICTURE], { timeout: 15000, windowsHide: true, env: { ...process.env, MAXIMUS_ICON_OF: exe?.[1] || exe?.[2] || cmd } });
  const png = Buffer.from(stdout.trim(), 'base64');
  found.set(cmd, png);
  return png;
}

// ── Services and containers ──────────────────────────────────────────────────
const lines = (out) => out.split('\n').map((l) => l.trim()).filter(Boolean);
const booted = () => Date.now() - os.uptime() * 1000;
/** Seconds after the computer came on, or the moment of a later start. */
const startedAt = (ms) => { const s = (ms - booted()) / 1000; return s < 900 ? { after: Math.max(0, Math.round(s)) } : { at: Math.round(ms) }; };
const MINE = () => path.join(absolute(process.env.XDG_CONFIG_HOME) || path.join(os.homedir(), '.config'), 'systemd/user') + path.sep;
// A dashboard that is a system service itself has to be told where the services of its user live.
const session = () => ({ ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid()}` });
const itself = () => { try { return fs.readFileSync('/proc/self/cgroup', 'utf8').trim().split('/').pop(); } catch { return ''; } };
async function services(user) {
  const ctl = (...args) => run('systemctl', [...(user ? ['--user'] : []), '--no-pager', ...args], { maxBuffer: 1e7, timeout: 15000, env: session() }).then((r) => r.stdout);
  const names = lines(await ctl('list-unit-files', '--type=service', '--state=enabled,disabled', '--no-legend', '--plain')).map((l) => l.split(/\s+/)).filter(([n]) => !n.includes('@.'));
  if (!names.length) return [];
  const shown = (await ctl('show', '-p', 'Id,Description,FragmentPath,ActiveState,UnitFileState,ActiveEnterTimestampMonotonic', '--', ...names.map(([n]) => n))).split('\n\n');
  const me = itself(), seen = new Set();
  return shown.map((block) => Object.fromEntries(lines(block).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))).flatMap((u) => {
    const mine = user ? u.FragmentPath?.startsWith(MINE()) : u.FragmentPath?.startsWith('/etc/systemd/system/');
    const on = u.UnitFileState === 'enabled';
    if (!u.Id || seen.has(u.Id) || !(on || (mine && u.UnitFileState === 'disabled'))) return [];
    seen.add(u.Id);
    const name = u.Id.replace(/\.service$/, ''), at = Number(u.ActiveEnterTimestampMonotonic) / 1000, dashboard = u.Id === me;
    return [{
      id: `${user ? 'user' : 'system'}:${u.Id}`, name, note: u.Description === u.Id ? '' : u.Description, on, part: !mine, dashboard, can: user && mine && !dashboard,
      running: u.ActiveState === 'active', ...(u.ActiveState === 'active' && at ? startedAt(booted() + at) : {}),
      command: user || dashboard ? null : `sudo systemctl ${on ? 'disable' : 'enable'} ${name}`,
    }];
  });
}
async function containers() {
  const ids = lines((await run('docker', ['ps', '-aq'], { timeout: 10000 })).stdout);
  if (!ids.length) return [];
  const { stdout } = await run('docker', ['inspect', '--format', '{{json .Name}}\t{{json .Config.Image}}\t{{json .HostConfig.RestartPolicy.Name}}\t{{json .State.StartedAt}}\t{{json .State.Running}}', ...ids], { timeout: 15000, maxBuffer: 1e7 });
  return lines(stdout).map((l) => l.split('\t').map((x) => JSON.parse(x))).filter(([, , again]) => ['always', 'unless-stopped'].includes(again)).map(([name, image, , at, running]) => ({
    id: `docker:${name.slice(1)}`, name: name.slice(1), note: image, on: true, part: false, can: false, docker: true, running, ...(running ? startedAt(Date.parse(at)) : {}),
    command: `docker update --restart=no ${name.slice(1)}`,
  }));
}

// ── What the page shows and does ─────────────────────────────────────────────
function apps() {
  const { order } = readState(), rank = (a) => { const i = order.indexOf(a.id); return i < 0 ? 1e6 : i; };
  return [...autostart().values()].map(({ id, text, system, part }) => ({
    id, name: value(text, 'Name') || id.replace(/\.desktop$/, ''), note: value(text, 'Comment'), cmd: commandOf(text), on: isOn(text), part, can: !part,
    removable: !system, delay: delayOf(text), fixed: !part && later(commandOf(text), 1) === null,
  })).sort((a, b) => a.part - b.part || b.on - a.on || rank(a) - rank(b) || a.delay - b.delay || a.name.localeCompare(b.name));
}
async function overview() {
  const { gap, removed } = readState();
  const base = { pauses: PAUSES, gap, removed: removed.map(({ id, name }) => ({ id, name })), services: [] };
  if (IS_WINDOWS) return { ...base, system: 'windows', apps: (await helper('startup')).startup.map((p) => ({ ...p, note: '', part: false, removable: false, delay: 0 })).sort((a, b) => b.on - a.on || a.name.localeCompare(b.name)) };
  if (!IS_LINUX) return { ...base, system: 'mac', apps: [] };
  const parts = await Promise.all([services(true), services(false), containers()].map((p) => p.catch(() => []))); // no systemd or no Docker here
  const when = (s) => s.after ?? (s.at ? 1e6 + s.at / 1e6 : 1e12);
  return { ...base, system: 'linux', apps: apps(), services: parts.flat().sort((a, b) => b.on - a.on || when(a) - when(b) || a.name.localeCompare(b.name)) };
}
const known = (id) => { const app = typeof id === 'string' && autostart().get(id); if (!app || app.part) throw new Refused('Unknown app'); return app; };
const linux = () => { if (!IS_LINUX) throw new Refused('Not available on this system'); };
/** Gives every app its moment: the first right away, each next one a pause later. */
function applyOrder() {
  const { gap, order } = readState();
  if (!order.length) return;
  const all = autostart();
  let turn = 0;
  for (const { id, on, can, delay } of apps()) {
    if (!can || !on) continue;
    const seconds = gap * turn++, { text } = all.get(id);
    if (seconds !== delay) { const next = delayed(text, seconds); if (next !== text) write(path.join(own(), id), next); }
  }
}

export function attachStartup(app) {
  const answer = (get) => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { res.json(await get(req.body || {})); } catch (err) { res.status(err instanceof Refused ? 400 : 500).json({ error: err.message }); }
  };
  app.get('/api/startup', answer(overview));
  app.get('/api/startup/icon', async (req, res) => {
    try {
      const id = String(req.query.id || ''), list = req.query.of === 'installed';
      // A picture may be an SVG: opened by itself it must not be able to run anything.
      res.set({ 'Cache-Control': 'private, max-age=3600', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      if (IS_WINDOWS) {
        const one = (await helper('startup')).startup.find((p) => p.id === id);
        return one ? res.type('png').send(await windowsIcon(one.cmd)) : res.sendStatus(404);
      }
      const one = IS_LINUX && (list ? installed().find((x) => x.id === id) : autostart().get(id)), file = one && iconFile(iconName(one));
      return file ? res.sendFile(file, { dotfiles: 'allow', cacheControl: false }) : res.sendStatus(404);
    } catch { return res.sendStatus(404); }
  });
  app.post('/api/startup/switch', answer(async ({ id, on }) => {
    if (typeof id !== 'string' || typeof on !== 'boolean') throw new Refused('Unknown choice');
    if (id.startsWith('user:') && IS_LINUX) {
      const one = (await services(true)).find((s) => s.id === id && s.can);
      if (!one) throw new Refused('This one can not be switched here');
      await run('systemctl', ['--user', on ? 'enable' : 'disable', '--', id.slice(5)], { timeout: 15000, env: session() }); // only the next start: what runs now keeps running
    } else {
      if (IS_LINUX) known(id);
      await switchStartup(id, on);
      if (IS_LINUX) applyOrder();
    }
    return overview();
  }));
  app.post('/api/startup/order', answer(({ ids, gap }) => {
    linux();
    if (!Array.isArray(ids) || !PAUSES.includes(gap)) throw new Refused('Unknown choice');
    ids.forEach(known);
    change((s) => { s.order = [...new Set(ids)]; s.gap = gap; });
    applyOrder();
    return overview();
  }));
  app.post('/api/startup/remove', answer(({ id }) => {
    linux();
    const { text, system } = known(id);
    if (system) throw new Refused('This one belongs to the system. Switch it off instead.');
    change((s) => { s.removed = [{ id, name: value(text, 'Name') || id, text }, ...s.removed.filter((r) => r.id !== id)]; }); // kept first, so it can come back
    fs.unlinkSync(path.join(own(), id));
    applyOrder();
    return overview();
  }));
  app.post('/api/startup/back', answer(({ id }) => {
    linux();
    const one = readState().removed.find((r) => r.id === id);
    if (!one) throw new Refused('Unknown app');
    if (!autostart().has(id)) write(path.join(own(), id), one.text);
    change((s) => { s.removed = s.removed.filter((r) => r.id !== id); });
    applyOrder();
    return overview();
  }));
  // The two below decide what this computer runs, so they are the owner's (users.js does not list them for anybody else).
  app.get('/api/startup/installed', answer(() => {
    linux();
    const have = autostart();
    return { apps: installed().filter(({ id, text }) => value(text, 'Type') === 'Application' && value(text, 'NoDisplay') !== 'true' && value(text, 'Hidden') !== 'true' && value(text, 'Exec') && !have.has(id))
      .map(({ id, text }) => ({ id, name: value(text, 'Name'), note: value(text, 'Comment') })).sort((a, b) => a.name.localeCompare(b.name)) };
  }));
  app.post('/api/startup/add', answer(({ app: id, name, command }) => {
    linux();
    if (id !== undefined) {
      const one = installed().find((x) => x.id === id);
      if (!one) throw new Refused('Unknown app');
      if (autostart().has(id)) throw new Refused('This app is in the list already');
      write(path.join(own(), id), withValues(one.text, { Hidden: 'false' }));
    } else {
      const clean = (x, max) => { const t = typeof x === 'string' ? x.trim() : ''; if (!t || t.length > max || /[\r\n\0]/.test(t)) throw new Refused('Fill in a name and a command'); return t; };
      const title = clean(name, 60), exec = clean(command, 1000).replace(/\\/g, '\\\\').replace(/%/g, '%%');
      const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app';
      let file = `${slug}.desktop`;
      for (let n = 2, all = autostart(); all.has(file); n += 1) file = `${slug}-${n}.desktop`;
      write(path.join(own(), file), `[Desktop Entry]\nType=Application\nName=${title}\nExec=${exec}\nHidden=false\n`);
    }
    applyOrder();
    return overview();
  }));
}
