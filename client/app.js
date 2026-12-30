// ── DOM refs ──────────────────────────────────────────────────────────────────
const messagesEl       = document.getElementById('messages');
const inputEl          = document.getElementById('input');
const sendBtn          = document.getElementById('send-btn');
const typingEl         = document.getElementById('typing-indicator');
const briefingBtn      = document.getElementById('briefing-btn');
const googleBtn        = document.getElementById('google-btn');
const effortBtnMain    = document.getElementById('effort-btn-main');
const effortDropdown   = document.getElementById('effort-dropdown');
const effortLabel      = document.getElementById('effort-label');
const fileInput        = document.getElementById('file-input');
const filePreview      = document.getElementById('file-preview');
const fileNameEl       = document.getElementById('file-name');
const fileThumb        = document.getElementById('file-thumb');
const fileRemoveBtn    = document.getElementById('file-remove');
const imagePreviewOverlay = document.getElementById('image-preview-overlay');
const imagePreviewImg     = document.getElementById('image-preview-img');
const imagePreviewClose   = document.getElementById('image-preview-close');
const sidebar          = document.getElementById('sidebar');
const sidebarOverlay   = document.getElementById('sidebar-overlay');
const sidebarToggleBtn = document.getElementById('sidebar-toggle-btn');
const newChatBtn       = document.getElementById('new-chat-btn');
const convoList        = document.getElementById('convo-list');
const toolsBtn         = document.getElementById('tools-btn');
const toolsPopover     = document.getElementById('tools-popover');
const toolFileBtn      = document.getElementById('tool-file');
const toolUrlBtn       = document.getElementById('tool-url');
const toolBriefingBtn  = document.getElementById('tool-briefing');
const bgBlob           = document.getElementById('bg-blob');
const modeStatusBar    = document.getElementById('mode-status-bar');
const questionWidget   = document.getElementById('question-widget');
const modelBtn         = document.getElementById('model-btn');
const modelDropdown    = document.getElementById('model-dropdown');
const modelLabel       = document.getElementById('model-label');
const slashMenu        = document.getElementById('slash-menu');
const contextWidget    = document.getElementById('context-widget');
const ctxBar           = document.getElementById('ctx-bar');
const ctxLabel         = document.getElementById('ctx-label');
const ctxModelLabel    = document.getElementById('ctx-model-label');
const viewSlider       = document.getElementById('view-slider');
const viewChatBtn      = document.getElementById('view-chat-btn');
const viewPreviewBtn   = document.getElementById('view-preview-btn');
const previewFrame     = document.getElementById('preview-frame');
const previewEmpty     = document.getElementById('preview-empty');
const previewRefreshBtn = document.getElementById('preview-refresh-btn');
const previewOpenBtn   = document.getElementById('preview-open-btn');
const inputArea        = document.getElementById('input-area');

function updateContextWidget(used, limit, model) {
  if (!contextWidget) return;
  const pct = Math.min(used / limit, 1);
  const pctDisplay = Math.round(pct * 100);
  const usedK = used >= 1000 ? (used / 1000).toFixed(1) + 'k' : used;
  const limitK = limit >= 1000 ? (limit / 1000).toFixed(0) + 'k' : limit;
  ctxModelLabel.textContent = model;
  ctxBar.style.width = (pct * 100) + '%';
  ctxBar.className = pct >= 0.9 ? 'danger' : pct >= 0.7 ? 'warn' : '';
  ctxLabel.textContent = `${usedK} / ${limitK} (${pctDisplay}%)`;
  contextWidget.classList.remove('hidden');
}

// ── State ─────────────────────────────────────────────────────────────────────
let isLoading    = false;
let pendingFile  = null;
let pendingFileUrl = null;
let canvasMode   = false;
let thinkingMode = false;
let learningMode = false;
let planMode     = false;
let webSearchMode = true; // enabled by default

// ── Conversations (server-backed) ─────────────────────────────────────────────
let _conversations = [];
let _activeId = null;

function getActiveId() {
  const hash = location.hash.slice(1);
  if (hash && _conversations.find(c => c.id === hash)) return hash;
  return _activeId;
}
function setActiveId(id) {
  _activeId = id;
  history.replaceState(null, '', '#' + id);
}
async function fetchConversations() {
  try {
    const res = await fetch('/api/conversations');
    _conversations = await res.json();
  } catch { _conversations = []; }
}
async function createConversation(title = 'New chat') {
  const res = await fetch('/api/conversations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const { id } = await res.json();
  await fetchConversations();
  setActiveId(id);
  return id;
}
async function deleteConversation(id) {
  await fetch('/api/conversations/' + id, { method: 'DELETE' });
  await fetchConversations();
  if (getActiveId() === id) {
    if (_conversations.length) setActiveId(_conversations[0].id);
    else await createConversation();
  }
}

// ── Sidebar ───────────────────────────────────────────────────────────────────
function renderSidebar() {
  const activeId = getActiveId();
  const items = _conversations;

  convoList.innerHTML = '';

  const now = new Date();
  const groups = { 'Today': [], 'Yesterday': [], 'Past 7 Days': [], 'Older': [] };

  items.forEach(c => {
    const d = new Date(c.updated_at);
    const diffDays = Math.floor((now - d) / 86400000);
    if (diffDays === 0)      groups['Today'].push(c);
    else if (diffDays === 1) groups['Yesterday'].push(c);
    else if (diffDays <= 7)  groups['Past 7 Days'].push(c);
    else                     groups['Older'].push(c);
  });

  Object.entries(groups).forEach(([label, groupItems]) => {
    if (groupItems.length === 0) return;

    const header = document.createElement('div');
    header.className = 'convo-group-header';
    header.textContent = label;
    convoList.appendChild(header);

    groupItems.forEach(c => {
      const el = document.createElement('div');
      el.className = 'convo-item' + (c.id === activeId ? ' active' : '');
      el.setAttribute('role', 'option');
      el.setAttribute('aria-selected', c.id === activeId);

      const title = document.createElement('span');
      title.className = 'convo-item-title';
      title.textContent = c.title;

      const del = document.createElement('button');
      del.className = 'convo-delete';
      del.textContent = '×';
      del.title = 'Delete';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteConversation(c.id);
        renderSidebar();
        if (getActiveId() !== activeId) await loadCurrentConvo();
      });

      el.appendChild(title);
      el.appendChild(del);
      el.addEventListener('click', async () => {
        setActiveId(c.id);
        await loadCurrentConvo();
        closeSidebar();
        renderSidebar();
      });
      convoList.appendChild(el);
    });
  });
}

async function loadCurrentConvo() {
  messagesEl.innerHTML = '';
  const id = getActiveId();
  if (!id) {
    setPreviewAvailable(false);
    return;
  }
  try {
    const res = await fetch('/api/conversations/' + id);
    if (!res.ok) return;
    const convo = await res.json();
    for (const m of convo.messages) {
      if (m.role === 'system') addSystemMessage('Earlier messages were summarized for the AI from here on.');
      else addMessage(m.role, m.content, false, false, m.extra);
    }
  } catch {}
  await loadPreview();
}

function closeSidebar() {
  // Mobile: remove 'open'; Desktop: add 'collapsed'
  if (window.innerWidth <= 768) {
    sidebar.classList.remove('open');
    sidebarOverlay?.classList.remove('visible');
  } else {
    sidebar.classList.add('collapsed');
  }
}

sidebarToggleBtn?.addEventListener('click', () => {
  if (window.innerWidth <= 768) {
    const isOpen = sidebar.classList.contains('open');
    sidebar.classList.toggle('open', !isOpen);
    sidebarOverlay?.classList.toggle('visible', !isOpen);
    if (!isOpen) renderSidebar();
  } else {
    sidebar.classList.toggle('collapsed');
    try { localStorage.setItem('maximus_nav_collapsed', sidebar.classList.contains('collapsed') ? '1' : '0'); } catch {}
  }
});

document.querySelector('.sidebar-logo')?.addEventListener('click', () => {
  if (window.innerWidth > 768) {
    sidebar.classList.add('collapsed');
    try { localStorage.setItem('maximus_nav_collapsed', '1'); } catch {}
  }
});
if (window.innerWidth > 768) {
  try {
    if (localStorage.getItem('maximus_nav_collapsed') === '1') sidebar.classList.add('collapsed');
  } catch {}
}

