// People who share this dashboard. The first account is the owner; everyone else gets only what the owner switched on.
//   1. guard() runs before every page and request: no account, paused, ended or signed out elsewhere means no entry.
//   2. For members everything is closed unless RULES below opens it. A new route is owner-only until it is listed here.
//   3. Files of members go through memberPath(): no hidden files, no app or data folder, links are followed first.
//   4. A change to someone's access ends their open connections at once.
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import bcrypt from 'bcrypt';
import { rateLimit } from 'express-rate-limit';
import db from './userdb.js';
import { forgetPerson } from './chatdb.js';
import { IS_WINDOWS, dataDir, defaultAllowedRoots, protectedPaths } from './platform.js';

const known = new Set(db.pragma('table_info(users)').map((c) => c.name));
for (const [name, type] of Object.entries({
  access: 'TEXT', color: 'TEXT', icon: 'TEXT', picture: 'BLOB', paused: 'INTEGER NOT NULL DEFAULT 0', endsAt: 'INTEGER',
  codeHash: 'TEXT', codeEnds: 'INTEGER', joinedAt: 'INTEGER', lastSeen: 'INTEGER', signedOutAt: 'INTEGER NOT NULL DEFAULT 0',
})) if (!known.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);

const DAY = 86400e3;
const find = db.prepare('SELECT * FROM users WHERE id = ?');
const owner = db.prepare('SELECT MIN(id) AS id FROM users');
const everyone = db.prepare('SELECT * FROM users ORDER BY id');
const byCode = db.prepare('SELECT * FROM users WHERE codeHash = ? AND codeEnds > ?');
const byEmail = db.prepare('SELECT * FROM users WHERE lower(trim(email)) = ?');
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const plain = (message) => Object.assign(new Error(message), { plain: true });
const set = (id, values) => {
  const keys = Object.keys(values); // names from this file, never from a request
  if (keys.length) db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = @${k}`).join(', ')} WHERE id = @id`).run({ ...values, id });
};

function person(row) {
  if (!row) return null;
  let access = {};
  try { access = JSON.parse(row.access || '{}') || {}; } catch {}
  return { ...row, owner: row.id === owner.get().id, access };
}
export const userById = (id) => person(find.get(id));
const stateOf = (u) => (u.owner ? 'active' : !u.joinedAt ? 'invited' : u.paused ? 'paused' : u.endsAt && u.endsAt < Date.now() ? 'ended' : 'active');
export const mayEnter = (u) => Boolean(u) && stateOf(u) === 'active';
const nameOf = (u) => [u.firstName, u.lastName].filter(Boolean).join(' ');

// ── Who may do what ──────────────────────────────────────────────────────────
const SWITCHES = ['chat', 'terminal', 'server', 'manage'];

/** 'files-change' is changing files, 'files' is only looking. Anything unknown is no. */
export function can(user, what) {
  if (!user) return false;
  if (user.owner) return true;
  if (what === 'files') return ['look', 'change'].includes(user.access.files);
  if (what === 'files-change') return user.access.files === 'change';
  return SWITCHES.includes(what) && user.access[what] === true;
}

