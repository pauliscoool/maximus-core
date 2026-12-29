import { WebSocketServer } from 'ws';
import os from 'os';
import fs from 'fs';
import { exec, spawn } from 'child_process';
import { promisify } from 'util';
import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import net from 'net';
import {
  IS_WINDOWS,
  dataDir,
  defaultShell,
  termPortFile,
  termSocketPath,
  terminalSandboxEnv,
  userHome,
} from './platform.js';
import { claudeStatus } from './claude-status.js';

const execAsync = promisify(exec);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── Terminal scrollback persistence (SQLite) ──────────────────────────────────
const cacheDb = new Database(path.join(dataDir(), 'chats.db'));
cacheDb.pragma('journal_mode = WAL');
cacheDb.pragma('synchronous = NORMAL');
cacheDb.exec(`
  CREATE TABLE IF NOT EXISTS terminal_cache (
    term_id   TEXT PRIMARY KEY,
    label     TEXT NOT NULL DEFAULT '',
    scrollback TEXT NOT NULL DEFAULT '',
    last_used INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS terminal_ui_state (
    id        INTEGER PRIMARY KEY CHECK (id = 1),
    payload   TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );
`);

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const TERM_DONE_IDLE_MS = 10000;
const TERM_DONE_MIN_BUSY_MS = 2500;

/** Optional callback: ({ termId, label, reason }) => void */
let terminalDoneNotifier = null;
export function setTerminalDoneNotifier(fn) {
  terminalDoneNotifier = typeof fn === 'function' ? fn : null;
}

function armTerminalDoneWatch(sessionObj, termId) {
  if (!sessionObj) return;
  const now = Date.now();
  sessionObj.lastOutputAt = now;
  if (!sessionObj.busySince) sessionObj.busySince = now;
  if (now - sessionObj.busySince >= TERM_DONE_MIN_BUSY_MS) {
    sessionObj.notifyArmed = true;
  }
  if (sessionObj.idleTimer) clearTimeout(sessionObj.idleTimer);
  sessionObj.idleTimer = setTimeout(() => {
    if (!sessionObj.notifyArmed || !terminalDoneNotifier) return;
    sessionObj.notifyArmed = false;
    sessionObj.busySince = null;
    try {
      terminalDoneNotifier({
        termId,
        label: sessionObj.label || termId,
        reason: 'idle',
      });
    } catch (err) {
      console.warn('[term-done-notify]', err.message || err);
    }
  }, TERM_DONE_IDLE_MS);
}

function noteTerminalUserInput(sessionObj) {
  if (!sessionObj) return;
  // Fresh work starting — wait for output + idle again before notifying
  sessionObj.busySince = Date.now();
  sessionObj.notifyArmed = false;
  if (sessionObj.idleTimer) {
    clearTimeout(sessionObj.idleTimer);
    sessionObj.idleTimer = null;
  }
}

const DEFAULT_UI_STATE = {
  groups: {},
  layout: [],
  pinned: false,
  activeTerminal: null,
  order: [],
  labels: {},
  updatedAt: 0,
};

/** Shared across devices: tab groups, layout, pin, active tab, custom labels. */
export function getTerminalUiState() {
  try {
    const row = cacheDb.prepare('SELECT payload, updated_at FROM terminal_ui_state WHERE id=1').get();
    if (!row?.payload) return { ...DEFAULT_UI_STATE };
    const parsed = JSON.parse(row.payload);
    return {
      ...DEFAULT_UI_STATE,
      ...parsed,
      groups: parsed.groups && typeof parsed.groups === 'object' ? parsed.groups : {},
      layout: Array.isArray(parsed.layout) ? parsed.layout : [],
      order: Array.isArray(parsed.order) ? parsed.order : [],
      labels: parsed.labels && typeof parsed.labels === 'object' ? parsed.labels : {},
      pinned: !!parsed.pinned,
      activeTerminal: parsed.activeTerminal || null,
      updatedAt: row.updated_at || parsed.updatedAt || 0,
    };
  } catch {
    return { ...DEFAULT_UI_STATE };
  }
}

