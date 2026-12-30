// File Analytics (files-dashboard.html). Names and paths come from the disk: they only ever go in as text.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '' });
const icon = (name, cls = '') => { const i = el('i', `ph ph-${name} ${cls}`); i.setAttribute('aria-hidden', 'true'); return i; };
const calm = () => document.documentElement.dataset.motion === 'less' || matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.22,1,.36,1)';

// ── Left panel ──
{
  const panel = $('nav-sidebar'), shade = $('nav-overlay');
  const keep = (v) => { try { localStorage.setItem('maximus_nav_collapsed', v ? '1' : '0'); } catch {} };
  $('sidebar-toggle').addEventListener('click', () => {
    if (window.innerWidth <= 900) { panel.classList.toggle('mobile-open'); shade.classList.toggle('visible'); }
    else keep(panel.classList.toggle('collapsed'));
  });
  document.querySelector('.sidebar-logo')?.addEventListener('click', () => {
    if (window.innerWidth > 900) { panel.classList.add('collapsed'); keep(true); }
  });
  try { if (window.innerWidth > 900 && localStorage.getItem('maximus_nav_collapsed') === '1') panel.classList.add('collapsed'); } catch {}
  shade.addEventListener('click', () => { panel.classList.remove('mobile-open'); shade.classList.remove('visible'); });
}

// ── Words and numbers ──
const TYPES = {
  video: { label: 'Video', icon: 'film-strip', ext: 'mp4,mkv,avi,mov,wmv,flv,webm,m4v,mpg,mpeg' },
  image: { label: 'Images', icon: 'image', ext: 'jpg,jpeg,png,gif,webp,bmp,svg,ico,tiff,heic,avif' },
  audio: { label: 'Audio', icon: 'music-notes', ext: 'mp3,flac,wav,aac,ogg,m4a,wma,opus' },
  doc: { label: 'Docs', icon: 'file-text', ext: 'pdf,doc,docx,xls,xlsx,ppt,pptx,txt,md,csv,json,xml,yaml,yml' },
  code: { label: 'Code', icon: 'code', ext: 'js,jsx,tsx,py,go,rs,c,cpp,h,java,php,rb,sh,bash,css,html,sql' },
  archive: { label: 'Archives', icon: 'file-zip', ext: 'zip,tar,gz,bz2,xz,7z,rar,deb,rpm,iso' },
  other: { label: 'Other', icon: 'file', ext: '' },
};
const BY_EXT = new Map(Object.entries(TYPES).flatMap(([type, t]) => t.ext.split(',').map((e) => [e, type])));
// .ts is both a TypeScript file and a TV recording: recordings are the big ones.
const typeOf = (ext, size) => (ext === 'ts' ? (size > 2e6 ? 'video' : 'code') : BY_EXT.get(ext) || 'other');