const RULES = [ // [methods, path, what it needs: '' is every member, a list is any of them]
  ['GET', /^\/api\/(me|ready|theme|settings|client-version|netspeed|metrics(\/(history|now|apps))?|auth\/(status|bootstrap)|join|users\/\d+\/picture)$/, ''],
  ['PATCH', /^\/api\/me$/, ''],
  ['PUT DELETE', /^\/api\/me\/picture$/, ''],
  ['POST', /^\/api\/me\/(password|sign-out)$/, ''],
  ['POST', /^\/auth\/(login|logout|join)$/, ''],
  ['GET', /^\/api\/dash-push\/(vapid-key|stream|term-notify|agent-notify)$/, ''],
  ['POST', /^\/api\/dash-push\/(subscribe|unsubscribe|term-notify|agent-notify)$/, ''],
  ['GET POST', /^\/api\/conversations$/, 'chat'],
  ['GET PATCH DELETE', /^\/api\/conversations\/[^/]+$/, 'chat'],
  ['POST', /^\/api\/chat\/(stream|answer)$/, 'chat'],
  ['GET', /^\/api\/ai\/connections$/, 'chat'],
  ['GET POST', /^\/api\/ai\/memory$/, 'chat'],
  ['DELETE', /^\/api\/ai\/memory\/[^/]+$/, 'chat'],
  ['GET POST', /^\/api\/project\/[^/]+$/, 'chat'],
  ['POST', /^\/api\/compact\/[^/]+$/, 'chat'],
  ['GET', /^\/api\/(drives|files(\/(folder-preview|download|thumb|raw|probe|scan))?)$/, 'files'],
  ['POST', /^\/api\/video\/session$/, 'files'],
  ['DELETE', /^\/api\/video\/[a-f0-9]+$/, 'files'],
  ['GET', /^\/api\/video\/[a-f0-9]+\/(master\.m3u8|(audio|\d+)\/(index\.m3u8|\d+\.ts))$/, 'files'],
  ['POST', /^\/api\/files\/ai-search$/, 'files'],
  ['GET', /^\/api\/search\/chats$/, 'chat'],
  ['GET', /^\/api\/search\/files$/, 'files'],
  ['POST', /^\/api\/files\/(mkdir|rename|copy|move|delete|upload|write)$/, 'files-change'],
  ['GET POST PUT PATCH DELETE', /^\/api\/(terminals|cursor-chats)(\/.*)?$/, 'terminal'],
  ['GET POST', /^\/api\/agentone\/(launch|seed)$/, 'terminal'],
  ['GET', /^\/api\/(logs\/[^/]+(\/stream)?|network\/overview|health|disk\/breakdown|docker\/[^/]+\/logs)$/, 'server'],
  ['GET', /^\/api\/docker(\/stats)?$/, ['server', 'manage']],
  ['POST', /^\/api\/docker\/[^/]+\/[^/]+$/, 'manage'],
  ['GET POST', /^\/api\/optimize(\/.*)?$/, 'manage'],
  ['GET', /^\/api\/startup(\/icon)?$/, 'manage'],
  ['POST', /^\/api\/startup\/(switch|order|remove|back)$/, 'manage'], // adding one runs a command, so that is the owner's
];
const PAGES = {
  '/': 'chat', '/index.html': 'chat', '/files.html': 'files', '/files-dashboard.html': 'files',
  '/terminal.html': 'terminal', '/cursor-agents.html': 'terminal', '/opencode': 'terminal', '/opencode.html': 'terminal',
  '/logs.html': 'server', '/network.html': 'server', '/optimize.html': 'manage', '/startup.html': 'manage',
  '/settings.html': 'owner', '/updates.html': 'owner', '/tailscale.html': 'owner', '/server-desktop.html': 'owner', '/projects.html': 'owner', '/setup-security': 'owner', '/setup-security.html': 'owner',
};

export function allowed(user, method, url) {
  if (user.owner) return true;
  const at = url.toLowerCase().replace(/(.)\/$/, '$1'); // Express matches both cases and an extra slash
  const verb = method === 'HEAD' ? 'GET' : method;
  if (/^\/(api|auth)(\/|$)/.test(at)) {
    const rule = RULES.find(([methods, route]) => methods.split(' ').includes(verb) && route.test(at));
    return Boolean(rule) && (rule[2] === '' || [rule[2]].flat().some((need) => can(user, need)));
  }
  if (verb !== 'GET') return false;
  return !Object.hasOwn(PAGES, at) || can(user, PAGES[at]);
}

// ── Open connections, so a change counts at once ─────────────────────────────
const live = new Map(); // user id -> Map(close function -> session id)
function hold(user, session, thing, close) {
  const mine = live.get(user.id) || live.set(user.id, new Map()).get(user.id);
  mine.set(close, session);
  thing.on('close', () => { mine.delete(close); if (!mine.size && live.get(user.id) === mine) live.delete(user.id); });
}
function endConnections(id, except) {
  for (const [close, session] of [...live.get(id) || []]) if (session !== except) try { close(); } catch {}
}
/** Signing out also ends what this sign-in still has open: a terminal, the live screen. */
export function signOut(req, res) {
  const { userId } = req.session, session = req.sessionID;
  res.on('close', () => { for (const [close, its] of [...live.get(userId) || []]) if (its === session) try { close(); } catch {} });
  req.session.destroy(() => res.redirect('/login'));
}
setInterval(() => { for (const id of live.keys()) if (!mayEnter(userById(id))) endConnections(id); }, 15_000).unref(); // access that ran out

const signedIn = (session) => {
  const user = session?.userId ? userById(session.userId) : null;
  return mayEnter(user) && (session.at || 0) >= user.signedOutAt ? user : null;
};