export function saveTerminalUiState(incoming = {}) {
  const prev = getTerminalUiState();
  const next = {
    groups: incoming.groups && typeof incoming.groups === 'object' ? incoming.groups : prev.groups,
    layout: Array.isArray(incoming.layout) ? incoming.layout : prev.layout,
    pinned: typeof incoming.pinned === 'boolean' ? incoming.pinned : prev.pinned,
    activeTerminal: incoming.activeTerminal !== undefined ? incoming.activeTerminal : prev.activeTerminal,
    order: Array.isArray(incoming.order) ? incoming.order : prev.order,
    labels: incoming.labels && typeof incoming.labels === 'object' ? incoming.labels : prev.labels,
    updatedAt: Date.now(),
  };
  // Deduplicate termIds inside groups
  for (const g of Object.values(next.groups || {})) {
    if (!g || !Array.isArray(g.termIds)) continue;
    const seen = new Set();
    g.termIds = g.termIds.filter(id => {
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  // Deduplicate layout: a term in a group must not also appear as a loose tab
  const grouped = new Set();
  for (const g of Object.values(next.groups || {})) {
    for (const id of g.termIds || []) grouped.add(id);
  }
  const seenLayout = new Set();
  next.layout = (next.layout || []).filter(item => {
    if (!item || !item.type || !item.id) return false;
    if (item.type === 'term' && grouped.has(item.id)) return false;
    if (item.type === 'group' && !next.groups[item.id]) return false;
    const key = `${item.type}:${item.id}`;
    if (seenLayout.has(key)) return false;
    seenLayout.add(key);
    return true;
  });
  // Prune ghosts: order/active/labels must not reference ids absent from groups+layout.
  const known = new Set(grouped);
  for (const item of next.layout || []) {
    if (item && item.type === 'term' && item.id) known.add(item.id);
  }
  if (Array.isArray(next.order)) next.order = next.order.filter(id => known.has(id));
  if (next.activeTerminal && !known.has(next.activeTerminal)) next.activeTerminal = null;
  if (next.labels && typeof next.labels === 'object') {
    for (const id of Object.keys(next.labels)) {
      if (!known.has(id)) delete next.labels[id];
    }
  }
  for (const g of Object.values(next.groups || {})) {
    if (g && g.lastActiveTermId && !((g.termIds || []).includes(g.lastActiveTermId))) {
      g.lastActiveTermId = null;
    }
  }
  cacheDb.prepare(`
    INSERT INTO terminal_ui_state (id, payload, updated_at)
    VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at
  `).run(JSON.stringify(next), next.updatedAt);
  return next;
}

function dbSave(termId, label, scrollback, lastUsed) {
  cacheDb.prepare(`
    INSERT INTO terminal_cache (term_id, label, scrollback, last_used)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(term_id) DO UPDATE SET
      label=excluded.label,
      scrollback=excluded.scrollback,
      last_used=excluded.last_used
  `).run(termId, label, capScrollbackString(scrollback), lastUsed);
}

function dbLoad(termId) {
  return cacheDb.prepare('SELECT * FROM terminal_cache WHERE term_id=?').get(termId);
}

function dbPruneStale() {
  const cutoff = Date.now() - SESSION_TTL_MS;
  const del = cacheDb.prepare('DELETE FROM terminal_cache WHERE term_id=?');
  for (const row of dbListAll()) {
    // A terminal that is still running keeps its row, or a restart would lose its name.
    if (row.last_used < cutoff && !daemonEndpointExists(row.term_id)) del.run(row.term_id);
  }
}

function dbListAll() {
  return cacheDb.prepare('SELECT term_id, label, last_used FROM terminal_cache ORDER BY last_used DESC').all();
}

function shSingleQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/** Resolve a PTY working folder. Missing/invalid paths fall back to home. */
export function sanitizeTermCwd(raw) {
  const home = userHome();
  let p = String(raw || '').trim();
  if (!p || p === '~') p = home;
  else if (p.startsWith('~/')) p = path.join(home, p.slice(2));
  try {
    p = path.resolve(p);
    const st = fs.statSync(p);
    if (!st.isDirectory()) return home;
    return fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p);
  } catch {
    return home;
  }
}

function safeTermId(raw) {
  const s = String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 96);
  return s || (`term_${Date.now()}`);
}

// Prune stale DB entries on startup and every hour
dbPruneStale();
setInterval(dbPruneStale, 60 * 60 * 1000);

// ── Persistent terminal session registry ─────────────────────────────────────
// termId (string) → { socket, pty, scrollback, lastUsed, label, watchers }
const sessions = new Map();
const pendingSessions = new Map();
/** Chunk count alone blows up on Agent/Cursor redraws — also enforce a byte budget. */
const SCROLLBACK_CHUNK_LIMIT = 2000;
const SCROLLBACK_BYTE_LIMIT = 512 * 1024; // 512 KiB persisted / in-memory history
const TUI_ACC_BYTE_LIMIT = 768 * 1024; // keep at least one full recent TUI frame
const TUI_FRAME_HARD_LIMIT = 1.5 * 1024 * 1024; // never keep more than this for lastTuiFrame

function scrollbackByteSize(chunks) {
  let n = 0;
  for (const c of chunks) n += (c ? c.length : 0);
  return n;
}

function trimScrollbackChunks(chunks, maxBytes = SCROLLBACK_BYTE_LIMIT, maxChunks = SCROLLBACK_CHUNK_LIMIT) {
  if (!Array.isArray(chunks)) return [];
  while (chunks.length > maxChunks) chunks.shift();
  let total = scrollbackByteSize(chunks);
  while (total > maxBytes && chunks.length > 1) {
    const dropped = chunks.shift();
    total -= (dropped ? dropped.length : 0);
  }
  return chunks;
}

function capScrollbackString(raw, maxBytes = SCROLLBACK_BYTE_LIMIT) {
  if (!raw || raw.length <= maxBytes) return raw || '';
  return '\x1b[2J\x1b[3J\x1b[H' + raw.slice(-maxBytes);
}

/** Keep only the latest full TUI frame (Cursor / Claude / Anti-Gravity / Ink). */
function extractLastTuiFrame(buf) {
  if (!buf) return '';
  const syncClose = '\x1b[?2026l';
  const syncOpen = '\x1b[?2026h';
  const syncEnd = buf.lastIndexOf(syncClose);
  if (syncEnd >= 0) {
    const syncStart = buf.lastIndexOf(syncOpen, syncEnd);
    if (syncStart >= 0) {
      const alt = buf.lastIndexOf('\x1b[?1049h', syncStart);
      const from = (alt >= 0 && syncStart - alt < 800) ? alt : syncStart;
      const frame = buf.slice(from, syncEnd + syncClose.length);
      return frame.length > TUI_FRAME_HARD_LIMIT ? frame.slice(-TUI_FRAME_HARD_LIMIT) : frame;
    }
  }
  let best = -1;
  const re = /\x1b\[\?1049h|\x1b\[2J[\s\S]{0,4}\x1b\[H|\x1b\[H[\s\S]{0,4}\x1b\[2J|\x1b\[2J|\x1b\[1;1H/g;
  for (const m of buf.matchAll(re)) best = m.index;
  if (best >= 0) {
    const alt = buf.lastIndexOf('\x1b[?1049h', best);
    const from = (alt >= 0 && best - alt < 800) ? alt : best;
    const frame = buf.slice(from);
    return frame.length > TUI_FRAME_HARD_LIMIT ? frame.slice(-TUI_FRAME_HARD_LIMIT) : frame;
  }
  if (buf.length > 48000) return buf.slice(-48000);
  return buf;
}

function looksLikeAltTui(buf) {
  return !!(buf && (buf.includes('\x1b[?1049h') || buf.includes('\x1b[?2026h')));
}

/** Prefer truncating at a sync/clear boundary so we don't bisect a live Agent frame. */
function trimTuiAccumulator(acc, maxBytes = TUI_ACC_BYTE_LIMIT) {
  if (!acc || acc.length <= maxBytes) return acc || '';
  const syncOpen = '\x1b[?2026h';
  const altOpen = '\x1b[?1049h';
  const syncIdx = acc.lastIndexOf(syncOpen);
  if (syncIdx >= 0 && acc.length - syncIdx <= TUI_FRAME_HARD_LIMIT) {
    return acc.slice(syncIdx);
  }
  const altIdx = acc.lastIndexOf(altOpen);
  if (altIdx >= 0 && acc.length - altIdx <= TUI_FRAME_HARD_LIMIT) {
    return acc.slice(altIdx);
  }
  // Fall back to last clear/home redraw marker inside the byte budget
  const tail = acc.slice(-maxBytes);
  const re = /\x1b\[2J|\x1b\[1;1H|\x1b\[H|\x1b\[\?2026h|\x1b\[\?1049h/g;
  let best = -1;
  for (const m of tail.matchAll(re)) best = m.index;
  return best >= 0 ? tail.slice(best) : tail;
}

/** xterm only shows Cursor Agent on the alt buffer. Extracted sync-blocks often
 *  omit CSI ?1049h once it has aged out of scrollback — prefix it so replay
 *  never lands on the normal buffer (the Down Arrow / blank-pane bug). */
function ensureAltScreenFrame(frame) {
  if (!frame) return '';
  if (frame.includes('\x1b[?1049h')) return frame;
  return '\x1b[?1049h\x1b[2J\x1b[3J\x1b[H' + frame;
}

/** Last-wins CSI ?1049h / ?1049l inside a chunk — not "l without h in same chunk". */
function updateAltScreenActive(s, data) {
  if (!s || !data) return;
  const re = /\x1b\[\?1049([hl])/g;
  let m;
  let saw = false;
  while ((m = re.exec(data)) !== null) {
    s.altScreenActive = m[1] === 'h';
    saw = true;
  }
  if (saw && !s.altScreenActive) {
    s.lastTuiFrame = '';
    s._tuiAcc = '';
  }
}

/** Drop closed alt-screen spans so normal-buffer replay cannot resurrect vim/htop. */
function stripClosedAltScreens(raw) {
  if (!raw || !raw.includes('\x1b[?1049')) return raw || '';
  const h = '\x1b[?1049h';
  const l = '\x1b[?1049l';
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const hi = raw.indexOf(h, i);
    if (hi < 0) {
      out += raw.slice(i);
      break;
    }
    out += raw.slice(i, hi);
    const li = raw.indexOf(l, hi + h.length);
    if (li < 0) {
      // Orphan open frame while inactive — drop from here
      break;
    }
    i = li + l.length;
  }
  return out;
}

function rememberSessionTuiFrame(s, data) {
  if (!s || !data) return;
  updateAltScreenActive(s, data);
  if (!s.altScreenActive) {
    s.lastTuiFrame = '';
    s._tuiAcc = '';
    return;
  }
  const acc = (s._tuiAcc || s.lastTuiFrame || '') + data;
  s._tuiAcc = trimTuiAccumulator(acc);
  const frame = ensureAltScreenFrame(extractLastTuiFrame(s._tuiAcc));
  if (frame) s.lastTuiFrame = frame.length > TUI_FRAME_HARD_LIMIT ? frame.slice(-TUI_FRAME_HARD_LIMIT) : frame;
}

function nudgePtyResize(s, cols, rows) {
  if (!s?.pty || !cols || !rows) return;
  try {
    // Force SIGWINCH even when size is unchanged so TUIs repaint one clean frame
    s.pty.resize(Math.max(2, cols - 1), rows);
    s.pty.resize(cols, rows);
    s.ptyCols = cols;
    s.ptyRows = rows;
  } catch {}
}

function broadcastPtySize(s, exceptWs = null) {
  if (!s?.ptyCols || !s?.ptyRows) return;
  const payload = JSON.stringify({ type: 'size', cols: s.ptyCols, rows: s.ptyRows, follow: true });
  for (const w of (s.watchers || [])) {
    if (w === exceptWs) continue;
    if (w.readyState === 1) {
      try { w.send(payload); } catch {}
    }
  }
}

/** Batch output to non-owner watchers (~2.5s) so phone↔desktop isn't live on every frame. */
const FOLLOWER_OUTPUT_FLUSH_MS = 2500;

function flushWatcherOutputBuf(ws) {
  const buf = ws._outBuf || '';
  ws._outBuf = '';
  ws._outFlushTimer = null;
  if (!buf || ws.readyState !== 1) return;
  let data = buf;
  let replay = false;
  if (looksLikeAltTui(buf) || buf.length > 8000) {
    data = extractLastTuiFrame(buf) || buf.slice(-24000);
    replay = true;
  } else if (buf.length > 6000) {
    // Long normal-buffer dump: clear + tail so follower jumps to bottom
    data = '\x1b[2J\x1b[3J\x1b[H' + buf.slice(-40000);
    replay = true;
  }
  try { ws.send(JSON.stringify({ type: 'output', data, replay })); } catch {}
}

function scheduleWatcherOutputFlush(ws) {
  if (ws._outFlushTimer) return;
  ws._outFlushTimer = setTimeout(() => flushWatcherOutputBuf(ws), FOLLOWER_OUTPUT_FLUSH_MS);
}

function broadcastSessionOutput(s, data) {
  rememberSessionTuiFrame(s, data);
  const watchers = s.watchers || [];
  const liveCount = watchers.filter((w) => w.readyState === 1).length;
  const payload = JSON.stringify({ type: 'output', data });
  for (const ws of watchers) {
    if (ws.readyState !== 1) continue;
    const isOwner = s.sizeOwnerWs === ws;
    // Single viewer or the size-owner (active typer): live stream
    if (isOwner || liveCount <= 1) {
      if (ws._outFlushTimer) {
        clearTimeout(ws._outFlushTimer);
        ws._outFlushTimer = null;
        const pending = ws._outBuf || '';
        ws._outBuf = '';
        if (pending) {
          try { ws.send(JSON.stringify({ type: 'output', data: pending + data })); } catch {}
          continue;
        }
      }
      try { ws.send(payload); } catch {}
      continue;
    }
    // Extra watchers: coalesce for a few seconds
    let next = (ws._outBuf || '') + data;
    if (looksLikeAltTui(next) || next.length > TUI_ACC_BYTE_LIMIT) {
      next = extractLastTuiFrame(next) || next.slice(-SCROLLBACK_BYTE_LIMIT);
    } else if (next.length > SCROLLBACK_BYTE_LIMIT) {
      next = next.slice(-SCROLLBACK_BYTE_LIMIT);
    }
    ws._outBuf = next;
    scheduleWatcherOutputFlush(ws);
  }
}

/** Someone has this session open on /terminal; the dashboard covers its own copy then. */
function openOnTerminalPage(s) {
  return (s?.watchers || []).some((w) => w.onTerminalPage && w.readyState === 1);
}

function aliveWatchers(s, exceptWs = null) {
  return (s.watchers || []).filter((w) => w !== exceptWs && w.readyState === 1);
}

/**
 * Apply a client resize to the shared PTY.
 * When multiple devices watch the same session, only the size-owner (last device
 * that sent input, or first claimer) may change cols/rows — otherwise a phone
 * keyboard fit fights the desktop and the TUI jumps on every screen.
 */
function applyClientResize(s, ws, cols, rows) {
  cols = Math.max(2, Math.min(500, Number(cols) || 0));
  rows = Math.max(2, Math.min(200, Number(rows) || 0));
  if (!cols || !rows || !s?.pty) return false;

  const ownerAlive = s.sizeOwnerWs && s.sizeOwnerWs.readyState === 1;
  const isOwner = s.sizeOwnerWs === ws;
  const others = aliveWatchers(s, ws).length;

  if (others > 0 && ownerAlive && !isOwner) {
    // Reject — tell follower the canonical size so it can match locally
    if (s.ptyCols && s.ptyRows && ws.readyState === 1) {
      try {
        ws.send(JSON.stringify({ type: 'size', cols: s.ptyCols, rows: s.ptyRows, follow: true }));
      } catch {}
    }
    return false;
  }

  if (!ownerAlive) s.sizeOwnerWs = ws;

  if (s.ptyCols === cols && s.ptyRows === rows) return false;

  try {
    s.pty.resize(cols, rows);
  } catch {
    return false;
  }
  s.ptyCols = cols;
  s.ptyRows = rows;
  broadcastPtySize(s, ws);
  return true;
}

// Flush scrollback to DB at most once every 5 seconds per session
const flushTimers = new Map();
function scheduleFlush(termId) {
  if (flushTimers.has(termId)) return;
  flushTimers.set(termId, setTimeout(() => {
    flushTimers.delete(termId);
    const s = sessions.get(termId);
    if (s) dbSave(termId, s.label, s.scrollback.join(''), s.lastUsed);
  }, 5000));
}

// Prune dead in-memory sessions every hour
setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [id, s] of sessions) {
    if (s.lastUsed < cutoff) {
      try { s.pty.kill(); } catch {}
      sessions.delete(id);
    }
  }
}, 60 * 60 * 1000);

function connectToSocket(socketPath) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    socket.on('connect', () => {
      socket.removeAllListeners('error');
      socket.removeAllListeners('connect');
      resolve(socket);
    });
    socket.on('error', err => {
      reject(err);
    });
  });
}

function connectToTcpPort(port) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port: Number(port) });
    socket.on('connect', () => {
      socket.removeAllListeners('error');
      socket.removeAllListeners('connect');
      resolve(socket);
    });
    socket.on('error', (err) => reject(err));
  });
}

async function connectToDaemon(termId) {
  if (IS_WINDOWS) {
    const portFile = termPortFile(termId);
    const port = fs.readFileSync(portFile, 'utf8').trim();
    return connectToTcpPort(port);
  }
  return connectToSocket(termSocketPath(termId));
}

function daemonEndpointExists(termId) {
  if (IS_WINDOWS) {
    return fs.existsSync(termPortFile(termId));
  }
  return fs.existsSync(termSocketPath(termId));
}

function userSystemdEnv() {
  const uid = os.userInfo().uid;
  return {
    ...process.env,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${uid}/bus`,
    XDG_RUNTIME_DIR: `/run/user/${uid}`,
  };
}

async function pollDaemonSocket(termId, attempts = 50, delayMs = 100) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    await new Promise(r => setTimeout(r, delayMs));
    try {
      return await connectToDaemon(termId);
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Failed to connect to daemon for ${termId}: ${lastErr?.message || lastErr}`);
}

// systemd keeps shells alive across server restarts; macOS, containers and Windows do not have it.
let systemdAvailable = null;
async function hasUserSystemd() {
  if (systemdAvailable === null) {
    systemdAvailable = await execAsync('systemctl --user show-environment', { env: userSystemdEnv() })
      .then(() => true, () => false);
  }
  return systemdAvailable;
}

async function ensureDetachedTerminalDaemon(termId, cwd = userHome()) {
  if (daemonEndpointExists(termId)) {
    try {
      return await connectToDaemon(termId);
    } catch {
      try { fs.unlinkSync(IS_WINDOWS ? termPortFile(termId) : termSocketPath(termId)); } catch {}
    }
  }

  const nodeBin = process.execPath;
  const daemonScript = path.join(__dirname, 'terminal-daemon.js');
  const shell = defaultShell();
  const child = spawn(nodeBin, [daemonScript, termId, '80', '24', shell, ...(IS_WINDOWS ? ['tcp'] : [])], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, ...terminalSandboxEnv(), MAXIMUS_TERM_CWD: cwd },
    cwd,
  });
  child.unref();

  return pollDaemonSocket(termId);
}

