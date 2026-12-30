// Shared by the two video tests: a throwaway server with its own account, home folder and test videos,
// and a real headless browser signed in to it. Needs ffmpeg.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const app = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(app, 'package.json'));
const bcrypt = require('bcrypt'), Database = require('better-sqlite3');
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');

export async function videoTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-test-'));
  const home = path.join(dir, 'home'), data = path.join(dir, 'data');
  fs.mkdirSync(home); fs.mkdirSync(data);
  const servers = [];
  let browser;
  const stop = () => { for (const s of servers) s.kill(); fs.rmSync(dir, { recursive: true, force: true }); };
  process.on('exit', stop);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

  const make = (name, size, seconds, ...codec) => execFileSync('ffmpeg', ['-v', 'error', '-threads', '2', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=15`,
    '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', String(seconds), ...codec, '-threads', '2', path.join(home, name)]);
  make('clip.mp4', '1920x1080', 10, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac');
  const db = new Database(path.join(data, 'users.db'));
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, passwordHash TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch()))');
  db.prepare('INSERT INTO users (firstName,email,passwordHash) VALUES (?,?,?)').run('Olive', 'o@example.com', bcrypt.hashSync('owner-password', 4));
  db.close();

  const freePort = () => new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  async function serve(extra = {}) {
    const port = await freePort();
    const child = spawn(process.execPath, ['server/index.js'], { cwd: app, stdio: process.env.SERVER_LOG ? 'inherit' : 'ignore', env: { ...process.env, HOME: home, ASSISTANT_DATA_DIR: data, PORT: String(port), SESSION_COOKIE_SECURE: 'false', ALLOWED_ROOTS: home, VIDEO_THREADS: '2', ...extra } });
    servers.push(child);
    const base = `http://localhost:${port}`;
    for (let i = 0; i < 100; i++) { if (await fetch(base + '/api/ready').then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 150)); }
    return Object.assign(new String(base), { child });
  }
  // Every ffmpeg still working on a file of this test.
  const encoders = () => fs.readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).filter(pid => {
    try { const c = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8'); return c.includes('ffmpeg\0') && c.includes(home); } catch { return false; }
  }).length;

  const server = await serve(), base = String(server);
  browser = await chromium.launch({ channel: 'chromium', args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
  const signIn = url => context.request.post(url + '/auth/login', { data: { email: 'o@example.com', password: 'owner-password' } });
  await signIn(base);
  const errors = [];
  const newPage = async () => {
    const p = await context.newPage();
    p.setDefaultTimeout(30000);
    p.on('pageerror', e => errors.push(e.message));
    return p;
  };
  const page = await newPage();
  const files = async (p = page, url = base) => { await p.goto(`${url}/files#${encodeURIComponent(home)}`); await p.waitForSelector('.file-item'); };

  const wait = ms => page.waitForTimeout(ms);
  const video = () => page.evaluate(() => { const v = document.getElementById('player'); return { t: vcTime(), paused: v.paused, volume: v.volume, muted: v.muted, rate: v.playbackRate, height: v.videoHeight, src: v.src }; });
  const open = async name => {
    await page.evaluate(([p, n]) => { if (plState) closePlayer(); openPlayer(p, n, 'video'); }, [path.join(home, name), name]);
    await page.waitForFunction(() => plState?.started && !plState.pending && !document.getElementById('vc-quality').hidden && document.getElementById('player').currentTime > 0);
  };
  const loaded = () => page.waitForFunction(() => !plState.pending && document.getElementById('player').readyState >= 2 && !document.getElementById('player').seeking);
  const shows = height => page.waitForFunction(h => !plState.pending && document.getElementById('player').videoHeight === h && document.getElementById('player').readyState >= 2, height);
  const show = () => page.locator('#player-stage').hover();
  const shot = async (name, p = page) => { if (process.env.SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); } };
  const end = async () => { await browser.close(); stop(); };

  return { dir, home, base, server, serve, signIn, context, page, newPage, files, errors, make, encoders, wait, video, open, loaded, shows, show, shot, end };
}
