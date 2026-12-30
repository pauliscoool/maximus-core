import './hide-windows.js'; // first: before anything can start a program
import express from 'express';
import { cleanUrls } from './clean-urls.js';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import os from 'os';
import cron from 'node-cron';
import dotenv from 'dotenv';
import multer from 'multer';
import session from 'express-session';
import SqliteStore from 'better-sqlite3-session-store';
import Database from 'better-sqlite3';
import bcrypt from 'bcrypt';
import db, { stmts as userStmts, pushStmts } from './userdb.js';
import { rateLimit } from 'express-rate-limit';
import compression from 'compression';
import { talkItOut, talkItOutAudio, compactChat, askOnce } from './claude.js';
import { attachChatRoutes } from './chat-api.js';
import { createConversation, listConversations, getConversation, renameConversation, deleteConversation, getMessages, getFullMessages, getProject, saveProject, inspectConversations, ownsChat } from './chatdb.js';
import { getAuthUrl, saveTokens, isAuthorized, createTask, fetchRecentEmails, fetchTodayEvents, fetchOpenTasks } from './google.js';
import { fetchDailyVerse } from './bible.js';
import { assembleBriefing } from './briefing.js';
import { load as loadSettings, save as saveSettings, DEFAULTS as settingsDefaults } from './settings.js';
import { attachThemes } from './theme-css.js';
import { attachLanguage } from './language.js';
import { attachTerminalServer, getTerminalSessions, deleteSession, getTerminalStates, renameSession, getTerminalUiState, saveTerminalUiState, setTerminalDoneNotifier } from './terminal.js';
import { getAgySession } from './agy.js';
import { exec as execCb, execFile, spawn } from 'child_process';
import crypto from 'crypto';
import { promisify } from 'util';
import { createReadStream } from 'fs';
import { stat, readdir, rename, unlink, mkdir, copyFile, rm, writeFile } from 'fs/promises';
import webpush from 'web-push';
import { createRequire } from 'module';
import { IS_WINDOWS, defaultAllowedRoots, userHome, dataDir, isProtectedPath } from './platform.js';
import { attachSystemStats } from './system-stats.js';
import { attachOptimize } from './optimize.js';
import { attachSearch } from './search.js';
import { attachStartup } from './startup.js';
import { attachLogRoutes } from './log-sources.js';
import { attachNetworkOverview } from './network-overview.js';
import { attachSetupRoutes, setupCode } from './setup.js';
import { attachUpdateRoutes } from './app-updates.js';
import { attachPrivateAccess, createPrivateServer, listenPrivately } from './private-access.js';
import { attachDesktopSocket, attachServerDesktop } from './server-desktop.js';
import { assistantAllowed, licenseStatusPayload, writeLicense, clearLicense, readLicense } from './license.js';
import { attachCursorChatApi } from './cursor-chat-api.js';
import { attachUsers, can, chatOwner, describe, guard, mayEnter, memberFilter, memberPath, memberRoots, memberSees, signIn, signOut, socketAllowed, userById } from './users.js';
const require = createRequire(import.meta.url);
const { ZipArchive } = require('archiver'); // v8 exports classes, not a function
const execRaw = promisify(execCb);
const execFileRaw = promisify(execFile);

dotenv.config();
// Settings saved from the app live in the data folder, which can differ from the working folder.
dotenv.config({ path: path.join(dataDir(), '.env') });

// Terminal daemon glitches must never take down the whole assistant
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err?.stack || err);
});
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err?.stack || err);
});

const startedAt = Date.now();
let listening = false;
let bootPhase = 'starting';
console.log('[boot] core module evaluating');

// ── Web Push (VAPID) ──────────────────────────────────────────────────────────
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    process.env.VAPID_CONTACT || 'mailto:admin@example.com',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY
  );
}

// Live SSE notification streams (Windows desktop app can't use Web Push, so it
// listens on /api/dash-push/stream instead). Each client: { res, keys:Set<string> }
const pushSseClients = new Set();

function sendPushSse(usernameKey, payload) {
  if (!pushSseClients.size) return;
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of pushSseClients) {
    if (usernameKey !== null && !client.keys.has(usernameKey)) continue;
    try { client.res.write(line); } catch {}
  }
}

function parsePushApps(raw) {
  try {
    const apps = JSON.parse(raw || '[]');
    return Array.isArray(apps) ? apps.filter((a) => typeof a === 'string') : [];
  } catch {
    return [];
  }
}

function savePushSub(username, subscription, extraApp) {
  let apps = [];
  try {
    const row = pushStmts.get.get(username, subscription.endpoint);
    apps = parsePushApps(row?.apps);
  } catch {}
  if (extraApp && !apps.includes(extraApp)) apps.push(extraApp);
  pushStmts.upsert.run(username, subscription.endpoint, JSON.stringify(subscription), JSON.stringify(apps));
}

function sendPushToUser(username, payload, { app, sse = true } = {}) {
  const subs = pushStmts.for.all(username);
  for (const row of subs) {
    try {
      const apps = parsePushApps(row.apps);
      if (app) {
        const effective = apps.length ? apps : ['dashboard'];
        if (!effective.includes(app)) continue;
      }
      const sub = JSON.parse(row.subscription);
      webpush.sendNotification(sub, JSON.stringify(payload)).catch(err => {
        if (err.statusCode === 410 || err.statusCode === 404) {
          pushStmts.delete.run(sub.endpoint);
        }
      });
    } catch {}
  }
  if (sse) sendPushSse(username, payload);
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// Tailscale terminates HTTPS and forwards here: needed for secure cookies and correct addresses.
app.set('trust proxy', 'loopback');
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'microphone=(self), camera=()');
  next();
});

app.use(cleanUrls);

app.use(compression({
  threshold: 1024,
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  }
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Windows server v1: game-server control stays on the Linux home server

// ── Sessions (SQLite-backed so they survive restarts) ─────────────────────────
const SessionStore = SqliteStore(session);
const sessionDb = new Database(path.join(dataDir(), 'sessions.db'));
sessionDb.pragma('journal_mode = WAL');
sessionDb.pragma('synchronous = NORMAL');
function sessionSecret() {
  const set = String(process.env.SESSION_SECRET || '').trim();
  if (set) return set;
  // Fresh install: make one and keep it, so sign-ins survive restarts.
  const secret = crypto.randomBytes(32).toString('hex');
  writeDataEnvVar('SESSION_SECRET', secret);
  return secret;
}

const sessionMiddleware = session({
  store: new SessionStore({ client: sessionDb, expired: { clear: true, intervalMs: 900000 } }),
  secret: sessionSecret(),
  resave: false,
  saveUninitialized: false,
  proxy: true,
  cookie: {
    httpOnly: true,
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    sameSite: 'lax',
    secure: process.env.SESSION_COOKIE_SECURE === 'false' ? false : 'auto',
  },
});
app.use(sessionMiddleware);
app.use(guard); // who this is and what they may do (users.js)

// Signed-out visitors get the sign-in (or first-run) page, never an empty dashboard.
const OPEN_PAGES = new Set(['/setup.html', '/login.html', '/offline.html', '/install-android.html', '/join.html']);
app.use((req, res, next) => {
  const isPage = req.method === 'GET' && /(\/|\.html)$/i.test(req.path);
  return isPage && !OPEN_PAGES.has(req.path) ? requireAuth(req, res, next) : next();
});

// Everything under /api needs a sign-in, except what has to work before one.
const OPEN_API = /^\/api\/(auth\/(bootstrap|status)|ready|join|language|updates\/latest|client-version|desktop-updates\/[a-z-]+)$/;
app.use(['/api', '/auth/google'], (req, res, next) => (
  OPEN_API.test(req.originalUrl.split('?')[0]) ? next() : requireAuth(req, res, next)
));

// ── Login rate limiter — 5 attempts per 15 min ────────────────────────────────
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  handler: (req, res) => res.redirect('/login?locked=1'),
  skipSuccessfulRequests: true,
});

// ── Auth middleware ───────────────────────────────────────────────────────────
function requireAuth(req, res, next) {
  if (req.session?.userId || req.session?.authenticated) return next();
  const isApi = (req.path && req.path.startsWith('/api/')) || (req.originalUrl && req.originalUrl.startsWith('/api/'));
  if (isApi) return res.status(401).json({ error: 'Not authenticated' });
  res.redirect('/login');
}

attachLanguage(app, { requireAuth, userCount, clientDir: path.join(__dirname, '..', 'client') });
const themedStatic = attachThemes(app, { requireAuth, clientDir: path.join(__dirname, '..', 'client') });

// ── Login routes (the owner is created at /setup, others join with a link: users.js) ─────────────────────────
function userCount() {
  try { return Number(userStmts.countAll.get()?.c || 0); } catch { return 0; }
}

function signupCodeRequired() {
  return String(process.env.SIGNUP_CODE || '').trim().length > 0;
}

function writeDataEnvVar(key, value) {
  value = String(value).replace(/[\r\n]+/g, ''); // one value, one line
  const envFile = path.join(dataDir(), '.env');
  let text = '';
  try { text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : ''; } catch { text = ''; }
  const lines = text.split(/\r?\n/);
  let found = false;
  const next = lines.map((line) => {
    if (line.startsWith(`${key}=`)) {
      found = true;
      return `${key}=${value}`;
    }
    return line;
  });
  if (!found) next.push(`${key}=${value}`);
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(envFile, next.filter((l, i, a) => l || i < a.length - 1).join('\n').replace(/\n*$/, '\n'), { encoding: 'utf8', mode: 0o600 });
  process.env[key] = value;
}

app.get('/api/auth/bootstrap', (req, res) => {
  const users = userCount();
  res.json({
    hasUsers: users > 0,
    codeRequired: false,
    firstAdminOpen: users === 0,
    signupEnabled: false,
    brand: 'Maximus Core',
  });
});

