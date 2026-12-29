/**
 * Max Agents — chat UI over Cursor Agents, Claude Code, and related CLIs.
 * Streams one agent run per message via SSE, renders tool calls, diffs and
 * thinking, and keeps conversation state shared across devices.
 */
import { mountThinkingOrb, ORB_LABELS } from '/lib/thinking-orbs/mount.js';
import { wireAgentTerminal } from '/max-agents-term.js?v=20260820-opencode-run';

/* ── tiny helpers ─────────────────────────────────────────────────────────── */

const APP_NAME = 'Max Agents';
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const escapeHtml = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  if (res.status === 401) { location.href = '/login'; throw new Error('auth'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function isNetworkError(err) {
  const m = String(err?.message || err || '');
  return err?.name === 'TypeError'
    || /failed to fetch|networkerror|network error|load failed|offline|aborted|internet connection|networkerror when attempting/i.test(m);
}

function friendlyNet(err) {
  if (isNetworkError(err)) return 'Reconnecting…';
  return err?.message || 'Request failed';
}

function clearReconnectToast() {
  const t = $('toast');
  if (t && /reconnecting/i.test(t.dataset.said || '')) t.classList.remove('show');
}

async function withRetry(fn, { tries = 5, delay = 400 } = {}) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      if (err?.message === 'auth') throw err;
      if (document.hidden) throw err;
      await new Promise((r) => setTimeout(r, delay * (i + 1)));
    }
  }
  throw last;
}

let toastTimer = null;
function toast(msg, { sticky = false } = {}) {
  const t = $('toast');
  if (!t) return;
  t.textContent = msg;
  t.dataset.said = msg; // the text on the page may be translated
  t.classList.add('show');
  clearTimeout(toastTimer);
  if (sticky) return;
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

function relTime(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  const d = new Date(ms);
  if (diff < 7 * 86400000) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function fmtDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  const m = Math.floor(ms / 60000);
  return `${m}m ${Math.round((ms % 60000) / 1000)}s`;
}

function fmtTokens(n) {
  if (!Number.isFinite(n)) return '';
  if (n < 1000) return String(n);
  if (n < 1000000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`;
  return `${(n / 1000000).toFixed(1)}M`;
}

const svg = (icon, extra = '') => {
  const name = String(icon || '').trim();
  if (!name || /[<>\s/]/.test(name)) return '';
  const w = /width="(\d+(?:\.\d+)?)"/.exec(extra)?.[1];
  const size = w ? `font-size:${w}px;` : '';
  return `<i class="ph ph-${name}" style="${size}line-height:1;display:inline-flex" aria-hidden="true"></i>`;
};

const ICONS = {
  chevron: 'caret-right',
  copy: 'copy',
  shell: 'terminal',
  read: 'file-text',
  edit: 'pencil-simple',
  search: 'magnifying-glass',
  list: 'list',
  todo: 'check-square',
  task: 'circle-dashed',
  web: 'globe',
  mcp: 'plugs',
  memory: 'hard-drives',
  delete: 'trash',
  tool: 'wrench',
  terminal: 'terminal-window',
  brain: 'brain',
  check: 'check',
  pin: 'push-pin',
  folder: 'folder-simple',
  rename: 'pencil-simple',
  save: 'floppy-disk',
  broom: 'broom',
  stop: 'stop',
  refresh: 'arrows-clockwise',
  redo: 'arrow-clockwise',
  x: 'x',
  more: 'dots-three-vertical',
  dashboard: 'squares-four',
  chat: 'chat',
  bell: 'bell',
  image: 'image',
  external: 'arrow-square-out',
  files: 'folder-open',
  preview: 'eye',
  browser: 'browser',
};

/* ── state ────────────────────────────────────────────────────────────────── */

const state = {
  chats: [],
  chatId: null,
  chat: null,
  messages: [],
  models: [],
  commands: [],
  workspaces: [],
  running: new Set(),
  streaming: false,
  abort: null,
  ui: { model: 'auto', mode: 'agent', effort: 'medium', cwd: '', sidebarPinned: true, showThinking: true, autoExpandTools: false, approvalMode: 'auto-review', runEverything: false, autoReview: true, pinnedModels: [], product: 'cursor-agents', pending: {}, drafts: {}, viewedAt: {}, runEndedAt: {}, updatedAt: 0 },
  contextPct: 0,
  filesEdited: 0,
  search: '',
  pop: { open: false, kind: null, items: [], sel: 0, token: '' },
  sheet: { open: false, kind: null, items: [], onPick: null },
  agentAvailable: true,
  httpsOrigin: '',
  routedModel: null,
  threadHasOlder: false,
  threadLoadingOlder: false,
};

const isMobile = () => window.matchMedia('(max-width: 900px)').matches;
let sidebarWasMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches;

const MAX_PENDING_IMAGES = 4;
const pendingImages = [];
let imagesUploading = false;
let sendInFlight = false;

const SENT_HISTORY_MAX = 5;
const sentHistory = [];
let sentHistoryIdx = -1;
let sentHistoryDraft = '';

function pushSentHistory(text) {
  const t = String(text || '').trim();
  if (!t) return;
  if (sentHistory.length && sentHistory[sentHistory.length - 1] === t) return;
  sentHistory.push(t);
  if (sentHistory.length > SENT_HISTORY_MAX) sentHistory.shift();
  sentHistoryIdx = -1;
  sentHistoryDraft = '';
}

function looksLikeImage(file, { assumeImage = false } = {}) {
  if (!file) return false;
  if (assumeImage && Number(file.size) > 24) return true;
  const type = String(file.type || '').toLowerCase();
  if (type.startsWith('image/')) return true;
  if (/\.(png|jpe?g|gif|webp|heic|heif|bmp|avif)$/i.test(file.name || '')) return true;
  // Android gallery often sends no MIME and a nameless file
  if (!type && Number(file.size) > 24 && !/\.[a-z0-9]{2,5}$/i.test(file.name || '')) return true;
  return false;
}

function pickComposerImage() {
  const input = $('image-input');
  if (!input) return;
  keepPromptOpen({ focus: false });
  try { input.value = ''; } catch {}
  input.click();
}

function attachStatusLine() {
  if (!pendingImages.length) return '';
  if (imagesUploading) {
    const n = pendingImages.length;
    const done = pendingImages.filter((p) => p.status === 'done').length;
    const cur = pendingImages.find((p) => p.status === 'uploading');
    const pct = cur ? Math.max(0, Math.min(100, cur.progress || 0)) : (done ? 100 : 0);
    return `Uploading ${Math.min(n, done + 1)}/${n} · ${pct}%`;
  }
  if (pendingImages.some((p) => p.status === 'preparing')) return 'Preparing image…';
  if (pendingImages.some((p) => p.status === 'error')) return 'Upload failed — tap send to retry';
  return `${pendingImages.length} image${pendingImages.length === 1 ? '' : 's'} ready`;
}

async function optimizeImageFile(file, { maxDim = 1600, quality = 0.82 } = {}) {
  if (!file) return file;
  if (file.type === 'image/gif') return file;
  try {
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    const scale = Math.min(1, maxDim / Math.max(width, height, 1));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close?.();
    const keepPng = file.type === 'image/png';
    const mime = keepPng ? 'image/png' : 'image/jpeg';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
    if (!blob) return file;
    if (blob.size >= file.size * 0.98 && /^image\/(jpeg|png|webp)$/i.test(file.type || '')) return file;
    const ext = mime === 'image/png' ? '.png' : '.jpg';
    const base = String(file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
    return new File([blob], `${base}${ext}`, { type: mime });
  } catch {
    return file;
  }
}

async function readImageDimensions(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const dims = { width: bitmap.width, height: bitmap.height };
    bitmap.close?.();
    return dims;
  } catch {
    return { width: null, height: null };
  }
}

function syncComposerUploadClass() {
  $('composer')?.classList.toggle('uploading', imagesUploading);
}

function clearPendingImages() {
  if (imagesUploading) return;
  for (const item of pendingImages) {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
  pendingImages.length = 0;
  renderAttachmentStrip();
  syncActionButton();
}

function removePendingImage(id) {
  if (imagesUploading) return;
  const idx = pendingImages.findIndex((p) => p.localId === id);
  if (idx < 0) return;
  const [item] = pendingImages.splice(idx, 1);
  if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
  renderAttachmentStrip();
  syncActionButton();
}

function thumbOverlayHtml(item) {
  const busy = item.status === 'preparing' || item.status === 'uploading';
  if (!busy && item.status !== 'error') return '';
  const pct = item.status === 'preparing' ? 8 : Math.max(0, Math.min(100, item.progress || 0));
  const label = item.status === 'error' ? '!' : (item.status === 'preparing' ? '…' : `${pct}%`);
  return `<div class="attach-overlay"><div class="attach-bar"><i style="width:${pct}%"></i></div><span class="attach-pct">${label}</span></div>`;
}

function updateAttachThumb(item) {
  const strip = $('attach-strip');
  const node = [...(strip?.querySelectorAll('.attach-thumb') || [])].find((n) => n.dataset.localId === item.localId);
  if (!node) {
    renderAttachmentStrip();
    return;
  }
  node.classList.toggle('busy', item.status === 'preparing' || item.status === 'uploading');
  node.classList.toggle('error', item.status === 'error');
  let overlay = node.querySelector('.attach-overlay');
  const html = thumbOverlayHtml(item);
  if (html) {
    if (!overlay) {
      node.insertAdjacentHTML('beforeend', html);
    } else {
      const bar = overlay.querySelector('.attach-bar > i');
      const pct = overlay.querySelector('.attach-pct');
      const n = item.status === 'preparing' ? 8 : Math.max(0, Math.min(100, item.progress || 0));
      if (bar) bar.style.width = `${n}%`;
      if (pct) pct.textContent = item.status === 'error' ? '!' : (item.status === 'preparing' ? '…' : `${n}%`);
    }
  } else if (overlay) {
    overlay.remove();
  }
  const label = strip?.querySelector('.attach-progress-label');
  if (label) label.textContent = attachStatusLine();
}

function renderAttachmentStrip() {
  const strip = $('attach-strip');
  if (!strip) return;
  strip.replaceChildren();
  if (!pendingImages.length) {
    strip.hidden = true;
    return;
  }
  strip.hidden = false;
  const thumbs = el('div', 'attach-thumbs');
  for (const item of pendingImages) {
    const wrap = el('div', 'attach-thumb');
    wrap.dataset.localId = item.localId;
    wrap.classList.toggle('busy', item.status === 'preparing' || item.status === 'uploading');
    wrap.classList.toggle('error', item.status === 'error');
    const img = document.createElement('img');
    img.alt = item.name || 'Attachment';
    img.src = item.previewUrl;
    wrap.appendChild(img);
    const overlay = thumbOverlayHtml(item);
    if (overlay) wrap.insertAdjacentHTML('beforeend', overlay);
    const btn = el('button', 'attach-x', '×');
    btn.type = 'button';
    btn.title = 'Remove';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      removePendingImage(item.localId);
    });
    wrap.appendChild(btn);
    thumbs.appendChild(wrap);
  }
  strip.appendChild(thumbs);
  const label = el('div', 'attach-progress-label', attachStatusLine());
  strip.appendChild(label);
}

async function preparePendingItem(item, raw) {
  try {
    const file = await Promise.race([
      optimizeImageFile(raw),
      new Promise((resolve) => setTimeout(() => resolve(raw), 8000)),
    ]);
    const dims = await Promise.race([
      readImageDimensions(file),
      new Promise((resolve) => setTimeout(() => resolve({ width: null, height: null }), 2500)),
    ]);
    if (!pendingImages.includes(item)) return;
    item.file = file;
    item.name = file.name || item.name || 'image.jpg';
    item.width = dims.width;
    item.height = dims.height;
    item.status = 'ready';
    item.progress = 0;
    item.error = null;
    updateAttachThumb(item);
  } catch (err) {
    if (!pendingImages.includes(item)) return;
    item.status = 'error';
    item.error = err?.message || 'Could not prepare image';
    updateAttachThumb(item);
  }
}

async function addPendingImages(fileList, { assumeImage = false } = {}) {
  const rawList = [...(fileList || [])];
  if (!rawList.length) return;
  const files = rawList.filter((f) => looksLikeImage(f, { assumeImage }));
  if (!files.length) {
    toast('That file isn’t an image');
    return;
  }
  if (imagesUploading) {
    toast('Wait until the current upload finishes');
    return;
  }
  const room = MAX_PENDING_IMAGES - pendingImages.length;
  if (room <= 0) {
    toast(`At most ${MAX_PENDING_IMAGES} images per message`);
    return;
  }
  const batch = files.slice(0, room);
  for (const raw of batch) {
    const item = {
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file: raw,
      name: raw.name || 'image.jpg',
      previewUrl: URL.createObjectURL(raw),
      width: null,
      height: null,
      status: 'preparing',
      progress: 0,
      error: null,
      ready: null,
    };
    item.ready = preparePendingItem(item, raw);
    pendingImages.push(item);
  }
  if (files.length > room) toast(`Only ${MAX_PENDING_IMAGES} images per message`);
  renderAttachmentStrip();
  syncActionButton();
  keepPromptOpen({ focus: true });
  await Promise.all(batch.map((_, i) => pendingImages[pendingImages.length - batch.length + i]?.ready).filter(Boolean));
}

async function waitForPendingImagesReady() {
  const waiting = pendingImages.filter((p) => p.status === 'preparing' && p.ready);
  if (waiting.length) await Promise.all(waiting.map((p) => p.ready.catch(() => {})));
}

function uploadImageFile(chatId, item) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('image', item.file, item.name || 'image.jpg');
    fd.append('name', item.name || 'image.jpg');
    if (item.width) fd.append('width', String(item.width));
    if (item.height) fd.append('height', String(item.height));
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/cursor-chats/${encodeURIComponent(chatId)}/images`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      item.progress = Math.round((e.loaded / e.total) * 100);
      updateAttachThumb(item);
    };
    xhr.onload = () => {
      if (xhr.status === 401) {
        location.href = '/login';
        reject(new Error('auth'));
        return;
      }
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(data.error || `Upload failed (${xhr.status})`));
        return;
      }
      if (!data.image) {
        reject(new Error('Upload failed'));
        return;
      }
      item.progress = 100;
      updateAttachThumb(item);
      resolve(data.image);
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.ontimeout = () => reject(new Error('Upload timed out'));
    xhr.timeout = 120000;
    xhr.send(fd);
  });
}

async function uploadPendingImages(chatId) {
  if (!pendingImages.length) return [];
  await waitForPendingImagesReady();
  if (!pendingImages.length) return [];
  imagesUploading = true;
  syncComposerUploadClass();
  syncActionButton();
  const uploaded = [];
  try {
    for (const item of [...pendingImages]) {
      if (!pendingImages.includes(item)) continue;
      item.status = 'uploading';
      item.progress = Math.max(item.progress || 0, 4);
      item.error = null;
      updateAttachThumb(item);
      try {
        const meta = await uploadImageFile(chatId, item);
        item.status = 'done';
        item.progress = 100;
        updateAttachThumb(item);
        uploaded.push(meta);
      } catch (err) {
        item.status = 'error';
        item.error = err?.message || 'Upload failed';
        updateAttachThumb(item);
        throw err;
      }
    }
    imagesUploading = false;
    clearPendingImages();
    return uploaded;
  } catch (err) {
    imagesUploading = false;
    syncComposerUploadClass();
    renderAttachmentStrip();
    syncActionButton();
    throw err;
  } finally {
    imagesUploading = false;
    syncComposerUploadClass();
    syncActionButton();
  }
}

function composerHasPayload() {
  return !!String($('input')?.value || '').trim() || pendingImages.length > 0;
}

function focusEl(node) {
  if (!node || typeof node.focus !== 'function') return;
  try { node.focus({ preventScroll: true }); }
  catch { node.focus(); }
}

function scrollChildIntoList(row) {
  const list = row?.parentElement;
  if (!row || !list) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

/* ── markdown ─────────────────────────────────────────────────────────────── */

marked.setOptions({ breaks: true, gfm: true });
const mdRenderer = new marked.Renderer();

// marked 11 calls code(code, infostring, escaped); newer versions pass a token
// object. Support both so a library bump cannot silently swallow code blocks.
mdRenderer.code = function (codeOrToken, infostring) {
  const isToken = codeOrToken && typeof codeOrToken === 'object';
  const rawText = isToken
    ? (codeOrToken.text != null ? codeOrToken.text : (codeOrToken.raw || ''))
    : String(codeOrToken == null ? '' : codeOrToken);
  const langRaw = isToken ? (codeOrToken.lang || codeOrToken.language) : infostring;
  const lang = String(langRaw || '').toLowerCase().trim().split(/\s+/)[0];
  // A fence can still be unclosed mid-stream, so strip any leftover markers
  const code = rawText.replace(/^```[^\n]*\n?/, '').replace(/```\s*$/, '');
  if (!code.trim()) return '';
  let body;
  try {
    const canHighlight = code.length <= 8000 && lang && hljs.getLanguage(lang);
    body = canHighlight ? hljs.highlight(code, { language: lang }).value : escapeHtml(code);
  } catch {
    body = escapeHtml(code);
  }
  const isPreviewLang = ['html','htm','css','scss','less','javascript','js','jsx','tsx','ts','vue','svelte'].includes(lang) || /<!doctype|<html/i.test(code);
  const previewBtn = isPreviewLang ? `<button class="mini-btn" data-preview-code="1" title="Open in preview panel">${svg(ICONS.preview)}Preview</button>` : '';
  return `<div class="code-wrap"><div class="code-head"><span class="code-lang">${escapeHtml(lang || 'code')}</span>`
    + `<span style="display:flex;gap:6px;">${previewBtn}<button class="mini-btn" data-copy-code="1">${svg(ICONS.copy)}Copy</button></span></div>`
    + `<pre><code class="hljs">${body}</code></pre></div>`;
};

mdRenderer.link = function (hrefOrToken, title, text) {
  const isToken = hrefOrToken && typeof hrefOrToken === 'object';
  const href = String((isToken ? hrefOrToken.href : hrefOrToken) || '');
  const label = (isToken ? hrefOrToken.text : text) || href;
  const ext = /^https?:\/\//.test(href);
  return `<a href="${escapeHtml(href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
};

marked.use({ renderer: mdRenderer });

function loosenAssistantMarkdown(text) {
  const s = String(text || '');
  return s.split(/(```[\s\S]*?```)/g).map((part, i) => {
    if (i % 2 === 1 || part.startsWith('```')) return part;
    return part
      .replace(/([^\n])\n(#{1,6}\s)/g, '$1\n\n$2')
      .replace(/([^\n])\n([-*+] )/g, '$1\n\n$2')
      .replace(/([^\n])\n(\d+\. )/g, '$1\n\n$2')
      .replace(/\n{3,}/g, '\n\n');
  }).join('');
}

function renderMarkdown(text) {
  try {
    return marked.parse(loosenAssistantMarkdown(text));
  } catch {
    return `<p>${escapeHtml(text)}</p>`;
  }
}

/* ── sidebar list ─────────────────────────────────────────────────────────── */

function groupLabel(ms) {
  if (!ms) return 'Older';
  const now = new Date();
  const then = new Date(ms);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= startOfToday) return 'Today';
  if (ms >= startOfToday - 86400000) return 'Yesterday';
  if (ms >= startOfToday - 7 * 86400000) return 'Previous 7 days';
  if (then.getFullYear() === now.getFullYear()) return 'Older';
  return String(then.getFullYear());
}

function filteredChats() {
  const q = state.search.trim().toLowerCase();
  const product = currentProductId();
  return state.chats.filter((c) => {
    if (isBlankListEntry(c)) return false;
    const cProd = c.product || (String(c.id || '').startsWith('claude:') || c.source === 'claude-cli'
      ? 'claude-code'
      : 'cursor-agents');
    if (cProd !== product) return false;
    if (!q) return true;
    return String(c.title || '').toLowerCase().includes(q)
      || String(c.lastPrompt || '').toLowerCase().includes(q)
      || String(c.cwd || '').toLowerCase().includes(q);
  });
}

const CHAT_LIST_INITIAL = 10;
const CHAT_LIST_STEP = 5;
let chatListShown = CHAT_LIST_INITIAL;
let chatListPaintGen = 0;
let threadPaintGen = 0;

/** Staged page reveal: composer → chrome/suggestions → sidebar chats one-by-one */
const BOOT = {
  sidebarDelayMs: 720,
  chromeDelayMs: 160,
  chatStaggerMs: 72,
  msgTail: 2,
  theater: true,
};

const THREAD_PAGE = 3;
const THREAD_OLDER = 12;

function setBootStage(stage) {
  const body = document.body;
  body.classList.remove('boot-stage-0', 'boot-stage-1', 'boot-stage-2', 'boot-done');
  if (stage >= 0 && stage <= 2) body.classList.add(`boot-stage-${stage}`);
  if (stage >= 2) {
    body.classList.add('boot-done');
    body.classList.remove('booting');
    $('search')?.removeAttribute('readonly');
  }
}

function buildChatListNodes() {
  const chats = filteredChats();
  if (!chats.length) return [];

  let visible = chats.slice(0, chatListShown);
  if (state.chatId && !visible.some((c) => c.id === state.chatId)) {
    const extra = chats.find((c) => c.id === state.chatId);
    if (extra && !isBlankListEntry(extra)) visible = [...visible, extra];
  }

  const pinned = visible.filter((c) => c.pinned);
  const rest = visible.filter((c) => !c.pinned);
  const nodes = [];

  if (pinned.length) {
    nodes.push(el('div', 'list-label', 'Pinned'));
    for (const c of pinned) nodes.push(chatRow(c));
  }
  let lastGroup = '';
  for (const c of rest) {
    const g = groupLabel(c.updatedAt);
    if (g !== lastGroup) {
      nodes.push(el('div', 'list-label', g));
      lastGroup = g;
    }
    nodes.push(chatRow(c));
  }
  return nodes;
}

function destroyRunOrb(row) {
  if (!row) return;
  try { row._runOrb?.destroy(); } catch {}
  row._runOrb = null;
}

function destroyChatListOrbs(list) {
  if (!list) return;
  for (const row of list.querySelectorAll('.chat-row')) destroyRunOrb(row);
}

function renderChatList({ animateIn = false } = {}) {
  const list = $('chat-list');
  if (!list) return;
  const y = list.scrollTop;
  const gen = ++chatListPaintGen;
  const chats = filteredChats();
  destroyChatListOrbs(list);
  list.replaceChildren();

  if (!chats.length) {
    const empty = el('div', 'pop-empty', state.search ? 'No conversations match.' : 'No conversations yet.');
    if (animateIn) {
      empty.classList.add('boot-enter');
      empty.style.animationDelay = '0.08s';
    }
    list.appendChild(empty);
    return;
  }

  const nodes = buildChatListNodes();
  const finish = () => {
    if (gen !== chatListPaintGen) return;
    list.scrollTop = animateIn ? 0 : y;
    requestAnimationFrame(() => {
      if (gen !== chatListPaintGen) return;
      const elist = $('chat-list');
      if (!elist) return;
      if (chatListShown >= filteredChats().length) return;
      if (elist.scrollHeight > elist.clientHeight + 12) return;
      chatListShown = Math.min(filteredChats().length, chatListShown + CHAT_LIST_STEP);
      renderChatList({ animateIn: false });
    });
  };

  if (!animateIn) {
    const frag = document.createDocumentFragment();
    for (const node of nodes) frag.appendChild(node);
    list.appendChild(frag);
    finish();
    return;
  }

  let i = 0;
  const drip = () => {
    if (gen !== chatListPaintGen) {
      for (let j = i; j < nodes.length; j++) destroyRunOrb(nodes[j]);
      return;
    }
    if (i >= nodes.length) {
      finish();
      return;
    }
    const node = nodes[i];
    i += 1;
    node.classList.add(node.classList.contains('chat-row') ? 'chat-row-enter' : 'boot-enter');
    list.appendChild(node);
    setTimeout(drip, BOOT.chatStaggerMs);
  };
  drip();
}

function loadMoreChats() {
  const total = filteredChats().length;
  if (chatListShown >= total) return;
  chatListShown = Math.min(total, chatListShown + CHAT_LIST_STEP);
  renderChatList();
}

function timeMap(v) {
  if (!v || typeof v !== 'object') return {};
  const out = {};
  for (const [id, t] of Object.entries(v)) {
    const n = Number(t);
    if (id && Number.isFinite(n) && n > 0) out[id] = n;
  }
  return out;
}

let viewedClearTimer = 0;
let viewedClearChatId = null;

function chatShowsUnreadDot(chatId) {
  if (!chatId || state.running.has(chatId)) return false;
  const ended = Number((state.ui.runEndedAt || {})[chatId] || 0);
  const viewed = Number((state.ui.viewedAt || {})[chatId] || 0);
  return ended > 0 && viewed < ended;
}

function markChatViewed(chatId = state.chatId) {
  if (!chatId) return;
  const viewedAt = { ...(state.ui.viewedAt || {}), [chatId]: Date.now() };
  state.ui.viewedAt = viewedAt;
  queueUiSync({ viewedAt });
  renderChatList();
}

function scheduleMarkChatViewed(chatId = state.chatId) {
  if (!chatId) return;
  clearTimeout(viewedClearTimer);
  viewedClearChatId = chatId;
  if (!chatShowsUnreadDot(chatId)) {
    markChatViewed(chatId);
    return;
  }
  renderChatList();
  viewedClearTimer = setTimeout(() => {
    viewedClearTimer = 0;
    if (state.chatId === chatId && viewedClearChatId === chatId) markChatViewed(chatId);
  }, 2800);
}

function markChatRunEnded(chatId) {
  if (!chatId) return;
  const now = Date.now();
  const runEndedAt = { ...(state.ui.runEndedAt || {}), [chatId]: now };
  state.ui.runEndedAt = runEndedAt;
  const patch = { runEndedAt };
  if (isViewing(chatId)) {
    const viewedAt = { ...(state.ui.viewedAt || {}), [chatId]: now };
    state.ui.viewedAt = viewedAt;
    patch.viewedAt = viewedAt;
  }
  queueUiSync(patch);
  renderChatList();
}

function chatRow(chat) {
  const row = el('button', 'chat-row');
  row.type = 'button';
  row.dataset.id = chat.id;
  if (chat.id === state.chatId) row.classList.add('active');

  const top = el('div', 'chat-row-top');
  if (state.running.has(chat.id)) {
    const host = el('span', 'run-orb');
    top.appendChild(host);
    row._runOrb = mountThinkingOrb(host, { state: 'working', size: 20, theme: document.documentElement.dataset.mode === 'light' ? 'light' : 'dark' });
  } else if (chatShowsUnreadDot(chat.id)) {
    top.appendChild(el('span', 'chat-done-dot'));
  }
  top.appendChild(el('div', 'chat-row-title', chat.title || 'New chat'));
  if (chat.source === 'cli') {
    const tag = el('span', 'tag', chat.imported ? 'cli' : 'term');
    tag.title = chat.imported ? 'Started in a Cursor terminal' : 'Terminal session — tap to resume here';
    top.appendChild(tag);
  }
  row.appendChild(top);

  const menuBtn = el('button', 'row-menu-btn');
  menuBtn.type = 'button';
  menuBtn.title = 'Actions';
  menuBtn.innerHTML = '<i class="ph ph-dots-three-vertical" aria-hidden="true"></i>';
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    openChatMenu(chat, menuBtn.getBoundingClientRect());
  });
  row.appendChild(menuBtn);

  row.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openChatMenu(chat, menuBtn.getBoundingClientRect());
  });
  row.addEventListener('selectstart', (e) => e.preventDefault());

  row.addEventListener('click', () => selectChat(chat.id));
  return row;
}

let homeDir = '';
let agentTermApi = { syncCwd() {}, placePeek() {} };
function shortPath(p) {
  const s = String(p || '');
  if (homeDir && s === homeDir) return '~';
  if (homeDir && s.startsWith(homeDir + '/')) return '~' + s.slice(homeDir.length);
  return s;
}

/* ── thread rendering ─────────────────────────────────────────────────────── */

const SUGGESTIONS = [
  ['Explain this project', 'Read the files in this folder and explain how it is put together.'],
  ['Check services', 'Which systemd services are failing right now? Show me the relevant logs.'],
  ['Find a bug', 'Look through the recent changes here and point out anything that looks wrong.'],
  ['Disk & memory', 'Show disk usage and the top memory consumers on this machine.'],
];

function emptyStateCopy() {
  return 'Ask anything about this project, or pick a starting point.';
}

function syncHeroBackground() {
  const main = $('main');
  if (!main) return;
  const thread = $('thread');
  const show = !!thread?.querySelector('#empty');
  main.classList.toggle('hero-visible', show);
}

function appendLiveAndPending(thread) {
  const L = lives.get(state.chatId);
  if (L?.wrap) {
    thread.appendChild(L.wrap);
  } else if (L?.completedMsg) {
    const done = L.completedMsg;
    const already = (state.messages || []).some((m) => (
      (done.id && m.id === done.id)
      || (m.role === 'assistant' && String(m.content || '') === String(done.content || ''))
    ));
    if (!already) thread.appendChild(renderMessage(done));
    else L.completedMsg = null;
  }
  renderPendingMessages();
}

function renderThread({ immediate = false } = {}) {
  const thread = $('thread');
  threadPaintGen += 1;
  parkLiveWraps(thread);
  thread.replaceChildren();

  if (!state.chat) {
    thread.appendChild(renderEmptyState());
    syncHeroBackground();
    syncCompactingUi();
    return;
  }
  if (!state.messages.length) {
    const L = lives.get(state.chatId);
    if (L?.wrap || pendingList().length) {
      if (state.threadHasOlder) thread.appendChild(olderSentinel());
      if (L?.wrap) thread.appendChild(L.wrap);
      renderPendingMessages();
      syncHeroBackground();
      syncCompactingUi();
      return;
    }
    thread.appendChild(renderEmptyState());
    syncHeroBackground();
    syncCompactingUi();
    return;
  }

  if (state.threadHasOlder) thread.appendChild(olderSentinel());
  for (const msg of state.messages) thread.appendChild(renderMessage(msg));
  appendLiveAndPending(thread);
  syncHeroBackground();
  if (!immediate) {
    stickToBottom = true;
    scrollToBottom(true);
  }
  syncCompactingUi();
  try {
    const blocks = extractCodeBlocksFromThread();
    const hasPreview = blocks.some((b) => ['html','htm','css','js','javascript','jsx','tsx'].includes(b.lang) || /<!doctype|<html/i.test(b.code));
    $('preview-btn')?.classList.toggle('has-preview', hasPreview);
    if (hasPreview) {
      const html = buildPreviewHtmlFromBlocks(blocks);
      if (html.trim() && html !== rightPreviewHtmlCache) {
        rightPreviewHtmlCache = html;
        if (isRightPanelOpen() && rightPanel.tab === 'preview') renderPreviewFromHtml(html, `${blocks.length} blocks`);
      }
    }
  } catch {}
}

function olderSentinel() {
  const b = el('button', 'thread-older');
  b.type = 'button';
  b.id = 'thread-older';
  b.textContent = state.threadLoadingOlder ? 'Loading earlier messages…' : 'Load earlier messages';
  b.disabled = !!state.threadLoadingOlder;
  b.addEventListener('click', (e) => {
    e.preventDefault();
    loadOlderMessages();
  });
  return b;
}

function applyMessagePage(data, { appendOlder = false } = {}) {
  const incoming = data.messages || [];
  if (appendOlder) {
    const have = new Set((state.messages || []).map((m) => m.id));
    const older = incoming.filter((m) => m.id != null && !have.has(m.id));
    if (!older.length) {
      state.threadHasOlder = false;
      return [];
    }
    state.messages = [...older, ...(state.messages || [])];
    state.threadHasOlder = data.hasOlder != null ? !!data.hasOlder : older.length >= THREAD_OLDER;
    return older;
  }
  if (data.hasOlder != null) {
    state.messages = incoming;
    state.threadHasOlder = !!data.hasOlder;
    return incoming;
  }
  state.threadHasOlder = incoming.length > THREAD_PAGE;
  state.messages = incoming.slice(-THREAD_PAGE);
  return state.messages;
}

async function loadOlderMessages() {
  if (!state.chatId || !state.threadHasOlder || state.threadLoadingOlder) return;
  const oldest = state.messages[0]?.id;
  if (oldest == null) return;
  state.threadLoadingOlder = true;
  const btn = $('thread-older');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Loading earlier messages…';
  }
  const box = $('messages');
  const prevH = box?.scrollHeight || 0;
  const prevTop = box?.scrollTop || 0;
  try {
    const data = await api(
      `/api/cursor-chats/${encodeURIComponent(state.chatId)}?limit=${THREAD_OLDER}&before=${encodeURIComponent(oldest)}`
    );
    if (data.chat?.id && data.chat.id !== state.chatId) return;
    const older = applyMessagePage(data, { appendOlder: true });
    const thread = $('thread');
    if (thread && older.length) {
      const sentinel = $('thread-older');
      const anchor = sentinel ? sentinel.nextSibling : thread.firstChild;
      const frag = document.createDocumentFragment();
      for (const msg of older) frag.appendChild(renderMessage(msg));
      thread.insertBefore(frag, anchor);
      if (box) box.scrollTop = prevTop + (box.scrollHeight - prevH);
    }
    if (!state.threadHasOlder) $('thread-older')?.remove();
    else if (btn) {
      btn.disabled = false;
      btn.textContent = 'Load earlier messages';
    }
  } catch (err) {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Load earlier messages';
    }
    toast(friendlyNet(err));
  } finally {
    state.threadLoadingOlder = false;
  }
}

function renderEmptyState() {
  const wrap = el('div');
  wrap.id = 'empty';
  const copy = (() => {
    try { return emptyStateCopy(); } catch { return 'Ask anything, or pick a starting point.'; }
  })();
  wrap.innerHTML = `
    <img class="mark" src="${(PRODUCTS.find((x) => x.id === currentProductId()) || PRODUCTS[0]).icon}" alt="">
    <p>${escapeHtml(copy)}</p>`;
  if (!state.agentAvailable) {
    const p = PRODUCTS.find((x) => x.id === currentProductId()) || PRODUCTS[0];
    wrap.querySelector('p').remove();
    const need = el('div', 'need-cli');
    need.innerHTML = `<b>${p.label} is not on this computer yet</b>
      <ol><li>Install it: <a href="${p.site}" target="_blank" rel="noopener noreferrer">${p.label} install guide</a></li>
      <li>Open <a href="/terminal">Terminal</a>, run <code>${p.login}</code> and sign in with your own account</li>
      <li>Come back here and reload the page</li></ol>`;
    wrap.appendChild(need);
    return wrap;
  }
  const grid = el('div', 'suggestions');
  for (const [title, prompt] of SUGGESTIONS) {
    const b = el('button', 'suggestion');
    b.type = 'button';
    b.innerHTML = `<b>${escapeHtml(title)}</b>${escapeHtml(prompt)}`;
    b.addEventListener('click', () => {
      $('input').value = window.MaximusLanguage?.translate?.(prompt) || prompt;
      autoGrow();
      send();
    });
    grid.appendChild(b);
  }
  wrap.appendChild(grid);
  return wrap;
}

function halfPreview(text) {
  const t = String(text || '');
  if (t.length < 90) return null;
  const cut = Math.max(48, Math.ceil(t.length * 0.5));
  let slice = t.slice(0, cut);
  const sp = slice.lastIndexOf(' ');
  if (sp > 40) slice = slice.slice(0, sp);
  return `${slice.replace(/[\s.,;:]+$/, '')}…`;
}

function collapsibleBubble(text, className = 'bubble') {
  const full = String(text || '');
  const preview = halfPreview(full);
  const bubble = el('div', className, preview || full);
  if (!preview) return bubble;
  bubble.classList.add('clipped');
  const wrap = el('div', 'msg-clip');
  wrap.appendChild(bubble);
  const more = el('button', 'view-full-msg', 'View full message');
  more.type = 'button';
  more.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const open = wrap.classList.toggle('open');
    bubble.textContent = open ? full : preview;
    bubble.classList.toggle('clipped', !open);
    more.textContent = open ? 'Show less' : 'View full message';
  });
  wrap.appendChild(more);
  return wrap;
}

function isCompactSummaryMsg(msg) {
  if (!msg || msg.role !== 'system') return false;
  return /Conversation Summary|Context compacted|Context summarized/i.test(String(msg.content || ''));
}

function compactSummaryBody(content) {
  let t = String(content || '');
  t = t.replace(/^##\s*Conversation Summary\s*/i, '');
  t = t.replace(/^Context (?:compacted|summarized)[^\n]*\n+/i, '');
  t = t.replace(/\n*\*?\[(?:Context compacted[^\]]*|Continue from this summary)\]\*?\s*$/i, '');
  return t.trim();
}

