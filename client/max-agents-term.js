/**
 * Max Agents project terminal — hover peek from the top-right button, click to
 * dock under the composer. Main tab is an OS shell in the selected working folder.
 */
const LS_EXTRAS = 'maxAgentsTermExtras';

function $(id) {
  return document.getElementById(id);
}

function fnv1a(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function shortFolder(cwd) {
  const p = String(cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (!p) return '~';
  const parts = p.split('/').filter(Boolean);
  return parts[parts.length - 1] || p;
}

function loadExtras() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_EXTRAS) || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function saveExtras(map) {
  try { localStorage.setItem(LS_EXTRAS, JSON.stringify(map)); } catch {}
}

function termTheme() {
  return {
    background: '#0a0a0a',
    foreground: '#c8c8c8',
    cursor: '#d8d8d8',
    cursorAccent: '#0a0a0a',
    selectionBackground: 'rgba(180,180,180,0.28)',
    black: '#1a1a1a',
    red: '#ef4444',
    green: '#22c55e',
    yellow: '#eab308',
    blue: '#60a5fa',
    magenta: '#c084fc',
    cyan: '#22d3ee',
    white: '#d4d4d4',
    brightBlack: '#525252',
    brightRed: '#f87171',
    brightGreen: '#4ade80',
    brightYellow: '#facc15',
    brightBlue: '#93c5fd',
    brightMagenta: '#d8b4fe',
    brightCyan: '#67e8f9',
    brightWhite: '#f5f5f5',
  };
}

function canHover() {
  try {
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  } catch {
    return true;
  }
}

export function wireAgentTerminal({ getCwd }) {
  const btn = $('term-btn');
  const panel = $('agent-term-panel');
  const host = $('agent-term-host');
  const tabsEl = $('agent-term-tabs');
  if (!btn || !panel || !host || !tabsEl) return { syncCwd() {} };

  const sessions = new Map();
  let tabs = [];
  let activeId = '';
  let cwd = '';
  let mode = 'closed'; // closed | peek | docked
  let peekTimer = 0;
  let renderer = null;
  let ignoreCloseUntil = 0;
  let resizeObs = null;

  function currentCwd() {
    return String(typeof getCwd === 'function' ? getCwd() : cwd || '').trim();
  }

  function osTermId(folder) {
    return `ma-os-${fnv1a(folder || '~')}`;
  }

  function extrasFor(folder) {
    const all = loadExtras();
    const list = Array.isArray(all[folder]) ? all[folder] : [];
    return list.filter((t) => t && t.id);
  }

  function persistExtras(folder, list) {
    const all = loadExtras();
    all[folder] = list;
    saveExtras(all);
  }

  function rebuildTabs() {
    const folder = currentCwd();
    cwd = folder;
    const osId = osTermId(folder);
    const extras = extrasFor(folder);
    tabs = [
      { id: osId, label: 'OS', cwd: folder, main: true },
      ...extras.map((t, i) => ({
        id: t.id,
        label: t.label || `Term ${i + 2}`,
        cwd: folder,
        main: false,
      })),
    ];
    if (!tabs.some((t) => t.id === activeId)) activeId = osId;
    renderTabs();
  }

  function renderTabs() {
    tabsEl.innerHTML = '';
    for (const t of tabs) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `agent-term-tab${t.id === activeId ? ' on' : ''}`;
      b.dataset.id = t.id;
      const name = document.createElement('span');
      name.className = 't';
      name.textContent = t.main ? `OS · ${shortFolder(t.cwd)}` : t.label;
      b.appendChild(name);
      if (!t.main) {
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'agent-term-x';
        x.title = 'Close';
        x.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
        x.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        });
        x.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          closeTab(t.id);
        });
        b.appendChild(x);
      }
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        switchTab(t.id);
      });
      tabsEl.appendChild(b);
    }
  }

  function ensureRenderer() {
    if (renderer) return renderer;
    const Terminal = window.Terminal;
    const FitNs = window.FitAddon;
    const FitCtor = FitNs?.FitAddon || FitNs;
    if (!Terminal || !FitCtor) return null;
    const term = new Terminal({
      theme: termTheme(),
      fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
      fontSize: window.innerWidth <= 600 ? 12 : 13,
      lineHeight: 1.05,
      cursorBlink: true,
      cursorStyle: 'block',
      scrollback: 2500,
      allowTransparency: false,
    });
    const fit = new FitCtor();
    term.loadAddon(fit);
    term.open(host);
    term.onData((data) => {
      const sess = sessions.get(activeId);
      if (sess?.ws?.readyState === 1) {
        sess.ws.send(JSON.stringify({ type: 'input', data }));
      }
    });
    renderer = { term, fit };
    try {
      resizeObs = new ResizeObserver(() => fitNow());
      resizeObs.observe(host);
    } catch {}
    return renderer;
  }

  function fitNow({ force = false } = {}) {
    if (!renderer || mode === 'closed') return;
    try { renderer.fit.fit(); } catch {}
    const sess = sessions.get(activeId);
    const cols = renderer.term.cols;
    const rows = renderer.term.rows;
    if (!sess || sess.ws?.readyState !== 1 || !cols || !rows) return;
    if (!force && sess.cols === cols && sess.rows === rows) return;
    sess.cols = cols;
    sess.rows = rows;
    sess.ws.send(JSON.stringify({ type: 'resize', cols, rows }));
  }

  function connect(tab) {
    if (!tab) return;
    const existing = sessions.get(tab.id);
    if (existing?.ws && (existing.ws.readyState === 0 || existing.ws.readyState === 1)) return;
    const folder = tab.cwd || currentCwd();
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = new URLSearchParams({
      id: tab.id,
      label: tab.main ? `OS · ${shortFolder(folder)}` : tab.label,
      cwd: folder || '',
    });
    const ws = new WebSocket(`${proto}//${location.host}/ws/terminal?${qs}`);
    const sess = { ws, tab, buf: existing?.buf || '', replayed: false, cols: 0, rows: 0 };
    sessions.set(tab.id, sess);
    ws.onmessage = (e) => {
      try {
        const m = JSON.parse(e.data);
        if (m.type !== 'output' || !m.data) return;
        if (m.replay) {
          if (sess.replayed) return;
          sess.replayed = true;
          sess.buf = m.data;
          if (tab.id === activeId && renderer) {
            try { renderer.term.reset(); } catch {}
            renderer.term.write(m.data);
          }
          return;
        }
        sess.buf = (sess.buf || '') + m.data;
        if (sess.buf.length > 120000) sess.buf = sess.buf.slice(-120000);
        if (tab.id === activeId && renderer) renderer.term.write(m.data);
      } catch {}
    };
    ws.onopen = () => {
      setTimeout(() => fitNow({ force: true }), mode === 'docked' ? 760 : 80);
    };
    ws.onclose = (e) => {
      if (e.code === 1008) {
        location.href = '/login';
        return;
      }
      const cur = sessions.get(tab.id);
      if (cur?.ws === ws) sessions.delete(tab.id);
      if (mode !== 'closed' && tab.id === activeId) {
        setTimeout(() => connect(tab), 1200);
      }
    };
  }

  function paintActive({ reset = false } = {}) {
    if (!renderer) return;
    const tab = tabs.find((t) => t.id === activeId) || tabs[0];
    if (!tab) return;
    const sess = sessions.get(tab.id);
    if (reset) {
      try { renderer.term.reset(); } catch {}
      if (sess?.buf) {
        try { renderer.term.write(sess.buf); } catch {}
      }
    }
    connect(tab);
    requestAnimationFrame(() => fitNow());
  }

  function switchTab(id) {
    if (!tabs.some((t) => t.id === id)) return;
    activeId = id;
    renderTabs();
    paintActive();
  }

  function closeTab(id) {
    const tab = tabs.find((t) => t.id === id);
    if (!tab || tab.main) return;
    const sess = sessions.get(id);
    try { sess?.ws?.close(); } catch {}
    sessions.delete(id);
    const folder = currentCwd();
    persistExtras(folder, extrasFor(folder).filter((t) => t.id !== id));
    rebuildTabs();
    paintActive();
  }

  function addTerminal() {
    const folder = currentCwd();
    const n = extrasFor(folder).length + 2;
    const tab = {
      id: `ma-x-${fnv1a(folder)}-${Date.now().toString(36)}`,
      label: `Term ${n}`,
    };
    persistExtras(folder, [...extrasFor(folder), tab]);
    rebuildTabs();
    switchTab(tab.id);
    if (mode === 'closed') dock();
  }

  function placePeek() {
    if (mode !== 'peek') return;
    const r = btn.getBoundingClientRect();
    const pad = 8;
    const w = panel.offsetWidth || 560;
    const h = panel.offsetHeight || 220;
    let left = r.right - w;
    left = Math.min(Math.max(pad, left), window.innerWidth - w - pad);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - pad) top = Math.max(pad, r.top - h - 6);
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  }

  function setBtnState() {
    btn.classList.toggle('open', mode === 'docked');
    btn.classList.toggle('peek', mode === 'peek');
    btn.setAttribute('aria-expanded', mode !== 'closed' ? 'true' : 'false');
    panel.setAttribute('aria-hidden', mode === 'closed' ? 'true' : 'false');
  }

  function openPeek() {
    if (mode === 'docked') return;
    rebuildTabs();
    const was = mode;
    mode = 'peek';
    panel.classList.remove('docked', 'popping');
    panel.classList.add('peek');
    setBtnState();
    ensureRenderer();
    if (was !== 'peek') paintActive({ reset: false });
    placePeek();
    requestAnimationFrame(() => {
      placePeek();
      fitNow();
    });
  }

  function closePeek() {
    if (mode !== 'peek') return;
    mode = 'closed';
    panel.classList.remove('peek', 'popping', 'docked');
    panel.style.left = '';
    panel.style.top = '';
    setBtnState();
  }

  function dock() {
    rebuildTabs();
    const was = mode;
    mode = 'docked';
    panel.classList.remove('peek', 'popping');
    panel.classList.add('docked');
    panel.style.left = '';
    panel.style.top = '';
    setBtnState();
    ensureRenderer();
    if (was === 'closed') paintActive({ reset: false });
    const after = () => fitNow({ force: false });
    requestAnimationFrame(after);
    setTimeout(() => fitNow({ force: true }), 760);
  }

  function undock() {
    if (mode !== 'docked') return;
    mode = 'closed';
    panel.classList.remove('docked', 'peek', 'popping');
    setBtnState();
  }

  function toggleDock() {
    if (mode === 'docked') undock();
    else dock();
  }

  btn.addEventListener('pointerenter', () => {
    if (!canHover()) return;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(openPeek, 70);
  });
  btn.addEventListener('pointerleave', () => {
    if (!canHover() || mode !== 'peek') return;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => {
      if (mode === 'peek') closePeek();
    }, 180);
  });
  panel.addEventListener('pointerenter', () => {
    clearTimeout(peekTimer);
  });
  panel.addEventListener('pointerleave', () => {
    if (!canHover() || mode !== 'peek') return;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(closePeek, 160);
  });
  panel.addEventListener('pointerdown', (ev) => {
    ev.stopPropagation();
    if (mode === 'peek' && Date.now() > ignoreCloseUntil) dock();
  });
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    ignoreCloseUntil = Date.now() + 400;
    toggleDock();
  });
  $('agent-term-add')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    addTerminal();
  });
  $('agent-term-close')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    undock();
  });

  window.addEventListener('resize', () => {
    if (mode === 'peek') placePeek();
    if (mode !== 'closed') fitNow();
  });

  function runCommand(cmd) {
    if (!cmd) return;
    rebuildTabs();
    if (mode === 'closed') dock();
    else paintActive({ reset: false });

    const folder = currentCwd();
    const osId = osTermId(folder);
    const tab = tabs.find((t) => t.id === osId) || tabs[0];
    if (!tab) return;
    if (activeId !== tab.id) {
      activeId = tab.id;
      renderTabs();
      paintActive({ reset: false });
    }

    const send = () => {
      const sess = sessions.get(activeId);
      if (sess?.ws?.readyState === 1) {
        sess.ws.send(JSON.stringify({ type: 'input', data: cmd + '\n' }));
        return true;
      }
      return false;
    };

    if (send()) return;
    connect(tab);
    let attempts = 0;
    const timer = setInterval(() => {
      attempts++;
      if (send() || attempts > 25) clearInterval(timer);
    }, 120);
  }

  return {
    syncCwd() {
      const next = currentCwd();
      if (next === cwd && tabs.length) return;
      const prevOs = tabs.find((t) => t.main)?.id;
      rebuildTabs();
      const os = tabs.find((t) => t.main);
      if (prevOs && os && prevOs !== os.id) {
        const old = sessions.get(prevOs);
        try { old?.ws?.close(); } catch {}
        sessions.delete(prevOs);
      }
      if (mode !== 'closed') paintActive({ reset: true });
    },
    placePeek,
    runCommand,
  };
}
