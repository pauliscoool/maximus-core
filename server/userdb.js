import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import { dataDir } from './platform.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(dataDir(), 'users.db'));

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    endpoint TEXT NOT NULL,
    subscription TEXT NOT NULL,
    apps TEXT NOT NULL DEFAULT '[]',
    createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
    UNIQUE(username, endpoint)
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    firstName TEXT NOT NULL,
    lastName TEXT,
    email TEXT UNIQUE NOT NULL COLLATE NOCASE,
    passwordHash TEXT NOT NULL,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS user_settings (
    userId INTEGER PRIMARY KEY,
    data TEXT NOT NULL DEFAULT '{}',
    updatedAt INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    action TEXT NOT NULL,
    detail TEXT,
    createdAt INTEGER NOT NULL DEFAULT (unixepoch()),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
  );
`);

export const pushStmts = {
  upsert: db.prepare(`INSERT INTO push_subscriptions (username, endpoint, subscription, apps)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(username, endpoint) DO UPDATE SET subscription = excluded.subscription, apps = excluded.apps`),
  get:    db.prepare('SELECT subscription, apps FROM push_subscriptions WHERE username = ? AND endpoint = ?'),
  delete: db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?'),
  for:    db.prepare('SELECT subscription, apps FROM push_subscriptions WHERE username = ?'),
};

export const stmts = {
  findByEmail:   db.prepare('SELECT * FROM users WHERE lower(trim(email)) = lower(trim(?))'),
  findById:      db.prepare('SELECT id, firstName, lastName, email, createdAt FROM users WHERE id = ?'),
  insert:        db.prepare('INSERT INTO users (firstName, lastName, email, passwordHash) VALUES (?, ?, ?, ?)'),
  updateName:    db.prepare('UPDATE users SET firstName = ?, lastName = ? WHERE id = ?'),
  countAll:      db.prepare('SELECT COUNT(*) AS c FROM users'),
  getSettings:   db.prepare('SELECT data FROM user_settings WHERE userId = ?'),
  upsertSettings:db.prepare('INSERT INTO user_settings (userId, data, updatedAt) VALUES (?, ?, unixepoch()) ON CONFLICT(userId) DO UPDATE SET data = excluded.data, updatedAt = unixepoch()'),
  logAction:     db.prepare('INSERT INTO user_actions (userId, action, detail) VALUES (?, ?, ?)'),
  recentActions: db.prepare('SELECT action, detail, createdAt FROM user_actions WHERE userId = ? ORDER BY createdAt DESC LIMIT 50'),
};

export default db;
