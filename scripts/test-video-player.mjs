// The video player on the Files page, in a real headless browser against a throwaway server with its own
// account, home folder and test videos. Needs ffmpeg. Screenshots: SHOTS=<folder>.
import assert from 'node:assert/strict';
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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'video-player-'));
const home = path.join(dir, 'home'), data = path.join(dir, 'data');
fs.mkdirSync(home); fs.mkdirSync(data);
const make = (name, size, ...codec) => execFileSync('ffmpeg', ['-v', 'error', '-threads', '2', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=15`,
  '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '10', ...codec, path.join(home, name)]);
make('clip.mp4', '1920x1080', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '15', '-c:a', 'aac');
make('short.webm', '640x360', '-c:v', 'libvpx', '-b:v', '200k', '-c:a', 'libopus');
make('old.mkv', '640x360', '-c:v', 'mpeg2video', '-c:a', 'mp2'); // no browser draws this
const db = new Database(path.join(data, 'users.db'));
db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT, email TEXT UNIQUE NOT NULL COLLATE NOCASE, passwordHash TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT (unixepoch()))');
db.prepare('INSERT INTO users (firstName,email,passwordHash) VALUES (?,?,?)').run('Olive', 'o@example.com', bcrypt.hashSync('owner-password', 4));
db.close();

const port = await new Promise(ok => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const server = spawn(process.execPath, ['server/index.js'], { cwd: app, stdio: 'ignore', env: { ...process.env, HOME: home, ASSISTANT_DATA_DIR: data, PORT: String(port), SESSION_COOKIE_SECURE: 'false', ALLOWED_ROOTS: home } });
const base = `http://localhost:${port}`;
let browser;
try {
  for (let i = 0; i < 100; i++) { if (await fetch(base + '/api/ready').then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 150)); }
  browser = await chromium.launch({ channel: 'chromium', args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
  await context.request.post(base + '/auth/login', { data: { email: 'o@example.com', password: 'owner-password' } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${base}/files#${encodeURIComponent(home)}`);
  await page.waitForSelector('.file-item');

  const wait = ms => page.waitForTimeout(ms);
  const video = () => page.evaluate(() => { const v = document.getElementById('player'); return { t: vcTime(), paused: v.paused, volume: v.volume, muted: v.muted, rate: v.playbackRate, height: v.videoHeight, src: v.src }; });
  const open = async name => {
    await page.evaluate(([p, n]) => { if (plState) closePlayer(); openPlayer(p, n, 'video'); }, [path.join(home, name), name]);
    await page.waitForFunction(() => plState?.started && !plState.pending && !document.getElementById('vc-quality').hidden && document.getElementById('player').currentTime > 0);
  };
  const loaded = () => page.waitForFunction(() => !plState.pending && document.getElementById('player').readyState >= 2);
  // Waits for the fade instead of a fixed time: a busy computer is slower.
  const dim = async (to) => { await page.waitForFunction(v => Number(getComputedStyle(document.querySelector('#vc-dim')).opacity) === v, to).catch(() => {}); return page.$eval('#vc-dim', e => Number(getComputedStyle(e).opacity)); };
  const menuGone = () => page.waitForSelector('#vc-quality-menu', { state: 'hidden' });
  const shot = async name => { if (process.env.SHOTS) { await page.locator('#player-stage').hover(); await wait(450); await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }); } };
  const show = () => page.locator('#player-stage').hover();
  const drag = async (sel, toX) => {
    await show(); await wait(400);
    const b = await page.locator(sel).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 3); // near the edge of the hit area, off the thin line
    await page.mouse.down(); await page.mouse.move(toX, b.y - 60, { steps: 4 }); await page.mouse.up();
  };
  const choose = async q => { await show(); await page.click('#pl-quality'); await page.click(`#vc-quality-menu [data-q="${q}"]`); await loaded(); await wait(300); };

  // Dim on pause, clear on play: keyboard, click on the picture and the button.
  await open('clip.mp4');
  assert.equal(await dim(0), 0, 'playing is not dimmed');
  await shot('desktop-playing');
  await page.keyboard.press('Space');
  assert.equal(await dim(0.5), 0.5, 'Space pauses and dims');
  await shot('desktop-paused');
  await page.locator('#player').click({ position: { x: 100, y: 100 } });
  assert.equal(await dim(0), 0, 'click plays again');
  await page.locator('#player').click({ position: { x: 100, y: 100 } });
  assert.equal(await dim(0.5), 0.5);
  await show(); await page.click('#vc-play');
  assert.equal(await dim(0), 0);
  await show(); await page.click('#vc-play');

  // The menu opens above its button, inside the screen; Escape and outside clicks close only the menu.
  await show(); await page.click('#pl-quality'); await wait(300);
  const inside = async () => {
    const [m, b, s] = [await page.locator('#vc-quality-menu').boundingBox(), await page.locator('#pl-quality').boundingBox(), await page.locator('#player-stage').boundingBox()];
    const v = page.viewportSize();
    assert.ok(m.y + m.height <= b.y, `above the button ${JSON.stringify([m, b])}`);
    assert.ok(m.x >= 0 && m.y >= s.y && m.x + m.width <= v.width && m.y + m.height <= v.height, `not cut off ${JSON.stringify([m, s])}`);
  };
  await inside();
  assert.deepEqual(await page.$$eval('#vc-quality-menu button', els => els.map(e => e.textContent + ':' + e.getAttribute('aria-checked'))),
    ['Auto:false', 'Native(1080p):true', '720p:false', '480p:false']);
  await shot('desktop-menu');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Escape'); await menuGone();
  assert.equal(await page.locator('#vc-quality-menu').isVisible(), false, 'Escape closes the menu');
  assert.ok(await page.locator('#player-overlay.open').count(), 'and leaves the player open');
  await page.click('#pl-quality'); await page.locator('#player').click({ position: { x: 50, y: 50 } }); await menuGone();
  assert.equal(await page.locator('#vc-quality-menu').isVisible(), false);
  assert.equal((await video()).paused, true, 'closing the menu does not toggle play');

  // Volume: a drag past either end is exactly 100% or 0%; unmute brings the earlier volume back.
  await drag('#vc-vol-track', 1199);
  assert.equal((await video()).volume, 1);
  await drag('#vc-vol-track', 1);
  assert.equal((await video()).volume, 0);
  assert.equal(await page.getAttribute('#vc-vol-track', 'aria-valuenow'), '0');
  await show(); await page.click('#vc-mute');
  assert.deepEqual([(await video()).volume, (await video()).muted], [1, false]);
  await page.focus('#vc-vol-track'); for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft');
  assert.equal((await video()).volume, 0.6);
  await page.click('#vc-mute'); await page.click('#vc-mute');
  assert.equal((await video()).volume, 0.6);

  // Lower quality and back to native keeps position, paused state, speed and volume.
  await page.evaluate(() => vcSeekTo(5)); await wait(300);
  await show(); await page.click('.vc-speed-btn[data-speed="1.5"]');
  for (const [q, height] of [['720', 720], ['native', 1080]]) {
    await choose(q);
    const v = await video();
    assert.ok(Math.abs(v.t - 5) < 0.3, `${q}: time ${v.t}`);
    assert.deepEqual([v.paused, v.volume, v.rate, v.height], [true, 0.6, 1.5, height], q);
    assert.equal(await dim(0.5), 0.5, `${q}: stays dimmed`);
  }
  // A transcoded stream can still be sought; playing stays playing.
  await choose('480');
  await page.evaluate(() => vcSeekTo(7)); await loaded(); await wait(300);
  assert.ok(Math.abs((await video()).t - 7) < 0.3, 'seek in a transcode');
  await page.evaluate(() => vcSeekTo(2)); await loaded();
  await show(); await page.click('#vc-play'); await wait(600);
  await choose('native'); await wait(700);
  let v = await video();
  assert.ok(!v.paused && v.t > 2.5 && v.t < 8 && v.height === 1080 && v.src.includes('/raw?'), JSON.stringify(v));
  assert.equal(await dim(0), 0);
  // The seek bar clamps too.
  await show(); await page.click('#vc-play');
  await drag('#vc-seek', 1); await wait(200);
  assert.equal((await video()).t, 0);

  // Replaying a transcode that was started part-way begins at the start again.
  await choose('720'); await page.evaluate(() => vcSeekTo(9)); await loaded();
  await show(); await page.click('#vc-play'); await page.waitForFunction(() => document.getElementById('player').ended);
  assert.equal(await dim(0), 0, 'the last frame is not dimmed');
  await show(); await page.click('#vc-play'); await loaded(); await wait(800);
  assert.ok((await video()).t < 3, 'replay from the start');
  await show(); await page.click('#vc-play'); await choose('native');

  // Fullscreen takes the controls and menu with it.
  await show(); await page.click('#pl-fs'); await wait(500);
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'player-stage');
  await show(); await page.click('#pl-quality'); await wait(300);
  await inside();
  await page.click('#pl-quality');
  await page.evaluate(() => document.exitFullscreen()); await wait(500);

  // Volume is remembered per video; a video without one takes the last one used.
  await open('short.webm');
  assert.equal((await video()).volume, 0.6, 'last volume for a new video');
  await page.focus('#vc-vol-track'); await page.keyboard.press('End');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await page.reload(); await page.waitForSelector('.file-item');
  await open('clip.mp4');
  assert.equal((await video()).volume, 0.6);
  await open('short.webm');
  assert.equal((await video()).volume, 0.8);

  // A file the browser cannot play says so and plays a converted copy.
  await open('old.mkv'); await loaded();
  v = await video();
  assert.ok(v.src.includes('/transcode?') && v.height === 360, JSON.stringify(v));
  assert.match(await page.textContent('#vc-note'), /can’t play the original file\. Playing 360p instead/);
  await show(); await page.click('#pl-quality'); await page.click('#vc-quality-menu [data-q="native"]'); await wait(300);
  assert.ok((await video()).src.includes('/transcode?'), 'stays on the playable one');

  // Broken storage must not break the player.
  await page.evaluate(() => localStorage.setItem('maximus-video-volume', '{oops'));
  await open('short.webm');
  assert.equal((await video()).volume, 1);

  // Phone width.
  await page.setViewportSize({ width: 390, height: 780 });
  await open('clip.mp4'); await page.evaluate(() => vcSeekTo(3)); await wait(500);
  await shot('phone-playing');
  await page.keyboard.press('Space'); await shot('phone-paused');
  await show(); await page.click('#pl-quality'); await wait(300);
  await inside(); await shot('phone-menu');

  assert.deepEqual(errors, []);
  console.log('video player: ok');
} finally {
  await browser?.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
}