app.get('/login', (req, res) => {
  if (req.session?.userId) return res.redirect('/dashboard.html');
  if (userCount() === 0) return res.redirect('/setup');
  res.sendFile(path.join(__dirname, '..', 'client', 'login.html'));
});

attachSetupRoutes(app, {
  userCount,
  insertUser: (first, last, email, hash) => Number(userStmts.insert.run(first, last, email, hash).lastInsertRowid),
  writeEnv: writeDataEnvVar,
  clientDir: path.join(__dirname, '..', 'client'),
});

attachUsers(app, { requireAuth });
attachPrivateAccess(app, PORT);
attachServerDesktop(app);
attachUpdateRoutes(app); // sign-in required: everything under /api is guarded above

app.get('/setup-security', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'client', 'setup-security.html'));
});

app.post('/auth/login', loginLimiter, async (req, res) => {
  const { email } = req.body, password = String(req.body?.password || '');
  const normalized = String(email || '').trim().toLowerCase();
  // Case-insensitive email match (SQLite default LIKE is CI for ASCII)
  const user = userStmts.findByEmail.get(normalized)
    || db.prepare('SELECT * FROM users WHERE lower(trim(email)) = ?').get(normalized);
  const nextRaw = String(req.body?.next || req.query?.next || '').trim();
  const nextPath = nextRaw.startsWith('/') && !nextRaw.startsWith('//') ? nextRaw : '/dashboard.html';
  if (!user?.passwordHash) return res.redirect('/login?error=1');
  const validPass = await bcrypt.compare(password, user.passwordHash);
  if (!validPass) return res.redirect('/login?error=1');
  if (!mayEnter(userById(user.id))) return res.redirect('/login?error=off');
  await signIn(req, user.id);
  userStmts.logAction.run(user.id, 'login', req.ip);
  return res.redirect(nextPath);
});


app.post('/auth/signup', loginLimiter, (req, res) => {
  return res.redirect('/login?error=signup');
});

app.post('/auth/set-signup-code', requireAuth, express.urlencoded({ extended: false }), (req, res) => {
  const skip = String(req.body?.skip || '') === '1';
  if (skip) return res.redirect('/dashboard.html');
  const code = String(req.body?.code || '').trim();
  if (code && code.length < 4) {
    return res.redirect('/setup-security?error=short');
  }
  if (code) writeDataEnvVar('SIGNUP_CODE', code);
  return res.redirect('/dashboard.html');
});

app.post('/auth/logout', signOut);
app.get('/logout', signOut);


// ── Dashboard push (same VAPID keys; stored as dash:<userId>) ─────────────────
function dashPushUsername(req) {
  if (!req.session?.userId) return null;
  return `dash:${req.session.userId}`;
}

app.get('/api/dash-push/vapid-key', requireAuth, (req, res) => {
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || '' });
});

app.post('/api/dash-push/subscribe', requireAuth, (req, res) => {
  const me = dashPushUsername(req);
  if (!me) return res.status(401).json({ error: 'Not authenticated' });
  const { subscription, app } = req.body;
  if (!subscription?.endpoint) return res.status(400).json({ error: 'Missing subscription' });
  const channel = app === 'cursor-agents' ? 'cursor-agents' : 'dashboard';
  savePushSub(me, subscription, channel);
  res.json({ ok: true });
});

app.post('/api/dash-push/unsubscribe', requireAuth, (req, res) => {
  const { endpoint } = req.body;
  if (endpoint) pushStmts.delete.run(endpoint);
  res.json({ ok: true });
});

// Live notification stream for the desktop app (Electron has no Web Push service).
// Delivers the exact same payloads sendPushToUser emits.
app.get('/api/dash-push/stream', requireAuth, (req, res) => {
  const keys = new Set();
  const dashKey = dashPushUsername(req);
  if (dashKey) keys.add(dashKey);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

  const client = { res, keys };
  pushSseClients.add(client);
  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch {}
  }, 25000);

  req.on('close', () => {
    clearInterval(heartbeat);
    pushSseClients.delete(client);
  });
});

/** Preference: whether terminal-done pushes are enabled for this dashboard user */
function readTermNotifyEnabled(userId) {
  try {
    const row = userStmts.getSettings.get(userId);
    if (!row?.data) return false;
    const data = JSON.parse(row.data);
    return !!data.termDoneNotify;
  } catch {
    return false;
  }
}

function writeTermNotifyEnabled(userId, enabled) {
  let data = {};
  try {
    const row = userStmts.getSettings.get(userId);
    if (row?.data) data = JSON.parse(row.data) || {};
  } catch {
    data = {};
  }
  data.termDoneNotify = !!enabled;
  userStmts.upsertSettings.run(userId, JSON.stringify(data));
}

function readAgentNotifyEnabled(userId) {
  try {
    const row = userStmts.getSettings.get(userId);
    if (!row?.data) return false;
    const data = JSON.parse(row.data);
    return !!(data.agentDoneNotify);
  } catch {
    return false;
  }
}

function writeAgentNotifyEnabled(userId, enabled) {
  let data = {};
  try {
    const row = userStmts.getSettings.get(userId);
    if (row?.data) data = JSON.parse(row.data) || {};
  } catch {
    data = {};
  }
  data.agentDoneNotify = !!enabled;
  userStmts.upsertSettings.run(userId, JSON.stringify(data));
}

app.get('/api/dash-push/term-notify', requireAuth, (req, res) => {
  res.json({ enabled: readTermNotifyEnabled(req.session.userId) });
});

app.post('/api/dash-push/term-notify', requireAuth, (req, res) => {
  const enabled = !!req.body?.enabled;
  writeTermNotifyEnabled(req.session.userId, enabled);
  res.json({ ok: true, enabled });
});

app.get('/api/dash-push/agent-notify', requireAuth, (req, res) => {
  res.json({ enabled: readAgentNotifyEnabled(req.session.userId) });
});

app.post('/api/dash-push/agent-notify', requireAuth, (req, res) => {
  const enabled = !!req.body?.enabled;
  writeAgentNotifyEnabled(req.session.userId, enabled);
  res.json({ ok: true, enabled });
});

setTerminalDoneNotifier(({ termId, label, reason, exitCode }) => {
  // Dashboard terminals must not send push/toasts — only Max Agents does.
  return;
});


// ── Current user API ──────────────────────────────────────────────────────────
// Build id of the served client files. Pages poll this and show the "Update available" banner
// (client/update-banner.js) when it changes, so live UI edits reach open apps without a manual reload.
let clientVersionCache = { at: 0, id: null };
function computeClientVersion() {
  const now = Date.now();
  if (clientVersionCache.id && now - clientVersionCache.at < 3000) return clientVersionCache.id;
  const root = path.join(__dirname, '..', 'client');
  const h = crypto.createHash('sha1');
  let newest = 0;
  const walk = (dir, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    for (const e of entries) {
      if (/\.(backup|bak[^/]*|log)$/i.test(e.name) || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 3) walk(full, depth + 1); continue; }
      try { const st = fs.statSync(full); h.update(`${path.relative(root, full)}:${st.size}:${Math.floor(st.mtimeMs)};`); if (st.mtimeMs > newest) newest = st.mtimeMs; } catch {}
    }
  };
  walk(root, 0);
  clientVersionCache = { at: now, id: h.digest('hex').slice(0, 12), builtAt: Math.floor(newest) };
  return clientVersionCache.id;
}
app.get('/api/client-version', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const id = computeClientVersion();
  res.json({ id, builtAt: clientVersionCache.builtAt || null });
});

app.get('/api/me', (req, res) => {
  const user = userStmts.findById.get(req.session.userId);
  if (!user) return res.status(401).json({ error: 'Not found' });
  res.json({
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    email: user.email,
    ...describe(req.user),
    license: licenseStatusPayload(),
  });
});

app.get('/api/agentone/launch', requireAuth, (req, res) => {
  const scriptPath = path.join(__dirname, 'agentone.js');
  const quoted = JSON.stringify(scriptPath);
  res.json({
    ok: true,
    scriptPath,
    cmd: `node ${quoted}`,
    port: Number(PORT) || Number(process.env.PORT) || 47821,
  });
});

/** Seed Agent One with the authenticated terminal list (avoids unauthenticated CLI fetch). */
app.post('/api/agentone/seed', requireAuth, (req, res) => {
  const managerTermId = String(req.body?.managerTermId || '').trim();
  if (!managerTermId) return res.status(400).json({ error: 'managerTermId required' });
  let list = [];
  try {
    list = getTerminalSessions()
      .filter((t) => t && t.id && t.id !== managerTermId)
      .map((t) => ({ id: t.id, label: t.label || t.id }));
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Could not list terminals' });
  }
  const seedPath = path.join(os.tmpdir(), `assistant-agentone-terms-${managerTermId}.json`);
  try {
    fs.writeFileSync(seedPath, JSON.stringify({ at: Date.now(), terminals: list }), 'utf8');
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Could not write seed' });
  }
  res.json({ ok: true, seedPath, count: list.length });
});

app.get('/api/ready', (req, res) => {
  const authed = !!(req.session?.userId || req.session?.authenticated);
  const payload = {
    ok: listening,
    listening,
    phase: bootPhase,
    uptimeMs: Date.now() - startedAt,
  };
  if (authed) {
    try { payload.terminals = getTerminalSessions().length; } catch { payload.terminals = 0; }
    try { payload.conversations = listConversations(chatOwner(req.user)).length; } catch { payload.conversations = 0; }
  } else {
    payload.terminals = null;
    payload.conversations = null;
  }
  res.json(payload);
});

app.get('/api/license', requireAuth, (req, res) => {
  res.json(licenseStatusPayload());
});