sidebarOverlay?.addEventListener('click', closeSidebar);

newChatBtn.addEventListener('click', async () => {
  await createConversation();
  messagesEl.innerHTML = '';
  setPreviewAvailable(false);
  closeSidebar();
  renderSidebar();
  addSystemMessage('New conversation started');
});

// ── Tools Popover ─────────────────────────────────────────────────────────────
toolsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  toolsPopover.classList.toggle('hidden');
});

document.addEventListener('click', (e) => {
  if (!toolsPopover.contains(e.target) && e.target !== toolsBtn) {
    toolsPopover.classList.add('hidden');
  }
});

toolFileBtn?.addEventListener('click', () => {
  toolsPopover.classList.add('hidden');
  fileInput.click();
});


toolUrlBtn?.addEventListener('click', () => {
  toolsPopover.classList.add('hidden');
  const url = prompt('Enter a URL to fetch and analyze:');
  if (url && url.trim()) {
    inputEl.value = url.trim();
    inputEl.dispatchEvent(new Event('input'));
    inputEl.focus();
  }
});

toolBriefingBtn?.addEventListener('click', () => {
  toolsPopover.classList.add('hidden');
  loadBriefing(true);
});

// ── Mode Toggles ──────────────────────────────────────────────────────────────
function setMode(mode, on) {
  if (mode === 'canvas')     canvasMode     = on;
  if (mode === 'thinking')   thinkingMode   = on;
  if (mode === 'learning')   learningMode   = on;
  if (mode === 'plan')       planMode       = on;
  if (mode === 'web-search') webSearchMode  = on;

  // Sync toggle UI
  const toggleItem = document.getElementById(`toggle-${mode}`);
  if (toggleItem) toggleItem.classList.toggle('active', on);

  // Sync chip
  const chip = document.getElementById(`${mode}-chip`);
  if (chip) chip.classList.toggle('hidden', !on);

  // Show/hide status bar
  const anyActive = canvasMode || thinkingMode || learningMode || planMode;
  modeStatusBar?.classList.toggle('hidden', !anyActive);

  // Update placeholder to hint plan mode is active
  if (mode === 'plan' && inputEl) {
    inputEl.placeholder = on ? 'Plan mode: describe what to build...' : 'Ask anything...';
  }
}

// Wire toggle items in popover
document.querySelectorAll('.tool-toggle-item').forEach(item => {
  item.addEventListener('click', (e) => {
    e.stopPropagation();
    const track = item.querySelector('.tool-toggle-track');
    const mode = track?.dataset.mode;
    if (!mode) return;
    const isActive = item.classList.contains('active');
    setMode(mode, !isActive);
  });
});

// Wire chip close buttons
document.querySelectorAll('.chip-close').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const mode = btn.dataset.off;
    if (mode) setMode(mode, false);
  });
});

// ── Model Selector ────────────────────────────────────────────────────────────
const modelSearch = document.getElementById('model-search');
const modelList   = document.getElementById('model-list');
let aiConnections = [];
let chosenModel = 'auto';

const shortName = (model) => model.split('/').pop();

function showModelLabel() {
  const [, ...rest] = chosenModel.split(':');
  modelLabel.textContent = rest.length ? shortName(rest.join(':')) : 'Automatic';
}

function renderModels() {
  const words = modelSearch.value.trim().toLowerCase();
  const option = (value, name, tag) => {
    const row = document.createElement('div');
    row.className = 'model-option' + (value === chosenModel ? ' active' : '');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(value === chosenModel));
    row.tabIndex = 0;
    const label = document.createElement('span');
    label.className = 'model-name';
    label.textContent = name;
    row.append(label);
    if (tag) row.append(Object.assign(document.createElement('span'), { className: 'model-tag', textContent: tag }));
    row.addEventListener('click', () => chooseModel(value));
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') chooseModel(value); });
    return row;
  };
  const rows = words ? [] : [option('auto', 'Automatic', 'Picks for you')];
  for (const c of aiConnections) {
    const hits = c.models.filter((m) => !words || `${c.name} ${m}`.toLowerCase().includes(words));
    if (!hits.length && !(c.error && !words)) continue;
    rows.push(Object.assign(document.createElement('div'), { className: 'model-group', textContent: c.local ? `${c.name} · this computer` : c.name }));
    if (c.error) rows.push(Object.assign(document.createElement('div'), { className: 'model-note', textContent: c.error }));
    hits.slice(0, 40).forEach((m) => rows.push(option(`${c.id}:${m}`, m)));
    if (hits.length > 40) rows.push(Object.assign(document.createElement('div'), { className: 'model-note', textContent: `${hits.length - 40} more. Search to find them.` }));
  }
  modelSearch.classList.toggle('hidden', aiConnections.reduce((n, c) => n + c.models.length, 0) < 10);
  modelList.replaceChildren(...rows);
}

function closeModelMenu() {
  modelDropdown.classList.add('hidden');
  modelBtn.classList.remove('open');
  modelBtn.setAttribute('aria-expanded', 'false');
}

function chooseModel(value) {
  chosenModel = value;
  showModelLabel();
  renderModels();
  closeModelMenu();
  return fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aiModel: value }) }).catch(() => {});
}

const CONNECT_CARD = 'connect-card';
/** Says what to do when no AI is connected, instead of an error after the first question. */
function showConnectCard() {
  document.getElementById(CONNECT_CARD)?.remove();
  if (aiConnections.some((c) => c.models.length)) return;
  const card = document.createElement('div');
  card.id = CONNECT_CARD;
  card.innerHTML = '<strong>Connect an AI to start</strong><p>Use a free model that runs on this computer, or your own key for OpenAI, Claude, Gemini and others.</p>';
  if (document.documentElement.dataset.lacks) card.innerHTML = '<strong>No AI is connected yet</strong><p>The owner of this dashboard can connect one.</p>';
  else {
    const go = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Choose an AI' });
    go.addEventListener('click', () => AiConnect.open());
    card.append(go);
  }
  messagesEl.append(card);
}

async function syncModels() {
  try {
    const [settings, connections] = await Promise.all([fetch('/api/settings').then((r) => r.json()), AiConnect.connections()]);
    aiConnections = connections;
    const known = connections.some((c) => String(settings.aiModel).startsWith(`${c.id}:`));
    chosenModel = known ? settings.aiModel : 'auto';
    showModelLabel();
    renderModels();
    showConnectCard();
  } catch {}
}
window.addEventListener('ai-connections', syncModels);
modelSearch.addEventListener('input', renderModels);
document.getElementById('ai-connections-btn').addEventListener('click', () => { closeModelMenu(); AiConnect.open(); });

modelBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  if (document.documentElement.dataset.lacks) document.getElementById('ai-connections-btn').textContent = 'What the AI remembers';
  const isOpen = !modelDropdown.classList.contains('hidden');
  modelDropdown.classList.toggle('hidden', isOpen);
  modelBtn.setAttribute('aria-expanded', String(!isOpen));
  modelBtn.classList.toggle('open', !isOpen);
  if (!isOpen && !modelSearch.classList.contains('hidden')) modelSearch.focus();
});

document.addEventListener('click', (e) => {
  if (!modelDropdown?.contains(e.target) && e.target !== modelBtn) {
    modelDropdown?.classList.add('hidden');
    modelBtn?.classList.remove('open');
    modelBtn?.setAttribute('aria-expanded', 'false');
  }
  if (!effortDropdown?.contains(e.target) && e.target !== effortBtnMain) {
    effortDropdown?.classList.add('hidden');
    effortBtnMain?.classList.remove('open');
    effortBtnMain?.setAttribute('aria-expanded', 'false');
  }
});

// ── Effort Selector ───────────────────────────────────────────────────────────
let currentEffort = 'high';

function setActiveEffort(value) {
  if (!effortLabel || !effortDropdown) return;
  const opt = effortDropdown.querySelector(`.model-option[data-effort="${value}"]`);
  if (opt) {
    effortLabel.textContent = opt.querySelector('.model-name').textContent;
    effortDropdown.querySelectorAll('.model-option').forEach(o => o.classList.toggle('active', o === opt));
    currentEffort = value;
  }
}

