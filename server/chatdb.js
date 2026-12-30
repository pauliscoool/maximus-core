import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { dataDir } from './platform.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(dataDir(), 'chats.db'));
// WAL + NORMAL: avoid FULL-sync fsync stalls when the disk is busy (e.g. nightly backups).
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');

db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'New chat',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS project_config (
    conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
    preview_html TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
  CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ai_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,            -- 'model' or 'search'
    provider TEXT NOT NULL,
    name TEXT NOT NULL,
    base TEXT NOT NULL DEFAULT '',
    key TEXT NOT NULL DEFAULT ''
  );
`);
// Attached files and pictures of a question, or the steps and thinking behind an answer (JSON).
if (!db.pragma('table_info(messages)').some((c) => c.name === 'extra')) db.exec('ALTER TABLE messages ADD COLUMN extra TEXT');
// Whose it is: 0 is the owner, other numbers are the people they added (users.js).
for (const table of ['conversations', 'memories']) {
  if (!db.pragma(`table_info(${table})`).some((c) => c.name === 'user_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN user_id INTEGER NOT NULL DEFAULT 0`);
}
try { fs.chmodSync(path.join(dataDir(), 'chats.db'), 0o600); } catch {} // it holds API keys

// Prune conversations older than 30 days on startup
const pruneAge = Date.now() - (30 * 24 * 60 * 60 * 1000);
db.prepare('DELETE FROM conversations WHERE updated_at < ?').run(pruneAge);


export function createConversation(title = 'New chat', user = 0) {
  const id = randomUUID();
  const now = Date.now();
  db.prepare('INSERT INTO conversations (id, title, created_at, updated_at, user_id) VALUES (?,?,?,?,?)').run(id, title, now, now, user);
  return id;
}

export function listConversations(user = 0) {
  return db.prepare('SELECT id, title, created_at, updated_at FROM conversations WHERE user_id=? ORDER BY updated_at DESC LIMIT 100').all(user);
}

/** True when this chat belongs to this person. A chat that does not exist yet becomes theirs with `make`. */
export function ownsChat(id, user, { make = false } = {}) {
  const row = db.prepare('SELECT user_id FROM conversations WHERE id=?').get(id);
  if (!row && make) ensureConversation(id, user);
  return row ? row.user_id === user : make;
}

export function forgetPerson(user) {
  if (!user) return;
  db.prepare('DELETE FROM conversations WHERE user_id=?').run(user);
  db.prepare('DELETE FROM memories WHERE user_id=?').run(user);
}

export function getConversation(id) {
  return db.prepare('SELECT * FROM conversations WHERE id=?').get(id);
}

export function renameConversation(id, title) {
  db.prepare('UPDATE conversations SET title=?, updated_at=? WHERE id=?').run(title, Date.now(), id);
}

export function deleteConversation(id) {
  db.prepare('DELETE FROM conversations WHERE id=?').run(id);
}

const withExtra = (m) => ({ ...m, extra: m.extra ? JSON.parse(m.extra) : undefined });

/** Everything shown in a chat, with what is attached to each message. */
export function getFullMessages(conversationId) {
  return db.prepare('SELECT role, content, created_at, extra FROM messages WHERE conversation_id=? ORDER BY id').all(conversationId).map(withExtra);
}

/** What the AI is sent: the newest summary, if there is one, and everything after it. */
export function getThread(conversationId) {
  return db.prepare(`SELECT role, content, extra FROM messages WHERE conversation_id=@id
    AND id >= COALESCE((SELECT MAX(id) FROM messages WHERE conversation_id=@id AND role='system'), 0) ORDER BY id`).all({ id: conversationId }).map(withExtra);
}

/** Takes a chat back to just before its last question with this text (Edit and Resend, Try again). */
export function rewindTo(conversationId, text) {
  const row = db.prepare("SELECT id, extra FROM messages WHERE conversation_id=? AND role='user' AND content=? ORDER BY id DESC LIMIT 1").get(conversationId, text);
  if (row) db.prepare('DELETE FROM messages WHERE conversation_id=? AND id>=?').run(conversationId, row.id);
  return row ? { files: withExtra(row).extra?.files } : null;
}

