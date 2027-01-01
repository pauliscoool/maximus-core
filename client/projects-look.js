// How the Projects page looks: editor themes, fonts, motion, the small building blocks (menus, dialogs, messages)
// and the Customize panel. Used by projects.js (the list) and projects-work.js (the editor).
(() => {
  'use strict';
  const root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)');
  const P = window.Projects = { phone: matchMedia('(max-width: 760px)') };

  // ── Building blocks ────────────────────────────────────────────────────────
  /** h('button.pj-x', { onclick, title }, 'text', child…) */
  const h = P.h = (what, props, ...kids) => {
    const [tag, ...classes] = what.split('.'), el = document.createElement(tag || 'div');
    if (classes.length) el.className = classes.join(' ');
    if (tag === 'button') el.type = 'button';
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
    return el;
  };
  P.icon = (name) => h(`i.ph.ph-${name}`, { 'aria-hidden': 'true' });
  /** Words of the user (names, paths, code): never translated. */
  P.own = (text, what = 'span') => h(what, { 'data-own': true }, String(text));
  const ICONS = '/lib/file-icons/';
  const BY_NAME = { 'package.json': 'nodejs', 'package-lock.json': 'nodejs', 'tsconfig.json': 'typescript-def', dockerfile: 'docker', 'docker-compose.yml': 'docker', 'readme.md': 'readme', license: 'certificate', 'license.txt': 'certificate', makefile: 'makefile', '.gitignore': 'git', '.env': 'key', '.env.example': 'key', 'cargo.toml': 'rust', 'cargo.lock': 'rust', 'go.mod': 'go', 'go.sum': 'go', gemfile: 'ruby', 'gemfile.lock': 'ruby', 'requirements.txt': 'python', 'composer.json': 'php', 'deno.json': 'deno', 'bun.lock': 'bun', 'yarn.lock': 'yarn', 'pnpm-lock.yaml': 'pnpm', 'next.config.js': 'next', 'next.config.ts': 'next', 'next.config.mjs': 'next', 'vite.config.ts': 'vite', 'vite.config.js': 'vite', 'webpack.config.js': 'webpack', 'tailwind.config.js': 'tailwindcss', 'astro.config.mjs': 'astro', 'svelte.config.js': 'svelte', 'eslint.config.js': 'eslint', '.prettierrc': 'prettier', 'schema.prisma': 'prisma', 'build.gradle': 'gradle', 'pom.xml': 'maven' };
  const BY_END = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'react', ts: 'typescript', mts: 'typescript', tsx: 'react_ts', py: 'python', go: 'go', rs: 'rust', java: 'java', jar: 'java', kt: 'kotlin', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', csproj: 'csharp', rb: 'ruby', php: 'php', lua: 'lua', zig: 'zig', swift: 'swift', dart: 'dart', jl: 'julia', nim: 'nim', cr: 'crystal', gleam: 'gleam', ex: 'elixir', exs: 'elixir', pl: 'perl', r: 'r', scala: 'scala', hs: 'haskell', html: 'html', htm: 'html', css: 'css', scss: 'sass', sass: 'sass', less: 'less', vue: 'vue', svelte: 'svelte', astro: 'astro', json: 'json', jsonc: 'json', md: 'markdown', mdx: 'markdown', yml: 'yaml', yaml: 'yaml', toml: 'toml', xml: 'xml', svg: 'svg', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', ico: 'image', avif: 'image', mp4: 'video', webm: 'video', mov: 'video', mp3: 'audio', wav: 'audio', ogg: 'audio', pdf: 'pdf', zip: 'zip', gz: 'zip', tar: 'zip', sh: 'console', bash: 'console', ps1: 'powershell', bat: 'console', sql: 'database', db: 'database', sqlite: 'database', csv: 'table', tsv: 'table', ipynb: 'jupyter', lock: 'lock', log: 'log', txt: 'document', ttf: 'font', woff: 'font', woff2: 'font', otf: 'font', graphql: 'graphql', erb: 'ruby', jinja: 'jinja', exe: 'exe', ini: 'settings', cfg: 'settings', conf: 'settings' };
  const BY_LANG = { shell: 'console', sql: 'database' };
  const FOLDERS = { api: 'api', app: 'app', client: 'client', frontend: 'client', components: 'components', config: 'config', css: 'css', styles: 'css', db: 'database', database: 'database', data: 'database', dist: 'dist', build: 'dist', out: 'dist', docs: 'docs', '.git': 'git', '.github': 'git', hooks: 'hook', images: 'images', img: 'images', assets: 'images', pictures: 'images', lib: 'lib', node_modules: 'node', public: 'public', static: 'public', __pycache__: 'python', '.venv': 'python', venv: 'python', routes: 'routes', pages: 'views', views: 'views', templates: 'views', scripts: 'scripts', bin: 'scripts', server: 'server', backend: 'server', src: 'src', source: 'src', test: 'test', tests: 'test', utils: 'utils', helpers: 'utils' };
  P.fileIcon = (name) => { const n = name.toLowerCase(); return `${ICONS}${BY_NAME[n] || (/\.(test|spec)\.[jt]sx?$/.test(n) ? `test-${/t/.test(n.at(-2)) || n.endsWith('ts') ? 'ts' : 'js'}` : BY_END[n.split('.').pop()]) || 'file'}.svg`; };
  P.folderIcon = (name, open) => { const k = FOLDERS[name.toLowerCase()]; return `${ICONS}folder${k ? `-${k}` : ''}${open ? '-open' : ''}.svg`; };
  P.langIcon = (lang) => `${ICONS}${BY_LANG[lang] || lang || 'file'}.svg`;
  P.img = (src, size = 16) => h('img.pj-ico', { src, width: String(size), height: String(size), alt: '', draggable: 'false', onerror() { if (!this.src.endsWith('/file.svg')) this.src = `${ICONS}file.svg`; } });
  P.LANGS = { javascript: 'JavaScript', typescript: 'TypeScript', react: 'React', react_ts: 'React', python: 'Python', go: 'Go', rust: 'Rust', java: 'Java', kotlin: 'Kotlin', c: 'C', cpp: 'C++', csharp: 'C#', ruby: 'Ruby', php: 'PHP', lua: 'Lua', zig: 'Zig', swift: 'Swift', dart: 'Dart', julia: 'Julia', nim: 'Nim', crystal: 'Crystal', gleam: 'Gleam', scala: 'Scala', elixir: 'Elixir', perl: 'Perl', r: 'R', shell: 'Shell', html: 'HTML', css: 'CSS', vue: 'Vue', svelte: 'Svelte', astro: 'Astro', sql: 'SQL' };
  P.LANG_COLORS = { javascript: '#e8c547', typescript: '#4a8fd6', python: '#5b9bd1', go: '#4fc1dc', rust: '#d98a5f', java: '#d9793b', kotlin: '#a97bff', c: '#8a97a8', cpp: '#e0679b', csharp: '#5fb35a', ruby: '#d0504a', php: '#8c93c9', lua: '#6b74d6', zig: '#eca33f', swift: '#f0684a', dart: '#3fb8b0', julia: '#a06bb8', nim: '#e6cc3c', crystal: '#9aa0a6', gleam: '#f5a6e6', scala: '#d0453f', elixir: '#8e6aa8', perl: '#6f9fc0', r: '#3f8fd0', shell: '#7ccf5c', html: '#e56a42', css: '#7d6bd6', vue: '#4fbf8b', svelte: '#f2603c', astro: '#f0713f', sql: '#c98a4a' };

  /** One request. Errors carry what the server said. */
  P.ask = async (method, url, body, more) => {
    let res;
    try { res = await fetch(`/api/projects${url}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), ...more }); } catch { throw new Error('The dashboard does not answer. Check your connection.'); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(out.error || `The dashboard answered ${res.status}.`), out, { status: res.status });
    return out;
  };
  P.ago = (t) => {
    if (!t) return '';
    const s = (Date.now() - t) / 1000, f = new Intl.RelativeTimeFormat(root.lang || 'en', { numeric: 'auto', style: 'narrow' });
    return s < 60 ? f.format(0, 'minute') : s < 3600 ? f.format(-Math.round(s / 60), 'minute') : s < 86400 ? f.format(-Math.round(s / 3600), 'hour') : s < 86400 * 30 ? f.format(-Math.round(s / 86400), 'day') : new Date(t).toLocaleDateString(root.lang || 'en', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  P.local = { get(k, other) { try { return JSON.parse(localStorage.getItem(`maximus_projects_${k}`)) ?? other; } catch { return other; } }, set(k, v) { try { localStorage.setItem(`maximus_projects_${k}`, JSON.stringify(v)); } catch {} } };

  // ── Motion ──
  const calm = () => still.matches || root.dataset.motion === 'less';
  const level = () => (calm() ? 'off' : P.prefs.motion);
  const SPRING = { springy: 'linear(0, .009, .037 2.1%, .153 4.6%, .6 11.8%, .806 15.9%, .943 20.2%, 1.02 24.7%, 1.044 27.9%, 1.049 31.5%, 1.011 46%, .998 58%, 1)', calm: 'cubic-bezier(.22, 1, .36, 1)', off: 'linear' };
  P.spring = () => SPRING[level()];
  P.ms = (n) => (level() === 'off' ? 0 : level() === 'calm' ? n * .8 : n);
  P.animate = (el, frames, ms, easing = P.spring()) => el.animate(frames, { duration: P.ms(ms), easing });
  /** Moves things from where they were to where `change` puts them. */
  P.flip = (els, change, ms = 380) => {
    if (level() === 'off') return change();
    const was = new Map([...els()].map((el) => [el, el.getBoundingClientRect()]));
    change();
    for (const el of els()) {
      const a = was.get(el), b = el.getBoundingClientRect();
      if (!a) P.animate(el, [{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], 260, 'ease-out');
      else if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > .5) P.animate(el, [{ transform: `translate(${a.x - b.x}px, ${a.y - b.y}px)` }, { transform: 'none' }], ms);
    }
  };
  /** Opens or closes a box by its height. */
  P.fold = (el, open, ms = 260) => {
    if (open) el.hidden = false;
    const full = el.scrollHeight, from = el.getBoundingClientRect().height;
    for (const a of el.getAnimations()) a.cancel();
    el.style.overflow = 'hidden';
    const a = el.animate([{ height: `${open ? (from === full ? 0 : from) : from}px`, opacity: open ? 0 : 1 }, { height: `${open ? full : 0}px`, opacity: open ? 1 : 0 }], { duration: P.ms(ms), easing: SPRING.calm });
    return a.finished.then(() => { el.style.overflow = ''; if (!open) el.hidden = true; }, () => {});
  };
  /** Keeps a marker (`::before` of `box`, or `bar`) under the chosen child. */
  P.glide = (bar, to) => {
    if (!to?.isConnected) { bar.style.opacity = 0; return; }
    const fresh = bar.style.opacity !== '1';
    if (fresh) bar.style.transition = 'none';
    bar.style.transform = `translate(${to.offsetLeft}px, ${to.offsetTop}px)`;
    bar.style.width = `${to.offsetWidth}px`; bar.style.height = `${to.offsetHeight}px`;
    bar.style.opacity = 1;
    if (fresh) { bar.offsetWidth; bar.style.transition = ''; }
  };

  // ── Menus: a list beside its button, a sheet from below on phones ──
  let openMenu = null;
  P.closeMenu = () => openMenu?.close();
  /** items: { label, icon, img, hint, on, danger, own, run, disabled } | '-' | { title } ; opts: { at: [x, y], find, wide } */
  P.menu = (anchor, items, { at, find, wide, end, empty } = {}) => {
    const again = openMenu && openMenu.anchor === anchor && !at;
    openMenu?.close();
    if (again) return;
    const sheet = P.phone.matches, list = h('div.pj-menu-list.sb', { role: 'menu' });
    const box = h('div.pj-menu', { class: `pj-menu${sheet ? ' is-sheet' : ''}${wide ? ' is-wide' : ''}`, popover: 'manual' });
    const field = find && h('input.pj-menu-find', { type: 'search', placeholder: find, 'aria-label': find, autocomplete: 'off', spellcheck: 'false' });
    let shown = [], now = -1;
    const mark = (i, scroll = true) => { shown[now]?.el.classList.remove('is-now'); now = i; const el = shown[i]?.el; if (!el) return; el.classList.add('is-now'); if (scroll) el.scrollIntoView({ block: 'nearest' }); if (!field) el.focus({ preventScroll: true }); };
    const pick = (item) => { if (item.disabled) return; close(); item.run?.(); };
    function draw() {
      const q = field?.value.trim().toLowerCase();
      shown = [];
      list.replaceChildren(...items.filter((i) => !q || (i.label && i.label.toLowerCase().includes(q))).map((i) => {
        if (i === '-') return h('hr');
        if (i.title) return h('p.pj-menu-title', null, i.title);
        const el = h('button.pj-menu-item', { role: i.on === undefined ? 'menuitem' : 'menuitemradio', 'aria-checked': i.on === undefined ? null : String(i.on), tabindex: '-1', disabled: Boolean(i.disabled), class: `pj-menu-item${i.danger ? ' is-danger' : ''}`, onclick: () => pick(i), onpointermove: (e) => { if (e.pointerType === 'mouse' && shown[now]?.el !== el) mark(shown.findIndex((s) => s.el === el), false); } },
          i.img ? P.img(i.img, 18) : i.icon ? P.icon(i.icon) : null, h('span.pj-menu-text', null, i.own ? P.own(i.label) : h('span', null, i.label), i.about && h('small', i.own ? { 'data-own': true } : null, i.about)), i.hint && h('kbd', { 'data-own': true }, i.hint), i.on !== undefined && h('i.ph.ph-check.pj-menu-check', { 'aria-hidden': 'true' }));
        if (!i.disabled) shown.push({ el, i });
        return el;
      }));
      if (!shown.length) list.append(h('p.pj-menu-title', null, empty || 'Nothing found'));
      now = -1;
      if (field) mark(0);
    }
    if (field) { field.addEventListener('input', draw); box.append(h('label.pj-menu-search', null, P.icon('magnifying-glass'), field)); }
    box.append(list);
    draw();
    document.body.append(box);
    box.showPopover();
    const back = sheet && h('div.pj-menu-back', { popover: 'manual', onclick: () => close() });
    if (back) { document.body.append(back); back.showPopover(); box.hidePopover(); box.showPopover(); }
    if (!sheet) {
      const r = at ? { left: at[0], right: at[0], top: at[1], bottom: at[1], width: 0 } : anchor.getBoundingClientRect(), w = Math.max(box.offsetWidth, at ? 0 : Math.min(r.width, 320)), tall = box.offsetHeight;
      box.style.minWidth = `${w}px`;
      const below = innerHeight - r.bottom - 14, above = r.top - 14, up = tall > below && above > below;
      box.style.maxHeight = `${Math.max(140, up ? above : below)}px`;
      const left = Math.max(8, Math.min(innerWidth - w - 8, end ? r.right - w : r.left));
      box.style.left = `${left}px`;
      if (up) box.style.bottom = `${innerHeight - r.top + 6}px`; else box.style.top = `${r.bottom + (at ? 2 : 6)}px`;
      box.style.transformOrigin = `${Math.round(r.left + r.width / 2 - left)}px ${up ? '100%' : '0'}`;
    }
    anchor?.setAttribute?.('aria-expanded', 'true');
    const from = sheet ? [{ transform: 'translateY(100%)' }, { transform: 'none' }] : [{ opacity: 0, transform: 'scale(.94) translateY(-4px)' }, { opacity: 1, transform: 'none' }];
    P.animate(box, from, sheet ? 420 : 260, sheet ? SPRING.calm : P.spring());
    if (back) P.animate(back, [{ opacity: 0 }, { opacity: 1 }], 220, 'ease-out');
    const was = document.activeElement;
    if (field && !sheet) field.focus(); else if (!field) { const first = shown.findIndex((s) => s.i.on); if (first >= 0) mark(first); else list.tabIndex = -1, list.focus({ preventScroll: true }); }
    const key = (e) => {
      if (e.key === 'Escape') { close(); was?.focus?.({ preventScroll: true }); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (shown.length) mark((now + (e.key === 'ArrowDown' ? 1 : now < 0 ? 0 : -1) + shown.length) % shown.length); } else if (e.key === 'Enter' && now >= 0) pick(shown[now].i); else if (e.key === 'Tab') close(); else return;
      e.preventDefault(); e.stopImmediatePropagation();
    };
    const out = (e) => { if (!box.contains(e.target) && !anchor?.contains?.(e.target)) close(); };
    addEventListener('keydown', key, true); addEventListener('pointerdown', out, true); addEventListener('blur', blur);
    function blur() { if (document.activeElement?.tagName === 'IFRAME') close(); }
    function close() {
      if (openMenu !== me) return;
      openMenu = null;
      removeEventListener('keydown', key, true); removeEventListener('pointerdown', out, true); removeEventListener('blur', blur);
      anchor?.setAttribute?.('aria-expanded', 'false');
      box.inert = true;
      P.animate(box, sheet ? [{ transform: 'none' }, { transform: 'translateY(100%)' }] : [{ opacity: 1 }, { opacity: 0, transform: 'scale(.97)' }], sheet ? 220 : 130, 'ease-in').finished.finally(() => box.remove());
      if (back) P.animate(back, [{ opacity: 1 }, { opacity: 0 }], 200).finished.finally(() => back.remove());
    }
    const me = openMenu = { anchor, close };
    return me;
  };
  /** A drop-down that shows its choice. options: [value, label, extra] */
  P.select = (label, options, value, pick, more = {}) => {
    const text = h('span.pj-select-text'), lead = h('span.pj-select-lead'), el = h('button.pj-select', { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': label, title: label, onclick: () => P.menu(el, list().map(([v, name, extra]) => ({ label: name, on: v === value, ...extra, run: () => { set(v); pick(v); } })), more) }, lead, text, h('i.ph.ph-caret-down', { 'aria-hidden': 'true' }));
    const list = () => (typeof options === 'function' ? options() : options);
    const set = (v) => { value = v; const o = list().find((x) => x[0] === v) || list()[0]; text.replaceChildren(o?.[2]?.own ? P.own(o[1]) : o?.[1] || ''); lead.replaceChildren(...(o?.[2]?.img ? [P.img(o[2].img, 16)] : o?.[2]?.icon ? [P.icon(o[2].icon)] : [])); };
    set(value);
    el.set = set;
    return el;
  };
  /** A few choices side by side with a marker that glides. options: [value, label or icon element, title] */
  P.seg = (label, options, value, pick) => {
    const bar = h('span.pj-seg-bar'), box = h('div.pj-seg', { role: 'group', 'aria-label': label }, bar);
    const set = (v) => { value = v; for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.value === String(v))); P.glide(bar, box.querySelector('[aria-pressed=true]')); };
    for (const [v, name, title] of options) box.append(h('button', { value: String(v), title, 'aria-label': title, onclick: () => { set(v); pick(v); } }, name));
    new ResizeObserver(() => set(value)).observe(box);
    set(value);
    box.set = set;
    return box;
  };
  P.toggle = (on, pick, label) => { const el = h('button.pj-switch', { role: 'switch', 'aria-checked': String(Boolean(on)), 'aria-label': label, onclick: () => { const v = el.getAttribute('aria-checked') !== 'true'; el.setAttribute('aria-checked', String(v)); pick(v); } }); return el; };

  // ── Dialogs and messages ──
  P.dialog = (title, body, { cls = '', onclose } = {}) => {
    const shut = h('button.pj-icon', { 'aria-label': 'Close', title: 'Close', onclick: () => box.close() }, P.icon('x'));
    const box = h('dialog', { class: `pj-dialog ${cls}`, 'aria-label': title }, h('div.pj-dialog-head', null, h('h2', null, title), shut), body);
    box.addEventListener('pointerdown', (e) => { box.press = e.target === box; });
    box.addEventListener('click', (e) => { if (e.target === box && box.press) box.close(); });
    box.addEventListener('close', () => { onclose?.(); setTimeout(() => box.remove(), 350); });
    document.body.append(box);
    box.showModal();
    if (P.phone.matches) document.activeElement?.blur();
    return box;
  };
  /** Resolves to the text, or null. */
  P.prompt = (title, { value = '', label = 'Name', button = 'Save', select, check, type = 'text', about } = {}) => new Promise((resolve) => {
    let result = null;
    const field = h('input.pj-field', { type, 'aria-label': label, autocomplete: 'off', spellcheck: 'false' }), say = h('p.pj-wrong', { role: 'alert' });
    field.value = value;
    const box = P.dialog(title, h('form.pj-ask', { onsubmit: async (e) => { e.preventDefault(); const v = field.value.trim(); if (!v) return; try { await check?.(v); result = v; box.close(); } catch (err) { say.textContent = err.message; P.shake(field); } } }, about && h('p.pj-about', null, about), field, say, h('div.pj-do', null, h('button.pj-button', { onclick: () => box.close() }, 'Cancel'), h('button.pj-button.is-main', { type: 'submit' }, button))), { cls: 'is-small', onclose: () => resolve(result) });
    box.querySelector('[type=submit], .is-main').type = 'submit';
    field.focus();
    if (select) field.setSelectionRange(...select); else field.select();
  });
  P.confirm = (title, text, button, { danger = true, more } = {}) => new Promise((resolve) => {
    let yes = false;
    const box = P.dialog(title, h('div.pj-ask', null, h('p.pj-about', null, text), more, h('div.pj-do', null, h('button.pj-button', { onclick: () => box.close() }, 'Cancel'), h('button', { class: `pj-button ${danger ? 'is-danger' : 'is-main'}`, onclick: () => { yes = true; box.close(); } }, button))), { cls: 'is-small', onclose: () => resolve(yes) });
  });
  P.shake = (el) => P.animate(el, [0, -6, 5, -3, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })), 340, 'ease-out');
  let toasts;
  P.toast = (text, { action, run, bad, ms = action ? 9000 : bad ? 7000 : 3200 } = {}) => {
    toasts ||= h('div.pj-toasts', { popover: 'manual', role: 'status' });
    document.body.append(toasts);
    if (toasts.matches(':popover-open')) toasts.hidePopover();
    toasts.showPopover(); // above an open dialog
    while (toasts.children.length > 2) toasts.firstChild.remove();
    const el = h('div', { class: `pj-toast${bad ? ' is-bad' : ''}` }, P.icon(bad ? 'warning-circle' : 'check-circle'), h('span', null, text), action && h('button', { onclick: () => { gone(); run(); } }, action), h('button.pj-toast-x', { 'aria-label': 'Close', onclick: () => gone() }, P.icon('x')));
    const gone = () => { clearTimeout(timer); if (!el.isConnected || el.leaving) return; el.leaving = true; P.animate(el, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(10px)' }], 180, 'ease-in').finished.finally(() => { P.flip(() => toasts.children, () => el.remove()); if (!toasts.children.length) toasts.hidePopover(); }); };
    let timer = setTimeout(gone, ms);
    el.addEventListener('pointerenter', () => clearTimeout(timer)); el.addEventListener('pointerleave', () => { timer = setTimeout(gone, 2500); });
    P.flip(() => toasts.children, () => toasts.append(el));
    return gone;
  };
  P.oops = (err) => P.toast(err.message || String(err), { bad: true });

  // ── Editor themes ──────────────────────────────────────────────────────────
  // background, panels, text, quiet text, accent, then the colours of code; `of` says which colour a kind of word gets.
  const T = (id, name, bg, side, fg, muted, accent, red, orange, yellow, green, cyan, blue, purple, comment, more) => ({ id, name, bg, side, fg, muted, accent, red, orange, yellow, green, cyan, blue, purple, comment, ...more });
  const OF = { string: 'green', number: 'orange', keyword: 'purple', func: 'blue', type: 'yellow', tag: 'red', attr: 'orange', key: 'blue' };
  const THEMES = P.THEMES = [
    T('maximus', 'Maximus Dark', '#0c0d10', '#08090b', '#e3e6ec', '#8b93a1', '#7aa2ff', '#ff7a85', '#f2a66b', '#ecd07c', '#8fd69a', '#6fd3d8', '#7cb2ff', '#c6a0ff', '#667080'),
    T('dash', 'Match dashboard', '', '', '', '', '', '', '', '', '', '', '', '', ''),
    T('one', 'One Dark', '#282c34', '#21252b', '#abb2bf', '#7f8898', '#61afef', '#e06c75', '#d19a66', '#e5c07b', '#98c379', '#56b6c2', '#61afef', '#c678dd', '#7a8291'),
    T('dracula', 'Dracula', '#282a36', '#21222c', '#f8f8f2', '#9aa3c4', '#bd93f9', '#ff5555', '#ffb86c', '#f1fa8c', '#50fa7b', '#8be9fd', '#8be9fd', '#ff79c6', '#7f8bb8', { of: { string: 'yellow', number: 'accent', func: 'green', type: 'cyan', tag: 'purple', attr: 'green', key: 'cyan' } }),
    T('tokyo', 'Tokyo Night', '#1a1b26', '#16161e', '#c0caf5', '#7d86ad', '#7aa2f7', '#f7768e', '#ff9e64', '#e0af68', '#9ece6a', '#7dcfff', '#7aa2f7', '#bb9af7', '#68729c', { of: { type: 'cyan' } }),
    T('mocha', 'Catppuccin Mocha', '#1e1e2e', '#181825', '#cdd6f4', '#9097b3', '#cba6f7', '#f38ba8', '#fab387', '#f9e2af', '#a6e3a1', '#94e2d5', '#89b4fa', '#cba6f7', '#7f849c', { of: { tag: 'blue', attr: 'yellow' } }),
    T('nord', 'Nord', '#2e3440', '#292e39', '#d8dee9', '#8f9bb3', '#88c0d0', '#bf616a', '#d08770', '#ebcb8b', '#a3be8c', '#8fbcbb', '#88c0d0', '#81a1c1', '#7b88a1', { of: { number: 'pink', type: 'cyan', tag: 'purple', attr: 'cyan' }, pink: '#b48ead' }),
    T('rose', 'Rosé Pine', '#191724', '#1f1d2e', '#e0def4', '#908caa', '#c4a7e7', '#eb6f92', '#f6c177', '#f6c177', '#9ccfd8', '#9ccfd8', '#ebbcba', '#4f9db8', '#7a7592', { of: { string: 'orange', number: 'blue', type: 'cyan', tag: 'cyan', attr: 'accent', key: 'cyan' } }),
    T('gruvbox', 'Gruvbox', '#282828', '#1d2021', '#ebdbb2', '#a89984', '#fabd2f', '#fb4934', '#fe8019', '#fabd2f', '#b8bb26', '#8ec07c', '#83a598', '#d3869b', '#928374', { of: { keyword: 'red', number: 'purple', func: 'green', tag: 'blue', attr: 'yellow' } }),
    T('monokai', 'Monokai', '#272822', '#1e1f1c', '#f8f8f2', '#a09f8f', '#a6e22e', '#f92672', '#fd971f', '#e6db74', '#a6e22e', '#66d9ef', '#66d9ef', '#ae81ff', '#88846f', { of: { string: 'yellow', number: 'purple', keyword: 'red', func: 'green', type: 'cyan', attr: 'green' } }),
    T('github-dark', 'GitHub Dark', '#0d1117', '#010409', '#e6edf3', '#8d96a0', '#4493f8', '#ff7b72', '#ffa657', '#d29922', '#7ee787', '#a5d6ff', '#79c0ff', '#d2a8ff', '#8b949e', { of: { string: 'cyan', number: 'blue', keyword: 'red', func: 'purple', type: 'orange', tag: 'green', attr: 'blue', key: 'green' } }),
    T('solar-dark', 'Solarized Dark', '#002b36', '#00252f', '#a7b6b7', '#7c9096', '#268bd2', '#dc322f', '#cb4b16', '#b58900', '#859900', '#2aa198', '#268bd2', '#6c71c4', '#6a8087', { of: { string: 'cyan', number: 'red', keyword: 'green', type: 'yellow', tag: 'blue', attr: 'cyan' } }),
    T('github', 'GitHub Light', '#ffffff', '#f6f8fa', '#1f2328', '#59636e', '#0969da', '#cf222e', '#953800', '#9a6700', '#116329', '#0a3069', '#0550ae', '#6639ba', '#59636e', { light: true, of: { string: 'cyan', number: 'blue', keyword: 'red', func: 'purple', type: 'orange', tag: 'green', attr: 'blue', key: 'green' } }),
    T('latte', 'Catppuccin Latte', '#eff1f5', '#e6e9ef', '#4c4f69', '#6c6f85', '#8839ef', '#d20f39', '#c04a06', '#a86412', '#2f7d1f', '#14777d', '#1e66f5', '#8839ef', '#6f7285', { light: true, of: { tag: 'blue', attr: 'yellow' } }),
    T('solar', 'Solarized Light', '#fdf6e3', '#eee8d5', '#4a5f68', '#6a7c83', '#268bd2', '#c62a27', '#b8430f', '#8c6a00', '#687800', '#1c7d76', '#1f73b0', '#585dad', '#73858b', { light: true, of: { string: 'cyan', number: 'red', keyword: 'green', tag: 'blue', attr: 'cyan' } }),
  ];
  const bytes = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const mix = P.mix = (a, b, t) => { const x = bytes(a), y = bytes(b); return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`; };
  const bright = (c) => { const [r, g, b] = bytes(c).map((v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const readable = (a, b) => { const x = bright(a), y = bright(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const enough = (c, on, want) => { const to = bright(on) > .25 ? '#000000' : '#ffffff'; let out = c; for (let t = .06; t < 1 && readable(out, on) < want; t += .06) out = mix(c, to, t); return out; };
  P.enough = enough;
  /** A colour of the page as #rrggbb, whatever the dashboard theme made of it. */
  function pageColor(name) {
    const probe = document.body.appendChild(h('i', { style: `display:none;color:var(${name})` })), ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    ctx.fillStyle = getComputedStyle(probe).color; ctx.fillRect(0, 0, 1, 1); probe.remove();
    return `#${[...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  }
  P.themeOf = (id) => {
    let t = THEMES.find((x) => x.id === id) || THEMES[0];
    if (t.id === 'dash') {
      const bg = pageColor('--bg'), fg = pageColor('--text'), light = bright(bg) > .25, base = THEMES.find((x) => x.id === (light ? 'github' : 'maximus'));
      t = { ...base, id: 'dash', name: t.name, bg: mix(bg, pageColor('--surface'), .5), side: bg, fg, muted: mix(bg, fg, .62), light };
      const accent = pageColor('--accent'); t.accent = Math.max(...bytes(accent)) - Math.min(...bytes(accent)) > 30 ? accent : base.accent;
      for (const k of ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'comment', 'accent']) t[k] = enough(t[k], t.bg, k === 'comment' ? 3.6 : 4.5);
    }
    const of = { ...OF, ...t.of }, kinds = Object.fromEntries(Object.entries(of).map(([k, v]) => [k, t[v]]));
    return { ...t, accent: P.prefs.accent && id === P.prefs.theme ? enough(P.prefs.accent, t.bg, 3) : t.accent, kinds: { ...kinds, comment: t.comment } };
  };
  const FONTS = P.FONTS = [['JetBrains Mono', 'jetbrains-mono'], ['Geist Mono', 'geist-mono'], ['Fira Code', 'fira-code'], ['Cascadia Code', 'cascadia-code'], ['Commit Mono', 'commit-mono'], ['IBM Plex Mono', 'ibm-plex-mono'], ['System', '']];
  document.head.append(h('style', null, FONTS.filter((f) => f[1]).map(([n, f]) => `@font-face{font-family:"${n}";src:url(/lib/code-fonts/${f}.woff2) format("woff2");font-weight:${f === 'ibm-plex-mono' || f === 'commit-mono' ? '400' : '100 800'};font-display:swap}`).join('')));
  P.fontStack = (name) => `${name === 'System' ? '' : `"${name}", `}ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

  // ── Choices ──
  const DEFAULTS = P.DEFAULTS = { theme: 'maximus', accent: '', font: 'JetBrains Mono', size: 14, height: 1.6, liga: true, caret: 'line', blink: 'smooth', glide: true, minimap: true, wrap: false, numbers: 'on', guides: true, sticky: true, space: false, autosave: 'pause', format: true, side: 'left', room: 'cozy', motion: 'springy', preview: true, view: 'grid', sort: 'opened' };
  const ALLOWED = { caret: ['line', 'block', 'underline'], blink: ['smooth', 'blink', 'expand', 'solid'], numbers: ['on', 'relative', 'off'], autosave: ['pause', 'leave', 'off'], side: ['left', 'right'], room: ['cozy', 'compact'], motion: ['springy', 'calm', 'off'], view: ['grid', 'list'], sort: ['opened', 'changed', 'name', 'created'] };
  function clean(p) {
    const out = { ...DEFAULTS };
    for (const [k, d] of Object.entries(DEFAULTS)) { const v = p?.[k]; if (typeof v === typeof d && (!ALLOWED[k] || ALLOWED[k].includes(v))) out[k] = v; }
    out.size = Math.min(28, Math.max(10, out.size)); out.height = Math.min(2.2, Math.max(1.2, out.height));
    if (!/^#[0-9a-f]{6}$/i.test(out.accent)) out.accent = '';
    if (!THEMES.some((t) => t.id === out.theme)) out.theme = DEFAULTS.theme;
    if (!FONTS.some((f) => f[0] === out.font)) out.font = DEFAULTS.font;
    return out;
  }
  P.prefs = clean(P.local.get('prefs', {}));
  const listeners = new Set();
  P.onLook = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
  P.look = () => {
    const t = P.theme = P.themeOf(P.prefs.theme), s = root.style, edge = t.light ? '#000000' : '#ffffff';
    const vars = { bg: t.bg, side: t.side, fg: t.fg, muted: t.muted, accent: t.accent, line: mix(t.bg, edge, t.light ? .12 : .11), raise: mix(t.bg, edge, t.light ? .05 : .06), hover: mix(t.side, edge, t.light ? .05 : .065), pick: mix(t.side, t.accent, t.light ? .13 : .17), now: mix(t.bg, edge, t.light ? .035 : .04), on: bright(t.accent) > .3 ? '#0a0a0a' : '#ffffff', red: enough(t.red, t.side, 4.5), green: enough(t.green, t.side, 4.5), yellow: enough(t.yellow, t.side, 4.5), blue: enough(t.blue, t.side, 4.5) };
    for (const [k, v] of Object.entries(vars)) s.setProperty(`--w-${k}`, v);
    s.setProperty('--w-font', P.fontStack(P.prefs.font));
    s.setProperty('--spring', P.spring());
    s.setProperty('--quick', `${P.ms(160)}ms`); s.setProperty('--move', `${P.ms(level() === 'springy' ? 480 : 340)}ms`);
    root.dataset.room = P.prefs.room; root.dataset.pjMotion = level(); root.dataset.codeMode = t.light ? 'light' : 'dark';
    P.w = vars;
    for (const fn of listeners) fn();
  };
  let saving;
  P.set = (more) => {
    Object.assign(P.prefs, more); P.local.set('prefs', P.prefs); P.look();
    clearTimeout(saving); saving = setTimeout(() => P.ask('PUT', '/prefs', P.prefs).catch(P.oops), 600);
  };
  P.fromServer = (p) => { if (saving || !p || !Object.keys(p).length) return; const next = clean(p); if (JSON.stringify(next) === JSON.stringify(P.prefs)) return; P.prefs = next; P.local.set('prefs', next); P.look(); };
  addEventListener('maximus-theme', () => P.look()); still.addEventListener('change', () => P.look());

  // ── Code drawn small, as on the cards ──
  /** sketch: lines of [gap, length, kind, …]; kinds: 0 text, 1 comment, 2 string, 3 number, 4 keyword, 5 function */
  P.draw = (canvas, sketch, { theme = P.theme, line = 7, letter = 3.1, pad = 16, top = 16 } = {}) => {
    const w = canvas.clientWidth || canvas.parentElement.clientWidth, tall = top * 2 + sketch.length * line, scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = w * scale; canvas.height = tall * scale; canvas.style.height = `${tall}px`;
    const c = canvas.getContext('2d'), k = theme.kinds, colors = [mix(theme.bg, theme.fg, .62), mix(theme.bg, k.comment, .8), k.string, k.number, k.keyword, k.func];
    c.scale(scale, scale); c.globalAlpha = theme.light ? .9 : .85;
    sketch.forEach((parts, y) => { let x = pad; for (let i = 0; i < parts.length; i += 3) { x += parts[i] * letter; const len = parts[i + 1] * letter; c.fillStyle = colors[parts[i + 2]]; c.beginPath(); c.roundRect(x, top + y * line, Math.max(1.6, len - .8), line * .46, 1.4); c.fill(); x += len; } });
    return tall;
  };

  // ── Customize ──────────────────────────────────────────────────────────────
  const SAMPLE = [['keyword', 'const'], ['', ' greet = '], ['func', 'hello'], ['', '('], ['string', '"you"'], ['', ');']];
  const code = (t, lines = [SAMPLE]) => lines.map((l) => h('div', null, l.map(([k, text]) => h('span', { style: k ? `color:${t.kinds[k]}` : null }, text))));
  P.customize = () => {
    const row = (name, control, about) => h('div.pj-row', null, h('span.pj-row-text', null, h('b', null, name), about && h('small', null, about)), control);
    const flag = (k, name, about) => row(name, P.toggle(P.prefs[k], (v) => P.set({ [k]: v }), name), about);
    const choice = (k, name, options) => row(name, P.seg(name, options, P.prefs[k], (v) => P.set({ [k]: v })));
    const slide = (k, name, min, max, step, show) => { const out = h('output', { 'data-own': true }, show(P.prefs[k])), input = h('input.pj-range', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': name, oninput: () => { out.textContent = show(Number(input.value)); fill(); P.set({ [k]: Number(input.value) }); } }); input.value = P.prefs[k]; const fill = () => input.style.setProperty('--part', `${(input.value - min) / (max - min) * 100}%`); fill(); return row(name, h('span.pj-slide', null, input, out)); };
    const themes = h('div.pj-themes', { role: 'group', 'aria-label': 'Colours of the code' });
    const drawThemes = () => themes.replaceChildren(...THEMES.map((x) => { const t = P.themeOf(x.id); return h('button.pj-theme', { 'aria-pressed': String(P.prefs.theme === x.id), onclick: () => { P.set({ theme: x.id, accent: '' }); for (const b of themes.children) b.setAttribute('aria-pressed', String(b === themes.children[THEMES.indexOf(x)])); drawAccents(); } }, h('span.pj-theme-code', { 'data-own': true, style: `background:${t.bg};color:${t.fg}` }, h('i', { style: `background:${t.side}` }), code(t, [[['comment', '// hi']], [['keyword', 'let'], ['', ' x = '], ['number', '42']], [['func', 'say'], ['', '('], ['string', "'yes'"], ['', ')']]])), h('span', null, t.name)); }));
    const fonts = h('div.pj-fonts', { role: 'group', 'aria-label': 'Font' }, FONTS.map(([name]) => h('button', { 'aria-pressed': String(P.prefs.font === name), onclick: (e) => { P.set({ font: name }); for (const b of fonts.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); } }, h('span', { 'data-own': true, style: `font-family:${P.fontStack(name).replaceAll('"', "'")}` }, 'fn => a != 10'), h('small', name === 'System' ? null : { 'data-own': true }, name))));
    const accents = h('div.pj-accents', { role: 'group', 'aria-label': 'Accent colour' });
    const drawAccents = () => { const t = P.themeOf(P.prefs.theme), base = { ...t, accent: '' }; accents.replaceChildren(h('button.is-auto', { 'aria-pressed': String(!P.prefs.accent), onclick: () => { P.set({ accent: '' }); drawAccents(); } }, 'From theme'), ...[...new Set(['blue', 'cyan', 'green', 'yellow', 'orange', 'red', 'purple'].map((k) => base[k]))].map((c) => h('button', { 'aria-label': c, 'aria-pressed': String(P.prefs.accent === c), style: `--c:${c}`, onclick: () => { P.set({ accent: c }); drawAccents(); } })), h('label.pj-own-color', { title: 'Your own colour' }, P.icon('eyedropper'), h('input', { type: 'color', value: P.prefs.accent || t.accent, 'aria-label': 'Your own colour', oninput: (e) => P.set({ accent: e.target.value }), onchange: drawAccents }))); };
    drawThemes(); drawAccents();
    const live = h('div.pj-live', { 'data-own': true }), caret = h('i.pj-live-caret');
    const paint = () => {
      const t = P.theme, line = (...x) => x;
      live.style.cssText = `background:${t.bg};color:${t.fg};font:${P.prefs.size}px/${P.prefs.height} ${P.fontStack(P.prefs.font)};font-variant-ligatures:${P.prefs.liga ? 'normal' : 'none'}`;
      const rows = code(t, [line(['comment', '// Good things take a few lines']), line(['keyword', 'export function'], ['', ' '], ['func', 'double'], ['', '(n) {']), line(['', '  '], ['keyword', 'return'], ['', ' n >= '], ['number', '0'], ['', ' ? n * '], ['number', '2'], ['', ' : '], ['number', '0'], ['', ';']), line(['', '}'])]);
      rows[2].classList.add('is-now'); rows[2].append(caret); caret.className = `pj-live-caret is-${P.prefs.caret} is-${P.prefs.blink}`;
      live.replaceChildren(...rows);
    };
    const stop = P.onLook(paint);
    const part = (title, ...kids) => h('section', null, h('h3', null, title), kids);
    const body = h('div.pj-look.sb', null,
      h('div.pj-live-box', null, live),
      part('Colours of the code', themes, h('h4', null, 'Accent colour'), accents),
      part('Font', fonts, slide('size', 'Size', 10, 24, 1, (v) => `${v} px`), slide('height', 'Space between lines', 1.2, 2.2, .1, (v) => v.toFixed(1)), flag('liga', 'Joined signs', 'Shows => and != as one sign')),
      part('Motion', choice('motion', 'Movement', [['springy', 'Springy'], ['calm', 'Calm'], ['off', 'Off']]), flag('glide', 'Gliding line and cursor', 'They slide to the next line instead of jumping'), choice('caret', 'Cursor', [['line', 'Line'], ['block', 'Block'], ['underline', 'Under']]), choice('blink', 'Blinking', [['smooth', 'Soft'], ['blink', 'Blink'], ['expand', 'Grow'], ['solid', 'None']])),
      part('Editor', flag('minimap', 'Map of the file', 'The small overview at the right'), flag('wrap', 'Break long lines'), choice('numbers', 'Line numbers', [['on', 'On'], ['relative', 'Distance'], ['off', 'Off']]), flag('guides', 'Lines between brackets'), flag('sticky', 'Keep the function name in view'), flag('space', 'Show spaces')),
      part('Working', choice('autosave', 'Save by itself', [['pause', 'While typing'], ['leave', 'On leaving'], ['off', 'No']]), flag('format', 'Tidy up when saving', 'When you press Ctrl+S and the language has a tool for it'), flag('preview', 'Open the preview when an app starts')),
      part('Layout', choice('side', 'Files on the', [['left', 'Left'], ['right', 'Right']]), choice('room', 'Spacing', [['cozy', 'Roomy'], ['compact', 'Tight']])),
      h('button.pj-button.pj-reset', { onclick: () => { P.set({ ...DEFAULTS, view: P.prefs.view, sort: P.prefs.sort }); box.close(); P.toast('Everything looks as it did at the start.'); } }, P.icon('arrow-counter-clockwise'), 'Back to the start'));
    const box = P.dialog('Customize', body, { cls: 'is-drawer', onclose: stop });
    paint();
  };
  document.body ? P.look() : addEventListener('DOMContentLoaded', () => P.look());
})();