function renderCompactSummary(msg) {
  const wrap = el('div', 'msg msg-summary');
  if (msg.id != null) wrap.dataset.msgId = String(msg.id);
  const rule = el('div', 'summary-rule');
  wrap.appendChild(rule);

  const card = el('div', 'summary-card');
  const head = el('button', 'summary-head');
  head.type = 'button';
  head.innerHTML = `<span class="summary-title">Conversation summary</span>${svg('caret-down', 'width="14"')}`;
  const body = el('div', 'summary-body prose');
  const raw = compactSummaryBody(msg.content);
  body.innerHTML = renderMarkdown(raw || msg.content || '');
  head.addEventListener('click', () => {
    const open = card.classList.toggle('open');
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  card.classList.add('open');
  head.setAttribute('aria-expanded', 'true');
  card.appendChild(head);
  card.appendChild(body);
  wrap.appendChild(card);

  const rule2 = el('div', 'summary-rule');
  wrap.appendChild(rule2);
  return wrap;
}

function renderMessage(msg, { thinkingLive = false } = {}) {
  if (isCompactSummaryMsg(msg)) return renderCompactSummary(msg);
  if (msg.role === 'user') {
    const wrap = el('div', 'msg msg-user');
    if (msg.id != null) wrap.dataset.msgId = String(msg.id);
    const stack = el('div', 'msg-user-stack');
    const attachments = Array.isArray(msg.attachments) ? msg.attachments : [];
    if (attachments.length) {
      const imgs = el('div', 'msg-images');
      for (const att of attachments) {
        const img = document.createElement('img');
        img.className = 'msg-img';
        img.loading = 'lazy';
        img.alt = att.name || 'Image';
        img.src = att.url
          || `/api/cursor-chats/${encodeURIComponent(state.chatId || msg.chatId || '')}/images/${encodeURIComponent(att.file)}`;
        img.addEventListener('click', () => window.open(img.src, '_blank', 'noopener'));
        imgs.appendChild(img);
      }
      stack.appendChild(imgs);
    }
    if (msg.content) stack.appendChild(collapsibleBubble(msg.content));
    else if (!attachments.length) stack.appendChild(el('div', 'bubble', ''));
    wrap.appendChild(stack);
    return wrap;
  }
  if (msg.role === 'system') {
    const wrap = el('div', 'msg msg-system');
    if (msg.id != null) wrap.dataset.msgId = String(msg.id);
    wrap.appendChild(el('div', 'bubble', msg.content || ''));
    return wrap;
  }

  const wrap = el('div', 'msg msg-assistant');
  if (msg.id != null) wrap.dataset.msgId = String(msg.id);
  if (msg.isError) wrap.classList.add('errored');

  if (msg.thinking && state.ui.showThinking) {
    wrap.appendChild(renderThinking(msg.thinking, false, { liveOrb: thinkingLive }));
  }
  const tools = msg.toolCalls || [];
  const questionTool = tools.find((t) => isQuestionTool(t));
  const actions = tools.filter((t) => !isTodoTool(t) && !isQuestionTool(t));
  const todoTool = latestTodoToolFrom(tools);
  if (actions.length) {
    wrap.appendChild(renderActionsFold(actions, {
      open: !!state.ui.autoExpandTools,
      live: false,
    }));
  }
  if (todoTool && summarizeTodos(todosFromTool(todoTool)).counts.total) {
    wrap.appendChild(renderTodoFold(todoTool, { open: false, live: false }));
  }
  if (questionTool && questionsFromTool(questionTool).length) {
    wrap.appendChild(renderQuestionFold(questionTool, { open: true, live: false }));
  }

  const body = el('div', 'body prose');
  body.innerHTML = renderMarkdown(msg.content || '');
  wrap.appendChild(body);

  wrap.appendChild(renderMessageFoot(msg));
  return wrap;
}

/** Footer in/out — window-ish occupancy, not cumulative multi-tool billing. */
function messageFootTokens(msg) {
  const u = msg.usage || {};
  if (!u || typeof u !== 'object') return { inTok: null, outTok: null };
  const outRaw = Number(u.outputTokens ?? u.output_tokens);
  const limit = contextLimitForAgentModel(
    u.resolvedModel || msg.model || state.routedModel || state.chat?.model || state.ui.model,
  );
  const tools = (msg.toolCalls || []).length;
  let inTok = billedContextTokens(u);
  const total = Number(u.totalTokens ?? u.total_tokens);
  // OpenCode often reports tiny input_tokens + a useful total_tokens window figure.
  if ((!inTok || inTok < 64) && Number.isFinite(total) && total > 0) {
    inTok = Math.max(0, total - (Number.isFinite(outRaw) ? outRaw : 0));
  }
  // Cursor/Claude agent `result.usage` sums every LLM round in the turn — cache
  // reads alone can hit hundreds of thousands. That is billing, not context size.
  if (tools > 0 || inTok > limit) {
    const msgs = state.messages || [];
    const idx = msgs.findIndex((m) => m === msg || (msg.id != null && m.id === msg.id));
    // On first paint the message may not be in state.messages yet — include it.
    const slice = idx >= 0 ? msgs.slice(0, idx + 1) : [...msgs, msg];
    const estimated = estimateConversationTokens(slice);
    if (estimated > 0) inTok = estimated;
    else if (inTok > limit) inTok = limit;
  }
  let outTok = Number.isFinite(outRaw) && outRaw >= 0 ? outRaw : null;
  if (outTok == null && msg.content) outTok = Math.ceil(String(msg.content).length / 4);
  return {
    inTok: Number.isFinite(inTok) && inTok > 0 ? inTok : null,
    outTok,
  };
}

function renderMessageFoot(msg) {
  const foot = el('div', 'msg-foot');
  const bits = [];
  if (msg.model) bits.push(msg.model);
  if (msg.durationMs) bits.push(fmtDuration(msg.durationMs));
  const { inTok, outTok } = messageFootTokens(msg);
  if (inTok != null || outTok != null) {
    bits.push(`${fmtTokens(inTok || 0)} in · ${fmtTokens(outTok || 0)} out`);
  }
  if (msg.cancelled) bits.push('stopped');
  bits.forEach((b, i) => {
    if (i) foot.appendChild(el('span', 'sep', '·'));
    foot.appendChild(el('span', null, b));
  });

  const acts = el('div', 'acts');
  const copyBtn = el('button', 'mini-btn');
  copyBtn.type = 'button';
  copyBtn.innerHTML = `${svg(ICONS.copy)}Copy`;
  copyBtn.addEventListener('click', () => copyText(msg.content || '', copyBtn));
  acts.appendChild(copyBtn);
  if (msg.isError) {
    const redoBtn = el('button', 'mini-btn redo');
    redoBtn.type = 'button';
    redoBtn.title = 'Redo response';
    redoBtn.innerHTML = `${svg(ICONS.redo)}Redo`;
    redoBtn.addEventListener('click', () => redoFailedReply(msg));
    acts.appendChild(redoBtn);
  }
  foot.appendChild(acts);
  return foot;
}

function lastUserPromptBefore(msg) {
  const list = state.messages || [];
  const idx = list.indexOf(msg);
  const end = idx >= 0 ? idx : list.length;
  for (let i = end - 1; i >= 0; i -= 1) {
    if (list[i]?.role === 'user') return String(list[i].content || '').trim();
  }
  return '';
}

async function redoFailedReply(msg) {
  if (state.streaming) { toast('Stop the running turn first.'); return; }
  const prompt = lastUserPromptBefore(msg);
  if (!prompt) { toast('Nothing to retry'); return; }
  await send(prompt, { retry: true });
}

function wrapFold(inner) {
  const fold = el('div', 'fold');
  fold.appendChild(inner);
  return fold;
}

function renderWorkFold({ title, icon, open = false, live = false } = {}) {
  const box = el('div', `work-fold${live ? ' live' : ''}`);
  if (open) box.classList.add('open');
  const head = el('button', 'work-fold-head');
  head.type = 'button';
  const ico = el('span', 'work-fold-ico');
  ico.innerHTML = svg(icon, 'width="16" height="16"');
  head.appendChild(ico);
  const titleEl = el('span', 'work-fold-title', title);
  head.appendChild(titleEl);
  const chev = el('span', 'chev');
  chev.innerHTML = svg(ICONS.chevron, 'width="13" height="13"');
  head.appendChild(chev);
  const inner = el('div', 'work-fold-inner');
  head.addEventListener('click', () => box.classList.toggle('open'));
  box.appendChild(head);
  box.appendChild(wrapFold(inner));
  box._titleEl = titleEl;
  box._inner = inner;
  box._setTitle = (t) => { titleEl.textContent = t; };
  return box;
}

function renderActionsFold(tools, { open = false, live = false } = {}) {
  const groups = groupActionTools((tools || []).filter((t) => !isTodoTool(t)));
  const n = groups.length;
  const box = renderWorkFold({
    title: n ? `Actions · ${n}` : 'Actions',
    icon: ICONS.list,
    open,
    live,
  });
  box.classList.add('actions-fold');
  if (live) bindStickScroll(box._inner);
  for (const g of groups) {
    box._inner.appendChild(renderToolCard(actionCardTool(g), { preferClosed: !live && !open }));
  }
  return box;
}

function actionGroupKey(tool) {
  const kind = String(tool?.kind || 'tool').toLowerCase();
  const title = String(tool?.title || '').trim().toLowerCase();
  const head = (title.split(/[\s:(/]+/)[0] || kind).slice(0, 40);
  return `${kind}:${head}`;
}

function groupActionTools(tools) {
  const groups = [];
  const byKey = new Map();
  for (const tool of tools || []) {
    if (!tool || isTodoTool(tool)) continue;
    const key = actionGroupKey(tool);
    let g = byKey.get(key);
    if (!g) {
      g = { key, tools: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.tools.push(tool);
  }
  return groups;
}

function actionCardTool(group) {
  const list = group?.tools || [];
  const running = list.find((t) => t.status === 'running');
  const latest = running || list[list.length - 1];
  if (!latest) return latest;
  const count = list.length;
  if (count <= 1) return latest;
  const short = String(latest.title || latest.kind || 'Tool').trim().split(/[\s:(/]+/)[0] || 'Tool';
  const hideDetails = !running;
  return {
    ...latest,
    title: short,
    command: hideDetails ? '' : latest.command,
    target: hideDetails ? '' : latest.target,
    _count: count,
    status: running ? 'running' : latest.status,
  };
}

function isTodoTool(tool) {
  return String(tool?.kind || '').toLowerCase() === 'todo';
}

function todosFromTool(tool) {
  if (!tool) return [];
  const raw = tool.args?.todos || tool.todos || tool.result?.todos || [];
  return Array.isArray(raw) ? raw : [];
}

function latestTodoToolFrom(tools) {
  let last = null;
  for (const tool of tools || []) {
    if (isTodoTool(tool) && todosFromTool(tool).length) last = tool;
  }
  return last;
}

function summarizeTodos(todos) {
  const counts = { total: 0, pending: 0, in_progress: 0, completed: 0, cancelled: 0 };
  const items = (todos || []).map((t) => {
    const status = normalizeTodoStatus(t?.status);
    counts.total += 1;
    counts[status] += 1;
    return {
      id: String(t?.id || ''),
      content: String(t?.content || '(untitled task)'),
      status,
    };
  });
  const active = counts.in_progress + counts.pending;
  return { items, counts, finished: counts.total > 0 && active === 0 };
}

function todoFoldTitle(summary) {
  const { counts } = summary || { counts: {} };
  if (!counts.total) return 'To-do';
  if (summary.finished) return `To-do · ${counts.completed} done`;
  return `To-do · ${counts.completed}/${counts.total}`;
}

function renderTodoList(summary) {
  const list = el('div', 'todo-list');
  for (const t of summary.items) {
    const row = el('div', `todo-item status-${t.status}`);
    const mark = el('span', 'todo-mark');
    mark.textContent = t.status === 'completed'
      ? '✔'
      : t.status === 'in_progress'
        ? '◐'
        : t.status === 'cancelled'
          ? '✕'
          : '○';
    row.appendChild(mark);
    row.appendChild(el('span', 'todo-text', t.content));
    list.appendChild(row);
  }
  return list;
}

function renderTodoFold(tool, { open = false, live = false } = {}) {
  const summary = summarizeTodos(todosFromTool(tool));
  const box = renderWorkFold({
    title: todoFoldTitle(summary),
    icon: ICONS.todo,
    open: live ? !summary.finished : open,
    live,
  });
  box.classList.add('todo-fold');
  if (summary.counts.total) box._inner.appendChild(renderTodoList(summary));
  box._summary = summary;
  return box;
}

function isQuestionTool(tool) {
  return String(tool?.kind || '').toLowerCase() === 'question';
}
function questionsFromTool(tool) {
  if (!tool) return [];
  const raw = tool.args?.questions || tool.questions || tool.args?.question || [];
  if (Array.isArray(raw)) {
    return raw.map((q, i) => {
      if (typeof q === 'string') return { id: `q-${i+1}`, question: q, options: [] };
      return {
        id: String(q?.id || `q-${i+1}`),
        question: String(q?.question || q?.prompt || q?.text || ''),
        options: Array.isArray(q?.options) ? q.options : Array.isArray(q?.choices) ? q.choices : [],
        multi: !!q?.multi,
      };
    }).filter((q) => q.question);
  }
  const single = tool.args?.question || tool.args?.prompt;
  if (single) return [{ id: 'q-1', question: String(single), options: Array.isArray(tool.args?.options) ? tool.args.options : [] }];
  return [];
}
function renderQuestionFold(tool, { open = true, live = false } = {}) {
  const questions = questionsFromTool(tool);
  const count = questions.length;
  const box = renderWorkFold({
    title: count === 1 ? 'Question · needs answer' : `Questions · ${count} need answers`,
    icon: ICONS.brain,
    open,
    live,
  });
  box.classList.add('question-fold');
  box.dataset.callId = tool.callId || tool.callID || '';
  const list = el('div', 'question-list');
  for (const q of questions) {
    const item = el('div', 'question-item');
    item.appendChild(el('div', 'question-text', q.question));
    if (q.options && q.options.length) {
      const opts = el('div', 'question-options');
      for (const opt of q.options) {
        const label = typeof opt === 'string' ? opt : String(opt.label || opt.text || '');
        const desc = typeof opt === 'string' ? '' : String(opt.description || '');
        const btn = el('button', 'question-opt');
        btn.type = 'button';
        btn.dataset.value = label;
        btn.dataset.callId = box.dataset.callId;
        btn.dataset.qid = q.id;
        btn.innerHTML = `<span class="qo-label">${escapeHtml(label)}</span>${desc ? `<span class="qo-desc">${escapeHtml(desc)}</span>` : ''}`;
        btn.addEventListener('click', () => handleQuestionAnswer(box.dataset.callId, q.id, label));
        opts.appendChild(btn);
      }
      item.appendChild(opts);
    } else {
      const row = el('div', 'question-free');
      const input = el('input', 'question-input');
      input.type = 'text';
      input.placeholder = 'Type answer…';
      input.dataset.callId = box.dataset.callId;
      input.dataset.qid = q.id;
      const sendBtn = el('button', 'question-send');
      sendBtn.type = 'button';
      sendBtn.textContent = 'Send';
      const doSend = () => {
        const v = input.value.trim();
        if (!v) return;
        handleQuestionAnswer(box.dataset.callId, q.id, v);
      };
      sendBtn.addEventListener('click', doSend);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSend(); } });
      row.appendChild(input);
      row.appendChild(sendBtn);
      item.appendChild(row);
    }
    list.appendChild(item);
  }
  box._inner.appendChild(list);
  return box;
}
function handleQuestionAnswer(callId, qid, value) {
  const text = String(value || '').trim();
  if (!text) return;
  // Fill composer and send as next turn; also mark answered visually
  let qBox = null;
  try {
    const esc = (typeof CSS !== 'undefined' && CSS.escape) ? CSS.escape(String(callId)) : String(callId).replace(/["\\]/g, '\\$&');
    qBox = document.querySelector(`.question-fold[data-call-id="${esc}"]`);
  } catch { qBox = document.querySelector(`.question-fold[data-call-id="${String(callId)}"]`); }
  if (qBox) {
    qBox.querySelectorAll('.question-opt').forEach((b) => { b.disabled = true; if (b.dataset.value === text) b.classList.add('picked'); });
    qBox.querySelectorAll('.question-input').forEach((i) => i.disabled = true);
    qBox.querySelectorAll('.question-send').forEach((b) => b.disabled = true);
  } else {
    document.querySelectorAll('.question-fold').forEach((box) => {
      if (box.dataset.callId !== String(callId)) return;
      box.querySelectorAll('.question-opt').forEach((b) => { b.disabled = true; if (b.dataset.value === text) b.classList.add('picked'); });
      box.querySelectorAll('.question-input').forEach((i) => i.disabled = true);
      box.querySelectorAll('.question-send').forEach((b) => b.disabled = true);
    });
  }
  const ta = $('input');
  if (ta) {
    ta.value = text;
    autoGrow();
    // Send immediately if not streaming
    if (!isChatStreaming(state.chatId)) {
      send(text);
    } else {
      // Queue if busy
      enqueuePending(text, state.chatId);
      toast('Answer queued — will send when turn finishes');
    }
  }
}

function thinkingIconHost(box) {
  return box?.querySelector?.('.thinking-head .orb-host') || null;
}

function showThinkingBrain(host) {
  if (!host) return;
  host.classList.remove('orb-fade');
  host.classList.add('brain-host');
  host.innerHTML = svg(ICONS.brain, 'width="16" height="16"');
}

function settleThinkingOrb(box) {
  if (!box || box._orbSettled || box._settling) return;
  box._settling = true;
  const host = thinkingIconHost(box);
  if (host) host.classList.add('orb-fade');
  box._settleFadeTimer = setTimeout(() => {
    box._settling = false;
    box._orbSettled = true;
    try { box._orb?.destroy(); } catch {}
    box._orb = null;
    showThinkingBrain(host);
  }, 700);
}

function turnHasWork(L) {
  return !!(L?.thinking || L?.tools?.size);
}

function placeLiveChrome(L = currentLive()) {
  const wrap = L.wrap;
  if (!wrap) return;
  for (const node of [L.statusPill, L.thinkBox, L.actionsBox, L.todoBox, L.questionBox, L.body]) {
    if (node) wrap.appendChild(node);
  }
}

function markWorkingLive(L = currentLive()) {
  if (L.body) L.body.hidden = true;
  if (L.liveMode === 'live') return;
  L.liveMode = 'live';
}

function hideReplyUntilDone(L = currentLive()) {
  if (!L.body) return;
  L.body.hidden = true;
  L.body.innerHTML = '';
}

function nodeAtEnd(node, slack = 36) {
  if (!node) return true;
  return node.scrollHeight - node.scrollTop - node.clientHeight < slack;
}

function scrollNodeToEnd(node, force = false) {
  if (!node) return;
  if (!force && node._stick === false) return;
  node.scrollTop = node.scrollHeight;
}

function bindStickScroll(node) {
  if (!node || node._stickBound) return node;
  node._stick = true;
  node._stickBound = true;
  let lock = 0;
  const unstick = () => {
    node._stick = false;
    lock = Date.now() + 450;
  };
  node.addEventListener('wheel', (e) => {
    if (e.deltaY < 0) unstick();
  }, { passive: true });
  node.addEventListener('touchstart', (e) => {
    node._touchY = e.touches[0]?.clientY || 0;
  }, { passive: true });
  node.addEventListener('touchmove', (e) => {
    const y = e.touches[0]?.clientY || 0;
    const prev = node._touchY || y;
    if (y - prev > 8) unstick();
    node._touchY = y;
  }, { passive: true });
  node.addEventListener('scroll', () => {
    if (Date.now() < lock) node._stick = false;
    else node._stick = nodeAtEnd(node, node._stick ? 48 : 28);
  }, { passive: true });
  return node;
}

function renderThinking(text, open, { liveOrb = false } = {}) {
  const box = el('div', 'thinking');
  if (open) box.classList.add('open');
  const head = el('button', 'thinking-head');
  head.type = 'button';
  const orbHost = el('span', 'orb-host');
  head.appendChild(orbHost);
  head.appendChild(el('span', 'work-fold-title', 'Thought Process'));
  const chev = el('span', 'chev');
  chev.innerHTML = svg(ICONS.chevron, 'width="13" height="13"');
  head.appendChild(chev);
  const body = el('div', 'thinking-body', (open || liveOrb) ? (text || '') : '');
  if (open || liveOrb) body.dataset.filled = '1';
  bindStickScroll(body);
  head.addEventListener('click', () => {
    const nowOpen = box.classList.toggle('open');
    if (liveOrb) box._userClosed = !nowOpen;
    if (nowOpen) {
      if (body.dataset.filled !== '1') {
        body.textContent = text || '';
        body.dataset.filled = '1';
      }
      body._stick = true;
      scrollNodeToEnd(body, true);
    }
  });
  box.appendChild(head);
  box.appendChild(wrapFold(body));
  if (liveOrb) {
    box._orb = mountThinkingOrb(orbHost, { state: 'composing', size: 20, theme: document.documentElement.dataset.mode === 'light' ? 'light' : 'dark' });
  } else {
    showThinkingBrain(orbHost);
  }
  return box;
}

const ACK_PHRASES = [
  "I'll go ahead and do that for you.",
  "I'll go ahead and start working on that.",
  "Got it — I'll take it from here.",
  "On it. I'll start working through this.",
  "Sure, I'll handle that.",
  "Alright, I'll get this done.",
  "Let me jump on that.",
  "Okay — I'll take care of this.",
  "I'll work through this now.",
  "Say less. Starting on that.",
  "I'll look into this for you.",
];

const TASK_PHRASES = {
  thinking: ["Thinking it through…", "Looking at this…", "Working out the approach…", "Putting the pieces together…"],
  searching: ["Searching the project…", "Looking through files…", "Scanning the folder…"],
  web: ["Searching the web…", "Checking online…", "Looking this up…"],
  coding: ["Writing the changes…", "Editing the code…", "Putting that into the files…"],
  shell: ["Running that for you…", "Working in the terminal…"],
  todo: ["Updating the to-do list…", "Checking things off…"],
  working: ["Working through this…", "On it…"],
};

function pickPhrase(list, avoid) {
  const pool = (list || []).filter((p) => p && p !== avoid);
  const src = pool.length ? pool : (list || []);
  if (!src.length) return '';
  return src[Math.floor(Math.random() * src.length)];
}

function activityForTool(kind) {
  const k = String(kind || '').toLowerCase();
  if (/web|fetch|http|browse|url/.test(k)) return 'web';
  if (/edit|write|apply|patch|notebook|diff/.test(k)) return 'coding';
  if (/shell|bash|terminal|command/.test(k)) return 'shell';
  if (/search|grep|glob|read|file|list/.test(k)) return 'searching';
  if (/todo/.test(k)) return 'todo';
  if (/task|subagent|agent/.test(k)) return 'thinking';
  return 'working';
}

function applyLiveActivity(L, activity) {
  const pill = L?.statusPill;
  if (!pill || !activity) return;
  pill._setOrbState?.(activity);

  const holdMs = 1100;
  const age = Date.now() - (pill._born || 0);
  if (pill._holdingAck && age < holdMs) {
    pill._queuedActivity = activity;
    if (!pill._actTimer) {
      pill._actTimer = setTimeout(() => {
        pill._holdingAck = false;
        pill._actTimer = null;
        const next = pill._queuedActivity;
        pill._queuedActivity = null;
        if (next) applyLiveActivity(L, next);
      }, holdMs - age);
    }
    return;
  }
  pill._holdingAck = false;

  const changed = pill._activity !== activity;
  if (!changed) return;
  pill._activity = activity;
  const phrases = TASK_PHRASES[activity];
  if (!phrases) return;
  pill._setLabel?.(pickPhrase(phrases, pill._phrase));
}

function createStatusPill(orbState = 'working', labelText = null) {
  const pill = el('div', 'thinking-status');
  pill.dataset.orb = orbState;
  const host = el('span', 'orb-host');
  const labelWrap = el('span', 'orb-label');
  const label = el('span', 'orb-label-text', labelText != null ? labelText : `${ORB_LABELS[orbState] || 'Working'}…`);
  labelWrap.appendChild(label);
  pill.appendChild(host);
  pill.appendChild(labelWrap);
  const orb = mountThinkingOrb(host, { state: orbState, size: 20, theme: document.documentElement.dataset.mode === 'light' ? 'light' : 'dark' });
  pill._orb = orb;
  pill._labelWrap = labelWrap;
  pill._phrase = labelText || '';
  pill._activity = orbState;
  pill._born = Date.now();
  pill._holdingAck = true;
  pill._setOrbState = (next) => {
    if (!next) return;
    pill.dataset.orb = next;
    if (next === pill._orbState) return;
    pill._orbState = next;
    orb.setState(next);
  };
  pill._orbState = orbState;
  pill._setLabel = (text) => {
    if (text == null || text === pill._phrase) return;
    pill._phrase = text;
    const fresh = el('span', 'orb-label-text', text);
    labelWrap.replaceChildren(fresh);
    requestAnimationFrame(() => {
      labelWrap.style.width = `${fresh.offsetWidth}px`;
    });
  };
  requestAnimationFrame(() => {
    labelWrap.style.width = `${label.offsetWidth}px`;
  });
  return pill;
}

function teardownStatusPill(pill) {
  if (!pill) return;
  clearTimeout(pill._actTimer);
  pill._actTimer = null;
  try { pill._orb?.destroy(); } catch {}
  pill.remove();
}

function orbStateForTool(kind) {
  return activityForTool(kind);
}

function toolIcon(kind) {
  return ICONS[kind] || ICONS.tool;
}

function renderToolCard(tool, { forceOpen = false, preferClosed = false } = {}) {
  const card = el('div', 'tool');
  card.dataset.callId = tool.callId || '';
  const running = tool.status === 'running';
  const failed = tool.status === 'failed';
  const isSub = tool.kind === 'task';
  if (failed) card.classList.add('failed');
  if (isSub) card.classList.add('subagent');

  const head = el('button', 'tool-head');
  head.type = 'button';

  const icon = el('span', 'tool-icon');
  icon.innerHTML = svg(toolIcon(tool.kind), 'width="15" height="15"');
  head.appendChild(running ? el('span', 'spinner') : icon);

  const label = el('div', 'tool-label');
  const title = isSub
    ? (tool.title || `Subagent${tool.subagentType ? ` · ${tool.subagentType}` : ''}`)
    : (tool.title || tool.kind || 'Tool');
  const titleRow = el('div', 'tool-title', title);
  if (Number(tool._count) > 1) {
    titleRow.appendChild(el('span', 'tool-count', `×${tool._count}`));
  }
  label.appendChild(titleRow);
  if (tool.command) label.appendChild(el('div', 'tool-cmd', `$ ${tool.command}`));
  else if (tool.target) label.appendChild(el('div', 'tool-cmd', tool.target));
  else if (isSub && (tool.prompt || tool.args?.prompt || tool.args?.description)) {
    const preview = String(tool.prompt || tool.args?.prompt || tool.args?.description || '').slice(0, 120);
    label.appendChild(el('div', 'tool-sub', preview));
  }
  head.appendChild(label);

  head.appendChild(toolBadge(tool));

  const chev = el('span', 'chev');
  chev.innerHTML = svg(ICONS.chevron, 'width="13" height="13"');
  head.appendChild(chev);

  const body = el('div', 'tool-body');
  bindStickScroll(body);
  const eager = !!(forceOpen || running || failed || (!preferClosed && (isSub || state.ui.autoExpandTools)));
  if (eager) fillToolBody(body, tool);

  head.addEventListener('click', () => {
    if (!body.childNodes.length) fillToolBody(body, tool);
    if (!body.childNodes.length) return;
    card.classList.toggle('open');
  });

  card.appendChild(head);
  card.appendChild(wrapFold(body));

  if (forceOpen || running) card.classList.add('open');
  else if (!preferClosed && body.childNodes.length && (failed || isSub || state.ui.autoExpandTools)) {
    card.classList.add('open');
  }
  return card;
}

function toolBadge(tool) {
  const badge = el('span', 'tool-badge');
  if (tool.status === 'running') {
    badge.textContent = 'running';
    return badge;
  }
  if (tool.status === 'interrupted') {
    badge.textContent = 'interrupted';
    return badge;
  }
  const bits = [];
  if (Number.isFinite(tool.linesAdded) || Number.isFinite(tool.linesRemoved)) {
    badge.innerHTML = `<span class="diff-stat"><span class="plus">+${tool.linesAdded || 0}</span>`
      + `<span class="minus">-${tool.linesRemoved || 0}</span></span>`;
    return badge;
  }
  if (Number.isFinite(tool.exitCode)) {
    bits.push(tool.exitCode === 0 ? 'exit 0' : `exit ${tool.exitCode}`);
    badge.classList.add(tool.exitCode === 0 ? 'good' : 'bad');
  }
  if (tool.durationMs) bits.push(fmtDuration(tool.durationMs));
  badge.textContent = bits.join(' · ');
  return badge;
}

function normalizeTodoStatus(v) {
  const s = String(v || '').toLowerCase().trim();
  if (s === 'in_progress' || s === 'in-progress') return 'in_progress';
  if (s === 'completed' || s === 'done') return 'completed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  return 'pending';
}

function renderTodoWidget(tool) {
  const summary = summarizeTodos(todosFromTool(tool));
  if (!summary.counts.total) return null;
  const widget = el('div', 'todo-widget');
  const { counts } = summary;
  const label = counts.in_progress
    ? `Working on ${counts.in_progress} to-dos${counts.completed ? ` • ${counts.completed} done` : ''}`
    : `${counts.total} to-dos${counts.completed ? ` • ${counts.completed} done` : ''}`;
  widget.appendChild(el('div', 'todo-summary', label));
  widget.appendChild(renderTodoList(summary));
  return widget;
}

function fillToolBody(body, tool) {
  body.innerHTML = '';
  const steps = tool.steps || tool.args?.steps || [];
  const prompt = tool.prompt || tool.args?.prompt || tool.args?.description || '';

  if (tool.kind === 'task') {
    if (prompt) {
      body.appendChild(el('div', 'tool-sec-label', 'Prompt'));
      body.appendChild(el('pre', null, String(prompt)));
    }
    if (steps.length) {
      body.appendChild(el('div', 'tool-sec-label', 'Subagent activity'));
      const wrap = el('div', 'subagent-steps');
      for (const step of steps) {
        const row = el('div', `sub-step ${step.kind || 'tool'}`);
        const kindLabel = step.kind === 'thinking' ? 'Thinking'
          : step.kind === 'assistant' ? 'Reply'
            : (step.title || step.toolKind || 'Tool');
        row.appendChild(el('div', 'sub-step-kind', kindLabel));
        if (step.text) row.appendChild(el('div', 'sub-step-text', step.text));
        if (step.command) row.appendChild(el('div', 'sub-step-cmd', `$ ${step.command}`));
        else if (step.target) row.appendChild(el('div', 'sub-step-cmd', step.target));
        wrap.appendChild(row);
      }
      body.appendChild(wrap);
    } else if (tool.liveDelta) {
      body.appendChild(el('div', 'tool-sec-label', 'Live'));
      body.appendChild(el('pre', null, tool.liveDelta));
    }
    if (tool.agentId || tool.args?.agentId) {
      body.appendChild(el('div', 'tool-sec-label', 'Agent'));
      body.appendChild(el('pre', null, String(tool.agentId || tool.args.agentId)));
    }
  }

  if (tool.kind === 'todo') {
    const todoWidget = renderTodoWidget(tool);
    if (todoWidget) body.appendChild(todoWidget);
  }

  if (tool.diff) {
    body.appendChild(renderDiff(tool.diff));
  }
  if (tool.liveDelta && tool.kind !== 'task') {
    body.appendChild(el('pre', 'live-out', tool.liveDelta));
  }
  const out = String(tool.stdout || '');
  // Prefer structured subagent steps over the flat stdout dump when both exist
  if (out.trim() && !(tool.kind === 'task' && steps.length)) {
    if (tool.diff || (tool.kind === 'task' && prompt) || tool.liveDelta) {
      body.appendChild(el('div', 'tool-sec-label', 'Output'));
    }
    body.appendChild(el('pre', null, out));
  }
  const err = formatToolError(tool.stderr);
  if (err.trim()) {
    body.appendChild(el('pre', 'stderr', err));
  }
  if (!body.childNodes.length && tool.status === 'running') {
    const line = tool.command
      ? `$ ${tool.command}`
      : tool.target
        ? String(tool.target)
        : (tool.title || 'Running…');
    body.appendChild(el('pre', 'live-out', line));
  }
  if (!body.childNodes.length && tool.status !== 'running' && tool.command) {
    body.appendChild(el('pre', null, '(no output)'));
  }
  if (!body.childNodes.length && tool.kind === 'task' && tool.status === 'running') {
    body.appendChild(el('pre', null, 'Subagent running…'));
  }
}

function formatToolError(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (looksLikeSudoPrompt(s)) queueSudoPrompt();
  if (s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s);
      return String(parsed.errorMessage || parsed.message || parsed.error || s);
    } catch {}
  }
  // Common agent mistakes — keep readable
  if (/Path is a directory/i.test(s)) return 'Path is a directory, not a file';
  if (/Timed out after 25s/i.test(s)) {
    return 'Search timed out after 25s. Point the folder chip at a project (server, client, …) — Grep of the whole home folder or the entire repo is too large.';
  }
  return s;
}

function renderDiff(diffText) {
  const box = el('div', 'diff');
  for (const line of String(diffText).split('\n')) {
    let cls = 'ctx';
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    else if (line.startsWith('@@')) cls = 'hunk';
    else if (line.startsWith('+')) cls = 'add';
    else if (line.startsWith('-')) cls = 'del';
    box.appendChild(el('div', `dl ${cls}`, line || ' '));
  }
  return box;
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  }
  if (btn) {
    const prev = btn.innerHTML;
    btn.innerHTML = `${svg(ICONS.check)}Copied`;
    setTimeout(() => { btn.innerHTML = prev; }, 1400);
  } else {
    toast('Copied');
  }
}

/* ── scrolling ────────────────────────────────────────────────────────────── */

let stickToBottom = true;
let unstickUntil = 0;

function atBottom(slack = 80) {
  const m = $('messages');
  if (!m) return true;
  return m.scrollHeight - m.scrollTop - m.clientHeight < slack;
}

function latestMessageInView(pad = 36) {
  const m = $('messages');
  const thread = $('thread');
  if (!m || !thread) return true;
  const last = thread.lastElementChild;
  if (!last) return true;
  const box = m.getBoundingClientRect();
  const r = last.getBoundingClientRect();
  return r.bottom <= box.bottom + pad && r.top >= box.top - 8;
}

function latestUserMessageEl() {
  const thread = $('thread');
  if (!thread) return null;
  const users = thread.querySelectorAll('.msg-user');
  return users.length ? users[users.length - 1] : null;
}

/** True when the latest user bubble is still on-screen or below (reading the reply). */
function latestUserMessageInView(pad = 24) {
  const m = $('messages');
  const user = latestUserMessageEl();
  if (!m || !user) return true;
  const box = m.getBoundingClientRect();
  const r = user.getBoundingClientRect();
  // Scrolled above the latest send when its bottom is above the viewport top
  if (r.bottom < box.top + pad) return false;
  return true;
}

function scrollToBottom(force) {
  const m = $('messages');
  if (force) {
    stickToBottom = true;
    unstickUntil = 0;
  } else if (!stickToBottom) {
    return;
  }
  m.scrollTop = m.scrollHeight;
}

function updateJump() {
  const btn = $('jump');
  if (!btn) return;
  // Only when scrolled above your latest sent message — not while reading the reply below it
  const show = !stickToBottom && !atBottom(64) && !latestUserMessageInView();
  const was = btn.classList.contains('show');
  btn.classList.toggle('show', show);
  if (show && !was) {
    btn.classList.remove('jump-in');
    void btn.offsetWidth;
    btn.classList.add('jump-in');
  }
}

function releaseStick() {
  stickToBottom = false;
  unstickUntil = Date.now() + 450;
}

/* ── live streaming turn (per chat, so others can run in the background) ─── */

const lives = new Map();
const activeStreams = new Set();

function makeLive(chatId) {
  return {
    chatId,
    wrap: null, body: null, thinkBox: null, thinkBody: null, thinkSettleTimer: null,
    statusPill: null, foot: null, actionsBox: null, todoBox: null, questionBox: null, liveMode: 'ack',
    text: '', thinking: '', tools: new Map(), rafPending: false, typing: null,
    completedMsg: null,
  };
}

function liveFor(chatId = state.chatId) {
  if (!chatId) return makeLive(null);
  let L = lives.get(chatId);
  if (!L) {
    L = makeLive(chatId);
    lives.set(chatId, L);
  }
  return L;
}

function currentLive() {
  return liveFor(state.chatId);
}

function isViewing(chatId) {
  return !!chatId && chatId === state.chatId;
}

function isChatStreaming(chatId = state.chatId) {
  if (!chatId) return false;
  return state.running.has(chatId) || activeStreams.has(chatId);
}

function parkLiveWraps(thread) {
  if (!thread) return;
  for (const L of lives.values()) {
    if (L.wrap && L.wrap.parentNode === thread) L.wrap.remove();
  }
}

function resetLive(L) {
  if (!L) return;
  clearTimeout(L.thinkSettleTimer);
  L.thinkSettleTimer = null;
  L.wrap = null;
  L.body = null;
  L.thinkBox = null;
  L.thinkBody = null;
  L.statusPill = null;
  L.foot = null;
  L.actionsBox = null;
  L.todoBox = null;
  L.questionBox = null;
  L.liveMode = 'ack';
  L.typing = null;
  L.text = '';
  L.thinking = '';
  L.tools = new Map();
  L.rafPending = false;
}

function beginLiveMessage({ animate = false, chatId = state.chatId } = {}) {
  const L = liveFor(chatId);
  clearTimeout(L.thinkSettleTimer);
  if (L.statusPill) teardownStatusPill(L.statusPill);
  const wrap = el('div', `msg msg-assistant${animate && isViewing(chatId) ? ' live-in' : ''}`);
  const ack = pickPhrase(ACK_PHRASES);
  const status = createStatusPill('working', ack);
  const body = el('div', 'body prose');
  wrap.appendChild(status);
  wrap.appendChild(body);
  if (isViewing(chatId)) $('thread')?.appendChild(wrap);
  if (animate && isViewing(chatId)) {
    const done = () => wrap.classList.remove('live-in');
    wrap.addEventListener('animationend', done, { once: true });
    setTimeout(done, 800);
  }

  L.wrap = wrap;
  L.body = body;
  L.statusPill = status;
  L.typing = status;
  L.thinkBox = null;
  L.thinkBody = null;
  L.thinkSettleTimer = null;
  L.actionsBox = null;
  L.todoBox = null;
  L.questionBox = null;
  L.liveMode = 'ack';
  L.foot = null;
  L.text = '';
  L.thinking = '';
  L.tools = new Map();
  L.completedMsg = null;
  if (isViewing(chatId)) {
    stickToBottom = true;
    scrollToBottom(true);
  }
}

function scheduleLiveRender(L = currentLive()) {
  if (L.rafPending || !L.body) return;
  L.rafPending = true;
  requestAnimationFrame(() => {
    L.rafPending = false;
    if (!L.body) return;
    if (turnHasWork(L)) {
      hideReplyUntilDone(L);
      if (isViewing(L.chatId)) scrollToBottom();
      return;
    }
    L.body.hidden = false;
    L.body.innerHTML = renderMarkdown(L.text);
    if (L.text && L.statusPill) {
      L.statusPill.style.transition = 'opacity 0.28s ease';
      L.statusPill.style.opacity = '0';
      const gone = L.statusPill;
      L.statusPill = null;
      L.typing = null;
      setTimeout(() => teardownStatusPill(gone), 280);
    }
    if (isViewing(L.chatId)) scrollToBottom();
  });
}

function liveThinking(text, L = currentLive()) {
  L.thinking += text;
  markWorkingLive(L);
  applyLiveActivity(L, 'thinking');
  if (!state.ui.showThinking || !L.wrap || !L.body) return;
  if (!L.thinkBox) {
    L.thinkBox = renderThinking('', true, { liveOrb: true });
    L.thinkBody = bindStickScroll(L.thinkBox.querySelector('.thinking-body'));
  }
  if (!L.thinkBox._userClosed) L.thinkBox.classList.add('open');
  placeLiveChrome(L);
  if (L.thinkRaf) return;
  L.thinkRaf = requestAnimationFrame(() => {
    L.thinkRaf = 0;
    if (!L.thinkBody) return;
    L.thinkBody.textContent = L.thinking;
    if (L.thinkBox.classList.contains('open')) {
      bindStickScroll(L.thinkBody);
      scrollNodeToEnd(L.thinkBody);
    }
    if (isViewing(L.chatId)) scrollToBottom();
  });
}

function ensureActionsFold(L = currentLive()) {
  if (L.actionsBox) return L.actionsBox;
  L.actionsBox = renderActionsFold([], { open: true, live: true });
  placeLiveChrome(L);
  return L.actionsBox;
}

function refreshLiveActions(L = currentLive()) {
  const tools = [...L.tools.values()].map((e) => e.tool).filter((t) => !isTodoTool(t));
  if (!tools.length) return;
  ensureActionsFold(L);
  L.actionsBox.classList.add('open');
  bindStickScroll(L.actionsBox._inner);
  const groups = groupActionTools(tools);
  L.actionsBox._inner.replaceChildren();
  for (const g of groups) {
    const display = actionCardTool(g);
    const running = display?.status === 'running';
    const card = renderToolCard(display, { forceOpen: true, preferClosed: !running });
    if (running) card.classList.add('open');
    const body = card.querySelector('.tool-body');
    if (body) {
      bindStickScroll(body);
      if (running) {
        body._stick = true;
        scrollNodeToEnd(body);
      }
    }
    const ids = new Set(g.tools.map((t) => t.callId));
    for (const entry of L.tools.values()) {
      if (ids.has(entry.tool.callId)) entry.card = card;
    }
    L.actionsBox._inner.appendChild(card);
  }
  L.actionsBox._setTitle?.(groups.length ? `Actions · ${groups.length}` : 'Actions');
  if (L.actionsBox._inner._stick !== false) {
    L.actionsBox._inner._stick = true;
    requestAnimationFrame(() => scrollNodeToEnd(L.actionsBox._inner, true));
  }
}

function syncActionsTitle(L = currentLive()) {
  const n = groupActionTools([...L.tools.values()].map((e) => e.tool)).length;
  L.actionsBox?._setTitle?.(n ? `Actions · ${n}` : 'Actions');
}

function latestLiveTodo(L) {
  let last = null;
  for (const { tool } of L.tools.values()) {
    if (isTodoTool(tool) && todosFromTool(tool).length) last = tool;
  }
  return last;
}

function syncTodoFold(L = currentLive()) {
  const tool = latestLiveTodo(L);
  if (!tool) return;
  const summary = summarizeTodos(todosFromTool(tool));
  if (!summary.counts.total) return;
  if (!L.todoBox) {
    L.todoBox = renderTodoFold(tool, { open: !summary.finished, live: true });
  } else {
    L.todoBox._setTitle(todoFoldTitle(summary));
    L.todoBox._inner.replaceChildren(renderTodoList(summary));
    L.todoBox.classList.toggle('open', !summary.finished);
    L.todoBox._summary = summary;
  }
  placeLiveChrome(L);
}

function isQuestionKind(k) { return String(k || '').toLowerCase() === 'question'; }
function syncQuestionFold(L) {
  if (!L) return;
  const qs = [...L.tools.values()].map((e) => e.tool).filter((t) => isQuestionTool(t));
  if (!qs.length) {
    if (L.questionBox) { L.questionBox.remove(); L.questionBox = null; }
    return;
  }
  const latest = qs[qs.length - 1];
  if (!L.questionBox) {
    L.questionBox = renderQuestionFold(latest, { open: true, live: true });
  } else {
    const fresh = renderQuestionFold(latest, { open: true, live: true });
    L.questionBox.replaceWith(fresh);
    L.questionBox = fresh;
  }
  placeLiveChrome(L);
}
function liveToolStart(data, L = currentLive()) {
  if (!L.wrap || !L.body) return;
  const tool = {
    callId: data.callId,
    kind: data.tool.kind,
    title: data.tool.title,
    command: data.tool.command,
    target: data.tool.target,
    args: data.tool.args || null,
    prompt: data.tool.prompt || null,
    subagentType: data.tool.subagentType || null,
    status: 'running',
    steps: [],
    liveDelta: '',
  };
  const todo = isTodoTool(tool);
  const isQ = isQuestionTool(tool);
  L.tools.set(data.callId, { card: null, tool });
  markWorkingLive(L);
  applyLiveActivity(L, todo ? 'todo' : isQ ? 'question' : activityForTool(tool.kind));
  if (todo) {
    syncTodoFold(L);
  } else if (isQ) {
    syncQuestionFold(L);
  } else {
    refreshLiveActions(L);
  }
  placeLiveChrome(L);
  if (isViewing(L.chatId)) {
    setContextRing(computeContextPct());
    scrollToBottom();
  }
}

function liveToolDelta(data, L = currentLive()) {
  const entry = L.tools.get(data.callId);
  if (!entry) return;
  entry.tool.liveDelta = `${entry.tool.liveDelta || ''}${data.text || ''}`;
  if (entry.tool.liveDelta.length > 40000) entry.tool.liveDelta = entry.tool.liveDelta.slice(-28000);
  if (isTodoTool(entry.tool)) {
    if (data.args?.todos) entry.tool.args = { ...(entry.tool.args || {}), todos: data.args.todos };
    syncTodoFold(L);
    if (isViewing(L.chatId)) scrollToBottom();
    return;
  }
  if (isQuestionTool(entry.tool)) {
    if (data.args?.questions) entry.tool.args = { ...(entry.tool.args || {}), questions: data.args.questions };
    syncQuestionFold(L);
    if (isViewing(L.chatId)) scrollToBottom();
    return;
  }
  if (!entry.card) return;
  if (entry.paintRaf) return;
  entry.paintRaf = requestAnimationFrame(() => {
    entry.paintRaf = 0;
    entry.card?.classList.add('open');
    const body = entry.card?.querySelector('.tool-body');
    if (body) {
      bindStickScroll(body);
      fillToolBody(body, entry.tool);
      scrollNodeToEnd(body);
    }
    if (entry.tool.kind === 'task') {
      scrollNodeToEnd(entry.card.querySelector('.subagent-steps'));
      const texts = entry.card.querySelectorAll('.sub-step-text, .tool-body pre');
      const last = texts[texts.length - 1];
      if (last) scrollNodeToEnd(last);
    }
    scrollNodeToEnd(L.actionsBox?._inner);
    if (isViewing(L.chatId)) scrollToBottom();
  });
}

function liveToolEnd(data, L = currentLive()) {
  const entry = L.tools.get(data.callId);
  if (!entry) return;
  const merged = { ...entry.tool, ...data.result, callId: data.callId, kind: entry.tool.kind };
  merged.title = data.result.title || entry.tool.title;
  merged.command = data.result.command || entry.tool.command;
  merged.steps = data.result.steps || entry.tool.steps || [];
  merged.prompt = data.result.prompt || entry.tool.prompt || null;
  merged.agentId = data.result.agentId || entry.tool.agentId || null;
  merged.subagentType = data.result.subagentType || entry.tool.subagentType || null;
  if (data.result?.args?.todos) merged.args = { ...(merged.args || {}), todos: data.result.args.todos };
  else if (data.result?.todos) merged.args = { ...(merged.args || {}), todos: data.result.todos };
  entry.tool = merged;
  if (isTodoTool(merged)) {
    if (entry.card) entry.card.remove();
    entry.card = null;
    syncTodoFold(L);
  } else if (isQuestionTool(merged)) {
    syncQuestionFold(L);
  } else {
    refreshLiveActions(L);
  }
  if (isViewing(L.chatId)) {
    setContextRing(computeContextPct());
    scrollToBottom();
  }
}

function finishLiveMessage(data, L = currentLive()) {
  if (!L.wrap) return;
  clearTimeout(L.thinkSettleTimer);
  L.thinkSettleTimer = null;
  if (L.thinkBox) {
    clearTimeout(L.thinkBox._settleFadeTimer);
    try { L.thinkBox._orb?.destroy(); } catch {}
    L.thinkBox._orb = null;
  }
  if (L.statusPill) {
    teardownStatusPill(L.statusPill);
    L.statusPill = null;
  }
  if (L.typing) { L.typing.remove(); L.typing = null; }

  const viewing = isViewing(L.chatId);
  const msg = {
    id: data?.messageId,
    role: 'assistant',
    content: data?.content != null ? data.content : L.text,
    thinking: data?.thinking || L.thinking,
    usage: data?.usage || null,
    model: data?.model || data?.usage?.resolvedModel
      || (viewing ? state.routedModel : null)
      || (viewing ? state.chat?.model : null)
      || state.ui.model,
    durationMs: data?.durationMs || null,
    isError: !!data?.isError,
    cancelled: !!data?.cancelled,
    toolCalls: [...L.tools.values()].map((e) => e.tool),
  };

  if (viewing && L.wrap.parentNode) {
    const fresh = renderMessage(msg);
    fresh.querySelector('.body')?.classList.add('reply-reveal');
    L.wrap.replaceWith(fresh);
    state.messages.push(msg);
    if (msg.usage) {
      state._lastUsage = msg.usage;
      state._lastUsageChatId = L.chatId;
    }
    applyChatToChips();
    scrollToBottom();
    try {
      setTimeout(() => {
        const blocks = extractCodeBlocksFromThread();
        const hasPreview = blocks.some((b) => ['html','htm','css','js','javascript','jsx','tsx'].includes(b.lang) || /<!doctype|<html/i.test(b.code));
        $('preview-btn')?.classList.toggle('has-preview', hasPreview);
        if (hasPreview) {
          const html = buildPreviewHtmlFromBlocks(blocks);
          if (html.trim() && html !== rightPreviewHtmlCache) {
            rightPreviewHtmlCache = html;
            if (isRightPanelOpen() && rightPanel.tab === 'preview') renderPreviewFromHtml(html, `${blocks.length} blocks`);
          }
        }
      }, 120);
    } catch {}
  } else {
    L.completedMsg = msg;
    L.wrap.remove();
  }
  resetLive(L);
}

function setStreaming(on, chatId = state.chatId) {
  if (chatId) {
    if (on) state.running.add(chatId);
    else {
      state.running.delete(chatId);
      markChatRunEnded(chatId);
    }
    renderChatList();
  }
  state.streaming = isChatStreaming(state.chatId);
  syncActionButton();
  if (!on) schedulePendingDrain(chatId);
}

/** Feed an SSE byte stream through the event handlers. */
async function consumeStream(response, L = currentLive()) {
  const chatId = L.chatId;
  if (chatId) activeStreams.add(chatId);
  try {
    const reader = response.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let sawDone = false;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const blocks = buf.split('\n\n');
      buf = blocks.pop() || '';
      for (const block of blocks) {
        let event = null;
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) { event = line.slice(7).trim(); break; }
        }
        if (event === 'done' || event === 'close') sawDone = true;
        handleSseBlock(block, L);
      }
    }
    if (buf.trim()) {
      let event = null;
      for (const line of buf.split('\n')) {
        if (line.startsWith('event: ')) { event = line.slice(7).trim(); break; }
      }
      if (event === 'done' || event === 'close') sawDone = true;
      handleSseBlock(buf, L);
    }
    return { sawDone };
  } finally {
    if (chatId) {
      activeStreams.delete(chatId);
      schedulePendingDrain(chatId);
    }
  }
}