/** Right after the session is read, before anything is served. */
export function guard(req, res, next) {
  if (!req.session?.userId && !req.session?.authenticated) return next();
  const user = signedIn(req.session);
  if (!user) return req.session.regenerate(() => next()); // the checks behind this one ask for a sign-in
  req.user = user;
  if (!user.lastSeen || Date.now() - user.lastSeen > 20_000) set(user.id, { lastSeen: Date.now() });
  hold(user, req.sessionID, res, () => res.destroy());
  if (allowed(user, req.method, req.path)) return next();
  if (/^\/(api|auth)(\/|$)/i.test(req.path) || req.method !== 'GET') return res.status(403).json({ error: 'You do not have access to this. Ask the owner of this dashboard.', code: 'NO_ACCESS' });
  return res.redirect('/dashboard');
}

/** The same for a terminal connection. */
export function socketAllowed(req, ws) {
  const user = signedIn(req.session);
  if (!can(user, 'terminal')) return false;
  hold(user, req.sessionID, ws, () => ws.close(1008, 'Access changed'));
  return true;
}

/** The same for the live screen of this computer: the owner only. */
export function ownerSocket(req, socket) {
  const user = signedIn(req.session);
  if (!user?.owner) return false;
  hold(user, req.sessionID, socket, () => socket.destroy());
  return true;
}

/** Whose chats and memories: 0 is the owner, as it was before there were more people. */
export const chatOwner = (user) => (user.owner ? 0 : user.id);

// ── Files of members ─────────────────────────────────────────────────────────
// Dot files hold keys and passwords, and the others start programs when somebody signs in.
const HIDDEN = IS_WINDOWS ? /^[.$]|^(appdata|application data|local settings|(windows)?powershell|start menu)$|^ntuser|:|~\d/i
  : process.platform === 'darwin' ? /^\.|^library$/i : /^\./;
const fold = (p) => (process.platform === 'linux' ? p : p.toLowerCase());
const inside = (root, p) => fold(p) === fold(root) || fold(p).startsWith(fold(root).replace(/[\\/]$/, '') + path.sep);
const denied = () => new Error('Access denied');

/** Where a path really is, with links followed. What does not exist yet is judged by the folder it goes in. */
function real(p) {
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(p), ...rest); } catch (err) { if (err.code !== 'ENOENT') throw denied(); }
    if (fs.lstatSync(p, { throwIfNoEntry: false })) throw denied(); // a link to nowhere
    const up = path.dirname(p);
    if (up === p) throw denied();
    rest.unshift(path.basename(p));
    p = up;
  }
}
const realOnes = (list) => list.flatMap((p) => { try { return [fs.realpathSync.native(p)]; } catch { return []; } });
const offLimits = () => realOnes([dataDir(), ...protectedPaths()]);

export function memberRoots(user) {
  if (!can(user, 'files')) return [];
  if (Array.isArray(user.access.folders)) return user.access.folders;
  const skip = realOnes([os.tmpdir(), '/tmp', '/var/log', dataDir()]);
  return defaultAllowedRoots().filter((r) => { try { return !skip.includes(real(r)); } catch { return false; } });
}

/** Throws unless a member may reach this path. `whole`: the action takes everything in it (copy, move, delete). */
export function memberPath(user, p, { write = false, whole = false } = {}) {
  if (!can(user, write ? 'files-change' : 'files')) throw denied();
  const roots = memberRoots(user);
  const resolved = path.resolve(p ? String(p) : roots[0] || path.sep);
  const at = real(resolved);
  const places = realOnes(roots);
  const root = places.find((r) => inside(r, at));
  const off = offLimits();
  if (!root || path.relative(root, at).split(path.sep).some((n) => HIDDEN.test(n)) || off.some((o) => inside(o, at))) throw denied();
  if (whole && (off.some((o) => inside(at, o)) || (write && places.some((r) => inside(at, r))))) throw denied();
  return resolved;
}
export const memberSees = (user, p) => { try { memberPath(user, p); return true; } catch { return false; } };

/** For long lists in a folder that was already checked: the same answer without asking the disk each time. */
export function memberFilter(user, base) {
  if (user.owner) return () => true;
  const at = real(base), off = offLimits();
  return (p, isLink) => {
    if (isLink) return memberSees(user, p);
    const rel = path.relative(base, p);
    return !rel.split(path.sep).some((n) => HIDDEN.test(n)) && !off.some((o) => inside(o, path.join(at, rel)));
  };
}