/** Looks through past chats for all of these words. */
export function searchMessages(query, except, user = 0, limit = 8) {
  const words = String(query).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return [];
  const like = words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  return db.prepare(`SELECT c.title, m.role, m.content, m.created_at FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.conversation_id != ? AND c.user_id = ? AND ${words.map(() => "m.content LIKE ? ESCAPE '\\'").join(' AND ')} ORDER BY m.id DESC LIMIT ?`).all(except || '', user, ...like, limit);
}

/** Chats of this person with all of these words in the name or in one message, with a piece of that message. */
export function searchChats(words, user = 0, limit = 8) {
  if (!words.length) return [];
  const like = words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`);
  const every = (column) => words.map(() => `${column} LIKE ? ESCAPE '\\'`).join(' AND ');
  return db.prepare(`SELECT * FROM (SELECT c.id, c.title, c.updated_at, ${every('c.title')} AS named,
    (SELECT m.content FROM messages m WHERE m.conversation_id = c.id AND m.role != 'system' AND ${every('m.content')} ORDER BY m.id DESC LIMIT 1) AS hit
    FROM conversations c WHERE c.user_id = ?) WHERE named OR hit IS NOT NULL ORDER BY named DESC, updated_at DESC LIMIT ?`).all(...like, ...like, user, limit)
    .map(({ id, title, hit }) => {
      const text = (hit || '').replace(/\s+/g, ' '), at = Math.max(0, text.toLowerCase().indexOf(words[0]) - 30);
      return { id, title, text: (at ? '…' : '') + text.slice(at, at + 110) };
    });
}

export const listMemories = (user = 0) => db.prepare('SELECT id, text, created_at FROM memories WHERE user_id=? ORDER BY id').all(user);
export function addMemory(text, user = 0) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!clean) return null;
  const known = listMemories(user);
  const same = known.find((m) => m.text.toLowerCase() === clean.toLowerCase());
  if (same) return same;
  if (known.length >= 200) throw new Error('Memory is full (200 notes). Remove some first.');
  return { id: Number(db.prepare('INSERT INTO memories (text, created_at, user_id) VALUES (?,?,?)').run(clean, Date.now(), user).lastInsertRowid), text: clean };
}
export const deleteMemory = (id, user = 0) => db.prepare('DELETE FROM memories WHERE id=? AND user_id=?').run(Number(id), user).changes > 0;
export const clearMemories = (user = 0) => db.prepare('DELETE FROM memories WHERE user_id=?').run(user).changes;

export const savedConnections = (kind) => db.prepare('SELECT * FROM ai_connections WHERE kind=? ORDER BY id').all(kind);
export const addConnection = ({ kind, provider, name, base = '', key = '' }) =>
  Number(db.prepare('INSERT INTO ai_connections (kind, provider, name, base, key) VALUES (?,?,?,?,?)').run(kind, provider, name, base, key).lastInsertRowid);
export const deleteConnection = (id) => db.prepare('DELETE FROM ai_connections WHERE id=?').run(Number(id)).changes > 0;

export function getMessages(conversationId) {
  return db.prepare('SELECT role, content FROM messages WHERE conversation_id=? ORDER BY id').all(conversationId);
}

export function ensureConversation(id, user = 0) {
  const existing = db.prepare('SELECT id FROM conversations WHERE id=?').get(id);
  if (!existing) {
    const now = Date.now();
    db.prepare('INSERT INTO conversations (id, title, created_at, updated_at, user_id) VALUES (?,?,?,?,?)').run(id, 'New chat', now, now, user);
  }
}

export function appendMessage(conversationId, role, content, extra) {
  ensureConversation(conversationId);
  db.prepare('INSERT INTO messages (conversation_id, role, content, created_at, extra) VALUES (?,?,?,?,?)')
    .run(conversationId, role, content, Date.now(), extra ? JSON.stringify(extra) : null);
  db.prepare('UPDATE conversations SET updated_at=? WHERE id=?').run(Date.now(), conversationId);
  db.prepare('DELETE FROM conversations WHERE updated_at < ?').run(Date.now() - (30 * 24 * 60 * 60 * 1000));
}

export function autoTitle(conversationId, userMessage) {
  const existing = db.prepare('SELECT title FROM conversations WHERE id=?').get(conversationId);
  if (existing && existing.title === 'New chat') {
    const title = userMessage.slice(0, 60).trim();
    db.prepare('UPDATE conversations SET title=? WHERE id=?').run(title, conversationId);
  }
}

export function getProject(conversationId) {
  return db.prepare('SELECT preview_html, updated_at FROM project_config WHERE conversation_id=?').get(conversationId) || { preview_html: '', updated_at: 0 };
}

export function saveProject(conversationId, previewHtml) {
  ensureConversation(conversationId);
  db.prepare(`
    INSERT INTO project_config (conversation_id, preview_html, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(conversation_id) DO UPDATE SET preview_html=excluded.preview_html, updated_at=excluded.updated_at
  `).run(conversationId, previewHtml, Date.now());
}

const ASSISTANT_ERROR_RE = /(?:^|\n)\s*(?:Error:|Unavailable|ASSISTANT_LOCKED|Assistant AI is optional|not configured|Failed to|timed out)/i;
const GENERIC_TITLES = new Set(['New chat', 'Server Assistant', 'Untitled']);

export function inspectConversations({ limit = 50 } = {}) {
  const convos = listConversations().slice(0, limit);
  const issues = [];
  const conversations = [];
  let empty = 0;
  let noAssistant = 0;
  let errorReplies = 0;
  let staleTitles = 0;
  let warn = 0;
  let fail = 0;
  let pass = 0;

  for (const c of convos) {
    const messages = getMessages(c.id);
    const users = messages.filter((m) => m.role === 'user');
    const asst = messages.filter((m) => m.role === 'assistant');
    const flags = [];
    let status = 'pass';

    if (!messages.length) {
      flags.push('empty');
      status = 'fail';
      empty++;
    } else if (!asst.length && users.length) {
      flags.push('no-assistant-reply');
      status = 'warn';
      noAssistant++;
    } else if (!users.length && asst.length) {
      flags.push('assistant-only');
      status = 'warn';
    }

    const last = messages[messages.length - 1];
    if (last?.role === 'user') {
      flags.push('stuck-incomplete');
      if (status === 'pass') status = 'warn';
      if (!flags.includes('no-assistant-reply')) noAssistant++;
    }

    if (GENERIC_TITLES.has(c.title || 'New chat') && messages.length) {
      flags.push('stale-title');
      staleTitles++;
      if (status === 'pass') status = 'warn';
    }

    for (const m of asst) {
      const text = String(m.content || '');
      if (!text.trim()) {
        flags.push('empty-assistant-reply');
        if (status === 'pass') status = 'warn';
        continue;
      }
      if (ASSISTANT_ERROR_RE.test(text) || text.includes('"error"')) {
        flags.push('assistant-error');
        status = 'fail';
        errorReplies++;
        break;
      }
      if (users.length && text.trim().length < 8) {
        flags.push('truncated-or-empty-reply');
        if (status === 'pass') status = 'warn';
      }
    }

    if (status === 'fail') fail++;
    else if (status === 'warn') warn++;
    else pass++;

    const uniqueFlags = [...new Set(flags)];
    const row = {
      id: c.id,
      title: c.title || 'Untitled',
      updated_at: c.updated_at,
      updatedAt: c.updated_at,
      messageCount: messages.length,
      userCount: users.length,
      assistantCount: asst.length,
      status,
      flags: uniqueFlags,
      issue: uniqueFlags.join(', ') || status,
    };
    if (uniqueFlags.length) issues.push(row);
    conversations.push(row);
  }

  const health = fail ? 'bad' : warn ? 'warn' : 'ok';
  return {
    health,
    checkedAt: new Date().toISOString(),
    stats: {
      scanned: convos.length,
      pass,
      warn,
      fail,
      empty,
      noAssistant,
      errorReplies,
      staleTitles,
    },
    issues,
    conversations,
  };
}