function handleSseBlock(block, L = currentLive()) {
  let event = null;
  const dataLines = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) event = line.slice(7).trim();
    else if (line.startsWith('data: ')) dataLines.push(line.slice(6));
  }
  if (!event) return;
  let data = null;
  if (dataLines.length) {
    try { data = JSON.parse(dataLines.join('\n')); } catch { data = null; }
  }
  handleAgentEvent(event, data, L);
}

function applyDocumentTitle(chatTitle) {
  const t = String(chatTitle || '').trim();
  document.title = (t && !/^new chat$/i.test(t)) ? `${t} · ${APP_NAME}` : APP_NAME;
}

function applyChatTitle(title, chatId = state.chatId) {
  const t = String(title || '').trim();
  if (!t) return;
  if (isViewing(chatId) && state.chat) state.chat.title = t;
  const row = (state.chats || []).find((c) => c.id === chatId);
  if (row) row.title = t;
  if (isViewing(chatId)) {
    const elTitle = $('chat-title');
    if (elTitle) elTitle.textContent = t;
    applyDocumentTitle(t);
  }
  renderChatList();
}

function handleAgentEvent(kind, data, L = currentLive()) {
  const viewing = isViewing(L.chatId);
  switch (kind) {
    case 'start':
      if (data?.title) applyChatTitle(data.title, L.chatId);
      if (data?.sessionId && viewing && state.chat) state.chat.sessionId = data.sessionId;
      break;
    case 'init':
      if (data?.sessionId && viewing && state.chat) state.chat.sessionId = data.sessionId;
      if (data?.model) {
        const routed = String(data.model);
        const selected = (viewing ? state.chat?.model : null) || state.ui.model || 'auto';
        if (viewing && isAutoModel(selected) && routed && !isAutoModel(routed) && routed !== state.routedModel) {
          const label = cleanModelLabel(
            state.models.find((m) => m.id === routed)?.label || routed,
            routed,
          );
          toast(`Auto → ${label}`);
        }
        if (viewing) state.routedModel = routed;
      }
      break;
    case 'thinking':
      if (data?.text) liveThinking(data.text, L);
      break;
    case 'delta':
      if (data?.text) { L.text += data.text; scheduleLiveRender(L); scheduleLivePreview(); }
      break;
    case 'tool_start':
      if (data) liveToolStart(data, L);
      break;
    case 'tool_delta':
      if (data) liveToolDelta(data, L);
      break;
    case 'tool_end':
      if (data) liveToolEnd(data, L);
      break;
    case 'usage':
      if (data?.usage) {
        L.usage = data.usage;
        if (viewing) {
          state._lastUsage = data.usage;
          state._lastUsageChatId = L.chatId;
          setContextRing(computeContextPct());
        }
      }
      break;
    case 'log':
      break;
    case 'error':
      if (data?.message && viewing) toast(data.message.slice(0, 160));
      break;
    case 'ping':
      break;
    case 'done':
      if (data?.title) applyChatTitle(data.title, L.chatId);
      finishLiveMessage(data, L);
      break;
    case 'close':
      setStreaming(false, L.chatId);
      refreshList();
      break;
    default:
      break;
  }
}

function animateSendButton() {
  const send = $('send');
  if (!send) return;
  send.classList.remove('burst');
  void send.offsetWidth;
  send.classList.add('burst');
  setTimeout(() => send.classList.remove('burst'), 500);
}

function animateComposerSend() {
  const composer = $('composer');
  if (!composer) return;
  composer.classList.remove('sending');
  void composer.offsetWidth;
  composer.classList.add('sending');
  setTimeout(() => composer.classList.remove('sending'), 560);
}

function appendAnimatedMessage(msg, { animate = true } = {}) {
  const node = renderMessage(msg);
  if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    node.classList.add('sending-in');
    const done = () => node.classList.remove('sending-in');
    node.addEventListener('animationend', done, { once: true });
    setTimeout(done, 700);
  }
  $('thread').appendChild(node);
  return node;
}

const PENDING_MAX = 5;
const pendingByChat = new Map();
const pendingDrainTimers = new Map();
const pendingBusyChats = new Set();

let askResolver = null;

function askConfirm({ title = 'Are you sure?', body = '', ok = 'OK', cancel = 'Keep' } = {}) {
  return new Promise((resolve) => {
    if (askResolver) askResolver(false);
    askResolver = resolve;
    const titleEl = $('ask-title');
    const bodyEl = $('ask-body');
    const okBtn = $('ask-ok');
    const cancelBtn = $('ask-cancel');
    if (titleEl) titleEl.textContent = title;
    if (bodyEl) bodyEl.textContent = body;
    if (okBtn) okBtn.textContent = ok;
    if (cancelBtn) cancelBtn.textContent = cancel;
    $('ask-lock')?.classList.add('open');
    $('ask-lock')?.setAttribute('aria-hidden', 'false');
    cancelBtn?.focus();
  });
}

function closeAsk(result) {
  $('ask-lock')?.classList.remove('open');
  $('ask-lock')?.setAttribute('aria-hidden', 'true');
  const r = askResolver;
  askResolver = null;
  if (r) r(!!result);
}

function pendingList(chatId = state.chatId) {
  if (!chatId) return [];
  if (!pendingByChat.has(chatId)) pendingByChat.set(chatId, []);
  return pendingByChat.get(chatId);
}

function enqueuePending(text, chatId = state.chatId) {
  const body = String(text || '').trim();
  if (!body) return false;
  if (!chatId) {
    toast('Start a chat first');
    return false;
  }
  const list = pendingList(chatId);
  if (list.length >= PENDING_MAX) {
    toast(`You can queue up to ${PENDING_MAX} messages`);
    return false;
  }
  list.push({
    id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    text: body,
    createdAt: Date.now(),
  });
  persistComposerState({ immediate: true });
  if (isViewing(chatId)) {
    renderPendingMessages();
    const nodes = $('thread')?.querySelectorAll('.msg-pending');
    nodes?.[nodes.length - 1]?.classList.add('sending-in');
    stickToBottom = true;
    scrollToBottom(true);
  }
  return true;
}

function deletePending(id, chatId = state.chatId) {
  const list = pendingList(chatId);
  const i = list.findIndex((p) => p.id === id);
  if (i < 0) return;
  list.splice(i, 1);
  persistComposerState({ immediate: true });
  if (isViewing(chatId)) renderPendingMessages();
}

async function requestErasePending(id) {
  const ok = await askConfirm({
    title: 'Erase pending message?',
    body: 'This queued message will be removed and won’t be sent.',
    ok: 'Erase',
    cancel: 'Keep',
  });
  if (ok) deletePending(id);
}

function renderPendingMessages() {
  const thread = $('thread');
  if (!thread) return;
  thread.querySelectorAll('.msg-pending').forEach((n) => n.remove());
  for (const item of pendingList()) thread.appendChild(renderPendingMessage(item));
}

function renderPendingMessage(item) {
  const wrap = el('div', 'msg msg-user msg-pending');
  wrap.dataset.pendingId = item.id;
  const row = el('div', 'pending-row');
  const bubble = collapsibleBubble(item.text);
  const acts = el('div', 'pending-acts');

  const delBtn = el('button', 'pending-btn pending-del');
  delBtn.type = 'button';
  delBtn.title = 'Delete';
  delBtn.setAttribute('aria-label', 'Delete pending message');
  delBtn.innerHTML = svg(ICONS.x);
  delBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    requestErasePending(item.id);
  });

  const editBtn = el('button', 'pending-btn');
  editBtn.type = 'button';
  editBtn.title = 'Edit';
  editBtn.setAttribute('aria-label', 'Edit pending message');
  editBtn.innerHTML = svg(ICONS.edit);
  editBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    startPendingEdit(item.id);
  });

  acts.appendChild(delBtn);
  acts.appendChild(editBtn);
  row.appendChild(bubble);
  row.appendChild(acts);
  wrap.appendChild(row);
  return wrap;
}

function startPendingEdit(id) {
  const item = pendingList().find((p) => p.id === id);
  if (!item) return;
  const wrap = [...document.querySelectorAll('.msg-pending')]
    .find((n) => n.dataset.pendingId === id);
  const target = wrap?.querySelector('.msg-clip') || wrap?.querySelector('.bubble');
  if (!target) return;
  wrap.classList.add('editing');
  const ta = el('textarea', 'pending-edit');
  ta.value = item.text;
  target.replaceWith(ta);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  let saved = false;
  const save = () => {
    if (saved) return;
    saved = true;
    wrap.classList.remove('editing');
    const next = ta.value.trim();
    if (!next) { deletePending(id); return; }
    item.text = next;
    persistComposerState({ immediate: true });
    renderPendingMessages();
  };
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
    if (e.key === 'Escape') {
      e.preventDefault();
      saved = true;
      wrap.classList.remove('editing');
      renderPendingMessages();
    }
  });
  ta.addEventListener('blur', () => save());
}

function schedulePendingDrain(chatId = state.chatId) {
  if (!chatId) return;
  clearTimeout(pendingDrainTimers.get(chatId));
  if (compacting && chatId === compactingChatId) return;
  if (!pendingList(chatId).length) return;
  pendingDrainTimers.set(chatId, setTimeout(() => {
    followServerPending(chatId);
  }, 400));
}

async function followServerPending(chatId = state.chatId) {
  if (!chatId) return;
  if (compacting && chatId === compactingChatId) {
    schedulePendingDrain(chatId);
    return;
  }
  if (!pendingList(chatId).length) return;
  if (isChatStreaming(chatId) || pendingBusyChats.has(chatId) || activeStreams.has(chatId)) {
    schedulePendingDrain(chatId);
    return;
  }
  const started = Date.now();
  while (Date.now() - started < 14000) {
    if (!pendingList(chatId).length) return;
    if (isChatStreaming(chatId) || activeStreams.has(chatId)) return;
    if (compacting && chatId === compactingChatId) {
      schedulePendingDrain(chatId);
      return;
    }
    try {
      await refreshList({ quiet: true, rethrow: true });
    } catch {}
    if (state.running.has(chatId) || activeStreams.has(chatId)) {
      if (document.hidden) return;
      try {
        if (isViewing(chatId) && !activeStreams.has(chatId)) {
          await openChat(chatId, { reattachIfRunning: false, quiet: true, preserveScroll: !stickToBottom });
        }
        if (!activeStreams.has(chatId)) {
          await reattach(chatId, { reuseLive: !!lives.get(chatId)?.wrap });
        }
      } catch {}
      return;
    }
    await new Promise((r) => setTimeout(r, 450));
  }
  if (document.hidden) return;
  if (!pendingList(chatId).length || isChatStreaming(chatId) || activeStreams.has(chatId)) return;
  await drainNextPending(chatId);
}

async function drainNextPending(chatId = state.chatId) {
  if (!chatId || isChatStreaming(chatId) || (compacting && chatId === compactingChatId)) {
    schedulePendingDrain(chatId);
    return;
  }
  if (pendingBusyChats.has(chatId)) {
    schedulePendingDrain(chatId);
    return;
  }
  const list = pendingList(chatId);
  if (!list.length) return;
  const next = list.shift();
  persistComposerState({ immediate: true });
  if (isViewing(chatId)) renderPendingMessages();
  const text = String(next?.text || '').trim();
  if (!text) {
    schedulePendingDrain(chatId);
    return;
  }
  pendingBusyChats.add(chatId);
  try {
    await send(text, { chatId });
  } finally {
    pendingBusyChats.delete(chatId);
    schedulePendingDrain(chatId);
  }
}

async function send(overrideText, { retry = false, chatId: forcedId } = {}) {
  const targetingOther = !!(forcedId && forcedId !== state.chatId);
  const destId = forcedId || state.chatId;
  if (compacting && destId === compactingChatId) { toast('Still compacting…'); return; }
  if (sendInFlight && !targetingOther) return;
  if (imagesUploading && !targetingOther) { toast('Still uploading…'); return; }
  if (!targetingOther) sudoAutoOffered = false;
  const input = $('input');
  const text = String(overrideText != null ? overrideText : input.value).trim();
  const attachFromComposer = !targetingOther && overrideText == null;
  const hasImages = attachFromComposer && pendingImages.length > 0;
  let chatId = forcedId || state.chatId;

  if (isChatStreaming(chatId) && !retry) {
    if (!text && !hasImages) return;
    if (hasImages) {
      if (isViewing(chatId)) toast('Wait until this turn finishes to send images.');
      return;
    }
    if (isStopSlash(text)) {
      if (overrideText == null) {
        input.value = '';
        autoGrow();
        closePop();
        syncActionButton();
      }
      await runSlash(text);
      return;
    }
    if (isBareModelSlash(text) || text.startsWith('/')) {
      if (isViewing(chatId)) toast('Wait until this turn finishes for commands.');
      return;
    }
    if (targetingOther) return;
    if (!enqueuePending(text, chatId)) return;
    if (overrideText == null) {
      input.value = '';
      autoGrow();
      closePop();
      syncActionButton();
    }
    return;
  }
  if (isChatStreaming(chatId) && retry) {
    if (isViewing(chatId)) stopTurn();
    return;
  }
  if (!text && !hasImages) return;

  // Quick local drawers: natural language "open preview" / "open files"
  if (!targetingOther && !hasImages) {
    const low = text.toLowerCase().trim();
    if (['open preview','open the preview','show preview','show the preview','preview','open preview panel','show preview panel'].includes(low)) {
      if (overrideText == null) { input.value = ''; autoGrow(); closePop(); syncActionButton(); }
      openRightPanel('preview');
      return;
    }
    if (['open files','show files','files','open file directory','open file browser','file browser','show file directory','show files panel','open files panel'].includes(low)) {
      if (overrideText == null) { input.value = ''; autoGrow(); closePop(); syncActionButton(); }
      openRightPanel('files');
      return;
    }
    if (shouldAutoOpenPreview(text) && low.length < 32) {
      if (overrideText == null) { input.value = ''; autoGrow(); closePop(); syncActionButton(); }
      openRightPanel('preview');
      return;
    }
  }

  if (!chatId) {
    const created = await createChat();
    if (!created) return;
    chatId = state.chatId;
  }

  if (!targetingOther && text.startsWith('/') && !hasImages) {
    const { cmd, argStr } = slashParts(text);
    if (!argStr && slashOpensUi(cmd)) {
      input.value = '';
      autoGrow();
      closePop();
      await openSlashUi(cmd);
      return;
    }
    input.value = '';
    autoGrow();
    closePop();
    await runSlash(text);
    return;
  }
  if (!targetingOther && text.startsWith('/') && hasImages) {
    toast('Remove images to run a command');
    return;
  }

  const viewing = isViewing(chatId);
  const chat = (viewing && state.chat)
    || (state.chats || []).find((c) => c.id === chatId)
    || state.chat;

  if (viewing) {
    animateSendButton();
    animateComposerSend();
  }

  sendInFlight = true;
  let uploadedImages = [];
  if (hasImages) {
    try {
      await waitForPendingImagesReady();
      const bad = pendingImages.find((p) => p.status === 'error');
      if (bad) {
        sendInFlight = false;
        if (isViewing(chatId)) toast(bad.error || 'Image prepare failed');
        return;
      }
      uploadedImages = await uploadPendingImages(chatId);
    } catch (err) {
      sendInFlight = false;
      if (isViewing(chatId)) toast(err.message || 'Image upload failed');
      return;
    }
  }

  if (overrideText == null && viewing) {
    input.value = '';
    autoGrow();
    closePop();
    syncActionButton();
    dictation.last = null;
    setDictationRedo(false);
    persistComposerState();
  }

  const promptText = text || (uploadedImages.length ? 'Please look at the attached image(s).' : '');

  if (promptText && !text.startsWith('/')) pushSentHistory(promptText);

  if (viewing) {
    const emptyBox = $('empty');
    if (emptyBox) {
      $('main')?.classList.remove('hero-visible');
      emptyBox.style.transition = 'opacity 0.25s ease, transform 0.35s cubic-bezier(0.22,1.2,0.36,1)';
      emptyBox.style.opacity = '0';
      emptyBox.style.transform = 'translateY(-8px) scale(0.98)';
      setTimeout(() => emptyBox.remove(), 280);
    }
  }

  if (!retry && viewing) {
    const userMsg = {
      role: 'user',
      content: promptText,
      attachments: uploadedImages,
      createdAt: Date.now(),
    };
    state.messages.push(userMsg);
    appendAnimatedMessage(userMsg, { animate: true });
    stickToBottom = true;
    scrollToBottom(true);
  }

  setStreaming(true, chatId);
  sendInFlight = false;
  if (viewing) await new Promise((r) => setTimeout(r, 120));
  beginLiveMessage({ animate: viewing, chatId });
  const L = liveFor(chatId);

  try {
    const res = await fetch(`/api/cursor-chats/${encodeURIComponent(chatId)}/stream`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptText,
        images: uploadedImages,
        retry: !!retry,
        model: applyEffortToModelId(
          chat?.model || state.ui.model || 'auto',
          state.ui.effort || 'medium',
          state.models,
        ),
        mode: chat?.mode || state.ui.mode,
        effort: state.ui.effort || 'medium',
        force: currentApprovalMode() === 'run-everything',
        autoReview: currentApprovalMode() === 'auto-review',
      }),
    });
    if (res.status === 401) { location.href = '/login'; return; }
    if (res.status === 409) {
      sendInFlight = false;
      try {
        if (isViewing(chatId)) await openChat(chatId, { reattachIfRunning: false, quiet: true });
        await reattach(chatId, { reuseLive: true });
      } catch {}
      return;
    }
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Request failed (${res.status})`);
    }
    const { sawDone } = await consumeStream(res, L);
    if (!sawDone && chatId) {
      if (isViewing(chatId)) toast('Reconnecting…');
      await reattach(chatId, { reuseLive: true });
      return;
    }
  } catch (err) {
    if (isNetworkError(err)) {
      if (isViewing(chatId)) toast('Reconnecting…', { sticky: true });
      if (isViewing(chatId)) scheduleResume();
      return;
    }
    if (chatId) {
      try {
        if (isViewing(chatId)) toast('Reconnecting…');
        await reattach(chatId, { reuseLive: true });
        return;
      } catch {}
    }
    if (L.wrap) {
      L.text = L.text || `Connection lost: ${err.message}`;
      finishLiveMessage({ isError: true, content: L.text }, L);
    }
    if (isViewing(chatId)) toast(err.message || 'Agent request failed');
  } finally {
    sendInFlight = false;
    setStreaming(false, chatId);
    refreshList();
  }
}

async function stopTurn() {
  if (!state.chatId) return;
  try {
    await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}/cancel`, { method: 'POST' });
    toast('Stopping…');
  } catch (err) {
    toast(err.message);
  }
}

/** Reattach to a turn that is still running server-side. */
async function reattach(chatId, { reuseLive = false } = {}) {
  if (!chatId || activeStreams.has(chatId)) return;
  setStreaming(true, chatId);
  const L = liveFor(chatId);
  if (!reuseLive || !L.wrap) beginLiveMessage({ chatId, animate: false });
  try {
    const res = await fetch(`/api/cursor-chats/${encodeURIComponent(chatId)}/stream`, {
      credentials: 'same-origin',
    });
    if (!res.ok || !res.body) throw new Error('not running');
    const { sawDone } = await consumeStream(res, liveFor(chatId));
    if (!sawDone) throw new Error('stream ended early');
  } catch (err) {
    const cur = liveFor(chatId);
    if (cur.wrap && !reuseLive) {
      cur.wrap.remove();
      resetLive(cur);
    }
    if (isViewing(chatId)) await openChat(chatId, { reattachIfRunning: false });
    throw err;
  } finally {
    setStreaming(false, chatId);
  }
}

/* ── loading + selection ──────────────────────────────────────────────────── */

async function refreshList({ quiet = false, rethrow = false, skipRender = false } = {}) {
  try {
    const data = await api(`/api/cursor-chats?product=${encodeURIComponent(currentProductId())}`);
    state.chats = data.chats || [];
    state.agentAvailable = data.agentAvailable !== false;
    const serverRunning = new Set(data.running || []);
    for (const id of activeStreams) serverRunning.add(id);
    for (const [id, L] of lives) {
      if (L.wrap) serverRunning.add(id);
    }
    state.running = serverRunning;
    state.streaming = isChatStreaming(state.chatId);
    if (data.uiState) mergeRemoteUi(data.uiState);
    if (!skipRender) renderChatList();
    syncActionButton();
    return true;
  } catch (err) {
    if (err.message === 'auth') return false;
    if (!quiet) toast(friendlyNet(err));
    if (rethrow) throw err;
    return false;
  }
}

let resumeTimer = null;
let resumeInFlight = false;
let lastResumeAt = 0;

function scheduleResume() {
  if (document.hidden) return;
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => { resumeSession(); }, 280);
}

async function resumeSession() {
  if (document.hidden || resumeInFlight) return;
  if (Date.now() - lastResumeAt < 700) return;
  resumeInFlight = true;
  lastResumeAt = Date.now();
  try {
    await withRetry(async () => {
      await refreshList({ quiet: true, rethrow: true });
      const chatId = state.chatId;
      if (!chatId) return;
      const L = lives.get(chatId);
      const running = state.running.has(chatId) || activeStreams.has(chatId);
      if (running && L?.wrap && activeStreams.has(chatId)) return;
      if (running && !activeStreams.has(chatId)) {
        await reattach(chatId, { reuseLive: !!L?.wrap });
        return;
      }
      const follow = stickToBottom || atBottom();
      await refreshList({ quiet: true, rethrow: true });
      if (running && L?.wrap && activeStreams.has(chatId)) return;
      if (running && !activeStreams.has(chatId)) {
        await reattach(chatId, { reuseLive: !!L?.wrap });
        return;
      }
      void follow;
    }, { tries: 6, delay: 450 });
    clearReconnectToast();
  } catch (err) {
    if (err?.message === 'auth') return;
    if (!document.hidden) {
      toast(isNetworkError(err) ? 'Reconnecting…' : friendlyNet(err), { sticky: isNetworkError(err) });
      setTimeout(() => { if (!document.hidden) scheduleResume(); }, 2800);
    }
  } finally {
    resumeInFlight = false;
  }
}

async function openChat(id, { reattachIfRunning = true, quiet = false, preserveScroll = false } = {}) {
  persistComposerState();
  const snapTop = preserveScroll ? ($('messages')?.scrollTop || 0) : 0;
  try {
    if (!imagesUploading) clearPendingImages();
    const data = await api(`/api/cursor-chats/${encodeURIComponent(id)}?limit=${THREAD_PAGE}`);
    closeContextPanel();
    state.chatId = data.chat.id;
    state.chat = data.chat;
    if (state.chat?.product && state.chat.product !== state.ui.product) {
      state.ui.product = state.chat.product;
      queueUiSync({ product: state.chat.product });
      updateProductSwitchLabel();
      loadModels().catch(() => {});
    }
    applyMessagePage(data);
    state.routedModel = null;
    state._lastUsage = null;
    state._lastUsageChatId = null;
    state.contextPct = 0;
    state.filesEdited = 0;
    for (let i = (state.messages.length || 0) - 1; i >= 0; i -= 1) {
      const m = state.messages[i];
      const routed = m?.usage?.resolvedModel || (m?.role === 'assistant' && m.model && m.model !== 'auto' ? m.model : null);
      if (routed) { state.routedModel = routed; break; }
    }
    applyChatToChips();
    state.streaming = isChatStreaming(state.chatId);
    applyDraftFromUi({ force: true });
    syncActionButton();
    renderThread({ immediate: true });
    scheduleMarkChatViewed(state.chatId);
    if (preserveScroll) {
      stickToBottom = false;
      const m = $('messages');
      if (m) m.scrollTop = snapTop;
    } else {
      stickToBottom = true;
      scrollToBottom(true);
    }
    queueUiSync({ activeChatId: isBlankAgent(state.chat, state.messages) ? null : state.chatId });
    try {
      const url = new URL(location.href);
      if (isBlankAgent(state.chat, state.messages)) url.searchParams.delete('chat');
      else url.searchParams.set('chat', state.chatId);
      history.replaceState(null, '', url);
    } catch {}
    if (reattachIfRunning && data.run?.running && !activeStreams.has(state.chatId)) {
      await reattach(state.chatId, { reuseLive: !!lives.get(state.chatId)?.wrap });
    }
  } catch (err) {
    if (err.message === 'auth') return;
    if (!quiet) toast(friendlyNet(err));
    if (quiet) throw err;
  }
}

async function selectChat(id) {
  if (id === state.chatId) return;
  if (isMobile()) closeSidebar();
  const stub = state.chats.find((c) => c.id === id);
  if (stub && (stub.source === 'cli' || stub.source === 'claude-cli') && !stub.imported) {
    toast(stub.source === 'claude-cli' ? 'Resuming Claude Code session…' : 'Resuming terminal session…');
  }
  await openChat(id);
  if (stub && (stub.source === 'cli' || stub.source === 'claude-cli') && !stub.imported) await refreshList();
}