// ── Checking what comes in ───────────────────────────────────────────────────
function cleanAccess(raw) {
  const access = {};
  for (const key of SWITCHES) if (raw?.[key] === true) access[key] = true;
  if (['look', 'change'].includes(raw?.files)) access.files = raw.files;
  if (access.files && Array.isArray(raw.folders)) {
    const roots = defaultAllowedRoots(), off = offLimits();
    access.folders = [...new Set(raw.folders.slice(0, 20).map((f) => path.resolve(String(f))))];
    if (!access.folders.length) throw plain('Choose at least one folder.');
    for (const f of access.folders) {
      if (!roots.some((r) => inside(r, f)) || !fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() || off.some((o) => inside(o, real(f)))) throw plain(`This folder can't be shared: ${f}`);
    }
  }
  return access;
}
function cleanName(raw) {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 60) throw plain('Enter a name.');
  const [firstName, ...rest] = name.split(' ');
  return { firstName, lastName: rest.join(' ') || null };
}
function cleanEnd(days) {
  if (days === null || days === 0) return null;
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw plain('Choose how long the access lasts.');
  return Date.now() + days * DAY;
}
function cleanLook({ color, icon }) {
  const look = {};
  if (color !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(color)) throw plain('That color is not valid.'); look.color = color; }
  if (icon !== undefined) { if (icon !== null && !/^[a-z-]{2,30}$/.test(icon)) throw plain('That icon is not valid.'); look.icon = icon; }
  return look;
}
const kindOf = (b) => (b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png'
  : b.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ? 'image/jpeg'
    : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null);
function cleanPicture(data) {
  const bytes = Buffer.from(String(data || ''), 'base64');
  if (!kindOf(bytes) || bytes.length > 400_000) throw plain('That picture can not be used. Try another one.');
  return bytes;
}
function checkPassword(password) {
  if (typeof password !== 'string' || password.length < 8) throw plain('Use a password with at least 8 characters.');
  if (Buffer.byteLength(password) > 72) throw plain('That password is too long.'); // bcrypt reads no further
}

function newLink(id) {
  const code = crypto.randomBytes(24).toString('base64url');
  set(id, { codeHash: sha(code), codeEnds: Date.now() + 7 * DAY });
  return `/join?code=${code}`;
}

/** What everybody may know about themselves, and the owner about others. */
export function describe(u) {
  return {
    id: u.id, name: nameOf(u), email: u.joinedAt || u.owner ? u.email : null, owner: u.owner, state: stateOf(u), access: u.owner ? null : u.access,
    color: u.color, icon: u.icon, picture: u.picture ? `/api/users/${u.id}/picture?v=${sha(u.picture).slice(0, 10)}` : null,
    endsAt: u.endsAt, joinedAt: u.joinedAt || u.createdAt * 1000, lastSeen: u.lastSeen, online: live.has(u.id) || Date.now() - (u.lastSeen || 0) < 60_000,
    linkEnds: u.codeHash && u.codeEnds > Date.now() ? u.codeEnds : null,
  };
}

/** A fresh session, so a sign-in never continues somebody else's. */
export const signIn = (req, id) => new Promise((ok, fail) => req.session.regenerate((err) => {
  if (err) return fail(err);
  Object.assign(req.session, { userId: id, authenticated: true, at: Date.now() });
  return ok();
}));

