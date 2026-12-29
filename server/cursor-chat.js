/**
 * Cursor Agents chat store — conversations, messages and tool calls for the
 * /cursor-agents.html page.
 *
 * Deliberately its own sqlite file: chats.db (chatdb.js) prunes anything not
 * touched in 30 days, which would silently eat agent history.
 *
 * Also knows how to read the Cursor CLI's own session folders
 * (~/.cursor/chats/<md5(cwd)>/<uuid>/) so sessions started in a real terminal
 * show up in the sidebar and can be resumed from a phone. History is loaded from
 * agent transcripts when available, with plaintext store.db blobs + prompt
 * history as fallbacks.
 */
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import crypto, { randomUUID } from 'crypto';
import { dataDir, userHome } from './platform.js';

const CLI_STUB_MARKER = 'Imported from a Cursor CLI terminal session.';

const db = new Database(path.join(dataDir(), 'cursor-chats.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    title TEXT NOT NULL DEFAULT 'New chat',
    cwd TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT 'auto',
    mode TEXT NOT NULL DEFAULT 'agent',
    source TEXT NOT NULL DEFAULT 'dashboard',
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    thinking TEXT,
    usage TEXT,
    model TEXT,
    duration_ms INTEGER,
    is_error INTEGER NOT NULL DEFAULT 0,
    cancelled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tool_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    message_id INTEGER,
    call_id TEXT,
    seq INTEGER NOT NULL DEFAULT 0,
    kind TEXT NOT NULL DEFAULT 'tool',
    title TEXT NOT NULL DEFAULT '',
    command TEXT,
    target TEXT,
    args TEXT,
    stdout TEXT,
    stderr TEXT,
    diff TEXT,
    lines_added INTEGER,
    lines_removed INTEGER,
    exit_code INTEGER,
    duration_ms INTEGER,
    status TEXT NOT NULL DEFAULT 'running',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ui_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    payload TEXT NOT NULL DEFAULT '{}',
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_msg_chat ON messages(chat_id, id);
  CREATE INDEX IF NOT EXISTS idx_tool_chat ON tool_calls(chat_id, id);
  CREATE INDEX IF NOT EXISTS idx_tool_msg ON tool_calls(message_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_session ON chats(session_id) WHERE session_id IS NOT NULL;
`);

function tableHasColumn(table, column) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().some((r) => r.name === column);
  } catch {
    return false;
  }
}

function ensureColumn(table, ddl) {
  const col = String(ddl).split(/\s+/)[0];
  if (tableHasColumn(table, col)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}

ensureColumn('chats', `approval_mode TEXT NOT NULL DEFAULT 'auto-review'`);
ensureColumn('messages', `attachments TEXT`);
ensureColumn('chats', `product TEXT NOT NULL DEFAULT 'cursor-agents'`);

export const CHAT_MODES = ['agent', 'plan', 'ask'];
export const APPROVAL_MODES = ['auto-review', 'ask', 'run-everything'];
export const CHAT_PRODUCTS = ['cursor-agents', 'claude-code', 'opencode', 'codex'];

export function normalizeProduct(product) {
  const s = String(product || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (s === 'claude-code' || s === 'claude' || s === 'anthropic') return 'claude-code';
  if (s === 'codex') return 'codex';
  if (s === 'opencode' || s === 'open-code') return 'opencode';
  return 'cursor-agents';
}

export function chatProduct(chat) {
  return normalizeProduct(chat?.product);
}

function nowMs() { return Date.now(); }

function normalizeCwd(input) {
  const raw = String(input || '').trim();
  const home = userHome();
  if (!raw) return home;
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? path.join(home, raw.slice(2)) : raw;
  try {
    const resolved = path.resolve(expanded);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
  } catch {}
  return home;
}

export function normalizeMode(mode) {
  const m = String(mode || '').trim().toLowerCase();
  return CHAT_MODES.includes(m) ? m : 'agent';
}

export function normalizeApprovalMode(mode) {
  const s = String(mode || '').toLowerCase().trim();
  if (s === 'run-everything' || s === 'run_everything' || s === 'yolo' || s === 'force') return 'run-everything';
  if (s === 'ask' || s === 'manual' || s === 'ask-first') return 'ask';
  return 'auto-review';
}

/* ── chats ────────────────────────────────────────────────────────────────── */

function normalizeSource(source) {
  const s = String(source || '').trim().toLowerCase();
  if (s === 'cli' || s === 'claude-cli') return s;
  return 'dashboard';
}

export function createChat({
  title = 'New chat',
  cwd = '',
  model = 'auto',
  mode = 'agent',
  approvalMode = 'auto-review',
  sessionId = null,
  source = 'dashboard',
  product = 'cursor-agents',
} = {}) {
  const id = randomUUID();
  const ts = nowMs();
  const prod = normalizeProduct(product);
  db.prepare(`
    INSERT INTO chats (id, session_id, title, cwd, model, mode, approval_mode, source, product, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    id,
    sessionId || null,
    String(title || 'New chat').slice(0, 200),
    normalizeCwd(cwd),
    String(model || (prod === 'claude-code' ? 'default' : 'auto')),
    normalizeMode(mode),
    normalizeApprovalMode(approvalMode),
    normalizeSource(source),
    prod,
    ts,
    ts,
  );
  return getChat(id);
}

export function getChat(id) {
  if (!id) return null;
  return db.prepare('SELECT * FROM chats WHERE id=?').get(String(id)) || null;
}

export function getChatBySession(sessionId) {
  if (!sessionId) return null;
  return db.prepare('SELECT * FROM chats WHERE session_id=?').get(String(sessionId)) || null;
}

export function listChats({ limit = 400, includeArchived = false, product } = {}) {
  const prod = product ? normalizeProduct(product) : null;
  const rows = db.prepare(`
    SELECT c.*,
           (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS message_count,
           (SELECT m.content FROM messages m
              WHERE m.chat_id = c.id AND m.role = 'user'
              ORDER BY m.id DESC LIMIT 1) AS last_prompt
      FROM chats c
     WHERE (? = 1 OR c.archived = 0)
       AND (? IS NULL OR COALESCE(c.product, 'cursor-agents') = ?)
     ORDER BY c.pinned DESC, c.updated_at DESC
     LIMIT ?
  `).all(
    includeArchived ? 1 : 0,
    prod,
    prod,
    Math.max(1, Math.min(1000, Number(limit) || 400)),
  );
  return rows.map((row) => refreshShapedTitle(shapeChat(row)));
}

function shapeChat(row) {
  if (!row) return null;
  return {
    id: row.id,
    sessionId: row.session_id || null,
    title: row.title || 'New chat',
    cwd: row.cwd || '',
    model: row.model || 'auto',
    mode: row.mode || 'agent',
    approvalMode: normalizeApprovalMode(row.approval_mode || 'auto-review'),
    source: row.source || 'dashboard',
    product: normalizeProduct(row.product),
    pinned: !!row.pinned,
    archived: !!row.archived,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: row.message_count ?? undefined,
    lastPrompt: row.last_prompt || '',
  };
}

export { shapeChat };

export function updateChat(id, patch = {}) {
  const chat = getChat(id);
  if (!chat) return null;
  const fields = [];
  const values = [];
  const push = (col, val) => { fields.push(`${col}=?`); values.push(val); };

  if (patch.title !== undefined) push('title', String(patch.title || 'New chat').slice(0, 200).trim() || 'New chat');
  if (patch.cwd !== undefined) push('cwd', normalizeCwd(patch.cwd));
  if (patch.model !== undefined) push('model', String(patch.model || 'auto'));
  if (patch.mode !== undefined) push('mode', normalizeMode(patch.mode));
  if (patch.approvalMode !== undefined) push('approval_mode', normalizeApprovalMode(patch.approvalMode));
  if (patch.sessionId !== undefined) push('session_id', patch.sessionId || null);
  if (patch.product !== undefined) push('product', normalizeProduct(patch.product));
  if (patch.pinned !== undefined) push('pinned', patch.pinned ? 1 : 0);
  if (patch.archived !== undefined) push('archived', patch.archived ? 1 : 0);
  if (!fields.length) return chat;

  push('updated_at', nowMs());
  values.push(String(id));
  db.prepare(`UPDATE chats SET ${fields.join(', ')} WHERE id=?`).run(...values);
  return getChat(id);
}

export function touchChat(id) {
  db.prepare('UPDATE chats SET updated_at=? WHERE id=?').run(nowMs(), String(id));
}

export function deleteChat(id) {
  db.prepare('DELETE FROM tool_calls WHERE chat_id=?').run(String(id));
  const info = db.prepare('DELETE FROM chats WHERE id=?').run(String(id));
  return info.changes > 0;
}

export function clearChatMessages(id) {
  db.prepare('DELETE FROM tool_calls WHERE chat_id=?').run(String(id));
  db.prepare('DELETE FROM messages WHERE chat_id=?').run(String(id));
  touchChat(id);
}

/** Give a brand-new chat a Cursor-style session name (not the raw first prompt). */
export function autoTitle(chatId, prompt) {
  const chat = getChat(chatId);
  if (!chat) return;
  const named = readCliSessionTitle(chat.session_id, chat.cwd);
  const next = named || cursorStyleTitle(prompt);
  if (!next) return;
  if (!isLooseTitle(chat.title) && chat.title !== next) return;
  if (chat.title === next) return;
  db.prepare('UPDATE chats SET title=? WHERE id=?').run(next, String(chatId));
}

/** Prefer Cursor's meta.json name once the CLI session has one. */
export function adoptCliSessionTitle(chatId) {
  const chat = getChat(chatId);
  if (!chat?.session_id) return chat;
  const named = readCliSessionTitle(chat.session_id, chat.cwd);
  if (!named) return chat;
  if (chat.title === named) return chat;
  if (!isLooseTitle(chat.title) && !isPromptDumpTitle(chat.title)) return chat;
  db.prepare('UPDATE chats SET title=? WHERE id=?').run(named.slice(0, 80), String(chatId));
  return getChat(chatId);
}

export function isLooseTitle(title) {
  const t = String(title || '').trim();
  if (!t) return true;
  if (/^(new chat|terminal session|cursor agents|untitled)$/i.test(t)) return true;
  if (/^(hi|hey|hello|yo|test|ok|okay)\.?$/i.test(t)) return true;
  return isPromptDumpTitle(t);
}

function isPromptDumpTitle(title) {
  const t = String(title || '').trim();
  if (!t) return false;
  if (/[…]$/.test(t) || t.length > 48) return true;
  if (/^(okay|ok|so|like|um+|uh+|i(?:'m| am| need| want)|we(?:'re| are)|please|can you)\b/i.test(t)) return true;
  if (/,/.test(t) && t.split(/\s+/).length > 8) return true;
  return false;
}

const TITLE_FILLER = new Set(`
  okay ok so like just please today gonna going wanna want need you me we i i'm im ive i've id i'd ill i'll
  lets let's go ahead be being been is are was were the a an to for of and or on in at it this that with from
  as if then also actually really basically especially referring make sure stuff thing things something someone
  your my our their there here about into onto over under out up down off not don't dont can could would should
  will we'll were we're working work looking look gonna wanna yeah yes yep no nah um uh
  instead while when how what which who whom whose why where whom than too very more most much many
`.trim().split(/\s+/).filter(Boolean));

/** Short Title Case names like Cursor's session list: "Dashboard Work", "Fix Tailscale Dashboard". */
export function cursorStyleTitle(prompt) {
  let s = String(prompt || '')
    .replace(/^\/\S+\s*/, '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[`"'“”‘’]/g, '')
    .replace(/[^a-zA-Z0-9.+#/\- ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';

  const words = s.split(' ').map((w) => w.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, '')).filter((w) => {
    const lw = w.toLowerCase();
    if (!lw) return false;
    if (lw.length === 1 && !/[0-9]/.test(lw) && lw !== 'a') return false;
    if (TITLE_FILLER.has(lw)) return false;
    return true;
  });

  let picked = words.slice(0, 5);
  if (!picked.length) picked = s.split(' ').filter(Boolean).slice(0, 3);
  if (!picked.length) return '';
  if (picked.length === 1) picked.push('Work');

  const small = new Set(['ai', 'mc', 'aws', 'api', 'ui', 'gpt', 'cli', 'css', 'html', 'js']);
  const title = picked.map((w) => {
    const lw = w.toLowerCase();
    if (small.has(lw)) return lw.toUpperCase();
    if (/^[A-Z0-9.+#\-]{2,6}$/.test(w)) return w;
    return lw.charAt(0).toUpperCase() + lw.slice(1);
  }).join(' ');
  return title.slice(0, 48);
}

export function readCliSessionMeta(sessionId, cwd) {
  const id = String(sessionId || '').trim();
  if (!id) return null;
  const root = cliChatsRoot();
  if (cwd) {
    const direct = readJson(path.join(root, cliBucketFor(cwd), id, 'meta.json'));
    if (direct) return direct;
  }
  try {
    for (const bucket of fs.readdirSync(root, { withFileTypes: true })) {
      if (!bucket.isDirectory()) continue;
      const meta = readJson(path.join(root, bucket.name, id, 'meta.json'));
      if (meta) return meta;
    }
  } catch {}
  return null;
}

export function readCliSessionTitle(sessionId, cwd) {
  const meta = readCliSessionMeta(sessionId, cwd);
  return String(meta?.title || '').trim();
}

function refreshShapedTitle(chat) {
  if (!chat?.id || String(chat.id).startsWith('cli:')) return chat;
  if (!isLooseTitle(chat.title)) return chat;
  const named = readCliSessionTitle(chat.sessionId, chat.cwd);
  const next = named || cursorStyleTitle(chat.lastPrompt || '');
  if (!next || next === chat.title) return chat;
  db.prepare('UPDATE chats SET title=? WHERE id=?').run(next, String(chat.id));
  return { ...chat, title: next };
}

/* ── messages ─────────────────────────────────────────────────────────────── */

export function addMessage(chatId, {
  role = 'assistant',
  content = '',
  thinking = null,
  usage = null,
  model = null,
  durationMs = null,
  isError = false,
  cancelled = false,
  attachments = null,
} = {}) {
  const ts = nowMs();
  const info = db.prepare(`
    INSERT INTO messages (chat_id, role, content, thinking, usage, model, duration_ms, is_error, cancelled, attachments, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    String(chatId),
    String(role),
    String(content || ''),
    thinking ? String(thinking) : null,
    usage ? JSON.stringify(usage) : null,
    model ? String(model) : null,
    Number.isFinite(durationMs) ? Math.round(durationMs) : null,
    isError ? 1 : 0,
    cancelled ? 1 : 0,
    attachments ? JSON.stringify(attachments) : null,
    ts,
  );
  touchChat(chatId);
  return Number(info.lastInsertRowid);
}

export function updateMessage(messageId, patch = {}) {
  const fields = [];
  const values = [];
  const push = (col, val) => { fields.push(`${col}=?`); values.push(val); };
  if (patch.content !== undefined) push('content', String(patch.content || ''));
  if (patch.thinking !== undefined) push('thinking', patch.thinking ? String(patch.thinking) : null);
  if (patch.usage !== undefined) push('usage', patch.usage ? JSON.stringify(patch.usage) : null);
  if (patch.model !== undefined) push('model', patch.model ? String(patch.model) : null);
  if (patch.durationMs !== undefined) push('duration_ms', Number.isFinite(patch.durationMs) ? Math.round(patch.durationMs) : null);
  if (patch.isError !== undefined) push('is_error', patch.isError ? 1 : 0);
  if (patch.cancelled !== undefined) push('cancelled', patch.cancelled ? 1 : 0);
  if (patch.attachments !== undefined) push('attachments', patch.attachments ? JSON.stringify(patch.attachments) : null);
  if (!fields.length) return;
  values.push(Number(messageId));
  db.prepare(`UPDATE messages SET ${fields.join(', ')} WHERE id=?`).run(...values);
}

function safeJson(text) {
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export function hasMessagesBefore(chatId, beforeId) {
  const id = Number(beforeId);
  if (!Number.isFinite(id)) return false;
  const row = db.prepare('SELECT 1 AS ok FROM messages WHERE chat_id=? AND id < ? LIMIT 1')
    .get(String(chatId), id);
  return !!row;
}

export function getMessages(chatId, { limit = 500, before = null } = {}) {
  const cap = Math.max(1, Math.min(2000, Number(limit) || 500));
  const cid = String(chatId);
  const beforeId = before != null ? Number(before) : NaN;
  const rows = Number.isFinite(beforeId)
    ? db.prepare(`
        SELECT * FROM messages WHERE chat_id=? AND id < ? ORDER BY id DESC LIMIT ?
      `).all(cid, beforeId, cap)
    : db.prepare(`
        SELECT * FROM messages WHERE chat_id=? ORDER BY id DESC LIMIT ?
      `).all(cid, cap);
  rows.reverse();

  const ids = rows.map((r) => r.id);
  const byMessage = new Map();
  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    const tools = db.prepare(
      `SELECT * FROM tool_calls WHERE chat_id=? AND message_id IN (${placeholders}) ORDER BY id`
    ).all(cid, ...ids);
    for (const t of tools) {
      const key = String(t.message_id);
      if (!byMessage.has(key)) byMessage.set(key, []);
      byMessage.get(key).push(shapeToolCall(t));
    }
  }

  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content || '',
    attachments: safeJson(row.attachments) || [],
    thinking: row.thinking || '',
    usage: safeJson(row.usage),
    model: row.model || null,
    durationMs: row.duration_ms ?? null,
    isError: !!row.is_error,
    cancelled: !!row.cancelled,
    createdAt: row.created_at,
    toolCalls: byMessage.get(String(row.id)) || [],
  }));
}

/* ── tool calls ───────────────────────────────────────────────────────────── */

export function shapeToolCall(row) {
  if (!row) return null;
  const args = safeJson(row.args) || {};
  return {
    id: row.id,
    callId: row.call_id || null,
    seq: row.seq || 0,
    kind: row.kind || 'tool',
    title: row.title || '',
    command: row.command || '',
    target: row.target || '',
    args,
    stdout: row.stdout || '',
    stderr: row.stderr || '',
    diff: row.diff || '',
    linesAdded: row.lines_added ?? null,
    linesRemoved: row.lines_removed ?? null,
    exitCode: row.exit_code ?? null,
    durationMs: row.duration_ms ?? null,
    status: row.status || 'running',
    createdAt: row.created_at,
    steps: Array.isArray(args.steps) ? args.steps : [],
    agentId: args.agentId || null,
    transcriptPath: args.transcriptPath || null,
    prompt: args.prompt || null,
    subagentType: args.subagentType || null,
  };
}

export function addToolCall(chatId, tool = {}) {
  const info = db.prepare(`
    INSERT INTO tool_calls (chat_id, message_id, call_id, seq, kind, title, command, target, args, status, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    String(chatId),
    null,
    tool.callId || null,
    Number(tool.seq) || 0,
    String(tool.kind || 'tool'),
    String(tool.title || '').slice(0, 400),
    tool.command ? String(tool.command).slice(0, 8000) : null,
    tool.target ? String(tool.target).slice(0, 2000) : null,
    tool.args ? JSON.stringify(tool.args).slice(0, 20000) : null,
    'running',
    nowMs(),
  );
  return Number(info.lastInsertRowid);
}

const OUT_LIMIT = 60000;
function clip(text) {
  const s = String(text || '');
  if (s.length <= OUT_LIMIT) return s;
  return `${s.slice(0, OUT_LIMIT)}\n…(truncated ${s.length - OUT_LIMIT} chars)`;
}

export function completeToolCall(rowId, result = {}) {
  const existing = db.prepare('SELECT args FROM tool_calls WHERE id=?').get(Number(rowId));
  let nextArgs = safeJson(existing?.args) || {};
  if (result.steps || result.agentId || result.transcriptPath || result.prompt || result.subagentType) {
    nextArgs = {
      ...nextArgs,
      steps: result.steps || nextArgs.steps || [],
      agentId: result.agentId || nextArgs.agentId || null,
      transcriptPath: result.transcriptPath || nextArgs.transcriptPath || null,
      prompt: result.prompt || nextArgs.prompt || null,
      subagentType: result.subagentType || nextArgs.subagentType || null,
    };
  }
  db.prepare(`
    UPDATE tool_calls
       SET status=?, stdout=?, stderr=?, diff=?, lines_added=?, lines_removed=?,
           exit_code=?, duration_ms=?, command=COALESCE(?, command), title=COALESCE(NULLIF(?,''), title),
           args=?
     WHERE id=?
  `).run(
    result.status || 'done',
    clip(result.stdout),
    clip(result.stderr),
    clip(result.diff),
    Number.isFinite(result.linesAdded) ? result.linesAdded : null,
    Number.isFinite(result.linesRemoved) ? result.linesRemoved : null,
    Number.isFinite(result.exitCode) ? result.exitCode : null,
    Number.isFinite(result.durationMs) ? Math.round(result.durationMs) : null,
    result.command ? String(result.command).slice(0, 8000) : null,
    result.title ? String(result.title).slice(0, 400) : '',
    JSON.stringify(nextArgs).slice(0, 200000),
    Number(rowId),
  );
}

/** Attach any dangling tool calls to the assistant message they belong to. */
export function attachToolCalls(chatId, messageId) {
  db.prepare('UPDATE tool_calls SET message_id=? WHERE chat_id=? AND message_id IS NULL')
    .run(Number(messageId), String(chatId));
}

/** Mark still-running tool calls as interrupted (server restart / cancel). */
export function abandonRunningToolCalls(chatId) {
  db.prepare(`UPDATE tool_calls SET status='interrupted' WHERE chat_id=? AND status='running'`)
    .run(String(chatId));
}

/* ── shared UI state (phone + desktop) ────────────────────────────────────── */

const DEFAULT_UI_STATE = {
  activeChatId: null,
  model: 'auto',
  mode: 'agent',
  effort: 'medium',
  cwd: '',
  sidebarPinned: true,
  showThinking: true,
  autoExpandTools: false,
  approvalMode: 'auto-review',
  runEverything: false,
  autoReview: true,
  pinnedModels: [],
  product: 'cursor-agents',
  pending: {},
  drafts: {},
  viewedAt: {},
  runEndedAt: {},
  updatedAt: 0,
};

function normalizeUiEffort(v) {
  const s = String(v || '').toLowerCase().replace(/[_\s]+/g, '-');
  if (s === 'extra-high' || s === 'extrahigh' || s === 'xhigh') return 'xhigh';
  if (s === 'max') return 'max';
  if (s === 'none') return 'low';
  if (s === 'low' || s === 'medium' || s === 'high') return s;
  return 'medium';
}

function normalizePinnedModels(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  const seen = new Set();
  for (const x of v) {
    const s = String(x || '').trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= 40) break;
  }
  return out;
}

const consumedPendingIds = new Map();

function rememberConsumedPending(id) {
  const key = String(id || '').trim();
  if (!key) return;
  consumedPendingIds.set(key, Date.now());
  if (consumedPendingIds.size > 400) {
    const oldest = [...consumedPendingIds.entries()].sort((a, b) => a[1] - b[1]).slice(0, 120);
    for (const [k] of oldest) consumedPendingIds.delete(k);
  }
}

function isConsumedPending(id) {
  return consumedPendingIds.has(String(id || '').trim());
}

function normalizePendingMap(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out = {};
  for (const [chatId, list] of Object.entries(v)) {
    const id = String(chatId || '').slice(0, 120);
    if (!id || !Array.isArray(list)) continue;
    const items = [];
    for (const p of list.slice(0, 5)) {
      const pid = String(p?.id || `p-${Date.now()}`).slice(0, 80);
      if (isConsumedPending(pid)) continue;
      const text = String(p?.text || '').trim().slice(0, 20000);
      if (!text) continue;
      items.push({
        id: pid,
        text,
        createdAt: Number(p?.createdAt) || Date.now(),
      });
    }
    if (items.length) out[id] = items;
  }
  return out;
}

export function peekNextPending(chatId) {
  const id = String(chatId || '');
  if (!id) return null;
  const list = getUiState().pending?.[id];
  return Array.isArray(list) && list[0]?.text ? list[0] : null;
}

export function consumePending(chatId, pendingId) {
  rememberConsumedPending(pendingId);
  const ui = getUiState();
  const key = String(chatId || '');
  const list = Array.isArray(ui.pending?.[key])
    ? ui.pending[key].filter((p) => p.id !== pendingId)
    : [];
  const pending = { ...ui.pending };
  if (list.length) pending[key] = list;
  else delete pending[key];
  return saveUiState({ pending });
}

export function pendingChatIds() {
  return Object.keys(getUiState().pending || {});
}

function normalizeDrafts(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out = {};
  for (const [key, text] of Object.entries(v)) {
    const k = String(key || '').slice(0, 120);
    const t = String(text || '').slice(0, 20000);
    if (!k || !t.trim()) continue;
    out[k] = t;
  }
  return out;
}

function normalizeTimeMap(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out = {};
  for (const [id, t] of Object.entries(v)) {
    const key = String(id || '').slice(0, 120);
    const n = Number(t);
    if (!key || !Number.isFinite(n) || n <= 0) continue;
    out[key] = n;
  }
  return out;
}

function approvalFromLegacy(parsed = {}) {
  if (parsed.approvalMode) return normalizeApprovalMode(parsed.approvalMode);
  if (parsed.runEverything === true) return 'run-everything';
  if (parsed.runEverything === false && parsed.autoReview === false) return 'ask';
  return 'auto-review';
}

export function getUiState() {
  try {
    const row = db.prepare('SELECT payload, updated_at FROM ui_state WHERE id=1').get();
    if (!row?.payload) return { ...DEFAULT_UI_STATE };
    const parsed = JSON.parse(row.payload) || {};
    const approvalMode = approvalFromLegacy(parsed);
    return {
      ...DEFAULT_UI_STATE,
      ...parsed,
      activeChatId: parsed.activeChatId || null,
      model: parsed.model || 'auto',
      mode: normalizeMode(parsed.mode),
      effort: normalizeUiEffort(parsed.effort),
      cwd: typeof parsed.cwd === 'string' ? parsed.cwd : '',
      sidebarPinned: parsed.sidebarPinned !== false,
      showThinking: parsed.showThinking !== false,
      autoExpandTools: !!parsed.autoExpandTools,
      approvalMode,
      runEverything: approvalMode === 'run-everything',
      autoReview: approvalMode === 'auto-review',
      pinnedModels: normalizePinnedModels(parsed.pinnedModels),
      product: normalizeProduct(parsed.product),
      pending: normalizePendingMap(parsed.pending),
      drafts: normalizeDrafts(parsed.drafts),
      viewedAt: normalizeTimeMap(parsed.viewedAt),
      runEndedAt: normalizeTimeMap(parsed.runEndedAt),
      updatedAt: row.updated_at || parsed.updatedAt || 0,
    };
  } catch {
    return { ...DEFAULT_UI_STATE };
  }
}

export function saveUiState(incoming = {}) {
  const prev = getUiState();
  const approvalMode = incoming.approvalMode !== undefined
    ? normalizeApprovalMode(incoming.approvalMode)
    : (incoming.runEverything !== undefined || incoming.autoReview !== undefined)
      ? approvalFromLegacy({
        runEverything: incoming.runEverything !== undefined ? incoming.runEverything : prev.runEverything,
        autoReview: incoming.autoReview !== undefined ? incoming.autoReview : prev.autoReview,
        approvalMode: prev.approvalMode,
      })
      : prev.approvalMode;
  const next = {
    activeChatId: incoming.activeChatId !== undefined ? incoming.activeChatId : prev.activeChatId,
    model: incoming.model !== undefined ? String(incoming.model || 'auto') : prev.model,
    mode: incoming.mode !== undefined ? normalizeMode(incoming.mode) : prev.mode,
    effort: incoming.effort !== undefined ? normalizeUiEffort(incoming.effort) : prev.effort,
    cwd: incoming.cwd !== undefined ? String(incoming.cwd || '') : prev.cwd,
    sidebarPinned: typeof incoming.sidebarPinned === 'boolean' ? incoming.sidebarPinned : prev.sidebarPinned,
    showThinking: typeof incoming.showThinking === 'boolean' ? incoming.showThinking : prev.showThinking,
    autoExpandTools: typeof incoming.autoExpandTools === 'boolean' ? incoming.autoExpandTools : prev.autoExpandTools,
    pinnedModels: incoming.pinnedModels !== undefined ? normalizePinnedModels(incoming.pinnedModels) : normalizePinnedModels(prev.pinnedModels),
    product: incoming.product !== undefined ? normalizeProduct(incoming.product) : prev.product || 'cursor-agents',
    pending: incoming.pending !== undefined ? normalizePendingMap(incoming.pending) : normalizePendingMap(prev.pending),
    drafts: incoming.drafts !== undefined ? normalizeDrafts(incoming.drafts) : normalizeDrafts(prev.drafts),
    viewedAt: incoming.viewedAt !== undefined ? normalizeTimeMap(incoming.viewedAt) : normalizeTimeMap(prev.viewedAt),
    runEndedAt: incoming.runEndedAt !== undefined ? normalizeTimeMap(incoming.runEndedAt) : normalizeTimeMap(prev.runEndedAt),
    approvalMode,
    runEverything: approvalMode === 'run-everything',
    autoReview: approvalMode === 'auto-review',
    updatedAt: nowMs(),
  };
  if (next.activeChatId && !getChat(next.activeChatId)) next.activeChatId = prev.activeChatId;
  db.prepare(`
    INSERT INTO ui_state (id, payload, updated_at) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at
  `).run(JSON.stringify(next), next.updatedAt);
  return next;
}

/* ── Cursor CLI session folders ───────────────────────────────────────────── */

export function cliChatsRoot() {
  return path.join(userHome(), '.cursor', 'chats');
}

/** Cursor buckets sessions by md5 of the workspace path. */
export function cliBucketFor(cwd) {
  return crypto.createHash('md5').update(String(cwd || '')).digest('hex');
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function readPromptHistory(dir) {
  const data = readJson(path.join(dir, 'prompt_history.json'));
  if (Array.isArray(data)) {
    return data
      .map((entry) => (typeof entry === 'string' ? entry : entry?.text || entry?.prompt || ''))
      .filter(Boolean);
  }
  return [];
}

function extractTextContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') parts.push(part);
    else if (part && typeof part === 'object' && part.type === 'text') parts.push(part.text || '');
  }
  return parts.join('\n');
}

function cleanImportedUserText(text) {
  const raw = String(text || '');
  const query = raw.match(/<user_query>\s*([\s\S]*?)\s*<\/user_query>/i);
  if (query) return query[1].trim();
  let out = raw.replace(/<timestamp>[\s\S]*?<\/timestamp>\s*/gi, '').trim();
  if (/^<(user_info|mcp_meta_tools|agent_transcripts|system_reminder)\b/i.test(out)) return '';
  if (out.includes('<user_info>') && out.includes('</user_info>') && out.length > 4000) return '';
  return out;
}

function isNoiseImportedText(role, text) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (role === 'user') {
    if (/^<(user_info|mcp_meta_tools|agent_transcripts|system_reminder)\b/i.test(t)) return true;
    if (t.startsWith('<user_info>')) return true;
  }
  return false;
}

function findAgentTranscript(sessionId) {
  const id = String(sessionId || '');
  if (!id) return null;
  const roots = [
    path.join(userHome(), '.cursor', 'projects'),
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let projects = [];
    try { projects = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { continue; }
    for (const proj of projects) {
      const nested = path.join(root, proj.name, 'agent-transcripts', id, `${id}.jsonl`);
      if (fs.existsSync(nested)) return nested;
      const flat = path.join(root, proj.name, 'agent-transcripts', `${id}.jsonl`);
      if (fs.existsSync(flat)) return flat;
    }
  }
  return null;
}

/** Prefer Cursor agent transcripts (plaintext JSONL). */
export function readCliTranscriptMessages(sessionId, { limit = 400 } = {}) {
  const file = findAgentTranscript(sessionId);
  if (!file) return [];
  let lines = [];
  try { lines = fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; }

  const out = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const role = row?.role;
    if (role !== 'user' && role !== 'assistant') continue;
    const text = cleanImportedUserText(extractTextContent(row?.message?.content ?? row?.content));
    if (isNoiseImportedText(role, text)) continue;
    // Collapse consecutive same-role assistant fragments into one bubble.
    const last = out[out.length - 1];
    if (last && last.role === role && role === 'assistant') {
      last.content = `${last.content}\n\n${text}`.trim();
      continue;
    }
    out.push({ role, content: text });
    if (out.length >= limit) break;
  }
  return out;
}

/** Fallback: readable JSON blobs inside the CLI store.db (many are plaintext). */
export function readCliStoreMessages(sessionDir, { limit = 400 } = {}) {
  const dbPath = path.join(sessionDir, 'store.db');
  if (!fs.existsSync(dbPath) || fs.statSync(dbPath).size < 64) return [];
  let con;
  try {
    con = new Database(dbPath, { readonly: true, fileMustExist: true });
    const rows = con.prepare('SELECT data FROM blobs').all();
    const out = [];
    for (const row of rows) {
      const data = row.data;
      if (!Buffer.isBuffer(data) || data.length < 2 || data[0] !== 0x7b) continue; // '{'
      let parsed;
      try { parsed = JSON.parse(data.toString('utf8')); } catch { continue; }
      const role = parsed?.role;
      if (role !== 'user' && role !== 'assistant') continue;
      let text = extractTextContent(parsed.content);
      if (role === 'user') text = cleanImportedUserText(text);
      if (isNoiseImportedText(role, text)) continue;
      if (role === 'system') continue;
      const last = out[out.length - 1];
      if (last && last.role === role && role === 'assistant') {
        last.content = `${last.content}\n\n${text}`.trim();
        continue;
      }
      out.push({ role, content: text });
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    try { con?.close(); } catch { /* ignore */ }
  }
}

/** Best-effort history for a CLI session folder. */
export function loadCliHistory(session, { limit = 400 } = {}) {
  if (!session?.sessionId) return [];
  const fromTranscript = readCliTranscriptMessages(session.sessionId, { limit });
  if (fromTranscript.length) return fromTranscript;
  if (session.dir) {
    const fromStore = readCliStoreMessages(session.dir, { limit });
    if (fromStore.length) return fromStore;
  }
  const prompts = Array.isArray(session.prompts) ? session.prompts : [];
  return prompts.slice(-Math.min(40, limit)).map((p) => ({
    role: 'user',
    content: String(p || '').trim(),
  })).filter((m) => m.content);
}

function looksLikeCliStubOnly(chatId) {
  const rows = db.prepare('SELECT role, content FROM messages WHERE chat_id=? ORDER BY id LIMIT 4').all(String(chatId));
  if (!rows.length) return true;
  if (rows.length === 1 && rows[0].role === 'system' && String(rows[0].content || '').includes(CLI_STUB_MARKER)) return true;
  return false;
}

function seedHistoryMessages(chatId, messages) {
  const tx = db.transaction((list) => {
    for (const msg of list) {
      addMessage(chatId, { role: msg.role, content: msg.content });
    }
  });
  tx(messages);
}

/**
 * Sessions started from a real Cursor CLI terminal.
 */
export function listCliSessions({ limit = 200 } = {}) {
  const root = cliChatsRoot();
  let buckets = [];
  try { buckets = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }

  const out = [];
  for (const bucket of buckets) {
    const bucketDir = path.join(root, bucket.name);
    let sessions = [];
    try { sessions = fs.readdirSync(bucketDir, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { continue; }
    for (const s of sessions) {
      const dir = path.join(bucketDir, s.name);
      const meta = readJson(path.join(dir, 'meta.json'));
      if (!meta || meta.isSubagent) continue;
      if (meta.hasConversation === false) continue;
      const prompts = readPromptHistory(dir);
      const firstPrompt = prompts[0] || '';
      const title = String(meta.title || '').trim()
        || cursorStyleTitle(firstPrompt)
        || 'Terminal session';
      out.push({
        sessionId: s.name,
        bucket: bucket.name,
        dir,
        title,
        cwd: meta.cwd || '',
        createdAt: Number(meta.createdAtMs) || 0,
        updatedAt: Number(meta.updatedAtMs) || Number(meta.createdAtMs) || 0,
        promptCount: prompts.length,
        lastPrompt: prompts.length ? prompts[prompts.length - 1] : '',
        prompts,
      });
    }
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out.slice(0, Math.max(1, Math.min(1000, Number(limit) || 200)));
}

export function findCliSession(sessionId) {
  const id = String(sessionId || '');
  if (!id) return null;
  return listCliSessions({ limit: 1000 }).find((s) => s.sessionId === id) || null;
}

function claudeProjectsRoot() {
  return path.join(userHome(), '.claude', 'projects');
}

function decodeClaudeProjectDir(name) {
  const raw = String(name || '');
  if (!raw.startsWith('-')) return raw;
  const slashed = `/${raw.slice(1).replace(/-/g, '/')}`;
  try {
    if (fs.existsSync(slashed) && fs.statSync(slashed).isDirectory()) return slashed;
  } catch {}
  return slashed;
}

function readFileWindow(file, start, length) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const buf = Buffer.alloc(Math.max(0, length));
      const n = fs.readSync(fd, buf, 0, buf.length, start);
      return buf.toString('utf8', 0, n);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function parseClaudeMetaChunk(chunk) {
  const meta = { title: '', cwd: '', lastPrompt: '' };
  const lines = String(chunk || '').split('\n');
  if (lines.length) lines[0] = ''; // likely a mid-line fragment
  for (const line of lines) {
    const raw = line.trim();
    if (!raw.startsWith('{')) continue;
    let obj;
    try { obj = JSON.parse(raw); } catch { continue; }
    const type = String(obj.type || '');
    if (type === 'ai-title' && (obj.aiTitle || obj.title)) {
      meta.title = String(obj.aiTitle || obj.title).slice(0, 80);
    }
    if (obj.cwd && typeof obj.cwd === 'string') meta.cwd = obj.cwd;
    if (type === 'system' && obj.subtype === 'init' && obj.cwd) meta.cwd = obj.cwd;
    if (type === 'last-prompt' && obj.prompt) {
      meta.lastPrompt = String(obj.prompt).slice(0, 240);
    }
    if (type === 'user' && obj.message) {
      const content = obj.message.content;
      let text = '';
      if (typeof content === 'string') text = content;
      else if (Array.isArray(content)) {
        text = content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('');
      }
      text = String(text || '').trim();
      if (text && !text.startsWith('<') && text !== '(no content)') {
        meta.lastPrompt = text.slice(0, 240);
      }
    }
  }
  return meta;
}

/** Lightweight Claude Code sessions from ~/.claude/projects — never ingest full jsonl. */
export function listClaudeSessions({ limit = 200 } = {}) {
  const root = claudeProjectsRoot();
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const folder = path.join(root, dir.name);
    const cwdGuess = decodeClaudeProjectDir(dir.name);
    let files = [];
    try { files = fs.readdirSync(folder); } catch { continue; }
    for (const name of files) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(folder, name);
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      const sessionId = name.replace(/\.jsonl$/i, '');
      const head = readFileWindow(file, 0, 8000);
      const tailStart = Math.max(0, st.size - 24000);
      const tail = readFileWindow(file, tailStart, Math.min(24000, st.size));
      const meta = { ...parseClaudeMetaChunk(head), ...parseClaudeMetaChunk(tail) };
      out.push({
        sessionId,
        title: meta.title || 'Claude Code session',
        cwd: meta.cwd || cwdGuess || userHome(),
        createdAt: Number(st.birthtimeMs) || Number(st.mtimeMs) || 0,
        updatedAt: Number(st.mtimeMs) || 0,
        lastPrompt: meta.lastPrompt || '',
      });
    }
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt);
  return out.slice(0, Math.max(1, Math.min(1000, Number(limit) || 200)));
}

export function findClaudeSession(sessionId) {
  const id = String(sessionId || '');
  if (!id) return null;
  return listClaudeSessions({ limit: 1000 }).find((s) => s.sessionId === id) || null;
}

function mergeStubs(mine, stubs) {
  const all = [...mine.map((c) => ({ ...c, imported: true })), ...stubs];
  all.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  return all;
}

/**
 * Merged sidebar list: dashboard chats first-class, plus not-yet-imported CLI
 * sessions as lightweight stubs (`cli:<uuid>` or `claude:<uuid>`).
 */
export function listAllChats({ includeCli = true, limit = 400, product = 'cursor-agents' } = {}) {
  const prod = normalizeProduct(product);
  const mine = listChats({ limit, product: prod });
  if (!includeCli) return mine.map((c) => ({ ...c, imported: true }));
  const known = new Set(mine.map((c) => c.sessionId).filter(Boolean));
  if (prod === 'claude-code') {
    const stubs = listClaudeSessions({ limit: 300 })
      .filter((s) => !known.has(s.sessionId))
      .map((s) => ({
        id: `claude:${s.sessionId}`,
        sessionId: s.sessionId,
        title: s.title,
        cwd: s.cwd,
        model: 'default',
        mode: 'agent',
        source: 'claude-cli',
        product: 'claude-code',
        pinned: false,
        archived: false,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        messageCount: 0,
        lastPrompt: s.lastPrompt,
        imported: false,
      }));
    return mergeStubs(mine, stubs);
  }
  const stubs = listCliSessions({ limit: 300 })
    .filter((s) => !known.has(s.sessionId))
    .map((s) => ({
      id: `cli:${s.sessionId}`,
      sessionId: s.sessionId,
      title: s.title,
      cwd: s.cwd,
      model: 'auto',
      mode: 'agent',
      source: 'cli',
      product: 'cursor-agents',
      pinned: false,
      archived: false,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messageCount: s.promptCount,
      lastPrompt: s.lastPrompt,
      imported: false,
    }));
  return mergeStubs(mine, stubs);
}

/**
 * Turn a CLI session into a real chat row so it can be resumed and appended to.
 * Prefers agent transcripts / readable store blobs so earlier turns show in the UI.
 */
export function importCliSession(sessionId) {
  const existing = getChatBySession(sessionId);
  if (existing) {
    backfillCliHistory(existing.id);
    return shapeChat(getChat(existing.id));
  }

  const session = findCliSession(sessionId);
  if (!session) return null;

  const chat = createChat({
    title: session.title,
    cwd: session.cwd || userHome(),
    model: 'auto',
    mode: 'agent',
    sessionId: session.sessionId,
    source: 'cli',
    product: 'cursor-agents',
  });

  const history = loadCliHistory(session);
  if (history.length) {
    seedHistoryMessages(chat.id, history);
  } else {
    addMessage(chat.id, {
      role: 'system',
      content: [
        CLI_STUB_MARKER,
        'No readable local transcript was found for this session. The agent still has context via --resume — keep going and it will pick up where you left off.',
      ].join('\n'),
    });
  }
  db.prepare('UPDATE chats SET updated_at=? WHERE id=?').run(session.updatedAt || nowMs(), chat.id);
  return shapeChat(getChat(chat.id));
}

/** Replace stub-only CLI imports with real history when transcripts become available. */
export function backfillCliHistory(chatId) {
  const chat = getChat(chatId);
  if (!chat || chat.source !== 'cli' || !chat.session_id) return false;
  if (!looksLikeCliStubOnly(chat.id)) return false;
  const session = findCliSession(chat.session_id);
  if (!session) return false;
  const history = loadCliHistory(session);
  if (!history.length) return false;
  clearChatMessages(chat.id);
  seedHistoryMessages(chat.id, history);
  db.prepare('UPDATE chats SET updated_at=? WHERE id=?').run(session.updatedAt || chat.updated_at || nowMs(), chat.id);
  return true;
}

const CLAUDE_STUB_MARKER = 'Opened from a Claude Code session.';

export function importClaudeSession(sessionId) {
  const existing = getChatBySession(sessionId);
  if (existing) return shapeChat(getChat(existing.id));

  const session = findClaudeSession(sessionId);
  if (!session) return null;

  const chat = createChat({
    title: session.title || 'Claude Code session',
    cwd: session.cwd || userHome(),
    model: 'default',
    mode: 'agent',
    sessionId: session.sessionId,
    source: 'claude-cli',
    product: 'claude-code',
  });
  addMessage(chat.id, {
    role: 'system',
    content: [
      CLAUDE_STUB_MARKER,
      'Earlier turns stay in the Claude Code session on this machine. New messages continue it with --resume.',
    ].join('\n'),
  });
  db.prepare('UPDATE chats SET updated_at=? WHERE id=?').run(session.updatedAt || nowMs(), chat.id);
  return shapeChat(getChat(chat.id));
}

/** Resolve a real chat id, `cli:<uuid>` stub, or `claude:<uuid>` stub. */
export function resolveChat(idOrStub, { importCli = true } = {}) {
  const raw = String(idOrStub || '');
  if (!raw) return null;
  if (raw.startsWith('cli:')) {
    const sessionId = raw.slice(4);
    const known = getChatBySession(sessionId);
    if (known) {
      backfillCliHistory(known.id);
      return getChat(known.id);
    }
    if (!importCli) return null;
    const imported = importCliSession(sessionId);
    return imported ? getChat(imported.id) : null;
  }
  if (raw.startsWith('claude:')) {
    const sessionId = raw.slice(7);
    const known = getChatBySession(sessionId);
    if (known) return getChat(known.id);
    if (!importCli) return null;
    const imported = importClaudeSession(sessionId);
    return imported ? getChat(imported.id) : null;
  }
  const chat = getChat(raw);
  if (chat?.source === 'cli') backfillCliHistory(chat.id);
  return chat ? getChat(chat.id) : null;
}

export default db;