async function createChat() {
  try {
    const data = await api('/api/cursor-chats', {
      method: 'POST',
      body: JSON.stringify({
        cwd: state.chat?.cwd || state.ui.cwd || '',
        model: state.chat?.model || state.ui.model || defaultModelForProduct(currentProductId()),
        mode: state.chat?.mode || state.ui.mode,
        product: currentProductId(),
        // New chats always start on Auto-review; Run everything is per-chat once chosen
        approvalMode: 'auto-review',
      }),
    });
    closeContextPanel();
    state.chatId = data.chat.id;
    state.chat = data.chat;
    state.messages = [];
    state.routedModel = null;
    state._lastUsage = null;
    state._lastUsageChatId = null;
    state.contextPct = 0;
    state.filesEdited = 0;
    state.streaming = false;
    // The "_new" draft was for the unsaved composer; now that a real chat
    // exists it must not leak into the next brand-new conversation.
    if (state.ui.drafts && state.ui.drafts._new) {
      const drafts = { ...(state.ui.drafts || {}) };
      delete drafts._new;
      queueUiSync({ drafts });
    }
    syncApprovalFlags('auto-review');
    applyChatToChips();
    renderThread();
    syncActionButton();
    await refreshList();
    return data.chat;
  } catch (err) {
    toast(err.message);
    return null;
  }
}

async function newChat() {
  if (isBlankAgent(state.chat, state.messages) && !isChatStreaming(state.chatId) && !pendingList(state.chatId).length) {
    toast('Already in a new chat');
    focusEl($('input'));
    return;
  }
  const existing = findBlankListedChat();
  if (existing) {
    if (isMobile()) closeSidebar();
    await openChat(existing.id);
    focusEl($('input'));
    return;
  }
  if (isMobile()) closeSidebar();
  clearPendingImages();
  await createChat();
  focusEl($('input'));
  syncNewChatButton();
}

function isBlankAgent(chat, messages) {
  if (!chat) return false;
  const title = String(chat.title || 'New chat').trim();
  const untitled = !title || /^new chat$/i.test(title);
  const real = (messages || []).filter((m) => m.role === 'user' || m.role === 'assistant');
  return untitled && real.length === 0;
}

/** Empty untitled chats stay off the sidebar until the first message. */
function isBlankListEntry(c) {
  if (!c || c.source === 'cli' || c.source === 'claude-cli') return false;
  if (state.running.has(c.id) || activeStreams.has(c.id)) return false;
  const untitled = !c.title || /^new chat$/i.test(String(c.title).trim());
  const empty = !(c.messageCount > 0) && !c.lastPrompt;
  if (!untitled || !empty) return false;
  if (c.id === state.chatId && (state.messages || []).some((m) => m.role === 'user' || m.role === 'assistant')) {
    return false;
  }
  try { if (pendingList(c.id).length) return false; } catch {}
  return true;
}

function findBlankListedChat() {
  return (state.chats || []).find((c) => {
    if (c.source === 'cli' || c.source === 'claude-cli') return false;
    if (c.id === state.chatId) return false;
    if (state.running.has(c.id) || activeStreams.has(c.id)) return false;
    const untitled = !c.title || /^new chat$/i.test(String(c.title).trim());
    const empty = !(c.messageCount > 0) && !c.lastPrompt;
    return untitled && empty;
  });
}

function syncNewChatButton() {
  const btn = $('new-chat');
  if (!btn) return;
  const blocked = isBlankAgent(state.chat, state.messages)
    && !isChatStreaming(state.chatId)
    && !pendingList(state.chatId).length;
  btn.disabled = blocked;
  btn.title = blocked ? 'Already in a new chat' : 'New chat';
}

function setMorphText(btn, text) {
  const morph = btn?.querySelector('.morph');
  if (!morph) {
    const span = btn?.querySelector('span:not(.pill-ico)');
    if (span) span.textContent = text;
    return;
  }
  const label = String(text || '');
  const measure = morph.querySelector('.morph-measure');
  let vis = morph.querySelector('.morph-vis');
  const prev = measure?.textContent ?? vis?.textContent ?? '';
  if (measure) measure.textContent = label;
  if (vis) {
    if (prev === label) {
      // Same label — don't recreate the node (avoids jump/scale animation)
      morph.style.width = `${Math.min(220, Math.max(16, measure?.offsetWidth || vis.offsetWidth || 16))}px`;
      return;
    }
    vis.textContent = label;
  }
  // Measure off-DOM so width works even while the toolbar is display:none
  const probe = document.createElement('span');
  probe.textContent = label;
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;white-space:nowrap;visibility:hidden;padding:0 1px;font:600 12px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif';
  document.body.appendChild(probe);
  const w = Math.min(220, Math.max(16, probe.offsetWidth));
  probe.remove();
  morph.style.width = `${w}px`;
}

const MODEL_ICON_URLS = {
  cursor: '/lib/model-icons/cursor.svg',
  opencode: '/lib/model-icons/opencode.svg',
  codex: '/lib/model-icons/codex.svg',
  openai: '/lib/model-icons/openai.svg',
  claude: '/lib/model-icons/claude.svg',
  gemini: '/lib/model-icons/gemini.svg',
  glm: '/lib/model-icons/glm.svg',
  deepseek: '/lib/model-icons/deepseek.svg',
  qwen: '/lib/model-icons/qwen.svg',
  kimi: '/lib/model-icons/kimi.svg',
  minimax: '/lib/model-icons/minimax.svg',
  xiaomi: '/lib/model-icons/xiaomi.svg',
  nvidia: '/lib/model-icons/nvidia.svg',
  xai: '/lib/model-icons/xai.svg',
  meta: '/lib/model-icons/meta.svg',
  tencent: '/lib/model-icons/tencent.svg',
};

const MODEL_ICON_RULES = [
  { re: /\b(composer|cursor)\b/, icon: 'cursor' },
  { re: /\b(gpt|openai|codex|o1|o3|o4|luna)\b/, icon: 'openai' },
  { re: /\b(claude|anthropic|opus|sonnet|haiku|fable)\b/, icon: 'claude' },
  { re: /\b(gemini|google)\b/, icon: 'gemini' },
  { re: /\b(glm|z-?ai)\b/, icon: 'glm' },
  { re: /\b(deepseek)\b/, icon: 'deepseek' },
  { re: /(qwen|alibaba|tongyi)/, icon: 'qwen' },
  { re: /\b(kimi|moonshot)\b/, icon: 'kimi' },
  { re: /\b(minimax)\b/, icon: 'minimax' },
  { re: /\b(mimo|xiaomi)\b/, icon: 'xiaomi' },
  { re: /\b(nemotron|nvidia)\b/, icon: 'nvidia' },
  { re: /\b(grok|xai)\b/, icon: 'xai' },
  { re: /\b(muse|meta|llama)\b/, icon: 'meta' },
  { re: /\b(hy3|hunyuan|tencent)\b/, icon: 'tencent' },
];

function modelFamily(idOrLabel) {
  const s = String(idOrLabel || '').toLowerCase();
  const own = { opencode: 'opencode', codex: 'codex', 'claude-code': 'claude' }[currentProductId()] || 'cursor';
  if (/\b(auto|default)\b/.test(s)) return own;
  for (const rule of MODEL_ICON_RULES) {
    if (rule.re.test(s)) return rule.icon;
  }
  return 'cursor';
}

function modelIconUrl(idOrLabel) {
  return MODEL_ICON_URLS[modelFamily(idOrLabel)] || MODEL_ICON_URLS.cursor;
}

function cleanModelLabel(label, id) {
  let s = String(label || id || 'auto').trim();
  s = s.replace(/\s*\((current,?\s*default|NO ZDR|default|current)\)\s*/gi, '').trim();
  // Effort lives on its own chip — drop Low/Medium/High/Extra High/Max from the name
  s = s.replace(/\bextra\s*high\b/gi, '');
  s = s.replace(/\b(low|medium|high|max|none)\b/gi, '');
  s = s.replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/\s+,/g, ',').replace(/,\s*$/g, '').trim();
  return s || id || 'auto';
}

function setModelIcon(btn, idOrLabel) {
  const img = btn?.querySelector('img.model-ico');
  if (!img) return;
  const family = modelFamily(idOrLabel);
  const url = MODEL_ICON_URLS[family] || MODEL_ICON_URLS.cursor;
  if (img.getAttribute('src') !== url) img.setAttribute('src', url);
  img.alt = family;
  // OpenAI mark is dark — invert on our black UI
  img.style.filter = family === 'openai' ? 'invert(1)' : '';
  img.style.background = 'transparent';
}

function setEffortBars(effort) {
  const lo = $('chip-effort')?.querySelector('.bar-lo');
  const mid = $('chip-effort')?.querySelector('.bar-mid');
  const hi = $('chip-effort')?.querySelector('.bar-hi');
  if (!lo || !mid || !hi) return;
  const level = effortLevel(effort); // 1..3 (xhigh/max still 3)
  lo.setAttribute('opacity', '1');
  mid.setAttribute('opacity', level >= 2 ? '1' : '0.3');
  hi.setAttribute('opacity', level >= 3 ? '1' : '0.3');
}

function normalizeEffort(v) {
  const s = String(v || '').toLowerCase().replace(/[_\s]+/g, '-');
  if (s === 'extra-high' || s === 'extrahigh' || s === 'xhigh') return 'xhigh';
  if (s === 'max') return 'max';
  if (s === 'none') return 'low';
  if (s === 'low' || s === 'medium' || s === 'high') return s;
  return 'medium';
}

function effortLevel(effort) {
  const e = normalizeEffort(effort);
  if (e === 'low') return 1;
  if (e === 'medium') return 2;
  return 3; // high, xhigh, max — anything above high still lights 3 bars
}

const EFFORT_LABEL = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
};
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];
const EFFORT_HINT = {
  low: '1 bar — lightest',
  medium: '2 bars — balanced',
  high: '3 bars — strong',
  xhigh: '3 bars — extra high',
  max: '3 bars — maximum',
};

function effortFromModelId(modelId) {
  const m = String(modelId || '').match(/-(low|medium|high|xhigh|max|none)(?:-fast)?(?:\[|$)/i)
    || String(modelId || '').match(/effort=(low|medium|high|xhigh|max|none)/i);
  return m ? normalizeEffort(m[1]) : null;
}

function modelEffortStem(modelId) {
  const id = String(modelId || '');
  const suf = id.match(/^(.*)-(low|medium|high|xhigh|max|none)(-fast)?$/i);
  if (suf) return { stem: suf[1], fast: suf[3] || '', effort: normalizeEffort(suf[2]) };
  return { stem: id, fast: '', effort: null };
}

function effortSuffixCandidates(stem, effort, fast = '') {
  const e = normalizeEffort(effort);
  const f = fast || '';
  if (e === 'max') {
    return [`${stem}-max${f}`, `${stem}-max`, `${stem}-xhigh${f}`, `${stem}-xhigh`];
  }
  if (e === 'xhigh') {
    return [`${stem}-xhigh${f}`, `${stem}-xhigh`, `${stem}-max${f}`, `${stem}-max`];
  }
  if (e === 'medium') {
    // Some families use a bare id (no suffix) as the default/medium tier
    return [`${stem}-medium${f}`, `${stem}-medium`, `${stem}${f}`, stem];
  }
  if (e === 'high') {
    return [`${stem}-high${f}`, `${stem}-high`, stem];
  }
  return [`${stem}-${e}${f}`, `${stem}-${e}`];
}

/** Which effort tiers exist for this model. Prefers real `variants` metadata
 *  from the catalog listing; falls back to legacy sibling-suffix matching. */
function availableEffortsForModel(modelId, models) {
  const list = Array.isArray(models) ? models : [];
  const { stem } = modelEffortStem(modelId);
  if (!stem || isAutoModel(stem)) return [];
  const entry = list.find((m) => m && (m.id === modelId || m.id === stem || String(m.id || '').endsWith(`/${stem}`)));
  if (entry && 'variants' in entry) {
    const tiers = Array.isArray(entry.variants) ? entry.variants.filter((v) => v !== 'none') : null;
    return tiers ? EFFORT_ORDER.filter((e) => tiers.includes(e)) : [];
  }
  const found = new Set();
  let bare = false;
  for (const m of list) {
    if (m.id === stem) {
      bare = true;
      continue;
    }
    const mm = String(m.id || '').match(/^(.*)-(low|medium|high|xhigh|max|none)(-fast)?$/i);
    if (mm && mm[1] === stem) found.add(normalizeEffort(mm[2]));
  }
  if (bare && !found.has('medium')) found.add('medium');
  return EFFORT_ORDER.filter((e) => found.has(e));
}

function applyEffortToModelId(modelId, effort, models) {
  const e = normalizeEffort(effort);
  const id = String(modelId || 'auto');
  const list = Array.isArray(models) ? models : [];
  const byId = new Set(list.map((m) => m.id));

  // Bracket param form
  if (/\[/.test(id)) {
    if (/effort=/i.test(id)) return id.replace(/effort=[^,\]]+/i, `effort=${e}`);
    return id.replace(/\]\s*$/, `,effort=${e}]`);
  }

  const { stem, fast } = modelEffortStem(id);
  for (const c of effortSuffixCandidates(stem, e, fast)) {
    if (byId.has(c)) return c;
  }

  // Models without effort variants (auto/composer) keep id; effort still stored in UI
  return id;
}

function pickFamilyPreferred(models, stem) {
  return models.find((m) => m.id === stem)
    || models.find((m) => effortFromModelId(m.id) === 'medium')
    || models[0];
}

/** One row per model family — effort siblings (low/medium/high/…) collapse together. */
function uniqueModelFamilies(models) {
  const list = Array.isArray(models) ? models : [];
  const groups = new Map();
  const order = [];
  for (const m of list) {
    const id = String(m.id || '').trim();
    if (!id) continue;
    const key = isAutoModel(id) ? 'auto' : (modelEffortStem(id).stem || id);
    if (!groups.has(key)) {
      groups.set(key, { stem: key, models: [] });
      order.push(key);
    }
    groups.get(key).models.push(m);
  }
  const currentId = state.chat?.model || state.ui.model || 'auto';
  const currentKey = isAutoModel(currentId) ? 'auto' : (modelEffortStem(currentId).stem || currentId);
  return order.map((key) => {
    const g = groups.get(key);
    const preferred = pickFamilyPreferred(g.models, key);
    const label = cleanModelLabel(preferred.label, preferred.id);
    const search = g.models.map((m) => {
      const stem = isAutoModel(m.id) ? 'auto' : modelEffortStem(m.id).stem;
      return `${cleanModelLabel(m.label, m.id)} ${stem}`;
    }).join(' ');
    return {
      stem: key,
      id: preferred.id,
      label,
      search,
      family: modelFamily(`${preferred.id} ${preferred.label}`),
      current: currentKey === key,
    };
  }).sort((a, b) => modelRankScore(b) - modelRankScore(a));
}

function modelVersionKey(s) {
  const t = String(s || '').toLowerCase();
  const dotted = [...t.matchAll(/(\d+)\.(\d+)/g)];
  if (dotted.length) return Math.max(...dotted.map((m) => Number(m[1]) * 100 + Number(m[2])));
  const dashed = [...t.matchAll(/(\d+)-(\d+)/g)];
  if (dashed.length) return Math.max(...dashed.map((m) => Number(m[1]) * 100 + Number(m[2])));
  const one = t.match(/\b(\d{1,2})\b/);
  return one ? Number(one[1]) : 0;
}

/** Higher = newer / better. Auto is always first; then current flagships. */
function modelRankScore(item) {
  const s = `${item?.stem || ''} ${item?.label || ''} ${item?.id || ''}`.toLowerCase();
  if (isAutoModel(item?.stem || item?.id)) return 1_000_000;

  let band = 10000;
  if (/grok[- ]?4\.6/.test(s)) band = 92000;
  else if (/opus[- ]?5\b/.test(s)) band = 91000;
  else if (/sonnet[- ]?5\b/.test(s)) band = 90000;
  else if (/fable[- ]?5\b/.test(s)) band = 89000;
  else if (/\bsol\b/.test(s) && /gpt-?5\.6|5\.6/.test(s)) band = 88000;
  else if (/\bluna\b/.test(s)) band = 87000;
  else if (/gpt-?5\.6/.test(s)) band = 86000;
  else if (/composer[- ]?2\.5/.test(s)) band = 85000;
  else if (/gemini[- ]?3\.7/.test(s)) band = 84000;
  else if (/grok[- ]?4\.5/.test(s)) band = 72000;
  else if (/opus[- ]?4[.-]8/.test(s)) band = 71000;
  else if (/gpt-?5\.5/.test(s)) band = 70000;
  else if (/\bcomposer\b/.test(s)) band = 68000;
  else if (/\bgrok\b/.test(s)) band = 66000;
  else if (/\bcodex\b/.test(s) || /gpt-?5\.3/.test(s)) band = 64000;
  else if (/gpt-?5\b/.test(s)) band = 62000;
  else if (/\bopus\b/.test(s)) band = 60000;
  else if (/\bfable\b/.test(s)) band = 59000;
  else if (/\bsonnet\b/.test(s)) band = 58000;
  else if (/\bclaude\b/.test(s)) band = 57000;
  else if (/\bgemini\b/.test(s)) band = 56000;
  else if (/\b(gpt-?4|o3|o4)\b/.test(s)) band = 52000;
  else if (/\b(kimi|moonshot)\b/.test(s)) band = 42000;
  else if (/\bhaiku\b/.test(s)) band = 36000;
  else if (/\bglm\b/.test(s)) band = 30000;

  let bonus = 0;
  if (/\b(pro|max|thinking)\b/.test(s)) bonus += 40;
  if (/\b(mini|nano|lite|fast|haiku)\b/.test(s)) bonus -= 80;
  return band + modelVersionKey(s) + bonus;
}

function pinnedModelStems() {
  const raw = state.ui.pinnedModels;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const x of raw) {
    const s = String(x || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function togglePinnedModel(stem) {
  const key = String(stem || '').trim();
  if (!key || isAutoModel(key)) return;
  const cur = pinnedModelStems();
  const next = cur.includes(key) ? cur.filter((s) => s !== key) : [key, ...cur];
  queueUiSync({ pinnedModels: next });
  renderModelDropdown();
}

function compactSearch(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function modelMatchesQuery(item, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const hay = `${item.label} ${item.stem} ${item.id} ${item.search}`.toLowerCase();
  const compactHay = compactSearch(hay);
  const tokens = q.split(/\s+/).filter(Boolean);
  return tokens.every((t) => {
    if (hay.includes(t)) return true;
    const compact = compactSearch(t);
    return !!(compact && compactHay.includes(compact));
  });
}

function modelMatchScore(item, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return item.current ? -1 : 0;
  const label = String(item.label || '').toLowerCase();
  const stem = String(item.stem || '').toLowerCase();
  const compactQ = compactSearch(q);
  if (label === q || stem === q) return 0;
  if (label.startsWith(q) || stem.startsWith(q)) return 1;
  if (compactSearch(label).startsWith(compactQ) || compactSearch(stem).startsWith(compactQ)) return 2;
  if (label.includes(q) || stem.includes(q)) return 3;
  return 4;
}

function effortForFamily(stem, prevEffort) {
  const choices = availableEffortsForModel(stem, state.models);
  const prev = normalizeEffort(prevEffort);
  if (!choices.length) return prev;
  if (choices.includes(prev)) return prev;
  if ((prev === 'xhigh' || prev === 'max') && choices.includes('high')) return 'high';
  if (prev === 'high' && choices.includes('xhigh')) return 'xhigh';
  if (choices.includes('medium')) return 'medium';
  return choices[0];
}

function effortBarsSvg(effort) {
  const level = effortLevel(effort);
  return `<svg class="effort-bars menu-effort-bars" viewBox="0 0 14 14" fill="none" aria-hidden="true">
    <rect x="1.5" y="8" width="2.5" height="4.5" rx="1" fill="currentColor" opacity="1"/>
    <rect x="5.75" y="5" width="2.5" height="7.5" rx="1" fill="currentColor" opacity="${level >= 2 ? 1 : 0.3}"/>
    <rect x="10" y="2" width="2.5" height="10.5" rx="1" fill="currentColor" opacity="${level >= 3 ? 1 : 0.3}"/>
  </svg>`;
}

/* ── PromptInput expand / action morph ────────────────────────────────────── */

let promptExpanded = false;
let promptSmooth = false;
let listening = false;

function collapsedPromptHeight() {
  return isMobile() ? 40 : 36;
}

function prefersReducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

function finishPromptCardHeight() {
  const card = $('prompt-card');
  if (!card) return;
  if (promptExpanded) card.style.height = 'auto';
  else card.style.height = `${collapsedPromptHeight()}px`;
}

function animatePromptCard(expand) {
  const card = $('prompt-card');
  if (!card) return;
  if (prefersReducedMotion()) {
    card.style.height = expand ? 'auto' : `${collapsedPromptHeight()}px`;
    return;
  }
  const from = card.offsetHeight || collapsedPromptHeight();
  card.style.height = `${from}px`;
  void card.offsetHeight;
  if (expand) {
    const want = Math.max(card.scrollHeight, isMobile() ? 120 : 128);
    card.style.height = `${want}px`;
  } else {
    card.style.height = `${collapsedPromptHeight()}px`;
  }
}

let promptCardHeightWired = false;

function wirePromptCardHeight() {
  if (promptCardHeightWired) return;
  const card = $('prompt-card');
  if (!card) return;
  promptCardHeightWired = true;
  card.addEventListener('transitionend', (e) => {
    if (e.target !== card || e.propertyName !== 'height') return;
    finishPromptCardHeight();
  });
}

function setPromptExpanded(on, { smooth = true, focus = true } = {}) {
  const composer = $('composer');
  const input = $('input');
  const card = $('prompt-card');
  if (!composer) return;
  wirePromptCardHeight();
  const next = !!on;
  if (next === promptExpanded) {
    if (next && focus) focusEl(input);
    return;
  }
  const from = card?.offsetHeight || collapsedPromptHeight();
  promptExpanded = next;
  promptSmooth = smooth !== false;
  composer.classList.toggle('expanded', promptExpanded);
  composer.classList.toggle('smooth', promptSmooth);
  if (!promptExpanded && input) input.style.height = '0px';
  if (promptExpanded) {
    autoGrow();
    if (focus) focusEl(input);
    requestAnimationFrame(() => remeasureMorphWidths());
  }
  if (!card) {
    keepComposerScroll();
    return;
  }
  if (prefersReducedMotion() || smooth === false) {
    card.style.height = promptExpanded ? 'auto' : `${collapsedPromptHeight()}px`;
    keepComposerScroll();
    return;
  }
  card.style.height = `${from}px`;
  void card.offsetHeight;
  card.style.height = promptExpanded
    ? `${Math.max(card.scrollHeight, isMobile() ? 120 : 128)}px`
    : `${collapsedPromptHeight()}px`;
  keepComposerScroll();
}

function keepComposerScroll() {
  requestAnimationFrame(() => {
    if (stickToBottom) scrollToBottom();
    updateJump();
  });
}

function remeasureMorphWidths() {
  for (const btn of document.querySelectorAll('.prompt-pill')) {
    const morph = btn.querySelector('.morph');
    const measure = morph?.querySelector('.morph-measure');
    if (!morph || !measure) continue;
    const w = Math.min(220, Math.max(16, measure.offsetWidth || 16));
    morph.style.width = `${w}px`;
  }
}

let promptCollapseTimer = null;

function promptShouldStayOpen() {
  if (listening || dictation.stopping || state.streaming) return true;
  if (imagesUploading || pendingImages.length) return true;
  if ($('composer')?.classList.contains('enhancing')) return true;
  if (String($('input')?.value || '').trim()) return true;
  if (state.sheet?.open) return true;
  if (state.pop?.open) return true;
  if (menuIsVisible()) return true;
  if ($('model-dd')?.classList.contains('open')) return true;
  if ($('cwd-dd')?.classList.contains('open')) return true;
  if ($('sudo-lock')?.classList.contains('open')) return true;
  const ae = document.activeElement;
  if (ae && (
    $('composer')?.contains(ae)
    || $('sheet')?.contains(ae)
    || $('menu')?.contains(ae)
    || $('model-dd')?.contains(ae)
    || $('cwd-dd')?.contains(ae)
    || $('pop')?.contains(ae)
  )) return true;
  return false;
}

function cancelPromptCollapse() {
  clearTimeout(promptCollapseTimer);
  promptCollapseTimer = null;
}

function schedulePromptCollapse(delay = 160) {
  cancelPromptCollapse();
  promptCollapseTimer = setTimeout(() => {
    promptCollapseTimer = null;
    if (promptShouldStayOpen()) return;
    setPromptExpanded(false, { focus: false });
  }, delay);
}

function keepPromptOpen({ focus = false } = {}) {
  cancelPromptCollapse();
  setPromptExpanded(true, { focus });
}

function syncActionButton() {
  const send = $('send');
  if (!send) return;
  const hasValue = composerHasPayload();
  send.classList.remove('show-send', 'show-mic', 'show-stop');
  if (imagesUploading) {
    send.classList.add('show-send');
    send.title = 'Uploading…';
    send.setAttribute('aria-label', 'Uploading');
    send.disabled = true;
    return;
  }
  send.disabled = false;
  if (state.streaming && hasValue) {
    send.classList.add('show-send');
    send.title = 'Queue message';
    send.setAttribute('aria-label', 'Queue message');
  } else if (state.streaming) {
    send.classList.add('show-stop');
    send.title = 'Stop';
    send.setAttribute('aria-label', 'Stop');
  } else if (listening) {
    send.classList.add('show-send');
    send.title = 'Send after transcription';
    send.setAttribute('aria-label', 'Send after transcription');
  } else if (hasValue) {
    send.classList.add('show-send');
    send.title = 'Send';
    send.setAttribute('aria-label', 'Send');
  } else {
    send.classList.add('show-mic');
    send.title = 'Dictate';
    send.setAttribute('aria-label', 'Dictate');
  }
  send.disabled = false;
}

function onActionButtonClick(e) {
  e?.preventDefault?.();
  if (imagesUploading || sendInFlight) return;
  if (state.streaming) {
    if (composerHasPayload()) send();
    else stopTurn();
    return;
  }
  if (listening) {
    stopDictation({ sendAfter: true });
    return;
  }
  if (dictation.stopping || $('composer')?.classList.contains('enhancing')) return;
  if (composerHasPayload()) send();
  else toggleMic();
}

function billedInputTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  return Math.max(0, Number(usage.inputTokens ?? usage.input_tokens ?? 0) || 0);
}

/** Prompt tokens for a single LLM round (input + cache, disjoint). Multi-tool
 *  agent turns report cumulative billing — callers must reject values > window. */
function billedContextTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  const input = billedInputTokens(usage);
  const cacheRead = Math.max(0, Number(
    usage.cacheReadTokens ?? usage.cache_read_tokens ?? usage.cache_read_input_tokens ?? 0,
  ) || 0);
  const cacheWrite = Math.max(0, Number(
    usage.cacheWriteTokens ?? usage.cache_write_tokens ?? usage.cache_creation_input_tokens ?? 0,
  ) || 0);
  return input + cacheRead + cacheWrite;
}

function toolCallChars(tool) {
  if (!tool || typeof tool !== 'object') return 0;
  let n = 0;
  for (const k of ['title', 'command', 'target', 'stdout', 'stderr', 'diff', 'prompt', 'liveDelta']) {
    n += String(tool[k] || '').length;
  }
  if (tool.args) n += typeof tool.args === 'string' ? tool.args.length : JSON.stringify(tool.args).length;
  const result = tool.result;
  if (result && typeof result === 'object') {
    n += String(result.stdout || result.output || result.text || '').length;
    n += String(result.stderr || '').length;
    n += String(result.diff || '').length;
  }
  return n;
}

/** Conversation occupancy — what Cursor's ring measures — not billed inputTokens. */
function estimateConversationTokens(messages, extraLive) {
  let chars = 0;
  for (const msg of messages || []) {
    chars += String(msg.content || '').length;
    chars += String(msg.thinking || '').length;
    for (const t of msg.toolCalls || []) chars += toolCallChars(t);
  }
  if (extraLive) {
    chars += String(extraLive.text || '').length;
    chars += String(extraLive.thinking || '').length;
    if (extraLive.tools) {
      for (const entry of extraLive.tools.values()) chars += toolCallChars(entry?.tool);
    }
  }
  return Math.ceil(chars / 4);
}

function contextLimitForAgentModel(modelId) {
  const id = String(modelId || '');
  const label = String(state.models.find((m) => m.id === id)?.label || '');
  const s = `${id} ${label}`.toLowerCase();
  // Cursor's agent CLI ring is the working window (200k), not the model's max
  // advertised size. Only jump to 1M/300k when the picker says so.
  if (/context\s*=\s*1m|\b1m\b|1000k/.test(s)) return 1_000_000;
  if (/context\s*=\s*300k|\b300k\b/.test(s)) return 300_000;
  if (/context\s*=\s*200k|\b200k\b/.test(s)) return 200_000;
  return 200_000;
}

function latestUsage() {
  if (state._lastUsage && state._lastUsageChatId === state.chatId) {
    return {
      usage: state._lastUsage,
      model: state._lastUsage.resolvedModel || state.routedModel || state.chat?.model || state.ui.model,
    };
  }
  for (let i = state.messages.length - 1; i >= 0; i -= 1) {
    const msg = state.messages[i];
    if (msg?.usage) {
      return {
        usage: msg.usage,
        model: msg.usage.resolvedModel || msg.model || state.routedModel,
      };
    }
  }
  return null;
}

function contextModelId() {
  const hit = latestUsage();
  return hit?.usage?.resolvedModel || hit?.model || state.routedModel
    || state.chat?.model || state.ui.model || 'auto';
}

function liveForThisChat() {
  const L = currentLive();
  return (state.streaming && L?.chatId === state.chatId) ? L : null;
}

/** Prefer last-turn billed occupancy when it is a single LLM round (≤ window). */
function contextUsedTokens() {
  const hit = latestUsage();
  const fromUsage = billedContextTokens(hit?.usage);
  const limit = contextLimitForAgentModel(contextModelId());
  // Multi-tool agent turns report cumulative billing (often >> window). Only trust
  // usage when it fits in the working context window.
  if (fromUsage > 0 && fromUsage <= limit) return { used: fromUsage, source: 'usage' };
  const msgs = state.messages || [];
  const idx = (() => {
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (isCompactSummaryMsg(msgs[i])) return i;
    }
    return -1;
  })();
  const slice = idx < 0 ? msgs : msgs.slice(idx);
  const estimated = estimateConversationTokens(slice, liveForThisChat());
  return { used: estimated, source: 'estimate' };
}

function computeContextPct() {
  const { used } = contextUsedTokens();
  if (!used) return 0;
  const limit = contextLimitForAgentModel(contextModelId());
  return Math.min(100, Math.round((100 * used) / Math.max(1, limit)));
}

function countFilesEdited() {
  const paths = new Set();
  for (const msg of state.messages || []) {
    for (const t of msg.toolCalls || []) {
      if (t.kind !== 'edit' && t.kind !== 'delete') continue;
      const p = t.target || t.args?.path || t.args?.file || '';
      if (p) paths.add(String(p));
      else paths.add(`${t.callId || t.id || paths.size}`);
    }
  }
  // Live in-flight tools
  const liveTools = currentLive()?.tools;
  if (liveTools) {
    for (const { tool } of liveTools.values()) {
      if (tool.kind !== 'edit' && tool.kind !== 'delete') continue;
      const p = tool.target || tool.args?.path || tool.args?.file || '';
      if (p) paths.add(String(p));
    }
  }
  return paths.size;
}

function statusModelLabel() {
  const model = state.chat?.model || state.ui.model || 'auto';
  if (isAutoModel(model)) return 'auto';
  const label = cleanModelLabel(
    state.models.find((m) => m.id === model)?.label || model,
    model,
  );
  return String(label || model).split(/\s+/)[0].toLowerCase() || 'auto';
}

const CTX_RING_C = 2 * Math.PI * 7; // r=7

function chatHasContextWork() {
  if (isChatStreaming(state.chatId)) return true;
  if (pendingList(state.chatId).length) return true;
  return (state.messages || []).some((m) => m.role === 'user' || m.role === 'assistant');
}

function setContextRing(pct) {
  const chip = $('chip-context');
  if (!chip) return;
  const fill = chip.querySelector('.ctx-fill');
  const meta = $('ctx-meta');
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  state.contextPct = p;
  state.filesEdited = countFilesEdited();
  if (fill) {
    fill.style.strokeDasharray = String(CTX_RING_C);
    fill.style.strokeDashoffset = String(CTX_RING_C * (1 - p / 100));
  }
  chip.classList.toggle('warn', p >= 70 && p < 90);
  chip.classList.toggle('hot', p >= 90);
  const show = chatHasContextWork();
  chip.hidden = !show;
  chip.classList.toggle('compacting', thisChatCompacting());
  const files = state.filesEdited;
  const filesBit = files === 1 ? '1 file' : `${files} files`;
  if (meta) {
    meta.textContent = thisChatCompacting() ? 'Compacting…' : `${p}% · ${filesBit}`;
  }
  const { used } = contextUsedTokens();
  const limit = contextLimitForAgentModel(contextModelId());
  const tip = used
    ? `Context ${p}% · ~${fmtTokens(used)} / ${fmtTokens(limit)}\n${filesBit} edited`
    : `Context ${p}% · ${filesBit} edited`;
  chip.removeAttribute('title');
  chip.dataset.tip = tip;
  chip.dataset.tipMulti = '1';
  if ($('ctx-panel')?.classList.contains('open')) renderContextPanel();
}

const APPROVAL_MODES = ['auto-review', 'ask', 'run-everything'];
const APPROVAL_LABEL = {
  'auto-review': 'Auto-review',
  ask: 'Ask',
  'run-everything': 'Run everything',
};

function normalizeApprovalMode(v) {
  const s = String(v || '').toLowerCase().trim();
  if (s === 'run-everything' || s === 'run_everything' || s === 'yolo' || s === 'force') return 'run-everything';
  if (s === 'ask' || s === 'manual' || s === 'ask-first') return 'ask';
  if (s === 'auto-review' || s === 'auto_review' || s === 'autoreview' || s === 'auto') return 'auto-review';
  // Legacy boolean pair
  return 'auto-review';
}

function approvalModeFromFlags(runEverything, autoReview) {
  if (runEverything === true || runEverything === 'true' || runEverything === 1) return 'run-everything';
  if (autoReview === false || autoReview === 0 || autoReview === 'false') {
    // explicit false + not yolo → ask, unless both unset (then default auto-review)
    if (runEverything === false || runEverything === 0 || runEverything === 'false') return 'ask';
  }
  if (autoReview) return 'auto-review';
  if (runEverything === false) return 'ask';
  return 'auto-review';
}

function currentApprovalMode() {
  const fromChat = state.chat?.approvalMode;
  if (fromChat) return normalizeApprovalMode(fromChat);
  if (state.ui.approvalMode) return normalizeApprovalMode(state.ui.approvalMode);
  return approvalModeFromFlags(state.ui.runEverything, state.ui.autoReview);
}

function syncApprovalFlags(mode) {
  const m = normalizeApprovalMode(mode);
  state.ui.approvalMode = m;
  state.ui.runEverything = m === 'run-everything';
  state.ui.autoReview = m === 'auto-review';
  return m;
}

function syncApprovalChips() {
  const isOC = currentProductId() === 'opencode';
  let mode = syncApprovalFlags(currentApprovalMode());
  if (isOC && mode === 'auto-review') mode = syncApprovalFlags('ask');
  $('composer')?.classList.toggle('run-everything', mode === 'run-everything');
  const chip = $('chip-approval');
  if (!chip) return;
  chip.classList.toggle('on-auto', mode === 'auto-review');
  chip.classList.toggle('on-ask', mode === 'ask');
  chip.classList.toggle('on-yolo', mode === 'run-everything');
  setMorphText(chip, APPROVAL_LABEL[mode] || 'Auto-review');
  chip.removeAttribute('title');
  chip.dataset.tip = mode === 'run-everything'
    ? 'Run everything — auto-approve all commands'
    : mode === 'ask'
      ? 'Ask — approve each command'
      : 'Auto-review — smart approve (default)';
}

function isAutoModel(modelId) {
  const id = String(modelId || 'auto').trim().toLowerCase();
  return !id || id === 'auto';
}

const MODE_LABEL = { agent: 'Agent', plan: 'Plan', ask: 'Ask' };

function modeLabelFor(mode) {
  if (currentProductId() === 'opencode' && mode === 'agent') return 'Build';
  return MODE_LABEL[mode] || mode;
}