app.post('/api/license', requireAuth, (req, res) => {
  const key = String(req.body?.key || '').trim();
  if (key.length < 8) return res.status(400).json({ error: 'License key too short' });
  const saved = writeLicense({
    key,
    email: req.body?.email || '',
    plan: req.body?.plan || 'assistant',
    status: 'active',
  });
  res.json({ ok: true, license: licenseStatusPayload(), saved: { plan: saved.plan } });
});

app.delete('/api/license', requireAuth, (req, res) => {
  clearLicense();
  res.json({ ok: true, license: licenseStatusPayload() });
});

app.get('/api/updates/latest', (req, res) => {
  const channel = String(req.query.channel || 'server');
  const base = process.env.MAXIMUS_UPDATES_URL
    || '';
  res.json({
    channel,
    manifestUrl: base,
    // Local stub until website hosts signed manifests
    version: process.env.MAXIMUS_APP_VERSION || '1.2.0',
    setupUrl: null,
    notes: 'Configure MAXIMUS_UPDATES_URL to your website updates manifest.',
  });
});

// ── Static files — always public, no-cache for HTML/JS/CSS ───────────────────
const staticOpts = {
  setHeaders(res, filePath) {
    const p = String(filePath || '');
    // App shell: short cache + must-revalidate (SW also keeps a copy)
    if (p.endsWith('.html') || p.endsWith('/sw.js') || p.endsWith('manifest.json')) {
      res.setHeader('Cache-Control', 'no-cache');
      return;
    }
    // JS/CSS/images: allow brief browser cache, so a changed logo shows up; SW does stale-while-revalidate / network-first
    if (/\.(js|css|png|jpg|jpeg|gif|webp|svg|ico)$/i.test(p)) {
      res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
      return;
    }
    // Fonts: long cache
    if (/\.(woff2?|ttf|eot)$/i.test(p)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    }
  }
};
// Full-shell Terminal page — login required before the page itself is served
app.get('/terminal.html', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'client', 'terminal.html'));
});

app.get(['/opencode', '/opencode.html'], requireAuth, (req, res) => {
  const qs = req.query.prompt ? `?product=opencode&prompt=${encodeURIComponent(req.query.prompt)}` : '?product=opencode';
  res.redirect(302, `/cursor-agents.html${qs}`);
});

app.use(themedStatic); // .html and .css get the chosen theme (theme-css.js)
app.use(express.static(path.join(__dirname, '..', 'client'), staticOpts));
// Windows CLIENT auto-update packages (latest.json + zip artifacts)
app.use('/desktop-updates', express.static(path.join(__dirname, '..', 'desktop-updates'), {
  fallthrough: true,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.json')) res.setHeader('Cache-Control', 'no-store');
  },
}));
app.use('/desktop-updates', (req, res) => res.status(404).json({ error: 'Update artifact not found' }));
// Public + private Maximus Setup.exe update manifests (website / Tailscale home)
{
  const updatesRoot = path.join(process.env.HOME || userHome(), 'Downloads', 'Maximus PUBLIC', 'updates');
  app.use('/maximus-updates', express.static(updatesRoot, {
    fallthrough: true,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.json')) res.setHeader('Cache-Control', 'no-store');
      if (filePath.endsWith('.exe')) res.setHeader('Cache-Control', 'public, max-age=300');
    },
  }));
}
app.use('/vendor/lucide', express.static(path.join(__dirname, '..', 'node_modules', 'lucide-static'), {
  maxAge: '7d', immutable: true,
}));

// ── Desktop app update registry (latest.json on disk; push every 5h) ──
const DESKTOP_UPDATE_PUSH_MS = 5 * 60 * 60 * 1000;
const desktopRegistrations = new Map(); // machineId -> { product, version, lastSeen }
const desktopSseClients = new Set(); // { res, product, version, machineId }
const desktopLatestCache = new Map(); // product -> { at, data }