function fmtBytes(b) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (b >= 1024 && i < units.length - 1) { b /= 1024; i++; }
  return `${i ? b.toFixed(b < 10 ? 2 : 1) : Math.round(b)} ${units[i]}`;
}
function fmtAge(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
const num = (n) => n.toLocaleString();
const nFiles = (n) => (n === 1 ? '1 file' : `${num(n)} files`);
const share = (part, whole) => { const p = whole ? (part / whole) * 100 : 0; return p && p < 1 ? '<1%' : `${Math.round(p)}%`; };
const filesLink = (dir) => `/files?path=${encodeURIComponent(dir)}`;

/** A number that counts from what it showed to what it is now. */
function count(node, to, format) {
  const from = node._v ?? 0, start = performance.now();
  node._v = to;
  cancelAnimationFrame(node._raf);
  node.classList.remove('skel');
  if (from === to || calm()) { node.textContent = format(to); return; }
  const step = (now) => {
    const k = Math.min(1, Math.max(0, (now - start) / 400));
    node.textContent = format(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
    if (k < 1) node._raf = requestAnimationFrame(step);
  };
  step(start);
}

// ── Rows ──
function makeRow(r) {
  const row = el(r.href ? 'a' : r.press ? 'button' : 'div', 'row');
  if (r.press) row.type = 'button';
  const text = el('span', 'r-text'), nums = el('span', 'r-nums'), meter = el('span', 'meter');
  text.append(el('span', 'r-name'), el('span', 'r-sub'));
  nums.append(el('b', 'r-val'), el('span', 'r-more'));
  meter.append(el('i'));
  row.append(icon(r.icon), text, nums, ...(r.part === undefined ? [] : [meter]));
  return row;
}

function fillRow(row, r) {
  const [mark, text, nums, meter] = row.children;
  row.classList.remove(...Object.keys(TYPES).map((t) => `t-${t}`));
  if (r.tone) row.classList.add(`t-${r.tone}`);
  row.classList.toggle('dim', Boolean(r.dim));
  mark.className = `ph ph-${r.icon}`;
  const [name, sub] = text.children, [val, more] = nums.children;
  for (const [node, value, own] of [[name, r.name, r.own], [sub, r.sub, r.subOwn]]) {
    node.toggleAttribute('data-own', Boolean(own)); // never translate what comes from the disk
    if (node.textContent !== (value || '')) node.textContent = value || '';
  }
  sub.hidden = r.sub === undefined;
  val.textContent = r.value;
  more.textContent = r.more || '';
  more.hidden = r.more === undefined;
  name.title = r.own ? r.title || r.name : ''; // the full name, on hover
  if (r.href) row.href = r.href;
  if (r.press) { row.onclick = r.press; row.setAttribute('aria-pressed', String(Boolean(r.pressed))); }
  if (meter) meter.firstChild.style.setProperty('--p', r.part.toFixed(4));
}

/** Shows `rows` in `box`. A row with the same key stays, so its bar morphs and it glides to its new place. */
function paint(box, rows, none = 'No files of this kind here.') {
  if (!rows.length) { box.replaceChildren(el('p', 'none', none)); return; }
  const old = new Map([...box.children].filter((c) => c.dataset.key !== undefined).map((c) => [c.dataset.key, c]));
  const was = new Map([...old.values()].map((c) => [c, c.getBoundingClientRect()]));
  const nodes = rows.map((r, i) => {
    let node = old.get(r.key);
    if (!node) {
      node = makeRow(r);
      node.dataset.key = r.key;
      node.classList.add('in');
      node.style.setProperty('--i', Math.min(i, 12));
      node.addEventListener('animationend', () => node.classList.remove('in'), { once: true });
    }
    return node;
  });
  const focused = document.activeElement;
  box.replaceChildren(...nodes);
  if (nodes.includes(focused)) focused.focus({ preventScroll: true });
  void box.offsetWidth; // the bars start from what they showed
  nodes.forEach((node, i) => fillRow(node, rows[i]));
  if (calm()) return;
  for (const [node, a] of was) {
    if (!node.isConnected) continue;
    const b = node.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
    if (dx || dy) node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: EASE });
  }
}

// ── What is on the page ──
let data = null; // { root, sep, base, files, folders }
let type = 'all';
let only = ''; // an extension picked in the list
const all = { folders: false, exts: false, large: false, recent: false }; // "Show all" pressed
const LIMIT = { folders: 8, exts: 12, large: 8, recent: 8 };
const MOST = 100; // files listed at most

function read(body) {
  const root = body.root, sep = !root.startsWith('/') && root.includes('\\') ? '\\' : '/';
  const files = [];
  let folders = 0;
  for (const item of body.items) {
    if (item.isDir) { folders++; continue; }
    const dot = item.name.lastIndexOf('.');
    const ext = dot > 0 ? item.name.slice(dot + 1).toLowerCase() : '';
    files.push({ ...item, ext, type: typeOf(ext, item.size) });
  }
  return { root, sep, base: root.endsWith(sep) ? root : root + sep, files, folders, cut: body.cut };
}