effortBtnMain?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isOpen = !effortDropdown.classList.contains('hidden');
  effortDropdown.classList.toggle('hidden', isOpen);
  effortBtnMain.setAttribute('aria-expanded', String(!isOpen));
  effortBtnMain.classList.toggle('open', !isOpen);
  // Close model dropdown if open
  modelDropdown?.classList.add('hidden');
  modelBtn?.classList.remove('open');
});

effortDropdown?.querySelectorAll('.model-option').forEach(opt => {
  opt.addEventListener('click', () => {
    setActiveEffort(opt.dataset.effort);
    effortDropdown.classList.add('hidden');
    effortBtnMain.classList.remove('open');
    effortBtnMain.setAttribute('aria-expanded', 'false');
  });
});


// ── Helpers ───────────────────────────────────────────────────────────────────
function formatTime(date) {
  return date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}
function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
function addSystemMessage(text, { animate = false } = {}) {
  const row = document.createElement('div');
  row.className = 'message-row system' + (animate ? ' animate-in' : '');
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.dataset.translate = '';
  bubble.textContent = text;
  row.appendChild(bubble);
  messagesEl.appendChild(row);
  scrollToBottom();
}

// ── Markdown renderer ─────────────────────────────────────────────────────────
marked.setOptions({ breaks: true, gfm: true });
const renderer = new marked.Renderer();

// Answers can repeat text from web pages, so nothing in them may become live HTML on this page.
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// (marked 11 hands these functions plain strings; text and addresses may already be escaped.)
const escapeOnce = (s) => String(s ?? '').replace(/&(?!(?:amp|lt|gt|quot|#\d+);)|[<>"']/g, escapeHtml);
const linkTo = (href, inner) => `<a href="${escapeOnce(href)}" target="_blank" rel="noopener noreferrer" class="chat-link">${inner}</a>`;
renderer.html = (html) => escapeHtml(html);
// A picture from the web would load by itself and could carry private words out in its address: show a link instead.
renderer.image = (href, _title, text) => (/^https?:\/\//i.test(href) ? linkTo(href, escapeOnce(text || href)) : escapeOnce(text));
renderer.link = (href, _title, inner) => (/^(https?:|mailto:|\/(?!\/))/i.test(href || '') ? linkTo(href, inner) : inner);

renderer.code = (source, info) => {
  const lang = (info || '').toLowerCase().trim().replace(/[^a-z0-9+#.-].*$/, '');
  const code = source || '';
  if (!code.trim()) return '';

  let highlighted;
  try {
    highlighted = lang && hljs.getLanguage(lang)
      ? hljs.highlight(code, { language: lang }).value
      : hljs.highlightAuto(code).value;
  } catch {
    highlighted = String(code).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  const lines = code.split('\n');
  const COLLAPSE_THRESHOLD = 10;
  const needsCollapse = lines.length > COLLAPSE_THRESHOLD;
  const visibleCode = needsCollapse ? lines.slice(0, COLLAPSE_THRESHOLD).join('\n') : code;
  const hiddenCode = needsCollapse ? lines.slice(COLLAPSE_THRESHOLD).join('\n') : '';

  let highlightedVisible, highlightedHidden;
  if (needsCollapse) {
    try {
      highlightedVisible = lang && hljs.getLanguage(lang) ? hljs.highlight(visibleCode, { language: lang }).value : hljs.highlightAuto(visibleCode).value;
      highlightedHidden  = lang && hljs.getLanguage(lang) ? hljs.highlight(hiddenCode,  { language: lang }).value : hljs.highlightAuto(hiddenCode).value;
    } catch {
      highlightedVisible = visibleCode.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      highlightedHidden  = hiddenCode.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    }
  } else {
    highlightedVisible = highlighted;
  }

  const collapseHtml = needsCollapse ? `
    <div class="code-collapsed-section">
      <pre class="code-hidden-pre" style="display:none"><code class="hljs ${lang}">${highlightedHidden}</code></pre>
      <button class="code-expand-btn" onclick="toggleCodeExpand(this)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="6 9 12 15 18 9"/></svg>
        Show ${lines.length - COLLAPSE_THRESHOLD} more lines
      </button>
    </div>` : '';

  return `<div class="code-block-wrapper">
    <div class="code-block-header">
      <span class="code-lang-tag">${lang || 'code'}</span>
      <div class="code-block-actions">
        <button class="copy-code-btn" onclick="copyCode(this)">Copy</button>
      </div>
    </div>
    <pre><code class="hljs ${lang}">${needsCollapse ? highlightedVisible : highlighted}</code></pre>
    ${collapseHtml}
  </div>`;
};

marked.use({ renderer });

// Restore correct conversation when user hits browser back/forward
window.addEventListener('hashchange', () => {
  const hash = location.hash.slice(1);
  if (hash !== getActiveId() && _conversations.some((c) => c.id === hash)) {
    setActiveId(hash);
    loadCurrentConvo();
    renderSidebar();
  }
});

window.copyCode = function(btn) {
  const wrapper = btn.closest('.code-block-wrapper');
  // Collect all code nodes (visible + hidden collapsed section)
  const allCode = [...wrapper.querySelectorAll('code')].map(c => c.textContent).join('\n');
  navigator.clipboard.writeText(allCode).then(() => {
    btn.textContent = 'Copied!';
    setTimeout(() => btn.textContent = 'Copy', 2000);
  });
};

window.toggleCodeExpand = function(btn) {
  const section = btn.closest('.code-collapsed-section');
  const hiddenPre = section.querySelector('.code-hidden-pre');
  const isHidden = hiddenPre.style.display === 'none';
  hiddenPre.style.display = isHidden ? '' : 'none';
  const lines = parseInt(btn.textContent.match(/\d+/) || [0]);
  btn.innerHTML = isHidden
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="18 15 12 9 6 15"/></svg> Show less`
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="6 9 12 15 18 9"/></svg> Show ${lines} more lines`;
};

// ── Code block extraction (for auto-panel) ────────────────────────────────────
function extractCodeBlocks(text) {
  const blocks = [];
  const re = /```([a-zA-Z0-9_+\-.]*)\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[2].trim()) blocks.push({ lang: m[1].toLowerCase(), code: m[2] });
  }
  return blocks;
}

// ── Add message ───────────────────────────────────────────────────────────────
function addMessage(role, text, isBriefing = false, persist = true, extra = null) {

  const row = document.createElement('div');
  row.className = `message-row ${isBriefing ? 'briefing' : role}`;
  // Only animate newly sent messages — history restore was replaying fadeUp on every open
  if (persist) row.classList.add('animate-in');

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  if (role === 'assistant' || isBriefing) {
    bubble.innerHTML = marked.parse(text);
  } else {
    bubble.textContent = text;
  }

  // Collapse long user messages to 4 lines after bubble content is set
  let expandBtn = null;
  if (role === 'user') {
    const lineCount = text.split('\n').length;
    if (lineCount > 4 || text.length > 300) {
      bubble.classList.add('collapsible', 'collapsed');
      expandBtn = document.createElement('button');
      expandBtn.className = 'bubble-expand-btn';
      expandBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="6 9 12 15 18 9"/></svg> Show more`;
      expandBtn.addEventListener('click', () => {
        const isCollapsed = bubble.classList.toggle('collapsed');
        expandBtn.innerHTML = isCollapsed
          ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="6 9 12 15 18 9"/></svg> Show more`
          : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" width="13" height="13"><polyline points="18 15 12 9 6 15"/></svg> Show less`;
      });
    }
  }

  const meta = document.createElement('div');
  meta.className = 'message-meta';

  const ts = document.createElement('span');
  ts.className = 'message-ts';
  ts.textContent = formatTime(new Date());
  meta.appendChild(ts);

  const copyBtn = document.createElement('button');
  copyBtn.className = 'msg-action-btn';
  copyBtn.textContent = 'Copy';
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(text).then(() => {
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 2000);
    });
  });
  meta.appendChild(copyBtn);

  if (role === 'user') {
    const editBtn = document.createElement('button');
    editBtn.className = 'msg-action-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => showEditOverlay(row, bubble, text));
    meta.appendChild(editBtn);
  }

  if (extra?.files?.length) {
    const files = document.createElement('div');
    files.className = 'message-files';
    for (const f of extra.files) {
      if (f.image?.startsWith('data:image/')) files.append(Object.assign(document.createElement('img'), { src: f.image, alt: f.name }));
      else files.append(Object.assign(document.createElement('span'), { textContent: f.name }));
    }
    row.appendChild(files);
  }
  if (extra?.steps?.length || extra?.thinking) {
    const steps = document.createElement('div');
    const activity = ChatParts.activity(steps);
    if (extra.thinking) activity.thinking(extra.thinking, true);
    extra.steps?.forEach((s, id) => activity.step({ ...s, id }));
    row.appendChild(steps);
  }
  row.appendChild(bubble);
  if (expandBtn) row.appendChild(expandBtn);
  row.appendChild(meta);
  messagesEl.appendChild(row);
  scrollToBottom();

  return row;
}

// ── Edit & Resend ─────────────────────────────────────────────────────────────
function showEditOverlay(row, bubble, originalText) {
  document.querySelectorAll('.edit-overlay').forEach(e => e.remove());

  const overlay = document.createElement('div');
  overlay.className = 'edit-overlay';

  const ta = document.createElement('textarea');
  ta.value = originalText;
  ta.rows = 3;

  const btnRow = document.createElement('div');
  btnRow.className = 'edit-overlay-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'edit-cancel-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => overlay.remove());

  const resendBtn = document.createElement('button');
  resendBtn.className = 'edit-send-btn';
  resendBtn.textContent = 'Resend';
  resendBtn.addEventListener('click', () => {
    const newText = ta.value.trim();
    if (!newText) return;
    overlay.remove();
    bubble.textContent = newText;
    let next = row.nextSibling;
    while (next) {
      const toRemove = next;
      next = next.nextSibling;
      messagesEl.removeChild(toRemove);
    }
    sendToAI(newText, { rewind: originalText });
  });

  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(resendBtn);
  overlay.appendChild(ta);
  overlay.appendChild(btnRow);
  row.style.position = 'relative';
  row.appendChild(overlay);
  ta.focus();
}

// ── Loading state ─────────────────────────────────────────────────────────────
// ── Thinking canvas animation ─────────────────────────────────────────────────
const thinkCanvas = document.getElementById('think-canvas');
const thinkCtx = thinkCanvas ? thinkCanvas.getContext('2d') : null;
let thinkRaf = null;

(function initThinkAnimation() {
  if (!thinkCtx) return;

  const W = 48, H = 48;
  const cx = W / 2, cy = H / 2;

  // 4 nodes: each has its own orbit radius, speed, direction, and phase offset
  const nodes = [
    { r: 13, speed:  0.018, dir:  1, phase: 0 },
    { r: 10, speed:  0.026, dir: -1, phase: Math.PI * 0.5 },
    { r: 16, speed:  0.014, dir:  1, phase: Math.PI * 1.1 },
    { r:  8, speed:  0.032, dir: -1, phase: Math.PI * 1.7 },
  ];

  let t = 0;

  function getPos(node) {
    const angle = node.phase + t * node.speed * node.dir;
    return {
      x: cx + Math.cos(angle) * node.r,
      y: cy + Math.sin(angle) * node.r,
    };
  }

  function draw() {
    thinkCtx.clearRect(0, 0, W, H);
    t++;

    const positions = nodes.map(getPos);

    // Draw lines between every pair of nodes
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i], b = positions[j];
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const maxDist = 34;
        if (dist > maxDist) continue;
        const opacity = (1 - dist / maxDist) * 0.45;
        thinkCtx.beginPath();
        thinkCtx.moveTo(a.x, a.y);
        thinkCtx.lineTo(b.x, b.y);
        thinkCtx.strokeStyle = `rgba(200,200,210,${opacity})`;
        thinkCtx.lineWidth = 0.8;
        thinkCtx.stroke();
      }
    }

    // Draw nodes on top
    positions.forEach((p, i) => {
      const pulse = 0.7 + 0.3 * Math.sin(t * 0.04 + i * 1.3);
      thinkCtx.beginPath();
      thinkCtx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      thinkCtx.fillStyle = `rgba(220,220,230,${0.55 + 0.45 * pulse})`;
      thinkCtx.fill();
    });

    thinkRaf = requestAnimationFrame(draw);
  }

  window._startThinkAnim = function () {
    if (!thinkRaf) draw();
  };
  window._stopThinkAnim = function () {
    if (thinkRaf) { cancelAnimationFrame(thinkRaf); thinkRaf = null; }
    thinkCtx.clearRect(0, 0, W, H);
  };
})();

