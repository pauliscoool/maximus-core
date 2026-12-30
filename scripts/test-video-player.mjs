// The video player's controls on the Files page, in a real headless browser. Needs ffmpeg.
// Run: PLAYWRIGHT_FROM=/path/to/package.json node scripts/test-video-player.mjs   Screenshots: SHOTS=<folder>
import assert from 'node:assert/strict';
import path from 'node:path';
import { videoTest } from './video-test.mjs';

const { home, base, context, page, files, errors, make, wait, video, open, loaded, shows, show, shot, end } = await videoTest();
make('short.webm', '640x360', 10, '-c:v', 'libvpx', '-b:v', '200k', '-c:a', 'libopus');
make('old.mkv', '640x360', 10, '-c:v', 'mpeg2video', '-c:a', 'mp2'); // no browser draws this
try {
  await files();

  // Waits for the fade instead of a fixed time: a busy computer is slower.
  const dim = async (to) => { await page.waitForFunction(v => Number(getComputedStyle(document.querySelector('#vc-dim')).opacity) === v, to).catch(() => {}); return page.$eval('#vc-dim', e => Number(getComputedStyle(e).opacity)); };
  const menuGone = () => page.waitForSelector('#vc-quality-menu', { state: 'hidden' });
  const drag = async (sel, toX) => {
    await show(); await wait(400);
    const b = await page.locator(sel).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + 3); // near the edge of the hit area, off the thin line
    await page.mouse.down(); await page.mouse.move(toX, b.y - 60, { steps: 4 }); await page.mouse.up();
  };
  const choose = async (q, height) => { await show(); await page.click('#pl-quality'); await page.click(`#vc-quality-menu [data-q="${q}"]`); await shows(height); await wait(300); };
  // What the speaker icon draws: [outer wave, inner wave, cross], 1 visible and 0 not.
  const icon = async volume => {
    await page.evaluate(v => vcSetVolume(v), volume);
    const read = () => ['#vc-vol-wave1', '#vc-vol-wave2', '.vc-vol-x:last-of-type'].map(s => Number(getComputedStyle(document.querySelector(s)).opacity));
    await page.waitForFunction(`(${read})().every(o => o === 0 || o === 1) && !document.getElementById('vc-vol-icon').getAnimations({ subtree: true }).length`);
    return page.evaluate(read);
  };
  // The sliding speed highlight sits exactly under the chosen button.
  const slid = async speed => {
    const at = s => [new DOMMatrix(getComputedStyle(document.getElementById('vc-speed'), '::before').transform).m41, document.querySelector(`.vc-speed-btn[data-speed="${s}"]`).offsetLeft];
    await page.waitForFunction(`(([x, left]) => Math.abs(x - left) < 0.5)((${at})('${speed}'))`, null, { timeout: 3000 }).catch(() => {});
    const [x, left] = await page.evaluate(at, speed);
    assert.ok(Math.abs(x - left) < 0.5, `highlight at ${x}, ${speed}x at ${left}`);
  };

  // Dim on pause, clear on play: keyboard, click on the picture and the button.
  await open('clip.mp4');
  assert.equal(await dim(0), 0, 'playing is not dimmed');
  await show(); await shot('desktop-playing');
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
    ['Auto:true', 'Native(1080p):false', '720p:false', '480p:false', '360p:false']);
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

  // Waves go outer first and come back inner first; silence is a cross.
  for (const [volume, drawn] of [[1, [1, 1, 0]], [0.5, [1, 1, 0]], [0.49, [0, 1, 0]], [0.1, [0, 1, 0]], [0, [0, 0, 1]], [0.6, [1, 1, 0]]]) assert.deepEqual(await icon(volume), drawn, `volume ${volume}`);

  for (const [volume, name] of [[0.5, 'volume-50'], [0.2, 'volume-20']]) { await show(); await icon(volume); await shot(name); }
  await icon(0.6);

  // Lower quality and back to native keeps position, paused state, speed and volume.
  await page.evaluate(() => vcSeekTo(5)); await wait(300);
  await show(); await slid(1);
  for (const speed of [0.5, 2, 1.5]) { await page.click(`.vc-speed-btn[data-speed="${speed}"]`); await slid(speed); }
  for (const [q, height] of [['720', 720], ['480', 480], ['native', 1080]]) {
    await choose(q, height);
    const v = await video();
    assert.ok(Math.abs(v.t - 5) < 0.3, `${q}: time ${v.t}`);
    assert.deepEqual([v.paused, v.volume, v.rate, v.height], [true, 0.6, 1.5, height], q);
    assert.equal(await dim(0.5), 0.5, `${q}: stays dimmed`);
  }
  // A converted stream can be sought; playing stays playing.
  await choose('480', 480);
  assert.ok(await page.evaluate(() => plState.playing === 'hls' && Boolean(plState.hls)), 'through the stream');
  await page.evaluate(() => vcSeekTo(7)); await loaded(); await wait(300);
  assert.ok(Math.abs((await video()).t - 7) < 0.3, 'seek in the stream');
  await page.evaluate(() => vcSeekTo(2)); await loaded();
  await show(); await page.click('#vc-play'); await wait(600);
  await choose('native', 1080); await wait(700);
  let v = await video();
  assert.ok(!v.paused && v.t > 2.5 && v.t < 8 && v.height === 1080 && v.src.includes('/raw?'), JSON.stringify(v));
  assert.equal(await dim(0), 0);
  // The seek bar clamps too.
  await show(); await page.click('#vc-play');
  await drag('#vc-seek', 1); await wait(200);
  assert.equal((await video()).t, 0);

  // Replaying a stream that was entered part-way begins at the start again.
  await choose('720', 720); await page.evaluate(() => vcSeekTo(9)); await loaded();
  await show(); await page.click('#vc-play'); await page.waitForFunction(() => document.getElementById('player').ended);
  assert.equal(await dim(0), 0, 'the last frame is not dimmed');
  await show(); await page.click('#vc-play'); await loaded(); await wait(800);
  assert.ok((await video()).t < 3, 'replay from the start');
  await show(); await page.click('#vc-play'); await choose('native', 1080);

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
  await open('old.mkv'); await shows(360);
  assert.equal(await page.evaluate(() => plState.playing), 'hls');
  assert.match(await page.textContent('#vc-note'), /can’t play the original file\. Playing 360p instead/);
  await show(); await page.click('#pl-quality'); await page.click('#vc-quality-menu [data-q="native"]'); await wait(300);
  assert.equal(await page.evaluate(() => plState.playing), 'hls', 'stays on the playable one');

  // Broken storage must not break the player.
  await page.evaluate(() => localStorage.setItem('maximus-video-volume', '{oops'));
  await open('short.webm');
  assert.equal((await video()).volume, 1);

  // Phone width.
  await page.evaluate(() => closePlayer()); await page.setViewportSize({ width: 390, height: 780 });
  await open('clip.mp4'); await page.evaluate(() => vcSeekTo(3)); await wait(500);
  await shot('phone-playing');
  await page.keyboard.press('Space'); await shot('phone-paused');
  await show(); await page.click('#pl-quality'); await wait(300);
  await inside(); await shot('phone-menu');
  await page.keyboard.press('Escape'); await menuGone();
  await show(); await page.click('.vc-speed-btn[data-speed="2"]'); await slid(2);
  await page.setViewportSize({ width: 1000, height: 700 }); await slid(2);

  assert.deepEqual(errors, []);
  console.log('video player: ok');
} finally {
  await end();
}