/** Puts the first few rows and offers the rest. */
function some(key, items, toRow, none) {
  const limit = LIMIT[key], most = key === 'large' || key === 'recent' ? MOST : Infinity;
  paint($(key), items.slice(0, all[key] ? most : limit).map(toRow), none);
  const more = document.querySelector(`[data-more="${key}"]`);
  more.hidden = items.length <= limit;
  more.textContent = all[key] ? 'Show less' : items.length > most ? `Show top ${most}` : `Show all ${num(items.length)}`;
  more.setAttribute('aria-expanded', String(all[key]));
}

function fileRow(f, value, more, part) {
  const cut = f.path.lastIndexOf(data.sep), dir = f.path.slice(0, cut) || data.sep;
  const inside = f.path.startsWith(data.base) ? f.path.slice(data.base.length, Math.max(cut, data.base.length)) : dir;
  return { key: f.path, icon: TYPES[f.type].icon, tone: f.type, name: f.name, own: true, sub: inside || 'In this folder', subOwn: Boolean(inside), title: f.path, value, more, part, href: filesLink(dir) };
}

function renderFiles(files) {
  const shown = only ? files.filter((f) => f.ext === only) : files;
  $('only-bar').hidden = !only;
  if (only) {
    $('only-name').textContent = `Only .${only}`;
    $('only').setAttribute('aria-label', 'Show all extensions');
  }
  const bySize = [...shown].sort((a, b) => b.size - a.size), top = bySize[0]?.size || 1;
  some('large', bySize, (f) => fileRow(f, fmtBytes(f.size), fmtAge(f.mtime), f.size / top));
  some('recent', [...shown].sort((a, b) => b.mtime - a.mtime), (f) => fileRow(f, fmtAge(f.mtime), fmtBytes(f.size)));
}

function render() {
  if (!data) return;
  const files = type === 'all' ? data.files : data.files.filter((f) => f.type === type);
  const types = {}, exts = new Map(), folders = new Map();
  for (const f of data.files) types[f.type] = (types[f.type] || 0) + f.size;
  let total = 0, largest = null, newest = null;
  for (const f of files) {
    total += f.size;
    if (!largest || f.size > largest.size) largest = f;
    if (!newest || f.mtime > newest.mtime) newest = f;
    if (f.ext) {
      const e = exts.get(f.ext) || exts.set(f.ext, { ext: f.ext, type: f.type, count: 0, size: 0 }).get(f.ext);
      e.count++; e.size += f.size;
    }
    const rel = f.path.startsWith(data.base) ? f.path.slice(data.base.length) : f.name;
    const cut = rel.indexOf(data.sep), top = cut < 0 ? '' : rel.slice(0, cut);
    const at = folders.get(top) || folders.set(top, { name: top, count: 0, size: 0 }).get(top);
    at.count++; at.size += f.size;
  }

  // Overview
  count($('stat-files'), files.length, num);
  count($('stat-dirs'), data.folders, num);
  count($('stat-size'), total, fmtBytes);
  count($('stat-types'), exts.size, num);
  if (largest) count($('stat-largest'), largest.size, fmtBytes); else { $('stat-largest').textContent = 'None'; $('stat-largest').classList.remove('skel'); $('stat-largest')._v = 0; }
  $('stat-newest').classList.remove('skel');
  $('stat-newest').textContent = newest ? fmtAge(newest.mtime) : 'None';
  for (const [id, f] of [['stat-largest-sub', largest], ['stat-newest-sub', newest]]) {
    Object.assign($(id), { textContent: f?.name || '', title: f?.path || '' });
    $(id).dataset.own = '';
  }

  // File types: always all of them, with the chosen one lit.
  const grand = Object.values(types).reduce((a, b) => a + b, 0);
  const ranked = Object.entries(types).sort((a, b) => b[1] - a[1]);
  let offset = 0;
  for (const circle of document.querySelectorAll('.donut circle[data-t]')) {
    const t = circle.dataset.t, pct = grand ? ((types[t] || 0) / grand) * 100 : 0;
    circle.style.strokeDasharray = `${pct} ${100 - pct}`;
    circle.style.strokeDashoffset = String(-offset);
    circle.classList.toggle('dim', type !== 'all' && type !== t);
    offset += pct;
  }
  count($('donut-val'), type === 'all' ? grand : types[type] || 0, fmtBytes);
  $('donut-lbl').textContent = type === 'all' ? 'Total' : TYPES[type].label;
  paint($('legend'), ranked.map(([t, size]) => ({ key: t, icon: TYPES[t].icon, tone: t, name: TYPES[t].label, value: fmtBytes(size), more: share(size, grand), dim: type !== 'all' && type !== t })));

  const groups = [...folders.values()].sort((a, b) => b.size - a.size);
  const biggest = groups[0]?.size || 1;
  some('folders', groups, (g) => ({
    key: g.name, icon: g.name ? 'folder-simple' : 'files', name: g.name || 'Files directly in this folder', own: Boolean(g.name),
    sub: nFiles(g.count), value: fmtBytes(g.size), more: share(g.size, total), part: g.size / biggest,
    title: g.name ? data.base + g.name : data.root, href: filesLink(g.name ? data.base + g.name : data.root),
  }));

  const list = [...exts.values()].sort((a, b) => b.size - a.size || b.count - a.count);
  const widest = list[0]?.size || 1;
  some('exts', list, (e) => ({
    key: e.ext, icon: TYPES[e.type].icon, tone: e.type, name: `.${e.ext}`, own: true, title: `.${e.ext}`,
    sub: nFiles(e.count), value: fmtBytes(e.size), more: share(e.size, total), part: e.size / widest,
    pressed: only === e.ext,
    press: () => {
      only = only === e.ext ? '' : e.ext;
      render();
      if (only) $('only-bar').scrollIntoView({ behavior: calm() ? 'auto' : 'smooth', block: 'start' });
    },
  }), type === 'all' && data.files.length ? 'These files have no extension.' : undefined);

  renderFiles(files);
}

