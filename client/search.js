/** Search from anywhere: Ctrl+K on every page with the left panel. shared-sidebar.js loads it and hands over the pages. */
(() => {
  const nav = window.MaximusNav;
  if (!nav || window.MaximusSearch) return;
  const RECENT = 'maximus_search_recent';
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const T = (text) => window.MaximusLanguage?.translate?.(text) || text;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const icon = (name) => { const i = el('i', `ph ph-${name}`); i.setAttribute('aria-hidden', 'true'); return i; };
  const lacks = (what) => (document.documentElement.dataset.lacks || '').split(' ').includes(what);
  const wordsOf = (q) => q.toLowerCase().split(/\s+/).filter(Boolean);
  const get = (url, signal) => fetch(url, { signal, credentials: 'same-origin' }).then((res) => (res.ok ? res.json() : null)).catch(() => null);

  // ── What can be found ──────────────────────────────────────────────────────
  const SETTINGS = [ // name, more words to find it by, what it opens
    ['Scrollbar', 'scroll bar thickness size colour color', 'scroll'],
    ['Projects', 'code editor theme colours colors font vim motion autosave', 'projects'],
    ['Your cards', 'dashboard processor memory disk network gpu', 'cards'],
    ['Your graph', 'dashboard history chart', 'graph'],
    ['How fast numbers move', 'live refresh speed', 'live'],
    ['Favorites', 'left panel star pages', 'menu'],
    ['Terminal text', 'font size', 'terminal'],
    ['Left side panel', 'sidebar menu', 'panel'],
    ['Video', 'player quality auto data saver resolution 1080p 720p ffmpeg', 'video'],
    ['Language', 'english spanish filipino russian ukrainian español русский', 'language'],
    ['Colors and theme', 'appearance dark bright light look', 'theme-picker'],
    ['Tour', 'help show me around', 'tour'],
    ['Max response length', 'ai chat tokens', 'maxTokens'],
    ['Conversation memory', 'ai chat history', 'historyLimit'],
    ['Personality & instructions', 'ai chat system prompt', 'systemPrompt'],
    ['Your name', 'identity', 'userName'],
    ['Greeting message', 'identity chat', 'greetingMessage'],
    ['Assistant name', 'identity chat', 'assistantName'],
    ['Chat accent color', 'chat look bubble', 'accentColor'],
    ['Chat text size', 'chat look font', 'fontSize'],
    ['Chat bubble roundness', 'chat look', 'bubbleRadius'],
    ['Morning Briefing', 'daily schedule time', 'briefingEnabled'],
    ['Bible translation', 'daily verse briefing', 'bibleTranslation'],
  ].filter(([, , id]) => !nav.without?.includes(id)).map(([name, more, id]) => ({ key: `set:${id}`, name, more: `settings ${more}`, desc: 'Dashboard Settings', icon: 'gear-six', url: `/settings#${id}` }));
  const FILE_ICONS = { video: /\.(mp4|mkv|webm|mov|avi|m4v)$/i, image: /\.(png|jpe?g|gif|webp|svg|bmp|avif|heic)$/i, 'music-note': /\.(mp3|flac|wav|ogg|m4a|opus)$/i, 'file-zip': /\.(zip|tar|gz|7z|rar|xz|zst)$/i, 'file-pdf': /\.pdf$/i, 'file-code': /\.(js|ts|py|sh|html|css|json|ya?ml|java|c|cpp|go|rs|php)$/i };
  const fileIcon = (f) => (f.isDir ? 'folder-simple' : Object.keys(FILE_ICONS).find((k) => FILE_ICONS[k].test(f.name)) || 'file-text');

  const hits = (item, words) => {
    const name = `${item.own ? '' : T(item.name)} ${item.name}`.toLowerCase(), more = `${item.more || ''} ${item.desc || ''}`.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return words.every((w) => name.includes(w) || (w.length > 2 && more.some((part) => part.startsWith(w))));
  };
  const near = (words) => (a, b) => { const at = (i) => [T(i.name), i.name].some((n) => n.toLowerCase().startsWith(words[0])) ? 0 : 1; return at(a) - at(b); };
  const page = (e) => ({ key: `page:${e.id}`, name: e.name, desc: nav.group(e), icon: e.icon || 'app-window', logo: e.logo, url: e.url, newTab: e.custom && e.newTab, own: e.custom });

  const lists = { containers: [], terminals: [], drives: [] };   // asked for once each time it opens
  let found = { chats: [], files: [] }, searching = false, cut = false;
  async function loadLists() {
    const [docker, terminals, drives] = await Promise.all([
      lacks('server') && lacks('manage') ? null : get('/api/docker'), lacks('terminal') ? null : get('/api/terminals'), lacks('files') ? null : get('/api/drives'),
    ]);
    lists.containers = (Array.isArray(docker) ? docker : []).map((c) => ({ key: `box:${c.id}`, name: c.name, desc: c.status, more: c.image, icon: 'package', url: '/dashboard#docker-box', own: true }));
    lists.terminals = (Array.isArray(terminals) ? terminals : []).map((t) => ({ key: `term:${t.id}`, name: t.label || t.id, desc: 'Open terminal', icon: 'terminal-window', url: `/terminal?id=${encodeURIComponent(t.id)}&label=${encodeURIComponent(t.label || '')}`, own: true }));
    lists.drives = (drives?.drives || []).map((d) => d.path).slice(0, 8);
    if (isOpen) draw();
  }

  function groups(q) {
    const words = wordsOf(q), only = (list, max) => list.filter((i) => hits(i, words)).sort(near(words)).slice(0, max);
    const extra = (window.searchSources || []).flatMap((source) => source(q, words));
    if (!words.length) return [['Recent', recent()], ['Pages', [...nav.favorites(), ...nav.find('')].map(page)], ...extra];
    return [
      ['Pages', nav.find(q).map(page).slice(0, 7)],
      ['Settings', lacks('owner') ? [] : only(SETTINGS, 5)],
      ...extra.filter(([, items]) => !items[0]?.quiet),
      ['Open terminals', only(lists.terminals, 4)],
      ['Containers', only(lists.containers, 5)],
      ['Files', found.files.filter((f) => hits(f, words))],
      ['Chats', found.chats],
      ...extra.filter(([, items]) => items[0]?.quiet),
      ['AI Chat', lacks('chat') ? [] : [{ key: 'ask', name: q.trim(), desc: 'Ask AI Chat', icon: 'chat', url: `/chat?ask=${encodeURIComponent(q.trim())}`, own: true, quiet: true }]],
    ];
  }

  let ask = null, askTimer = 0;
  function look(q) {
    clearTimeout(askTimer);
    ask?.abort();
    const words = wordsOf(q);
    found.chats = [];
    cut = false;
    setBusy(q.trim().length > 1 && !(lacks('chat') && lacks('files')));
    if (!searching) { found = { chats: [], files: [] }; return; }
    askTimer = setTimeout(async () => {
      const mine = ask = new AbortController(), query = encodeURIComponent(q.trim());
      const files = [];
      const add = (list, all) => {
        for (const f of list) if (!files.some((had) => had.key === f.key)) files.push(f);
        cut ||= !all;
        found.files = files.slice(0, 14);
      };
      const jobs = [];
      if (!lacks('chat')) jobs.push(get(`/api/search/chats?q=${query}`, mine.signal).then((d) => {
        if (!mine.signal.aborted) found.chats = (d?.items || []).map((c) => ({ key: `chat:${c.id}`, name: c.title, desc: c.text, icon: 'chat', url: `/chat#${c.id}`, own: true }));
      }));
      for (const root of lacks('files') ? [] : lists.drives.length ? lists.drives : ['']) jobs.push(get(`/api/search/files?q=${query}&root=${encodeURIComponent(root)}`, mine.signal).then((d) => {
        if (!mine.signal.aborted) add((d?.items || []).map((f) => ({ key: `file:${f.path}`, name: f.name, desc: f.path, icon: fileIcon(f), url: `/files?${f.isDir ? 'path' : 'open'}=${encodeURIComponent(f.path)}`, own: true, place: true })), !d || d.all);
      }));
      const step = () => { if (!mine.signal.aborted) draw(); };
      await Promise.all(jobs.map((job) => job.then(step)));
      if (mine.signal.aborted) return;
      if (!files.length) found.files = [];
      setBusy(false);
      draw();
    }, words.length ? 170 : 0);
  }

  const recent = () => {
    let list = [];
    try { list = JSON.parse(localStorage.getItem(RECENT)) || []; } catch {}
    return Array.isArray(list) ? list.filter((i) => i?.url && i.name && nav.allowed(i.url)).slice(0, 5) : [];
  };
  function remember({ key, name, desc, icon: glyph, logo, url, newTab, own, place }) {
    if (!url || key === 'ask') return;
    try { localStorage.setItem(RECENT, JSON.stringify([{ key, name, desc, icon: glyph, logo, url, newTab, own, place }, ...recent().filter((i) => i.key !== key)].slice(0, 5))); } catch {}
  }

  // ── The popup ──────────────────────────────────────────────────────────────
  const cover = el('div'), box = el('div'), top = el('div'), field = el('input'), results = el('div'), pick = el('div'), list = el('div'), foot = el('div');
  cover.id = 'cmd-overlay'; box.id = 'cmd-box'; top.id = 'cmd-input-wrap'; field.id = 'cmd-input'; results.id = 'cmd-results'; pick.id = 'cmd-pick'; foot.id = 'cmd-footer'; list.id = 'cmd-list';
  cover.dataset.own = '';
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', T('Search'));
  Object.assign(field, { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: T('Search everything') });
  for (const [k, v] of Object.entries({ role: 'combobox', 'aria-label': T('Search everything'), 'aria-expanded': 'true', 'aria-controls': 'cmd-list', 'aria-autocomplete': 'list', enterkeyhint: 'go' })) field.setAttribute(k, v);
  list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', T('Results'));
  const lens = el('span', 'cmd-lens'); lens.append(icon('magnifying-glass'), icon('circle-notch'));
  const shut = el('button', 'cmd-shut'); shut.type = 'button'; shut.setAttribute('aria-label', T('Close')); shut.append(el('kbd', '', 'Esc'), icon('x'));
  const hint = (keys, text) => { const s = el('span', 'cmd-hint'); s.append(...keys.map((k) => el('kbd', '', k)), T(text)); return s; };
  const note = el('span', 'cmd-note', T('Many files here. Type more letters to find the rest.'));
  foot.append(hint(['↑', '↓'], 'Choose'), hint(['Enter'], 'Open'), hint([/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl', 'Enter'], 'New tab'), note);
  top.append(lens, field, shut); results.append(pick, list); box.append(top, results, foot); cover.append(box);
  const setBusy = (on) => { searching = on; lens.classList.toggle('busy', on); };

  const rows = new Map();
  let shown = [], chosen = null, moved = false, isOpen = false, back = null;

  function named(node, text, words) { // the typed letters stand out
    const low = text.toLowerCase(), parts = low.length === text.length ? words.map((w) => [low.indexOf(w), w.length]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0]) : [];
    let from = 0; node.replaceChildren();
    for (const [at, size] of parts) if (at >= from) { node.append(text.slice(from, at), el('mark', '', text.slice(at, at + size))); from = at + size; }
    node.append(text.slice(from));
  }
  function rowOf(item, words) {
    let row = rows.get(item.key);
    if (!row) {
      const node = el(item.url ? 'a' : 'button', 'cmd-item'), face = el('span', 'cmd-item-icon'), text = el('span', 'cmd-item-text');
      node.setAttribute('role', 'option'); node.tabIndex = -1; node.id = `cmd-row-${rows.size}`;
      if (item.url) { node.href = item.url; if (item.newTab) { node.target = '_blank'; node.rel = 'noopener noreferrer'; } } else node.type = 'button';
      if (item.logo) { const img = el('img'); img.src = item.logo; img.alt = ''; face.append(img); } else face.append(icon(item.icon));
      row = { node, name: el('span', 'cmd-item-name'), desc: el('span', `cmd-item-desc${item.place ? ' place' : ''}`) };
      text.append(row.name, row.desc);
      node.append(face, text, icon(item.url ? 'arrow-right' : 'play'));
      node.addEventListener('pointermove', () => { if (chosen !== row) { moved = true; choose(row, false); } });
      node.addEventListener('click', (e) => {
        remember(row.item);
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        const { run } = row.item;
        close(!run);
        if (run) run();
      });
      rows.set(item.key, row);
    }
    row.item = item;
    named(row.name, item.own ? item.name : T(item.name), words);
    const about = item.own && item.key !== 'ask' && item.key !== 'run' && !item.key.startsWith('term:') ? item.desc || '' : T(item.desc || '');
    if (item.place) { const path = el('bdi', '', about); path.dir = 'ltr'; row.desc.replaceChildren(path); } else row.desc.textContent = about;
    return row;
  }
  function choose(row, scroll = true) {
    chosen?.node.setAttribute('aria-selected', 'false');
    const first = !chosen;
    chosen = row || null;
    pick.classList.toggle('on', !!row);
    if (!row) { field.removeAttribute('aria-activedescendant'); return; }
    row.node.setAttribute('aria-selected', 'true');
    field.setAttribute('aria-activedescendant', row.node.id);
    if (first) pick.style.transition = 'none';
    pick.style.height = `${row.node.offsetHeight}px`;
    pick.style.transform = `translateY(${row.node.offsetTop}px)`;
    if (first) { pick.offsetTop; pick.style.transition = ''; }
    if (scroll) row === shown[0] ? results.scrollTo(0, 0) : row.node.scrollIntoView({ block: 'nearest' });
  }

  const SPRING = 'cubic-bezier(.34,1.56,.64,1)', labels = new Map();
  function draw() {
    const q = field.value, words = wordsOf(q), nodes = [], seen = new Set(), was = new Map([...list.children].map((n) => [n, n.offsetTop])), tall = results.offsetHeight;
    shown = [];
    for (const [name, items] of groups(q)) {
      const fresh = items.filter((i) => !seen.has(i.key) && seen.add(i.key));
      if (!fresh.length) continue;
      if (!labels.has(name)) labels.set(name, el('div', 'cmd-group-label', T(name)));
      nodes.push(labels.get(name));
      for (const item of fresh) { const row = rowOf(item, words); nodes.push(row.node); shown.push(row); }
    }
    if (q.trim() && !searching && shown.every((row) => row.item.quiet)) nodes.unshift(el('p', 'cmd-none', T('Nothing found.')));
    list.replaceChildren(...nodes);
    note.classList.toggle('on', cut && !searching);
    if (!moved || !shown.includes(chosen)) { moved = false; choose(shown.find((row) => !row.item.quiet)); } else choose(chosen, false);
    if (calm() || !isOpen) return;
    const high = results.offsetHeight;
    if (tall && Math.abs(high - tall) > 1) results.animate([{ height: `${tall}px` }, { height: `${high}px` }], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' });
    let late = 0;
    for (const node of nodes) { // rows that stay glide to their new place, new ones jump in one after another
      const from = was.get(node);
      if (from === undefined) {
        const delay = Math.min(late++, 11) * 24;
        node.animate([{ opacity: 0, transform: 'translateY(16px) scale(.94)' }, { opacity: 1, offset: .45 }, { opacity: 1, transform: 'none' }], { duration: 380, delay, easing: SPRING, fill: 'backwards' });
        node.querySelector('.cmd-item-icon')?.animate([{ transform: 'scale(.4) rotate(-14deg)' }, { transform: 'none' }], { duration: 460, delay: delay + 40, easing: SPRING, fill: 'backwards' });
      } else if (from !== node.offsetTop) node.animate([{ transform: `translateY(${from - node.offsetTop}px)` }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.22,1.2,.36,1)' });
    }
  }

  function open(query = '') {
    if (document.querySelector('dialog:modal')) return; // a question is waiting for an answer
    if (!isOpen) { back = document.activeElement; rows.clear(); list.replaceChildren(); chosen = null; }
    isOpen = true; moved = false;
    cover.classList.add('open'); cover.inert = false;
    field.value = query;
    field.focus();
    look(query);
    draw();
    loadLists();
  }
  function close(refocus = true) {
    if (!isOpen) return;
    isOpen = false;
    clearTimeout(askTimer); ask?.abort(); setBusy(false);
    cover.classList.remove('open'); cover.inert = true;
    if (refocus && back?.isConnected) back.focus({ preventScroll: true });
  }

  field.addEventListener('input', () => { moved = false; look(field.value); draw(); });
  cover.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the page's own shortcuts stay quiet
    const at = shown.indexOf(chosen), step = { ArrowDown: 1, ArrowUp: -1, PageDown: 6, PageUp: -6 }[e.key];
    if (step) {
      e.preventDefault();
      if (!shown.length) return;
      moved = true;
      const to = at + step;
      choose(shown[Math.abs(step) === 1 ? (to + shown.length) % shown.length : Math.max(0, Math.min(to, shown.length - 1))]);
    } else if (e.key === 'Enter' && !e.isComposing && e.target !== shut) {
      e.preventDefault();
      if (!chosen) return;
      if ((e.ctrlKey || e.metaKey) && chosen.item.url) { remember(chosen.item); window.open(chosen.item.url, '_blank', 'noopener'); } else chosen.node.click();
    } else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === field ? shut : field).focus(); }
  });
  cover.addEventListener('click', (e) => { if (e.target === cover) close(); });
  shut.addEventListener('click', () => close());
  addEventListener('keydown', (e) => { // first in line, before terminals and editors on the page
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.key.toLowerCase() !== 'k' && e.code !== 'KeyK')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (isOpen) close(); else open();
  }, true);

  cover.inert = true;
  window.MaximusSearch = { open, close };
  const look1 = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/search.css' });
  look1.onload = () => document.body.append(cover); // never bare
  document.head.append(look1);
})();
