// Fills in any missing settings in .env (port, session secret, notification keys). Used by both installers.
import fs from 'fs';
import net from 'net';
import crypto from 'crypto';
import webpush from 'web-push';
import { writeRules } from '../server/agent-guard.js';

const env = fs.existsSync('.env') ? fs.readFileSync('.env', 'utf8') : '';
const has = (k) => new RegExp(`^${k}=.`, 'm').test(env);
// Only on this computer: listening on every network makes Windows Firewall ask a question during the install.
const answers = (port, host) => new Promise((done) => {
  const s = net.connect({ port, host }, () => { s.destroy(); done(true); }).once('error', () => done(false));
});
const opens = (port) => new Promise((done) => {
  const s = net.createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => s.close(() => done(true)));
});
const free = async (port) => !(await Promise.all([answers(port, '127.0.0.1'), answers(port, '::1')])).includes(true) && opens(port);
const add = [];
if (!has('PORT')) {
  let port = Number(process.env.PORT) || 3000;
  while (!(await free(port))) port += 1;
  add.push(`PORT=${port}`);
}
if (!has('SESSION_SECRET')) add.push(`SESSION_SECRET=${crypto.randomBytes(32).toString('hex')}`);
if (!has('VAPID_PUBLIC_KEY')) {
  const keys = webpush.generateVAPIDKeys();
  add.push(`VAPID_PUBLIC_KEY=${keys.publicKey}`, `VAPID_PRIVATE_KEY=${keys.privateKey}`);
}
if (add.length) fs.writeFileSync('.env', `${env}${env && !env.endsWith('\n') ? '\n' : ''}${add.join('\n')}\n`, { mode: 0o600 });

// AI agents working in this folder may not change the update checker.
writeRules();