function setLoading(state) {
  isLoading = state;
  sendBtn.classList.toggle('loading', state);
  sendBtn.setAttribute('aria-label', state ? 'Stop' : 'Send message');
  typingEl.classList.toggle('hidden', !state);
  bgBlob?.classList.toggle('active', state);
  if (state) {
    scrollToBottom();
    window._startThinkAnim?.();
  } else {
    window._stopThinkAnim?.();
  }
}

// ── Build mode system prompt prefix ──────────────────────────────────────────
function buildModePrefix() {
  const parts = [];
  if (thinkingMode) {
    parts.push('Think step by step, reason carefully, and show your reasoning before giving your final answer.');
  }
  if (canvasMode) {
    parts.push(
      'CANVAS MODE: First, output a numbered step-by-step plan. ' +
      'Then generate complete, working code — prioritize .tsx (TypeScript React) and HTML. ' +
      'Build the full implementation, not a sketch.'
    );
  }
  if (learningMode) {
    parts.push(
      'LEARNING MODE: Teach the user clearly. After explaining, ' +
      'if the topic benefits from a quiz, output exactly this format for each question (no extra text around the blocks):\n' +
      '[[Q: your question here | Option A text | Option B text | Option C text | Option D text]]\n' +
      'Keep questions concise and relevant. Maximum 4 questions per response.'
    );
  }
  if (planMode) {
    parts.push(
      'PLAN MODE: Do NOT implement anything yet. ' +
      'Produce ONLY a clear, numbered step-by-step plan for the request. ' +
      'Wait for the user to approve the plan before you proceed with implementation.'
    );
  }
  return parts.join('\n\n');
}

// ── Plan mode approval / edit UI ──────────────────────────────────────────────
function addPlanActions(row, planText) {
  const actions = document.createElement('div');
  actions.className = 'plan-actions';

  const approveBtn = document.createElement('button');
  approveBtn.className = 'plan-action-btn plan-approve';
  approveBtn.textContent = 'Approve & proceed';
  approveBtn.addEventListener('click', () => {
    actions.remove();
    setMode('plan', false);
    sendToAI('The plan looks good. Proceed with implementation.');
  });

  const editBtn = document.createElement('button');
  editBtn.className = 'plan-action-btn plan-edit';
  editBtn.textContent = 'Edit plan';
  editBtn.addEventListener('click', () => {
    actions.remove();
    showPlanEdit(row, planText);
  });

  actions.appendChild(approveBtn);
  actions.appendChild(editBtn);
  row.appendChild(actions);
}

function showPlanEdit(row, originalText) {
  if (row.querySelector('.plan-edit-overlay')) return;

  const overlay = document.createElement('div');
  overlay.className = 'plan-edit-overlay';

  const ta = document.createElement('textarea');
  ta.value = originalText;
  ta.rows = 6;

  const btnRow = document.createElement('div');
  btnRow.className = 'plan-edit-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'plan-edit-cancel';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => overlay.remove());

  const saveBtn = document.createElement('button');
  saveBtn.className = 'plan-edit-save';
  saveBtn.textContent = 'Send revised plan';
  saveBtn.addEventListener('click', () => {
    const revised = ta.value.trim();
    if (!revised) return;
    overlay.remove();
    addMessage('user', `[Revised plan]\n${revised}`);
    sendToAI(`Here is the revised plan:\n\n${revised}\n\nPlease review this revised plan.`);
  });

  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(saveBtn);
  overlay.appendChild(ta);
  overlay.appendChild(btnRow);
  row.appendChild(overlay);
}

// ── Streaming AI call ─────────────────────────────────────────────────────────
let stopAnswer = null;