for (const more of document.querySelectorAll('[data-more]')) {
  more.addEventListener('click', () => { all[more.dataset.more] = !all[more.dataset.more]; render(); });
}
$('only').addEventListener('click', () => { only = ''; render(); });

// ── Show: all files, video, images... ──
const seg = $('types'), pill = $('pill');
function slide() {
  const on = seg.querySelector('[aria-pressed=true]');
  pill.style.width = `${on.offsetWidth}px`;
  pill.style.transform = `translateX(${on.offsetLeft}px)`;
}
slide();
const sizes = new ResizeObserver(slide); // the window, the panel, the fonts, a translation
[seg, ...seg.querySelectorAll('button')].forEach((n) => sizes.observe(n));
requestAnimationFrame(() => pill.classList.add('glides'));
seg.addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  type = button.dataset.type;
  only = '';
  for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
  slide();
  seg.scrollTo({ left: button.offsetLeft - (seg.clientWidth - button.offsetWidth) / 2, behavior: calm() ? 'auto' : 'smooth' });
  render();
});

// ── Scanning ──
const STATES = {
  empty: ['folder-open', 'Nothing here yet', 'This folder is empty, or what is in it is hidden from the dashboard.'],
  gone: ['plugs', 'Not connected', 'This location is not there any more. If it is a drive, plug it in and try again.'],
  denied: ['lock-simple', 'No access', 'The dashboard is not allowed to open this location.'],
  error: ['warning-circle', 'Could not read this location', 'Check that the dashboard is running, then try again.'],
  none: ['folder-user', 'Nothing is shared with you', 'Ask the owner of this dashboard to share a folder.'],
};
function show(state) {
  const s = STATES[state];
  $('state').hidden = !s;
  $('sections').hidden = Boolean(s);
  if (!s) return;
  $('note').hidden = true;
  $('state-icon').className = `ph ph-${s[0]}`;
  $('state-title').textContent = s[1];
  $('state-text').textContent = s[2];
  $('other-btn').hidden = state === 'none';
}
function note(text) {
  $('note').textContent = text || '';
  $('note').hidden = !text;
}