/** Spawn or recover a terminal daemon unit; never leave a missing-socket zombie unit. */
async function ensureTerminalDaemon(termId, cwd = userHome()) {
  if (IS_WINDOWS || !(await hasUserSystemd())) {
    return ensureDetachedTerminalDaemon(termId, cwd);
  }

  const unit = `assistant-term-${termId}`;
  const env = userSystemdEnv();
  const nodeBin = process.execPath;
  const daemonScript = path.join(__dirname, 'terminal-daemon.js');
  const shell = defaultShell();
  const spawnCmd = [
    'systemd-run', '--user', `--unit=${unit}`,
    `--setenv=MAXIMUS_TERM_CWD=${cwd}`,
    nodeBin, daemonScript, termId, '80', '24', shell,
  ].map(shSingleQuote).join(' ');

  try {
    await execAsync(spawnCmd, { env });
  } catch (err) {
    const detail = `${err.stderr || ''} ${err.message || ''}`;
    if (!/already loaded|already exists|fragment file/i.test(detail)) {
      console.error(`Failed to spawn terminal daemon for ${termId}:`, err);
      throw err;
    }
    console.warn(`Terminal unit ${unit} already loaded without a usable socket; restarting unit`);
    try {
      await execAsync(`systemctl --user restart ${unit}.service`, { env });
    } catch (restartErr) {
      console.warn(`Restart failed for ${unit}, resetting and re-spawning:`, restartErr.message || restartErr);
      try { await execAsync(`systemctl --user stop ${unit}.service`, { env }); } catch {}
      try { await execAsync(`systemctl --user reset-failed ${unit}.service`, { env }); } catch {}
      await execAsync(spawnCmd, { env });
    }
  }

  return pollDaemonSocket(termId);
}