/** `rewind`: text of an earlier question to go back to first. `attachments`: files packed by ChatParts. */
async function sendToAI(text, { context = null, rewind, attachments } = {}) {
  setLoading(true);
  document.getElementById(CONNECT_CARD)?.remove();
  const wasPlanMode = planMode;
  stopAnswer = new AbortController();

  const row = document.createElement('div');
  row.className = 'message-row assistant streaming animate-in';
  const steps = document.createElement('div');
  const activity = ChatParts.activity(steps);
  const bubble = document.createElement('div');
  bubble.className = 'bubble hidden';
  row.append(steps, bubble);
  messagesEl.appendChild(row);

  let fullText = '', thinking = '', renderPending = false, failure = null;
  const render = () => {
    renderPending = false;
    if (thinking) activity.thinking(thinking, Boolean(fullText) || !isLoading);
    bubble.classList.toggle('hidden', !fullText.trim());
    bubble.innerHTML = marked.parse(fullText);
    scrollToBottom();
  };
  const scheduleRender = () => {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(render);
  };

  try {
    await ChatParts.ask({
      message: text, conversationId: getActiveId(), effort: currentEffort, webSearch: webSearchMode, rewind, attachments,
      contextPrefix: [buildModePrefix(), context].filter(Boolean).join('\n\n') || undefined,
    }, (event) => {
      if (event.type === 'text') { fullText += event.text; typingEl.classList.add('hidden'); scheduleRender(); }
      else if (event.type === 'thinking') { thinking += event.text; scheduleRender(); }
      else if (event.type === 'step') { activity.step(event); scrollToBottom(); }
      else if (event.type === 'ask') { activity.question(event); scrollToBottom(); }
      else if (event.type === 'context') updateContextWidget(event.used, event.limit, shortName(event.model));
      else if (event.type === 'compacted') addSystemMessage('This chat got long, so the AI now works from a summary of it. Your messages are all still here.');
    }, stopAnswer.signal);
  } catch (err) {
    if (err.name !== 'AbortError') failure = err.message;
  }

  try {
    row.classList.remove('streaming');
    activity.close();
    fullText = fullText.trim();
    render();

    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const ts = document.createElement('span');
    ts.className = 'message-ts';
    ts.textContent = failure ? '' : stopAnswer.signal.aborted ? 'Stopped' : formatTime(new Date());
    meta.appendChild(ts);
    const action = (label, run) => {
      const button = Object.assign(document.createElement('button'), { className: 'msg-action-btn', textContent: label });
      button.addEventListener('click', () => run(button));
      meta.appendChild(button);
    };
    if (fullText) {
      action('Copy', (button) => navigator.clipboard.writeText(fullText).then(() => {
        button.textContent = 'Copied!';
        setTimeout(() => { button.textContent = 'Copy'; }, 2000);
      }));
    }
    action('Try again', () => {
      if (isLoading || row !== messagesEl.querySelector('.message-row.assistant:last-of-type, .message-row.assistant:nth-last-child(1)')) return;
      row.remove();
      sendToAI(text, { context, rewind: text });
    });
    if (failure) row.append(Object.assign(document.createElement('p'), { className: 'message-error', textContent: failure }));
    row.appendChild(meta);
    if (failure || stopAnswer.signal.aborted) return;

    // If this response was generated in plan mode, offer approve/edit actions
    if (wasPlanMode && fullText) {
      addPlanActions(row, fullText);
    }

    // Strip question blocks from displayed text
    const questions = parseQuestionsFromText(fullText);
    const displayText = fullText.replace(/\[\[Q:[\s\S]*?\]\]/g, '').trim();
    if (displayText !== fullText) {
      bubble.innerHTML = marked.parse(displayText);
    }

    fetchConversations().then(renderSidebar);

    // Auto-save HTML to preview pane
    const blocks = extractCodeBlocks(fullText);
    if (!wasPlanMode && blocks.length > 0) {
      const largest = blocks.reduce((a, b) => b.code.length > a.code.length ? b : a);
      const htmlBlock = blocks.find(b => b.lang === 'html' || b.lang === 'htm')
        || (largest.code.trim().startsWith('<!') || largest.code.includes('<html') ? largest : null);
        if (htmlBlock) {
        await savePreview(htmlBlock.code);
        setView('preview');
      }
    }

    // Show question widget if learning mode produced questions
    if (questions.length > 0) {
      showQuestionWidget(questions);
    }

  } finally {
    setLoading(false);
    inputEl.focus();
  }
}

// ── Auto-resize textarea ──────────────────────────────────────────────────────
function autoResizeInput() {
  inputEl.style.height = 'auto';
  const h = Math.min(inputEl.scrollHeight, 260);
  inputEl.style.height = h + 'px';
  const pill = document.getElementById('input-pill');
  if (pill) pill.classList.toggle('expanded', h > 48);
}
inputEl.addEventListener('input', autoResizeInput);
if (typeof attachSpeechDedupe === 'function') attachSpeechDedupe(inputEl);

// ── File attachment ───────────────────────────────────────────────────────────
function showFilePreview(file) {
  fileNameEl.textContent = file.name || `pasted-image.${file.type.split('/')[1] || 'png'}`;
  filePreview.classList.remove('hidden');
  if (file.type.startsWith('image/')) {
    if (pendingFileUrl) URL.revokeObjectURL(pendingFileUrl);
    pendingFileUrl = URL.createObjectURL(file);
    fileThumb.src = pendingFileUrl;
    fileThumb.classList.add('visible');
  } else {
    fileThumb.src = '';
    fileThumb.classList.remove('visible');
  }
  autoResizeInput();
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (!file) return;
  pendingFile = file;
  showFilePreview(file);
  fileInput.value = '';
});

fileRemoveBtn.addEventListener('click', () => {
  pendingFile = null;
  if (pendingFileUrl) {
    URL.revokeObjectURL(pendingFileUrl);
    pendingFileUrl = null;
  }
  filePreview.classList.add('hidden');
  fileNameEl.textContent = '';
  fileThumb.src = '';
  fileThumb.classList.remove('visible');
  autoResizeInput();
});

// ── Clipboard paste (Ctrl+V) ──────────────────────────────────────────────────
document.addEventListener('paste', e => {
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.kind === 'file') {
      const file = item.getAsFile();
      if (!file) continue;
      e.preventDefault();
      pendingFile = file;
      showFilePreview(file);
      autoResizeInput();
      inputEl.focus();
      return;
    }
  }
  // Text paste still needs a resize after the value updates
  requestAnimationFrame(autoResizeInput);
});

// ── Pasted image lightbox ─────────────────────────────────────────────────────
function openImagePreview(src) {
  imagePreviewImg.src = src;
  imagePreviewOverlay.classList.remove('hidden');
}
function closeImagePreview() {
  imagePreviewOverlay.classList.add('hidden');
  imagePreviewImg.src = '';
}
fileThumb.addEventListener('click', () => {
  if (pendingFileUrl) openImagePreview(pendingFileUrl);
});
imagePreviewClose.addEventListener('click', closeImagePreview);
imagePreviewOverlay.addEventListener('click', e => {
  if (e.target === imagePreviewOverlay) closeImagePreview();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !imagePreviewOverlay.classList.contains('hidden')) {
    closeImagePreview();
  }
});

// ── Slash Commands ────────────────────────────────────────────────────────────
const SLASH_COMMANDS = [
  { cmd: '/check',      desc: 'Review conversation health and quality',   tag: 'Chat' },
  { cmd: '/compact',    desc: 'Summarize & compress conversation history', tag: 'Chat' },
  { cmd: '/plan',       desc: 'Enable plan mode before building',     tag: 'Mode' },
  { cmd: '/clear',      desc: 'Clear this conversation',              tag: 'Chat' },
  { cmd: '/search',     desc: 'Search the web for something',         tag: 'Web' },
  { cmd: '/summarize',  desc: 'Summarize the last response',          tag: 'AI' },
  { cmd: '/shorter',    desc: 'Rewrite last reply more concisely',    tag: 'AI' },
  { cmd: '/longer',     desc: 'Expand the last reply with more detail', tag: 'AI' },
  { cmd: '/explain',    desc: 'Explain the last response simply',     tag: 'AI' },
  { cmd: '/fix',        desc: 'Fix bugs or errors in last code block',tag: 'AI' },
  { cmd: '/translate',  desc: 'Translate text to another language',   tag: 'AI' },
  { cmd: '/model',      desc: 'Switch model by name, or auto',     tag: 'Config' },
  { cmd: '/remember',   desc: 'Remember a fact in every chat',     tag: 'Memory' },
  { cmd: '/memory',     desc: 'See and change what is remembered', tag: 'Memory' },
  { cmd: '/effort',     desc: 'Set effort level (lo/medium/high/max)',tag: 'Config' },
  { cmd: '/briefing',   desc: 'Generate your morning briefing',       tag: 'Daily' },
  { cmd: '/canvas',     desc: 'Toggle canvas (code preview) mode',    tag: 'Mode' },
  { cmd: '/thinking',   desc: 'Toggle deep thinking mode',            tag: 'Mode' },
];