function applyChatToChips() {
  const chat = state.chat;
  const model = chat?.model || state.ui.model || 'auto';
  const mode = chat?.mode || state.ui.mode || 'agent';
  const cwd = chat?.cwd || state.ui.cwd || homeDir;
  const effort = normalizeEffort(effortFromModelId(model) || state.ui.effort || 'medium');
  state.ui.effort = effort;
  if (chat?.approvalMode) syncApprovalFlags(chat.approvalMode);
  else if (!state.ui.approvalMode) syncApprovalFlags('auto-review');

  const modeChip = $('chip-mode');
  setMorphText(modeChip, modeLabelFor(mode));
  modeChip.classList.toggle('mode-plan', mode === 'plan');
  modeChip.classList.toggle('mode-ask', mode === 'ask');
  modeChip.removeAttribute('title');
  modeChip.dataset.tip = mode === 'ask' ? 'Ask — read-only, no edits'
    : mode === 'plan' ? 'Plan — draft an approach, no edits'
    : currentProductId() === 'opencode' ? 'Build — runs the build agent, full edits & commands'
    : 'Agent — runs commands and edits files';

  const modelLabel = cleanModelLabel(
    state.models.find((m) => m.id === model)?.label || model,
    model,
  );
  setMorphText($('chip-model'), modelLabel);
  setModelIcon($('chip-model'), `${model} ${modelLabel}`);
  $('chip-model').removeAttribute('title');
  $('chip-model').dataset.tip = `Model · ${modelLabel}`;

  const effortChip = $('chip-effort');
  const effortChoices = availableEffortsForModel(model, state.models);
  const isOC = currentProductId() === 'opencode';
  const hideEffort = isOC ? false : (isAutoModel(model) || (
    state.models.length
      ? effortChoices.length <= 1
      : !effortFromModelId(model)
  ));
  effortChip.hidden = hideEffort;
  if (!hideEffort) {
    setMorphText(effortChip, EFFORT_LABEL[effort] || 'Medium');
    setEffortBars(effort);
    effortChip.removeAttribute('title');
    effortChip.dataset.tip = `Effort · ${EFFORT_LABEL[effort] || effort}`;
  }

  setContextRing(computeContextPct());
  syncApprovalChips();
  syncCompactingUi();

  setMorphText($('chip-cwd'), shortPath(cwd));
  $('chip-cwd').removeAttribute('title');
  $('chip-cwd').dataset.tip = cwd || 'Working folder';

  const untitled = !chat?.title || /^new chat$/i.test(String(chat.title).trim());
  const emptyThread = !(state.messages || []).some((m) => m.role === 'user' || m.role === 'assistant');
  $('chat-title').textContent = (!chat || (untitled && emptyThread)) ? '' : (chat.title || '');
  applyDocumentTitle($('chat-title')?.textContent);
  agentTermApi.syncCwd?.();
  const meta = [];
  if (chat?.cwd) meta.push(shortPath(chat.cwd));
  if (chat?.sessionId) meta.push(chat.sessionId.slice(0, 8));
  $('topbar-meta').textContent = meta.join(' · ');
  updateProductSwitchLabel();
  syncNewChatButton();
  // Keep right drawer in sync when cwd changes
  if (isRightPanelOpen() && rightPanel.tab === 'files') {
    const cur = rightPanelCwd();
    if (cur !== rightFilesCache.cwd) refreshFileList({ force: true });
  }
}

async function patchChat(patch) {
  if (!state.chatId) {
    state.ui = { ...state.ui, ...patch };
    applyChatToChips();
    queueUiSync(patch);
    return;
  }
  try {
    const data = await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    state.chat = data.chat;
    applyChatToChips();
    queueUiSync(patch);
    renderChatList();
    await refreshList();
  } catch (err) {
    toast(err.message);
  }
}

/* ── sheet (model / mode / folder pickers) ────────────────────────────────── */

function openSheet({ title, items, onPick, search = true, note = '' }) {
  closeModelDropdown();
  keepPromptOpen({ focus: false });
  state.sheet = { open: true, items, onPick };
  $('sheet-title').textContent = title;
  $('sheet-search').style.display = search ? '' : 'none';
  $('sheet-input').value = '';
  const noteEl = $('sheet-note');
  noteEl.hidden = !note;
  noteEl.textContent = note;
  renderSheetItems('');
  $('sheet').classList.add('open');
  $('overlay').classList.add('visible');
  if (search && !isMobile()) setTimeout(() => $('sheet-input').focus(), 40);
}

function renderSheetItems(query) {
  const body = $('sheet-body');
  body.innerHTML = '';
  const q = query.trim().toLowerCase();
  const items = q
    ? state.sheet.items.filter((it) =>
        String(it.title).toLowerCase().includes(q) || String(it.sub || '').toLowerCase().includes(q))
    : state.sheet.items;

  if (!items.length) {
    body.appendChild(el('div', 'pop-empty', 'Nothing matches.'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const it of items.slice(0, 300)) {
    const b = el('button', 'sheet-item');
    b.type = 'button';
    if (it.current) b.classList.add('current');
    if (it.icon) {
      const img = document.createElement('img');
      img.className = 'sheet-item-ico';
      img.src = it.icon;
      img.alt = '';
      if (it.iconInvert) img.style.filter = 'invert(1)';
      b.appendChild(img);
    }
    const main = el('div', 'sheet-item-main');
    main.appendChild(el('div', 'sheet-item-title', it.title));
    if (it.sub) main.appendChild(el('div', 'sheet-item-sub', it.sub));
    b.appendChild(main);
    if (it.current) {
      const check = el('span', 'sheet-item-check');
      check.innerHTML = svg(ICONS.check, 'width="14" height="14"');
      b.appendChild(check);
    }
    b.addEventListener('click', () => {
      closeSheet();
      state.sheet.onPick?.(it);
    });
    frag.appendChild(b);
  }
  body.appendChild(frag);
}

function closeSheet({ refocus = true } = {}) {
  $('sheet').classList.remove('open');
  if (!$('sidebar').classList.contains('mobile-open')) $('overlay').classList.remove('visible');
  state.sheet.open = false;
  if (refocus && promptExpanded) {
    cancelPromptCollapse();
    setTimeout(() => focusEl($('input')), 30);
  } else {
    schedulePromptCollapse(80);
  }
}

async function pickModel(e) {
  e?.stopPropagation?.();
  const prevStick = stickToBottom;
  const prevScrollTop = $('messages')?.scrollTop ?? 0;
  keepPromptOpen({ focus: false });
  // keepPromptOpen can scroll to bottom via keepComposerScroll — restore if user wasn't at bottom
  if (!prevStick) {
    requestAnimationFrame(() => {
      const box = $('messages');
      if (box) box.scrollTop = prevScrollTop;
      stickToBottom = false;
      updateJump();
    });
  }
  const chip = $('chip-model');
  if (!chip) return;
  closeCwdDropdown();
  if ($('model-dd')?.classList.contains('open')) {
    closeModelDropdown();
    return;
  }
  closeMenu();
  closeContextPanel();
  menuIgnoreCloseUntil = Date.now() + 800;
  if (!state.models.length) await loadModels();
  openModelDropdown(chip);
}

const modelDd = { items: [], visible: [], selected: 0, query: '' };

function openModelDropdown(chip) {
  const dd = $('model-dd');
  if (!dd || !chip) return;
  hideBubbleTip();
  modelDd.items = uniqueModelFamilies(state.models);
  modelDd.query = '';
  const input = $('model-dd-input');
  if (input) input.value = '';
  chip.classList.add('open');
  jumpChip(chip);
  dd.classList.add('open');
  dd.setAttribute('aria-hidden', 'false');
  dd._anchor = chip;
  menuIgnoreCloseUntil = Date.now() + 450;
  renderModelDropdown();
  placeModelDropdown();
  replayOpenAnim(dd);
  requestAnimationFrame(() => {
    placeModelDropdown();
    if (!isMobile()) {
      focusEl(input);
      input?.select?.();
    }
  });
}

function closeModelDropdown() {
  const dd = $('model-dd');
  if (!dd) return;
  dd.classList.remove('open', 'popping');
  dd.setAttribute('aria-hidden', 'true');
  if (dd._anchor) {
    dd._anchor.classList.remove('open');
    dd._anchor = null;
  }
}

function renderModelDropdown() {
  const list = $('model-dd-list');
  if (!list) return;
  const q = modelDd.query;
  const matched = modelDd.items.filter((it) => modelMatchesQuery(it, q));
  const autoItems = matched.filter((it) => isAutoModel(it.stem || it.id));
  const pinOrder = pinnedModelStems().filter((stem) => !isAutoModel(stem));
  const pinSet = new Set(pinOrder);
  const pinned = pinOrder
    .map((stem) => matched.find((it) => it.stem === stem))
    .filter(Boolean);
  const rest = matched.filter((it) => !isAutoModel(it.stem || it.id) && !pinSet.has(it.stem));
  if (q) {
    rest.sort((a, b) => modelMatchScore(a, q) - modelMatchScore(b, q) || modelRankScore(b) - modelRankScore(a));
  } else {
    rest.sort((a, b) => modelRankScore(b) - modelRankScore(a));
  }
  const visible = [...autoItems, ...pinned, ...rest];
  modelDd.visible = visible;
  const currentIdx = visible.findIndex((it) => it.current);
  modelDd.selected = currentIdx >= 0 ? currentIdx : 0;
  list.innerHTML = '';
  if (!visible.length) {
    list.appendChild(el('div', 'model-dd-empty', q ? 'No models match.' : 'No models loaded.'));
    return;
  }
  const frag = document.createDocumentFragment();
  const appendRow = (it, i, isPinned) => {
    const b = el('button', `model-dd-item${it.current ? ' current' : ''}${isPinned ? ' pinned' : ''}${i === modelDd.selected ? ' sel' : ''}`);
    b.type = 'button';
    b.dataset.idx = String(i);
    b.dataset.stem = it.stem;
    b.title = isAutoModel(it.stem || it.id)
      ? 'Auto'
      : (isPinned ? 'Right-click to unpin' : 'Right-click to pin');
    const img = document.createElement('img');
    img.className = 'model-dd-ico';
    img.src = MODEL_ICON_URLS[it.family] || MODEL_ICON_URLS.cursor;
    img.alt = '';
    if (it.family === 'openai') img.style.filter = 'invert(1)';
    b.appendChild(img);
    b.appendChild(el('span', 'model-dd-title', it.label));
    if (isPinned) {
      const pin = el('span', 'model-dd-pin');
      pin.innerHTML = svg(ICONS.pin, 'width="12" height="12"');
      b.appendChild(pin);
    }
    if (it.current) {
      const check = el('span', 'model-dd-check');
      check.innerHTML = svg(ICONS.check, 'width="16" height="16"');
      b.appendChild(check);
    }
    b.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    b.addEventListener('mouseenter', () => {
      modelDd.selected = i;
      highlightModelDropdown({ scroll: false });
    });
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      selectModelFamily(it);
    });
    b.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      togglePinnedModel(it.stem);
    });
    frag.appendChild(b);
  };
  autoItems.forEach((it, i) => appendRow(it, i, false));
  if (pinned.length) {
    frag.appendChild(el('div', 'model-dd-section', 'Pinned'));
    pinned.forEach((it, i) => appendRow(it, autoItems.length + i, true));
  }
  rest.forEach((it, i) => appendRow(it, autoItems.length + pinned.length + i, false));
  list.appendChild(frag);
  highlightModelDropdown({ scroll: false });
  if (list) list.scrollTop = 0;
}

function highlightModelDropdown({ scroll = false } = {}) {
  const list = $('model-dd-list');
  if (!list) return;
  const rows = [...list.querySelectorAll('.model-dd-item')];
  rows.forEach((row, i) => {
    row.classList.toggle('sel', i === modelDd.selected);
  });
  if (scroll && rows[modelDd.selected]) scrollChildIntoList(rows[modelDd.selected]);
}

function placeModelDropdown() {
  const dd = $('model-dd');
  const chip = dd?._anchor;
  if (!dd?.classList.contains('open') || !chip) return;
  placeAnchoredPanel(dd, chip, { align: 'left', maxH: 504 });
}

async function selectModelFamily(item) {
  if (!item) return;
  const prevEffort = normalizeEffort(
    state.ui.effort || effortFromModelId(state.chat?.model || state.ui.model) || 'medium',
  );
  const effort = effortForFamily(item.stem, prevEffort);
  state.ui.effort = effort;
  const next = applyEffortToModelId(item.stem, effort, state.models);
  closeModelDropdown();
  await patchChat({ model: next });
  queueUiSync({ effort, model: next });
  applyChatToChips();
}

function pickMode(e) {
  e?.stopPropagation?.();
  keepPromptOpen({ focus: false });
  const chip = $('chip-mode');
  if (!chip) return;
  if ($('menu').classList.contains('open') && $('menu')._anchor === chip) {
    closeMenu();
    return;
  }
  const current = state.chat?.mode || state.ui.mode || 'agent';
  const rect = chip.getBoundingClientRect();
  const isOpenCode = currentProductId() === 'opencode';
  const modes = isOpenCode
    ? [
        {
          id: 'agent',
          label: 'Build',
          sub: 'Runs the build agent — full edits & commands',
          icon: ICONS.tool,
          current: current === 'agent',
          run: () => patchChat({ mode: 'agent' }),
        },
        {
          id: 'plan',
          label: 'Plan',
          sub: 'Read-only research — drafts a plan, no edits',
          icon: ICONS.list,
          current: current === 'plan',
          run: () => patchChat({ mode: 'plan' }),
        },
      ]
    : [
        {
          id: 'agent',
          label: 'Agent',
          sub: 'Runs commands and edits files automatically',
          icon: ICONS.tool,
          current: current === 'agent',
          run: () => patchChat({ mode: 'agent' }),
        },
        {
          id: 'plan',
          label: 'Plan',
          sub: 'Researches and drafts a plan, no edits',
          icon: ICONS.list,
          current: current === 'plan',
          run: () => patchChat({ mode: 'plan' }),
        },
        {
          id: 'ask',
          label: 'Ask',
          sub: 'Read-only — answers questions, changes nothing',
          icon: ICONS.brain,
          current: current === 'ask',
          run: () => patchChat({ mode: 'ask' }),
        },
      ];
  openMenu(modes, rect, { anchor: chip });
}

function pickContext(e, anchorEl) {
  e?.stopPropagation?.();
  keepPromptOpen({ focus: false });
  const chip = anchorEl || $('chip-context') || $('btn-more-opts');
  if (!chip) return;
  if ($('ctx-panel')?.classList.contains('open')) {
    closeContextPanel();
    return;
  }
  hideBubbleTip();
  closeMenu();
  openContextPanel(chip);
}

function jumpChip(chip) {
  if (!chip) return;
  chip.classList.remove('jump');
  void chip.offsetWidth;
  chip.classList.add('jump');
  setTimeout(() => chip.classList.remove('jump'), 340);
}

function replayOpenAnim(el) {
  if (!el) return;
  el.classList.add('open');
  el.classList.remove('popping');
  void el.offsetWidth;
  el.classList.add('popping');
}

function usageBreakdown() {
  const hit = latestUsage();
  const usage = hit?.usage || {};
  const model = contextModelId();
  const input = billedInputTokens(usage);
  const cacheRead = Number(usage.cacheReadTokens ?? usage.cache_read_tokens ?? 0) || 0;
  const cacheWrite = Number(usage.cacheWriteTokens ?? usage.cache_write_tokens ?? 0) || 0;
  const output = Number(usage.outputTokens ?? usage.output_tokens ?? 0) || 0;
  const usedState = contextUsedTokens();
  const used = usedState.used;
  const limit = contextLimitForAgentModel(model);
  const pct = used ? Math.min(100, Math.round((100 * used) / Math.max(1, limit))) : 0;
  const files = countFilesEdited();
  const msgs = (state.messages || []).filter((m) => m.role === 'user' || m.role === 'assistant').length;
  return { usage, model, input, cacheRead, cacheWrite, output, used, usedSource: usedState.source, limit, pct, files, msgs };
}

function renderContextPanel() {
  const panel = $('ctx-panel');
  if (!panel) return;
  const { model, input, cacheRead, output, used, usedSource, limit, pct, files, msgs } = usageBreakdown();
  const pctEl = $('ctx-panel-pct');
  const tokEl = $('ctx-panel-tokens');
  const fill = $('ctx-panel-fill');
  const rows = $('ctx-panel-rows');
  const compactBtn = $('ctx-panel-compact');
  if (pctEl) pctEl.textContent = `${pct}% Full`;
  if (tokEl) {
    tokEl.textContent = used
      ? `~${fmtTokens(used)} / ${fmtTokens(limit)} Tokens`
      : `— / ${fmtTokens(limit)} Tokens`;
  }
  if (fill) {
    fill.style.width = `${pct}%`;
    fill.classList.toggle('warn', pct >= 70 && pct < 90);
    fill.classList.toggle('hot', pct >= 90);
  }
  const modelLabel = cleanModelLabel(
    state.models.find((m) => m.id === model)?.label || model,
    model,
  );
  const items = [
    { label: 'In this chat', value: used ? `~${fmtTokens(used)}` : '—', color: '#f0a090' },
    { label: 'Window', value: fmtTokens(limit), color: '#94a3b8' },
    usedSource === 'usage' ? { label: 'Source', value: 'Billed usage', color: '#67e8f9' } : null,
    input ? { label: 'Last turn billed in', value: fmtTokens(input), color: '#fb923c' } : null,
    cacheRead ? { label: 'Cache reads (billed)', value: fmtTokens(cacheRead), color: '#a78bfa' } : null,
    output ? { label: 'Last reply', value: fmtTokens(output), color: '#86efac' } : null,
    { label: 'Files edited', value: String(files), color: '#5b9cff' },
    { label: 'Messages', value: String(msgs), color: '#94a3b8' },
    { label: 'Model', value: modelLabel, color: '#c4b5fd' },
  ].filter(Boolean);
  if (rows) {
    rows.innerHTML = items.map((it) => `
      <div class="ctx-panel-row">
        <span class="ctx-panel-dot" style="background:${it.color}"></span>
        <span class="label">${escapeHtml(it.label)}</span>
        <span class="value">${escapeHtml(it.value)}</span>
      </div>
    `).join('');
  }
  if (compactBtn) {
    if (thisChatCompacting()) {
      compactBtn.disabled = true;
      compactBtn.textContent = 'Summarizing…';
    } else {
      const canCompact = !!state.chatId && pct >= 40;
      compactBtn.disabled = !canCompact;
      compactBtn.textContent = pct >= 85
        ? `Summarize now (${pct}%)`
        : canCompact
          ? 'Summarize conversation'
          : pct
            ? 'Plenty of room'
            : 'No usage yet';
    }
  }
}

function openContextPanel(chip) {
  const panel = $('ctx-panel');
  if (!panel || !chip) return;
  closeModelDropdown();
  closeMenu();
  jumpChip(chip);
  renderContextPanel();
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  panel._anchor = chip;
  menuIgnoreCloseUntil = Date.now() + 450;
  placeContextPanel();
  replayOpenAnim(panel);
  requestAnimationFrame(placeContextPanel);
}

function placeContextPanel() {
  const panel = $('ctx-panel');
  const chip = panel?._anchor;
  if (!panel?.classList.contains('open') || !chip) return;
  placeAnchoredPanel(panel, chip, { align: 'center', maxH: 420 });
}

function closeContextPanel() {
  const panel = $('ctx-panel');
  if (!panel) return;
  panel.classList.remove('open', 'popping');
  panel.setAttribute('aria-hidden', 'true');
  panel._anchor = null;
}

/* ── hover bubble tips ────────────────────────────────────────────────────── */

let tipTimer = null;
let tipAnchor = null;

function hideBubbleTip() {
  clearTimeout(tipTimer);
  tipTimer = null;
  tipAnchor = null;
  const tip = $('bubble-tip');
  if (!tip) return;
  tip.classList.remove('show', 'multi', 'below');
  tip.setAttribute('aria-hidden', 'true');
}

function placeBubbleTip(anchor) {
  const tip = $('bubble-tip');
  if (!tip || !anchor) return;
  const r = anchor.getBoundingClientRect();
  const tw = tip.offsetWidth || 120;
  const th = tip.offsetHeight || 32;
  const vv = window.visualViewport;
  const viewW = vv?.width || window.innerWidth;
  const viewH = vv?.height || window.innerHeight;
  const offsetLeft = vv?.offsetLeft || 0;
  const offsetTop = vv?.offsetTop || 0;
  let left = r.left + r.width / 2 - tw / 2;
  left = Math.min(Math.max(offsetLeft + 8, left), offsetLeft + viewW - tw - 8);
  let top = r.top - th - 10;
  let below = false;
  if (top < offsetTop + 6) {
    top = r.bottom + 10;
    below = true;
  }
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
  tip.classList.toggle('below', below);
  // Aim arrow at chip center
  const arrowX = Math.min(Math.max(14, r.left + r.width / 2 - left), tw - 14);
  tip.style.setProperty('--arrow-x', `${arrowX}px`);
  const arrow = tip.querySelector('.bubble-tip-arrow');
  if (arrow) arrow.style.left = `${arrowX}px`;
}

function showBubbleTip(anchor, text, { multi = false } = {}) {
  const tip = $('bubble-tip');
  if (!tip || !anchor || !text) return;
  if (menuIsVisible()) return;
  if ($('ctx-panel')?.classList.contains('open')) return;
  tipAnchor = anchor;
  const body = tip.querySelector('.bubble-tip-text');
  if (body) body.textContent = text;
  tip.classList.toggle('multi', !!multi || String(text).includes('\n'));
  tip.classList.add('show');
  tip.setAttribute('aria-hidden', 'false');
  placeBubbleTip(anchor);
  requestAnimationFrame(() => placeBubbleTip(anchor));
}

function scheduleBubbleTip(anchor) {
  hideBubbleTip();
  if (!anchor || anchor.disabled || anchor.hidden) return;
  const text = anchor.dataset.tip || '';
  if (!text) return;
  tipAnchor = anchor;
  tipTimer = setTimeout(() => {
    if (tipAnchor !== anchor) return;
    showBubbleTip(anchor, text, { multi: anchor.dataset.tipMulti === '1' });
  }, 750);
}

function wireBubbleTips() {
  const root = $('prompt-actions') || document;
  root.addEventListener('pointerenter', (e) => {
    const chip = e.target.closest?.('.prompt-pill');
    if (!chip || !root.contains(chip)) return;
    scheduleBubbleTip(chip);
  }, true);
  root.addEventListener('pointerleave', (e) => {
    const chip = e.target.closest?.('.prompt-pill');
    if (!chip) return;
    if (e.relatedTarget && chip.contains(e.relatedTarget)) return;
    hideBubbleTip();
  }, true);
  root.addEventListener('pointerdown', () => hideBubbleTip(), true);
}

function pickApproval(e) {
  e?.stopPropagation?.();
  keepPromptOpen({ focus: false });
  const chip = $('chip-approval');
  if (!chip) return;
  if ($('menu').classList.contains('open') && $('menu')._anchor === chip) {
    closeMenu();
    return;
  }
  const current = currentApprovalMode();
  const isOC = currentProductId() === 'opencode';
  const rect = chip.getBoundingClientRect();
  openMenu([
    ...(isOC ? [] : [{
      id: 'auto-review',
      label: 'Auto-review',
      sub: 'Safe tools auto-run; risky ones ask (default)',
      icon: ICONS.check,
      current: current === 'auto-review',
      run: () => setApprovalMode('auto-review'),
    }]),
    {
      id: 'ask',
      label: 'Ask',
      sub: 'Approve every command manually',
      icon: ICONS.brain,
      current: current === 'ask',
      run: () => setApprovalMode('ask'),
    },
    {
      id: 'run-everything',
      label: 'Run everything',
      sub: 'Auto-approve all commands (yellow outline)',
      icon: ICONS.tool,
      current: current === 'run-everything',
      run: () => setApprovalMode('run-everything'),
    },
  ], rect, { anchor: chip, align: 'right', menuClass: 'approval-dd' });
}

async function setApprovalMode(mode) {
  const next = syncApprovalFlags(mode);
  syncApprovalChips();
  queueUiSync({
    approvalMode: next,
    runEverything: next === 'run-everything',
    autoReview: next === 'auto-review',
  });
  await patchChat({ approvalMode: next });
  toast(APPROVAL_LABEL[next] || next);
}

async function pickEffort(e) {
  e?.stopPropagation?.();
  keepPromptOpen({ focus: false });
  const chip = $('chip-effort');
  if (!chip || chip.hidden) return;
  if ($('menu').classList.contains('open') && $('menu')._anchor === chip) {
    closeMenu();
    return;
  }
  // Open immediately with known tiers; refresh models in background if needed
  const model = state.chat?.model || state.ui.model || 'auto';
  const current = normalizeEffort(effortFromModelId(model) || state.ui.effort || 'medium');
  let choices = availableEffortsForModel(model, state.models);
  if (!state.models.length) {
    // No catalog metadata at all — fall back to the full tier list.
    choices = EFFORT_ORDER.slice();
  } else if (!choices.length && !isAutoModel(model)) {
    // Catalog says this model declares no reasoning variants — lock it out.
    toast(`${cleanModelLabel(model, model)} has no effort levels`);
    return;
  }
  const rect = chip.getBoundingClientRect();
  openMenu(choices.map((id) => ({
    id,
    label: EFFORT_LABEL[id] || id,
    htmlIcon: effortBarsSvg(id),
    current: current === id,
    run: async () => {
      const effort = normalizeEffort(id);
      state.ui.effort = effort;
      if (!state.models.length) await loadModels();
      const base = state.chat?.model || state.ui.model || model;
      const next = applyEffortToModelId(base, effort, state.models);
      await patchChat({ model: next });
      queueUiSync({ effort, model: next });
      applyChatToChips();
      if (next !== base) toast(`${EFFORT_LABEL[effort]} · ${cleanModelLabel(next, next)}`);
      else toast(`Effort: ${EFFORT_LABEL[effort]}`);
    },
  })), rect, { anchor: chip });
  if (!state.models.length) loadModels().catch(() => {});
}

async function pickCwd(e, anchorEl) {
  e?.stopPropagation?.();
  keepPromptOpen({ focus: false });
  const chip = anchorEl || $('chip-cwd') || $('btn-more-opts');
  if (!chip) return;
  closeModelDropdown();
  if ($('cwd-dd')?.classList.contains('open')) {
    closeCwdDropdown();
    return;
  }
  closeMenu();
  closeContextPanel();
  menuIgnoreCloseUntil = Date.now() + 800;
  try {
    const data = await api('/api/cursor-chats/workspaces');
    state.workspaces = data.workspaces || [];
    homeDir = data.home || homeDir;
  } catch {}
  openCwdDropdown(chip);
}

const cwdDd = { items: [], visible: [], selected: 0, query: '' };

function openCwdDropdown(chip) {
  const dd = $('cwd-dd');
  if (!dd || !chip) return;
  hideBubbleTip();
  const current = state.chat?.cwd || state.ui.cwd || homeDir;
  cwdDd.items = (state.workspaces || []).map((w) => ({
    id: w.path,
    title: w.name === w.path ? w.label : w.name,
    sub: w.label,
    current: w.path === current,
  }));
  cwdDd.items.sort((a, b) => (b.current - a.current) || String(a.title).localeCompare(String(b.title)));
  cwdDd.query = '';
  const input = $('cwd-dd-input');
  if (input) input.value = '';
  chip.classList.add('open');
  jumpChip(chip);
  dd.classList.add('open');
  dd.setAttribute('aria-hidden', 'false');
  dd._anchor = chip;
  menuIgnoreCloseUntil = Date.now() + 450;
  renderCwdDropdown();
  placeCwdDropdown();
  replayOpenAnim(dd);
  requestAnimationFrame(() => {
    placeCwdDropdown();
    if (!isMobile()) {
      focusEl(input);
      input?.select?.();
    }
  });
}

function closeCwdDropdown() {
  const dd = $('cwd-dd');
  if (!dd) return;
  dd.classList.remove('open', 'popping');
  dd.setAttribute('aria-hidden', 'true');
  if (dd._anchor) {
    dd._anchor.classList.remove('open');
    dd._anchor = null;
  }
}

function cwdMatchesQuery(item, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  return `${item.title} ${item.sub} ${item.id}`.toLowerCase().includes(q);
}

function renderCwdDropdown() {
  const list = $('cwd-dd-list');
  if (!list) return;
  const q = cwdDd.query;
  const visible = cwdDd.items.filter((it) => cwdMatchesQuery(it, q));
  cwdDd.visible = visible;
  const currentIdx = visible.findIndex((it) => it.current);
  cwdDd.selected = currentIdx >= 0 ? currentIdx : 0;
  list.innerHTML = '';
  if (!visible.length) {
    list.appendChild(el('div', 'model-dd-empty', q ? 'No folders match.' : 'No folders loaded.'));
    return;
  }
  const frag = document.createDocumentFragment();
  visible.forEach((it, i) => {
    const b = el('button', `model-dd-item${it.current ? ' current' : ''}${i === cwdDd.selected ? ' sel' : ''}`);
    b.type = 'button';
    const ico = el('span', 'model-dd-ico');
    ico.innerHTML = svg(ICONS.folder, 'width="18" height="18"');
    b.appendChild(ico);
    const titleWrap = el('span', 'model-dd-title');
    titleWrap.appendChild(document.createTextNode(it.title || it.id));
    if (it.sub && it.sub !== it.title) {
      titleWrap.appendChild(el('span', 'cwd-dd-sub', it.sub));
    }
    b.appendChild(titleWrap);
    if (it.current) {
      const check = el('span', 'model-dd-check');
      check.innerHTML = svg(ICONS.check, 'width="16" height="16"');
      b.appendChild(check);
    }
    b.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    b.addEventListener('mouseenter', () => {
      cwdDd.selected = i;
      highlightCwdDropdown();
    });
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeCwdDropdown();
      patchChat({ cwd: it.id });
    });
    frag.appendChild(b);
  });
  list.appendChild(frag);
  highlightCwdDropdown();
}

function highlightCwdDropdown() {
  const list = $('cwd-dd-list');
  if (!list) return;
  const rows = [...list.querySelectorAll('.model-dd-item')];
  rows.forEach((row, i) => row.classList.toggle('sel', i === cwdDd.selected));
  rows[cwdDd.selected] && scrollChildIntoList(rows[cwdDd.selected]);
}

function placeCwdDropdown() {
  const dd = $('cwd-dd');
  const chip = dd?._anchor;
  if (!dd?.classList.contains('open') || !chip) return;
  placeAnchoredPanel(dd, chip, { align: 'left', maxH: 504 });
}

/* ── product switcher ─────────────────────────────────────────────────────── */

const PRODUCTS = [
  { id: 'claude-code', label: 'Claude Code', icon: '/lib/model-icons/claude.svg', pad: true, site: 'https://code.claude.com/docs/en/setup', login: 'claude' },
  { id: 'codex', label: 'Codex', icon: '/lib/model-icons/codex.svg', pad: true, site: 'https://developers.openai.com/codex/cli', login: 'codex login' },
  { id: 'cursor-agents', label: 'Cursor', icon: '/lib/model-icons/cursor-app.svg', site: 'https://cursor.com/docs/cli/installation', login: 'cursor-agent login' },
  { id: 'opencode', label: 'OpenCode', icon: '/lib/model-icons/opencode.svg', pad: true, site: 'https://opencode.ai/docs', login: 'opencode auth login' },
];

function currentProductId() {
  return String(state.ui?.product || 'cursor-agents');
}

function updateProductSwitchLabel() {
  const title = $('side-title');
  const btn = $('product-switch');
  const productId = currentProductId();
  const product = PRODUCTS.find((p) => p.id === productId) || PRODUCTS[0];
  if (title) title.textContent = product.label;
  if (btn) {
    const img = btn.querySelector('img');
    if (img) img.src = product.icon;
  }
}

function defaultModelForProduct(product) {
  if (product === 'claude-code' || product === 'codex') return 'default';
  // OpenCode's house model: GLM-5.2 (thinking/actions default; vision turns
  // route to MiniMax-M3/Qwen3-VL/MiMo automatically via FreeLLM).
  if (product === 'opencode') return 'opencode-go/glm-5.2';
  return 'auto';
}

let productPinned = false;
let productEnterTimer = 0;
let productLeaveTimer = 0;

function productMenuIsOpen() {
  const dd = $('product-dd');
  return !!(dd && (dd.classList.contains('open') || dd.classList.contains('peek')));
}

async function switchProduct(id) {
  state.ui.product = id;
  // A model of one tool means nothing to another.
  state.ui.model = defaultModelForProduct(id);
  queueUiSync({ product: id, model: state.ui.model });
  try {
    const u = new URL(location.href);
    u.searchParams.set('product', id);
    history.replaceState(null, '', u);
  } catch {}
  updateProductSwitchLabel();
  if (!state.chat || (state.chat.product && state.chat.product !== id)) {
    state.chatId = null;
    state.chat = null;
    state.messages = [];
    queueUiSync({ activeChatId: null });
  }
  await Promise.all([loadModels(), loadCommands(), refreshList({ quiet: true })]);
  if (!state.chat) renderThread({ immediate: true });
  applyChatToChips();
}

function renderProductDropdown() {
  const dd = $('product-dd');
  if (!dd) return;
  dd.innerHTML = '';
  const activeId = currentProductId();
  for (const p of PRODUCTS) {
    const isCurrent = p.id === activeId;
    const b = el('button', `product-dd-item${isCurrent ? ' current' : ''}`);
    b.type = 'button';
    b.role = 'menuitem';
    b.dataset.id = p.id;
    const wrap = el('span', 'product-dd-ico-wrap');
    const img = document.createElement('img');
    img.className = `product-dd-ico${p.pad ? ' pad' : ''}`;
    img.src = p.icon;
    img.alt = '';
    wrap.appendChild(img);
    b.appendChild(wrap);
    const copy = el('span', 'product-dd-copy');
    copy.appendChild(el('span', 'product-dd-name', p.label));
    b.appendChild(copy);
    if (isCurrent) {
      const check = el('span', 'product-dd-check');
      check.innerHTML = svg(ICONS.check, 'width="13" height="13"');
      b.appendChild(check);
    }
    b.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    b.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeProductMenu({ force: true });
      await switchProduct(p.id);
    });
    dd.appendChild(b);
  }
}

function placeProductDropdown() {
  const dd = $('product-dd');
  const btn = $('product-switch');
  if (!dd || !btn || !productMenuIsOpen()) return;
  const w = Math.round(btn.getBoundingClientRect().width);
  dd.style.setProperty('--product-dd-w', `${Math.max(148, w)}px`);
  placeAnchoredPanel(dd, btn, { align: 'left', gap: 6, maxH: 320, preferAbove: false });
  dd.style.transformOrigin = 'top left';
}

function openProductMenu({ pin = false } = {}) {
  const dd = $('product-dd');
  const btn = $('product-switch');
  if (!dd || !btn) return;
  closeMenu();
  closeModelDropdown();
  closeCwdDropdown();
  hideBubbleTip();
  closeContextPanel();
  const wasOpen = productMenuIsOpen();
  renderProductDropdown();
  dd.classList.toggle('open', pin);
  dd.classList.toggle('peek', !pin);
  dd.setAttribute('aria-hidden', 'false');
  btn.classList.toggle('open', pin);
  btn.classList.toggle('peek', !pin);
  btn.setAttribute('aria-expanded', 'true');
  productPinned = pin;
  menuIgnoreCloseUntil = Date.now() + 400;
  placeProductDropdown();
  if (!wasOpen) {
    dd.classList.remove('popping');
    void dd.offsetWidth;
    dd.classList.add('popping');
  }
  requestAnimationFrame(placeProductDropdown);
}

function closeProductMenu({ force = false } = {}) {
  if (productPinned && !force) return;
  const dd = $('product-dd');
  const btn = $('product-switch');
  if (!dd) return;
  dd.classList.remove('open', 'peek', 'popping');
  dd.setAttribute('aria-hidden', 'true');
  btn?.classList.remove('open', 'peek');
  btn?.setAttribute('aria-expanded', 'false');
  productPinned = false;
}

function toggleProductMenu() {
  if (productPinned && productMenuIsOpen()) {
    closeProductMenu({ force: true });
    return;
  }
  openProductMenu({ pin: true });
}

function wireProductSwitch() {
  const btn = $('product-switch');
  const dd = $('product-dd');
  if (!btn || !dd) return;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleProductMenu();
  });
  const enter = () => {
    if (isMobile()) return;
    clearTimeout(productLeaveTimer);
    clearTimeout(productEnterTimer);
    productEnterTimer = setTimeout(() => {
      if (!productPinned) openProductMenu({ pin: false });
    }, 90);
  };
  const leave = () => {
    if (isMobile()) return;
    clearTimeout(productEnterTimer);
    productLeaveTimer = setTimeout(() => closeProductMenu({ force: false }), 160);
  };
  btn.addEventListener('mouseenter', enter);
  btn.addEventListener('mouseleave', leave);
  dd.addEventListener('mouseenter', enter);
  dd.addEventListener('mouseleave', leave);
}

/* ── context menus ────────────────────────────────────────────────────────── */

let menuIgnoreCloseUntil = 0;
let morePinned = false;