/** The final layout in grey, with nothing left over from the folder before. */
function skeleton() {
  for (const k of ['files', 'dirs', 'size', 'types', 'largest', 'newest']) {
    const v = $(`stat-${k}`);
    cancelAnimationFrame(v._raf);
    Object.assign(v, { textContent: '', _v: 0 });
    v.classList.add('skel');
    const sub = $(`stat-${k}-sub`);
    Object.assign(sub, { textContent: '', title: '' });
  }
  for (const [id, n] of [['legend', 7], ...Object.entries(LIMIT)]) {
    $(id).replaceChildren(...Array.from({ length: n }, () => {
      const row = el('div', 'row');
      row.classList.add('ghost');
      return row;
    }));
  }
  for (const circle of document.querySelectorAll('.donut circle[data-t]')) circle.style.strokeDasharray = '0 100';
  cancelAnimationFrame($('donut-val')._raf);
  Object.assign($('donut-val'), { textContent: '', _v: 0 });
  $('donut-lbl').textContent = '';
  $('only-bar').hidden = true;
  for (const more of document.querySelectorAll('[data-more]')) more.hidden = true;
}

let asked = 0, asking = null;
async function scan(path, { keep = false } = {}) {
  const mine = ++asked; // only the newest answer counts
  asking?.abort();
  asking = new AbortController();
  keep = keep && Boolean(data) && $('state').hidden;
  if (!keep) {
    data = null;
    only = '';
    for (const k in all) all[k] = false;
    show('');
    skeleton();
  }
  note('');
  $('main-area').setAttribute('aria-busy', 'true');
  $('refresh-btn').classList.add('spin');
  $('last-updated').textContent = 'Scanning…';
  try {
    const res = await fetch(`/api/files/scan?depth=2&path=${encodeURIComponent(path)}`, { signal: asking.signal });
    if (!res.ok) throw Object.assign(new Error(), { status: res.status });
    const body = await res.json();
    if (mine !== asked) return;
    data = read(body);
    if (!body.items.length) show('empty');
    else {
      show('');
      render();
      if (body.cut) note('This folder is very large, so only part of it was counted.');
    }
    $('last-updated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
  } catch (err) {
    if (mine !== asked) return;
    data = null;
    show(err.status === 404 ? 'gone' : err.status === 403 ? 'denied' : 'error');
    $('last-updated').textContent = '';
    if (err.status === 404) loadDrives();
  }
  $('main-area').removeAttribute('aria-busy');
  $('refresh-btn').classList.remove('spin');
}

// ── Location ──
const SAVED = 'maximus_fdash_drive';
const menu = $('drive-menu'), button = $('drive-btn');
let drives = null; // null: the list could not be read
let here = ''; // the folder on screen; '' lets the server pick its first one

const driveIcon = (d) => (d.shared ? 'folder-user' : d.system ? 'house' : 'hard-drive');

function label() {
  const d = drives?.find((x) => x.path === here);
  const name = $('drive-name');
  name.textContent = d?.label || here.split(/[\\/]/).filter(Boolean).pop() || here || 'Home';
  name.toggleAttribute('data-own', d ? !d.system : Boolean(here));
  name.title = d?.system ? '' : here;
  $('drive-icon').className = `ph ph-${d ? driveIcon(d) : 'hard-drive'}`;
}

function drawMenu() {
  if (!drives?.length) { menu.replaceChildren(el('p', 'drive-none', drives ? 'Nothing is shared with you' : 'The list of locations could not be read')); return; }
  menu.replaceChildren(...drives.map((d) => {
    const item = el('div', 'drive');
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(d.path === here));
    if (d.blocked) item.setAttribute('aria-disabled', 'true');
    item.tabIndex = -1;
    item.dataset.path = d.path;
    item.dataset.name = d.label;
    const name = el('span', 'drive-title', d.label);
    if (!d.system) name.dataset.own = '';
    name.title = d.path;
    const u = !d.shared && d.usage;
    const meta = d.blocked ? 'Not open to this dashboard' : u ? `${fmtBytes(u.used)} of ${fmtBytes(u.total)} used` : d.shared ? 'Shared folder' : d.readonly ? 'Read only' : '';
    item.append(icon(driveIcon(d)), name, ...(meta ? [el('span', 'drive-meta', meta)] : []), icon('check', 'tick'));
    if (u?.total && !d.blocked) {
      const meter = el('span', 'meter'), fill = el('i');
      fill.style.setProperty('--p', Math.min(1, u.used / u.total).toFixed(4));
      meter.append(fill);
      item.append(meter);
    }
    return item;
  }));
}

