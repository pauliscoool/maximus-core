/**
 * First-run setup: the owner of a fresh install creates the only account.
 * The one-time setup code (printed by the server, saved in the data folder) stops
 * someone else on this computer from claiming the install first.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import bcrypt from 'bcrypt';
import { dataDir } from './platform.js';
import { save as saveSettings } from './settings.js';

const codeFile = () => path.join(dataDir(), 'setup-code.txt');

export function setupCode() {
  try {
    const saved = fs.readFileSync(codeFile(), 'utf8').trim();
    if (saved) return saved;
  } catch {}
  const code = crypto.randomBytes(8).toString('hex');
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(codeFile(), `${code}\n`, { mode: 0o600 });
  return code;
}

export function attachSetupRoutes(app, { userCount, insertUser, writeEnv, clientDir }) {
  app.get('/setup', (req, res) => {
    if (userCount() > 0) return res.redirect('/login');
    res.sendFile(path.join(clientDir, 'setup.html'));
  });

  app.post('/auth/setup', async (req, res) => {
    const fail = (status, error) => res.status(status).json({ error });
    if (userCount() > 0) return fail(409, 'This dashboard already has an owner. Sign in instead.');

    const field = (k) => String(req.body?.[k] || '').trim();
    const code = Buffer.from(field('code').toLowerCase());
    const expected = Buffer.from(setupCode());
    if (code.length !== expected.length || !crypto.timingSafeEqual(code, expected)) {
      return fail(403, 'That setup code is not right. Find it in the installer window, or in setup-code.txt in the app folder.');
    }

    const name = field('name');
    const email = field('email').toLowerCase();
    const password = String(req.body?.password || '');
    const openaiKey = field('openaiKey');
    if (!name || name.length > 60) return fail(400, 'Enter your name.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Enter a valid email address.');
    if (password.length < 8) return fail(400, 'Use a password with at least 8 characters.');
    // Written into .env, so nothing that could start a new line or add a second value.
    if (openaiKey && !/^[A-Za-z0-9_-]{8,300}$/.test(openaiKey)) return fail(400, 'That API key does not look right.');

    const hash = await bcrypt.hash(password, 12);
    if (userCount() > 0) return fail(409, 'This dashboard already has an owner. Sign in instead.');
    const [firstName, ...rest] = name.split(/\s+/);
    const userId = insertUser(firstName, rest.join(' '), email, hash);
    if (openaiKey) writeEnv('OPENAI_API_KEY', openaiKey);
    saveSettings({ userName: firstName, welcome: true }); // the first visit shows the welcome (client/welcome.js)
    fs.rmSync(codeFile(), { force: true });

    req.session.userId = userId;
    req.session.authenticated = true;
    res.json({ ok: true });
  });
}