function openMenu(items, rect, { anchor, align, menuClass, pin = true, preferAbove } = {}) {
  closeModelDropdown();
  closeCwdDropdown();
  closeProductMenu({ force: true });
  const menu = $('menu');
  if (!menu) return;
  hideBubbleTip();
  closeContextPanel();
  // Close previous without clearing the ignore window
  if (menu._anchor && menu._anchor !== anchor) {
    menu._anchor.classList.remove('open', 'peek');
  }
  menu.classList.remove('open', 'peek', 'popping', 'approval-dd', 'more-nav');
  void menu.offsetWidth;
  menu.innerHTML = '';
  if (menuClass) menu.classList.add(menuClass);
  if (anchor) {
    anchor.classList.toggle('open', pin);
    anchor.classList.toggle('peek', !pin);
    if (anchor.hasAttribute('aria-expanded')) anchor.setAttribute('aria-expanded', 'true');
    if (anchor.classList.contains('prompt-pill')) jumpChip(anchor);
  }
  menu._anchor = anchor || null;
  menu._anchorRect = rect || null;
  menu._align = align === 'right' ? 'right' : 'left';
  menu._preferAbove = preferAbove;
  menu._pinned = pin !== false;
  menu.classList.toggle('from-right', align === 'right');
  for (const it of items) {
    if (it.sep) { menu.appendChild(el('div', 'menu-sep')); continue; }
    const b = el('button', `menu-item${it.danger ? ' danger' : ''}${it.current ? ' current' : ''}`);
    b.type = 'button';
    const iconHtml = it.htmlIcon
      || svg(it.icon || ICONS.tool, 'width="14" height="14"');
    b.innerHTML = `${iconHtml}<span class="menu-label">${escapeHtml(it.label)}</span>`
      + (it.sub ? `<span class="menu-sub">${escapeHtml(it.sub)}</span>` : '')
      + (it.current ? `<span class="menu-check">${svg(ICONS.check, 'width="13" height="13"')}</span>` : '');
    if (it.sub) b.title = it.sub;
    b.addEventListener('pointerdown', (ev) => {
      if (it.pickFile) return;
      ev.preventDefault();
      ev.stopPropagation();
    });
    b.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (it.pickFile) {
        try { it.run?.(); } catch {}
        closeMenu();
        return;
      }
      closeMenu();
      try { it.run?.(); } catch {}
    });
    menu.appendChild(b);
  }
  menu.classList.toggle('open', pin !== false);
  menu.classList.toggle('peek', pin === false);
  // Ignore the same gesture that opened us + any bubbled document listeners
  menuIgnoreCloseUntil = Date.now() + 450;
  placeOpenMenu(rect);
  replayOpenAnim(menu);
  requestAnimationFrame(() => placeOpenMenu(rect));
}

function menuIsVisible() {
  const menu = $('menu');
  return !!(menu && (menu.classList.contains('open') || menu.classList.contains('peek')));
}

function placeOpenMenu(rect) {
  const menu = $('menu');
  if (!menuIsVisible()) return;
  const chip = menu._anchor;
  const r = rect || chip?.getBoundingClientRect?.() || menu._anchorRect;
  if (!r) return;
  menu._anchorRect = r;
  const more = menu.classList.contains('more-nav') && chip?.getBoundingClientRect;
  if (more) {
    const w = Math.round(chip.getBoundingClientRect().width);
    menu.style.width = `${w}px`;
    menu.style.setProperty('--more-dd-w', `${w}px`);
  } else {
    menu.style.width = '';
    menu.style.removeProperty('--more-dd-w');
  }
  placeAnchoredPanel(menu, chip || { getBoundingClientRect: () => r }, {
    align: menu._align === 'right' ? 'right' : 'left',
    gap: more ? 6 : 8,
    maxH: 420,
    preferAbove: menu._preferAbove != null ? menu._preferAbove : isMobile(),
  });
}

function placeAnchoredPanel(el, anchor, { align = 'left', gap = 8, maxH = 504, preferAbove = true } = {}) {
  if (!el || !anchor) return;
  const r = typeof anchor.getBoundingClientRect === 'function'
    ? anchor.getBoundingClientRect()
    : anchor;
  const vv = window.visualViewport;
  const viewW = vv?.width || window.innerWidth;
  const viewH = vv?.height || window.innerHeight;
  const offsetLeft = vv?.offsetLeft || 0;
  const offsetTop = vv?.offsetTop || 0;
  const pad = 8;
  const keyboardUp = (window.innerHeight - viewH) > 60;
  const spaceAbove = Math.max(0, r.top - offsetTop - pad);
  const spaceBelow = Math.max(0, offsetTop + viewH - r.bottom - pad);
  const useAbove = keyboardUp || preferAbove || spaceAbove >= spaceBelow;
  const available = useAbove ? spaceAbove : spaceBelow;
  const cap = Math.max(96, Math.min(maxH, available - gap));
  el.style.maxHeight = `${Math.round(cap)}px`;

  const pw = Math.min(el.offsetWidth || 280, viewW - pad * 2);
  const ph = Math.min(el.offsetHeight || cap, cap);
  let left = align === 'right' ? r.right - pw
    : align === 'center' ? r.left + r.width / 2 - pw / 2
    : r.left;
  left = Math.min(Math.max(offsetLeft + pad, left), offsetLeft + viewW - pw - pad);

  let top = useAbove ? r.top - ph - gap : r.bottom + gap;
  const minTop = offsetTop + pad;
  const maxTop = offsetTop + viewH - ph - pad;
  top = Math.min(Math.max(minTop, top), Math.max(minTop, maxTop));

  el.style.left = `${Math.round(left)}px`;
  el.style.top = `${Math.round(top)}px`;
}

function placeFloatingUi() {
  placeOpenMenu();
  placeContextPanel();
  placeModelDropdown();
  placeCwdDropdown();
  placeProductDropdown();
  agentTermApi.placePeek?.();
  if ($('bubble-tip')?.classList.contains('show') && tipAnchor) placeBubbleTip(tipAnchor);
}

function keyboardOverlayHeight() {
  try {
    return Math.max(0, Math.round(navigator.virtualKeyboard?.boundingRect?.height || 0));
  } catch {
    return 0;
  }
}

function pinDocumentScroll() {
  if (window.scrollX || window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) {
    window.scrollTo(0, 0);
  }
}

function syncAppHeight() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const layoutH = Math.round(window.innerHeight || 0);
  const vvH = Math.round(vv?.height || layoutH);
  const kbH = keyboardOverlayHeight();

  // Never apply visualViewport.offsetTop to the document. Chrome pans that
  // value to "show" the focused field; combining it with a shrink-to-vv
  // height launches the composer off the top of the screen.
  if (kbH > 0) {
    root.style.setProperty('--app-height', `${layoutH}px`);
    root.style.setProperty('--vv-height', `${Math.max(240, layoutH - kbH)}px`);
    root.style.setProperty('--kb-inset', `${kbH}px`);
  } else {
    const h = Math.max(240, Math.min(layoutH || vvH, vvH));
    root.style.setProperty('--app-height', `${h}px`);
    root.style.setProperty('--vv-height', `${h}px`);
    root.style.setProperty('--kb-inset', '0px');
  }
  root.style.setProperty('--vv-offset-top', '0px');
  pinDocumentScroll();
}

function enableOverlayKeyboard() {
  try {
    if (!navigator.virtualKeyboard) return;
    navigator.virtualKeyboard.overlaysContent = true;
    navigator.virtualKeyboard.addEventListener('geometrychange', () => {
      syncAppHeight();
      autoGrow();
      updateJump();
      placeFloatingUi();
    });
  } catch {}
}

let keyboardLockFrames = 0;
function lockViewportAroundKeyboard() {
  syncAppHeight();
  pinDocumentScroll();
  if (keyboardLockFrames > 0) return;
  keyboardLockFrames = 24;
  const tick = () => {
    syncAppHeight();
    pinDocumentScroll();
    keyboardLockFrames -= 1;
    if (keyboardLockFrames > 0) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function closeMenu() {
  const menu = $('menu');
  if (!menu) return;
  menu.classList.remove('open', 'peek', 'popping', 'approval-dd', 'more-nav');
  menu.style.width = '';
  menu.style.removeProperty('--more-dd-w');
  menu._anchorRect = null;
  menu._pinned = false;
  morePinned = false;
  if (menu._anchor) {
    menu._anchor.classList.remove('open', 'peek');
    if (menu._anchor.hasAttribute('aria-expanded')) menu._anchor.setAttribute('aria-expanded', 'false');
    menu._anchor = null;
  }
}

function isMenuEventTarget(target) {
  const menu = $('menu');
  if (!menu || !target) return false;
  if (menu.contains(target)) return true;
  if (menu._anchor?.contains?.(target)) return true;
  return false;
}

function openMoreComposerOpts(btn) {
  if (!btn) return;
  const menu = $('menu');
  if (menu?.classList.contains('open') && menu._anchor === btn) {
    closeMenu();
    return;
  }
  keepPromptOpen({ focus: false });
  const cwdFull = state.chat?.cwd || state.ui.cwd || homeDir || '';
  const cwd = shortPath(cwdFull) || '~';
  const approval = currentApprovalMode();
  const isOC = currentProductId() === 'opencode';
  openMenu([
    {
      label: `Folder · ${cwd}`,
      sub: cwdFull || 'Working folder',
      icon: ICONS.folder,
      run: () => pickCwd(null, btn),
    },
    { label: 'Files', sub: 'Browse this folder on the right', icon: ICONS.files, run: () => openRightPanel('files') },
    { label: 'Preview', sub: 'Live HTML preview on the right', icon: ICONS.preview, run: () => openRightPanel('preview') },
    { sep: true },
    ...(isOC ? [] : [{
      id: 'auto-review',
      label: 'Auto-review',
      sub: 'Safe tools auto-run; risky ones ask (default)',
      icon: ICONS.check,
      current: approval === 'auto-review',
      run: () => setApprovalMode('auto-review'),
    }]),
    {
      id: 'ask',
      label: 'Ask',
      sub: 'Approve every command manually',
      icon: ICONS.brain,
      current: approval === 'ask',
      run: () => setApprovalMode('ask'),
    },
    {
      id: 'run-everything',
      label: 'Run everything',
      sub: 'Auto-approve all commands (yellow outline)',
      icon: ICONS.tool,
      current: approval === 'run-everything',
      run: () => setApprovalMode('run-everything'),
    },
    { sep: true },
    {
      label: 'Attach image',
      sub: 'Photos from this phone or paste',
      icon: ICONS.image,
      pickFile: true,
      run: () => pickComposerImage(),
    },
    { sep: true },
    {
      label: `Usage · ${$('ctx-meta')?.textContent?.trim() || `${Math.round(state.contextPct || 0)}%`}`,
      sub: 'Context window for this chat',
      icon: ICONS.list,
      run: () => pickContext(null, btn),
    },
  ], btn.getBoundingClientRect(), { anchor: btn, align: 'left' });
}

function openMoreNav(btn, { pin = false } = {}) {
  if (!btn) return;
  if (pin && morePinned && menuIsVisible() && $('menu')?._anchor === btn) {
    closeMenu();
    return;
  }
  if (!pin && menuIsVisible() && $('menu')?._anchor === btn && $('menu').classList.contains('more-nav')) {
    placeOpenMenu(btn.getBoundingClientRect());
    return;
  }
  morePinned = pin;
  const go = (href) => { location.href = href; };
  openMenu([
    { label: 'Files', sub: 'Browse this folder', icon: ICONS.files, run: () => openRightPanel('files') },
    { label: 'Preview', sub: 'Live HTML preview', icon: ICONS.preview, run: () => openRightPanel('preview') },
    { sep: true },
    {
      label: agentPush.enabled ? 'Notifications on' : 'Enable notifications',
      icon: ICONS.bell,
      run: () => enableAgentNotifications(),
    },
    ...(deferredAgentInstall || !isStandalonePwa() ? [{
      label: 'Install app',
      icon: ICONS.external,
      run: () => promptAgentInstall(),
    }] : []),
    { label: 'Dashboard', icon: ICONS.dashboard, run: () => go('/dashboard') },
    { label: 'AI Chat', icon: ICONS.chat, run: () => go('/chat') },
  ], btn.getBoundingClientRect(), {
    anchor: btn,
    align: 'left',
    menuClass: 'more-nav',
    pin,
    preferAbove: true,
  });
}

function toggleMoreNav() {
  const btn = $('side-more');
  if (!btn) return;
  if (morePinned && menuIsVisible() && $('menu')?._anchor === btn) {
    closeMenu();
    return;
  }
  openMoreNav(btn, { pin: true });
}

function wireMoreNav() {
  const btn = $('side-more');
  const menu = $('menu');
  if (!btn || !menu) return;
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    toggleMoreNav();
  });
  let enterTimer = 0;
  let leaveTimer = 0;
  const overMore = (target) => btn.contains(target) || (menuIsVisible() && menu._anchor === btn && menu.contains(target));
  const enter = () => {
    if (isMobile()) return;
    clearTimeout(leaveTimer);
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => {
      if (!morePinned) openMoreNav(btn, { pin: false });
    }, 90);
  };
  const leave = (e) => {
    if (isMobile()) return;
    clearTimeout(enterTimer);
    const next = e?.relatedTarget;
    if (next && overMore(next)) return;
    leaveTimer = setTimeout(() => {
      if (!morePinned) closeMenu();
    }, 160);
  };
  btn.addEventListener('mouseenter', enter);
  btn.addEventListener('mouseleave', leave);
  menu.addEventListener('mouseenter', () => {
    if (menu._anchor !== btn) return;
    enter();
  });
  menu.addEventListener('mouseleave', (e) => {
    if (menu._anchor !== btn) return;
    leave(e);
  });
}

function openChatMenu(chat, rect) {
  openMenu([
    { label: 'Rename', icon: ICONS.rename, run: () => renameChat(chat) },
    { label: chat.pinned ? 'Unpin' : 'Pin to top', icon: ICONS.pin, run: () => togglePin(chat) },
    { label: 'Save summary', icon: ICONS.save, run: () => saveSummary(chat.id) },
    { sep: true },
    { label: 'Delete', icon: ICONS.delete, danger: true, run: () => deleteChat(chat) },
  ], rect);
}

/* ── full-screen message search ───────────────────────────────────────────── */

let msgSearchCorpus = [];

function closeMessageSearch() {
  const overlay = $('msg-search');
  if (!overlay) return;
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden', 'true');
  msgSearchCorpus = [];
}

async function ensureSearchCorpus() {
  if (!state.chatId) return [];
  try {
    const data = await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}?limit=80`);
    if (data?.chat?.id === state.chatId && Array.isArray(data.messages)) {
      msgSearchCorpus = data.messages;
      // Also merge into thread if we only had a short page loaded
      if ((state.messages || []).length < data.messages.length) {
        const have = new Set((state.messages || []).map((m) => m.id));
        const missing = data.messages.filter((m) => m.id != null && !have.has(m.id));
        if (missing.length) {
          state.messages = data.messages;
          state.threadHasOlder = !!data.hasOlder;
        }
      }
      return msgSearchCorpus;
    }
  } catch {}
  msgSearchCorpus = state.messages || [];
  return msgSearchCorpus;
}

function messageSearchHaystack(msg) {
  const bits = [msg.content || '', msg.thinking || ''];
  for (const t of msg.toolCalls || []) {
    bits.push(t.title || '', t.command || '', t.stdout || '', t.stderr || '');
  }
  return bits.join('\n').toLowerCase();
}

function renderMessageSearchResults(q) {
  const list = $('msg-search-results');
  if (!list) return;
  const needle = String(q || '').trim().toLowerCase();
  list.replaceChildren();
  if (!needle) {
    list.appendChild(el('div', 'msg-search-empty', 'Type to search this conversation'));
    return;
  }
  const hits = msgSearchCorpus.filter((m) => messageSearchHaystack(m).includes(needle));
  if (!hits.length) {
    list.appendChild(el('div', 'msg-search-empty', 'No messages match'));
    return;
  }
  for (const msg of hits.slice(0, 60)) {
    const btn = el('button', 'msg-search-hit');
    btn.type = 'button';
    const role = msg.role === 'user' ? 'You' : msg.role === 'assistant' ? 'Agent' : isCompactSummaryMsg(msg) ? 'Summary' : 'System';
    const preview = String(msg.content || '').replace(/\s+/g, ' ').trim().slice(0, 160)
      || (msg.attachments?.length ? '(image)' : '(empty)');
    btn.innerHTML = `<span class="msg-search-role">${escapeHtml(role)}</span><span class="msg-search-preview">${escapeHtml(preview)}</span>`;
    btn.addEventListener('click', () => jumpToMessage(msg));
    list.appendChild(btn);
  }
}

async function jumpToMessage(msg) {
  closeMessageSearch();
  if (!msg) return;
  // Ensure message is in the thread DOM
  if (msg.id != null && !(state.messages || []).some((m) => m.id === msg.id)) {
    try {
      const data = await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}?limit=80`);
      if (data?.messages) {
        applyMessagePage(data);
        renderThread({ immediate: true });
      }
    } catch {}
  }
  // Load older pages until the node appears (best-effort)
  let guard = 0;
  const findNode = () => [...document.querySelectorAll('[data-msg-id]')].find(
    (n) => n.dataset.msgId === String(msg.id),
  );
  while (msg.id != null && !findNode() && state.threadHasOlder && guard < 8) {
    guard += 1;
    await loadOlderMessages();
  }
  const node = msg.id != null ? findNode() : null;
  if (!node) {
    toast('Message not in the loaded thread');
    return;
  }
  stickToBottom = false;
  node.scrollIntoView({ behavior: 'smooth', block: 'center' });
  node.classList.remove('msg-flash');
  void node.offsetWidth;
  node.classList.add('msg-flash');
  setTimeout(() => node.classList.remove('msg-flash'), 1600);
  updateJump();
}

async function openMessageSearch() {
  closeMenu();
  if (!state.chatId) {
    toast('Open a conversation first');
    return;
  }
  const overlay = $('msg-search');
  if (!overlay) return;
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden', 'false');
  const input = $('msg-search-input');
  if (input) input.value = '';
  $('msg-search-results')?.replaceChildren();
  {
    const sk = el('div', 'msg-search-empty');
    sk.setAttribute('aria-hidden', 'true');
    sk.innerHTML = '<div style="display:flex;flex-direction:column;gap:8px;"><div class="skel" style="height:12px;width:90%;"></div><div class="skel" style="height:12px;width:65%;"></div><div class="skel" style="height:12px;width:78%;"></div></div>';
    $('msg-search-results')?.appendChild(sk);
  }
  await ensureSearchCorpus();
  renderMessageSearchResults('');
  setTimeout(() => input?.focus(), 40);
}

function openActionsMenu(rect) {
  const chat = state.chat;
  if (!chat) {
    openMenu([{ label: 'New chat', icon: ICONS.rename, run: newChat }], rect, { preferAbove: false });
    return;
  }
  openMenu([
    { label: 'New chat', icon: ICONS.rename, run: newChat },
    { sep: true },
    { label: 'Search Message', sub: 'Find and jump to a message', icon: ICONS.search, run: () => openMessageSearch() },
    { sep: true },
    { label: 'Files', sub: 'Browse folder on the right', icon: ICONS.files, run: () => openRightPanel('files') },
    { label: 'Preview', sub: 'Live HTML preview on the right', icon: ICONS.preview, run: () => openRightPanel('preview') },
    { sep: true },
    { label: 'Rename', icon: ICONS.rename, run: () => renameChat(chat) },
    { label: chat.pinned ? 'Unpin' : 'Pin to top', icon: ICONS.pin, run: () => togglePin(chat) },
    { label: 'Copy conversation', icon: ICONS.copy, run: copyConversation },
    { label: 'Save summary', icon: ICONS.save, run: () => saveSummary(chat.id) },
    { sep: true },
    { label: state.ui.showThinking ? 'Hide thinking' : 'Show thinking', icon: ICONS.brain, run: () => toggleUi('showThinking') },
    { label: state.ui.autoExpandTools ? 'Collapse tool output' : 'Expand tool output', icon: ICONS.list, run: () => toggleUi('autoExpandTools') },
    { label: 'Refresh models', icon: ICONS.refresh, run: () => loadModels(true).then(() => toast(`${state.models.length} models`)) },
    { sep: true },
    { label: 'Clear messages', icon: ICONS.broom, run: clearMessages },
    { label: 'Delete conversation', icon: ICONS.delete, danger: true, run: () => deleteChat(chat) },
  ], rect, { preferAbove: false });
}

/* ── Right panel: Files + Preview (slide from right) ─────────────────────── */
const rightPanel = { tab: 'files', open: false };
let rightFilesCache = { cwd: '', files: [], q: '' };
let rightFilePreviewPath = '';
let rightPreviewHtmlCache = '';

function isRightPanelOpen() {
  return !!$('right-panel')?.classList.contains('open');
}
function rightPanelCwd() {
  return state.chat?.cwd || state.ui.cwd || homeDir || '';
}
function setRightPanelTab(tab) {
  rightPanel.tab = tab === 'preview' ? 'preview' : 'files';
  $('right-tab-files')?.classList.toggle('on', rightPanel.tab === 'files');
  $('right-tab-preview')?.classList.toggle('on', rightPanel.tab === 'preview');
  $('right-files-view')?.classList.toggle('on', rightPanel.tab === 'files');
  $('right-preview-view')?.classList.toggle('on', rightPanel.tab === 'preview');
}
function openRightPanel(tab) {
  const panel = $('right-panel');
  const overlay = $('right-overlay');
  if (!panel) return;
  setRightPanelTab(tab || rightPanel.tab || 'files');
  rightPanel.open = true;
  panel.classList.add('open');
  panel.setAttribute('aria-hidden', 'false');
  overlay?.classList.add('open');
  overlay?.setAttribute('aria-hidden', 'false');
  document.body.classList.add('right-open');
  // Stop other floating ui from overlapping
  closeMenu();
  closeModelDropdown();
  closeCwdDropdown();
  if (rightPanel.tab === 'files') {
    refreshFileList();
  } else {
    const had = buildPreviewFromThread({ force: true });
    if (!had) fetchPreviewFromDisk();
    $('preview-btn')?.classList.add('panel-open');
  }
  // Focus search when files
  if (rightPanel.tab === 'files') {
    setTimeout(() => $('right-files-input')?.focus(), 180);
  }
}
function closeRightPanel() {
  const panel = $('right-panel');
  const overlay = $('right-overlay');
  if (!panel) return;
  rightPanel.open = false;
  panel.classList.remove('open');
  panel.setAttribute('aria-hidden', 'true');
  overlay?.classList.remove('open');
  overlay?.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('right-open');
  $('preview-btn')?.classList.remove('panel-open');
}
function toggleRightPanel(tab) {
  const want = tab === 'preview' ? 'preview' : 'files';
  if (isRightPanelOpen() && rightPanel.tab === want) {
    closeRightPanel();
    return;
  }
  openRightPanel(want);
}
function fileIconFor(name) {
  const ext = String(name).split('.').pop()?.toLowerCase() || '';
  if (['html','htm'].includes(ext)) return 'browser';
  if (['js','mjs','cjs','ts','tsx','jsx'].includes(ext)) return 'file-js';
  if (['css','scss','less'].includes(ext)) return 'paint-roller';
  if (['json'].includes(ext)) return 'brackets-curly';
  if (['md','txt'].includes(ext)) return 'file-text';
  if (['py'].includes(ext)) return 'file-code';
  if (['png','jpg','jpeg','gif','webp','svg','avif'].includes(ext)) return 'image';
  return 'file';
}
async function refreshFileList({ force = false, q } = {}) {
  const cwd = rightPanelCwd();
  const inputQ = q != null ? String(q) : String($('right-files-input')?.value || '');
  const listEl = $('right-files-list');
  const emptyEl = $('right-files-empty');
  const cwdEl = $('right-files-cwd');
  if (cwdEl) cwdEl.textContent = shortHome(cwd) || cwd || '~';
  if (!listEl) return;
  const cacheKey = `${cwd}::${inputQ}`;
  if (!force && rightFilesCache.cwd === cwd && rightFilesCache.q === inputQ && rightFilesCache.files.length) {
    renderFileList(inputQ);
    return;
  }
  try {
    listEl.innerHTML = `<div style="padding:14px;display:flex;flex-direction:column;gap:8px;" aria-hidden="true"><div class="skel" style="height:12px;width:88%;"></div><div class="skel" style="height:12px;width:62%;"></div><div class="skel" style="height:12px;width:74%;"></div></div>`;
    if (emptyEl) emptyEl.hidden = true;
    const data = await api(`/api/cursor-chats/files?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(inputQ)}&limit=300`);
    const files = Array.isArray(data.files) ? data.files : [];
    // Sort: directories first? simple alpha
    files.sort((a,b) => a.localeCompare(b));
    rightFilesCache = { cwd, files, q: inputQ };
    renderFileList(inputQ);
  } catch (err) {
    listEl.innerHTML = `<div style="padding:14px;text-align:center;color:#e8a0a0;font-size:12.5px;">${escapeHtml(err.message || 'Failed to load')}</div>`;
  }
}
function renderFileList(filterQ = '') {
  const listEl = $('right-files-list');
  const emptyEl = $('right-files-empty');
  if (!listEl) return;
  const files = rightFilesCache.files || [];
  const q = String(filterQ || '').trim().toLowerCase();
  let show = files;
  if (q) {
    const ql = q.toLowerCase();
    show = files.filter((f) => String(f).toLowerCase().includes(ql));
  }
  if (!show.length) {
    listEl.innerHTML = '';
    if (emptyEl) { emptyEl.hidden = false; emptyEl.textContent = q ? `No files match “${filterQ}”` : 'No files in this folder'; }
    return;
  }
  if (emptyEl) emptyEl.hidden = true;
  const frag = document.createDocumentFragment();
  for (const rel of show) {
    const base = rel.split('/').pop() || rel;
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'file-row';
    btn.title = rel;
    const ico = fileIconFor(base);
    btn.innerHTML = `<i class="ph ph-${ico}" aria-hidden="true"></i><span class="fname">${escapeHtml(base)}</span>${dir ? `<span class="fdir">${escapeHtml(dir)}</span>` : ''}`;
    btn.addEventListener('click', () => openFilePreview(rel));
    frag.appendChild(btn);
  }
  listEl.innerHTML = '';
  listEl.appendChild(frag);
}
async function openFilePreview(rel) {
  const cwd = rightPanelCwd();
  const head = $('right-file-preview');
  const title = $('right-file-preview-title');
  const body = $('right-file-preview-body');
  if (!head || !body) return;
  rightFilePreviewPath = rel;
  head.classList.add('open');
  if (title) title.textContent = rel;
  body.innerHTML = '<div style="display:flex;flex-direction:column;gap:8px;"><div class="skel" style="height:12px;width:92%;"></div><div class="skel" style="height:12px;width:66%;"></div><div class="skel" style="height:12px;width:78%;"></div></div>';
  try {
    const data = await api(`/api/cursor-chats/file?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(rel)}`);
    const content = String(data.content || '');
    body.textContent = content || '(empty)';
    // If html file, offer to preview
    const ext = String(rel).split('.').pop()?.toLowerCase();
    if (['html','htm'].includes(ext) && content.trim()) {
      rightPreviewHtmlCache = content;
      // Show a small action to open in preview tab
      if (!body.querySelector('[data-to-preview]')) {
        const bar = el('div');
        bar.style.cssText = 'margin-top:10px;display:flex;gap:6px;';
        const toPrev = el('button','mini-btn','Preview this file');
        toPrev.setAttribute('data-to-preview','1');
        toPrev.innerHTML = `<i class="ph ph-eye" aria-hidden="true"></i> Preview`;
        toPrev.addEventListener('click', () => {
          setRightPanelTab('preview');
          $('right-files-view')?.classList.remove('on');
          $('right-preview-view')?.classList.add('on');
          $('right-tab-files')?.classList.remove('on');
          $('right-tab-preview')?.classList.add('on');
          renderPreviewFromHtml(content, rel);
        });
        body.appendChild(bar);
        bar.appendChild(toPrev);
      }
    }
  } catch (err) {
    body.textContent = `Failed to load: ${err.message || err}`;
  }
}
function closeFilePreview() {
  const head = $('right-file-preview');
  const body = $('right-file-preview-body');
  if (head) head.classList.remove('open');
  if (body) body.textContent = '';
  rightFilePreviewPath = '';
}
/* ── Preview extraction ──────────────────────────────────────────────────── */
function extractCodeBlocksFromThread() {
  const blocks = [];
  // From live DOM code-wraps (most recent) and from state.messages fallback
  const wraps = Array.from(document.querySelectorAll('#thread .code-wrap'));
  for (const w of wraps) {
    const langEl = w.querySelector('.code-lang');
    const codeEl = w.querySelector('code');
    const lang = String(langEl?.textContent || '').trim().toLowerCase();
    const code = String(codeEl?.textContent || '');
    if (code.trim()) blocks.push({ lang, code });
  }
  if (!blocks.length) {
    for (const m of state.messages || []) {
      if (m.role !== 'assistant') continue;
      const text = String(m.content || '');
      const re = /```(\w*)\n([\s\S]*?)```/g;
      let match;
      while ((match = re.exec(text))) {
        const lang = String(match[1] || '').trim().toLowerCase();
        const code = String(match[2] || '');
        if (code.trim()) blocks.push({ lang, code });
      }
    }
  }
  return blocks;
}
function buildPreviewHtmlFromBlocks(blocks) {
  const htmlBlocks = blocks.filter((b) => ['html','htm'].includes(b.lang) || /<\s*html|<!doctype/i.test(b.code));
  const cssBlocks = blocks.filter((b) => ['css','scss','less'].includes(b.lang));
  const jsBlocks = blocks.filter((b) => ['javascript','js','mjs','typescript','ts','jsx','tsx'].includes(b.lang));
  let html = '';
  if (htmlBlocks.length) {
    // Prefer the largest html block (likely full doc)
    htmlBlocks.sort((a,b) => b.code.length - a.code.length);
    html = htmlBlocks[0].code.trim();
  }
  const css = cssBlocks.map((b) => b.code).join('\n\n');
  const js = jsBlocks.map((b) => b.code).join('\n\n');
  if (!html && (css || js)) {
    // No html but we have assets — wrap minimal doc
    html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="app"></div></body></html>`;
  }
  if (!html) return '';
  let out = html;
  const hasHead = /<head[\s>]/i.test(out);
  const hasBody = /<body[\s>]/i.test(out);
  const hasHtml = /<html[\s>]/i.test(out);
  // Fragment without <html> — wrap cleanly once (no double inject)
  if (!hasHtml) {
    const looksFull = /<!doctype|<html/i.test(out);
    if (!looksFull) {
      const headCss = css.trim() ? `<style>\n${css}\n</style>` : '';
      const footJs = js.trim() ? `<script>\n${js}\n<\/script>` : '';
      out = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;font-family:system-ui,sans-serif}</style>${headCss}</head><body>${out}${footJs}</body></html>`;
      return out;
    }
  }
  let injectedHead = '';
  if (css.trim()) injectedHead += `<style>\n${css}\n</style>\n`;
  if (hasHead && injectedHead) {
    out = out.replace(/<\/head>/i, `${injectedHead}</head>`);
  } else if (hasHtml && injectedHead) {
    out = out.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${injectedHead}</head>`);
  }
  if (js.trim()) {
    const scriptTag = `<script>\n${js}\n<\/script>`;
    if (hasBody) out = out.replace(/<\/body>/i, `${scriptTag}\n</body>`);
    else if (hasHtml) out = out.replace(/<\/html>/i, `${scriptTag}\n</html>`);
    else out = `${out}\n${scriptTag}`;
  }
  return out;
}
function renderPreviewFromHtml(html, meta = '') {
  const frame = $('right-preview-frame');
  const empty = $('right-preview-empty');
  const metaEl = $('right-preview-meta');
  if (!frame) return;
  rightPreviewHtmlCache = String(html || '');
  if (!rightPreviewHtmlCache.trim()) {
    frame.removeAttribute('srcdoc');
    frame.style.display = 'none';
    if (empty) empty.hidden = false;
    if (metaEl) metaEl.textContent = '';
    return;
  }
  frame.style.display = 'block';
  if (empty) empty.hidden = true;
  if (metaEl) metaEl.textContent = meta || `${Math.round(rightPreviewHtmlCache.length / 1024)}KB`;
  // Use srcdoc for sandboxed preview
  frame.srcdoc = rightPreviewHtmlCache;
}
function buildPreviewFromThread({ force = false } = {}) {
  const blocks = extractCodeBlocksFromThread();
  const html = buildPreviewHtmlFromBlocks(blocks);
  if (!html.trim()) {
    renderPreviewFromHtml('', '');
    return false;
  }
  // Quick heuristic: only rebuild if changed or forced
  if (!force && html === rightPreviewHtmlCache) return true;
  renderPreviewFromHtml(html, `${blocks.length} blocks`);
  return true;
}
function shouldAutoOpenPreview(text) {
  const t = String(text || '').toLowerCase();
  return /\b(open|show)\s+(the\s+)?preview\b/.test(t) || t.trim() === '/preview' || t.trim().startsWith('/preview ');
}
let previewLiveTimer = 0;
function scheduleLivePreview() {
  clearTimeout(previewLiveTimer);
  previewLiveTimer = setTimeout(() => {
    try {
      const blocks = extractCodeBlocksFromThread();
      const hasHtml = blocks.some((b) => ['html','htm'].includes(b.lang) || /<!doctype|<html/i.test(b.code));
      if (hasHtml) {
        const html = buildPreviewHtmlFromBlocks(blocks);
        if (html.trim() && html !== rightPreviewHtmlCache) {
          rightPreviewHtmlCache = html;
          if (isRightPanelOpen() && rightPanel.tab === 'preview') renderPreviewFromHtml(html, `${blocks.length} blocks live`);
          $('preview-btn')?.classList.add('has-preview');
        }
      }
    } catch {}
  }, 700);
}
async function fetchPreviewFromDisk() {
  try {
    const cwd = rightPanelCwd();
    // Try index.html, then any html file
    const tryPaths = ['index.html', 'index.htm', 'preview.html', 'app.html'];
    for (const p of tryPaths) {
      try {
        const data = await api(`/api/cursor-chats/file?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(p)}`);
        if (data?.content && String(data.content).trim()) {
          renderPreviewFromHtml(String(data.content), p);
          return true;
        }
      } catch {}
    }
    // Fallback: list html files and pick first
    try {
      const data = await api(`/api/cursor-chats/files?cwd=${encodeURIComponent(cwd)}&q=.html&limit=20`);
      const files = (data.files || []).filter((f) => f.toLowerCase().endsWith('.html') || f.toLowerCase().endsWith('.htm'));
      if (files.length) {
        const first = files[0];
        const fileData = await api(`/api/cursor-chats/file?cwd=${encodeURIComponent(cwd)}&path=${encodeURIComponent(first)}`);
        if (fileData?.content) {
          renderPreviewFromHtml(String(fileData.content), first);
          return true;
        }
      }
    } catch {}
  } catch {}
  return false;
}
function wireRightPanel() {
  $('right-panel-close')?.addEventListener('click', closeRightPanel);
  $('right-overlay')?.addEventListener('click', closeRightPanel);
  $('right-tab-files')?.addEventListener('click', () => setRightPanelTab('files'));
  $('right-tab-preview')?.addEventListener('click', () => {
    setRightPanelTab('preview');
    const had = buildPreviewFromThread({ force: true });
    if (!had) fetchPreviewFromDisk();
  });
  $('files-btn')?.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    toggleRightPanel('files');
  });
  $('preview-btn')?.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    if (isRightPanelOpen() && rightPanel.tab === 'preview') { closeRightPanel(); return; }
    openRightPanel('preview');
  });
  $('right-files-input')?.addEventListener('input', (e) => {
    const v = e.target.value;
    clearTimeout(wireRightPanel._t);
    wireRightPanel._t = setTimeout(() => renderFileList(v), 160);
  });
  $('right-files-refresh')?.addEventListener('click', () => refreshFileList({ force: true }));
  $('right-file-close')?.addEventListener('click', closeFilePreview);
  $('right-file-copy')?.addEventListener('click', () => {
    if (!rightFilePreviewPath) return;
    copyText(rightFilePreviewPath, $('right-file-copy'));
  });
  $('right-preview-refresh')?.addEventListener('click', () => {
    const had = buildPreviewFromThread({ force: true });
    if (!had) fetchPreviewFromDisk();
  });
  $('right-preview-open')?.addEventListener('click', () => {
    if (!rightPreviewHtmlCache.trim()) { toast('No preview to open'); return; }
    const blob = new Blob([rightPreviewHtmlCache], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });
  $('right-preview-copy')?.addEventListener('click', () => {
    if (!rightPreviewHtmlCache.trim()) { toast('Nothing to copy'); return; }
    copyText(rightPreviewHtmlCache, $('right-preview-copy'));
  });
  $('right-preview-build')?.addEventListener('click', () => {
    const had = buildPreviewFromThread({ force: true });
    if (!had) fetchPreviewFromDisk();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isRightPanelOpen()) {
      e.preventDefault();
      closeRightPanel();
    }
  });
}

async function renameChat(chat) {
  const title = prompt('Conversation name', chat.title || '');
  if (title == null) return;
  try {
    await api(`/api/cursor-chats/${encodeURIComponent(chat.id)}`, {
      method: 'PATCH', body: JSON.stringify({ title }),
    });
    if (chat.id === state.chatId && state.chat) {
      state.chat.title = title.trim() || 'New chat';
      applyChatToChips();
    }
    await refreshList();
  } catch (err) { toast(err.message); }
}

async function togglePin(chat) {
  try {
    await api(`/api/cursor-chats/${encodeURIComponent(chat.id)}`, {
      method: 'PATCH', body: JSON.stringify({ pinned: !chat.pinned }),
    });
    if (chat.id === state.chatId && state.chat) state.chat.pinned = !chat.pinned;
    await refreshList();
  } catch (err) { toast(err.message); }
}

async function deleteChat(chat) {
  const ok = await askConfirm({
    title: 'Delete conversation?',
    body: `"${chat.title || 'This conversation'}" will be permanently removed. This cannot be undone.`,
    ok: 'Delete',
    cancel: 'Keep',
  });
  if (!ok) return;
  try {
    await api(`/api/cursor-chats/${encodeURIComponent(chat.id)}`, { method: 'DELETE' });
    if (chat.id === state.chatId) {
      state.chatId = null; state.chat = null; state.messages = [];
      renderThread(); applyChatToChips();
    }
    await refreshList();
    toast('Deleted');
  } catch (err) { toast(err.message); }
}

async function clearMessages() {
  if (!state.chatId) return;
  const ok = await askConfirm({
    title: 'Clear all messages?',
    body: 'Every message in this conversation will be deleted.',
    ok: 'Clear all',
    cancel: 'Keep',
  });
  if (!ok) return;
  try {
    await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}/clear`, { method: 'POST' });
    state.messages = [];
    renderThread();
    await refreshList();
  } catch (err) { toast(err.message); }
}

