// The Projects page: the list of projects, making new ones, and the languages of this computer. The editor is projects-work.js.
(() => {
  'use strict';
  const P = window.Projects, { h, icon, img, own, ask, prefs } = { ...P, prefs: () => P.prefs }, $ = (id) => document.getElementById(id);
  const grid = $('grid'), none = $('none'), find = $('find'), work = $('work');
  const CATEGORY = { website: ['Websites', 'browser'], app: ['Apps', 'app-window'], game: ['Games', 'game-controller'], bot: ['Bots', 'robot'], api: ['APIs', 'plugs-connected'], script: ['Scripts', 'terminal'], data: ['Data', 'chart-line-up'], desktop: ['Desktop', 'desktop'], other: ['Other', 'folder'] };
  P.category = (c) => CATEGORY[c] || [c, 'tag'];
  let all = [], categories = [], category = '', lang = '', cards = new Map(), templates = null;
  P.info = {};

  // ── The list ──
  const isOn = (p) => p.run?.state === 'running';
  const shown = () => {
    const q = find.value.trim().toLowerCase();
    const by = { opened: (a, b) => Math.max(b.opened, b.created) - Math.max(a.opened, a.created), changed: (a, b) => (b.changed || 0) - (a.changed || 0), name: (a, b) => a.title.localeCompare(b.title), created: (a, b) => b.created - a.created }[prefs().sort];
    return all.filter((p) => (!category || p.category === category) && (!lang || p.langs?.some(([l]) => l === lang)) && (!q || `${p.title} ${p.path} ${p.about} ${P.LANGS[p.lang] || ''}`.toLowerCase().includes(q)))
      .sort((a, b) => b.pinned - a.pinned || isOn(b) - isOn(a) || by(a, b));
  };
  const stateOf = (p) => (p.gone ? h('span.pj-state.is-bad', null, 'Folder is missing') : isOn(p) ? h('span.pj-state.is-on', null, h('i'), h('span', null, p.run.port ? 'Running on port' : 'Running'), p.run.port && h('span', { 'data-own': true }, String(p.run.port))) : p.run?.state === 'failed' ? h('span.pj-state.is-bad', null, 'Stopped with an error') : h('span.pj-state', { title: p.changed ? new Date(p.changed).toLocaleString() : null }, p.changed ? P.ago(p.changed) : 'Empty'));
  function makeCard(p) {
    const canvas = h('canvas', { 'aria-hidden': 'true' }), pane = h('div.pj-pane', null, canvas, h('i.pj-scan'));
    const title = h('b', { 'data-own': true }), sub = h('span.pj-sub'), langs = h('span.pj-langs', { 'aria-hidden': 'true' }), logo = h('span.pj-logo'), pin = h('i.ph.ph-push-pin.pj-pin', { 'aria-hidden': 'true' });
    const go = h('button.pj-icon.pj-go', { onclick: () => toggle(el.p) }), more = h('button.pj-icon', { 'aria-label': 'More', title: 'More', 'aria-haspopup': 'menu', onclick: () => cardMenu(el.p, more) }, icon('dots-three-vertical'));
    const el = h('article.pj-card', null, h('a.pj-open', { href: `#${p.id}`, onclick: (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); if (el.p.gone) return P.toast('The folder of this project is gone. It was moved or deleted.', { bad: true }); openProject(el.p.id, el); } }, pane, langs, h('span.pj-foot', null, logo, h('span.pj-name', null, h('span.pj-title', null, title, pin), sub))), h('span.pj-acts', null, go, more));
    el.addEventListener('contextmenu', (e) => { if (e.target.closest('input')) return; e.preventDefault(); cardMenu(el.p, more, [e.clientX, e.clientY]); });
    // The code moves past slowly while the cursor rests on the card.
    const pan = (on) => { const way = Math.max(0, canvas.offsetHeight - pane.clientHeight); canvas.style.transition = `transform ${on ? Math.max(1.2, way / 42) : .7}s ${on ? 'cubic-bezier(.35, 0, .65, 1)' : 'cubic-bezier(.22, 1, .36, 1)'}`; canvas.style.transform = on && P.prefs.motion !== 'off' ? `translateY(${-way}px)` : ''; };
    el.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && pan(true)); el.addEventListener('pointerleave', () => pan(false));
    el.fill = (next) => {
      const old = el.p; el.p = next;
      if (!old || old.title !== next.title) { title.textContent = next.title; el.querySelector('.pj-open').setAttribute('aria-label', next.title); }
      pin.hidden = !next.pinned;
      if (old?.lang !== next.lang || !logo.firstChild) logo.replaceChildren(img(P.langIcon(next.lang || 'folder'), 24));
      const on = isOn(next);
      el.classList.toggle('is-on', on); el.classList.toggle('is-gone', next.gone);
      sub.replaceChildren(stateOf(next), h('span.pj-path', { 'data-own': true, title: next.path }, next.path));
      go.replaceChildren(icon(on ? 'stop' : 'play')); go.title = on ? 'Stop' : 'Run'; go.setAttribute('aria-label', go.title); go.hidden = !on && (!next.runs || next.gone);
      langs.replaceChildren(...(next.langs || []).map(([l, part]) => h('i', { style: `flex-grow:${part};background:${P.LANG_COLORS[l] || 'var(--text-muted)'}` })));
      langs.title = (next.langs || []).map(([l, n]) => `${P.LANGS[l] || l} ${n}%`).join(', ');
      if (!old || JSON.stringify(old.sketch) !== JSON.stringify(next.sketch)) el.paint();
    };
    el.paint = () => { if (canvas.parentElement.clientWidth) P.draw(canvas, el.p.sketch || [], innerWidth < 600 ? { line: 6.5, letter: 2.8 } : {}); };
    return el;
  }
  const order = () => {
    const list = shown();
    for (const p of all) { let el = cards.get(p.id); if (!el) cards.set(p.id, el = makeCard(p)); el.fill(p); }
    for (const [id, el] of cards) if (!all.some((p) => p.id === id)) { el.remove(); cards.delete(id); }
    return list;
  };
  function draw(move = true) {
    const list = order(), put = () => { grid.replaceChildren(...list.map((p) => cards.get(p.id))); };
    const same = [...grid.children].length === list.length && list.every((p, i) => grid.children[i] === cards.get(p.id));
    grid.classList.toggle('is-list', prefs().view === 'list');
    if (!same) { if (move && grid.querySelector('.pj-card:not(.is-wait)')) P.flip(() => grid.children, put); else put(); for (const p of list) cards.get(p.id).paint(); }
    $('tools').hidden = !all.length; grid.hidden = !list.length;
    none.hidden = Boolean(list.length);
    if (!list.length) all.length ? none.replaceChildren(h('div.pj-none', null, h('p', null, 'No project matches that.'), h('button.pj-button', { onclick: () => { find.value = ''; setCategory(''); setLang(''); } }, 'Show all'))) : first();
  }
  /** Nothing here yet: start with something real. */
  async function first() {
    if (none.querySelector('.pj-first')) return;
    const list = h('div.pj-first-list'), box = h('div.pj-first', null, h('h2', null, 'Start with something that already runs'), h('p', null, 'Pick one and it opens in the editor, ready to change. Your files stay in a normal folder on this computer.'), list, h('div.pj-do', null, h('button.pj-button', { onclick: () => newProject() }, 'All starting points'), h('button.pj-button', { onclick: () => newProject('folder') }, 'Open a folder'), h('button.pj-button', { onclick: () => newProject('git') }, 'From GitHub')));
    none.replaceChildren(box);
    const t = await getTemplates().catch(() => []);
    list.append(...['website', 'react', 'python-script', 'canvas-game', 'express-api', 'discord-bot-python'].map((id) => t.find((x) => x.id === id)).filter(Boolean).map((x) => { const c = h('canvas'); const el = h('button.pj-start', { onclick: () => newProject('template', x.id) }, h('span.pj-pane', null, c), h('span', null, img(P.langIcon(x.icon), 20), h('b', null, x.name))); requestAnimationFrame(() => P.draw(c, x.sketch, { line: 6, letter: 2.5, pad: 12, top: 12 })); return el; }));
  }
  async function load(move) {
    try {
      const d = await ask('GET', '');
      P.info = d; all = d.projects; categories = d.categories; P.fromServer(d.prefs);
      draw(move); pickLang.set(lang); pickCategory.set(category);
    } catch (err) {
      if (err.status === 401) return location.assign(`/login?next=${encodeURIComponent('/projects')}`);
      grid.hidden = true; none.hidden = false;
      none.replaceChildren(h('div.pj-none', null, h('p', null, err.message), h('button.pj-button', { onclick: () => load() }, 'Try again')));
    }
  }
  P.reload = load;

  // ── Search and drop-downs ──
  const count = (f) => all.filter(f).length;
  const setCategory = (v) => { category = v; pickCategory.set(v); draw(); }, setLang = (v) => { lang = v; pickLang.set(v); draw(); };
  const nameOf = (c) => P.category(c)[0];
  const pickCategory = P.select('Category', () => [['', innerWidth < 760 ? 'Category' : 'All categories', { icon: 'squares-four' }], ...categories.filter((c) => !CATEGORY[c] || count((p) => p.category === c)).map((c) => [c, nameOf(c), { icon: P.category(c)[1], own: !CATEGORY[c], hint: String(count((p) => p.category === c)) }])], '', setCategory);
  const pickLang = P.select('Language', () => [['', innerWidth < 760 ? 'Language' : 'All languages', { icon: 'code' }], ...[...new Set(all.flatMap((p) => (p.langs || []).map(([l]) => l)))].sort((a, b) => count((p) => p.langs?.some(([l]) => l === b)) - count((p) => p.langs?.some(([l]) => l === a))).map((l) => [l, P.LANGS[l] || l, { img: P.langIcon(l), own: true }])], '', setLang);
  const pickSort = P.select('Sort', [['opened', innerWidth < 760 ? 'Opened' : 'Last opened'], ['changed', innerWidth < 760 ? 'Changed' : 'Last changed'], ['created', 'Newest'], ['name', 'Name']], prefs().sort, (v) => { P.set({ sort: v }); draw(); });
  const pickView = P.seg('View', [['grid', icon('squares-four'), 'Cards'], ['list', icon('list'), 'List']], prefs().view, (v) => { P.set({ view: v }); const list = shown(); P.flip(() => grid.children, () => grid.classList.toggle('is-list', v === 'list')); for (const p of list) cards.get(p.id).paint(); });
  $('tools').append(pickCategory, pickLang, pickSort, pickView);
  find.addEventListener('input', () => draw());
  addEventListener('keydown', (e) => { if (e.key === '/' && work.hidden && !document.querySelector('dialog[open]') && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); find.focus(); } });
  let wide = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== wide && work.hidden) { wide = innerWidth; for (const el of cards.values()) el.paint(); } });
  P.onLook(() => { for (const el of cards.values()) if (el.isConnected) el.paint(); });

  // ── One project: run, menu ──
  async function toggle(p) {
    try { if (isOn(p)) await ask('POST', `/${p.id}/stop`, { task: 'run' }); else await P.start(p.id, {}); } catch (err) { P.oops(err); }
  }
  /** Starts something; a missing language is offered first. */
  P.start = async (id, what) => {
    try { return await ask('POST', `/${id}/run`, what); } catch (err) {
      if (!err.missing) throw err;
      const names = err.missing.map((m) => m.name).join(', ');
      if (!await P.confirm(`Install ${names}?`, 'This project needs it. It is put in the dashboard’s own folder, so nothing else on this computer changes.', 'Install and run', { danger: false })) return null;
      if (!await P.install(err.missing.map((m) => m.id))) return null;
      return ask('POST', `/${id}/run`, what);
    }
  };
  const change = async (p, what) => { const next = await ask('PATCH', `/${p.id}`, what); all = all.map((x) => (x.id === p.id ? next : x)); draw(); return next; };
  const WEB_EDITORS = () => (P.info.editors || []).filter((e) => e.here);
  /** Ways to open a folder or file in another editor. */
  P.openIn = (p, file, line) => {
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname), rows = [];
    const host = location.hostname.split('.')[0], at = `${p.full}${file ? `/${file}` : ''}`, url = at.replace(/\\/g, '/').split('/').map((s, i) => (i === 0 && /^[A-Za-z]:$/.test(s) ? s : encodeURIComponent(s))).join('/');
    const go = (u) => { const a = h('a', { href: u }); document.body.append(a); a.click(); a.remove(); };
    if (!local) rows.push({ title: 'On the device you are using' });
    for (const e of (P.info.editors || []).filter((x) => x.id !== 'zed' || local)) {
      if (local && !e.here) continue;
      rows.push({ label: e.name, icon: 'code', about: local ? undefined : 'Connects over SSH', run: () => { if (local) ask('POST', `/${p.id}/open-in`, { editor: e.id, path: file, line }).catch(P.oops); else go(`${e.scheme}://vscode-remote/ssh-remote+${encodeURIComponent(`${P.info.user}@${host}`)}${url.startsWith('/') ? '' : '/'}${url}${file ? `:${line || 1}` : '/?windowId=_blank'}`); } });
    }
    if (!local && WEB_EDITORS().length) rows.push({ title: 'On the screen of the dashboard’s computer' }, ...WEB_EDITORS().map((e) => ({ label: e.name, icon: 'desktop', run: () => ask('POST', `/${p.id}/open-in`, { editor: e.id, path: file, line }).then(() => P.toast(`${e.name} is opening there.`)).catch(P.oops) })));
    if (local && !rows.length) rows.push({ title: 'No other editor was found on this computer. VS Code, Cursor, Windsurf, VSCodium and Zed work here.' });
    return rows;
  };
  P.copy = async (text, said = 'Copied.') => { try { await navigator.clipboard.writeText(text); } catch { const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; (document.querySelector('dialog[open]') || document.body).append(t); t.select(); document.execCommand('copy'); t.remove(); } P.toast(said); };
  P.pickCategory = (p, anchor, at, done) => P.menu(anchor, [...categories.map((c) => ({ label: nameOf(c), icon: P.category(c)[1], own: !CATEGORY[c], on: p.category === c, run: () => change(p, { category: c }).then(done, P.oops) })), '-', { label: 'New category', icon: 'plus', run: async () => { const name = await P.prompt('New category', { button: 'Add', check: async (n) => { await ask('POST', '/categories', { name: n }); } }); if (name) { categories.push(name); change(p, { category: name }).then(done, P.oops); } } }, ...(CATEGORY[p.category] ? [] : [{ label: 'Delete this category', icon: 'trash', danger: true, run: async () => { await ask('DELETE', `/categories/${encodeURIComponent(p.category)}`).catch(P.oops); setCategory(''); load(); } }])], { at });
  P.projectMenu = (p, anchor, { at, done } = {}) => [
    { label: 'Rename', icon: 'pencil-simple', run: async () => { const title = await P.prompt('Rename project', { value: p.title, about: 'The folder keeps its name.' }); if (title) change(p, { title }).then(done, P.oops); } },
    { label: p.pinned ? 'Unpin' : 'Keep at the top', icon: 'push-pin', run: () => change(p, { pinned: !p.pinned }).then(done, P.oops) },
    { label: 'Category', icon: 'tag', run: () => setTimeout(() => P.pickCategory(p, anchor, at, done), 0) },
    { label: 'Copy the folder path', icon: 'copy', run: () => P.copy(p.full) }, '-',
    { label: 'Take off this list', icon: 'eye-slash', about: 'The folder stays', run: () => drop(p, false) },
    { label: 'Delete project', icon: 'trash', danger: true, run: () => drop(p, true) },
  ];
  async function cardMenu(p, anchor, at) {
    const on = isOn(p);
    P.menu(anchor, [
      ...(p.gone ? [] : [{ label: 'Open', icon: 'arrow-square-out', run: () => openProject(p.id, cards.get(p.id)) }, ...(p.runs || on ? [{ label: on ? 'Stop' : 'Run', icon: on ? 'stop' : 'play', run: () => toggle(p) }] : []), ...(P.phone.matches ? [] : [{ label: 'Open in another editor', icon: 'code', run: () => setTimeout(() => P.menu(anchor, P.openIn(p), { at }), 0) }]), '-']),
      ...P.projectMenu(p, anchor, { at }),
    ], { at, end: true });
  }
  async function drop(p, files) {
    if (files && !p.gone && !await P.confirm('Delete this project?', `The folder ${p.path} and everything in it goes to the trash. You can undo it for 30 days.`, 'Delete')) return;
    try {
      const back = await ask('DELETE', `/${p.id}${files ? '?files=1' : ''}`);
      if (P.work?.id === p.id) closeProject();
      all = all.filter((x) => x.id !== p.id); draw();
      P.toast(files ? 'Project deleted.' : 'Taken off the list.', { action: 'Undo', run: () => ask('POST', '/undo', back).then(() => load(true), P.oops) });
    } catch (err) { P.oops(err); }
  }

  // ── New project ──
  const getTemplates = async () => (templates ||= await ask('GET', '/templates'));
  const KINDS = [['', 'All'], ['web', 'Web'], ['api', 'APIs'], ['game', 'Games'], ['bot', 'Bots'], ['data', 'Data'], ['script', 'Scripts'], ['language', 'Languages']];
  async function newProject(way = 'template', choose = 'website') {
    const name = h('input.pj-field', { placeholder: 'My project', 'aria-label': 'Name', autocomplete: 'off', spellcheck: 'false', maxlength: '80', 'data-own': true }), say = h('p.pj-wrong', { role: 'alert' }), stage = h('div.pj-new-stage');
    const make = h('button.pj-button.is-main', { onclick: () => create() }, 'Create'), foot = h('div.pj-new-foot', null, h('label.pj-new-name', null, h('span', null, 'Name'), name), make);
    let build = () => null, busy = false;
    const words = { template: 'Create', git: 'Get it', folder: 'Open' };
    async function create() {
      if (busy) return;
      say.textContent = '';
      const body = build();
      if (!body) return;
      busy = true; make.disabled = true; make.replaceChildren(h('i.pj-spin'), way === 'git' ? 'Downloading…' : 'One moment…');
      try { const p = await ask('POST', '', { title: name.value.trim(), ...body }); box.close(); await load(true); setTimeout(() => openProject(p.id, cards.get(p.id)), 160); } catch (err) { say.textContent = err.message; P.shake(make); }
      busy = false; make.disabled = false; make.replaceChildren(words[way]);
    }
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') create(); });
    const views = {
      async template() {
        const list = h('div.pj-temps.sb', { role: 'listbox', 'aria-label': 'Starting points' }), search = h('input.pj-field', { type: 'search', placeholder: 'Search, for example React or Python', 'aria-label': 'Search starting points', autocomplete: 'off' }), canvas = h('canvas'), side = h('div.pj-new-side');
        let kind = '', now = choose;
        const kinds = h('div.pj-kinds', null, KINDS.map(([k, n]) => h('button', { 'aria-pressed': String(k === kind), onclick: (e) => { kind = k; for (const b of kinds.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); fill(); } }, n)));
        stage.replaceChildren(h('div.pj-new-left', null, search, kinds, list), side);
        const t = [{ id: 'empty', name: 'Empty project', about: 'A folder with a README. The rest is yours.', icon: 'folder', files: ['README.md'], sketch: [[0, 1, 1, 1, 9, 0]], tools: [] }, ...await getTemplates()], have = ask('GET', '/tools').catch(() => []);
        const pick = async (x) => {
          now = x.id;
          for (const b of list.children) b.setAttribute?.('aria-selected', String(b.dataset?.id === now));
          const needs = h('p.pj-needs');
          side.replaceChildren(h('div.pj-pane', null, canvas), h('h3', null, x.name), h('p', null, x.about), needs, h('p.pj-files', { 'data-own': true }, x.files.slice(0, 7).join('  ') + (x.files.length > 7 ? ' …' : '')));
          P.draw(canvas, x.sketch, { line: 7.5, letter: 3.2 });
          P.animate(canvas, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 320);
          const miss = (await have).filter((h1) => x.tools?.includes(h1.id) && !h1.here);
          if (miss.length && now === x.id) needs.append(icon('download-simple'), h('span', null, miss.every((m) => m.ours !== undefined && !m.byHand) ? 'Installed for you the first time you press Run:' : 'Has to be installed on this computer first:'), h('b', { 'data-own': true }, ` ${miss.map((m) => m.name).join(', ')}`));
        };
        const fill = () => {
          const q = search.value.trim().toLowerCase(), hits = t.filter((x) => (!kind || x.category === kind) && (!q || `${x.name} ${x.about} ${P.LANGS[x.lang] || ''}`.toLowerCase().includes(q)));
          list.replaceChildren(...hits.map((x) => h('button.pj-temp', { role: 'option', 'data-id': x.id, 'aria-selected': String(x.id === now), onclick: () => pick(x), ondblclick: () => { if (name.value.trim()) create(); else name.focus(); } }, img(P.langIcon(x.icon), 26), h('span', null, h('b', null, x.name), h('small', null, x.about)))), ...(hits.length ? [] : [h('p.pj-menu-title', null, 'Nothing found')]));
          if (hits.length && !hits.some((x) => x.id === now)) pick(hits[0]);
        };
        search.addEventListener('input', fill);
        fill(); pick(t.find((x) => x.id === now) || t[0]);
        list.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
        build = () => { if (name.value.trim()) return { template: now }; say.textContent = 'Give the project a name.'; name.focus(); P.shake(name); return null; };
      },
      git() {
        const url = h('input.pj-field', { type: 'url', placeholder: 'https://github.com/name/project', 'aria-label': 'Address', autocomplete: 'off', spellcheck: 'false', onkeydown: (e) => { if (e.key === 'Enter') create(); } });
        stage.replaceChildren(h('div.pj-new-one', null, h('h3', null, 'Get a project from GitHub'), h('p', null, 'Paste its address. GitLab and other Git addresses work too. A private one needs Git on this computer to be signed in.'), url));
        if (!P.phone.matches) url.focus();
        build = () => { if (url.value.trim()) return { from: 'git', url: url.value.trim() }; url.focus(); P.shake(url); return null; };
      },
      folder() {
        const list = h('div.pj-folders.sb'), path = h('b', { 'data-own': true }), up = h('button.pj-icon', { 'aria-label': 'Up', title: 'Up' }, icon('arrow-up'));
        let here = '~';
        const show = async (p) => {
          try {
            const d = await ask('GET', `/browse?path=${encodeURIComponent(p)}`);
            here = d.path; path.textContent = d.path; up.disabled = !d.up; up.onclick = () => show(d.up);
            list.replaceChildren(...d.folders.map((f) => h('button', { onclick: () => show(`${d.path === '/' ? '' : d.path}/${f}`) }, img(P.folderIcon(f), 20), own(f), icon('caret-right'))), ...(d.folders.length ? [] : [h('p.pj-menu-title', null, 'No folders in here')]));
            P.animate(list, [{ opacity: 0, transform: 'translateX(10px)' }, { opacity: 1, transform: 'none' }], 260);
          } catch (err) { say.textContent = err.message; }
        };
        stage.replaceChildren(h('div.pj-new-one.is-folder', null, h('div.pj-crumb', null, up, path), list, h('p', null, 'The folder stays where it is. Go into the one you want, then press Open.')));
        show('~');
        build = () => ({ from: 'folder', path: here });
      },
    };
    const go = (w) => { way = w; say.textContent = ''; make.replaceChildren(words[w]); name.placeholder = w === 'template' ? 'My project' : 'Same as the folder'; views[w](); P.animate(stage, [{ opacity: 0 }, { opacity: 1 }], 220, 'ease-out'); };
    const box = P.dialog('New project', h('div.pj-new', null, P.seg('Way to start', [['template', 'Starting point'], ['git', 'From GitHub'], ['folder', 'Open a folder']], way, go), stage, say, foot), { cls: 'is-wide' });
    go(way);
    if (!P.phone.matches && way === 'template') name.focus();
  }
  P.newProject = newProject;

  // ── Languages ──
  const waiting = new Map(); // tool -> [resolve…]
  let toolRows = null;
  P.toolSaid = (m) => { if (m.state === 'done' || m.state === 'failed') { for (const r of waiting.get(m.tool) || []) r(m); waiting.delete(m.tool); } toolRows?.(m); installing?.(m); };
  let installing = null;
  /** Installs languages and shows how it goes. true when all are there. */
  P.install = (ids) => new Promise((done) => {
    let ok = false;
    const text = h('p.pj-about', null, 'Starting…'), log = h('pre.pj-log.sb', { 'data-own': true }), bar = h('div.pj-progress', null, h('i'));
    const box = P.dialog('Installing', h('div.pj-ask', null, text, bar, log, h('p.pj-hint', null, 'You can close this, it goes on by itself.')), { cls: 'is-small', onclose: () => { installing = null; done(ok); } });
    const left = new Set(ids);
    installing = (m) => {
      if (!left.has(m.tool)) return;
      if (m.text) { log.textContent = (log.textContent + m.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/[^\n]*\r(?!\n)/g, '')).slice(-4000); log.scrollTop = log.scrollHeight; }
      if (m.state === 'working') text.textContent = 'Downloading and unpacking. This can take a minute.';
      if (m.state === 'failed') { text.textContent = m.error || 'That did not work.'; text.classList.add('pj-wrong'); bar.remove(); }
      if (m.state === 'done') { left.delete(m.tool); if (!left.size) { ok = true; box.close(); P.toast('Installed.'); } }
    };
    ask('POST', '/tools', { ids }).catch((err) => { text.textContent = err.message; text.classList.add('pj-wrong'); bar.remove(); });
  });
  P.languages = () => {
    const list = h('ul.pj-langs-list'), help = h('ul.pj-langs-list'), lines = new Map();
    const row = (t) => {
      const act = h('span.pj-lang-act'), sub = h('small', t.here ? { 'data-own': true } : null);
      const say = (m) => {
        if (m.state === 'working' || m.state === 'waiting') { act.replaceChildren(h('i.pj-spin')); sub.textContent = m.state === 'waiting' ? 'Waiting for its turn' : m.text ? m.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/[\r\n]+/).filter((l) => l.trim()).pop()?.trim().slice(0, 90) || sub.textContent : 'Installing…'; }
        if (m.state === 'failed') { sub.textContent = m.error; act.replaceChildren(put()); }
        if (m.state === 'done') fill();
      };
      const put = () => h('button.pj-button.is-small', { onclick: () => { say({ state: 'waiting' }); ask('POST', '/tools', { ids: [t.id] }).catch((err) => say({ state: 'failed', error: err.message })); } }, 'Install');
      if (t.here) { sub.textContent = t.version || ''; if (!t.version) sub.textContent = 'Ready'; act.append(t.ours ? h('button.pj-icon', { 'aria-label': `Remove ${t.name}`, title: 'Remove', onclick: async () => { if (await P.confirm(`Remove ${t.name}?`, 'Projects that use it stop working until it is installed again.', 'Remove')) ask('DELETE', `/tools/${t.id}`).then(fill, P.oops); } }, icon('trash')) : h('i.ph.ph-check.pj-ok', { title: 'Installed on this computer' })); } else if (t.byHand) { sub.textContent = t.byHand; } else { sub.textContent = t.size ? `About ${t.size} MB` : 'Small'; act.append(t.busy ? h('i.pj-spin') : put()); }
      lines.set(t.id, say);
      return h('li', { class: t.here ? 'is-here' : null }, img(P.langIcon(t.icon), 26), h('span', null, h('b', { 'data-own': true }, t.name), sub), act);
    };
    const fill = async () => { const t = await ask('GET', '/tools').catch((err) => { P.oops(err); return []; }); list.replaceChildren(...t.sort((a, b) => b.here - a.here).map(row)); };
    const fillHelp = async (got) => { const x = got || await ask('GET', '/helpers').catch(() => ({})); help.replaceChildren(...Object.entries(x).filter(([, v]) => v.here || v.can).map(([id, v]) => { const act = h('span.pj-lang-act', null, v.here ? h('i.ph.ph-check.pj-ok') : h('button.pj-button.is-small', { onclick: () => { act.replaceChildren(h('i.pj-spin')); P.getHelper(id).then(fillHelp, (err) => { P.oops(err); fillHelp(); }); } }, 'Install')); return h('li', { class: v.here ? 'is-here' : null }, img(P.langIcon(id), 26), h('span', null, h('b', null, v.name), h('small', null, v.here ? 'Ready' : `About ${v.size} MB`)), act); })); };
    toolRows = (m) => lines.get(m.tool)?.(m);
    P.dialog('Languages', h('div.pj-langs-box.sb', null, h('p.pj-about', null, 'Install a language here and every project can use it. They go in the dashboard’s own folder.'), list, h('h3', null, 'Smart help while typing'), h('p.pj-about', null, 'Completes names, shows mistakes as you type and jumps to where something is made.'), help), { onclose: () => { toolRows = null; } });
    fill(); fillHelp();
  };
  P.getHelper = (id) => ask('POST', `/helpers/${id}`);

  // ── Opening and closing the editor ──
  const loadOnce = (src, kind = 'script') => (loadOnce[src] ||= new Promise((ok, no) => { const el = kind === 'script' ? Object.assign(h('script', { src }), { async: false }) : h('link', { rel: 'stylesheet', href: src }); el.onload = ok; el.onerror = () => { delete loadOnce[src]; no(new Error('The editor could not be loaded. Check your connection.')); }; document.head.append(el); }));
  P.loadOnce = loadOnce;
  const editorFiles = () => Promise.all([loadOnce('/lib/monaco/editor.css', 'css'), loadOnce('/lib/monaco/editor.js'), loadOnce('/projects-work.js')]);
  let busy = null;
  async function openProject(id, card) {
    if (busy || (P.work?.id === id && !work.hidden)) return;
    busy = id;
    const wait = setTimeout(() => card?.classList.add('is-opening'), 200);
    try {
      const [d] = await Promise.all([ask('GET', `/${id}`), editorFiles()]);
      const pane = card?.isConnected && card.querySelector('.pj-pane'), rect = pane?.getBoundingClientRect();
      if (location.hash.slice(1) !== id) history.pushState({ project: id }, '', `#${id}`);
      const show = async () => { if (pane) pane.style.viewTransitionName = ''; document.body.classList.add('pj-working'); work.hidden = false; await P.openWork(d, work); };
      const seen = rect && rect.bottom > 0 && rect.top < innerHeight;
      if (document.startViewTransition && seen && P.ms(1)) {
        document.documentElement.classList.add('pj-opening');
        pane.style.viewTransitionName = 'pj-pane';
        const t = document.startViewTransition(show);
        await t.updateCallbackDone;
        t.finished.finally(() => { document.documentElement.classList.remove('pj-opening'); work.querySelector('.pw-main')?.style.removeProperty('view-transition-name'); });
      } else await show();
    } catch (err) { P.oops(err); if (location.hash.length > 1) history.replaceState(null, '', location.pathname); document.body.classList.remove('pj-working'); work.hidden = true; }
    clearTimeout(wait); card?.classList.remove('is-opening'); busy = null;
  }
  async function closeProject(back = true) {
    if (work.hidden || !P.work || await P.work.leave() === false) { if (!work.hidden && P.work) history.replaceState(null, '', `#${P.work.id}`); return; }
    const id = P.work?.id;
    if (back && location.hash) history.pushState(null, '', location.pathname);
    const end = async () => { P.work?.end(); work.hidden = true; document.body.classList.remove('pj-working'); document.title = title; await load(false); const pane = cards.get(id)?.querySelector('.pj-pane'); if (pane && P.ms(1)) { cards.get(id).scrollIntoView({ block: 'nearest' }); pane.style.viewTransitionName = 'pj-pane'; } return pane; };
    if (document.startViewTransition && P.ms(1)) {
      document.documentElement.classList.add('pj-opening');
      const main = work.querySelector('.pw-main'); if (main) main.style.viewTransitionName = 'pj-pane';
      const t = document.startViewTransition(end);
      t.finished.finally(() => { document.documentElement.classList.remove('pj-opening'); const pane = cards.get(id)?.querySelector('.pj-pane'); if (pane) pane.style.viewTransitionName = ''; });
    } else await end();
  }
  const title = document.title;
  P.closeProject = closeProject; P.openProject = openProject;
  async function follow() {
    const id = location.hash.slice(1);
    if (id === 'new') { history.replaceState(null, '', location.pathname); newProject(); } else if (id === 'look') { history.replaceState(null, '', location.pathname); P.customize(); } else if (id === 'languages') { history.replaceState(null, '', location.pathname); P.languages(); } else if (/^p[0-9a-f]{10}$/.test(id)) { if (P.work && P.work.id !== id && !work.hidden) { if (await P.work.leave() === false) return; P.work.end(); } openProject(id, cards.get(id)); } else if (!work.hidden) closeProject(false);
  }
  addEventListener('popstate', follow); addEventListener('hashchange', follow);

  // ── Live: which projects run ──
  P.connect = (id, got, opened) => {
    let ws, over = false, tries = 0, timer;
    const open = () => {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/projects${id ? `?id=${id}` : ''}`);
      ws.onopen = () => { opened?.(tries > 0); tries = 0; };
      ws.onmessage = (e) => got(JSON.parse(e.data));
      ws.onclose = (e) => { if (!over && e.code !== 4004) timer = setTimeout(open, Math.min(8000, 500 * 2 ** tries++)); };
    };
    open();
    return { send: (m) => ws.readyState === 1 && ws.send(JSON.stringify(m)), close() { over = true; clearTimeout(timer); ws.close(); } };
  };
  P.connect('', (m) => {
    if (m.type === 'tool') return P.toolSaid(m);
    if (m.type !== 'run' || m.run.task !== 'run') return;
    const p = all.find((x) => x.id === m.project);
    if (!p) return;
    const was = isOn(p); p.run = m.run;
    if (!work.hidden) return;
    if (was !== isOn(p)) draw(); else cards.get(p.id)?.fill(p);
  }, (again) => { if (again && work.hidden) load(); });

  $('new').onclick = () => newProject();
  $('customize').onclick = () => P.customize();
  $('languages').onclick = () => P.languages();
  (window.searchSources ||= []).push((q, words) => [['Projects', all.filter((p) => words.every((w) => `${p.title} ${p.path}`.toLowerCase().includes(w))).slice(0, 8).map((p) => ({ key: `project:${p.id}`, name: p.title, desc: p.path, icon: 'code', own: true, run: () => openProject(p.id, cards.get(p.id)) }))]]);
  load(false).then(follow).then(() => setTimeout(() => editorFiles().catch(() => {}), 1200));
})();