function readDesktopLatestDisk(product = 'client') {
  try {
    if (product === 'server') {
      const p = path.join(process.env.HOME || userHome(), 'Downloads', 'Maximus PUBLIC', 'updates', 'server', 'latest.json');
      if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
    }
    const p = path.join(__dirname, '..', 'desktop-updates', 'latest.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
    const pub = path.join(process.env.HOME || userHome(), 'Downloads', 'Maximus PUBLIC', 'updates', 'client', 'latest.json');
    if (fs.existsSync(pub)) return JSON.parse(fs.readFileSync(pub, 'utf8'));
  } catch {}
  return null;
}

function readDesktopLatest(product = 'client') {
  const cached = desktopLatestCache.get(product);
  if (cached && Date.now() - cached.at < 5000) return cached.data;
  const disk = readDesktopLatestDisk(product);
  if (disk) {
    desktopLatestCache.set(product, { at: Date.now(), data: disk });
    return disk;
  }
  return null;
}

function isLocalRequest(req) {
  const ip = String(req.socket?.remoteAddress || '');
  return (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') && !req.headers['x-forwarded-for'];
}

function cmpDesktopSemver(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

function desktopUpdatePayload(product, currentVersion) {
  const latest = readDesktopLatest(product === 'server' ? 'server' : 'client');
  if (!latest?.version) return null;
  const newer = cmpDesktopSemver(latest.version, currentVersion || '0') > 0;
  if (!newer) return { type: 'up-to-date', product, version: latest.version };
  // Prefer relative paths so clients resolve against their connected home server
  let downloadUrl;
  if (product === 'client') {
    downloadUrl = `/desktop-updates/${latest.artifact || 'maximus-client-update.zip'}`;
  } else if (typeof latest.setupUrl === 'string' && latest.setupUrl.startsWith('/')) {
    downloadUrl = latest.setupUrl;
  } else if (typeof latest.setupUrl === 'string' && /127\.0\.0\.1|localhost/.test(latest.setupUrl)) {
    downloadUrl = '/maximus-updates/server/Maximus-Core-Server-Setup.exe';
  } else {
    downloadUrl = latest.setupUrl || '/maximus-updates/server/Maximus-Core-Server-Setup.exe';
  }
  return {
    type: 'update-available',
    product,
    version: latest.version,
    notes: latest.notes || '',
    artifact: latest.artifact || null,
    downloadUrl,
    publishedAt: latest.publishedAt || null,
    source: latest.source || 'disk',
  };
}

function broadcastDesktopUpdates(reason = 'schedule') {
  let offered = 0;
  for (const client of [...desktopSseClients]) {
    try {
      const payload = desktopUpdatePayload(client.product || 'client', client.version);
      if (!payload || payload.type !== 'update-available') continue;
      client.res.write(`event: update\ndata: ${JSON.stringify({ ...payload, reason })}\n\n`);
      offered++;
    } catch {
      desktopSseClients.delete(client);
    }
  }
  // Also mark outdated registrations for status
  const clientLatest = readDesktopLatest('client')?.version;
  const serverLatest = readDesktopLatest('server')?.version;
  let outdated = 0;
  for (const [, reg] of desktopRegistrations) {
    const latest = reg.product === 'server' ? serverLatest : clientLatest;
    if (latest && cmpDesktopSemver(latest, reg.version) > 0) outdated++;
  }
  console.log(`[desktop-updates] push (${reason}): sseOffered=${offered} registered=${desktopRegistrations.size} outdated=${outdated}`);
  return { offered, registered: desktopRegistrations.size, outdated };
}

app.post('/api/desktop-updates/heartbeat', (req, res) => {
  try {
    const product = String(req.body?.product || 'client').toLowerCase() === 'server' ? 'server' : 'client';
    const version = String(req.body?.version || '').trim() || '0';
    const machineId = String(req.body?.machineId || req.ip || 'anon').slice(0, 128);
    desktopRegistrations.set(machineId, { product, version, lastSeen: Date.now(), ip: req.ip });
    const offer = desktopUpdatePayload(product, version);
    res.json({
      ok: true,
      latest: readDesktopLatest(product)?.version || null,
      updateAvailable: offer?.type === 'update-available',
      offer: offer?.type === 'update-available' ? offer : null,
    });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});


app.get('/api/desktop-updates/events', (req, res) => {
  const product = String(req.query.product || 'client').toLowerCase() === 'server' ? 'server' : 'client';
  const version = String(req.query.version || '0');
  const machineId = String(req.query.machineId || req.ip || 'anon').slice(0, 128);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  const client = { res, product, version, machineId };
  desktopSseClients.add(client);
  desktopRegistrations.set(machineId, { product, version, lastSeen: Date.now(), ip: req.ip });
  const offer = desktopUpdatePayload(product, version);
  if (offer) res.write(`event: hello\ndata: ${JSON.stringify(offer)}\n\n`);
  const ping = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(ping); }
  }, 25000);
  req.on('close', () => {
    clearInterval(ping);
    desktopSseClients.delete(client);
  });
});

app.get('/api/desktop-updates/latest', (req, res) => {
  try {
    const product = String(req.query.product || 'client').toLowerCase() === 'server' ? 'server' : 'client';
    const current = String(req.query.current || req.query.version || '').trim() || '0';
    const latest = readDesktopLatest(product);
    if (!latest?.version) return res.status(404).json({ error: 'No release published' });
    const payload = desktopUpdatePayload(product, current);
    const newer = payload?.type === 'update-available';
    res.json({
      ok: true,
      product,
      version: latest.version,
      latest: latest.version,
      current,
      newer,
      updateAvailable: newer,
      notes: latest.notes || '',
      artifact: latest.artifact || (product === 'client' ? 'maximus-client-update.zip' : null),
      sha256: latest.sha256 || null,
      publishedAt: latest.publishedAt || null,
      source: latest.source || 'disk',
      downloadUrl: (payload && payload.downloadUrl)
        || (product === 'client' ? '/desktop-updates/maximus-client-update.zip' : null),
      offer: newer ? payload : null,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Explicit check endpoint (old clients / debugging). Always JSON — never SPA HTML.
app.get('/api/desktop-updates/check', (req, res) => {
  try {
    const product = String(req.query.product || 'client').toLowerCase() === 'server' ? 'server' : 'client';
    const version = String(req.query.version || req.query.current || '0').trim() || '0';
    const offer = desktopUpdatePayload(product, version);
    const latest = readDesktopLatest(product);
    res.json({
      ok: true,
      product,
      current: version,
      latest: latest?.version || null,
      updateAvailable: offer?.type === 'update-available',
      newer: offer?.type === 'update-available',
      offer: offer?.type === 'update-available' ? offer : null,
      notes: latest?.notes || '',
      downloadUrl: offer?.downloadUrl || null,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.get('/api/desktop-updates/registry', requireAuth, (req, res) => {
  const rows = [...desktopRegistrations.entries()].map(([id, r]) => ({
    machineId: id,
    ...r,
    outdated: (() => {
      const latest = readDesktopLatest(r.product)?.version;
      return latest ? cmpDesktopSemver(latest, r.version) > 0 : false;
    })(),
  }));
  res.json({
    clients: rows,
    latestClient: readDesktopLatest('client')?.version || null,
    latestServer: readDesktopLatest('server')?.version || null,
  });
});

app.post('/api/desktop-updates/push-now', (req, res, next) => {
  if (isLocalRequest(req)) return next();
  return requireAuth(req, res, next);
}, (req, res) => {
  desktopLatestCache.clear();
  res.json({ ok: true, ...broadcastDesktopUpdates(req.body?.reason || 'manual') });
});

setInterval(() => broadcastDesktopUpdates('5h'), DESKTOP_UPDATE_PUSH_MS);
setTimeout(() => broadcastDesktopUpdates('startup'), 20_000);

let latestBriefing = null;

// ── Write/action routes require auth regardless of port ──────────────────────
// (GET = read-only = public; POST/DELETE/PATCH on sensitive paths = private only)
app.use('/api/terminals', (req, res, next) => {
  if (req.method === 'GET' && isLocalRequest(req)) return next();
  return requireAuth(req, res, next);
});
app.use('/api/me', requireAuth);
app.use(['/api/files/mkdir', '/api/files/rename', '/api/files/copy',
          '/api/files/move', '/api/files/delete', '/api/files/upload',
          '/api/files/write'], requireAuth);

// ── Conversation management ───────────────────────────────────────────────────
// Everybody has their own chats: somebody else's looks like it does not exist.
const ownChat = (key, options) => (req, res, next) => (ownsChat(req.params[key], chatOwner(req.user), options) ? next() : res.status(404).json({ error: 'Not found' }));
app.get('/api/conversations', (req, res) => {
  res.json(listConversations(chatOwner(req.user)));
});

app.post('/api/conversations', (req, res) => {
  const id = createConversation(req.body.title || 'New chat', chatOwner(req.user));
  res.json({ id });
});

app.get('/api/conversations/:id', ownChat('id'), (req, res) => {
  const conv = getConversation(req.params.id);
  if (!conv) return res.status(404).json({ error: 'Not found' });
  res.json({ ...conv, messages: getFullMessages(req.params.id) });
});

app.patch('/api/conversations/:id', ownChat('id'), (req, res) => {
  if (!getConversation(req.params.id)) return res.status(404).json({ error: 'Not found' });
  if (req.body.title) renameConversation(req.params.id, req.body.title);
  res.json({ ok: true });
});

app.delete('/api/conversations/:id', ownChat('id'), (req, res) => {
  deleteConversation(req.params.id);
  res.json({ ok: true });
});

app.post('/api/conversations/check', requireAuth, async (req, res) => {
  try {
    const report = inspectConversations({ limit: 50 });
    let aiSummary = null;
    if (report.conversations.length) {
      const sample = report.conversations.slice(0, 5).map((c) => {
        const flags = (c.flags || []).join(', ') || 'none';
        return `- ${c.title || 'Untitled'} (${c.messageCount} msgs, ${c.status}: ${flags})`;
      }).join('\n');
      try {
        aiSummary = await askOnce('You review Maximus chat health. Be concise. 3-6 bullets on quality, gaps, and whether the app looks healthy.', `Stats: ${JSON.stringify(report.stats)}\nSample:\n${sample}`);
        if (aiSummary === null) report.summaryNote = 'Structural report only — no AI is connected.';
      } catch (err) {
        report.summaryNote = `AI summary skipped: ${err.message}`;
      }
    }
    const { stats, health } = report;
    const summary = stats.fail
      ? `${stats.fail} chat(s) need attention (${stats.scanned} scanned).`
      : stats.warn
        ? `${stats.warn} chat(s) have warnings; none failed (${stats.scanned} scanned).`
        : `${stats.scanned} conversation(s) look healthy.`;
    res.json({ ok: true, health: health || 'ok', summary, aiSummary, ...report });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || 'Check failed' });
  }
});

// ── Anti-Gravity (agy) chat endpoints ────────────────────────────────────────
// Lazily start the session on first use
app.get('/api/agy/status', (req, res) => {
  const s = getAgySession();
  res.json({ status: s.status });
});

app.get('/api/agy/debug', (req, res) => {
  const s = getAgySession();
  const raw = s._rawBuf || '';
  const stripped = raw
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  res.json({ status: s.status, bufLen: raw.length, lastStripped: stripped.slice(-800) });
});

app.post('/api/agy/reset', async (req, res) => {
  try {
    await getAgySession().reset();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// SSE streaming endpoint — client POSTs message, gets back streamed response
app.post('/api/agy/chat', async (req, res) => {
  const { message } = req.body;
  if (!message || !message.trim()) return res.status(400).json({ error: 'message required' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  try {
    const session = getAgySession();
    const fullResponse = await session.send(message.trim(), (chunk) => {
      send({ chunk });
    });
    send({ done: true, text: fullResponse });
  } catch (err) {
    console.error('agy chat error:', err.message);
    send({ error: err.message });
  } finally {
    res.end();
  }
});

attachChatRoutes(app, requireAuth);

app.get('/api/project/:conversationId', requireAuth, ownChat('conversationId', { make: true }), (req, res) => {
  try {
    const data = getProject(req.params.conversationId);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/project/:conversationId', requireAuth, ownChat('conversationId', { make: true }), express.json({ limit: '5mb' }), (req, res) => {
  try {
    const { preview_html } = req.body;
    if (typeof preview_html !== 'string') return res.status(400).json({ error: 'preview_html required' });
    saveProject(req.params.conversationId, preview_html);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/compact/:conversationId', ownChat('conversationId'), async (req, res) => {
  const { conversationId } = req.params;
  if (!conversationId) return res.status(400).json({ error: 'conversationId required' });
  try {
    const result = await compactChat(conversationId);
    res.json(result);
  } catch (err) {
    console.error('Compact error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Google Tasks write endpoint ───────────────────────────────────────────────
app.post('/api/tasks', async (req, res) => {
  const { title, notes, due } = req.body;
  if (!title) return res.status(400).json({ error: 'title is required' });
  try {
    const task = await createTask({ title, notes, due });
    res.json({ task });
  } catch (err) {
    console.error('Create task error:', err.message);
    res.status(500).json({ error: 'Failed to create task.' });
  }
});

// ── Settings endpoints ────────────────────────────────────────────────────────
app.get('/api/settings', (req, res) => {
  const settings = loadSettings();
  const { openaiApiKey, bibleApiKey, googleClientSecret, ...safe } = settings;
  safe.hasApiKey = !!(process.env.OPENAI_API_KEY || openaiApiKey);
  if (!req.user.owner) { // how things look, without the owner's instructions and services
    const { aiModel, language, dashboard, assistantName, assistantAvatar, greetingMessage, fontSize, bubbleRadius, memoryEnabled, webSearchEnabled } = safe;
    return res.json({ aiModel, language, dashboard, assistantName, assistantAvatar, greetingMessage, fontSize, bubbleRadius, memoryEnabled, webSearchEnabled, userName: req.user.firstName });
  }
  res.json(safe);
});

app.post('/api/settings', (req, res) => {
  try {
    const { openaiApiKey, bibleApiKey, googleClientSecret, ...rest } = req.body;

    if (openaiApiKey || bibleApiKey || googleClientSecret) {
      const envPath = path.join(__dirname, '..', '.env');
      let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
      if (openaiApiKey) envContent = setEnvVar(envContent, 'OPENAI_API_KEY', openaiApiKey);
      if (bibleApiKey) envContent = setEnvVar(envContent, 'BIBLE_API_KEY', bibleApiKey);
      if (googleClientSecret) envContent = setEnvVar(envContent, 'GOOGLE_CLIENT_SECRET', googleClientSecret);
      if (rest.googleClientId) envContent = setEnvVar(envContent, 'GOOGLE_CLIENT_ID', rest.googleClientId);
      if (rest.googleRedirectUri) envContent = setEnvVar(envContent, 'GOOGLE_REDIRECT_URI', rest.googleRedirectUri);
      if (rest.aiModel) envContent = setEnvVar(envContent, 'OPENAI_MODEL', rest.aiModel);
      if (rest.briefingTime) envContent = setEnvVar(envContent, 'BRIEFING_TIME', rest.briefingTime);
      fs.writeFileSync(envPath, envContent);
    }

    const updated = saveSettings(rest);
    res.json({ ok: true, settings: updated });
  } catch (err) {
    console.error('Settings save error:', err.message);
    res.status(500).json({ error: 'Failed to save settings.' });
  }
});

app.post('/api/settings/reset', (req, res) => {
  try {
    const updated = saveSettings(settingsDefaults);
    res.json({ ok: true, settings: updated });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reset settings.' });
  }
});


app.post('/api/auth/disconnect', (req, res) => {
  try {
    const tokenPath = path.join(__dirname, '..', 'tokens.json');
    if (fs.existsSync(tokenPath)) fs.unlinkSync(tokenPath);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Failed to disconnect.' });
  }
});

function setEnvVar(content, key, value) {
  const regex = new RegExp(`^${key}=.*$`, 'm');
  const line = `${key}=${value}`;
  return regex.test(content) ? content.replace(regex, line) : content + `\n${line}`;
}

// ── Briefing endpoints ────────────────────────────────────────────────────────
app.get('/api/briefing', (req, res) => {
  if (!latestBriefing) return res.json({ briefing: null });
  res.json(latestBriefing);
});

app.post('/api/briefing/generate', async (req, res) => {
  try {
    latestBriefing = await assembleBriefing();
    res.json(latestBriefing);
  } catch (err) {
    console.error('Briefing error:', err.message);
    res.status(500).json({ error: 'Failed to generate briefing.' });
  }
});

// ── Google OAuth (public — needed to complete OAuth flow) ─────────────────────
app.get('/auth/google', async (req, res) => {
  try {
    res.redirect(await getAuthUrl());
  } catch (err) {
    console.error('Google auth URL error:', err.message);
    res.status(500).send('Google OAuth is not configured.');
  }
});

app.get('/auth/google/callback', async (req, res) => {
  const { code } = req.query;
  if (!code) return res.status(400).send('No authorization code received.');
  try {
    await saveTokens(code);
    res.send(`
      <html>
        <body style="font-family:sans-serif;text-align:center;padding:40px;background:#111;color:#fff;">
          <h2>✅ Google account connected!</h2>
          <p>You can close this tab and go back to your assistant.</p>
          <script>setTimeout(() => window.close(), 3000);</script>
        </body>
      </html>
    `);
  } catch (err) {
    console.error('OAuth callback error:', err.message);
    res.status(500).send('Failed to save Google tokens. Check the server logs.');
  }
});

app.get('/api/auth/status', (req, res) => {
  res.json({
    authorized: isAuthorized(),
    https: req.secure || req.protocol === 'https',
  });
});

// ── Workspace/Summary Dashboard endpoint ─────────────────────────────────────────
app.get('/api/dashboard/summary', async (req, res) => {
  try {
    const authorized = isAuthorized();
    if (!authorized) {
      return res.json({ authorized: false });
    }

    const [emails, events, tasks, verse] = await Promise.all([
      fetchRecentEmails().catch(err => { console.error('Dashboard summary: emails fail:', err.message); return []; }),
      fetchTodayEvents().catch(err => { console.error('Dashboard summary: events fail:', err.message); return []; }),
      fetchOpenTasks().catch(err => { console.error('Dashboard summary: tasks fail:', err.message); return []; }),
      fetchDailyVerse().catch(err => { console.error('Dashboard summary: verse fail:', err.message); return { text: "Trust in the LORD with all your heart...", reference: "Proverbs 3:5-6" }; }),
    ]);

    res.json({
      authorized: true,
      latestBriefing,
      emails,
      events,
      tasks,
      verse
    });
  } catch (err) {
    console.error('Error fetching dashboard summary:', err.message);
    res.status(500).json({ error: 'Failed to retrieve workspace summary.' });
  }
});

app.post('/api/dashboard/summary/generate', async (req, res) => {
  try {
    latestBriefing = await assembleBriefing();
    res.json(latestBriefing);
  } catch (err) {
    console.error('Error generating summary from dashboard:', err.message);
    res.status(500).json({ error: 'Failed to generate briefing.' });
  }
});

// ── Morning briefing cron ─────────────────────────────────────────────────────
const briefingTime = process.env.BRIEFING_TIME || '0 7 * * *';
cron.schedule(briefingTime, async () => {
  console.log('Running scheduled morning briefing...');
  try {
    latestBriefing = await assembleBriefing();
  } catch (err) {
    console.error('Scheduled briefing failed:', err.message);
  }
});

// ── System numbers: cards, history, programs ─────────────────────────────────
attachSystemStats(app);
attachOptimize(app);
attachStartup(app);
attachSearch(app, { safePath, chatsOf: chatOwner, filter: memberFilter });

// ── Terminal session management ───────────────────────────────────────────────
app.get('/api/terminals', (req, res) => {
  res.json(getTerminalSessions());
});

// Shared UI prefs (groups/layout/pin) — must be registered before /:id routes
app.get('/api/terminals/ui-state', (req, res) => {
  res.json(getTerminalUiState());
});

app.put('/api/terminals/ui-state', (req, res) => {
  try {
    const saved = saveTerminalUiState(req.body || {});
    res.json(saved);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to save terminal UI state' });
  }
});

// Live per-terminal state: is Claude running in it, and is it busy/working?
app.get('/api/terminals/state', async (req, res) => {
  try {
    const states = await getTerminalStates();
    res.json(states);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/terminals/:id', (req, res) => {
  deleteSession(req.params.id);
  res.json({ ok: true });
});

app.post('/api/terminals/:id/rename', (req, res) => {
  const { label } = req.body;
  if (!label) return res.status(400).json({ error: 'Label is required' });
  renameSession(req.params.id, label);
  res.json({ ok: true });
});

// ── Cursor Agents chat (/cursor-agents.html) ─────────────────────────────────
// Stricter than requireAuth: these routes run shell commands.
function requireDashboardAuth(req, res, next) {
  if (req.session?.userId || req.session?.authenticated) return next();
  const isApi = req.path?.startsWith('/api/') || req.originalUrl?.startsWith('/api/');
  if (isApi) return res.status(401).json({ error: 'Not authenticated' });
  return res.redirect('/login');
}

const agentNotifySent = new Set();

attachCursorChatApi(app, {
  requireAuth: requireDashboardAuth,
  onTurnDone: ({ chatId, title, cancelled, isError, messageId, preview }) => {
    if (cancelled) return;
    const key = `${chatId}:${messageId || 'none'}`;
    if (agentNotifySent.has(key)) return;
    agentNotifySent.add(key);
    if (agentNotifySent.size > 400) {
      const first = agentNotifySent.values().next().value;
      agentNotifySent.delete(first);
    }
    try {
      const rows = db.prepare('SELECT userId, data FROM user_settings').all();
      for (const row of rows) {
        let data = {};
        try { data = JSON.parse(row.data || '{}'); } catch { continue; }
        const person = userById(row.userId);
        if (!data.agentDoneNotify || !mayEnter(person) || !can(person, 'terminal')) continue;
        sendPushToUser(`dash:${row.userId}`, {
          title: isError ? 'Agent stopped with an error' : 'Agent finished',
          body: preview || title || 'Agent finished',
          url: `/cursor-agents.html?chat=${encodeURIComponent(chatId)}`,
          type: 'cursor-agent-done',
          chatId,
          messageId: messageId || null,
        }, { app: 'cursor-agents', sse: true });
      }
    } catch {}
  },
});

// ── Docker containers endpoint ───────────────────────────────────────────────
let dockerListCache = null;
let dockerListCacheAt = 0;
const DOCKER_LIST_CACHE_MS = 8000;

async function fetchDockerList() {
  const { stdout } = await execRaw('docker ps -a --format "{{.ID}}|{{.Names}}|{{.Status}}|{{.Image}}|{{.Ports}}" 2>/dev/null', { timeout: 12000 });
  return stdout.trim().split('\n').filter(Boolean).map(line => {
    const [id, name, status, image, ports] = line.split('|');
    const running = status?.toLowerCase().startsWith('up');
    return { id, name, status, image: image?.split('/').pop(), ports, running };
  });
}

function invalidateDockerListCache() {
  dockerListCache = null;
  dockerListCacheAt = 0;
}

app.get('/api/docker', async (req, res) => {
  try {
    const force = req.query.force === '1';
    if (!force && dockerListCache && Date.now() - dockerListCacheAt < DOCKER_LIST_CACHE_MS) {
      return res.json(dockerListCache);
    }
    const containers = await fetchDockerList();
    dockerListCache = containers;
    dockerListCacheAt = Date.now();
    res.json(containers);
  } catch (err) {
    res.json(dockerListCache || []);
  }
});

app.post('/api/docker/:id/:action', async (req, res) => {
  const { id, action } = req.params;
  if (!['start','stop','restart'].includes(action)) return res.status(400).json({ error: 'invalid action' });
  if (!/^[a-zA-Z0-9_.-]+$/.test(id)) return res.status(400).json({ error: 'invalid id' });
  try {
    await execRaw(`docker ${action} ${id}`);
    invalidateDockerListCache();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── File manager API ──────────────────────────────────────────────────────────

const ALLOWED_ROOTS = defaultAllowedRoots();

/** `whole`: the action takes everything in the folder. Members get their own, stricter check. */
function safePath(req, p, { write = false, whole = false } = {}) {
  if (!req.user.owner) p = memberPath(req.user, p, { write, whole });
  const resolved = path.resolve(p || userHome());
  const normRoots = ALLOWED_ROOTS.map((r) => path.resolve(r));
  if (!normRoots.some(r => resolved === r || resolved.startsWith(r + path.sep) || resolved.startsWith(r + '/'))) {
    throw new Error('Access denied');
  }
  if (write && isProtectedPath(resolved)) {
    throw new Error('Access denied: protected product path');
  }
  return resolved;
}

const filesMetaCache = new Map();
const FILES_META_TTL_MS = 12_000;
function invalidateFilesMeta(p) {
  if (!p) return;
  filesMetaCache.delete(p);
  const parent = path.dirname(p);
  if (parent && parent !== p) filesMetaCache.delete(parent);
}

app.get('/api/files', async (req, res) => {
  try {
    const dir = safePath(req, req.query.path);
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
    const paginate = req.query.limit != null && String(req.query.limit) !== '';
    const limit = paginate ? Math.min(400, Math.max(1, parseInt(req.query.limit, 10) || 80)) : null;
    const sort = String(req.query.sort || 'name');
    const desc = String(req.query.dir || 'asc') === 'desc';
    const needMeta = req.query.meta === '1' || sort === 'mtime' || sort === 'size';

    const entries = await readdir(dir, { withFileTypes: true });
    let list = entries.map((e) => ({
      name: e.name,
      path: path.join(dir, e.name),
      isDir: e.isDirectory(),
      isSymlink: e.isSymbolicLink(),
    }));
    const shown = memberFilter(req.user, dir);
    list = list.filter((e) => shown(e.path, e.isSymlink));

    const nameSort = (a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      const cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      return desc && sort === 'name' ? -cmp : cmp;
    };

    const attachStat = async (e) => {
      try {
        const s = await stat(e.path);
        return { ...e, size: s.size, mtime: s.mtimeMs, mode: s.mode };
      } catch {
        return null;
      }
    };

    if (needMeta || !paginate) {
      let withStat;
      const hit = filesMetaCache.get(dir);
      if (hit && Date.now() - hit.at < FILES_META_TTL_MS) {
        withStat = hit.items.filter((e) => shown(e.path, e.isSymlink));
      } else {
        withStat = (await Promise.all(list.map(attachStat))).filter(Boolean);
        if (req.user.owner) filesMetaCache.set(dir, { at: Date.now(), items: withStat }); // a member's list can be shorter
      }
      withStat.sort((a, b) => {
        if (sort === 'mtime') {
          const cmp = (a.mtime || 0) - (b.mtime || 0);
          return desc ? -cmp : cmp;
        }
        if (sort === 'size') {
          const cmp = (a.size || 0) - (b.size || 0);
          return desc ? -cmp : cmp;
        }
        return nameSort(a, b);
      });
      const total = withStat.length;
      const sliced = paginate ? withStat.slice(offset, offset + limit) : withStat;
      return res.json({
        path: dir,
        items: sliced,
        total,
        offset,
        complete: offset + sliced.length >= total,
      });
    }

    list.sort(nameSort);
    const total = list.length;
    const sliced = list.slice(offset, offset + (limit || list.length));
    const withStat = (await Promise.all(sliced.map(attachStat))).filter(Boolean);
    res.json({
      path: dir,
      items: withStat,
      total,
      offset,
      complete: offset + sliced.length >= total,
    });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

const FOLDER_PREVIEW_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'heic', 'tiff']);
app.get('/api/files/folder-preview', async (req, res) => {
  try {
    const dir = safePath(req, req.query.path);
    const entries = await readdir(dir, { withFileTypes: true });
    const images = [];
    for (const e of entries) {
      if (!e.isFile()) continue;
      const ext = (e.name.split('.').pop() || '').toLowerCase();
      if (!FOLDER_PREVIEW_EXTS.has(ext)) continue;
      images.push(e.name);
      if (images.length >= 48) break;
    }
    const withM = (await Promise.all(images.map(async (name) => {
      try {
        const full = path.join(dir, name);
        const s = await stat(full);
        return { path: full, mtime: s.mtimeMs };
      } catch { return null; }
    }))).filter(Boolean);
    withM.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    res.json({ path: dir, images: withM.slice(0, 2).map((i) => i.path) });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.post('/api/files/mkdir', async (req, res) => {
  try {
    const p = safePath(req, req.body.path, { write: true });
    await mkdir(p, { recursive: true });
    invalidateFilesMeta(p);
    res.json({ ok: true });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.post('/api/files/rename', async (req, res) => {
  try {
    const from = safePath(req, req.body.from, { write: true, whole: true });
    const to   = safePath(req, req.body.to, { write: true });
    await rename(from, to);
    invalidateFilesMeta(from);
    invalidateFilesMeta(to);
    res.json({ ok: true });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.post('/api/files/copy', async (req, res) => {
  try {
    const from = safePath(req, req.body.from, { whole: true });
    const to   = safePath(req, req.body.to, { write: true });
    const s = await stat(from);
    if (s.isDirectory()) {
      await execFileRaw('cp', ['-r', '--', from, to]);
    } else {
      await copyFile(from, to);
    }
    invalidateFilesMeta(to);
    res.json({ ok: true });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.post('/api/files/move', async (req, res) => {
  try {
    const from = safePath(req, req.body.from, { write: true, whole: true });
    const to   = safePath(req, req.body.to, { write: true });
    await rename(from, to);
    invalidateFilesMeta(from);
    invalidateFilesMeta(to);
    res.json({ ok: true });
  } catch (err) {
    // cross-device: fallback to cp + rm
    try {
      const from2 = safePath(req, req.body.from, { write: true, whole: true });
      const to2   = safePath(req, req.body.to, { write: true });
      await execFileRaw('mv', ['--', from2, to2]);
      invalidateFilesMeta(from2);
      invalidateFilesMeta(to2);
      res.json({ ok: true });
    } catch (e2) {
      res.status(500).json({ error: e2.message });
    }
  }
});

app.post('/api/files/delete', async (req, res) => {
  try {
    const p = safePath(req, req.body.path, { write: true, whole: true });
    const s = await stat(p);
    if (s.isDirectory()) await rm(p, { recursive: true, force: true });
    else await unlink(p);
    invalidateFilesMeta(p);
    res.json({ ok: true });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.get('/api/files/download', async (req, res) => {
  try {
    const p = safePath(req, req.query.path);
    const s = await stat(p);
    if (s.isDirectory()) {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(p)}.zip"`);
      res.setHeader('Content-Type', 'application/zip');
      const archive = new ZipArchive({ zlib: { level: 6 } });
      archive.on('error', (err) => { console.error('Folder download:', err.message); res.destroy(); });
      archive.pipe(res);
      archive.directory(p, path.basename(p), req.user.owner ? undefined : (e) => (memberSees(req.user, path.join(p, e.name)) ? e : false));
      await archive.finalize();
    } else {
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(p)}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', s.size);
      createReadStream(p).pipe(res);
    }
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

const uploadFiles = multer({ storage: multer.memoryStorage(), limits: { fileSize: 500 * 1024 * 1024 } });
app.post('/api/files/upload', uploadFiles.array('files'), async (req, res) => {
  try {
    const dir = safePath(req, req.body.path, { write: true });
    if (!req.files?.length) return res.status(400).json({ error: 'no files' });
    let relPaths = [];
    try { relPaths = JSON.parse(req.body.relPaths || '[]'); } catch {}
    await Promise.all(req.files.map(async (f, i) => {
      // Relative subfolder path travels in relPaths (multipart filenames can't
      // reliably carry "/" — see relPaths note on the client). Fall back to
      // originalname for older clients / direct API callers.
      const relRaw = relPaths[i] || f.originalname;
      const rel = relRaw.replace(/\\/g, '/').replace(/^\/+/, '');
      const dest = path.join(dir, rel);
      safePath(req, dest, { write: true });
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      return writeFile(dest, f.buffer);
    }));
    invalidateFilesMeta(dir);
    res.json({ ok: true, count: req.files.length });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

// ── Media: thumbnails, streaming, transcoding ─────────────────────────────────
const THUMB_DIR = path.join(__dirname, '..', '.thumbcache');
fs.mkdirSync(THUMB_DIR, { recursive: true });
const thumbInflight = new Map();

const VIDEO_EXT = new Set(['mp4','mkv','avi','mov','webm','m4v','flv','wmv','mpg','mpeg','3gp','ts']);
const IMAGE_EXT = new Set(['png','jpg','jpeg','gif','webp','bmp','avif','heic','tiff']);
const AUDIO_EXT = new Set(['mp3','flac','wav','ogg','m4a','aac','opus','wma','aiff']);
const MIME = {
  mp4:'video/mp4', m4v:'video/mp4', webm:'video/webm', mkv:'video/x-matroska', mov:'video/quicktime',
  avi:'video/x-msvideo', flv:'video/x-flv', mpg:'video/mpeg', mpeg:'video/mpeg', '3gp':'video/3gpp', ts:'video/mp2t', wmv:'video/x-ms-wmv',
  mp3:'audio/mpeg', flac:'audio/flac', wav:'audio/wav', ogg:'audio/ogg', m4a:'audio/mp4', aac:'audio/aac', opus:'audio/ogg', wma:'audio/x-ms-wma', aiff:'audio/aiff',
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', bmp:'image/bmp', avif:'image/avif', heic:'image/heic', svg:'image/svg+xml', ico:'image/x-icon', tiff:'image/tiff',
};
const extOf = p => path.extname(p).slice(1).toLowerCase();

app.get('/api/files/thumb', async (req, res) => {
  try {
    const p = safePath(req, req.query.path);
    const ext = extOf(p);
    if (!VIDEO_EXT.has(ext) && !IMAGE_EXT.has(ext)) return res.status(400).json({ error: 'not previewable' });
    const s = await stat(p);
    if (s.isDirectory()) return res.status(400).json({ error: 'is directory' });
    const lq = String(req.query.size || '') === 'lq';
    const px = lq ? 48 : 320;
    const quality = lq ? 2 : 6;
    const hash = crypto.createHash('sha1').update(p + ':' + s.mtimeMs + ':' + (lq ? 'lq' : 'full')).digest('hex');
    const cacheFile = path.join(THUMB_DIR, hash + '.jpg');

    if (!fs.existsSync(cacheFile)) {
      if (!thumbInflight.has(hash)) {
        thumbInflight.set(hash, new Promise((resolve, reject) => {
          const child = spawn('ffmpegthumbnailer', ['-i', p, '-o', cacheFile, '-s', String(px), '-q', String(quality), '-t', '10%'], { stdio: 'ignore' });
          child.on('error', reject);
          child.on('close', code => code === 0 && fs.existsSync(cacheFile) ? resolve() : reject(new Error('thumb failed')));
        }).finally(() => thumbInflight.delete(hash)));
      }
      try {
        await thumbInflight.get(hash);
      } catch (err) {
        // ffmpegthumbnailer is a separate program most computers lack: browsers can shrink a normal photo themselves.
        if (!/^(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(ext) || s.size > 20 * 1024 * 1024) throw err;
        return res.sendFile(p, { dotfiles: 'allow', headers: { 'Cache-Control': 'private, max-age=3600', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'" } });
      }
    }
    res.setHeader('Cache-Control', lq ? 'public, max-age=86400' : 'public, max-age=604800');
    res.setHeader('Content-Type', 'image/jpeg');
    createReadStream(cacheFile).pipe(res);
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.get('/api/files/raw', async (req, res) => {
  try {
    const p = safePath(req, req.query.path);
    const s = await stat(p);
    if (s.isDirectory()) return res.status(400).json({ error: 'is directory' });
    const type = MIME[extOf(p)] || 'application/octet-stream';
    // Opened as a page, a drawing (svg) could run its own scripts as whoever opens it.
    res.set({ 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'", 'X-Content-Type-Options': 'nosniff' });
    res.setHeader('Content-Type', type);
    res.setHeader('Accept-Ranges', 'bytes');
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : s.size - 1;
      if (isNaN(start) || isNaN(end) || start > end || end >= s.size) {
        res.setHeader('Content-Range', `bytes */${s.size}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${s.size}`);
      res.setHeader('Content-Length', end - start + 1);
      createReadStream(p, { start, end }).pipe(res);
    } else {
      res.setHeader('Content-Length', s.size);
      createReadStream(p).pipe(res);
    }
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.post('/api/files/write', async (req, res) => {
  try {
    const p = safePath(req, req.body.path, { write: true });
    const s = await stat(p);
    if (s.isDirectory()) return res.status(400).json({ error: 'is directory' });
    await writeFile(p, req.body.content ?? '', 'utf8');
    res.json({ ok: true });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

const TRANSCODE_HEIGHTS = { 480: 480, 720: 720, 1080: 1080 };
app.get('/api/files/transcode', async (req, res) => {
  try {
    const p = safePath(req, req.query.path);
    const s = await stat(p);
    if (s.isDirectory()) return res.status(400).json({ error: 'is directory' });
    const h = TRANSCODE_HEIGHTS[req.query.q];
    if (!h) return res.status(400).json({ error: 'bad quality' });

    // Get real duration so the MP4 header carries it — prevents the browser
    // showing a growing clock instead of the true video length.
    let durationArgs = [];
    try {
      const { stdout: pout } = await execFileRaw('ffprobe',
        ['-v', 'quiet', '-print_format', 'json', '-show_format', p], { timeout: 8000 });
      const dur = parseFloat(JSON.parse(pout).format?.duration);
      if (Number.isFinite(dur) && dur > 0) durationArgs = ['-t', String(dur)];
    } catch {}

    // A live transcode cannot be byte-ranged, so the player asks for the point to start from.
    const start = Number(req.query.start);

    res.setHeader('Content-Type', 'video/mp4');
    const child = spawn('ffmpeg', [
      ...(Number.isFinite(start) && start > 0 ? ['-ss', String(start)] : []),
      '-i', p,
      ...durationArgs,
      '-vf', `scale=-2:'trunc(min(${h},ih)/2)*2'`, // never above the source, and even: the encoder needs that
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', // 10-bit sources would not play
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof+default_base_moof',
      '-f', 'mp4', 'pipe:1',
    ], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.pipe(res);
    child.on('error', () => { if (!res.headersSent) res.status(500).end(); });
    const kill = () => { try { child.kill('SIGKILL'); } catch {} };
    req.on('close', kill);
    res.on('close', kill);
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.get('/api/files/probe', async (req, res) => {
  try {
    const p = safePath(req, req.query.path);
    const { stdout } = await execFileRaw('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', p], { timeout: 10000 });
    const info = JSON.parse(stdout);
    const v = (info.streams || []).find(st => st.codec_type === 'video');
    const height = v ? v.height : null;
    const duration = info.format ? parseFloat(info.format.duration) : null;
    const qualities = [];
    if (height) {
      if (height > 1080) qualities.push(1080);
      if (height > 720) qualities.push(720);
      if (height > 480) qualities.push(480);
    }
    res.json({ duration, height, width: v ? v.width : null, qualities, seek: true });
  } catch (err) {
    res.json({ duration: null, height: null, qualities: [] });
  }
});

// ── Drives: list mounted volumes under /media (NTFS/ext data drives) ───────────
async function diskUsage(mp) {
  // Returns { used, total, avail, percent } in bytes (percent 0-100), or null on failure.
  try {
    const { stdout } = await execFileRaw('df', ['-B1', '--output=size,used,avail,pcent', mp], { timeout: 5000 });
    const lines = stdout.trim().split('\n');
    const cols = lines[lines.length - 1].trim().split(/\s+/);
    const total = Number(cols[0]);
    const used = Number(cols[1]);
    const avail = Number(cols[2]);
    const percent = Number(String(cols[3]).replace('%', ''));
    if (!Number.isFinite(total)) return null;
    return { total, used, avail, percent };
  } catch { return null; }
}

// ── Fast file analytics scan (single find call, returns flat file list) ───────
app.get('/api/files/scan', async (req, res) => {
  try {
    const root = safePath(req, req.query.path);
    const depth = Math.min(parseInt(req.query.depth, 10) || 2, 4);
    // find: print type, size, mtime (epoch), full path — skip node_modules, .git, .cache, proc-like dirs
    const skip = ['node_modules', '.git', '.cache', '__pycache__', '.npm', '.nvm'].flatMap((n, i) => [...(i ? ['-o'] : []), '-name', n]);
    const { stdout } = await execFileRaw('find', [root, '-maxdepth', String(depth), '(', ...skip, ')', '-prune', '-o', '-printf', '%y\\t%s\\t%.10T@\\t%p\\n'],
      { timeout: 15000, maxBuffer: 50 * 1024 * 1024 }).catch((err) => ({ stdout: err.stdout || '' })); // folders it may not open are left out
    const shown = memberFilter(req.user, root);
    const items = [];
    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const [type, sizeStr, mtimeStr, ...pathParts] = line.split('\t');
      const filePath = pathParts.join('\t');
      if (!filePath || filePath === root || !shown(filePath, type === 'l')) continue;
      items.push({
        path: filePath,
        name: path.basename(filePath),
        isDir: type === 'd',
        size: parseInt(sizeStr, 10) || 0,
        mtime: Math.round(parseFloat(mtimeStr) * 1000),
      });
    }
    res.json({ root, items });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
  }
});

app.get('/api/drives', async (req, res) => {
  try {
    // NAME, LABEL, FSTYPE, SIZE, MOUNTPOINT — JSON output from lsblk
    // lsblk only exists on Linux; elsewhere the list is just the home folder.
    const { stdout } = await execRaw(`lsblk -J -o NAME,LABEL,FSTYPE,SIZE,MOUNTPOINT,RO`, { timeout: 5000 }).catch(() => ({ stdout: '{}' }));
    const tree = JSON.parse(stdout);
    const drives = [];
    const walk = node => {
      const mp = node.mountpoint;
      const underMedia = mp && (mp === '/media' || mp.startsWith('/media/'));
      const underMnt   = mp && (mp === '/mnt'   || mp.startsWith('/mnt/'));
      if ((underMedia || underMnt) && node.fstype) {
        const label = node.label || path.basename(mp);
        const ro = (node.ro === '1' || node.ro === true);
        drives.push({ label, path: mp, fstype: node.fstype, size: node.size || null, readonly: ro });
      }
      (node.children || []).forEach(walk);
    };
    (tree.blockdevices || []).forEach(walk);
    drives.sort((a, b) => a.label.localeCompare(b.label));

    // Prepend the system/home drive so the picker is complete.
    drives.unshift({
      label: IS_WINDOWS ? 'User profile' : process.platform === 'darwin' ? 'Home' : 'System (Linux)',
      path: userHome(),
      fstype: IS_WINDOWS ? 'ntfs' : 'ext4',
      size: null,
      system: true,
    });

    if (!req.user.owner) { // the folders shared with this person, or the drives they can open
      const places = Array.isArray(req.user.access.folders)
        ? memberRoots(req.user).map((p, i) => ({ label: path.basename(p) || p, path: p, fstype: '', size: null, system: i === 0, shared: true }))
        : drives;
      drives.splice(0, drives.length, ...places.filter((d) => memberSees(req.user, d.path)));
    }

    // Attach live disk usage for each drive.
    await Promise.all(drives.map(async d => {
      d.usage = await diskUsage(d.path);
    }));

    res.json({ drives });
  } catch (err) {
    res.status(500).json({ error: err.message, drives: [] });
  }
});

// ── AI file search (the connected AI reads the query, then we search) ─────────
app.post('/api/files/ai-search', async (req, res) => {
  try {
    const root = safePath(req, req.body.root || req.body.path);
    const query = (req.body.query || '').trim();
    if (!query) return res.json({ items: [], interpretation: null });

    const sys = `You convert a natural-language file-search request into a JSON filter object. Today is ${new Date().toISOString().slice(0,10)}.
Return ONLY JSON with these optional fields:
- "name": substring or glob-ish keyword to match in filenames (lowercase)
- "extensions": array of file extensions without dots, e.g. ["mp4","mkv"]
- "kind": one of "video","image","audio","document","archive","code" (expands to common extensions)
- "minSizeMB": number, "maxSizeMB": number
- "modifiedAfter": ISO date (YYYY-MM-DD), "modifiedBefore": ISO date
- "limit": max results (default 200)
Infer sensible values. If the user just typed a plain word, put it in "name". Output JSON only, no prose.`;

    let filter = {};
    try {
      const said = await askOnce(sys, query, 1024);
      if (said === null) return res.status(503).json({ error: 'AI search needs a connected AI. Use normal search.' });
      filter = JSON.parse(said.slice(said.indexOf('{'), said.lastIndexOf('}') + 1));
    } catch (e) {
      filter = { name: query.toLowerCase() };
    }

    const KIND_EXT = {
      video: ['mp4','mkv','avi','mov','webm','m4v','flv','wmv','mpg','mpeg'],
      image: ['png','jpg','jpeg','gif','webp','bmp','avif','heic','tiff','svg'],
      audio: ['mp3','flac','wav','ogg','m4a','aac','opus','wma'],
      document: ['pdf','doc','docx','xls','xlsx','ppt','pptx','txt','md','rtf','odt','csv'],
      archive: ['zip','tar','gz','bz2','rar','7z','xz','zst','jar'],
      code: ['js','ts','py','sh','html','css','json','yml','yaml','xml','java','c','cpp','go','rs','rb','php','lua'],
    };
    let exts = new Set((filter.extensions || []).map(e => String(e).toLowerCase().replace(/^\./,'')));
    if (filter.kind && KIND_EXT[filter.kind]) KIND_EXT[filter.kind].forEach(e => exts.add(e));
    const nameNeedle = (filter.name || '').toLowerCase();
    const minBytes = filter.minSizeMB ? filter.minSizeMB * 1048576 : null;
    const maxBytes = filter.maxSizeMB ? filter.maxSizeMB * 1048576 : null;
    const afterMs = filter.modifiedAfter ? Date.parse(filter.modifiedAfter) : null;
    const beforeMs = filter.modifiedBefore ? Date.parse(filter.modifiedBefore) : null;
    const limit = Math.min(filter.limit || 200, 500);

    // Use find for speed; collect path|size|mtime, then filter in JS.
    const { stdout } = await execRaw(
      `find "$SEARCH_ROOT" -type f -not -path '*/.*' -printf "%s\\t%T@\\t%p\\n" 2>/dev/null | head -n 50000`,
      { timeout: 20000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, SEARCH_ROOT: root } }
    ).catch(e => ({ stdout: '' }));

    const items = [];
    const shown = memberFilter(req.user, root);
    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const tab1 = line.indexOf('\t');
      const tab2 = line.indexOf('\t', tab1 + 1);
      if (tab1 < 0 || tab2 < 0) continue;
      const size = parseInt(line.slice(0, tab1), 10);
      const mtime = parseFloat(line.slice(tab1 + 1, tab2)) * 1000;
      const full = line.slice(tab2 + 1);
      const base = full.slice(full.lastIndexOf('/') + 1);
      const ext = base.includes('.') ? base.slice(base.lastIndexOf('.') + 1).toLowerCase() : '';

      if (!shown(full, false)) continue;
      if (exts.size && !exts.has(ext)) continue;
      if (nameNeedle && !base.toLowerCase().includes(nameNeedle)) continue;
      if (minBytes && size < minBytes) continue;
      if (maxBytes && size > maxBytes) continue;
      if (afterMs && mtime < afterMs) continue;
      if (beforeMs && mtime > beforeMs) continue;

      items.push({ name: base, path: full, isDir: false, size, mtime });
      if (items.length >= limit) break;
    }
    items.sort((a, b) => b.mtime - a.mtime);
    res.json({ items, interpretation: filter });
  } catch (err) {
    res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message, items: [] });
  }
});

attachLogRoutes(app, requireAuth);
attachNetworkOverview(app, requireAuth);

// ── Service health check ──────────────────────────────────────────────────────
const HEALTH_SERVICES = [
  { name: 'Portainer', url: 'https://localhost:9443' },
  { name: 'Nginx PM',  url: 'http://localhost:81' },
  { name: 'Dashboard', url: `http://localhost:${process.env.PORT || 3000}/login` },
];
let healthCache = null; let healthCacheAt = 0;
app.get('/api/health', async (req, res) => {
  if (healthCache && Date.now() - healthCacheAt < 30000) return res.json(healthCache);
  const results = await Promise.allSettled(HEALTH_SERVICES.map(async s => {
    const t0 = Date.now();
    try {
      const { default: https } = await import('https');
      const agent = s.url.startsWith('https') ? new https.Agent({ rejectUnauthorized: false }) : undefined;
      const r = await fetch(s.url, { signal: AbortSignal.timeout(3000), ...(agent ? { agent } : {}) });
      return { name: s.name, url: s.url, ok: r.status < 500, latencyMs: Date.now() - t0, status: r.status };
    } catch(e) {
      return { name: s.name, url: s.url, ok: false, latencyMs: Date.now() - t0, status: 0 };
    }
  }));
  healthCache = results.map((r, i) => r.status === 'fulfilled' ? r.value : { name: HEALTH_SERVICES[i].name, url: HEALTH_SERVICES[i].url, ok: false, latencyMs: null, status: 0 });
  healthCacheAt = Date.now();
  res.json(healthCache);
});

// ── Disk breakdown ────────────────────────────────────────────────────────────
let diskCache = null; let diskCacheAt = 0;
app.get('/api/disk/breakdown', async (req, res) => {
  const force = req.query.force === '1';
  if (!force && diskCache && Date.now() - diskCacheAt < 600000) return res.json(diskCache);
  try {
    const { stdout } = await execRaw(`du -d 1 -BM ${JSON.stringify(os.homedir())} /media 2>/dev/null | sort -rn | head -24`, { timeout: 45000 });
    const items = stdout.trim().split('\n').filter(Boolean).map(line => {
      const [size, ...parts] = line.split('\t');
      return { path: parts.join('\t'), sizeM: parseInt(size) };
    }).filter(i => i.sizeM > 0);
    diskCache = items; diskCacheAt = Date.now();
    res.json(items);
  } catch(e) { res.json([]); }
});

// ── Docker stats per container ────────────────────────────────────────────────
let dockerStatsCache = null; let dockerStatsCacheAt = 0;
app.get('/api/docker/stats', async (req, res) => {
  if (dockerStatsCache && Date.now() - dockerStatsCacheAt < 15000) return res.json(dockerStatsCache);
  try {
    const { stdout } = await execRaw('docker stats --no-stream --format "{{.Name}}|{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}|{{.BlockIO}}" 2>/dev/null', { timeout: 15000 });
    const stats = stdout.trim().split('\n').filter(Boolean).map(line => {
      const [name, cpu, mem, net, block] = line.split('|');
      return { name, cpu: parseFloat(cpu) || 0, mem, net, block };
    });
    dockerStatsCache = stats; dockerStatsCacheAt = Date.now();
    res.json(stats);
  } catch(e) { res.json([]); }
});

// ── Docker container logs ─────────────────────────────────────────────────────
app.get('/api/docker/:name/logs', async (req, res) => {
  const name = req.params.name;
  if (!/^[a-zA-Z0-9_\-]+$/.test(name)) return res.status(400).json({ error: 'invalid name' });
  try {
    const { stdout } = await execRaw(`docker logs --tail=80 ${name} 2>&1`, { timeout: 8000 });
    res.json({ lines: stdout.split('\n').filter(Boolean) });
  } catch(e) { res.json({ lines: [] }); }
});

// ── Claude CLI update ─────────────────────────────────────────────────────────
app.post('/api/claude/update', requireAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Transfer-Encoding', 'chunked');
  res.setHeader('Cache-Control', 'no-cache');

  const claudePath = process.env.CLAUDE_BIN || 'claude';
  const child = spawn(claudePath, ['update'], {
    env: { ...process.env, HOME: process.env.HOME || os.homedir() },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', d => res.write(d));
  child.stderr.on('data', d => res.write(d));
  child.on('close', code => {
    res.write(`\n[exited with code ${code}]`);
    res.end();
  });
  child.on('error', err => {
    res.write(`\nError: ${err.message}`);
    res.end();
  });
});


// ── Serve frontend ────────────────────────────────────────────────────────────

app.get('*', requireAuth, (req, res) => {
  const p = req.path;
  // App home is the system Dashboard. AI Chat lives at /index.html.
  let file;
  if (p === '/' || p === '') {
    file = 'dashboard.html';
  } else if (p.endsWith('.html')) {
    file = p.slice(1);
  } else {
    file = 'dashboard.html';
  }
  const filePath = path.join(__dirname, '..', 'client', file);
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.sendFile(path.join(__dirname, '..', 'client', 'dashboard.html'));
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────
const server = createPrivateServer(app); // this computer and Tailscale only
// Keep Tailscale / desktop / long SSE agent streams stable.
// Agent turns can run for many minutes with sparse output — don't kill them.
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;
if (typeof server.requestTimeout === 'number') server.requestTimeout = 0;
if (typeof server.timeout === 'number') server.timeout = 0;
attachTerminalServer(server, sessionMiddleware, socketAllowed);
attachDesktopSocket(server, sessionMiddleware);
listenPrivately(PORT, () => {
  listening = true;
  bootPhase = 'listening';
  console.log(`[boot] listen() after ${Date.now() - startedAt}ms`);
  console.log(`\n🤖 Personal AI Assistant running at http://localhost:${PORT}`);
  console.log(`📅 Morning briefing scheduled: ${briefingTime}`);
  if (userCount() === 0) {
    console.log(`\n👉 First run: open http://localhost:${PORT}/setup?code=${setupCode()}\n`);
  }
  bootPhase = 'ready';
  if (!isAuthorized()) {
    console.log(`\n⚠️  Google not connected. Visit http://localhost:${PORT}/auth/google to authorize.`);
  } else {
    console.log(`✅ Google account connected.`);
  }
});