async function saveSummary(chatId) {
  try {
    const data = await api(`/api/cursor-chats/${encodeURIComponent(chatId)}/summary`, { method: 'POST' });
    toast(`Saved to ${data.label}`);
  } catch (err) { toast(err.message); }
}

function copyConversation() {
  const lines = [];
  for (const m of state.messages) {
    const who = m.role === 'user' ? 'You' : m.role === 'system' ? 'System' : 'Agent';
    lines.push(`## ${who}`);
    if (m.content) lines.push(m.content);
    for (const t of m.toolCalls || []) lines.push(`- ${t.command ? `$ ${t.command}` : t.title}`);
    lines.push('');
  }
  copyText(lines.join('\n'));
}

function toggleUi(key) {
  state.ui[key] = !state.ui[key];
  queueUiSync({ [key]: state.ui[key] });
  renderThread();
  toast(`${key === 'showThinking' ? 'Thinking' : 'Tool output'} ${state.ui[key] ? 'shown' : 'hidden'}`);
}

const FALLBACK_COMMANDS = [
  { name: 'new', args: '[prompt]', desc: 'Start a fresh conversation in the same folder' },
  { name: 'model', args: '<id|search>', desc: 'Switch model for this conversation' },
  { name: 'mode', args: 'agent|plan|ask', desc: 'Agent runs commands, plan drafts, ask is read-only' },
  { name: 'effort', args: '[low|medium|high|xhigh|max]', desc: 'Set reasoning effort (alias /variant)' },
  { name: 'variant', args: '[minimal|low|medium|high|max]', desc: 'Alias for /effort (OpenCode variant)' },
  { name: 'cwd', args: '<path>', desc: 'Change the working folder' },
  { name: 'opencode', args: '[prompt]', desc: 'Open the dedicated OpenCode workspace' },
  { name: 'resume', args: '<session-id>', desc: 'Attach this chat to an existing CLI session' },
  { name: 'fork', args: '[<session-id>]', desc: 'Fork session on next resume' },
  { name: 'title', args: '<title>', desc: 'Alias for /rename' },
  { name: 'rename', args: '<title>', desc: 'Rename this conversation' },
  { name: 'pin', args: '', desc: 'Pin or unpin in the sidebar' },
  { name: 'stop', args: '', desc: 'Stop the running turn' },
  { name: 'clear', args: '', desc: 'Delete every message in this conversation' },
  { name: 'summary', args: '', desc: 'Summarize history + free context (Cursor Agents)' },
  { name: 'compact', args: '', desc: 'Summarize + free context (OpenCode)' },
  { name: 'summarize', args: '', desc: 'Alias for /summary' },
  { name: 'compress', args: '', desc: 'Alias for /summary' },
  { name: 'files', args: '[query]', desc: 'Search files — opens file drawer' },
  { name: 'preview', args: '', desc: 'Open live HTML preview on the right' },
  { name: 'save-summary', args: '', desc: 'Save this conversation to Conversation Summaries' },
  { name: 'export-opencode', args: '', desc: 'Export conversation for OpenCode handoff' },
  { name: 'help', args: '', desc: 'List slash commands' },
];

function slashCommands() {
  const all = (state.commands && state.commands.length) ? state.commands : FALLBACK_COMMANDS;
  const p = currentProductId();
  return all.filter((c) => {
    if (c.name === 'compact') return p === 'opencode';
    if (c.name === 'summary') return p !== 'opencode';
    if (c.name === 'summarize' || c.name === 'compress') return false;
    return true;
  });
}

function slashParts(raw) {
  const body = String(raw || '').trim().replace(/^\//, '');
  const [cmdRaw, ...rest] = body.split(/\s+/);
  return { cmd: (cmdRaw || '').toLowerCase(), argStr: rest.join(' ').trim() };
}

function isBareSlash(raw, name) {
  const { cmd, argStr } = slashParts(raw);
  return cmd === name && !argStr;
}

function isBareModelSlash(raw) {
  return isBareSlash(raw, 'model');
}

function isStopSlash(raw) {
  return isBareSlash(raw, 'stop');
}

function isCompactSlash(raw) {
  const { cmd } = slashParts(raw);
  return cmd === 'summary' || cmd === 'compact' || cmd === 'summarize' || cmd === 'compress';
}

function slashNeedsArgs(name) {
  const cmd = slashCommands().find((c) => c.name === name);
  const args = String(cmd?.args || '');
  return args.includes('<');
}

function slashOpensUi(name) {
  return name === 'model' || name === 'mode' || name === 'cwd' || name === 'effort' || name === 'variant' || name === 'files' || name === 'preview';
}

let compacting = false;
let compactingChatId = null;
let compactPill = null;

function thisChatCompacting() {
  return !!compacting && compactingChatId === state.chatId;
}

function syncCompactingUi() {
  const on = thisChatCompacting();
  const composer = $('composer');
  composer?.classList.toggle('compacting', on);
  $('chip-context')?.classList.toggle('compacting', on);
  const status = $('enhance-status');
  const thread = $('thread');
  if (on) {
    if (status) status.textContent = 'Summarizing…';
    if (!compactPill) {
      compactPill = createStatusPill('weaving');
      compactPill._setLabel?.('Summarizing…');
    }
    if (compactPill && compactPill.parentNode !== thread) thread?.appendChild(compactPill);
    const meta = $('ctx-meta');
    if (meta) meta.textContent = 'Summarizing…';
    const compactBtn = $('ctx-panel-compact');
    if (compactBtn) {
      compactBtn.disabled = true;
      compactBtn.textContent = 'Summarizing…';
    }
  } else {
    if (compactPill?.parentNode) compactPill.remove();
    if (!compacting && compactPill) {
      try { compactPill._orb?.destroy(); } catch {}
      compactPill.remove();
      compactPill = null;
    }
    if (status && !composer?.classList.contains('enhancing')) status.textContent = 'Enhancing…';
    setContextRing(computeContextPct());
  }
}

function setCompacting(on, chatId = state.chatId) {
  compacting = !!on;
  compactingChatId = compacting ? chatId : null;
  if (compacting) toast('Compacting…', { sticky: true });
  else {
    const t = $('toast');
    if (t && t.dataset.said === 'Compacting…') t.classList.remove('show');
  }
  syncCompactingUi();
  if (!compacting) schedulePendingDrain();
}

async function openModelFromSlash() {
  closePop();
  setPromptExpanded(true, { focus: false });
  keepPromptOpen({ focus: false });
  if ($('model-dd')?.classList.contains('open')) closeModelDropdown();
  await pickModel();
}

function openModeFromSlash() {
  closePop();
  setPromptExpanded(true, { focus: false });
  keepPromptOpen({ focus: false });
  pickMode();
}

async function openCwdFromSlash() {
  closePop();
  setPromptExpanded(true, { focus: false });
  keepPromptOpen({ focus: false });
  await pickCwd();
}

async function openSlashUi(name) {
  if (name === 'model') return openModelFromSlash();
  if (name === 'mode') return openModeFromSlash();
  if (name === 'cwd') return openCwdFromSlash();
  if (name === 'effort' || name === 'variant') {
    closePop();
    setPromptExpanded(true, { focus: false });
    keepPromptOpen({ focus: false });
    await pickEffort();
    return;
  }
  if (name === 'preview') {
    closePop();
    setPromptExpanded(true, { focus: false });
    keepPromptOpen({ focus: false });
    openRightPanel('preview');
    return;
  }
  if (name === 'files') {
    closePop();
    setPromptExpanded(true, { focus: false });
    keepPromptOpen({ focus: false });
    openRightPanel('files');
    return;
  }
}

async function runSlash(command) {
  const { cmd, argStr } = slashParts(command);
  if (!argStr && slashOpensUi(cmd)) {
    await openSlashUi(cmd);
    return;
  }
  if (cmd === 'opencode') {
    await switchProduct('opencode');
    if (argStr) {
      const ta = $('input');
      if (ta) { ta.value = argStr; autoGrow(); ta.focus(); }
    }
    return;
  }
  if (cmd === 'effort' || cmd === 'variant') {
    if (argStr) {
      const raw = String(argStr).toLowerCase().replace(/[_\s]+/g, '-');
      let eff = raw === 'minimal' || raw === 'min' ? 'low' : raw;
      if (eff === 'extra-high' || eff === 'extrahigh' || eff === 'xhigh') eff = 'xhigh';
      if (['low', 'medium', 'high', 'xhigh', 'max'].includes(eff)) {
        state.ui.effort = eff;
        const base = state.chat?.model || state.ui.model || 'auto';
        const next = applyEffortToModelId(base, eff, state.models);
        await patchChat({ model: next });
        queueUiSync({ effort: eff, model: next });
        applyChatToChips();
        toast(`Effort: ${EFFORT_LABEL[eff] || eff}`);
        // Also persist server ui_state via command so other devices see it
        try { await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}/command`, { method: 'POST', body: JSON.stringify({ command: `/effort ${eff}` }) }).catch(() => {}); } catch {}
        return;
      }
    }
    await openSlashUi(cmd);
    return;
  }
  if (cmd === 'preview') {
    openRightPanel('preview');
    return;
  }
  if (cmd === 'files') {
    if (argStr) {
      openRightPanel('files');
      setTimeout(() => {
        const inp = $('right-files-input');
        if (inp) inp.value = argStr;
        refreshFileList({ force: true, q: argStr });
      }, 140);
      return;
    }
    openRightPanel('files');
    return;
  }
  const compactCmd = isCompactSlash(command);
  if (compactCmd) {
    if (compacting) { toast('Already summarizing…'); return; }
    setCompacting(true);
  }
  try {
    const data = await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    });
    if (compactCmd) setCompacting(false);
    if (data.newChatId) {
      await refreshList();
      await openChat(data.newChatId);
      if (data.forwardPrompt) await send(data.forwardPrompt);
      return;
    }
    if (data.navigate) {
      location.href = data.navigate;
      return;
    }
    state.chat = data.chat;
    if (data.compacted) {
      try {
        const wide = await api(`/api/cursor-chats/${encodeURIComponent(state.chatId)}?limit=48`);
        if (wide?.chat?.id === state.chatId) applyMessagePage(wide);
        else applyMessagePage(data);
      } catch {
        applyMessagePage(data);
      }
      applyChatToChips();
      renderThread({ immediate: true });
      stickToBottom = true;
      scrollToBottom(true);
      toast(`Summarized ${data.messageCount || ''} messages`.replace(/\s+/g, ' ').trim());
    } else {
      // Merge newly added system replies without dropping already-loaded history
      const incoming = data.messages || [];
      const have = new Set((state.messages || []).map((m) => m.id).filter((id) => id != null));
      const fresh = incoming.filter((m) => m.id != null && !have.has(m.id));
      if (fresh.length) state.messages = [...(state.messages || []), ...fresh];
      else if (!(state.messages || []).length) applyMessagePage(data);
      if (data.hasOlder != null) state.threadHasOlder = !!data.hasOlder;
      applyChatToChips();
      renderThread();
      stickToBottom = true;
      scrollToBottom(true);
    }
    await refreshList();
  } catch (err) {
    if (compactCmd) setCompacting(false);
    toast(err.message);
  } finally {
    if (compactCmd && compacting) setCompacting(false);
  }
}

/* ── composer: autocomplete for / and @ ───────────────────────────────────── */

function closePop() {
  $('pop').classList.remove('open', 'popping');
  state.pop = { open: false, kind: null, items: [], sel: 0, token: '' };
}

function showPopList() {
  const pop = $('pop');
  const wasOpen = pop.classList.contains('open');
  pop.classList.add('open');
  state.pop.open = true;
  if (!wasOpen) replayOpenAnim(pop);
}

function renderPop() {
  const list = $('pop-list');
  list.innerHTML = '';
  if (!state.pop.items.length) {
    list.appendChild(el('div', 'pop-empty', state.pop.kind === 'file' ? 'No files match.' : 'No commands match.'));
    showPopList();
    return;
  }
  state.pop.items.forEach((it, i) => {
    const b = el('button', `pop-item${i === state.pop.sel ? ' sel' : ''}`);
    b.type = 'button';
    b.appendChild(el('span', 'pop-name', it.name));
    if (it.args) b.appendChild(el('span', 'pop-args', it.args));
    if (it.desc) b.appendChild(el('span', 'pop-desc', it.desc));
    b.addEventListener('mousedown', (e) => { e.preventDefault(); acceptPop(i); });
    list.appendChild(b);
  });
  showPopList();
  const sel = list.children[state.pop.sel];
  if (sel) scrollChildIntoList(sel);
}

function movePop(delta) {
  if (!state.pop.open || !state.pop.items.length) return;
  const n = state.pop.items.length;
  state.pop.sel = (state.pop.sel + delta + n) % n;
  renderPop();
}

function acceptPop(index) {
  const it = state.pop.items[index != null ? index : state.pop.sel];
  if (!it) return;
  const input = $('input');
  if (state.pop.kind === 'slash') {
    const name = it.id;
    if (slashOpensUi(name)) {
      input.value = '';
      closePop();
      autoGrow();
      openSlashUi(name);
      return;
    }
    if (!slashNeedsArgs(name)) {
      input.value = '';
      closePop();
      autoGrow();
      runSlash(`/${name}`);
      return;
    }
    input.value = `/${name} `;
  } else {
    // Replace the trailing @token with the chosen path
    input.value = input.value.replace(/@[^\s@]*$/, `@${it.id} `);
  }
  closePop();
  autoGrow();
  focusEl(input);
}

let fileSearchTimer = null;

function updatePop() {
  const input = $('input');
  const value = input.value;
  const caretAtEnd = input.selectionStart === value.length;

  if (/^\/[a-z]*$/i.test(value.trim()) && caretAtEnd) {
    const q = value.trim().slice(1).toLowerCase();
    const items = slashCommands()
      .filter((c) => !q || c.name.startsWith(q))
      .map((c) => ({ id: c.name, name: `/${c.name}`, args: c.args, desc: c.desc }));
    const sel = items.findIndex((it) => it.id.startsWith(q));
    state.pop = { open: true, kind: 'slash', items, sel: sel >= 0 ? sel : 0, token: q };
    renderPop();
    return;
  }

  const at = /@([^\s@]*)$/.exec(value);
  if (at && caretAtEnd) {
    const q = at[1];
    state.pop.kind = 'file';
    clearTimeout(fileSearchTimer);
    fileSearchTimer = setTimeout(async () => {
      try {
        const cwd = state.chat?.cwd || state.ui.cwd || '';
        const data = await api(`/api/cursor-chats/files?q=${encodeURIComponent(q)}&cwd=${encodeURIComponent(cwd)}&limit=25`);
        const items = (data.files || []).map((f) => ({ id: f, name: f, desc: '' }));
        state.pop = { open: true, kind: 'file', items, sel: 0, token: q };
        renderPop();
      } catch {
        closePop();
      }
    }, 130);
    return;
  }

  if (state.pop.open) closePop();
}

function autoGrow() {
  const input = $('input');
  if (!input) return;

  const hasValue = !!input.value.trim();
  if ((hasValue || listening || state.streaming) && !promptExpanded) setPromptExpanded(true);
  if (!promptExpanded) {
    input.style.height = '0px';
    syncActionButton();
    return;
  }

  input.style.height = 'auto';
  const vvH = window.visualViewport?.height || window.innerHeight;
  const minH = isMobile() ? 52 : 56;
  const next = Math.max(minH, Math.min(input.scrollHeight, Math.round(vvH * 0.22)));
  input.style.height = `${next}px`;
  const card = $('prompt-card');
  if (card && card.style.height && card.style.height !== 'auto') {
    card.style.height = `${Math.max(card.scrollHeight, isMobile() ? 120 : 128)}px`;
  }
  syncActionButton();
  if (promptExpanded) keepComposerScroll();
}

/* ── shared UI state ──────────────────────────────────────────────────────── */

let uiSyncTimer = null;
let uiSyncInFlight = false;
let uiSyncQueued = false;
let uiLocalDirty = false;

function snapshotPending() {
  const out = {};
  for (const [id, list] of pendingByChat) {
    if (!id || !Array.isArray(list) || !list.length) continue;
    out[id] = list.slice(0, PENDING_MAX).map((p) => ({
      id: p.id,
      text: String(p.text || '').slice(0, 20000),
      createdAt: p.createdAt || Date.now(),
    }));
  }
  return out;
}

function persistComposerState({ immediate = false } = {}) {
  const drafts = { ...(state.ui.drafts || {}) };
  const key = state.chatId || '_new';
  const text = String($('input')?.value || '');
  if (text.trim()) drafts[key] = text.slice(0, 20000);
  else delete drafts[key];
  queueUiSync({ pending: snapshotPending(), drafts });
  if (immediate) flushUiSync();
}

function hydratePendingFromUi() {
  const map = state.ui.pending && typeof state.ui.pending === 'object' ? state.ui.pending : {};
  pendingByChat.clear();
  for (const [id, list] of Object.entries(map)) {
    if (!id || !Array.isArray(list) || !list.length) continue;
    pendingByChat.set(id, list.slice(0, PENDING_MAX).map((p) => ({
      id: p.id || `p-${Date.now()}`,
      text: String(p.text || ''),
      createdAt: p.createdAt || Date.now(),
    })).filter((p) => p.text));
  }
}

function applyDraftFromUi({ force = false } = {}) {
  const input = $('input');
  if (!input) return;
  if (!force && document.activeElement === input) return;
  const key = state.chatId || '_new';
  const text = String((state.ui.drafts || {})[key] || '');
  if (input.value === text) return;
  input.value = text;
  autoGrow();
  syncActionButton();
}

let draftSaveTimer = 0;
function queueDraftSave() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = 0;
    persistComposerState();
  }, 2500);
}

async function pullRemoteUi() {
  if (document.hidden || uiLocalDirty || uiSyncInFlight || uiSyncTimer || draftSaveTimer) return;
  try {
    const remote = await api('/api/cursor-chats/ui-state');
    mergeRemoteUi(remote);
  } catch {}
}

function queueUiSync(patch) {
  Object.assign(state.ui, patch || {});
  uiLocalDirty = true;
  try { localStorage.setItem('cursorAgentsUi', JSON.stringify(state.ui)); } catch {}
  clearTimeout(uiSyncTimer);
  uiSyncTimer = setTimeout(flushUiSync, 700);
}

async function flushUiSync() {
  clearTimeout(uiSyncTimer);
  uiSyncTimer = null;
  if (uiSyncInFlight) { uiSyncQueued = true; return; }
  uiSyncInFlight = true;
  const payload = {
    activeChatId: state.chatId,
    model: state.chat?.model || state.ui.model,
    mode: state.chat?.mode || state.ui.mode,
    effort: state.ui.effort || 'medium',
    cwd: state.chat?.cwd || state.ui.cwd,
    sidebarPinned: state.ui.sidebarPinned,
    showThinking: state.ui.showThinking,
    autoExpandTools: state.ui.autoExpandTools,
    product: currentProductId(),
    runEverything: currentApprovalMode() === 'run-everything',
    autoReview: currentApprovalMode() === 'auto-review',
    approvalMode: currentApprovalMode(),
    pinnedModels: pinnedModelStems(),
    pending: snapshotPending(),
    drafts: state.ui.drafts || {},
    viewedAt: timeMap(state.ui.viewedAt),
    runEndedAt: timeMap(state.ui.runEndedAt),
  };
  try {
    const saved = await api('/api/cursor-chats/ui-state', {
      method: 'PUT',
      body: JSON.stringify(payload),
      keepalive: typeof document !== 'undefined' && document.hidden,
    });
    state.ui.updatedAt = saved.updatedAt;
    uiLocalDirty = false;
  } catch {}
  uiSyncInFlight = false;
  if (uiSyncQueued) { uiSyncQueued = false; queueUiSync({}); }
}

function mergePendingFromRemote(remotePending, remoteUpdatedAt) {
  const remote = remotePending && typeof remotePending === 'object' ? remotePending : {};
  const chatIds = new Set([...pendingByChat.keys(), ...Object.keys(remote)]);
  const next = new Map();
  for (const id of chatIds) {
    const rem = Array.isArray(remote[id]) ? remote[id] : [];
    const loc = pendingByChat.get(id) || [];
    const remIds = new Set(rem.map((p) => p.id));
    const keptLocal = loc.filter((p) => {
      if (remIds.has(p.id)) return false;
      return (Number(p.createdAt) || 0) > (Number(remoteUpdatedAt) || 0);
    });
    const merged = [
      ...rem.map((p) => ({
        id: p.id || `p-${Date.now()}`,
        text: String(p.text || ''),
        createdAt: p.createdAt || Date.now(),
      })),
      ...keptLocal,
    ].filter((p) => p.text).slice(0, PENDING_MAX);
    if (merged.length) next.set(id, merged);
  }
  pendingByChat.clear();
  for (const [id, list] of next) pendingByChat.set(id, list);
}

function mergeRemoteUi(remote) {
  if (!remote) return;
  if (uiLocalDirty || uiSyncInFlight || uiSyncTimer) {
    mergePendingFromRemote(remote.pending, remote.updatedAt);
    state.ui.pending = snapshotPending();
    if (isViewing(state.chatId)) renderPendingMessages();
    return;
  }
  if ((remote.updatedAt || 0) <= (state.ui.updatedAt || 0)) {
    mergePendingFromRemote(remote.pending, remote.updatedAt);
    state.ui.pending = snapshotPending();
    if (isViewing(state.chatId)) renderPendingMessages();
    return;
  }
  const prevMode = state.ui.mode;
  const prevSidebar = state.ui.sidebarPinned;
  state.ui = { ...state.ui, ...remote };
  state.ui.sidebarPinned = prevSidebar;
  hydratePendingFromUi();
  mergePendingFromRemote(remote.pending, remote.updatedAt);
  state.ui.pending = snapshotPending();
  applyDraftFromUi();
  applySidebarLayout();
  if (isViewing(state.chatId)) renderPendingMessages();
  if (!state.chat) applyChatToChips();
  if (prevMode !== state.ui.mode) applyChatToChips();
}

/* ── sidebar open/close ───────────────────────────────────────────────────── */

function applySidebarLayout({ boot = false } = {}) {
  const sb = $('sidebar');
  if (!sb) return;
  if (isMobile()) {
    if (boot) {
      sb.classList.remove('mobile-open');
      if (!state.sheet?.open) $('overlay')?.classList.remove('visible');
    }
  } else {
    sb.classList.remove('mobile-open');
    if (state.ui.sidebarPinned === false) sb.classList.add('collapsed');
    else sb.classList.remove('collapsed');
    if (!state.sheet?.open) $('overlay')?.classList.remove('visible');
  }
  syncSidebarToggleUi();
  if (boot && !isMobile() && !sidebarIsOpen()) scheduleSideToggleReveal();
}

function sidebarIsOpen() {
  const sb = $('sidebar');
  if (!sb) return false;
  if (isMobile()) return sb.classList.contains('mobile-open');
  return !sb.classList.contains('collapsed');
}

function syncSidebarToggleUi() {
  const open = sidebarIsOpen();
  document.body.classList.toggle('side-open', open);
  for (const id of ['menu-btn', 'toggle-side', 'close-side']) {
    const btn = $(id);
    if (!btn) continue;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.title = open ? 'Hide conversations' : 'Show conversations';
  }
  if (open || isMobile()) hideSideToggleReveal();
}

const SIDEBAR_SLIDE_MS = 720;
const SIDE_TOGGLE_AFTER_CLOSE_MS = 2000;
let sideToggleTimer = 0;
let sidebarOverlayTimer = 0;

function hideSideToggleReveal() {
  clearTimeout(sideToggleTimer);
  sideToggleTimer = 0;
  document.body.classList.remove('side-toggle-ready');
}

function scheduleSideToggleReveal() {
  hideSideToggleReveal();
  if (isMobile()) return;
  sideToggleTimer = setTimeout(() => {
    sideToggleTimer = 0;
    if (!sidebarIsOpen() && !isMobile()) document.body.classList.add('side-toggle-ready');
  }, SIDEBAR_SLIDE_MS + SIDE_TOGGLE_AFTER_CLOSE_MS);
}

function clearSidebarOverlayTimer() {
  clearTimeout(sidebarOverlayTimer);
  sidebarOverlayTimer = 0;
}

function openSidebar() {
  const sb = $('sidebar');
  if (!sb) return;
  hideSideToggleReveal();
  clearSidebarOverlayTimer();
  sb.classList.remove('collapsed');
  if (isMobile()) {
    sb.classList.add('mobile-open');
    // side-open first so #overlay is already inset to the right of the drawer
    syncSidebarToggleUi();
    // Tint the chat only after the sidebar finishes sliding in (not before/during)
    sidebarOverlayTimer = setTimeout(() => {
      sidebarOverlayTimer = 0;
      if (isMobile() && sidebarIsOpen() && !state.sheet?.open) {
        $('overlay')?.classList.add('visible');
      }
    }, SIDEBAR_SLIDE_MS);
  } else {
    queueUiSync({ sidebarPinned: true });
    syncSidebarToggleUi();
  }
}

function closeSidebar() {
  const sb = $('sidebar');
  if (!sb) return;
  clearSidebarOverlayTimer();
  sb.classList.add('collapsed');
  sb.classList.remove('mobile-open');
  if (!state.sheet?.open) $('overlay')?.classList.remove('visible');
  if (!isMobile()) queueUiSync({ sidebarPinned: false });
  closeMenu();
  closeProductMenu({ force: true });
  syncSidebarToggleUi();
  scheduleSideToggleReveal();
}

function toggleSidebar() {
  if (sidebarIsOpen()) closeSidebar();
  else openSidebar();
}

/** Mobile: swipe right on the chat to open the conversations panel (thumb-friendly). */
function wireSidebarSwipe() {
  const OPEN_DX = 72;
  const CLOSE_DX = -56;
  const AXIS_LOCK = 14;
  const OWNERS = [
    '.xterm', '#agent-term-panel', '#preview-frame', 'iframe',
    '#prompt-actions', '#menu', '#sheet', '#model-dd', '#cwd-dd',
    '#sudo-lock', '#ask-lock', '[data-no-swipe]',
  ].join(',');

  let startX = 0;
  let startY = 0;
  let tracking = false;
  let armed = false;
  let mode = null; // 'open' | 'close'

  const ignoreTarget = (el) => {
    if (!el) return true;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    if (el instanceof Element && el.closest(OWNERS)) return true;
    let node = el;
    for (let i = 0; i < 6 && node; i++) {
      if (!(node instanceof Element)) break;
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 8) {
        if (node.scrollLeft > 0) return true;
      }
      node = node.parentElement;
    }
    return false;
  };

  const blockingOverlay = () => {
    if (state.sheet?.open) return true;
    if (menuIsVisible()) return true;
    if ($('model-dd')?.classList.contains('open')) return true;
    if ($('cwd-dd')?.classList.contains('open')) return true;
    if ($('ctx-panel')?.classList.contains('open')) return true;
    if ($('sudo-lock')?.classList.contains('open')) return true;
    if ($('ask-lock')?.classList.contains('open')) return true;
    if (isRightPanelOpen()) return true;
    if (productMenuIsOpen()) return true;
    return false;
  };

  const reset = () => {
    tracking = false;
    armed = false;
    mode = null;
  };

  document.addEventListener('touchstart', (e) => {
    if (!isMobile() || e.touches.length !== 1) return;
    if (blockingOverlay()) return;
    if (ignoreTarget(e.target)) return;
    const t = e.touches[0];
    startX = t.clientX;
    startY = t.clientY;
    tracking = true;
    armed = false;
    mode = sidebarIsOpen() ? 'close' : 'open';
  }, { passive: true, capture: true });

  document.addEventListener('touchmove', (e) => {
    if (!tracking || !mode) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (!armed) {
      if (Math.abs(dx) < AXIS_LOCK && Math.abs(dy) < AXIS_LOCK) return;
      if (Math.abs(dy) >= Math.abs(dx)) {
        reset();
        return;
      }
      armed = true;
    }
    // Claim the gesture once it's clearly horizontal so the page doesn't scroll sideways.
    if (e.cancelable && Math.abs(dx) > Math.abs(dy)) e.preventDefault();
  }, { passive: false, capture: true });

  document.addEventListener('touchend', (e) => {
    if (!tracking) return;
    const t = e.changedTouches?.[0];
    const dx = t ? t.clientX - startX : 0;
    const active = mode;
    const wasArmed = armed;
    reset();
    if (!wasArmed || !isMobile()) return;
    if (active === 'open' && dx >= OPEN_DX && !sidebarIsOpen()) openSidebar();
    else if (active === 'close' && dx <= CLOSE_DX && sidebarIsOpen()) closeSidebar();
  }, { passive: true, capture: true });

  document.addEventListener('touchcancel', () => reset(), { passive: true, capture: true });
}

/* ── dictation ────────────────────────────────────────────────────────────── */

let recognition = null;
const dictation = {
  stream: null,
  recorder: null,
  chunks: [],
  base: '',
  live: '',
  audioCtx: null,
  analyser: null,
  raf: 0,
  startedAt: 0,
  stopping: false,
  last: null,
};

function setDictationRedo(_on) {
  // Redo lives next to Copy on failed replies, not in the composer.
}

function mimeForRecorder() {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  for (const t of types) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t)) return t;
  }
  return '';
}

function stopMicWave() {
  if (dictation.raf) cancelAnimationFrame(dictation.raf);
  dictation.raf = 0;
  dictation.analyser = null;
  dictation.waveLevels = null;
  try { dictation.audioCtx?.close(); } catch {}
  dictation.audioCtx = null;
  for (const bar of document.querySelectorAll('#mic-wave i')) {
    bar.style.height = '5px';
  }
}

function startMicWave(stream) {
  stopMicWave();
  const bars = [...document.querySelectorAll('#mic-wave i')];
  if (!bars.length) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    // Created after the permission prompt, so phones can hand it back suspended (flat bars)
    ctx.resume?.().catch(() => {});
    const src = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.6;
    src.connect(analyser);
    dictation.audioCtx = ctx;
    dictation.analyser = analyser;
    dictation.waveLevels = bars.map(() => 0);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const noiseFloor = 60; // ignore quiet room / hiss
    // Voice sits in ~100-3500 Hz: split only that range, lowest (loudest) bands in the middle
    const hzPerBin = ctx.sampleRate / analyser.fftSize;
    const n = bars.length;
    const edge = (k) => Math.max(1, Math.round((100 * (35 ** (k / n))) / hzPerBin));
    const tick = () => {
      if (!listening || !dictation.analyser) return;
      dictation.analyser.getByteFrequencyData(data);
      bars.forEach((bar, i) => {
        const mid = (n - 1) / 2;
        const band = Math.round(Math.abs(i - mid) * 2 - (i < mid ? 1 : 0)); // 0 = middle … n-1 = outer
        const start = edge(band);
        const end = Math.max(start + 1, edge(band + 1));
        let peak = 0;
        for (let k = start; k < end; k += 1) peak = Math.max(peak, data[k] || 0);
        const gated = Math.max(0, peak - noiseFloor) / (255 - noiseFloor);
        const prev = dictation.waveLevels[i] || 0;
        const next = prev + (gated - prev) * (gated > prev ? 0.5 : 0.18); // jump up fast, settle slowly
        dictation.waveLevels[i] = next;
        bar.style.height = `${(5 + next * 29).toFixed(1)}px`;
      });
      dictation.raf = requestAnimationFrame(tick);
    };
    tick();
  } catch {}
}

function setEnhanceStatus(text) {
  const el = $('enhance-status');
  if (el) el.textContent = text || 'Enhancing…';
}

function stopLiveRecognition() {
  try { recognition?.abort(); } catch {}
  try { recognition?.stop(); } catch {}
  recognition = null;
}

/** Fallback only (no MediaRecorder). Collect speech silently — never type live. */
function startSilentRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return;
  try {
    recognition = new SR();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.continuous = true;
    let lastErr = '';
    recognition.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      dictation.live = text.trim();
    };
    recognition.onerror = (e) => {
      lastErr = String(e?.error || '');
    };
    recognition.onend = () => {
      recognition = null;
      const fatal = /not-allowed|service-not-allowed|network|audio-capture/.test(lastErr);
      if (listening && !dictation.stopping && !fatal) {
        setTimeout(() => {
          if (listening && !dictation.stopping && !recognition) startSilentRecognition();
        }, 80);
      }
    };
    recognition.start();
  } catch {
    recognition = null;
  }
}

function joinPrompt(base, extra) {
  const a = String(base || '').replace(/\s+$/, '');
  const b = String(extra || '').trim();
  if (!b) return a;
  if (!a) return b;
  return `${a} ${b}`;
}

function releaseMicStream() {
  try { dictation.stream?.getTracks?.().forEach((t) => t.stop()); } catch {}
  dictation.stream = null;
}

function finishListeningUi() {
  listening = false;
  stopMicWave();
  $('composer')?.classList.remove('recording');
  syncActionButton();
}

function localPolishSpeech(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  s = s.replace(/\b(um+|uh+|erm+|you know|I guess)\b[,.]?\s*/gi, '');
  s = s.replace(
    /(?:^|[.!?]\s+|,?\s*)(?:[^.!?]{1,80}?)(?:,?\s*(?:wait,?\s*)?(?:no|actually)|,?\s*I mean|,?\s*scratch that|,?\s*or rather)\s+/gi,
    (m, offset) => (offset === 0 ? '' : m.match(/^[.!?]/) ? m[0] + ' ' : ''),
  );
  s = s.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
  if (s && /^[a-z]/.test(s)) s = s[0].toUpperCase() + s.slice(1);
  return s;
}

function applyDictationText(extra) {
  const input = $('input');
  if (!input) return;
  input.value = joinPrompt(dictation.base, extra);
  autoGrow();
  focusEl(input);
}

function stopRecorderToBlob(recorder) {
  return new Promise((resolve) => {
    const finish = (blob) => {
      clearTimeout(timer);
      resolve(blob || null);
    };
    if (!recorder || recorder.state === 'inactive') {
      finish(dictation.chunks.length
        ? new Blob(dictation.chunks, { type: recorder?.mimeType || 'audio/webm' })
        : null);
      return;
    }
    const timer = setTimeout(() => {
      try { recorder.onstop = null; } catch {}
      finish(dictation.chunks.length
        ? new Blob(dictation.chunks, { type: recorder.mimeType || 'audio/webm' })
        : null);
    }, 900);
    recorder.onerror = () => finish(null);
    recorder.onstop = () => {
      const type = recorder.mimeType || 'audio/webm';
      finish(dictation.chunks.length ? new Blob(dictation.chunks, { type }) : null);
    };
    try { recorder.requestData?.(); recorder.stop(); } catch { finish(null); }
  });
}

async function enhanceDictation(blob, draft) {
  const fd = new FormData();
  if (blob && blob.size > 400) {
    const ext = (blob.type || '').includes('mp4') ? 'm4a' : 'webm';
    fd.append('audio', blob, `speech.${ext}`);
  }
  if (draft) fd.append('draft', draft);
  if (!fd.has('audio') && !draft) return draft || '';
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 18000);
  try {
    const res = await fetch('/api/cursor-chats/transcribe', {
      method: 'POST',
      credentials: 'same-origin',
      body: fd,
      signal: ac.signal,
    });
    if (res.status === 401) { location.href = '/login'; throw new Error('auth'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText);
    return String(data.text || data.raw || draft || '').trim();
  } finally {
    clearTimeout(timer);
  }
}

async function stopDictation({ sendAfter = false } = {}) {
  if (dictation.stopping || !listening) return;
  dictation.stopping = true;
  listening = false;
  stopLiveRecognition();
  const recorder = dictation.recorder;
  dictation.recorder = null;
  finishListeningUi();
  setEnhanceStatus('Enhancing…');
  $('composer')?.classList.add('enhancing');
  const draft = String(dictation.live || '').trim();
  let text = '';
  try {
    const blob = await stopRecorderToBlob(recorder);
    if (blob || draft) {
      dictation.last = { blob, draft, base: dictation.base };
    }
    const tooShort = Date.now() - dictation.startedAt < 350;
    if (tooShort && !blob) {
      text = localPolishSpeech(draft) || draft;
      applyDictationText(text);
      setDictationRedo(!!dictation.last);
    } else {
      const polished = await enhanceDictation(blob, draft);
      text = polished || localPolishSpeech(draft) || draft;
      applyDictationText(text);
      setDictationRedo(!!dictation.last);
      if (!text) toast("Didn't catch any speech — try again");
    }
  } catch (err) {
    const fallback = localPolishSpeech(draft) || draft;
    text = fallback;
    if (fallback) {
      applyDictationText(fallback);
      setDictationRedo(true);
    } else if (err.message !== 'auth' && err.name !== 'AbortError') {
      toast(err.message || 'Could not enhance dictation');
    }
  } finally {
    releaseMicStream();
    dictation.chunks = [];
    dictation.live = '';
    dictation.stopping = false;
    $('composer')?.classList.remove('enhancing');
    setEnhanceStatus('Enhancing…');
    syncActionButton();
  }
  if (sendAfter && String(text || '').trim()) {
    await send();
  }
}

async function redoDictationEnhance() {
  const last = dictation.last;
  if (!last || dictation.stopping || listening) return;
  if ($('composer')?.classList.contains('enhancing')) return;
  dictation.base = last.base || '';
  $('composer')?.classList.add('enhancing');
  toast('Enhancing…');
  try {
    const polished = await enhanceDictation(last.blob, last.draft);
    applyDictationText(polished || last.draft || '');
    setDictationRedo(true);
  } catch (err) {
    if (last.draft) applyDictationText(last.draft);
    if (err.message !== 'auth' && err.name !== 'AbortError') {
      toast(err.message || 'Could not enhance dictation');
    }
  } finally {
    $('composer')?.classList.remove('enhancing');
  }
}

function dictationHttpsUrl() {
  const path = `${location.pathname}${location.search}${location.hash}`;
  if (location.hostname.endsWith('.ts.net')) {
    return `https://${location.hostname}:8443${path}`;
  }
  if (state.httpsOrigin) return `${state.httpsOrigin.replace(/\/$/, '')}${path}`;
  return '';
}

function showHttpsBanner() {
  const bar = $('https-banner');
  const link = $('https-banner-link');
  const url = dictationHttpsUrl();
  if (!bar) return;
  if (window.isSecureContext || !url) {
    bar.classList.remove('visible');
    return;
  }
  if (link) link.href = url;
  bar.classList.add('visible');
}

function ensureSecureDictation() {
  if (window.isSecureContext) return true;
  const url = dictationHttpsUrl();
  if (url) {
    toast('Mic needs HTTPS — opening Tailscale…');
    location.replace(url);
    return false;
  }
  toast('Microphone needs HTTPS. Open this page via Tailscale Serve :8443');
  return false;
}

async function startDictation() {
  if (!ensureSecureDictation()) return;
  setPromptExpanded(true);
  setDictationRedo(false);
  const input = $('input');
  dictation.base = input?.value || '';
  dictation.live = '';
  dictation.chunks = [];
  dictation.startedAt = Date.now();

  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Dictation is not supported in this browser'); return; }
    listening = true;
    $('composer')?.classList.add('recording');
    syncActionButton();
    startSilentRecognition();
    return;
  }

  try {
    dictation.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch {
    toast('Microphone permission denied');
    setDictationRedo(!!dictation.last);
    return;
  }

  const mime = mimeForRecorder();
  try {
    dictation.recorder = mime ? new MediaRecorder(dictation.stream, { mimeType: mime }) : new MediaRecorder(dictation.stream);
  } catch {
    releaseMicStream();
    toast('Could not start dictation');
    setDictationRedo(!!dictation.last);
    return;
  }
  dictation.recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) dictation.chunks.push(e.data);
  };
  dictation.recorder.start(200);
  listening = true; // before startMicWave: its first frame stops if we are not listening
  startMicWave(dictation.stream);
  $('composer')?.classList.add('recording');
  syncActionButton();
}

function toggleMic() {
  if (listening) {
    // Mic toggle while listening = cancel (keep text in box, don't send)
    stopDictation({ sendAfter: false });
    return;
  }
  startDictation();
}

function cancelDictation() {
  if (!listening || dictation.stopping) return;
  stopDictation({ sendAfter: false });
}

/* ── loading models + commands ────────────────────────────────────────────── */

// Embedded safety net: if the models API fails (server restart, network hiccup),
// the picker shows this instead of going blank. Mirrors the FreeLLM/OpenCode
// catalog minus disabled giants (>1.5T).
const OPENCODE_FALLBACK_MODELS = [
  { id: 'auto', label: 'Auto' },
  { id: 'opencode-go/glm-5.2', label: 'GLM-5.2', variants: ['high', 'max'], attachment: false },
  { id: 'opencode-go/minimax-m3', label: 'MiniMax M3', variants: ['none', 'thinking'], attachment: false },
  { id: 'opencode-go/mimo-v2.5', label: 'MiMo-V2.5', variants: null, attachment: true },
  { id: 'opencode-go/glm-5.3', label: 'GLM-5.3', variants: ['low', 'high', 'max'], attachment: false },
  { id: 'opencode-go/gpt-5.6-luna', label: 'GPT 5.6 Luna', variants: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], attachment: true },
  { id: 'opencode-go/grok-4.5', label: 'Grok 4.5', variants: ['low', 'medium', 'high'], attachment: true },
  { id: 'opencode-go/muse-spark-1.2-contributor', label: 'Muse Spark 1.2 Contributor', variants: ['minimal', 'low', 'medium', 'high', 'xhigh'], attachment: true },
  { id: 'opencode/ox-alpha-free', label: 'Ox Alpha Free', variants: ['low', 'high', 'max'], attachment: true },
  { id: 'opencode/big-pickle', label: 'Big Pickle', variants: null, attachment: false },
];