function getOrCreateSession(termId, label, cwd = '') {
  let s = sessions.get(termId);
  if (s) {
    s.lastUsed = Date.now();
    const want = sanitizeTermCwd(cwd);
    if (want && s.spawnCwd && s.spawnCwd !== want) {
      try { s.pty.write(`cd ${JSON.stringify(want)}\n`); } catch {}
      s.spawnCwd = want;
    } else if (want && !s.spawnCwd) {
      s.spawnCwd = want;
    }
    return Promise.resolve(s);
  }

  if (pendingSessions.has(termId)) {
    return pendingSessions.get(termId);
  }

  const promise = (async () => {
    const cached = dbLoad(termId);
    // Prefer an existing custom/cached label over the WS query label so reconnects
    // with a stale default name ("Session 1") cannot wipe a saved rename.
    const resolvedLabel = (cached?.label && cached.label.trim())
      || label
      || termId;
    const spawnCwd = sanitizeTermCwd(cwd);

    let socket;
    // 1. Try existing daemon endpoint
    try {
      socket = await connectToDaemon(termId);
    } catch {
      // 2. Spawn / recover daemon, then connect
      socket = await ensureTerminalDaemon(termId, spawnCwd);
    }

    // Wrap socket
    const ptyWrapper = {
      write: (data) => {
        try { socket.write(JSON.stringify({ type: 'input', data }) + '\n'); } catch (err) {}
      },
      resize: (cols, rows) => {
        try { socket.write(JSON.stringify({ type: 'resize', cols, rows }) + '\n'); } catch (err) {}
      },
      kill: () => {
        try { socket.write(JSON.stringify({ type: 'kill' }) + '\n'); } catch (err) {}
      }
    };

    const sessionObj = {
      socket,
      pty: ptyWrapper,
      rootPid: null,
      scrollback: [],
      lastUsed: Date.now(),
      label: resolvedLabel,
      spawnCwd,
      watchers: [],
      // Multi-device: only one watcher drives PTY cols/rows at a time
      sizeOwnerWs: null,
      ptyCols: 0,
      ptyRows: 0,
      altScreenActive: false,
      lastTuiFrame: '',
      _tuiAcc: '',
    };

    return new Promise((resolve, reject) => {
      let buffer = '';
      let resolved = false;

      const timeout = setTimeout(() => {
        if (!resolved) {
          try { socket.destroy(); } catch {}
          // Soft-fail: never take down the whole dashboard for one sticky terminal
          console.error(`Timeout waiting for init message from terminal daemon ${termId}`);
          reject(new Error(`Timeout waiting for init message from terminal daemon ${termId}`));
        }
      }, 8000);

      socket.on('data', chunk => {
        buffer += chunk.toString('utf8');
        let boundary = buffer.indexOf('\n');
        while (boundary !== -1) {
          const line = buffer.substring(0, boundary);
          buffer = buffer.substring(boundary + 1);
          if (line) {
            try {
              const msg = JSON.parse(line);
              if (msg.type === 'init') {
                sessionObj.rootPid = msg.pid;
                sessionObj.scrollback = Array.isArray(msg.scrollback)
                  ? trimScrollbackChunks(msg.scrollback)
                  : [];
                if (sessionObj.scrollback.length) {
                  rememberSessionTuiFrame(sessionObj, sessionObj.scrollback.join(''));
                }
                sessions.set(termId, sessionObj);
                resolved = true;
                clearTimeout(timeout);
                resolve(sessionObj);
              } else if (msg.type === 'output') {
                sessionObj.scrollback.push(msg.data);
                trimScrollbackChunks(sessionObj.scrollback);
                sessionObj.lastUsed = Date.now();
                scheduleFlush(termId);
                armTerminalDoneWatch(sessionObj, termId);

                broadcastSessionOutput(sessionObj, msg.data);
              } else if (msg.type === 'exit') {
                if (sessionObj.idleTimer) clearTimeout(sessionObj.idleTimer);
                if (terminalDoneNotifier) {
                  try {
                    terminalDoneNotifier({
                      termId,
                      label: sessionObj.label || termId,
                      reason: 'exit',
                      exitCode: msg.exitCode,
                    });
                  } catch {}
                }
                for (const ws of (sessionObj.watchers || [])) {
                  if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'exit', exitCode: msg.exitCode }));
                }
                if (sessions.has(termId)) {
                  dbSave(termId, sessionObj.label, sessionObj.scrollback.join(''), Date.now());
                }
                sessions.delete(termId);
                socket.destroy();
              }
            } catch (err) {
              console.error('Failed to parse socket message:', err);
            }
          }
          boundary = buffer.indexOf('\n');
        }
      });

      socket.on('close', () => {
        if (sessions.get(termId) === sessionObj) {
          sessions.delete(termId);
        }
      });

      socket.on('error', err => {
        console.error(`Socket error for ${termId}:`, err);
        if (!resolved) {
          clearTimeout(timeout);
          reject(err);
        }
      });
    });
  })();

  pendingSessions.set(termId, promise);
  // Keep rejection handled even if a caller attaches late (prevents process crash)
  promise.catch(err => {
    console.error(`Terminal session init failed for ${termId}:`, err.message || err);
  });
  promise.finally(() => {
    pendingSessions.delete(termId);
  });

  return promise;
}