let slashActive = -1;
let slashFiltered = [];

function showSlashMenu(query) {
  slashFiltered = query
    ? SLASH_COMMANDS.filter(c => c.cmd.startsWith(query))
    : SLASH_COMMANDS;
  if (!slashFiltered.length) { hideSlashMenu(); return; }
  slashMenu.innerHTML = slashFiltered.map((c, i) =>
    `<div class="slash-item" data-idx="${i}" role="option">
      <span class="slash-cmd">${c.cmd}</span>
      <span class="slash-desc">${c.desc}</span>
      <span class="slash-tag">${c.tag}</span>
    </div>`
  ).join('');
  slashMenu.querySelectorAll('.slash-item').forEach(el => {
    el.addEventListener('mousedown', e => {
      e.preventDefault();
      applySlashCommand(slashFiltered[+el.dataset.idx].cmd);
    });
  });
  slashActive = -1;
  slashMenu.classList.remove('hidden');
}

function hideSlashMenu() {
  slashMenu.classList.add('hidden');
  slashActive = -1;
  slashFiltered = [];
}

function highlightSlashItem(idx) {
  slashMenu.querySelectorAll('.slash-item').forEach((el, i) =>
    el.classList.toggle('active', i === idx)
  );
}

function applySlashCommand(cmd) {
  inputEl.value = cmd + ' ';
  autoResizeInput();
  hideSlashMenu();
  inputEl.focus();
}

inputEl.addEventListener('input', () => {
  const val = inputEl.value;
  if (val.startsWith('/') && !val.includes(' ')) {
    showSlashMenu(val);
  } else {
    hideSlashMenu();
  }
});

inputEl.addEventListener('keydown', e => {
  if (slashMenu.classList.contains('hidden')) return;
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    slashActive = Math.min(slashActive + 1, slashFiltered.length - 1);
    highlightSlashItem(slashActive);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    slashActive = Math.max(slashActive - 1, 0);
    highlightSlashItem(slashActive);
  } else if (e.key === 'Tab' || e.key === 'Enter') {
    if (slashActive >= 0) {
      e.preventDefault();
      applySlashCommand(slashFiltered[slashActive].cmd);
    }
  } else if (e.key === 'Escape') {
    hideSlashMenu();
  }
});

document.addEventListener('click', e => {
  if (!slashMenu.contains(e.target) && e.target !== inputEl) hideSlashMenu();
});

