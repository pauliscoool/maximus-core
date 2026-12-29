/* Session / category menu for /terminal.html.
 * Categories are the dashboard's tab groups (shared /api/terminals/ui-state). */
(function (root) {
  'use strict';

  const COLORS = {
    emerald: '#34d399', amber: '#fbbf24', rose: '#fb7185', violet: '#a78bfa',
    cyan: '#22d3ee', turquoise: '#2dd4bf', orange: '#fb923c', slate: '#94a3b8', indigo: '#5865f2',
  };
  const ICONS = [
    'ai-claude', 'ai-codex', 'ai-openai', 'ai-gemini', 'ai-opencode', 'ai-hermes',
    'axe', 'puzzle-piece', 'headphones', 'palette',
    'terminal-window', 'terminal', 'code', 'git-branch', 'bug', 'robot', 'brain', 'sparkle',
    'rocket', 'lightning', 'fire', 'star', 'heart', 'flag', 'bookmark', 'folder',
    'gear', 'wrench', 'shield', 'lock', 'key', 'globe', 'cloud', 'database',
    'hard-drives', 'cpu', 'desktop', 'device-mobile', 'game-controller', 'sword', 'cube', 'package',
    'discord-logo', 'chat-circle', 'megaphone', 'bell', 'music-notes', 'film-strip', 'image', 'camera',
    'book', 'graduation-cap', 'cross', 'church', 'tree', 'leaf', 'sun', 'moon',
    'coffee', 'trophy', 'crown', 'flask', 'house', 'users',
    'browser', 'chart-line-up', 'gauge', 'network', 'hammer', 'toolbox', 'paint-brush', 'video-camera',
    'microphone', 'envelope', 'calendar', 'magnifying-glass', 'shield-check', 'television-simple',
    'shopping-cart', 'github-logo', 'youtube-logo', 'linux-logo', 'list-checks', 'cake',
    'windows-logo', 'android-logo', 'plugs-connected', 'broadcast', 'download-simple', 'clock',
    'note-pencil', 'gift', 'wifi-high', 'pulse',
    'ai-docker', 'ai-nodejs', 'ai-python', 'ai-javascript', 'ai-typescript', 'ai-react', 'ai-cloudflare', 'ai-tailscale',
    'ai-plex', 'ai-steam', 'ai-twitch', 'ai-spotify', 'ai-obsidian',
    'magic-wand', 'paw-print', 'dog', 'cat', 'fish', 'bird', 'flower', 'plant', 'planet', 'snowflake', 'mountains', 'waves',
    'castle-turret', 'treasure-chest', 'scroll', 'skull', 'ghost', 'diamond', 'dice-five', 'joystick', 'compass', 'map-trifold',
    'hands-praying', 'hand-heart', 'handshake', 'guitar', 'speaker-high', 'radio', 'lightbulb', 'target', 'timer', 'ticket',
    'briefcase', 'calculator', 'clipboard-text', 'newspaper', 'printer', 'phone', 'paper-plane-tilt', 'link', 'warning', 'question',
    'recycle', 'broom', 'scissors', 'factory', 'storefront', 'wallet', 'currency-dollar', 'bank', 'pizza', 'basketball', 'barbell',
    'car', 'airplane', 'anchor',
  ];
  // Extra words the icon search understands; the icon's own name always matches.
  const WORDS = {
    'ai-claude': 'anthropic', 'ai-openai': 'chatgpt gpt', 'ai-nodejs': 'javascript npm', cube: 'block',
    'game-controller': 'gaming play', joystick: 'game gaming play', 'dice-five': 'game minigame', sword: 'pvp fight', 'treasure-chest': 'loot crate',
    'discord-logo': 'bot chat', robot: 'bot ai', 'hard-drives': 'server storage', cpu: 'server chip',
    database: 'sql storage', gear: 'settings config', wrench: 'fix tool repair', bug: 'fix error', 'chat-circle': 'message talk',
    megaphone: 'announce', envelope: 'mail email', 'film-strip': 'movie video', 'television-simple': 'tv roku', image: 'photo picture',
    camera: 'photo', church: 'faith', cross: 'faith jesus christian', book: 'bible read', 'hands-praying': 'prayer faith', 'graduation-cap': 'school',
    'music-notes': 'song audio', headphones: 'music audio', 'currency-dollar': 'money', wallet: 'money', bank: 'money', house: 'home',
    users: 'people team staff', shield: 'admin security', gift: 'christmas present', tree: 'christmas nature', snowflake: 'christmas winter ice',
    'browser': 'web site', globe: 'web site world', 'chart-line-up': 'stats analytics', broom: 'clean', 'download-simple': 'update',
    'paper-plane-tilt': 'send', 'dog': 'pet', 'cat': 'pet', 'paw-print': 'pet animal', fire: 'hot', lightning: 'fast power', clock: 'time schedule',
  };
  const iconName = (n) => n.replace(/^ai-|-logo$/g, '').replace(/-/g, ' ');
  function findIcons(query) {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return ICONS.filter((n) => { const text = `${iconName(n)} ${n} ${WORDS[n] || ''}`; return words.every((w) => text.includes(w)); });
  }
  // Dashboard recreates these tabs unless their key is dismissed.
  const PREMADE = {};

  const safeIcon = (n, fallback) => (ICONS.includes(n) ? n : fallback);
  // ai-* are brand logos (CSS masks in terminal-sessions.css); the rest are Phosphor font icons.
  const iconClass = (n) => (n.startsWith('ai-') ? `ai ${n}` : `ph ph-${n}`);
  const BRAND = { 'ai-claude': '#d97757', 'ai-codex': '#e6e6e6', 'ai-openai': '#e6e6e6', 'ai-gemini': '#8ab4f8', 'ai-opencode': '#e6e6e6', 'ai-hermes': '#e6e6e6',
    'discord-logo': '#5865f2', 'ai-docker': '#2496ed', 'ai-nodejs': '#5fa04e', 'ai-python': '#4b8bbe', 'ai-javascript': '#f7df1e',
    'ai-typescript': '#4a90d9', 'ai-react': '#61dafb', 'ai-cloudflare': '#f38020', 'ai-tailscale': '#e6e6e6', 'ai-plex': '#e5a00d',
    'ai-steam': '#e6e6e6', 'ai-twitch': '#a970ff', 'ai-spotify': '#1db954', 'ai-obsidian': '#a78bfa' };
  /** A picked icon wins; otherwise the AI running in the session; otherwise the plain terminal. */
  const sessionIcon = (look, st) => safeIcon(look.icon, st?.codex ? 'ai-codex' : st?.opencode ? 'ai-opencode' : st?.hermes ? 'ai-hermes' : st?.claude ? 'ai-claude' : 'terminal');

  /* ── Pure state edits (covered by scripts/test-terminal-sessions.mjs) ── */
  function normalize(ui) {
    const u = ui && typeof ui === 'object' ? ui : {};
    return {
      ...u,
      groups: u.groups && typeof u.groups === 'object' ? u.groups : {},
      layout: Array.isArray(u.layout) ? u.layout : [],
      order: Array.isArray(u.order) ? u.order : [],
      labels: u.labels && typeof u.labels === 'object' ? u.labels : {},
    };
  }
  const groupOf = (ui, id) => Object.values(ui.groups).find((g) => g && (g.termIds || []).includes(id)) || null;

  function sortedGroups(ui) {
    const rank = (g, i) => (Number.isFinite(g.menuOrder) ? g.menuOrder
      : 1000 + i);
    return Object.values(ui.groups).filter((g) => g && g.id)
      .map((g, i) => [rank(g, i), g]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }

  function looseIds(ui, liveIds) {
    const rankList = [...ui.layout.filter((it) => it && it.type === 'term').map((it) => it.id), ...ui.order];
    const rank = (id) => { const i = rankList.indexOf(id); return i < 0 ? 1e6 : i; };
    return liveIds.filter((id) => !groupOf(ui, id)).sort((a, b) => rank(a) - rank(b));
  }

  /** Put a session into a category ('' = none), before `beforeId` or at the end. */
  function place(ui, id, groupId, beforeId) {
    for (const g of Object.values(ui.groups)) g.termIds = (g.termIds || []).filter((x) => x !== id);
    ui.layout = ui.layout.filter((it) => !(it.type === 'term' && it.id === id));
    ui.order = ui.order.filter((x) => x !== id);
    const g = groupId ? ui.groups[groupId] : null;
    if (g) {
      const at = g.termIds.indexOf(beforeId);
      g.termIds.splice(at < 0 ? g.termIds.length : at, 0, id);
      // The dashboard only draws a category that has a layout entry.
      if (!ui.layout.some((it) => it.type === 'group' && it.id === groupId)) ui.layout.push({ type: 'group', id: groupId });
    } else {
      const at = ui.layout.findIndex((it) => it.type === 'term' && it.id === beforeId);
      ui.layout.splice(at < 0 ? ui.layout.length : at, 0, { type: 'term', id });
    }
    const o = ui.order.indexOf(beforeId);
    ui.order.splice(o < 0 ? ui.order.length : o, 0, id);
    return ui;
  }

  function createGroup(ui, id, name) {
    const colors = Object.keys(COLORS);
    ui.groups[id] = { id, name, color: colors[Object.keys(ui.groups).length % colors.length], icon: 'folder', collapsed: false, termIds: [] };
    ui.layout.push({ type: 'group', id });
    return ui;
  }

  /** Remove the category only. Its sessions become loose tabs. */
  function deleteGroup(ui, groupId) {
    const g = ui.groups[groupId];
    if (!g) return ui;
    const loose = (g.termIds || []).map((id) => ({ type: 'term', id }));
    const at = ui.layout.findIndex((it) => it.type === 'group' && it.id === groupId);
    ui.layout.splice(at < 0 ? ui.layout.length : at, at < 0 ? 0 : 1, ...loose);
    delete ui.groups[groupId];
    return ui;
  }

  function moveGroup(ui, groupId, step) {
    const list = sortedGroups(ui);
    const i = list.findIndex((g) => g.id === groupId);
    const j = i + step;
    if (i < 0 || j < 0 || j >= list.length) return ui;
    [list[i], list[j]] = [list[j], list[i]];
    list.forEach((g, k) => { g.menuOrder = k; });
    return ui;
  }

  function forget(ui, id) {
    for (const g of Object.values(ui.groups)) g.termIds = (g.termIds || []).filter((x) => x !== id);
    ui.layout = ui.layout.filter((it) => !(it.type === 'term' && it.id === id));
    ui.order = ui.order.filter((x) => x !== id);
    delete ui.labels[id];
    if (ui.icons) delete ui.icons[id];
    if (ui.activeTerminal === id) ui.activeTerminal = null;
    if (PREMADE[id]) ui.dismissedPremade = [...new Set([...(ui.dismissedPremade || []), PREMADE[id]])];
    return ui;
  }

  const model = { normalize, sortedGroups, looseIds, place, createGroup, deleteGroup, moveGroup, forget, findIcons, ICONS };
  root.TerminalSessionsModel = model;
  if (!root.document) return;

  /* ── UI ── */
  function init({ getId, onRenamed, onClosingCurrent, onClose }) {
    const $ = (id) => document.getElementById(id);
    const btn = $('sess-btn');
    const menu = $('sess-menu');
    const btnLabel = $('sess-label');
    const btnIcon = $('sess-icon');
    if (!btn || !menu) return;

    menu.innerHTML = `
      <div class="sess-top">
        <input type="search" class="sess-search" placeholder="Search sessions" aria-label="Search sessions" autocomplete="off" spellcheck="false">
        <div class="sess-actions">
          <button type="button" data-act="new"><i class="ph-bold ph-plus"></i>Session</button>
          <button type="button" data-act="new-group"><i class="ph-bold ph-folder-plus"></i>Category</button>
        </div>
      </div>
      <div class="sess-list"></div>`;
    const search = menu.querySelector('.sess-search');
    const list = menu.querySelector('.sess-list');

    let sessions = [];
    let states = {};
    let ui = normalize(null);
    let savedUi = ui;     // what the server last confirmed
    const pending = [];   // edits already shown but not saved yet
    let saving = null;
    let iconQuery = '';
    let panel = null;     // { kind: 'term'|'group', id }
    let renaming = null;  // { kind, id }
    let confirming = '';  // key of the destructive button waiting for its second click
    let dragId = null;
    let loaded = false;
    const COLLAPSE_KEY = 'term_menu_collapsed';
    const collapsed = new Set((() => { try { return JSON.parse(localStorage.getItem(COLLAPSE_KEY)) || []; } catch { return []; } })());

    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const liveIds = () => {
      const ids = sessions.map((s) => s.id);
      return ids.includes(getId()) ? ids : [...ids, getId()];
    };
    const labelFor = (id) => {
      const live = sessions.find((s) => s.id === id);
      if (live?.label) return live.label;
      if (ui.labels[id]) return ui.labels[id];
      try {
        const hit = JSON.parse(localStorage.getItem('dashboard_terminals') || '[]').find((s) => s?.id === id);
        if (hit) return hit.customLabel || hit.label || id;
      } catch {}
      return id;
    };
    // Server builds before the `icons` field would silently drop session icons.
    const canIconSessions = () => !!ui.icons;

    async function getJson(url) {
      try {
        const r = await fetch(url, { credentials: 'same-origin' });
        return r.ok ? await r.json() : null;
      } catch { return null; }
    }

    async function load() {
      const [s, u, st] = await Promise.all([getJson('/api/terminals'), getJson('/api/terminals/ui-state'), getJson('/api/terminals/state')]);
      if (Array.isArray(s)) sessions = s.filter((x) => x?.id);
      if (u) adopt(u);
      if (st) states = st;
      loaded = !!(s && u && st);
      if (!dragId) render();
    }

    /** Take the server's copy, keeping edits that are still on their way to it. */
    function adopt(fresh) {
      savedUi = normalize(fresh);
      ui = structuredClone(savedUi);
      pending.forEach((fn) => fn(ui));
    }

    /** Show the edit at once, then save it. Quick edits in a row are saved together. */
    function mutate(fn) {
      fn(ui);
      render();
      pending.push(fn);
      saving ||= savePending().finally(() => { saving = null; });
      return saving;
    }

    async function savePending() {
      while (pending.length) {
        // Re-read before writing so an open dashboard's newer changes are not overwritten.
        const fresh = await getJson('/api/terminals/ui-state');
        const next = fresh && normalize(fresh);
        const count = pending.length;
        try {
          if (!next) throw new Error();
          pending.forEach((fn) => fn(next));
          const { groups, layout, order, labels, icons, dismissedPremade, activeTerminal } = next;
          const r = await fetch('/api/terminals/ui-state', {
            method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ groups, layout, order, labels, icons, dismissedPremade, activeTerminal }),
          });
          if (!r.ok) throw new Error();
          const body = await r.json();
          pending.splice(0, count);
          adopt(body);
        } catch {
          pending.length = 0;
          adopt(savedUi);
          render();
          toast('Could not save. Check the connection.');
          return false;
        }
        if (!dragId) render();
      }
      return true;
    }

    function toast(text) {
      const t = document.createElement('div');
      t.className = 'sess-toast';
      t.setAttribute('role', 'status');
      t.textContent = text;
      menu.appendChild(t);
      setTimeout(() => t.remove(), 3000);
    }

    function lookHtml(current) {
      const colorRow = `<div class="sess-colors">${Object.entries(COLORS).map(([k, v]) =>
        `<button type="button" data-act="color" data-val="${k}" aria-label="${k}" aria-pressed="${current.color === k}" style="background:${v}"></button>`).join('')}</div>`;
      const found = findIcons(iconQuery);
      const grid = `<div class="sess-icons">${found.map((n) =>
        `<button type="button" data-key="${n}" data-act="icon" data-val="${n}" aria-label="${iconName(n)}" title="${iconName(n)}" aria-pressed="${current.icon === n}"><i class="${iconClass(n)}"${BRAND[n] ? ` style="color:${BRAND[n]}"` : ''}></i></button>`).join('')
        || '<div class="sess-empty">No icon matches</div>'}</div>`;
      return colorRow + '<input type="search" class="sess-search sess-icon-search" placeholder="Search icons" aria-label="Search icons" autocomplete="off" spellcheck="false">' + grid;
    }

    const actBtn = (act, icon, text, extra = '') => `<button type="button" class="sess-act" data-key="${act}" data-act="${act}" ${extra}><i class="ph-bold ph-${icon}"></i><span>${esc(text)}</span></button>`;

    function panelHtml(kind, id) {
      if (panel?.kind !== kind || panel.id !== id) return '';
      let html = '';
      if (kind === 'term') {
        const g = groupOf(ui, id);
        html += actBtn('rename', 'pencil-simple', 'Rename');
        html += actBtn('tab', 'arrow-square-out', 'Open in new tab');
        const others = sortedGroups(ui).filter((x) => x.id !== g?.id);
        if (others.length || g) {
          html += '<div class="sess-sub">Move to</div><div class="sess-chips">'
            + others.map((x) => `<button type="button" data-act="move-to" data-val="${esc(x.id)}">${esc(x.name)}</button>`).join('')
            + (g ? '<button type="button" data-act="move-to" data-val="">No category</button>' : '') + '</div>';
        }
        if (canIconSessions()) html += '<div class="sess-sub">Icon and color</div>' + lookHtml(ui.icons[id] || {});
        html += actBtn('close', 'trash', confirming === `term:${id}` ? 'Click again to delete this session' : 'Delete session', 'data-danger');
      } else {
        const g = ui.groups[id];
        html += actBtn('rename', 'pencil-simple', 'Rename');
        html += actBtn('new-in', 'plus', 'New session here');
        html += actBtn('up', 'arrow-up', 'Move up') + actBtn('down', 'arrow-down', 'Move down');
        html += '<div class="sess-sub">Icon and color</div>' + lookHtml(g || {});
        html += actBtn('delete-group', 'trash', confirming === `group:${id}` ? 'Click again (sessions are kept)' : 'Delete category', 'data-danger');
      }
      return `<div class="sess-drop" data-key="panel:${kind}:${esc(id)}"><div class="sess-panel">${html}</div></div>`;
    }

    const nameHtml = (kind, id, name) => (renaming?.kind === kind && renaming.id === id
      ? `<input type="text" data-key="rename" class="sess-rename-input" maxlength="${kind === 'group' ? 32 : 64}" value="${esc(name)}" aria-label="New name">`
      : `<span class="nm" data-key="name">${esc(name)}</span>`);

    function itemHtml(id, groupId) {
      const look = ui.icons?.[id] || {};
      const live = sessions.find((s) => s.id === id);
      const st = states[id];
      const name = labelFor(id);
      const icon = sessionIcon(look, st);
      const color = live?.alive === false ? '#777' : COLORS[look.color] || BRAND[icon] || '#26a269';
      const note = { done: 'Finished, waiting for your reply', asking: 'Asking you something' }[st?.status];
      return `<div role="menuitem" tabindex="0" data-key="s:${esc(id)}" draggable="${renaming?.id !== id}" class="sess-item${id === getId() ? ' current' : ''}" data-sess="${esc(id)}" data-grp="${esc(groupId)}" data-label="${esc(name)}">
        <span class="ico-box" data-key="icon"${note || (st?.claude && st.busy) ? ` title="${note || 'Claude is working'}"` : ''}><i class="${iconClass(icon)} ico${st?.busy ? ' busy' : ''}" style="color:${color}" aria-hidden="true"></i>${note ? `<b class="sess-dot ${st.status}" role="img" aria-label="${note}"></b>` : ''}</span>
        ${nameHtml('term', id, name)}
        ${st?.claude && icon !== 'ai-claude' ? '<i class="ai ai-claude claude" data-key="claude" title="Claude is open"></i>' : ''}
        <button type="button" class="sess-more" data-key="more" data-more="term" data-id="${esc(id)}" aria-label="Options for ${esc(name)}" aria-expanded="${panel?.kind === 'term' && panel.id === id}"><i class="ph-bold ph-dots-three"></i></button>
      </div>${panelHtml('term', id)}`;
    }

    function groupHtml(g, ids, open) {
      const color = COLORS[g.color] || '#6b7280';
      const key = g.id || '_loose';
      return `<div class="sess-group${open ? ' open' : ''}" data-key="g:${esc(key)}" data-group="${esc(g.id)}">
        <div class="sess-group-name" role="button" tabindex="0" aria-expanded="${open}" data-toggle="${esc(key)}">
          <svg class="twist" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/></svg>
          <span class="ico-box" data-key="icon"><i class="${iconClass(safeIcon(g.icon, 'folder'))} ico" style="color:${color}" aria-hidden="true"></i></span>
          ${nameHtml('group', g.id, g.name || 'Group')}
          <span class="count" data-key="count">${ids.length}</span>
          ${g.id ? `<button type="button" class="sess-more" data-key="more" data-more="group" data-id="${esc(g.id)}" aria-label="Category options" aria-expanded="${panel?.kind === 'group' && panel.id === g.id}"><i class="ph-bold ph-dots-three"></i></button>` : ''}
        </div>
        ${g.id ? panelHtml('group', g.id) : ''}
        <div class="sess-fold" data-key="fold"><div>${ids.map((id) => itemHtml(id, g.id)).join('') || '<div class="sess-empty">Drag a session here</div>'}</div></div>
      </div>`;
    }

    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    const motion = (el, frames, ms = 280) => el.animate(frames, { duration: calm.matches ? 0 : ms, easing: 'cubic-bezier(.4,0,.2,1)' });
    const SHUT = { height: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, overflow: 'hidden' };
    const slides = (n) => n.matches?.('.sess-drop, .sess-item, .sess-group');
    const fullHeight = (n) => ({ height: getComputedStyle(n).height, overflow: 'hidden' });

    function enter(n) {
      if (slides(n)) return motion(n, [SHUT, fullHeight(n)]).finished;
      if (n.matches?.('.sess-rename-input, .nm, .sess-dot')) motion(n, [{ opacity: 0 }, { opacity: 1 }]);
    }
    function leave(n) {
      if (!slides(n)) { n.remove(); return; }
      n.leaving = true;
      n.inert = true;
      motion(n, [fullHeight(n), SHUT]).finished.then(() => n.remove(), () => n.remove());
    }

    /** Change `from` into `to` in place: only what differs is touched, so animations, focus and scroll carry on. */
    function morph(from, to, animate) {
      const old = [...from.childNodes].filter((n) => !n.leaving);
      const keyed = new Map(old.filter((n) => n.dataset?.key).map((n) => [n.dataset.key, n]));
      const plain = old.filter((n) => !n.dataset?.key);
      const kept = new Set();
      const added = [];
      let at = from.firstChild;
      for (const want of [...to.childNodes]) {
        while (at?.leaving) at = at.nextSibling;
        const key = want.dataset?.key;
        const i = key ? -1 : plain.findIndex((n) => n.nodeName === want.nodeName);
        const have = key ? keyed.get(key) : plain.splice(0, i + 1)[i];
        if (!have || have.nodeName !== want.nodeName) { from.insertBefore(want, at); kept.add(want); added.push(want); continue; }
        kept.add(have);
        if (have === at) at = at.nextSibling; else from.insertBefore(have, at);
        if (have.nodeType !== 1) { if (have.data !== want.data) have.data = want.data; continue; }
        const swapped = have.matches('.ico') && have.className.replace(' busy', '') !== want.className.replace(' busy', '');
        for (const { name } of [...have.attributes]) if (!want.hasAttribute(name)) have.removeAttribute(name);
        for (const { name, value } of want.attributes) if (have.getAttribute(name) !== value) have.setAttribute(name, value);
        if (swapped && animate) motion(have, [{ transform: 'scale(.5)' }, { transform: 'none' }]);
        morph(have, want, animate);
      }
      for (const n of old) if (!kept.has(n)) { if (animate) leave(n); else n.remove(); }
      if (animate) added.forEach(enter);
    }

    function render(animate = menu.classList.contains('open')) {
      const q = search.value.trim().toLowerCase();
      const live = liveIds();
      const match = (id) => !q || labelFor(id).toLowerCase().includes(q);
      let html = '';
      for (const g of sortedGroups(ui)) {
        // Live-only: closed tabs must not reappear from saved groups.
        const ids = (g.termIds || []).filter((id) => live.includes(id) && match(id));
        if (q && !ids.length) continue;
        html += groupHtml(g, ids, !!q || !collapsed.has(g.id));
      }
      const loose = looseIds(ui, live).filter(match);
      if (loose.length) html += groupHtml({ id: '', name: html ? 'Other sessions' : 'Sessions', icon: 'stack' }, loose, !!q || !collapsed.has('_loose'));
      const next = document.createElement('div');
      next.innerHTML = (html || '<div class="sess-empty">Nothing matches</div>').replace(/>\s+</g, '><');
      const tops = animate ? new Map([...list.children].map((n) => [n, n.getBoundingClientRect().top])) : null;
      const typing = list.querySelector('.sess-rename-input');
      morph(list, next, animate);
      // Categories glide to their new place after Move up / Move down
      for (const [n, top] of tops || []) {
        const by = n.isConnected && !n.leaving ? top - n.getBoundingClientRect().top : 0;
        if (Math.abs(by) > 2) motion(n, [{ transform: `translateY(${by}px)` }, { transform: 'none' }]);
      }

      const id = getId();
      const look = ui.icons?.[id] || {};
      const name = labelFor(id);
      // Until the server answers, keep what terminal.html painted from the cache.
      if (loaded) {
        btnLabel.toggleAttribute('data-translate', name === id);
        btnLabel.textContent = name !== id ? name : 'Sessions';
        btnIcon.className = iconClass(sessionIcon(look, states[id]));
        const cache = Object.fromEntries(live.map((x) => [x, {
          icon: iconClass(sessionIcon(ui.icons?.[x] || {}, states[x])), label: labelFor(x),
        }]));
        try { localStorage.setItem('term_btn_cache', JSON.stringify(cache)); } catch {}
      }

      const input = list.querySelector('.sess-rename-input');
      if (input && input !== typing) { input.focus({ preventScroll: true }); input.select(); }
    }

    async function finishRename(save) {
      const r = renaming;
      const input = list.querySelector('.sess-rename-input');
      if (!r || !input) return;
      renaming = null;
      const name = input.value.trim();
      if (!save || !name) { render(); return; }
      if (r.kind === 'group') {
        await mutate((u) => { if (u.groups[r.id]) u.groups[r.id].name = name; });
        return;
      }
      if (name === labelFor(r.id)) { render(); return; }
      try {
        await fetch(`/api/terminals/${encodeURIComponent(r.id)}/rename`, {
          method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ label: name }),
        });
      } catch {}
      const s = sessions.find((x) => x.id === r.id);
      if (s) s.label = name;
      if (r.id === getId()) onRenamed(name);
      await mutate((u) => {
        // Labels are only kept for sessions the layout knows about.
        if (!groupOf(u, r.id) && !u.layout.some((it) => it.id === r.id)) u.layout.push({ type: 'term', id: r.id });
        u.labels[r.id] = name;
      });
    }

    const openUrl = (id, label) => `/terminal?id=${encodeURIComponent(id)}&label=${encodeURIComponent(label)}`;

    async function newSession(groupId) {
      const id = `term_${Date.now()}`;
      const used = new Set(liveIds().map(labelFor));
      let n = 1;
      while (used.has(`Session ${n}`)) n += 1;
      const label = `Session ${n}`;
      const ok = await mutate((u) => { place(u, id, groupId); u.labels[id] = label; });
      if (ok) location.href = openUrl(id, label);
    }

    async function newGroup() {
      const id = `grp_${Date.now()}`;
      search.value = '';
      renaming = { kind: 'group', id };
      mutate((u) => createGroup(u, id, 'New category'));
      list.querySelector('.sess-rename-input')?.scrollIntoView({ block: 'nearest' });
    }

    async function closeSession(id) {
      const current = id === getId();
      const next = current ? liveIds().find((x) => x !== id) : null;
      const nextLabel = next ? labelFor(next) : '';
      if (!await mutate((u) => forget(u, id))) return;
      if (current) onClosingCurrent();
      try {
        const r = await fetch(`/api/terminals/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' });
        if (!r.ok) throw new Error();
      } catch { toast('Could not delete the session.'); return; }
      try {
        const saved = JSON.parse(localStorage.getItem('dashboard_terminals') || '[]');
        localStorage.setItem('dashboard_terminals', JSON.stringify(saved.filter((s) => s?.id !== id)));
      } catch {}
      if (current) { location.href = next ? openUrl(next, nextLabel) : '/dashboard'; return; }
      sessions = sessions.filter((s) => s.id !== id);
      render();
    }

    function act(name, val) {
      const { kind, id } = panel || {};
      if (name === 'rename') { renaming = { kind, id }; panel = null; render(); return; }
      if (name === 'tab') { window.open(openUrl(id, labelFor(id)), '_blank', 'noopener'); return; }
      if (name === 'new-in') { newSession(id); return; }
      if (name === 'move-to') { panel = null; collapsed.delete(val); mutate((u) => place(u, id, val)); return; }
      if (name === 'up' || name === 'down') { mutate((u) => moveGroup(u, id, name === 'up' ? -1 : 1)); return; }
      if (name === 'color' || name === 'icon') {
        mutate((u) => {
          if (kind === 'group') { if (u.groups[id]) u.groups[id][name] = val; }
          else if (u.icons) u.icons[id] = { ...u.icons[id], [name]: val };
        });
        return;
      }
      if (name === 'close' || name === 'delete-group') {
        const key = `${kind}:${id}`;
        if (confirming !== key) { confirming = key; render(); return; }
        confirming = '';
        panel = null;
        if (name === 'close') closeSession(id);
        else mutate((u) => deleteGroup(u, id));
      }
    }

    function togglePanel(kind, id) {
      panel = panel?.kind === kind && panel.id === id ? null : { kind, id };
      confirming = '';
      iconQuery = '';
      render();
      const drop = [...list.querySelectorAll('.sess-drop')].find((n) => !n.leaving);
      if (drop) Promise.all(drop.getAnimations().map((a) => a.finished)).then(() => drop.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'auto' : 'smooth' }), () => {});
    }

    menu.addEventListener('click', (e) => {
      if (e.target.closest('.sess-rename-input, .sess-search')) return;
      const more = e.target.closest('[data-more]');
      if (more) { togglePanel(more.dataset.more, more.dataset.id); return; }
      const a = e.target.closest('[data-act]');
      if (a) {
        if (a.dataset.act === 'new') newSession('');
        else if (a.dataset.act === 'new-group') newGroup();
        else act(a.dataset.act, a.dataset.val);
        return;
      }
      const head = e.target.closest('[data-toggle]');
      if (head) {
        const key = head.dataset.toggle;
        const group = head.closest('.sess-group');
        const open = group.classList.toggle('open'); // toggled in place so the fold animates
        head.setAttribute('aria-expanded', String(open));
        if (open) collapsed.delete(key); else collapsed.add(key);
        try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed])); } catch {}
        return;
      }
      const item = e.target.closest('.sess-item');
      if (!item) return;
      if (item.dataset.sess === getId()) { setOpen(false); return; }
      location.href = openUrl(item.dataset.sess, item.dataset.label);
    });

    menu.addEventListener('contextmenu', (e) => {
      const item = e.target.closest('.sess-item');
      const head = e.target.closest('.sess-group-name');
      const groupId = head?.closest('.sess-group').dataset.group;
      if (item) { e.preventDefault(); togglePanel('term', item.dataset.sess); }
      else if (groupId) { e.preventDefault(); togglePanel('group', groupId); }
    });

    menu.addEventListener('keydown', (e) => {
      if (e.target.classList.contains('sess-rename-input')) {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finishRename(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finishRename(false); }
        return;
      }
      if (e.target.closest('button, input')) return;
      const item = e.target.closest('.sess-item');
      if (e.key === 'F2' && item) { e.preventDefault(); renaming = { kind: 'term', id: item.dataset.sess }; render(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.target.click(); }
    });
    menu.addEventListener('focusout', (e) => {
      if (e.target.classList.contains('sess-rename-input') && e.target.isConnected) finishRename(true);
    });
    search.addEventListener('input', () => render(false));
    list.addEventListener('input', (e) => { if (e.target.matches('.sess-icon-search')) { iconQuery = e.target.value; render(false); } });

    // Drag a session onto another session (reorder) or onto a category header (move).
    const clearMarks = () => list.querySelectorAll('.drop-before,.drop-into').forEach((n) => n.classList.remove('drop-before', 'drop-into'));
    const dropTarget = (e) => e.target.closest?.('.sess-item, .sess-group-name');
    list.addEventListener('dragstart', (e) => {
      const item = e.target.closest?.('.sess-item');
      if (!item) return;
      dragId = item.dataset.sess;
      item.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', dragId); } catch {}
    });
    list.addEventListener('dragover', (e) => {
      const t = dropTarget(e);
      if (!dragId || !t || t.dataset.sess === dragId) return;
      e.preventDefault();
      clearMarks();
      t.classList.add(t.dataset.sess ? 'drop-before' : 'drop-into');
    });
    list.addEventListener('dragend', () => { dragId = null; clearMarks(); list.querySelector('.dragging')?.classList.remove('dragging'); });
    list.addEventListener('drop', (e) => {
      const t = dropTarget(e);
      if (!dragId || !t || t.dataset.sess === dragId) return;
      e.preventDefault();
      const id = dragId;
      const groupId = t.closest('.sess-group').dataset.group;
      const before = t.dataset.sess || null;
      dragId = null;
      mutate((u) => place(u, id, groupId, before));
    });

    function setOpen(open) {
      menu.classList.toggle('open', open);
      btn.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', String(open));
      if (open) { render(false); load(); poll(); return; }
      panel = null;
      renaming = null;
      confirming = '';
      search.value = '';
      // Hand the keyboard back to the terminal
      if (menu.contains(document.activeElement) || document.activeElement === btn) document.activeElement.blur();
      onClose(); // only focuses the terminal if nothing else holds the keyboard
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(!menu.classList.contains('open'));
    });
    document.addEventListener('click', (e) => {
      // composedPath, not closest(): a re-render may already have detached the clicked node.
      const path = e.composedPath();
      if (menu.classList.contains('open') && !path.includes(menu) && !path.includes(btn)) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.classList.contains('open')) setOpen(false);
    });

    load();
    // Live status: quick while the menu is open, slow (icon swaps only) while it is closed.
    let pollTimer = null;
    async function poll() {
      clearTimeout(pollTimer);
      const timer = pollTimer = setTimeout(poll, menu.classList.contains('open') ? 1500 : 5000);
      if (document.hidden || dragId) return;
      const st = await getJson('/api/terminals/state');
      if (!st || dragId || timer !== pollTimer || JSON.stringify(st) === JSON.stringify(states)) return;
      states = st;
      render();
    }
    poll();
    return { deleteSession: closeSession };
  }

  root.initTerminalSessions = init;
})(typeof window !== 'undefined' ? window : globalThis);
