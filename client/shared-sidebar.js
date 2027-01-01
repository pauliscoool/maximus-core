/** One navigation catalog and persisted category state for every dashboard view. */
// Who is signed in. The answer is kept in the browser, so the menu is right at once; the server checks every request anyway.
function whoIsHere() {
  const KEY = 'maximus_me';
  let known = null;
  try { known = JSON.parse(localStorage.getItem(KEY)); } catch {}
  const me = { id: 0, owner: true, ...known };
  const sees = (u) => JSON.stringify([u.owner, u.access]);
  // shared-sidebar.css hides what is named here
  const lacks = me.owner ? [] : ['owner', ...['chat', 'files', 'terminal', 'server', 'manage'].filter((k) => !me.access?.[k]), ...(me.access?.files === 'change' ? [] : ['change'])];
  document.documentElement.dataset.lacks = lacks.join(' ');
  try { localStorage.setItem('maximus_lacks', lacks.join(' ')); } catch {}
  fetch('/api/me', { cache: 'no-store' }).then((res) => (res.ok ? res.json() : null)).then((now) => {
    if (!now?.id) return;
    try {
      if (known && known.id !== now.id) { // somebody else used this browser before
        indexedDB.deleteDatabase('maximus-page-cache');
        localStorage.removeItem('files_last_path');
        localStorage.removeItem('maximus_search_recent');
      }
      localStorage.setItem(KEY, JSON.stringify(now));
      const last = Number(sessionStorage.getItem('me_reload')) || 0;
      if (sees(me) !== sees({ ...me, ...now }) && Date.now() - last > 10000) { sessionStorage.setItem('me_reload', Date.now()); location.reload(); return; }
    } catch {}
    window.dispatchEvent(new CustomEvent('maximus-me', { detail: now }));
  }).catch(() => {});
  return me;
}
/** The page of a menu entry, for this person. Pages of other sites are theirs to open. */
function mayOpen(me, url) {
  if (me.owner) return true;
  const need = { '/chat': 'chat', '/files': 'files', '/files-dashboard': 'files', '/terminal': 'terminal', '/cursor-agents': 'terminal', '/logs': 'server', '/network': 'server', '/optimize': 'manage', '/startup': 'manage', '/projects': 'owner', '/settings': 'owner', '/updates': 'owner', '/tailscale': 'owner', '/server-desktop': 'owner' }[new URL(url, location.href).pathname];
  return !need || Boolean(me.access?.[need]);
}
(() => {
  // Styled hover bubbles for every page that loads this file, including the ones that return just below.
  document.head.append(Object.assign(document.createElement('script'), { src: '/tooltips.js' }));
  // Max Agents (/cursor-agents.html) and OpenCode (/opencode.html) own their
  // left sidebar (product switch + New chat/Refresh + conversation list).
  // Injecting the workspace page-switcher nav here buries their controls
  // under a scrollable app list, so stay out entirely on those pages.
  const me = whoIsHere();
  try {
    const p = String(location.pathname || '');
    if (p === '/cursor-agents' || p === '/opencode' || p === '/opencode-chats') return;
  } catch {}
  let sidebar = document.getElementById('nav-sidebar') || document.getElementById('sidebar') ;
  if (!sidebar && ['/optimize','/startup','/projects','/tailscale','/server-desktop','/settings','/updates','/terminal','/users'].includes(location.pathname)) {
    sidebar=document.createElement('aside');sidebar.id='shared-workspace-sidebar';sidebar.className='shared-workspace-drawer';sidebar.setAttribute('role','dialog');sidebar.setAttribute('aria-modal','true');sidebar.setAttribute('aria-label','Workspace navigation');
    const brand=document.createElement('a');brand.className='brand';brand.href='/dashboard';brand.textContent='Maximus Core';sidebar.append(brand);document.body.append(sidebar);
    const docks=location.pathname!=='/terminal',docked=()=>docks&&innerWidth>900;
    const overlay=document.createElement('div');overlay.className='shared-workspace-overlay';document.body.append(overlay);
    const toggle=document.createElement('button');toggle.type='button';toggle.className='shared-workspace-launcher';toggle.setAttribute('aria-label','Open workspace navigation');toggle.setAttribute('aria-expanded','false');toggle.innerHTML='<i class="ph ph-list" aria-hidden="true"></i>';
    const header=document.querySelector('header,.topbar,.header,#titlebar');if(header)header.prepend(toggle);else document.body.prepend(toggle);
    const NAV='maximus_nav_collapsed';let open=false;try{open=docked()&&localStorage.getItem(NAV)!=='1';}catch{}
    const show=(want,focus=true)=>{
      open=want;sidebar.classList.toggle('open',open);sidebar.inert=!open;toggle.setAttribute('aria-expanded',String(open));
      document.body.classList.toggle('shared-docked',open&&docked());overlay.classList.toggle('visible',open&&!docked());
      sidebar.setAttribute('aria-modal',String(!docked()));
      if(focus&&!docked())(open?sidebar.querySelector('a,button'):toggle)?.focus();
    };
    show(open,false);
    toggle.onclick=()=>{show(!open);if(docked())try{localStorage.setItem(NAV,open?'0':'1');}catch{}};
    overlay.onclick=()=>show(false);
    document.addEventListener('keydown',e=>{if(e.key==='Escape'&&open&&!docked())show(false);});
    let wide=docked();window.addEventListener('resize',()=>{if(wide!==docked()){wide=docked();show(wide,false);}});
  }
  if (!sidebar || sidebar.dataset.sharedNavigation) return;
  sidebar.dataset.sharedNavigation = 'true';sidebar.classList.add('shared-side');
  const key = 'maximus_sidebar_categories_v1';
  const apps = new Map((window.MY_APPS || []).map(app => [app.id, app]));
  const link = (id,name,url,icon) => ({id,name,url,icon});
  const downloads = [...apps.values()].flatMap(app => (app.downloads || []).map(download => ({
    id: download.id, name: download.name, url: new URL(download.path, new URL(app.url, location.href)).href,
    description: download.description, icon: 'download-simple', logo: app.logo,
  })));
  const coder = (id,name,product,logo) => ({id,name,url:'/cursor-agents?product='+product,logo:`/lib/model-icons/${logo}.svg`});
  const groups = [
    ['workspace','Main','squares-four',[link('dashboard','Dashboard','/dashboard','squares-four'),link('chat','AI Chat','/chat','chat'),link('terminal','Terminal','/terminal','terminal-window'),link('projects','Projects','/projects','code'),link('optimize','Optimize','/optimize','rocket-launch'),link('startup','Startup Apps','/startup','power'),link('users','Users','/users','users'),link('dashboard-settings','Dashboard Settings','/settings','gear')]],
    ['agents','AI & Coding','robot',[
      coder('claude-code','Claude Code','claude-code','claude'),coder('codex','Codex','codex','codex'),
      coder('max-agents','Cursor','cursor-agents','cursor-app'),coder('opencode','OpenCode','opencode','opencode'),
    ]],
    ['files','Files','images',[link('files','Files','/files','folder-simple'),link('file-analytics','File Analytics','/files-dashboard','chart-bar')]],
    ['system','Server','hard-drives',[link('server-desktop','Server Desktop','/server-desktop','monitor'),link('network','Network','/network','network'),{id:'tailscale',name:'Tailscale',url:'/tailscale',logo:'/icons/brands/tailscale.svg?v=2'},link('logs','Logs','/logs','scroll'),link('updates','Updates','/updates','arrows-clockwise')]],
    ['custom','Custom Apps','puzzle-piece',[]],
  ].map(([id,name,icon,entries]) => ({id,name,icon,entries:entries.map(entry => typeof entry==='string'?apps.get(entry):entry).filter(Boolean).filter(entry => mayOpen(me,entry.url))})).filter(group => group.entries.length || group.id==='custom');
  // User-added apps (shared across every dashboard page via localStorage)
  const CUSTOM_KEY = 'maximus_custom_apps', LAYOUT_KEY = 'maximus_sidebar_layout_v2';
  function readCustom() {
    let list = [];
    try { const raw = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]'); if (Array.isArray(raw)) list = raw.filter(a => a && a.name && a.url); } catch {}
    let changed = false;
    list.forEach((a, i) => {
      if (!a.id) { a.id = 'c' + Date.now().toString(36) + i; changed = true; }
      if (!a.icon) { a.icon = 'globe-simple'; changed = true; }
      if (!a.category) { a.category = 'custom'; changed = true; }
      if (a.newTab === undefined) { a.newTab = true; changed = true; }
    });
    if (changed) writeCustom(list);
    return list;
  }
  function writeCustom(list) { try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(list)); } catch {} }
  for (const a of readCustom()) {
    const home = groups.find(g => g.id === (a.category === 'developer' ? 'agents' : a.category)) || groups.find(g => g.id === 'custom');
    home.entries.push({ id: 'custom:' + a.id, customId: a.id, custom: true, name: a.name, url: a.url, icon: a.icon, newTab: a.newTab !== false });
  }
  const active = entry => {
    const current = new URL(location.href);
    const url = new URL(entry.url, location.href);
    return url.origin === current.origin && url.pathname === (current.pathname === '/' ? '/chat' : current.pathname) && (url.hash === current.hash || (!url.hash && current.hash !== '#terminal-apps'));
  };
  let state = {};
  try { state = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch {}
  const categoryControls = new Map();
  function apply(id,open) {
    const group=categoryControls.get(id);if(!group)return;
    group.button.setAttribute('aria-expanded',String(open));group.section.classList.toggle('expanded',open);
    group.inner.inert=!open;group.inner.setAttribute('aria-hidden',String(!open));
  }
  function save(id,open) { state[id]=open;try{localStorage.setItem(key,JSON.stringify(state));}catch{}apply(id,open); }
  function category(id,name,icon,children,defaultOpen=false,addable=false) {
    const section=document.createElement('section');section.className='shared-nav-category';section.dataset.category=id;
    const button=document.createElement('button');button.type='button';button.className='shared-category-toggle';
    const mark=document.createElement('i');mark.className='ph ph-'+icon;mark.setAttribute('aria-hidden','true');
    const text=document.createElement('span');text.textContent=name;
    const caret=document.createElement('i');caret.className='ph ph-caret-down shared-category-caret';caret.setAttribute('aria-hidden','true');
    const panel=document.createElement('div');panel.className='shared-category-panel';panel.id='shared-category-'+id;
    const inner=document.createElement('div');inner.className='shared-category-inner';inner.append(...children);panel.append(inner);
    if(addable){const add=document.createElement('button');add.type='button';add.className='shared-cat-add';add.innerHTML='<i class="ph ph-plus" aria-hidden="true"></i><span>Add app</span>';add.onclick=()=>openAppModal({category:id});inner.append(add);}
    button.setAttribute('aria-controls',panel.id);button.append(mark,text,caret);section.append(button,panel);
    categoryControls.set(id,{section,button,inner,name,icon});button.onclick=()=>{if(suppressClick)return;clearTimeout(hoverTimer);save(id,button.getAttribute('aria-expanded')!=='true');};
    // Hovering a closed category for 2s previews it open (not persisted)
    let hoverTimer=null;
    button.addEventListener('mouseenter',()=>{clearTimeout(hoverTimer);if(button.getAttribute('aria-expanded')==='true')return;hoverTimer=setTimeout(()=>{if(button.getAttribute('aria-expanded')!=='true')apply(id,true);},2000);});
    button.addEventListener('mouseleave',()=>clearTimeout(hoverTimer));
    apply(id,typeof state[id]==='boolean'?state[id]:defaultOpen);
    return section;
  }
  const originalLinks=[...sidebar.querySelectorAll('a.nav-item[href]')].filter(a=>!a.closest('#custom-apps-list'));
  const used=new Set();
  function makeLink(entry,fresh=false) {
    // Reuse original nodes so page-specific event handlers and IDs remain intact.
    let anchor=entry.custom||fresh?null:originalLinks.find(a=>!used.has(a)&&new URL(a.href,location.href).pathname===new URL(entry.url,location.href).pathname&&new URL(a.href,location.href).origin===new URL(entry.url,location.href).origin);
    if(anchor)used.add(anchor);else anchor=document.createElement('a');
    anchor.classList.add('nav-item');anchor.classList.toggle('active',active(entry));anchor.href=entry.url;
    if(fresh)anchor.dataset.favApp=entry.id;else anchor.dataset.sharedApp=entry.id;anchor.title=entry.description||entry.name;
    if(active(entry))anchor.setAttribute('aria-current','page');else anchor.removeAttribute('aria-current');
    const external=new URL(entry.url,location.href).origin!==location.origin;
    if(entry.custom){if(!fresh)anchor.dataset.customId=entry.customId;if(entry.newTab||external){anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.dataset.openExternal='1';}else{anchor.removeAttribute('target');anchor.removeAttribute('data-open-external');}}
    else if(external){anchor.target='_blank';anchor.rel='noopener noreferrer';}else{anchor.removeAttribute('target');anchor.removeAttribute('data-open-external');}
    if(!fresh)bindDrag(anchor);
    const icon=document.createElement(entry.logo?'img':'i');
    if(entry.logo){icon.src=entry.logo;icon.alt='';icon.className='nav-mark';}else{icon.className='ph ph-'+(entry.icon||'app-window');icon.setAttribute('aria-hidden','true');}
    const text=document.createElement('span');text.textContent=entry.name;anchor.replaceChildren(icon,text);
    if(catalog.has(entry.id)||entry.custom){ // its menu; the name of the link stays the name of the page
      const more=el('button','nav-more','<i class="ph ph-dots-three" aria-hidden="true"></i>');more.type='button';more.title='Options';
      more.setAttribute('aria-label',`Options for ${entry.name}`);more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-expanded','false');
      text.id=(fresh?'nav-fav-':'nav-')+entry.id;anchor.setAttribute('aria-labelledby',text.id);anchor.append(more);
    }
    return anchor;
  }
  const nav=document.createElement('div');nav.className='shared-navigation';nav.setAttribute('role','navigation');nav.setAttribute('aria-label','Workspace navigation');
  // ── Customization: add apps, edit them, and press-and-hold to drag between categories ──
  const HOLD_MS = 1800;
  const EASE = 'cubic-bezier(.22,1,.36,1)';
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let suppressClick = false;
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };
  const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function saveLayout() {
    const order = {};
    for (const [id, c] of categoryControls) {
      if (id.startsWith('local') || id === 'favorites') continue;
      order[id] = [...c.inner.querySelectorAll(':scope > a.nav-item[data-shared-app]')].map(a => a.dataset.sharedApp);
    }
    const cats = catSections().map(c => c.dataset.category), top = cats.filter(id => isTop(categoryControls.get(id).section));
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ order, cats, top })); } catch {}
    syncResetButton();
  }
  // Categories: pinned ones sit right under Favorites, the rest keep the order you gave them.
  const catSections = () => [...nav.querySelectorAll(':scope > .shared-nav-category')].filter(s => s.dataset.category !== 'favorites' && !s.dataset.category.startsWith('local-'));
  const isTop = section => section.classList.contains('cat-top');
  function setTop(section, on) { section.classList.toggle('cat-top', on); }
  function sortCats(ids) {
    const all = catSections(), rank = s => { const i = ids.indexOf(s.dataset.category); return i < 0 ? 99 + all.indexOf(s) : i; };
    const end = all[all.length - 1].nextSibling;
    [...all].sort((a, b) => isTop(b) - isTop(a) || rank(a) - rank(b)).forEach(s => nav.insertBefore(s, end));
  }
  /** Runs a change and lets everything that moved glide to its new place. */
  function glide(change) {
    const list = [...nav.querySelectorAll(':scope > *')], was = new Map(list.map(n => [n, n.getBoundingClientRect().top]));
    change();
    if (!reduceMotion) for (const n of list) { const d = was.get(n) - n.getBoundingClientRect().top; if (Math.abs(d) > 1) n.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 320, easing: EASE }); }
  }
  function catMenu(section) {
    const id = section.dataset.category, top = isTop(section), zone = catSections().filter(s => isTop(s) === top), i = zone.indexOf(section);
    const move = to => () => { glide(() => to < 0 ? nav.insertBefore(section, zone[i - 1]) : zone[i + 1].after(section)); saveLayout(); };
    return [
      ['push-pin', top ? 'Unpin from the top' : 'Pin under Favorites', () => { glide(() => { setTop(section, !top); sortCats(catSections().map(s => s.dataset.category)); }); saveLayout(); }],
      ['arrow-up', 'Move up', i > 0 && move(-1)],
      ['arrow-down', 'Move down', i < zone.length - 1 && move(1)],
      ['plus', 'Add app', () => openAppModal({ category: id })],
      ['star', 'Choose favorites', openFavorites],
    ];
  }
  /** Drag a row up or down past its neighbours (mouse). The old press-and-hold still moves a page to another category. */
  function sortable(item, handle, peers, { start, done }) {
    handle.addEventListener('dragstart', e => e.preventDefault());
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.pointerType === 'touch' || innerWidth <= 900 || drag || e.target.closest('.nav-more')) return;
      const y0 = e.clientY; let on = false, home = 0, dy = 0;
      const place = () => { item.style.transform = `translateY(${home + dy - item.offsetTop}px)`; };
      const move = ev => {
        dy = ev.clientY - y0;
        if (drag) return stop(); // the press-and-hold drag took over
        if (!on) { if (Math.abs(dy) < 6) return; on = suppressClick = true; start?.(); home = item.offsetTop; item.classList.add('row-drag'); document.body.classList.add('shared-sorting'); }
        ev.preventDefault();
        for (let go = true; go;) {
          const list = peers(), i = list.indexOf(item), mid = home + dy + handle.offsetHeight / 2, prev = list[i - 1], next = list[i + 1];
          const swap = prev && mid < prev.offsetTop + prev.offsetHeight / 2 ? prev : next && mid > next.offsetTop + next.offsetHeight / 2 ? next : null;
          go = !!swap;
          if (swap) { const from = swap.offsetTop; if (swap === prev) prev.before(item); else next.after(item); if (!reduceMotion) swap.animate([{ transform: `translateY(${from - swap.offsetTop}px)` }, { transform: 'none' }], { duration: 200, easing: EASE }); }
        }
        place();
      };
      const stop = () => {
        for (const t of ['pointerup', 'pointercancel']) window.removeEventListener(t, stop, true);
        window.removeEventListener('pointermove', move, true);
        if (!on) return;
        const from = item.style.transform; item.style.transform = '';
        if (!reduceMotion) item.animate([{ transform: from }, { transform: 'none' }], { duration: 220, easing: EASE });
        item.classList.remove('row-drag'); document.body.classList.remove('shared-sorting');
        setTimeout(() => { suppressClick = false; }, 60);
        done();
      };
      window.addEventListener('pointermove', move, true);
      for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, stop, true);
    });
  }
  function applyLayout() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null'); } catch {}
    if (!saved || !saved.order) return;
    for (const id of saved.top || []) { const c = categoryControls.get(id); if (c) setTop(c.section, true); }
    if (Array.isArray(saved.cats)) sortCats(saved.cats);
    const byId = new Map([...nav.querySelectorAll('a.nav-item[data-shared-app]')].map(a => [a.dataset.sharedApp, a]));
    for (const [catId, ids] of Object.entries(saved.order)) {
      const c = categoryControls.get(catId);
      if (!c || !Array.isArray(ids)) continue;
      const footer = c.inner.querySelector(':scope > .shared-cat-add');
      for (const id of ids) { const a = byId.get(id); if (a) c.inner.insertBefore(a, footer); }
    }
  }
  let resetBtn = null;
  function syncResetButton() {
    let has = false;
    try { has = !!localStorage.getItem(LAYOUT_KEY) || readGone().length > 0; } catch {}
    if (resetBtn) resetBtn.hidden = !has;
  }

  // Press and hold an item for ~2 s, then drag it into any category.
  let drag = null; // { anchor, ghost, slot, target, expandTimer, raf, pointerId }
  function bindDrag(anchor) {
    if (anchor.dataset.dragBound) return;
    anchor.dataset.dragBound = '1';
    anchor.addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
    anchor.addEventListener('dragstart', e => e.preventDefault());
    anchor.addEventListener('pointerdown', e => {
      if (e.button !== 0 || drag || innerWidth <= 900 || e.target.closest('.nav-more')) return;
      const startX = e.clientX, startY = e.clientY;
      let timer = null, active = false;
      anchor.classList.add('holding');
      const cleanupHold = () => {
        clearTimeout(timer);
        anchor.classList.remove('holding');
        window.removeEventListener('pointermove', onEarlyMove, true);
        window.removeEventListener('pointerup', onEarlyUp, true);
        window.removeEventListener('pointercancel', onEarlyUp, true);
      };
      const onEarlyMove = ev => { if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) cleanupHold(); };
      const onEarlyUp = () => { if (!active) cleanupHold(); };
      window.addEventListener('pointermove', onEarlyMove, true);
      window.addEventListener('pointerup', onEarlyUp, true);
      window.addEventListener('pointercancel', onEarlyUp, true);
      timer = setTimeout(() => { active = true; cleanupHold(); beginDrag(anchor, e); }, HOLD_MS);
    });
  }

  function beginDrag(anchor, e) {
    suppressClick = true;
    const rect = anchor.getBoundingClientRect();
    const ghost = anchor.cloneNode(true);
    ghost.classList.remove('holding', 'active'); ghost.classList.add('shared-drag-ghost');
    ghost.removeAttribute('href'); ghost.removeAttribute('data-shared-app');
    Object.assign(ghost.style, { width: rect.width + 'px', left: rect.left + 'px', top: rect.top + 'px' });
    document.body.append(ghost);
    const slot = el('div', 'shared-drop-slot');
    drag = { anchor, ghost, slot, target: null, offY: e.clientY - rect.top, offX: e.clientX - rect.left, expandTimer: null, expandId: null, raf: 0, y: e.clientY };
    anchor.classList.add('drag-origin');
    nav.classList.add('sorting');
    document.body.classList.add('shared-sorting');
    window.addEventListener('pointermove', onDragMove, true);
    window.addEventListener('pointerup', onDragEnd, true);
    window.addEventListener('pointercancel', onDragCancel, true);
    window.addEventListener('keydown', onDragKey, true);
    window.addEventListener('touchmove', blockScroll, { passive: false, capture: true });
    window.addEventListener('contextmenu', blockMenu, true);
    onDragMove(e);
    drag.raf = requestAnimationFrame(autoScroll);
  }
  const blockScroll = e => { if (drag) e.preventDefault(); };
  const blockMenu = e => { if (drag) e.preventDefault(); };
  function onDragKey(e) { if (e.key === 'Escape') { e.preventDefault(); endDrag(false); } }
  function autoScroll() {
    if (!drag) return;
    const r = nav.getBoundingClientRect(), y = drag.y;
    if (y < r.top + 48) nav.scrollTop -= Math.ceil((r.top + 48 - y) / 6);
    else if (y > r.bottom - 48) nav.scrollTop += Math.ceil((y - (r.bottom - 48)) / 6);
    drag.raf = requestAnimationFrame(autoScroll);
  }
  function onDragMove(e) {
    if (!drag) return;
    e.preventDefault();
    drag.y = e.clientY;
    drag.ghost.style.left = (e.clientX - drag.offX) + 'px';
    drag.ghost.style.top = (e.clientY - drag.offY) + 'px';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const section = under && under.closest('.shared-nav-category');
    const catId = section && nav.contains(section) && !section.dataset.category.startsWith('local') && section.dataset.category !== 'favorites' ? section.dataset.category : null;
    if (!catId) { clearTimeout(drag.expandTimer); drag.expandId = null; drag.slot.remove(); drag.target = null; return; }
    const c = categoryControls.get(catId);
    drag.target = catId;
    if (!section.classList.contains('expanded')) {
      // Hover a closed category for a moment and it opens so you can drop inside
      if (drag.expandId !== catId) { clearTimeout(drag.expandTimer); drag.expandId = catId; drag.expandTimer = setTimeout(() => apply(catId, true), 450); }
      return;
    }
    clearTimeout(drag.expandTimer); drag.expandId = null;
    const items = [...c.inner.querySelectorAll(':scope > a.nav-item')].filter(a => a !== drag.anchor);
    const footer = c.inner.querySelector(':scope > .shared-cat-add');
    const before = items.find(a => { const r = a.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
    const ref = before || footer || null;
    if (drag.slot.parentElement !== c.inner || drag.slot.nextElementSibling !== ref) c.inner.insertBefore(drag.slot, ref);
  }
  function onDragEnd() { endDrag(true); }
  function onDragCancel() { endDrag(false); }
  function endDrag(commit) {
    if (!drag) return;
    const { anchor, ghost, slot, target } = drag;
    cancelAnimationFrame(drag.raf); clearTimeout(drag.expandTimer);
    window.removeEventListener('pointermove', onDragMove, true);
    window.removeEventListener('pointerup', onDragEnd, true);
    window.removeEventListener('pointercancel', onDragCancel, true);
    window.removeEventListener('keydown', onDragKey, true);
    window.removeEventListener('touchmove', blockScroll, { capture: true });
    window.removeEventListener('contextmenu', blockMenu, true);
    if (commit && target && slot.parentElement) {
      slot.replaceWith(anchor);
      saveLayout();
      const cid = anchor.dataset.customId;
      if (cid) { const list = readCustom(); const a = list.find(x => x.id === cid); if (a) { a.category = target; writeCustom(list); } }
      syncPins(); renderFavs();
    } else slot.remove();
    anchor.classList.remove('drag-origin');
    ghost.remove();
    nav.classList.remove('sorting');
    document.body.classList.remove('shared-sorting');
    drag = null;
    setTimeout(() => { suppressClick = false; }, 60);
  }

  // Right-click menu, for pages and for categories
  let ctxMenu = null, ctxFrom = null; // ctxFrom: the three dots that opened it
  function closeCtx() { if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; ctxFrom?.setAttribute('aria-expanded', 'false'); ctxFrom = null; } }
  document.addEventListener('pointerdown', e => { if (ctxMenu && !e.target.closest('.shared-ctx') && !ctxFrom?.contains(e.target)) closeCtx(); }, true);
  document.addEventListener('keydown', e => {
    if (!ctxMenu) return;
    if (e.key === 'Escape') { const from = ctxFrom; closeCtx(); from?.focus(); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = [...ctxMenu.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1) + all.length) % all.length]?.focus();
  });
  function openCtx(items, x, y, from = null) {
    closeCtx();
    ctxMenu = el('div', 'shared-ctx'); ctxMenu.setAttribute('role', 'menu');
    ctxMenu.append(...items.map(([icon, text, run, cls]) => {
      const b = el('button', cls || '', `<i class="ph ph-${icon}" aria-hidden="true"></i>`), word = el('span'); word.textContent = text;
      b.type = 'button'; b.setAttribute('role', 'menuitem'); b.disabled = !run; b.append(word); b.onclick = () => { closeCtx(); run(); }; return b;
    }));
    document.body.append(ctxMenu);
    ctxMenu.style.left = Math.max(8, Math.min(x, innerWidth - ctxMenu.offsetWidth - 8)) + 'px';
    ctxMenu.style.top = Math.max(8, Math.min(y, innerHeight - ctxMenu.offsetHeight - 8)) + 'px';
    ctxFrom = from; from?.setAttribute('aria-expanded', 'true');
    ctxMenu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
  }

  // ── Add / edit app modal ──
  const ICONS = ['globe-simple','house','cloud','folder-simple','database','desktop','terminal-window','code','game-controller','film-strip','music-notes','camera','chart-line-up','envelope-simple','chat-circle','calendar-blank','notebook','shield-check','lock-simple','gear','wrench','rocket-launch','lightning','cpu','wifi-high','bookmark-simple','star','heart','shopping-cart','newspaper','robot','lightbulb'];
  let modal = null;
  function normalizeUrl(raw) {
    let v = String(raw || '').trim();
    if (!v) return null;
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = (/^(localhost|\d{1,3}(\.\d{1,3}){3}|[^/]*\.local)(:|\/|$)/i.test(v) ? 'http://' : 'https://') + v;
    try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
  }
  /** Dialog with a backdrop, Escape and a focus trap. */
  function dialog(card) {
    const opener = document.activeElement, box = modal = el('div', 'sc-modal');
    box.append(el('div', 'sc-backdrop'), card);
    document.body.append(box);
    const close = () => {
      if (modal !== box) return;
      modal = null;
      document.removeEventListener('keydown', onKey, true);
      box.classList.add('closing');
      setTimeout(() => { box.remove(); try { opener?.focus?.(); } catch {} }, reduceMotion ? 0 : 200);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'Tab') {
        const f = [...box.querySelectorAll('input,select,button:not([hidden])')].filter(n => !n.disabled && n.offsetParent !== null);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    box.querySelector('.sc-backdrop').onclick = close;
    box.querySelectorAll('.sc-x,[data-act=cancel]').forEach(b => { b.onclick = close; });
    requestAnimationFrame(() => { box.classList.add('open'); box.querySelector('input')?.focus(); });
    return close;
  }
  function openAppModal({ category = 'custom', edit = null } = {}) {
    if (modal) return;
    let icon = edit ? edit.icon : 'globe-simple';
    const cats = groups.map(g => `<option value="${g.id}"${g.id === (edit ? edit.category : category) ? ' selected' : ''}>${escHtml(g.name)}</option>`).join('');
    const wrap = el('div', '', `
      <form class="sc-card" role="dialog" aria-modal="true" aria-labelledby="sc-title" novalidate>
        <header class="sc-head">
          <div class="sc-preview" aria-hidden="true"><i class="ph ph-${icon}"></i></div>
          <div class="sc-heading"><h2 id="sc-title">${edit ? 'Edit app' : 'Add an app'}</h2><p>${edit ? 'Change how this link looks and where it lives.' : 'Pin any site or service to your sidebar. Press and hold an item later to drag it between categories.'}</p></div>
          <button type="button" class="sc-x" aria-label="Close"><i class="ph ph-x"></i></button>
        </header>
        <div class="sc-body">
          <label class="sc-field"><span>Name</span><input name="name" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Home Assistant" value="${edit ? escHtml(edit.name) : ''}"></label>
          <label class="sc-field"><span>Address</span><input name="url" autocomplete="off" spellcheck="false" inputmode="url" placeholder="my-server.local:8123 or https://example.com" value="${edit ? escHtml(edit.url) : ''}"><em class="sc-err" hidden></em></label>
          <div class="sc-field"><span>Icon</span><div class="sc-icons" role="radiogroup" aria-label="Icon">${ICONS.map(n => `<button type="button" role="radio" data-icon="${n}" aria-checked="${n === icon}" title="${n.replace(/-/g, ' ')}"><i class="ph ph-${n}"></i></button>`).join('')}</div></div>
          <div class="sc-row">
            <label class="sc-field sc-grow"><span>Category</span><span class="sc-select"><select name="category">${cats}</select><i class="ph ph-caret-down"></i></span></label>
            <label class="sc-switch"><input type="checkbox" name="newTab" ${!edit || edit.newTab !== false ? 'checked' : ''}><span class="sc-track"><i></i></span><span>Open in new tab</span></label>
          </div>
        </div>
        <footer class="sc-foot">
          ${edit ? '<button type="button" class="sc-btn danger" data-act="remove"><i class="ph ph-trash"></i>Remove</button>' : ''}
          <span class="sc-spacer"></span>
          <button type="button" class="sc-btn ghost" data-act="cancel">Cancel</button>
          <button type="submit" class="sc-btn primary">${edit ? 'Save changes' : 'Add app'}</button>
        </footer>
      </form>`);
    const form = wrap.querySelector('form'), close = dialog(form), preview = modal.querySelector('.sc-preview i');
    const err = modal.querySelector('.sc-err');
    modal.querySelectorAll('.sc-icons button').forEach(b => b.onclick = () => {
      icon = b.dataset.icon;
      modal.querySelectorAll('.sc-icons button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      preview.className = 'ph ph-' + icon;
      preview.parentElement.classList.remove('pop'); void preview.parentElement.offsetWidth; preview.parentElement.classList.add('pop');
    });
    form.url.addEventListener('input', () => { err.hidden = true; form.url.classList.remove('bad'); });
    const removeBtn = modal.querySelector('[data-act=remove]');
    if (removeBtn) removeBtn.onclick = () => {
      writeCustom(readCustom().filter(x => x.id !== edit.id));
      nav.querySelector(`a[data-custom-id="${edit.id}"]`)?.remove(); catalog.delete('custom:' + edit.id); syncPins(); renderFavs(); saveLayout(); close();
    };
    form.addEventListener('submit', e => {
      e.preventDefault();
      const name = form.name.value.trim(), url = normalizeUrl(form.url.value);
      if (!name) { form.name.focus(); form.name.classList.add('bad'); setTimeout(() => form.name.classList.remove('bad'), 900); return; }
      if (!url) { err.textContent = 'Enter a valid address, like my-server.local:8123 or https://example.com'; err.hidden = false; form.url.classList.add('bad'); form.url.focus(); return; }
      const list = readCustom();
      const rec = { id: edit ? edit.id : 'c' + Date.now().toString(36), name, url, icon, category: form.category.value, newTab: form.newTab.checked };
      if (edit) list[list.findIndex(x => x.id === edit.id)] = rec; else list.push(rec);
      writeCustom(list);
      // Rebuild just this item in place so nothing else on the page reloads
      const entry = { id: 'custom:' + rec.id, customId: rec.id, custom: true, name, url, icon, newTab: rec.newTab };
      const fresh = makeLink(entry);
      const old = nav.querySelector(`a[data-custom-id="${rec.id}"]`);
      const c = categoryControls.get(rec.category);
      if (old && c && old.parentElement === c.inner) old.replaceWith(fresh);
      else { old?.remove(); if (c) { c.inner.insertBefore(fresh, c.inner.querySelector(':scope > .shared-cat-add')); apply(rec.category, true); } }
      catalog.set(entry.id, entry); syncPins(); renderFavs();
      saveLayout(); close();
    });
  }
  // ── Favorites: a page is either here or in its category, never both ──
  const PIN_KEY = 'maximus_nav_pins_v1', SEED_KEY = 'maximus_nav_pins_seeded_v1', STARTERS = ['dashboard', 'terminal', 'files'];
  const readJson = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch { return d; } };
  const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const catalog = new Map(groups.filter(g => g.id !== 'downloads').flatMap(g => g.entries).map(e => [e.id, e]));
  const readPins = () => { const v = readJson(PIN_KEY, []); return Array.isArray(v) ? v.map(id => (id === 'settings' ? 'dashboard-settings' : id)).filter(id => catalog.has(id)) : []; };
  function seedPins() {
    if (readJson(SEED_KEY, false)) return;
    writeJson(PIN_KEY, [...new Set([...readPins(), ...STARTERS])].filter(id => catalog.has(id))); writeJson(SEED_KEY, true);
  }
  const listed = id => nav.querySelector(`a.nav-item[data-shared-app="${CSS.escape(id)}"]`);
  const homeOf = id => categoryControls.get(listed(id)?.closest('.shared-nav-category')?.dataset.category);
  // Pages taken out of the panel. Search still finds them, and "Choose favorites" and "Reset sidebar layout" bring them back.
  const GONE_KEY = 'maximus_nav_removed_v1', BASICS = ['dashboard', 'chat', 'terminal', 'files', 'server-desktop', 'dashboard-settings', 'updates', 'users', 'tailscale'];
  const readGone = () => { const v = readJson(GONE_KEY, []); return Array.isArray(v) ? v.filter(id => catalog.has(id) && !BASICS.includes(id)) : []; };
  const pagesIn = c => { const gone = readGone(); return [...c.inner.querySelectorAll(':scope > a.nav-item[data-shared-app]')].filter(a => !gone.includes(a.dataset.sharedApp)); };
  // Every category keeps at least one page. Custom Apps may run empty: it still offers "Add app".
  const isLast = id => { const c = homeOf(id); return !!c && c.section.dataset.category !== 'custom' && pagesIn(c).filter(a => !a.hidden).length < 2; };
  /** Hides pinned pages in their categories, and gives a category its last page back if all of them were pinned. */
  function syncPins() {
    const gone = readGone(), pins = readPins().filter(id => !gone.includes(id));
    for (const [id, c] of categoryControls) {
      if (id === 'favorites' || id.startsWith('local')) continue;
      const pages = pagesIn(c), all = [...c.inner.querySelectorAll(':scope > a.nav-item[data-shared-app]')], fewer = pages.length < all.length;
      if (id !== 'custom' && !fewer && pages.length && pages.every(a => pins.includes(a.dataset.sharedApp))) pins.splice(pins.indexOf(pages[pages.length - 1].dataset.sharedApp), 1);
      for (const a of all) a.hidden = !pages.includes(a) || pins.includes(a.dataset.sharedApp);
      c.section.hidden = id !== 'custom' && fewer && all.every(a => a.hidden); // everything in it was taken out
    }
    writeJson(PIN_KEY, pins);
  }
  let favInner = null;
  const favRows = () => [...favInner.querySelectorAll(':scope > .fav-row')];
  function renderFavs() {
    if (!favInner) return;
    favInner.replaceChildren(...readPins().map(id => {
      const row = el('div', 'fav-row'), a = makeLink(catalog.get(id), true);
      a.addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
      row.dataset.fav = id; row.append(a);
      sortable(row, row, favRows, { done: () => writeJson(PIN_KEY, favRows().map(r => r.dataset.fav)) });
      return row;
    }));
    const add = el('button', 'shared-cat-add', '<i class="ph ph-star" aria-hidden="true"></i><span>Choose favorites</span>'); add.type = 'button'; add.onclick = openFavorites;
    favInner.append(add);
  }
  /** Where a page is on screen now: its favorite row, its place in an open category, or the closed category itself. */
  const spot = id => {
    const c = homeOf(id), node = favInner.querySelector(`[data-fav="${CSS.escape(id)}"]`) || (c?.section.classList.contains('expanded') ? listed(id) : c?.button);
    return node?.offsetParent ? node.getBoundingClientRect() : null;
  };
  function setFav(id, on) {
    if (on && isLast(id)) { note(`${homeOf(id).name} keeps at least one page.`, homeOf(id).button); return false; }
    const from = spot(id), old = favInner.querySelector(`[data-fav="${CSS.escape(id)}"]`), pins = readPins().filter(x => x !== id);
    writeJson(PIN_KEY, on ? [...pins, id] : pins);
    syncPins();
    const fold = (row, out) => row.animate([{ height: row.offsetHeight + 'px', opacity: 1 }, { height: 0, opacity: 0 }], { duration: 300, easing: EASE, direction: out ? 'normal' : 'reverse' });
    if (on || !old || reduceMotion) { renderFavs(); apply('favorites', true); const row = favInner.querySelector(`[data-fav="${CSS.escape(id)}"]`); if (on && row && !reduceMotion) { fly(id, from, row.getBoundingClientRect()); fold(row, false); } }
    else {
      const c = homeOf(id); delete old.dataset.fav;
      const to = spot(id); if (to && to.top > from.top) to.y -= old.offsetHeight; // everything below closes the gap
      fold(old, true).finished.finally(renderFavs);
      fly(id, from, to).then(() => c?.button.animate([{ backgroundColor: 'rgba(128,128,128,.28)' }, { backgroundColor: 'transparent' }], { duration: 600 }));
    }
    window.dispatchEvent(new Event('maximus-favorites'));
    return true;
  }
  function setGone(id, on) {
    const near = spot(id), name = catalog.get(id).name;
    writeJson(GONE_KEY, on ? [...readGone(), id] : readGone().filter(x => x !== id));
    syncPins(); renderFavs(); syncResetButton();
    window.dispatchEvent(new Event('maximus-favorites'));
    if (on) { if (near) note(`${name} is out of the panel. Choose favorites brings it back.`, { getBoundingClientRect: () => near }); }
    else { const c = homeOf(id); if (c) { save(c.section.dataset.category, true); flash(listed(id)); } }
  }
  const flash = node => { node?.scrollIntoView({ block: 'nearest' }); if (!reduceMotion) node?.animate([{ backgroundColor: 'rgba(128,128,128,.32)' }, { backgroundColor: 'transparent' }], { duration: 900 }); };
  /** Puts a page into a category, also when it was a favorite. */
  function moveTo(id, cat) {
    const c = categoryControls.get(cat), a = listed(id), cid = a.dataset.customId;
    c.inner.insertBefore(a, c.inner.querySelector(':scope > .shared-cat-add'));
    if (cid) { const list = readCustom(), app = list.find(x => x.id === cid); if (app) { app.category = cat; writeCustom(list); } }
    save(cat, true); saveLayout();
    if (readPins().includes(id)) setFav(id, false); else { syncPins(); renderFavs(); }
    flash(a);
  }
  function pageMenu(entry, open) {
    const id = entry.id, pinned = readPins().includes(id), last = !pinned && isLast(id), app = entry.custom && readCustom().find(x => x.id === entry.customId);
    if (readGone().includes(id)) return [['eye', 'Put back in the left panel', () => setGone(id, false)]];
    const home = homeOf(id)?.section.dataset.category;
    const places = () => open([['caret-left', 'Move to category', () => open(pageMenu(entry, open))], ...[...categoryControls].filter(([cat]) => cat !== 'favorites' && !cat.startsWith('local') && listed(id))
      .map(([cat, c]) => [cat === home && !pinned ? 'check' : c.icon, c.name, (cat !== home || pinned) && (() => moveTo(id, cat))])]);
    return [
      [pinned ? 'star-half' : 'star', pinned ? 'Remove from Favorites' : last ? `Last page in ${homeOf(id).name}` : 'Add to Favorites', !last && (() => setFav(id, !pinned))],
      ['folder-simple', 'Move to category', places],
      ...(app ? [['pencil-simple', 'Edit', () => openAppModal({ edit: app })], ['trash', 'Remove', () => {
        writeCustom(readCustom().filter(x => x.id !== app.id)); listed(id)?.remove(); catalog.delete(id); syncPins(); renderFavs(); saveLayout();
      }, 'danger']] : BASICS.includes(id) ? [['lock-simple', 'Always in the left panel', null]] : [['trash', 'Remove from the left panel', () => setGone(id, true), 'danger']]),
    ];
  }
  /** A copy of the row arcs from one place to the other. */
  async function fly(id, from, to) {
    if (!from || !to || reduceMotion) return;
    const ghost = makeLink(catalog.get(id), true); ghost.removeAttribute('href'); ghost.classList.add('shared-drag-ghost'); ghost.classList.remove('active');
    Object.assign(ghost.style, { left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', animation: 'none' });
    document.body.append(ghost);
    const x = to.left - from.left, y = to.top - from.top;
    await ghost.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${x / 2 + 22}px,${y / 2}px) scale(1.04)`, opacity: 1, offset: .5 }, { transform: `translate(${x}px,${y}px) scale(.8)`, opacity: 0 }], { duration: 480, easing: 'cubic-bezier(.45,0,.2,1)' }).finished.catch(() => {});
    ghost.remove();
  }
  function note(text, near) {
    document.querySelector('.shared-note')?.remove();
    const n = el('div', 'shared-note'), r = near.getBoundingClientRect(); n.setAttribute('role', 'status'); n.textContent = text;
    n.style.left = Math.max(8, r.left + 6) + 'px'; n.style.top = r.bottom + 4 + 'px'; document.body.append(n);
    if (!reduceMotion) near.animate([{ transform: 'none' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], { duration: 260 });
    setTimeout(() => n.remove(), 2600);
  }
  /** Favorites on top, every other page below by category, with search. Used by the dialog and the welcome steps. */
  function mountPicker(host) {
    host.classList.add('fp');
    host.innerHTML = '<div class="fp-now" aria-label="Your favorites"></div><label class="fp-search"><i class="ph ph-magnifying-glass" aria-hidden="true"></i><input type="search" placeholder="Search pages" aria-label="Search pages" autocomplete="off" spellcheck="false"></label><div class="fp-list"></div><p class="fp-say" role="status"></p>';
    const [now, , list, say] = host.children, box = host.querySelector('input');
    const item = (id, on) => {
      const e = catalog.get(id), b = el('button', 'fp-item'), last = !on && isLast(id); b.type = 'button'; b.dataset.id = id;
      const mark = el(e.logo ? 'img' : 'i', e.logo ? 'nav-mark' : 'ph ph-' + (e.icon || 'app-window')); if (e.logo) { mark.src = e.logo; mark.alt = ''; }
      const word = el('span'); word.textContent = e.name;
      b.append(mark, word, el('i', `ph ph-${last ? 'lock-simple' : on ? 'minus' : 'plus'} fp-act`));
      b.setAttribute('aria-label', on ? `Remove ${e.name} from favorites` : `Add ${e.name} to favorites`);
      b.classList.toggle('last', last);
      b.onclick = () => {
        say.textContent = '';
        if (last) { say.textContent = `${homeOf(id).name} keeps at least one page, so ${e.name} stays there.`; return; }
        const was = new Map([...host.querySelectorAll('.fp-item')].map(n => [n.dataset.id, n.getBoundingClientRect()]));
        setFav(id, !on); draw();
        if (!reduceMotion) for (const n of host.querySelectorAll('.fp-item')) {
          const a = was.get(n.dataset.id), z = n.getBoundingClientRect(); if (!a || (Math.abs(a.left - z.left) < 1 && Math.abs(a.top - z.top) < 1)) continue;
          const me = n.dataset.id === id; if (me) n.style.zIndex = 2;
          n.animate([{ transform: `translate(${a.left - z.left}px,${a.top - z.top}px)` }, ...(me ? [{ transform: `translate(${(a.left - z.left) / 2}px,${(a.top - z.top) / 2}px) scale(1.08)` }] : []), { transform: 'none' }], { duration: me ? 460 : 320, easing: EASE }).finished.then(() => { n.style.zIndex = ''; }, () => {});
        }
        host.querySelector(`.fp-item[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      };
      return b;
    };
    function draw() {
      const pins = readPins(), q = box.value.trim().toLowerCase();
      now.replaceChildren(...pins.map(id => item(id, true)));
      if (!pins.length) now.append(el('p', 'fp-none', 'No favorites yet. Press + on a page below.'));
      list.replaceChildren(...catSections().flatMap(s => {
        const c = categoryControls.get(s.dataset.category), ids = pagesIn(c).map(a => a.dataset.sharedApp).filter(id => catalog.has(id) && !pins.includes(id) && (!q || `${window.MaximusLanguage?.translate?.(catalog.get(id).name) || ''} ${catalog.get(id).name}`.toLowerCase().includes(q)));
        if (!ids.length) return [];
        const head = el('h3'); head.textContent = c.name; const grid = el('div', 'fp-grid'); grid.append(...ids.map(id => item(id, false))); return [head, grid];
      }));
      const out = readGone().filter(id => !q || catalog.get(id).name.toLowerCase().includes(q));
      if (out.length) {
        const head = el('h3'); head.textContent = 'Removed from the left panel'; const grid = el('div', 'fp-grid');
        grid.append(...out.map(id => { const b = item(id, false); b.classList.remove('last'); b.lastChild.className = 'ph ph-arrow-u-up-left fp-act'; b.setAttribute('aria-label', `Put ${catalog.get(id).name} back in the left panel`); b.onclick = () => { setGone(id, false); draw(); }; return b; }));
        list.append(head, grid);
      }
      if (!list.children.length) list.append(el('p', 'fp-none', 'No page with that name.'));
    }
    box.addEventListener('input', draw);
    draw();
  }
  function openFavorites() {
    if (modal) return;
    const card = el('div', 'sc-card', `<header class="sc-head"><div class="sc-heading"><h2 id="fp-title">Your favorites</h2><p>They stay at the top of the menu. Drag them in the menu to change their order. Minus puts a page back.</p></div><button type="button" class="sc-x" aria-label="Close"><i class="ph ph-x"></i></button></header><div class="sc-body"><div></div></div><footer class="sc-foot"><span class="sc-spacer"></span><button type="button" class="sc-btn primary" data-act="cancel">Done</button></footer>`);
    card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-labelledby', 'fp-title');
    mountPicker(card.querySelector('.sc-body > div'));
    dialog(card);
  }
  window.maximusFavorites = { mount: mountPicker, open: openFavorites, reset: () => resetBtn.click() };
  const favSection = category('favorites', 'Favorites', 'star', [], true);
  favInner = favSection.querySelector('.shared-category-inner');
  nav.append(favSection);
  nav.addEventListener('contextmenu', e => {
    if (drag) return;
    const a = e.target.closest('a.nav-item[data-shared-app],a.nav-item[data-fav-app]'), entry = a && catalog.get(a.dataset.sharedApp || a.dataset.favApp);
    const head = e.target.closest('.shared-category-toggle')?.parentElement;
    const r = e.target.getBoundingClientRect(), x = e.clientX || r.left + 20, y = e.clientY || r.bottom; // opened from the keyboard: no pointer position
    let items = null;
    if (entry) {
      items = pageMenu(entry, list => openCtx(list, x, y));
    } else if (head && nav.contains(head) && categoryControls.has(head.dataset.category)) {
      if (head.dataset.category === 'favorites') items = [['star', 'Choose favorites', openFavorites]];
      else if (!head.dataset.category.startsWith('local')) items = catMenu(head);
    }
    if (!items) return;
    e.preventDefault(); openCtx(items, x, y);
  });
  // The three dots. Caught on the way down, so neither the link under them nor a page's own click code runs.
  nav.addEventListener('click', e => {
    const dots = e.target.closest('.nav-more'); if (!dots) return;
    e.preventDefault(); e.stopPropagation();
    if (suppressClick) return;
    if (ctxFrom === dots) { closeCtx(); return; }
    const a = dots.closest('a'), entry = catalog.get(a.dataset.sharedApp || a.dataset.favApp), r = dots.getBoundingClientRect();
    if (entry) { const open = list => openCtx(list, r.left, r.bottom + 4, dots); open(pageMenu(entry, open)); }
  }, true);
  for(const group of groups)nav.append(category(group.id,group.name,group.icon,group.entries.map(e=>makeLink(e)),group.entries.some(e=>active(e)&&!readPins().includes(e.id)),true));
  for(const section of catSections())sortable(section,section.querySelector('.shared-category-toggle'),catSections,{
    start(){const id=section.dataset.category;section.dataset.was=section.classList.contains('expanded')?'1':'';apply(id,false);},
    done(){
      const list=catSections(),i=list.indexOf(section),id=section.dataset.category;
      if(list[i+1]&&isTop(list[i+1]))setTop(section,true);else if(list[i-1]&&!isTop(list[i-1]))setTop(section,false);
      if(section.dataset.was)apply(id,true);saveLayout();
    },
  });
  applyLayout();
  seedPins();
  syncPins();
  renderFavs();
  resetBtn=el('button','shared-reset','<i class="ph ph-arrow-counter-clockwise"></i><span>Reset sidebar layout</span>');resetBtn.type='button';
  resetBtn.onclick=()=>{try{localStorage.removeItem(LAYOUT_KEY);localStorage.removeItem(GONE_KEY);}catch{}location.reload();};
  // Search: skeleton rows while typing, then the matches in place of the categories.
  const search=el('div','shared-search','<i class="ph ph-magnifying-glass" aria-hidden="true"></i><input type="search" placeholder="Search" aria-label="Search apps and pages" autocomplete="off" spellcheck="false"><button type="button" class="shared-search-clear" aria-label="Clear search" hidden><i class="ph ph-x" aria-hidden="true"></i></button>');
  const field=search.querySelector('input'),clear=search.querySelector('button'),results=el('div','shared-search-results');results.setAttribute('aria-live','polite');nav.append(results);
  let searchTimer=null,picked=0;
  const groupName=entry=>groups.find(g=>g.entries.some(e=>e.id===entry.id))?.name||'Custom Apps';
  function matches(query) {
    const words=query.toLowerCase().split(/\s+/);
    const named=e=>`${window.MaximusLanguage?.translate?.(e.name)||''} ${e.name}`.trim().toLowerCase();
    const rank=e=>named(e).startsWith(words[0])||e.name.toLowerCase().startsWith(words[0])?0:named(e).includes(words[0])?1:2;
    // Name: anywhere. Description and category: word starts only, and only from 3 letters, or "ma" lists all of "Main".
    const hit=(e,w)=>named(e).includes(w)||(w.length>2&&[e.description,groupName(e)].join(' ').toLowerCase().split(/[^a-z0-9]+/).some(part=>part.startsWith(w)));
    return [...catalog.values(),...downloads].filter(e=>words.every(w=>hit(e,w))).sort((a,b)=>rank(a)-rank(b));
  }
  const rows=()=>[...results.querySelectorAll('a.nav-item')];
  function pick(index) { const all=rows();picked=Math.max(0,Math.min(index,all.length-1));all.forEach((a,i)=>a.classList.toggle('picked',i===picked));all[picked]?.scrollIntoView({block:'nearest'}); }
  function showMatches(found,query) {
    if(!found.length){const none=el('p','shared-search-none');none.textContent='Nothing matches "'+query+'"';results.replaceChildren(none);return;}
    results.replaceChildren(...found.map((entry,i)=>{const a=makeLink(entry,true),where=el('small','shared-search-where');where.textContent=groupName(entry);a.style.setProperty('--i',Math.min(i,8));a.append(where);return a;}));
    pick(0);
  }
  field.addEventListener('input',()=>{
    clearTimeout(searchTimer);const query=field.value.trim();clear.hidden=!field.value;nav.classList.toggle('searching',!!query);
    if(!query){results.replaceChildren();return;}
    const found=matches(query);
    results.replaceChildren(...Array.from({length:Math.max(1,Math.min(found.length,6))},()=>el('div','shared-skel','<i></i><b></b>')));
    searchTimer=setTimeout(()=>showMatches(found,query),260);
  });
  clear.onclick=()=>{field.value='';field.dispatchEvent(new Event('input'));field.focus();};
  field.addEventListener('keydown',e=>{
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();pick(picked+(e.key==='ArrowDown'?1:-1));}
    else if(e.key==='Enter'){e.preventDefault();rows()[picked]?.click();}
    else if(e.key==='Escape'&&field.value){e.preventDefault();e.stopPropagation();field.value='';field.dispatchEvent(new Event('input'));}
  });
  // Preserve obsolete aliases in the DOM for existing ID-based code, but do not show duplicate links.
  const managedPaths=new Set(groups.flatMap(group=>group.entries).filter(entry=>new URL(entry.url,location.href).origin===location.origin).map(entry=>new URL(entry.url,location.href).pathname));
  const pageTools=[];
  for(const anchor of originalLinks)if(!used.has(anchor)){if(/your_lan_ip/i.test(anchor.getAttribute('href'))){anchor.hidden=true;anchor.dataset.sharedLegacy='true';continue;}const url=new URL(anchor.href,location.href);const known=(url.origin===location.origin && managedPaths.has(url.pathname))||/^(opencode|max agents)/i.test(anchor.textContent.trim());if(known){anchor.hidden=true;anchor.dataset.sharedLegacy='true';}else pageTools.push(anchor);}
  nav.append(resetBtn);syncResetButton();
  if(pageTools.length)nav.append(category('local-tools','Page Tools','sliders',pageTools,true));
  // Preserve special controls (Chats, drive browsing) below.
  for(const label of [...sidebar.querySelectorAll('.nav-section-label')]){
    const title=label.textContent.trim();
    if(['Drives','Chats'].includes(title)){
      const nodes=[];let next=label.nextElementSibling;
      while(next && !next.classList.contains('nav-section-label') && !(next.matches('a.nav-item'))){const after=next.nextElementSibling;nodes.push(next);next=after;}
      if(nodes.length){const section=category('local-'+title.toLowerCase().replace(/\s+/g,'-'),title,title==='Drives'?'hard-drives':'chat',nodes,true);label.remove();nav.append(section);continue;}
    }
    label.hidden=true;
  }
  const brand=sidebar.querySelector('.sidebar-logo,.brand,.side-head,.side-header');
  const localAction=sidebar.querySelector('#new-chat-btn');
  if(localAction && localAction.parentElement===sidebar)localAction.after(nav);else if(brand)brand.after(nav);else sidebar.prepend(nav);
  // Empty legacy wrappers stay mounted for scripts that still reference their IDs.
  // The same name plate on every page.
  if(brand)brand.classList.add('shared-brand');if(brand&&!brand.querySelector('.shared-wordmark')){const mark=el('img','shared-wordmark');mark.width=978;mark.height=277;mark.src='/logo.svg';mark.alt='Maximus Core';brand.replaceChildren(mark);}
  if(brand)brand.after(search);else sidebar.prepend(search);
  // Ctrl+K opens a bigger search in the middle of the screen (search.js). Not where the keys belong to the screen itself.
  if(!['/terminal','/server-desktop'].includes(location.pathname)){
    window.MaximusNav={find:matches,favorites:()=>readPins().map(id=>catalog.get(id)),group:entry=>groupName(entry),allowed:url=>mayOpen(me,url)};
    document.head.append(Object.assign(document.createElement('script'),{src:'/search.js'}));
  }
  // Who is signed in, at the bottom. Pressing it unfolds their own small menu.
  const account=el('div','shared-account'),accountMenu=el('div','shared-account-menu'),accountItems=el('div'),accountButton=el('button','shared-account-me');
  accountButton.type='button';accountMenu.id='shared-account-menu';accountMenu.inert=true;accountButton.setAttribute('aria-controls',accountMenu.id);accountButton.setAttribute('aria-expanded','false');
  for(const [href,glyph,label] of [['/users','user-circle','Your profile'],['/settings','gear-six','Dashboard Settings'],['/logout','sign-out','Sign out']]){
    const item=el('a','',`<i class="ph ph-${glyph}" aria-hidden="true"></i>`),text=el('span');text.textContent=label;item.href=href;item.append(text);
    if(location.pathname===href)item.setAttribute('aria-current','page');
    accountItems.append(item);
  }
  accountMenu.append(accountItems);account.append(accountMenu,accountButton);
  const openAccount=on=>{account.classList.toggle('open',on);accountMenu.inert=!on;accountButton.setAttribute('aria-expanded',String(on));};
  accountButton.onclick=()=>openAccount(accountMenu.inert);
  document.addEventListener('pointerdown',e=>{if(!account.contains(e.target))openAccount(false);});
  account.addEventListener('keydown',e=>{if(e.key==='Escape'&&!accountMenu.inert){e.stopPropagation();openAccount(false);accountButton.focus();}});
  // Known from last time: there at once, in its final size. It only slides in when it was not known yet.
  account.hidden=!me.id||!window.People;let drawn='';
  const drawAccount=()=>{
    if(!me.id||!window.People)return;
    if(account.hidden){account.classList.add('arrives');account.hidden=false;}
    const now=JSON.stringify([me.name,me.owner,me.picture,me.color,me.icon]);if(now===drawn)return;drawn=now;
    const face=el('span','shared-account-face'),words=el('span','shared-account-words'),name=el('b'),role=el('small');name.dataset.own='';name.textContent=me.name;role.textContent=me.owner?'Owner':'Member';words.append(name,role);
    face.append(People.avatar(me,38));accountButton.replaceChildren(face,words,el('i','ph ph-caret-up'));
  };
  sidebar.append(account);
  if(window.People)drawAccount();else document.head.append(Object.assign(document.createElement('script'),{src:'/people.js',onload:drawAccount}));
  window.addEventListener('maximus-me',e=>{Object.assign(me,e.detail);drawAccount();});
  const scroll=sidebar.querySelector('.nav-scroll');if(scroll)scroll.classList.add('shared-local-scroll');
  const updateCurrent=()=>{for(const group of groups)for(const entry of group.entries){const on=active(entry);for(const a of nav.querySelectorAll('[data-shared-app="'+entry.id+'"],[data-fav-app="'+entry.id+'"]')){a.classList.toggle('active',on);if(on)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}}};
  window.addEventListener('hashchange',updateCurrent);window.addEventListener('popstate',updateCurrent);document.addEventListener('click',event=>{if(event.target.closest('#apps-tab,#terminal-apps-tab'))requestAnimationFrame(updateCurrent);});
  window.addEventListener('storage',event=>{if(event.key===PIN_KEY||event.key===GONE_KEY){syncPins();renderFavs();syncResetButton();}if(event.key!==key)return;try{state=JSON.parse(event.newValue||'{}');for(const [id]of categoryControls)if(typeof state[id]==='boolean')apply(id,state[id]);}catch{}});
  // On a computer the logo closes the panel, and the button that opens it is only there while the panel is closed.
  const drawer=sidebar.id==='shared-workspace-sidebar';
  const isOpen=()=>drawer?sidebar.classList.contains('open'):innerWidth<=900?sidebar.classList.contains('mobile-open')||sidebar.classList.contains('open'):!sidebar.classList.contains('collapsed');
  let toggle=drawer?document.querySelector('.shared-workspace-launcher'):document.getElementById('sidebar-toggle')||document.getElementById('sidebar-toggle-btn')||document.getElementById('menu-btn');
  if(!toggle){ // a page without a button of its own
    const NAV='maximus_nav_collapsed',overlay=el('div');overlay.id='nav-overlay';document.body.append(overlay);
    const phone=open=>{sidebar.classList.toggle('mobile-open',open);overlay.classList.toggle('visible',open);};
    toggle=el('button','shared-workspace-launcher','<i class="ph ph-list" aria-hidden="true"></i>');toggle.type='button';toggle.id='sidebar-toggle';
    toggle.onclick=()=>{if(innerWidth<=900)return phone(!isOpen());const shut=sidebar.classList.toggle('collapsed');try{localStorage.setItem(NAV,shut?'1':'0');}catch{}};
    overlay.onclick=()=>phone(false);
    try{if(localStorage.getItem(NAV)==='1')sidebar.classList.add('collapsed');}catch{}
    (document.querySelector('.topbar,header')||document.body).prepend(toggle);
  }
  // The dark cover goes right behind the panel: outside a wrapper with its own z-index it lay over the panel and took every press.
  const cover=document.getElementById('nav-overlay')||document.getElementById('sidebar-overlay');if(cover)sidebar.before(cover);
  toggle.classList.add('nav-burger');toggle.title='Open left side panel';toggle.setAttribute('aria-label','Open left side panel');
  toggle.style.setProperty('--nav-gap',(parseFloat(getComputedStyle(toggle.parentElement).columnGap)||0)+'px');
  const sync=()=>{const open=isOpen();toggle.setAttribute('aria-expanded',String(open));sidebar.inert=!open;};
  new MutationObserver(sync).observe(sidebar,{attributes:true,attributeFilter:['class']});sync();window.addEventListener('resize',sync);
  // Resting the mouse on the button for 1.5 seconds opens the panel until the mouse leaves it. A press on the logo, which lies where the button was, keeps it open.
  let wait=0,peek=false,calm=false,before=null,saved=[],since=0;
  const endPeek=()=>{
    if(!peek)return;peek=false;
    if(document.activeElement===field)return; // searching: keep it
    if(isOpen())toggle.click();before?.focus?.({preventScroll:true});
    for(const [key,was] of saved)try{was===null?localStorage.removeItem(key):localStorage.setItem(key,was);}catch{} // a look is not a choice
  };
  toggle.addEventListener('pointerenter',e=>{
    clearTimeout(wait);if(e.pointerType!=='mouse'||calm||isOpen())return;
    wait=setTimeout(()=>{if(isOpen())return;before=document.activeElement;
      try{saved=['maximus_nav_collapsed','maximus_nav_state_v2'].map(key=>[key,localStorage.getItem(key)]);}catch{}
      toggle.click();peek=true;since=performance.now();},1500);
  });
  toggle.addEventListener('pointerleave',()=>{clearTimeout(wait);calm=false;});
  toggle.addEventListener('click',()=>clearTimeout(wait));
  sidebar.addEventListener('pointerleave',endPeek);window.addEventListener('pagehide',endPeek);
  // A mouse that left while the panel was still sliding in never counted as being on it.
  document.addEventListener('pointermove',e=>{if(peek&&performance.now()-since>600&&!sidebar.contains(e.target))endPeek();});
  if(brand){
    brand.removeAttribute('href');brand.setAttribute('role','button');brand.tabIndex=0;brand.title='Close left side panel';brand.setAttribute('aria-label','Close left side panel');
    // Before the page's own handlers, so every page does the same and keeps its own memory of open or closed.
    const shut=e=>{if(e.type==='keydown'&&e.key!=='Enter'&&e.key!==' ')return;e.preventDefault();e.stopImmediatePropagation();
      if(peek){peek=false;return;}
      toggle.click();calm=true;setTimeout(()=>{calm=toggle.matches(':hover');},1000); // the button comes back under a mouse that did not move
    };
    brand.addEventListener('click',shut,true);brand.addEventListener('keydown',shut,true);
  }
})();

// Every signed-in page has the sidebar, so the "update available" banner comes with it.
document.head.appendChild(Object.assign(document.createElement('script'), { src: '/update-banner.js' }));
document.head.appendChild(Object.assign(document.createElement('script'), { src: '/scrollbar.js' }));