// ── Claude & Anti-Gravity in-terminal detection ────────────────────────────────
async function buildChildMap() {
  const childMap = new Map();
  if (IS_WINDOWS) return childMap;
  try {
    const { stdout } = await execAsync('ps -eo pid,ppid,state,comm');
    const lines = stdout.trim().split('\n').slice(1);
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 4) {
        const pid = parseInt(parts[0], 10);
        const ppid = parseInt(parts[1], 10);
        const state = parts[2];
        const comm = parts.slice(3).join(' ');
        const st = { pid, ppid, state, comm };
        if (!childMap.has(ppid)) childMap.set(ppid, []);
        childMap.get(ppid).push(st);
      }
    }
  } catch (err) {
    console.error('Failed to build child map:', err);
  }
  return childMap;
}

function inspectTree(rootPid, childMap) {
  let claude = false, antigravity = false, codex = false, opencode = false, hermes = false, busy = false, claudePid = 0;
  const stack = [rootPid];
  const seen = new Set();
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    for (const k of (childMap.get(pid) || [])) {
      if (k.comm === 'claude') {
        claude = true;
        claudePid ||= k.pid; // parents come first, so this is the Claude in the terminal, not one it started
        if (k.state === 'R' || k.state === 'D') busy = true;
      } else if (k.comm === 'antigravity' || k.comm === 'antigravity-cli' || k.comm === 'antigravity-cl' || k.comm === 'agy') {
        antigravity = true;
        if (k.state === 'R' || k.state === 'D') busy = true;
      } else if (k.comm === 'codex') {
        codex = true;
        if (k.state === 'R' || k.state === 'D') busy = true;
      } else if (k.comm === 'opencode' || k.comm === 'hermes') {
        if (k.comm === 'opencode') opencode = true;
        else hermes = true;
        if (k.state === 'R' || k.state === 'D') busy = true;
      } else if ((claude || antigravity || codex || opencode || hermes) && (k.state === 'R' || k.state === 'D')) {
        busy = true;
      }
      stack.push(k.pid);
    }
  }
  return { claude, antigravity, codex, opencode, hermes, busy, claudePid };
}