async function loadModels(force) {
  try {
    const prod = currentProductId();
    const data = await api(`/api/cursor-chats/models?product=${encodeURIComponent(prod)}${force ? '&refresh=1' : ''}`);
    state.models = data.models || [];
    if (!state.models.length) state.models = prod === 'opencode' ? OPENCODE_FALLBACK_MODELS.slice() : state.models;
    // The remembered model can be another tool's: that tool would refuse it.
    if (state.models.length && !state.models.some((m) => m.id === state.ui.model)) state.ui.model = defaultModelForProduct(prod);
    applyChatToChips();
  } catch (err) {
    if (currentProductId() === 'opencode') {
      state.models = OPENCODE_FALLBACK_MODELS.slice();
      applyChatToChips();
    }
    console.warn('[models] load failed:', err);
  }
}

async function loadCommands() {
  try {
    const product = encodeURIComponent(currentProductId());
    const data = await api(`/api/cursor-chats/commands?product=${product}`);
    state.commands = (data.commands && data.commands.length) ? data.commands : FALLBACK_COMMANDS;
  } catch {
    state.commands = FALLBACK_COMMANDS;
  }
}

function looksLikeAutofillEmail(prev, next) {
  const n = String(next || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n)) return false;
  return n.length - String(prev || '').length >= 6;
}

function neutralizeAutofill() {
  const ids = ['search', 'sheet-input', 'model-dd-input', 'input'];
  const wipe = (el) => {
    if (!el) return;
    if (looksLikeAutofillEmail('', el.value)) el.value = '';
  };
  for (const id of ids) wipe($(id));
  [60, 250, 800, 1600].forEach((ms) => {
    setTimeout(() => {
      for (const id of ids) wipe($(id));
    }, ms);
  });
}

/* ── wiring ───────────────────────────────────────────────────────────────── */

function wire() {
  $('send').addEventListener('click', onActionButtonClick);
  $('dict-cancel')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cancelDictation();
  });
  $('btn-attach')?.addEventListener('click', (e) => {
    e.preventDefault();
    pickComposerImage();
  });
  $('btn-more-opts')?.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    keepPromptOpen({ focus: false });
    openMoreComposerOpts($('btn-more-opts'));
  });
  $('image-input')?.addEventListener('change', (e) => {
    const files = e.target.files;
    addPendingImages(files, { assumeImage: true }).catch((err) => {
      toast(err?.message || 'Could not attach image');
    });
    e.target.value = '';
  });
  $('prompt-card')?.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  $('prompt-card')?.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files || [])].filter(looksLikeImage);
    if (!files.length) return;
    e.preventDefault();
    addPendingImages(files);
  });
  $('prompt-placeholder').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    setPromptExpanded(true);
  });
  $('prompt-card').addEventListener('click', (e) => {
    if (e.target.closest('button, a, textarea, label')) return;
    setPromptExpanded(true);
  });
  $('prompt-card').addEventListener('mousedown', (e) => {
    if (!promptExpanded) return;
    if (e.target === $('input') || e.target.closest('button, label')) return;
    e.preventDefault();
    focusEl($('input'));
  });
  $('new-chat').addEventListener('click', newChat);
  $('ask-ok')?.addEventListener('click', () => closeAsk(true));
  $('ask-cancel')?.addEventListener('click', () => closeAsk(false));
  $('ask-lock')?.addEventListener('click', (e) => {
    if (e.target === $('ask-lock')) closeAsk(false);
  });
  document.querySelector('.sudo-card')?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitSudo();
  });
  neutralizeAutofill();
  $('refresh-list').addEventListener('click', () => refreshList().then((ok) => { if (ok) toast('Refreshed'); }));
  $('chat-list').addEventListener('scroll', () => {
    const el = $('chat-list');
    if (!el || el.scrollHeight - el.scrollTop - el.clientHeight > 72) return;
    loadMoreChats();
  }, { passive: true });
  $('menu-btn').addEventListener('click', toggleSidebar);
  $('toggle-side').addEventListener('click', toggleSidebar);
  $('close-side').addEventListener('click', closeSidebar);
  wireSidebarSwipe();
  wireProductSwitch();
  wireMoreNav();
  $('sudo-decline')?.addEventListener('click', (e) => {
    e.preventDefault();
    declineSudo();
  });
  $('sudo-accept')?.addEventListener('click', (e) => {
    e.preventDefault();
    submitSudo();
  });
  $('sudo-lock')?.addEventListener('pointerdown', (e) => {
    if (e.target === $('sudo-lock')) declineSudo();
  });
  $('sudo-pass')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      submitSudo();
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      declineSudo();
    }
  });
  $('chat-menu-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    openActionsMenu($('chat-menu-btn').getBoundingClientRect());
  });
  $('msg-search-close')?.addEventListener('click', (e) => {
    e.preventDefault();
    closeMessageSearch();
  });
  $('msg-search-input')?.addEventListener('input', (e) => {
    renderMessageSearchResults(e.target.value);
  });
  $('msg-search-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeMessageSearch();
    }
  });
  agentTermApi = wireAgentTerminal({
    getCwd: () => state.chat?.cwd || state.ui.cwd || homeDir || '',
  });
  wireRightPanel();

  const wireChipMenu = (id, handler) => {
    const chip = $(id);
    if (!chip) return;
    const open = (e) => {
      e.preventDefault();
      e.stopPropagation();
      keepPromptOpen({ focus: false });
      handler(e);
    };
    // pointerdown is reliable; click often gets lost after composer layout shifts
    chip.addEventListener('pointerdown', open);
    chip.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
  };
  wireChipMenu('chip-mode', pickMode);
  wireChipMenu('chip-effort', pickEffort);
  wireChipMenu('chip-approval', pickApproval);
  wireChipMenu('chip-context', pickContext);
  wireBubbleTips();
  $('ctx-panel-close')?.addEventListener('click', (e) => {
    e.stopPropagation();
    closeContextPanel();
  });
  $('ctx-panel-compact')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!state.chatId) { toast('Start a chat first'); return; }
    closeContextPanel();
    await runSlash('/summary');
  });
  // Model dropdown + cwd sheet
  wireChipMenu('chip-model', pickModel);
  wireChipMenu('chip-cwd', pickCwd);
  $('sheet-close').addEventListener('click', () => closeSheet({ refocus: true }));
  $('overlay').addEventListener('click', () => {
    closeSidebar();
    closeSheet({ refocus: false });
    closeMenu();
    closeModelDropdown();
    closeCwdDropdown();
    closeProductMenu({ force: true });
    closeRightPanel();
    schedulePromptCollapse(60);
  });
  $('sheet-input').addEventListener('input', (e) => renderSheetItems(e.target.value));
  $('model-dd-input')?.addEventListener('input', (e) => {
    modelDd.query = e.target.value;
    renderModelDropdown();
    placeModelDropdown();
  });
  $('model-dd-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!modelDd.visible.length) return;
      modelDd.selected = (modelDd.selected + 1) % modelDd.visible.length;
      highlightModelDropdown({ scroll: true });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!modelDd.visible.length) return;
      modelDd.selected = (modelDd.selected - 1 + modelDd.visible.length) % modelDd.visible.length;
      highlightModelDropdown({ scroll: true });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = modelDd.visible[modelDd.selected];
      if (it) selectModelFamily(it);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeModelDropdown();
    }
  });

  $('cwd-dd-input')?.addEventListener('input', (e) => {
    cwdDd.query = e.target.value;
    renderCwdDropdown();
    placeCwdDropdown();
  });
  $('cwd-dd-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!cwdDd.visible.length) return;
      cwdDd.selected = (cwdDd.selected + 1) % cwdDd.visible.length;
      highlightCwdDropdown();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!cwdDd.visible.length) return;
      cwdDd.selected = (cwdDd.selected - 1 + cwdDd.visible.length) % cwdDd.visible.length;
      highlightCwdDropdown();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = cwdDd.visible[cwdDd.selected];
      if (it) {
        closeCwdDropdown();
        patchChat({ cwd: it.id });
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeCwdDropdown();
    }
  });

  $('search').addEventListener('focus', () => $('search').removeAttribute('readonly'));
  let searchPrev = '';
  $('search').addEventListener('input', (e) => {
    const v = e.target.value;
    if (looksLikeAutofillEmail(searchPrev, v)) {
      e.target.value = '';
      searchPrev = '';
      state.search = '';
      chatListShown = CHAT_LIST_INITIAL;
      renderChatList();
      return;
    }
    searchPrev = v;
    state.search = v;
    chatListShown = CHAT_LIST_INITIAL;
    renderChatList();
  });

  const input = $('input');
  input.addEventListener('focus', () => {
    setPromptExpanded(true);
    lockViewportAroundKeyboard();
  });
  input.addEventListener('blur', () => {
    keyboardLockFrames = 0;
    requestAnimationFrame(syncAppHeight);
    persistComposerState();
  });
  input.addEventListener('input', () => {
    autoGrow();
    updatePop();
    syncActionButton();
    queueDraftSave();
    sentHistoryIdx = -1;
    sentHistoryDraft = '';
  });
  input.addEventListener('paste', (e) => {
    const fromItems = [...(e.clipboardData?.items || [])]
      .filter((it) => it.kind === 'file' && looksLikeImage({ type: it.type, name: 'paste' }))
      .map((it) => it.getAsFile())
      .filter(Boolean);
    const fromFiles = [...(e.clipboardData?.files || [])].filter(looksLikeImage);
    const seen = new Set();
    const files = [];
    for (const f of [...fromFiles, ...fromItems]) {
      const key = `${f.name}:${f.size}:${f.lastModified}`;
      if (seen.has(key)) continue;
      seen.add(key);
      files.push(f);
    }
    if (!files.length) return;
    e.preventDefault();
    const extraText = String(e.clipboardData?.getData('text/plain') || '');
    if (extraText) {
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? start;
      input.setRangeText(extraText, start, end, 'end');
      autoGrow();
      syncActionButton();
    }
    addPendingImages(files);
  });
  input.addEventListener('keydown', (e) => {
    if (state.pop.open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); movePop(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); movePop(-1); return; }
      if (e.key === 'Tab' || e.key === 'Enter') {
        if (state.pop.items.length) {
          e.preventDefault();
          acceptPop();
          return;
        }
        if (e.key === 'Tab') { e.preventDefault(); return; }
        closePop();
      }
      if (e.key === 'Escape') { e.preventDefault(); closePop(); return; }
    }
    if (!isMobile() && !state.pop.open && sentHistory.length) {
      if (e.key === 'ArrowUp') {
        const atTop = (input.selectionStart ?? 0) === 0 && (input.selectionEnd ?? 0) === 0;
        if (atTop || sentHistoryIdx >= 0) {
          e.preventDefault();
          if (sentHistoryIdx < 0) { sentHistoryDraft = input.value; sentHistoryIdx = sentHistory.length; }
          if (sentHistoryIdx > 0) {
            sentHistoryIdx -= 1;
            input.value = sentHistory[sentHistoryIdx];
            input.setSelectionRange(0, 0);
            autoGrow();
            syncActionButton();
          }
          return;
        }
      }
      if (e.key === 'ArrowDown') {
        if (sentHistoryIdx >= 0) {
          e.preventDefault();
          sentHistoryIdx += 1;
          if (sentHistoryIdx >= sentHistory.length) {
            sentHistoryIdx = -1;
            input.value = sentHistoryDraft;
            sentHistoryDraft = '';
          } else {
            input.value = sentHistory[sentHistoryIdx];
          }
          const len = input.value.length;
          input.setSelectionRange(len, len);
          autoGrow();
          syncActionButton();
          return;
        }
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !isMobile()) {
      e.preventDefault();
      if (imagesUploading || sendInFlight) return;
      send();
    }
    if (e.key === 'Escape' && !input.value.trim() && !pendingImages.length && !listening) {
      setPromptExpanded(false, { focus: false });
    }
  });
  input.addEventListener('blur', () => {
    setTimeout(() => closePop(), 120);
    schedulePromptCollapse(180);
  });

  $('composer').addEventListener('focusout', (e) => {
    if ($('composer').contains(e.relatedTarget)) return;
    if ($('sheet')?.contains(e.relatedTarget)) {
      keepPromptOpen({ focus: false });
      return;
    }
    if ($('model-dd')?.contains(e.relatedTarget) || $('model-dd')?.classList.contains('open')) {
      keepPromptOpen({ focus: false });
      return;
    }
    if ($('cwd-dd')?.contains(e.relatedTarget) || $('cwd-dd')?.classList.contains('open')) {
      keepPromptOpen({ focus: false });
      return;
    }
    if ($('menu')?.contains(e.relatedTarget) || menuIsVisible()) {
      keepPromptOpen({ focus: false });
      return;
    }
    schedulePromptCollapse(180);
  });

  document.addEventListener('pointerdown', (e) => {
    if (Date.now() < menuIgnoreCloseUntil) return;
    const panel = $('ctx-panel');
    if (panel?.classList.contains('open')) {
      if (!panel.contains(e.target) && !panel._anchor?.contains?.(e.target)) {
        closeContextPanel();
      }
    }
    const dd = $('model-dd');
    if (dd?.classList.contains('open')) {
      if (!dd.contains(e.target) && !dd._anchor?.contains?.(e.target)) {
        closeModelDropdown();
      }
    }
    const cwdDdEl = $('cwd-dd');
    if (cwdDdEl?.classList.contains('open')) {
      if (!cwdDdEl.contains(e.target) && !cwdDdEl._anchor?.contains?.(e.target)) {
        closeCwdDropdown();
      }
    }
    const productDd = $('product-dd');
    if (productMenuIsOpen()) {
      if (!productDd?.contains(e.target) && !$('product-switch')?.contains(e.target)) {
        closeProductMenu({ force: true });
      }
    }
    if (!menuIsVisible()) return;
    if (isMenuEventTarget(e.target)) return;
    closeMenu();
  }, true);

  document.addEventListener('mousedown', (e) => {
    if (!promptExpanded) return;
    if (e.target.closest?.('#composer, #sheet, #pop, #menu, #overlay, #model-dd, #cwd-dd, #sudo-lock')) return;
    // Outside click — collapse if empty
    schedulePromptCollapse(40);
  });

  $('messages').addEventListener('wheel', (e) => {
    if (e.deltaY < 0) releaseStick();
  }, { passive: true });
  $('messages').addEventListener('touchstart', (e) => {
    $('messages')._touchY = e.touches[0]?.clientY || 0;
  }, { passive: true });
  $('messages').addEventListener('touchmove', (e) => {
    const y = e.touches[0]?.clientY || 0;
    const prev = $('messages')._touchY || y;
    if (y - prev > 6) releaseStick();
    $('messages')._touchY = y;
  }, { passive: true });
  $('messages').addEventListener('scroll', () => {
    if (Date.now() < unstickUntil) stickToBottom = false;
    else if (stickToBottom) stickToBottom = atBottom(48) || latestMessageInView();
    else stickToBottom = atBottom(28);
    updateJump();
  }, { passive: true });
  $('jump').addEventListener('click', () => { stickToBottom = true; scrollToBottom(true); updateJump(); });

  document.addEventListener('click', (e) => {
    const previewBtn = e.target.closest?.('[data-preview-code]');
    if (previewBtn) {
      e.preventDefault();
      buildPreviewFromThread({ force: true });
      openRightPanel('preview');
      return;
    }
    const copyBtn = e.target.closest?.('[data-copy-code]');
    if (copyBtn) {
      const code = copyBtn.closest('.code-wrap')?.querySelector('code');
      if (code) copyText(code.textContent || '', copyBtn);
    }
  });

  document.addEventListener('keydown', (e) => {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      focusEl(input);
      if (!input.value.startsWith('/')) input.value = '/';
      autoGrow();
      updatePop();
      return;
    }
    if (meta && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); return; }
    if (meta && e.key.toLowerCase() === 'f') { e.preventDefault(); openSidebar(); $('search').focus(); return; }
    if (e.key === 'Escape') {
      if ($('msg-search')?.classList.contains('open')) { closeMessageSearch(); return; }
      if (listening) { cancelDictation(); return; }
      if ($('ask-lock')?.classList.contains('open')) { closeAsk(false); return; }
      if ($('sudo-lock')?.classList.contains('open')) { declineSudo(); return; }
      if (isRightPanelOpen()) { closeRightPanel(); return; }
      if (state.sheet.open) { closeSheet(); return; }
      if ($('model-dd')?.classList.contains('open')) { closeModelDropdown(); return; }
      if ($('cwd-dd')?.classList.contains('open')) { closeCwdDropdown(); return; }
      if ($('ctx-panel')?.classList.contains('open')) { closeContextPanel(); return; }
      if (menuIsVisible()) { closeMenu(); return; }
      if (productMenuIsOpen()) { closeProductMenu({ force: true }); return; }
      if (state.pop.open) { closePop(); return; }
      if (sidebarIsOpen()) { closeSidebar(); return; }
    }
  });

  window.addEventListener('resize', () => {
    syncAppHeight();
    pinDocumentScroll();
    autoGrow();
    updateJump();
    placeFloatingUi();
    const nowMobile = isMobile();
    if (nowMobile !== sidebarWasMobile) {
      sidebarWasMobile = nowMobile;
      applySidebarLayout({ boot: nowMobile });
    } else if (!nowMobile) {
      applySidebarLayout();
    }
  });
  if (window.visualViewport) {
    const onVv = () => {
      syncAppHeight();
      pinDocumentScroll();
      autoGrow();
      updateJump();
      placeFloatingUi();
    };
    window.visualViewport.addEventListener('resize', onVv);
    window.visualViewport.addEventListener('scroll', onVv);
  }
  window.addEventListener('scroll', () => pinDocumentScroll(), { passive: true });
  enableOverlayKeyboard();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushUiSync();
    else scheduleResume();
  });
  window.addEventListener('pageshow', (e) => {
    if (document.hidden) return;
    // bfcache restore: the page was frozen mid-stream, so the SSE fetch's
    // finally never ran — activeStreams / resumeInFlight / sendInFlight are
    // stale and would block reattach.  Clear them and force a fresh resume.
    if (e.persisted) {
      activeStreams.clear();
      resumeInFlight = false;
      sendInFlight = false;
      uiSyncInFlight = false;
      uiSyncQueued = false;
      clearTimeout(resumeTimer);
      resumeTimer = null;
    }
    scheduleResume();
  });
  window.addEventListener('focus', () => { if (!document.hidden) scheduleResume(); });
  window.addEventListener('online', () => scheduleResume());
  syncAppHeight();
  window.addEventListener('pagehide', flushUiSync);

  // Remote UI state + running indicators
  setInterval(() => {
    if (document.hidden) return;
    refreshList({ quiet: true });
  }, 20000);
}

/* ── sudo / lock overlay ──────────────────────────────────────────────────── */

let sudoAutoOffered = false;
const sudoGate = { open: false, action: 'validate', busy: false };

function looksLikeSudoPrompt(text) {
  return /password is required|a terminal is required to read the password|sudo:.*password|sorry, try again/i.test(String(text || ''));
}

function queueSudoPrompt() {
  if (sudoGate.open || sudoAutoOffered) return;
  sudoAutoOffered = true;
  setTimeout(() => {
    if (!sudoGate.open) {
      openSudoLock('A command needs your administrator password.');
    }
  }, 200);
}

function openSudoLock(reason, action = 'validate') {
  const lock = $('sudo-lock');
  if (!lock) return;
  sudoGate.open = true;
  sudoGate.action = action || 'validate';
  sudoGate.busy = false;
  const reasonEl = $('sudo-reason');
  if (reasonEl) reasonEl.textContent = reason || 'This action needs your password.';
  const pass = $('sudo-pass');
  if (pass) pass.value = '';
  $('sudo-accept')?.removeAttribute('disabled');
  $('sudo-decline')?.removeAttribute('disabled');
  lock.classList.add('open');
  lock.setAttribute('aria-hidden', 'false');
  setTimeout(() => pass?.focus(), 40);
}

function closeSudoLock() {
  const lock = $('sudo-lock');
  if (!lock) return;
  sudoGate.open = false;
  sudoGate.busy = false;
  const pass = $('sudo-pass');
  if (pass) pass.value = '';
  lock.classList.remove('open');
  lock.setAttribute('aria-hidden', 'true');
}

function declineSudo() {
  if (sudoGate.busy) return;
  closeSudoLock();
  toast('Declined');
}

async function submitSudo() {
  if (sudoGate.busy) return;
  const pass = $('sudo-pass');
  const password = String(pass?.value || '');
  if (!password) {
    pass?.focus();
    return;
  }
  sudoGate.busy = true;
  $('sudo-accept')?.setAttribute('disabled', 'true');
  $('sudo-decline')?.setAttribute('disabled', 'true');
  try {
    const data = await api('/api/cursor-chats/sudo', {
      method: 'POST',
      body: JSON.stringify({ password, action: sudoGate.action || 'validate' }),
    });
    closeSudoLock();
    if (data?.restarting) toast('Restarting…');
    else toast('Unlocked. Ask the agent to retry.');
  } catch (err) {
    sudoGate.busy = false;
    $('sudo-accept')?.removeAttribute('disabled');
    $('sudo-decline')?.removeAttribute('disabled');
    const card = document.querySelector('.sudo-card');
    card?.classList.remove('shake');
    void card?.offsetWidth;
    card?.classList.add('shake');
    if (pass) {
      pass.value = '';
      pass.focus();
    }
    toast(err.message === 'auth' ? 'Sign in required' : (err.message || 'Incorrect password'));
  }
}

/* ── Agent-done notifications (PWA web push + desktop SSE) ─────────────────── */

const APP_NOTIFY_DELAY_MS = 4000;
const IS_DESKTOP_APP = /Electron/i.test(navigator.userAgent);
const agentPush = { enabled: false };
let agentPushEventSource = null;
let deferredAgentInstall = null;

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function isStandalonePwa() {
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true
    || /(?:^|[?&])source=pwa(?:&|$)/.test(location.search);
}

function isLookingAtAgentsApp() {
  if (document.hidden) return false;
  try {
    if (!/cursor-agents/.test(location.pathname || '')) return false;
  } catch {
    return false;
  }
  if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
  return true;
}

function showAgentFinishedToast(data) {
  if (!data?.title || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  try {
    const n = new Notification(data.title, {
      body: data.body || '',
      icon: '/cursor-agents-192.png',
      tag: `cursor-${data.messageId || data.chatId || 'agent'}`,
    });
    n.onclick = () => {
      try { window.focus(); } catch {}
      const chatId = data.chatId;
      if (chatId) openChat(chatId).catch(() => {});
      else if (data.url) location.href = data.url;
    };
  } catch {}
}

function scheduleAgentFinishedNotice(data) {
  if (!data || data.type !== 'cursor-agent-done') return;
  setTimeout(() => {
    if (isLookingAtAgentsApp()) return;
    showAgentFinishedToast(data);
  }, APP_NOTIFY_DELAY_MS);
}

function startAgentPushStream() {
  if (!IS_DESKTOP_APP || agentPushEventSource) return;
  try {
    const es = new EventSource('/api/dash-push/stream');
    agentPushEventSource = es;
    es.onmessage = (ev) => {
      let data = {};
      try { data = JSON.parse(ev.data || '{}'); } catch { return; }
      if (data.type === 'connected') return;
      scheduleAgentFinishedNotice(data);
    };
  } catch {}
}

async function ensureAgentServiceWorker() {
  if (!('serviceWorker' in navigator)) throw new Error('Use Chrome to install and get notifications');
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  await navigator.serviceWorker.ready;
  return (await navigator.serviceWorker.getRegistration()) || reg;
}

async function tagAgentPushSubscription(reg) {
  if (!reg?.pushManager) return false;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;
  const subRes = await fetch('/api/dash-push/subscribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: sub.toJSON(), app: 'cursor-agents' }),
  });
  return subRes.ok;
}

async function setAgentNotifyPref(enabled) {
  const res = await fetch('/api/dash-push/agent-notify', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: !!enabled }),
  });
  if (!res.ok) throw new Error('Could not save notify preference');
  agentPush.enabled = !!enabled;
  return agentPush.enabled;
}

async function refreshAgentPushStatus() {
  agentPush.enabled = false;
  try {
    const agent = await fetch('/api/dash-push/agent-notify', { credentials: 'same-origin' });
    if (agent.ok) agentPush.enabled = !!(await agent.json()).enabled;
  } catch {
    agentPush.enabled = false;
  }
  if (IS_DESKTOP_APP && agentPush.enabled) startAgentPushStream();
  return agentPush.enabled;
}

async function enableAgentNotifications() {
  try {
    if (IS_DESKTOP_APP) {
      let permission = Notification.permission;
      if (permission !== 'granted') permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Allow notifications for Maximus in Windows settings');
      await setAgentNotifyPref(true);
      startAgentPushStream();
      toast('Notifications on — you’ll get a ping 4s after an agent finishes if you leave the app');
      return;
    }
    if (!window.isSecureContext) {
      throw new Error('Notifications need the Tailscale HTTPS URL (:8443)');
    }
    const reg = await ensureAgentServiceWorker();
    let permission = Notification.permission;
    if (permission !== 'granted') permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error(`Allow notifications for ${APP_NAME} in Chrome settings`);

    const keyRes = await fetch('/api/dash-push/vapid-key', { credentials: 'same-origin' });
    if (keyRes.status === 401) throw new Error('Sign in first');
    if (!keyRes.ok) throw new Error('Could not load push key');
    const { publicKey } = await keyRes.json();
    if (!publicKey) throw new Error('Push key missing on server');

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
    const tagged = await tagAgentPushSubscription(reg);
    if (!tagged) throw new Error('Could not save this device for notifications');
    await setAgentNotifyPref(true);

    try {
      await reg.showNotification(`${APP_NAME} notifications on`, {
        body: 'You’ll get a ping 4 seconds after an agent finishes if you leave the app.',
        icon: '/cursor-agents-192.png',
        tag: 'cursor-push-test',
        data: { url: '/cursor-agents' },
      });
    } catch {}
    toast('Notifications on');
  } catch (err) {
    toast(err.message || 'Could not enable notifications');
  }
}

function showAppUpdateBanner() {
  const bar = $('app-update-banner');
  if (!bar || window.__maximusUpdateBanner) return; // update-banner.js covers it
  bar.hidden = false;
  bar.classList.add('show');
  document.body.classList.add('update-ready');
}

function showAppInstallBanner() {
  const bar = $('app-install-banner');
  if (!bar) return;
  bar.hidden = false;
  bar.classList.add('show');
}

async function promptAgentInstall() {
  if (!deferredAgentInstall) {
    location.href = '/install-cursor-agents';
    return;
  }
  const ev = deferredAgentInstall;
  deferredAgentInstall = null;
  ev.prompt();
  const choice = await ev.userChoice.catch(() => ({ outcome: 'dismissed' }));
  $('app-install-banner')?.classList.remove('show');
  if (choice?.outcome === 'accepted') toast('Installed. Open Max Agents from your home screen.');
}

function watchAgentInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredAgentInstall = e;
    if (!isStandalonePwa() && isMobile()) showAppInstallBanner();
  });
  $('app-install-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    promptAgentInstall();
  });
}

function watchAgentServiceWorker(reg) {
  if (!reg) return;
  let prompted = false;
  const hadController = !!navigator.serviceWorker.controller;
  const promptUpdate = () => {
    if (prompted) return;
    if (!navigator.serviceWorker.controller) return;
    prompted = true;
    showAppUpdateBanner();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (sessionStorage.getItem('ca-sw-reload') === '1') {
      sessionStorage.removeItem('ca-sw-reload');
      location.reload();
      return;
    }
    if (!hadController) return;
    promptUpdate();
  });

  if (reg.waiting && hadController) promptUpdate();
  reg.addEventListener('updatefound', () => {
    const inst = reg.installing;
    if (!inst) return;
    inst.addEventListener('statechange', () => {
      if (inst.state === 'installed' && hadController) promptUpdate();
    });
  });

  $('app-update-btn')?.addEventListener('click', () => {
    sessionStorage.setItem('ca-sw-reload', '1');
    if (reg.waiting) {
      try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch {}
    } else {
      location.reload();
    }
  });

  const poke = () => { reg.update().catch(() => {}); };
  poke();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poke(); });
  setInterval(poke, 15 * 60 * 1000);
}

/* ── boot ─────────────────────────────────────────────────────────────────── */

async function boot() {
  const skipTheater = !!new URLSearchParams(location.search).get('chat');
  BOOT.theater = !skipTheater && !isMobile() && !isStandalonePwa();

  try {
    const cached = JSON.parse(localStorage.getItem('cursorAgentsUi') || 'null');
    if (cached) {
      state.ui = { ...state.ui, ...cached };
      state.ui.effort = normalizeEffort(state.ui.effort);
      if (cached.approvalMode) {
        syncApprovalFlags(cached.approvalMode);
      } else {
        // Old builds defaulted runEverything=true — don't inherit that as YOLO forever
        syncApprovalFlags('auto-review');
      }
      state.ui.pinnedModels = pinnedModelStems();
      hydratePendingFromUi();
    }
  } catch {}

  let urlProduct = null;
  try {
    urlProduct = new URLSearchParams(location.search).get('product');
    if (urlProduct && PRODUCTS.some((p) => p.id === urlProduct)) {
      state.ui.product = urlProduct;
    } else {
      urlProduct = null;
    }
  } catch {}

  // Hydrate last product from server so close → reopen (even in new tab/app) restores OpenCode
  try {
    const remote = await api('/api/cursor-chats/ui-state').catch(() => null);
    if (remote) {
      try { mergeRemoteUi(remote); } catch {}
      if (!urlProduct && remote.product) {
        const norm = String(remote.product || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
        const valid = PRODUCTS.some((p) => p.id === norm);
        if (valid && norm !== state.ui.product) state.ui.product = norm;
      }
    }
    if (urlProduct) {
      // URL explicitly chosen — wins over remote/local and must persist for next launch without ?product=
      state.ui.product = urlProduct;
      queueUiSync({ product: urlProduct });
    }
  } catch {}
  // Keep URL in sync so refresh/bookmark preserves the actual product
  try {
    const cur = currentProductId();
    const url = new URL(location.href);
    if (url.searchParams.get('product') !== cur) {
      url.searchParams.set('product', cur);
      history.replaceState(null, '', url);
    }
  } catch {}

  wire();
  neutralizeAutofill();
  hydratePendingFromUi();
  applyDraftFromUi({ force: true });
  autoGrow();
  watchAgentInstallPrompt();
  if (IS_DESKTOP_APP) startAgentPushStream();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => watchAgentServiceWorker(reg))
      .catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      const chatId = e.data?.chatId;
      if (e.data?.type === 'open-chat' && chatId) openChat(chatId).catch(() => {});
    });
  }
  refreshAgentPushStatus().then(() => {
    if (isStandalonePwa() && !agentPush.enabled && typeof Notification !== 'undefined' && Notification.permission !== 'denied') {
      toast('More → Enable notifications to get a ping when an agent finishes');
    }
  }).catch(() => {});

  if (BOOT.theater) {
    document.body.classList.add('booting', 'boot-stage-0');
    $('search')?.setAttribute('readonly', 'true');
  } else {
    document.body.classList.add('boot-done');
  }

  try {
    const st = await fetch('/api/auth/status', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({}));
    if (st?.httpsOrigin) state.httpsOrigin = st.httpsOrigin;
  } catch {}
  showHttpsBanner();

  applySidebarLayout({ boot: true });

  applyChatToChips();
  renderThread();

  if (BOOT.theater) {
    setTimeout(() => {
      setBootStage(1);
      syncHeroBackground();
    }, BOOT.chromeDelayMs);
  }

  const listPromise = refreshList({ quiet: true, skipRender: BOOT.theater });
  loadCommands();
  loadModels();

  if (BOOT.theater) {
    setTimeout(async () => {
      try { await listPromise; } catch {}
      setBootStage(2);
      renderChatList();
    }, BOOT.sidebarDelayMs);
  }

  try {
    const ws = await api('/api/cursor-chats/workspaces');
    homeDir = ws.home || '';
    state.workspaces = ws.workspaces || [];
  } catch {}

  await listPromise;
  applyChatToChips();
  if (!BOOT.theater) renderChatList();

  const fromUrl = new URLSearchParams(location.search).get('chat');
  let target = fromUrl || null;
  const listed = target ? (state.chats || []).find((c) => c.id === target) : null;
  if (listed && isBlankListEntry(listed)) target = null;

  if (target) {
    if (BOOT.theater) {
      document.body.classList.remove('booting');
      document.body.classList.add('boot-done');
      $('search')?.removeAttribute('readonly');
    }
    await openChat(target);
  } else {
    try {
      const url = new URL(location.href);
      if (url.searchParams.has('chat')) {
        url.searchParams.delete('chat');
        history.replaceState(null, '', url);
      }
    } catch {}
    state.chatId = null;
    state.chat = null;
    state.messages = [];
    queueUiSync({ activeChatId: null });
    applyChatToChips();
    renderThread({ immediate: true });
    applyDraftFromUi({ force: true });
  }

  applySidebarLayout({ boot: true });

  syncActionButton();

  for (const id of pendingByChat.keys()) schedulePendingDrain(id);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) persistComposerState({ immediate: true });
    else {
      pullRemoteUi();
      for (const id of pendingByChat.keys()) schedulePendingDrain(id);
    }
  });
  window.addEventListener('pagehide', () => { try { persistComposerState({ immediate: true }); } catch {} });
  window.addEventListener('beforeunload', () => { try { if (uiSyncTimer) flushUiSync(); } catch {} });
  setInterval(pullRemoteUi, 5000);
}

boot().catch((err) => {
  console.error(err);
  document.body.classList.remove('booting');
  document.body.classList.add('boot-done');
  $('search')?.removeAttribute('readonly');
  toast(err?.message || 'Max Agents failed to load — refresh and try again');
});