// ── Send message ──────────────────────────────────────────────────────────────
function escapeCheckText(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

async function runConversationCheck() {
  const panel = document.getElementById('check-convos-panel');
  const body = document.getElementById('check-convos-body');
  const btn = document.getElementById('check-convos-btn');
  if (panel) {
    panel.hidden = false;
    panel.classList.remove('hidden');
  }
  if (btn) btn.disabled = true;
  if (body) body.textContent = 'Checking conversations…';
  addSystemMessage('Checking conversations…');
  try {
    const res = await fetch('/api/conversations/check', { method: 'POST', credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Check failed (${res.status})`);
    const stats = data.stats || {};
    const issues = data.issues || [];
    const health = data.health || (stats.fail ? 'bad' : stats.warn ? 'warn' : 'ok');
    const healthCls = health === 'bad' ? 'check-fail' : health === 'warn' ? 'check-warn' : 'check-pass';
    const rows = issues.slice(0, 12).map((c) => {
      const cls = c.status === 'fail' ? 'check-fail' : c.status === 'warn' ? 'check-warn' : 'check-pass';
      const flags = c.issue || (c.flags || []).join(', ') || c.status;
      return `<div class="check-issue-row"><a href="/chat#${escapeCheckText(c.id)}">${escapeCheckText(c.title || 'Untitled')}</a><span class="${cls}">${escapeCheckText(flags)}</span></div>`;
    }).join('');
    const ai = data.aiSummary ? `<div style="margin-top:8px;white-space:pre-wrap">${escapeCheckText(data.aiSummary)}</div>` : '';
    const note = data.summaryNote ? `<div>${escapeCheckText(data.summaryNote)}</div>` : '';
    if (body) {
      body.innerHTML = `
        <div><strong class="${healthCls}">${escapeCheckText(health.toUpperCase())}</strong> — ${escapeCheckText(data.summary || 'Check complete')}</div>
        <div>${stats.scanned || 0} scanned · ${stats.pass || 0} ok · ${stats.warn || 0} warnings · ${stats.fail || 0} failed</div>
        ${note}
        ${rows || '<div class="check-pass">No issues flagged.</div>'}
        ${ai}
      `;
    }
    addSystemMessage(data.summary || 'Conversation check complete.');
  } catch (err) {
    const msg = err.message || 'Check failed';
    if (body) body.innerHTML = `<div class="check-fail">${escapeCheckText(msg)}</div>`;
    addSystemMessage('Check failed: ' + msg);
  } finally {
    if (btn) btn.disabled = false;
  }
}

document.getElementById('check-convos-btn')?.addEventListener('click', () => {
  runConversationCheck();
});
document.getElementById('check-convos-close')?.addEventListener('click', () => {
  const panel = document.getElementById('check-convos-panel');
  if (panel) {
    panel.hidden = true;
    panel.classList.add('hidden');
  }
});

async function sendMessage() {
  let text = inputEl.value.trim();
  let context = null;
  if ((!text && !pendingFile) || isLoading) return;

  hideSlashMenu();

  // ── Slash command handling ─────────────────────────────────────────────────
  if (text.startsWith('/')) {
    const [cmd, ...rest] = text.split(' ');
    const arg = rest.join(' ').trim();

    // /plan
    if (cmd === '/plan') {
      setMode('plan', true);
      if (!arg) { addSystemMessage('Plan mode enabled. Describe what you want to build.'); inputEl.value = ''; inputEl.style.height = 'auto'; return; }
      text = arg;
    }
    // /check
    else if (cmd === '/check') {
      inputEl.value = ''; inputEl.style.height = 'auto';
      runConversationCheck();
      return;
    }
    // /compact
    else if (cmd === '/compact') {
      inputEl.value = ''; inputEl.style.height = 'auto';
      addSystemMessage('Compacting conversation…');
      try {
        const res = await fetch(`/api/compact/${getActiveId()}`, { method: 'POST' });
        const data = await res.json();
        if (data.skipped) addSystemMessage(`Compact skipped: ${data.reason}`);
        else addSystemMessage(`✓ Conversation compacted — ${data.messageCount} messages summarized.`);
      } catch { addSystemMessage('Compact failed — check server logs.'); }
      return;
    }
    // /clear
    else if (cmd === '/clear') {
      await createConversation();
      messagesEl.innerHTML = '';
      renderSidebar();
      addSystemMessage('Conversation cleared.');
      inputEl.value = ''; inputEl.style.height = 'auto'; return;
    }
    // /search
    else if (cmd === '/search') {
      setMode('web-search', true);
      if (!arg) { addSystemMessage('Web search enabled. What do you want to search for?'); inputEl.value = ''; inputEl.style.height = 'auto'; return; }
      text = arg;
      context = 'Search the web before you answer this.';
    }
    // /remember
    else if (cmd === '/remember' && arg) {
      inputEl.value = ''; inputEl.style.height = 'auto';
      const res = await fetch('/api/ai/memory', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: arg }) });
      addSystemMessage(res.ok ? `Saved to memory: ${arg}` : (await res.json()).error);
      return;
    }
    // /memory
    else if (cmd === '/memory' || cmd === '/remember') {
      inputEl.value = ''; inputEl.style.height = 'auto';
      AiConnect.open('memory');
      return;
    }
    // /summarize
    else if (cmd === '/summarize') {
      text = arg || 'Please summarize your last response in a few bullet points.';
    }
    // /shorter
    else if (cmd === '/shorter') {
      text = 'Rewrite your last response but make it significantly more concise — keep only the key points.';
    }
    // /longer
    else if (cmd === '/longer') {
      text = 'Expand your last response with more detail, examples, and explanation.';
    }
    // /explain
    else if (cmd === '/explain') {
      text = arg ? `Explain this simply: ${arg}` : 'Explain your last response in simpler terms, as if talking to someone new to the topic.';
    }
    // /fix
    else if (cmd === '/fix') {
      text = arg ? `Fix this: ${arg}` : 'Find and fix any bugs or errors in the code from your last response.';
    }
    // /translate
    else if (cmd === '/translate') {
      text = arg ? `Translate the following to ${arg}` : 'What language should I translate to? Use /translate [language] [text].';
      if (!arg) { addSystemMessage('Usage: /translate [language] [text]'); inputEl.value = ''; inputEl.style.height = 'auto'; return; }
    }
    // /model
    else if (cmd === '/model') {
      const all = aiConnections.flatMap((c) => c.models.map((m) => `${c.id}:${m}`));
      const hit = arg === 'auto' ? 'auto' : all.find((m) => m.slice(m.indexOf(':') + 1) === arg) || all.find((m) => arg && m.toLowerCase().includes(arg.toLowerCase()));
      if (hit) {
        await chooseModel(hit);
        addSystemMessage(`Model switched to ${modelLabel.textContent}`);
      } else {
        addSystemMessage(arg ? `No connected model is called "${arg}".` : 'Write a model name after /model, or pick one in the menu at the top.');
      }
      inputEl.value = ''; inputEl.style.height = 'auto'; return;
    }
    // /effort
    else if (cmd === '/effort') {
      const allowed = ['lo', 'medium', 'high', 'xhigh', 'max'];
      if (allowed.includes(arg)) {
        setActiveEffort(arg);
        addSystemMessage(`Effort set to ${arg}`);
      } else {
        addSystemMessage(`Available effort levels: ${allowed.join(', ')}`);
      }
      inputEl.value = ''; inputEl.style.height = 'auto'; return;
    }
    // /briefing
    else if (cmd === '/briefing') {
      inputEl.value = ''; inputEl.style.height = 'auto';
      loadBriefing(true); return;
    }
    // /canvas
    else if (cmd === '/canvas') {
      setMode('canvas', !canvasMode);
      addSystemMessage(`Canvas mode ${canvasMode ? 'enabled' : 'disabled'}.`);
      inputEl.value = ''; inputEl.style.height = 'auto'; return;
    }
    // /thinking
    else if (cmd === '/thinking') {
      setMode('thinking', !thinkingMode);
      addSystemMessage(`Thinking mode ${thinkingMode ? 'enabled' : 'disabled'}.`);
      inputEl.value = ''; inputEl.style.height = 'auto'; return;
    }
    // unknown
    else {
      addSystemMessage(`Unknown command: ${cmd}. Type / to see available commands.`);
      inputEl.value = ''; inputEl.style.height = 'auto'; return;
    }
  }

  const file = pendingFile;
  pendingFile = null;
  if (pendingFileUrl) {
    URL.revokeObjectURL(pendingFileUrl);
    pendingFileUrl = null;
  }
  closeImagePreview();
  filePreview.classList.add('hidden');
  fileNameEl.textContent = '';
  fileThumb.src = '';
  fileThumb.classList.remove('visible');
  inputEl.value = '';
  inputEl.style.height = 'auto';

  let attachments;
  if (file) {
    try { attachments = [await ChatParts.pack(file)]; } catch (err) { addSystemMessage(err.message); return; }
    text ||= `Here is ${file.name}.`;
  }
  const shown = attachments?.map((f) => (f.type.startsWith('image/') ? { name: f.name, image: `data:${f.type};base64,${f.data}` } : { name: f.name }));
  addMessage('user', text, false, true, shown && { files: shown });
  await sendToAI(text, { context, attachments });
}

sendBtn.addEventListener('click', () => (isLoading ? stopAnswer?.abort() : sendMessage()));
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});

// ── Morning briefing ──────────────────────────────────────────────────────────
async function loadBriefing(generate = false) {
  const url = generate ? '/api/briefing/generate' : '/api/briefing';
  const method = generate ? 'POST' : 'GET';
  setLoading(true);
  try {
    const res = await fetch(url, { method });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to load briefing');
    if (data.briefing) {
      addSystemMessage(`Morning Briefing — ${new Date(data.generatedAt).toLocaleTimeString()}`);
      addMessage('assistant', data.briefing, true);
    }
  } catch (err) {
    console.error('Briefing error:', err.message);
    if (generate) addSystemMessage(`Could not generate briefing: ${err.message}`);
  } finally {
    setLoading(false);
  }
}

briefingBtn.addEventListener('click', () => loadBriefing(true));

// ── Google auth ───────────────────────────────────────────────────────────────
async function checkGoogleAuth() {
  try {
    const res = await fetch('/api/auth/status');
    const { authorized } = await res.json();
    if (authorized) {
      googleBtn.title = 'Google connected';
      googleBtn.classList.add('google-connected');
    } else {
      googleBtn.title = 'Connect Google account';
    }
  } catch (err) {
    console.error('Auth check error:', err.message);
  }
}

googleBtn.addEventListener('click', () => {
  window.open('/auth/google', '_blank', 'width=500,height=600');
});

// ── Question Widget ───────────────────────────────────────────────────────────
let questionQueue = [];   // array of { question, options } objects
let questionIndex = 0;
let questionAnswers = {};

function parseQuestionsFromText(text) {
  // Parses structured question blocks from AI output:
  // [[Q: question text | A: option1 | B: option2 | ...]]
  const blocks = [];
  const re = /\[\[Q:\s*(.*?)\s*\|(.*?)\]\]/gs;
  let m;
  while ((m = re.exec(text)) !== null) {
    const question = m[1].trim();
    const options = m[2].split('|').map(o => o.trim()).filter(Boolean);
    if (question && options.length) blocks.push({ question, options });
  }
  return blocks;
}

function showQuestionWidget(questions) {
  if (!questions.length || !questionWidget) return;
  questionQueue = questions;
  questionIndex = 0;
  questionAnswers = {};
  renderQuestionStep();
  questionWidget.classList.remove('hidden');
  questionWidget.scrollIntoView({ behavior: 'smooth', block: 'end' });
}

function renderQuestionStep() {
  const q = questionQueue[questionIndex];
  if (!q) return;

  const progressEl = document.getElementById('question-progress');
  const textEl = document.getElementById('question-text');
  const optionsEl = document.getElementById('question-options');
  const nextBtn = document.getElementById('question-next-btn');
  const submitBtn = document.getElementById('question-submit-btn');

  const isLast = questionIndex === questionQueue.length - 1;

  progressEl.textContent = `Question ${questionIndex + 1} of ${questionQueue.length}`;
  textEl.textContent = q.question;
  optionsEl.innerHTML = '';

  q.options.forEach((opt, i) => {
    const btn = document.createElement('button');
    btn.className = 'q-option' + (questionAnswers[questionIndex] === i ? ' selected' : '');
    btn.innerHTML = `<span class="q-option-dot"></span>${escapeHtml(opt)}`;
    btn.addEventListener('click', () => {
      questionAnswers[questionIndex] = i;
      optionsEl.querySelectorAll('.q-option').forEach((b, bi) => {
        b.classList.toggle('selected', bi === i);
        b.querySelector('.q-option-dot').innerHTML = bi === i
          ? '<span style="width:6px;height:6px;border-radius:50%;background:#fff;display:block"></span>'
          : '';
      });
      if (isLast) {
        submitBtn.classList.remove('hidden');
        nextBtn.classList.add('hidden');
      } else {
        nextBtn.classList.remove('hidden');
        submitBtn.classList.add('hidden');
      }
    });
    optionsEl.appendChild(btn);
  });

  nextBtn.classList.toggle('hidden', isLast || questionAnswers[questionIndex] === undefined);
  submitBtn.classList.toggle('hidden', !isLast || questionAnswers[questionIndex] === undefined);

  nextBtn.onclick = () => {
    if (questionAnswers[questionIndex] === undefined) return;
    questionIndex++;
    renderQuestionStep();
    questionWidget.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  submitBtn.onclick = () => {
    const summary = questionQueue.map((q, i) => {
      const chosen = q.options[questionAnswers[i]] ?? '(no answer)';
      return `Q: ${q.question}\nA: ${chosen}`;
    }).join('\n\n');

    questionWidget.classList.add('hidden');
    questionQueue = [];
    questionAnswers = {};

    addMessage('user', `[Quiz answers]\n${summary}`);
    const planPrompt = `Based on my answers above, please create a clear step-by-step plan and then start building it.`;
    sendToAI(planPrompt, { context: summary });
  };
}

// ── Chat / Preview drag toggle (iOS-style) ────────────────────────────────────
let activeView = 'chat';
const viewToggleTrack = document.getElementById('view-toggle-track');
const viewToggleIndicator = document.getElementById('view-toggle-indicator');
const viewTogglePill = document.getElementById('view-toggle-pill');
let previewAvailable = false;

function applyView(view, snapAnimate = false) {
  activeView = view;
  const btnW = viewChatBtn.getBoundingClientRect().width;
  const targetX = view === 'preview' ? btnW : 0;

  // Always smooth — snap after drag uses shorter duration, tap uses full
  viewToggleIndicator.style.transition = snapAnimate
    ? 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1)'
    : 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
  viewToggleIndicator.style.transform = `translateX(${targetX}px)`;

  viewChatBtn.classList.toggle('active', view === 'chat');
  viewPreviewBtn.classList.toggle('active', view === 'preview');

  if (view === 'preview') {
    viewSlider.classList.add('show-preview');
    inputArea.style.display = 'none';
    loadPreview();
  } else {
    viewSlider.classList.remove('show-preview');
    inputArea.style.display = '';
  }
}

function setView(view) { applyView(view, true); }

// The Chat/Preview pill is meaningless until the AI has produced previewable code
function setPreviewAvailable(available) {
  previewAvailable = !!available;
  viewTogglePill?.classList.toggle('hidden', !previewAvailable);
  if (!previewAvailable && activeView === 'preview') applyView('chat');
  if (previewAvailable) syncToggleIndicator();
}

// Drag logic
(function () {
  let dragging = false;
  let startX = 0;
  let startView = 'chat';
  let currentDragX = 0;
  let btnW = 0;
  let isTap = false;

  function onStart(e) {
    btnW = viewChatBtn.getBoundingClientRect().width;
    startX = e.touches ? e.touches[0].clientX : e.clientX;
    startView = activeView;
    currentDragX = startView === 'preview' ? btnW : 0;
    dragging = true;
    isTap = true;
    viewToggleIndicator.style.transition = 'none';
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onEnd);
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
  }

  function onMove(e) {
    if (!dragging) return;
    if (e.cancelable) e.preventDefault();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const delta = clientX - startX;
    if (Math.abs(delta) > 4) isTap = false;
    const raw = (startView === 'preview' ? btnW : 0) + delta;
    const clamped = Math.max(0, Math.min(btnW, raw));
    currentDragX = clamped;
    viewToggleIndicator.style.transform = `translateX(${clamped}px)`;
    // Fade labels based on position
    const progress = clamped / btnW; // 0=chat, 1=preview
    viewChatBtn.style.opacity = 1 - progress * 0.4;
    viewPreviewBtn.style.opacity = 0.5 + progress * 0.5;
  }

  function onEnd(e) {
    if (!dragging) return;
    dragging = false;
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onEnd);
    document.removeEventListener('touchmove', onMove);
    document.removeEventListener('touchend', onEnd);

    viewChatBtn.style.opacity = '';
    viewPreviewBtn.style.opacity = '';

    let snapTo;
    if (isTap) {
      const target = e.target.closest('.view-toggle-btn');
      if (target === viewChatBtn) snapTo = 'chat';
      else if (target === viewPreviewBtn) snapTo = 'preview';
      else snapTo = startView === 'chat' ? 'preview' : 'chat';
    } else {
      snapTo = (currentDragX > btnW / 2) ? 'preview' : 'chat';
    }
    applyView(snapTo, true); // always animate to snap position
  }

  viewToggleTrack.addEventListener('mousedown', onStart);
  viewToggleTrack.addEventListener('touchstart', onStart, { passive: true });
})();

// Size indicator on load and resize
function syncToggleIndicator() {
  if (!viewChatBtn || !viewToggleIndicator) return;
  const w = viewChatBtn.getBoundingClientRect().width;
  if (w > 0) {
    viewToggleIndicator.style.width = w + 'px';
    // Re-apply position without animation
    viewToggleIndicator.style.transition = 'none';
    viewToggleIndicator.style.transform = `translateX(${activeView === 'preview' ? w : 0}px)`;
  }
}
window.addEventListener('resize', syncToggleIndicator);
setTimeout(syncToggleIndicator, 50);

async function loadPreview() {
  const convId = getActiveId();
  if (!convId) {
    setPreviewAvailable(false);
    return;
  }
  try {
    const res = await fetch(`/api/project/${convId}`, { credentials: 'include' });
    if (!res.ok) throw new Error(`${res.status}`);
    const data = await res.json();
    if (data.preview_html && data.preview_html.trim()) {
      previewEmpty.classList.add('hidden');
      previewFrame.srcdoc = data.preview_html;
      setPreviewAvailable(true);
    } else {
      previewEmpty.classList.remove('hidden');
      previewFrame.srcdoc = '';
      setPreviewAvailable(false);
    }
  } catch (e) {
    console.warn('loadPreview error:', e);
    previewEmpty.classList.remove('hidden');
  }
}

async function savePreview(html) {
  const convId = getActiveId();
  if (!convId || !html) return;
  try {
    const res = await fetch(`/api/project/${convId}`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ preview_html: html }),
    });
    if (!res.ok) {
      console.warn('savePreview failed:', res.status, await res.text());
      return;
    }
    // Inject directly into the iframe — no second fetch needed
    previewEmpty.classList.add('hidden');
    previewFrame.srcdoc = html;
    setPreviewAvailable(true);
  } catch (e) {
    console.warn('savePreview error:', e);
  }
}

previewRefreshBtn.addEventListener('click', loadPreview);
previewOpenBtn.addEventListener('click', () => {
  const html = previewFrame.srcdoc;
  if (!html) return;
  // A page made by the AI must not run as part of the dashboard, so the new tab holds it in a closed frame too.
  const frame = `<!doctype html><title>Preview</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe sandbox="allow-scripts allow-forms allow-modals allow-popups" srcdoc="${escapeHtml(html)}"></iframe>`;
  const blob = new Blob([frame], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank');
});
// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  const boot = document.getElementById('boot-banner');
  const setBoot = (text, state) => {
    if (!boot) return;
    boot.textContent = text;
    boot.classList.add('visible');
    boot.classList.toggle('error', state === 'error');
  };
  setBoot('Starting… contacting server');
  try {
    const readyRes = await fetch('/api/ready', { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!readyRes.ok) throw new Error(`Server ${readyRes.status}`);
    setBoot('Server ready — loading chats');
  } catch (err) {
    setBoot(err.message || 'Server not reachable', 'error');
  }

  await fetchConversations();

  // Restore from URL hash or pick most recent, else create new
  const hash = location.hash.slice(1);
  if (hash && _conversations.find(c => c.id === hash)) {
    setActiveId(hash);
  } else if (_conversations.length) {
    setActiveId(_conversations[0].id);
  } else {
    await createConversation();
  }

  renderSidebar();
  await loadCurrentConvo();
  const ask = new URLSearchParams(location.search).get('ask');
  if (ask) { history.replaceState(null, '', '/chat' + location.hash); inputEl.value = ask; inputEl.dispatchEvent(new Event('input')); inputEl.focus(); }

  // Empty chat only: greeting + optional existing briefing (never re-append on every open)
  if (!messagesEl.children.length) {
    addSystemMessage('Good to see you');
    if (!document.documentElement.dataset.lacks) await loadBriefing(false);
  }

  await syncModels();
  await checkGoogleAuth();

  // Web search is enabled by default
  setMode('web-search', true);
  boot?.classList.remove('visible');
}

init();