async function loadDrives() {
  try {
    const res = await fetch('/api/drives');
    if (!res.ok) throw new Error();
    drives = (await res.json()).drives || [];
  } catch { drives = null; }
  label();
  if (menu.classList.contains('open')) { drawMenu(); options()[0]?.focus(); }
}

const options = () => [...menu.querySelectorAll('.drive:not([aria-disabled])')];
function openMenu() {
  drawMenu();
  const r = button.getBoundingClientRect();
  const width = Math.min(Math.max(340, r.width), window.innerWidth - 16);
  const bar = $('bottom-bar')?.getBoundingClientRect(); // the phone's bottom bar
  Object.assign(menu.style, {
    width: `${width}px`,
    left: `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`,
    top: `${r.bottom + 6}px`,
    maxHeight: `${Math.max(120, (bar?.height ? bar.top : window.innerHeight) - r.bottom - 14)}px`,
  });
  menu.classList.add('open');
  button.setAttribute('aria-expanded', 'true');
  (menu.querySelector('[aria-selected=true]:not([aria-disabled])') || options()[0] || menu).focus();
}
function closeMenu(back) {
  if (!menu.classList.contains('open')) return;
  menu.classList.remove('open');
  button.setAttribute('aria-expanded', 'false');
  if (back) button.focus({ preventScroll: true });
}

function choose(item) {
  if (!item || item.hasAttribute('aria-disabled')) return;
  here = item.dataset.path;
  try { localStorage.setItem(SAVED, here); } catch {}
  label();
  closeMenu(true);
  scan(here);
}

button.addEventListener('click', () => (menu.classList.contains('open') ? closeMenu() : openMenu()));
button.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openMenu(); }
  if (e.key === 'Escape') closeMenu();
});
menu.addEventListener('click', (e) => choose(e.target.closest('.drive')));
menu.addEventListener('keydown', (e) => {
  const list = options(), at = list.indexOf(document.activeElement);
  const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
  if (go !== undefined) list[(go + list.length) % list.length]?.focus();
  else if (e.key === 'Enter' || e.key === ' ') choose(list[at]);
  else if (e.key === 'Escape') { e.stopPropagation(); closeMenu(true); }
  else if (e.key === 'Tab') { closeMenu(true); return; } // and on to the next control
  else if (e.key.length === 1) { // type a letter
    const next = [...list.slice(at + 1), ...list.slice(0, at + 1)].find((o) => o.dataset.name.toLowerCase().startsWith(e.key.toLowerCase()));
    next?.focus();
  } else return;
  e.preventDefault();
});
document.addEventListener('pointerdown', (e) => { if (!menu.contains(e.target) && !button.contains(e.target)) closeMenu(); });
window.addEventListener('resize', () => closeMenu());

$('other-btn').addEventListener('click', openMenu);
async function refresh() {
  await loadDrives();
  if (drives && !drives.length) return show('none');
  if (!here) here = drives?.find((d) => !d.blocked)?.path || '';
  label();
  return scan(here, { keep: true });
}
$('refresh-btn').addEventListener('click', refresh);
$('retry-btn').addEventListener('click', refresh);

// ── Start ──
(async () => {
  skeleton();
  await loadDrives();
  if (drives && !drives.length) { show('none'); return; }
  let saved = '';
  try { saved = localStorage.getItem(SAVED) || ''; } catch {}
  const open = drives?.filter((d) => !d.blocked) || [];
  here = (open.find((d) => d.path === saved) || open[0])?.path || '';
  label();
  scan(here);
  if (saved && drives && here !== saved) note('The last location you used is not available. Showing another one.');
})();