// Cache process-tree scans — every open dashboard was hitting `ps` every 2s.
let _termStatesCache = null;
let _termStatesCacheAt = 0;

export async function getTerminalStates() {
  const now = Date.now();
  // 2.5s cache — clients poll slower now; avoids stacking `ps` under Agent load.
  if (!_termStatesCache || (now - _termStatesCacheAt) >= 2500) {
    const childMap = await buildChildMap();
    const trees = {};
    for (const [id, s] of sessions) {
      trees[id] = s.rootPid ? inspectTree(s.rootPid, childMap) : { claude: false, antigravity: false, busy: false };
    }
    _termStatesCache = trees;
    _termStatesCacheAt = now;
  }
  // Claude's own status is a small file, read fresh every time so the menu is live.
  const out = {};
  for (const [id, { claudePid, ...st }] of Object.entries(_termStatesCache)) {
    const status = claudePid ? claudeStatus(claudePid) : null;
    out[id] = status ? { ...st, status, busy: status === 'working' } : { ...st };
    if (openOnTerminalPage(sessions.get(id))) out[id].onPage = true;
  }
  return out;
}

export function deleteSession(termId) {
  const s = sessions.get(termId);
  if (s) {
    try { s.pty.kill(); } catch {}
    sessions.delete(termId);
  } else if (!IS_WINDOWS) {
    execAsync(`systemctl --user stop assistant-term-${termId}.service`).catch(() => {});
    try { fs.unlinkSync(termSocketPath(termId)); } catch {}
  } else {
    try { fs.unlinkSync(termPortFile(termId)); } catch {}
  }
  cacheDb.prepare('DELETE FROM terminal_cache WHERE term_id=?').run(termId);
}