export function attachUsers(app, { requireAuth }) {
  const say = (work) => async (req, res) => {
    try { await work(req, res); } catch (err) {
      if (!err.plain) console.error('Users error:', err.message);
      if (!res.headersSent) res.status(err.plain ? 400 : 500).json({ error: err.plain ? err.message : 'That did not work.' });
    }
  };
  const ownerOnly = [requireAuth, (req, res, next) => (req.user?.owner ? next() : res.status(403).json({ error: 'Only the owner can do this.' }))];
  const target = (req) => {
    const user = userById(Number(req.params.id));
    if (!user || user.owner) throw plain('That person is not here anymore.');
    return user;
  };

  // ── The owner's list ──
  app.get('/api/users', ownerOnly, say((req, res) => { res.set('Cache-Control', 'no-store').json(everyone.all().map((u) => describe(person(u)))); }));
  app.post('/api/users', ownerOnly, say((req, res) => {
    const { firstName, lastName } = cleanName(req.body?.name);
    const access = JSON.stringify(cleanAccess(req.body?.access)), endsAt = cleanEnd(req.body?.days ?? null);
    const id = Number(db.prepare("INSERT INTO users (firstName, lastName, email, passwordHash) VALUES (?, ?, ?, '')").run(firstName, lastName, `invited-${crypto.randomUUID()}`).lastInsertRowid);
    set(id, { access, endsAt });
    res.json({ user: describe(userById(id)), link: newLink(id) });
  }));
  app.patch('/api/users/:id', ownerOnly, say((req, res) => {
    const { id } = target(req), body = req.body || {}, next = {};
    if (body.name !== undefined) Object.assign(next, cleanName(body.name));
    if (body.access !== undefined) next.access = JSON.stringify(cleanAccess(body.access));
    if (body.days !== undefined) next.endsAt = cleanEnd(body.days);
    if (body.paused !== undefined) next.paused = body.paused === true ? 1 : 0;
    set(id, next);
    if (['access', 'endsAt', 'paused'].some((k) => k in next)) endConnections(id);
    res.json({ user: describe(userById(id)) });
  }));
  app.post('/api/users/:id/link', ownerOnly, say((req, res) => { const { id } = target(req); const link = newLink(id); res.json({ user: describe(userById(id)), link }); }));
  app.post('/api/users/:id/sign-out', ownerOnly, say((req, res) => { const { id } = target(req); set(id, { signedOutAt: Date.now() }); endConnections(id); res.json({ ok: true }); }));
  app.delete('/api/users/:id', ownerOnly, say((req, res) => {
    const { id } = target(req);
    db.transaction(() => {
      db.prepare('DELETE FROM push_subscriptions WHERE username = ?').run(`dash:${id}`);
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
    })();
    endConnections(id);
    forgetPerson(id);
    res.json({ ok: true });
  }));

  // ── Everybody's own profile ──
  app.get('/api/users/:id/picture', requireAuth, say((req, res) => {
    const u = find.get(Number(req.params.id));
    if (!u?.picture || !(req.user.owner || req.user.id === u.id)) return res.sendStatus(404);
    res.set({ 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" }).type(kindOf(u.picture)).send(u.picture);
  }));
  app.patch('/api/me', requireAuth, say((req, res) => {
    const { name, firstName, lastName, ...look } = req.body || {};
    set(req.user.id, { ...(name ?? firstName) !== undefined ? cleanName(name ?? `${firstName} ${lastName || ''}`) : {}, ...cleanLook(look) });
    res.json({ ok: true, user: describe(userById(req.user.id)) });
  }));
  app.put('/api/me/picture', requireAuth, say((req, res) => { set(req.user.id, { picture: cleanPicture(req.body?.data) }); res.json({ user: describe(userById(req.user.id)) }); }));
  app.delete('/api/me/picture', requireAuth, say((req, res) => { set(req.user.id, { picture: null }); res.json({ user: describe(userById(req.user.id)) }); }));
  const elsewhere = (req) => { const now = Date.now(); set(req.user.id, { signedOutAt: now }); req.session.at = now; endConnections(req.user.id, req.sessionID); };
  const tries = rateLimit({ windowMs: 15 * 60_000, max: 20, handler: (req, res) => res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' }) });
  app.post('/api/me/password', requireAuth, tries, say(async (req, res) => {
    checkPassword(req.body?.password);
    if (!await bcrypt.compare(String(req.body?.current || ''), req.user.passwordHash)) throw plain('Your current password is not right.');
    set(req.user.id, { passwordHash: await bcrypt.hash(req.body.password, 12) });
    elsewhere(req);
    res.json({ ok: true });
  }));
  app.post('/api/me/sign-out', requireAuth, say((req, res) => { elsewhere(req); res.json({ ok: true }); }));

  // ── Joining with a link: a new person, or a new password ──
  const invited = (code) => {
    const user = person(byCode.get(sha(String(code || '')), Date.now()));
    if (!user) throw plain('This link does not work anymore. Ask for a new one.');
    if (user.joinedAt && !mayEnter(user)) throw plain('Your access is switched off right now. Ask the owner.');
    return user;
  };
  app.get('/api/join', tries, say((req, res) => {
    const user = invited(req.query.code);
    res.set('Cache-Control', 'no-store').json({ name: nameOf(user), from: userById(owner.get().id).firstName, joined: Boolean(user.joinedAt), access: user.access, signedInAs: req.user && req.user.id !== user.id ? nameOf(req.user) : null });
  }));
  app.post('/auth/join', tries, say(async (req, res) => {
    const body = req.body || {}, first = invited(body.code);
    checkPassword(body.password);
    const next = {};
    if (!first.joinedAt) {
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200) throw plain('Enter a valid email address.');
      if (byEmail.get(email)) throw plain('That email already has an account here.');
      Object.assign(next, { email, joinedAt: Date.now() }, cleanName(body.name || nameOf(first)), cleanLook(body));
      if (body.picture) next.picture = cleanPicture(body.picture);
    }
    next.passwordHash = await bcrypt.hash(body.password, 12);
    const { id } = invited(body.code); // used by someone else while the password was being stored?
    set(id, { ...next, codeHash: null, codeEnds: null, signedOutAt: Date.now() });
    endConnections(id, req.sessionID);
    await signIn(req, id);
    res.json({ ok: true });
  }));
}