export function listSessions() {
  const live = new Map(
    Array.from(sessions.entries()).map(([id, s]) => [id, { id, label: s.label, lastUsed: s.lastUsed, alive: true }])
  );
  // Only include cached sessions that still have a live daemon endpoint.
  const cached = dbListAll();
  const pruneIds = [];
  for (const row of cached) {
    if (live.has(row.term_id)) continue;
    if (daemonEndpointExists(row.term_id)) {
      live.set(row.term_id, { id: row.term_id, label: row.label, lastUsed: row.last_used, alive: true });
    } else {
      pruneIds.push(row.term_id);
    }
  }
  if (pruneIds.length) {
    const del = cacheDb.prepare('DELETE FROM terminal_cache WHERE term_id=?');
    for (const id of pruneIds) {
      try { del.run(id); } catch {}
    }
  }
  return Array.from(live.values()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

export function renameSession(termId, newLabel) {
  const s = sessions.get(termId);
  if (s) {
    s.label = newLabel;
    dbSave(termId, newLabel, s.scrollback.join(''), s.lastUsed);
  } else {
    cacheDb.prepare('UPDATE terminal_cache SET label=? WHERE term_id=?').run(newLabel, termId);
  }
}


export function attachTerminalServer(httpServer, sessionMiddleware) {
  const wss = new WebSocketServer({ noServer: true });

  // A phone that lost signal never says goodbye; drop it or its terminal stays covered on the dashboard.
  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.onTerminalPage) continue;
      ws.missedPings = (ws.missedPings || 0) + 1;
      if (ws.missedPings > 2) ws.terminate();
      else ws.ping();
    }
  }, 20000);

  // Only handle /ws/terminal — ignore other upgrade paths
  // Another website (or another app on this computer) must not open a shell with your cookie.
  const sameOrigin = ({ origin, host, 'x-forwarded-host': forwarded }) => {
    if (!origin) return true; // not a browser
    try {
      const from = new URL(origin).host;
      return from === host || from === forwarded;
    } catch { return false; }
  };
  httpServer.on('upgrade', (req, socket, head) => {
    const url = req.url || '';
    if (!url.startsWith('/ws/terminal')) return;
    if (!sameOrigin(req.headers)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws, req) => {
    console.log(`[WS] Connection attempt from ${req.socket.remoteAddress || 'unknown'} - url: ${req.url}`);
    const headers = {};
    const res = {
      getHeader: (k) => headers[k.toLowerCase()],
      setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
      end: () => {},
    };
    sessionMiddleware(req, res, () => {
      console.log(`[WS] Session data: authenticated=${req.session?.authenticated}, userId=${req.session?.userId}`);
      if (!req.session?.authenticated && !req.session?.userId) {
        console.warn(`[WS] Connection closed: 1008 Unauthorized`);
        ws.close(1008, 'Unauthorized');
        return;
      }
      console.log(`[WS] Authentication successful!`);

      const url = new URL(req.url, 'http://localhost');
      const termId = safeTermId(url.searchParams.get('id') || ('term_' + Date.now()));
      const label  = url.searchParams.get('label') || 'Terminal';
      const cwd    = url.searchParams.get('cwd') || '';
      ws.onTerminalPage = url.searchParams.get('view') === 'page';
      ws.on('pong', () => { ws.missedPings = 0; });

      // Daemon spawn can take seconds. Buffer resize/input/`agent` so they
      // aren't dropped before the session handler is attached.
      const earlyMessages = [];
      const earlyMessageHandler = (raw) => { earlyMessages.push(raw); };
      ws.on('message', earlyMessageHandler);

      getOrCreateSession(termId, label, cwd).then(s => {
        s.watchers.push(ws);
        let replaySent = false;
        let lastCols = s.ptyCols || 0;
        let lastRows = s.ptyRows || 0;

        // New viewer: adopt the session's current PTY size (don't let them stomp it)
        if (s.ptyCols && s.ptyRows && ws.readyState === 1) {
          try {
            ws.send(JSON.stringify({
              type: 'size',
              cols: s.ptyCols,
              rows: s.ptyRows,
              follow: aliveWatchers(s, ws).length > 0,
            }));
          } catch {}
        }

        function sanitizeReplay(raw) {
          let replay = raw || '';
          replay = replay.replace(/\x1b\[\?[\d;]*\$[a-zA-Z]/g, '');
          replay = replay.replace(/\x1b\[\?[\d;]+c/g, '');
          replay = replay.replace(/\x1bP[^\\]*\x1b\\/g, '');
          return replay;
        }

        /** Paint last TUI frame only while still on the alt buffer — never resurrect after exit. */
        function sendTuiSnapshot() {
          if (ws.readyState !== 1) return false;
          if (!s.altScreenActive) return false;
          let frame = s.lastTuiFrame || '';
          if (!frame) return false;
          frame = ensureAltScreenFrame(sanitizeReplay(frame));
          try { ws.send(JSON.stringify({ type: 'output', data: frame, replay: true })); } catch {}
          return true;
        }

        function sendScrollbackReplay(force = false, { nudge = false } = {}) {
          if (replaySent && !force) return;
          replaySent = true;
          if (!s.scrollback.length && !s.lastTuiFrame) return;

          // Full-screen TUIs: send the latest frame first (so refresh / tab switch
          // is never blank). Only SIGWINCH on explicit refresh — a size nudge on
          // tab switch blanks Cursor/Ink until Down Arrow.
          if (sendTuiSnapshot()) {
            if (nudge) {
              const c = lastCols || s.ptyCols;
              const r = lastRows || s.ptyRows;
              const canNudge = !s.sizeOwnerWs || s.sizeOwnerWs === ws || aliveWatchers(s, ws).length === 0;
              if (c && r && canNudge) nudgePtyResize(s, c, r);
            }
            return;
          }

          let replay = stripClosedAltScreens(sanitizeReplay(s.scrollback.join('')));
          // Followers get a shorter tail; always clear+trim so clients jump to bottom
          // instead of visibly scrolling through a huge history dump.
          const others = aliveWatchers(s, ws).length;
          const maxLen = others > 0 ? 40000 : Math.min(SCROLLBACK_BYTE_LIMIT, 120000);
          if (replay.length > maxLen) {
            replay = '\x1b[2J\x1b[3J\x1b[H' + replay.slice(-maxLen);
          } else if (replay.length > 12000) {
            replay = '\x1b[2J\x1b[3J\x1b[H' + replay;
          }
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'output', data: replay, replay: true }));
          }
        }

        // Paint immediately so page refresh isn't blank while waiting for client resize
        sendTuiSnapshot();

        // Fallback if client never sends resize (should be rare)
        const replayTimer = setTimeout(() => sendScrollbackReplay(), 400);

        function onClientMessage(raw) {
          try {
            const msg = JSON.parse(raw);
            if (msg.type === 'input') {
              // Typing claims size ownership — this device controls PTY dims
              s.sizeOwnerWs = ws;
              noteTerminalUserInput(s);
              s.pty.write(msg.data);
            }
            if (msg.type === 'claim') {
              // The focused device takes over the size without having to type first
              s.sizeOwnerWs = ws;
            }
            if (msg.type === 'resize') {
              const applied = applyClientResize(s, ws, msg.cols, msg.rows);
              if (applied) {
                lastCols = msg.cols;
                lastRows = msg.rows;
              } else if (s.ptyCols && s.ptyRows) {
                lastCols = s.ptyCols;
                lastRows = s.ptyRows;
              }
              clearTimeout(replayTimer);
              sendScrollbackReplay();
            }
            if (msg.type === 'refresh') {
              clearTimeout(replayTimer);
              sendScrollbackReplay(true, { nudge: msg.nudge !== false });
            }
            if (msg.type === 'replay') {
              clearTimeout(replayTimer);
              sendScrollbackReplay(true, { nudge: false });
            }
          } catch {}
        }

        ws.off('message', earlyMessageHandler);
        ws.on('message', onClientMessage);
        for (const raw of earlyMessages) onClientMessage(raw);

        ws.on('close', () => {
          clearTimeout(replayTimer);
          if (ws._outFlushTimer) {
            clearTimeout(ws._outFlushTimer);
            ws._outFlushTimer = null;
          }
          ws._outBuf = '';
          const idx = s.watchers.indexOf(ws);
          if (idx !== -1) s.watchers.splice(idx, 1);
          if (s.sizeOwnerWs === ws) s.sizeOwnerWs = null;
          if (sessions.has(termId)) {
            s.lastUsed = Date.now();
            dbSave(termId, s.label, s.scrollback.join(''), s.lastUsed);
          }
        });
      }).catch(err => {
        console.error("Failed to setup terminal session:", err);
        ws.close(1011, 'Terminal initialization failed');
      });
    });
  });
}

async function restoreActiveSessions() {
  try {
    const cached = dbListAll();
    for (const row of cached) {
      if (!daemonEndpointExists(row.term_id)) continue;
      try {
        await getOrCreateSession(row.term_id, row.label);
        console.log(`Restored active terminal session: ${row.term_id}`);
      } catch (err) {
        if (IS_WINDOWS) {
          try { fs.unlinkSync(termPortFile(row.term_id)); } catch {}
        } else {
          try { fs.unlinkSync(termSocketPath(row.term_id)); } catch {}
        }
      }
    }
  } catch (err) {
    console.error("Error restoring active sessions:", err);
  }
}

setTimeout(restoreActiveSessions, 1000);

// ── GET /api/terminals — list live sessions ───────────────────────────────────
export { listSessions as getTerminalSessions };
