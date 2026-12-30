// Quality on the Files page in a real headless browser: Auto following the connection, the Settings section,
// the missing helper program and the shutdown. Needs ffmpeg.
// Run: PLAYWRIGHT_FROM=/path/to/package.json node scripts/test-video-stream.mjs   Screenshots: SHOTS=<folder>
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { videoTest } from './video-test.mjs';

const t = await videoTest();
const { home, base, serve, signIn, context, page, newPage, files, errors, make, encoders, wait, video, open, shows, show, shot, end } = t;
make('old.mkv', '640x360', 10, '-c:v', 'mpeg2video', '-c:a', 'mp2'); // no browser draws this
// Long and heavy enough that a slow connection matters.
execFileSync('ffmpeg', ['-v', 'error', '-threads', '2', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=300', '-t', '90',
  '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-b:v', '5M', '-threads', '2', '-c:a', 'aac', path.join(home, 'long.mp4')]);
const gone = async () => { for (let i = 0; i < 40 && encoders(); i++) await wait(100); return encoders(); };
try {
  await files();

  // Auto follows the connection: slow, fast, slow, without stopping or going back.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  const mbps = n => cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: n < 0 ? -1 : n * 125000, uploadThroughput: -1 });
  await mbps(1.2);
  await page.evaluate(p => openPlayer(p, 'long.mp4', 'video'), path.join(home, 'long.mp4'));
  await page.waitForFunction(() => plState?.hls?.levels.length);
  await page.evaluate(() => {
    window.loads = [];
    Object.assign(plState.hls.config, { maxBufferLength: 20, maxMaxBufferLength: 20 }); // so a change shows within seconds, with enough pieces to judge by
    plState.hls.on(Hls.Events.FRAG_LOADED, (_, d) => { if (d.frag.type === 'main') loads.push(Math.min(plState.hls.levels[d.frag.level].width, plState.hls.levels[d.frag.level].height)); });
  });
  await page.waitForFunction(() => plState.started && !plState.pending && document.getElementById('player').videoHeight <= 480);
  assert.ok(encoders() > 0, 'an encoder is at work');
  let before = (await video()).t;
  await mbps(12);
  let start = Date.now();
  await page.waitForFunction(() => loads.at(-1) >= 720, null, { timeout: 60000 });
  let v = await video();
  assert.ok(!v.paused && v.t > before, `went up while playing ${before} ${v.t}`);
  console.log(`  up after ${Math.round((Date.now() - start) / 1000)} s:`, (await page.evaluate(() => loads)).join(' '));
  start = Date.now();
  before = v.t;
  await mbps(1.2);
  await page.evaluate(() => loads.length = 0);
  await page.waitForFunction(() => loads.at(-1) <= 480, null, { timeout: 30000 });
  v = await video();
  assert.ok(!v.paused && v.t >= before, `went down while playing ${before} ${v.t}`);
  console.log(`  down after ${Math.round((Date.now() - start) / 1000)} s:`, (await page.evaluate(() => loads)).join(' '));
  // A quality picked by hand holds, however slow.
  await mbps(12);
  await show(); await page.click('#pl-quality'); await page.click('#vc-quality-menu [data-q="480"]');
  await wait(1000); await page.evaluate(() => loads.length = 0);
  await page.waitForFunction(() => loads.length >= 2, null, { timeout: 20000 });
  assert.deepEqual([...new Set(await page.evaluate(() => loads))], [480], 'manual choice holds');
  await mbps(-1);
  await page.evaluate(() => closePlayer());
  assert.equal(await gone(), 0, 'no encoder left after closing');

  // The Settings section saves each press, and the next video follows it.
  const settings = await newPage();
  await settings.goto(base + '/settings');
  await settings.waitForSelector('#video:not([hidden])');
  const prefs = () => context.request.get(base + '/api/video/helper').then(r => r.json()).then(r => r.prefs);
  const press = async selector => { const done = settings.waitForResponse(r => r.url().endsWith('/api/settings') && r.request().method() === 'POST'); await settings.click(selector); await done; return prefs(); };
  assert.equal((await press('#ds-start button[value="720"]')).start, 720);
  assert.equal((await press('#ds-most button[value="480"]')).max, 480);
  await settings.locator('#video').scrollIntoViewIfNeeded();
  await shot('settings-desktop', settings);
  await open('clip.mp4'); await shows(720);
  assert.equal((await press('#ds-start button[value="auto"]')).start, 'auto');
  assert.equal((await press('#ds-most button[value="native"]')).max, 'native');
  assert.equal((await press('#video .toggle-field:has(#ds-saver) .track')).dataSaver, true);
  await open('clip.mp4'); await shows(480);
  await page.evaluate(() => closePlayer());
  await settings.setViewportSize({ width: 390, height: 780 });
  await settings.evaluate(() => { location.hash = 'video'; scrollTo(0, 0); });
  await settings.reload(); await settings.waitForSelector('#video:not([hidden])');
  await settings.waitForFunction(() => { const top = document.getElementById('video').getBoundingClientRect().top; return top >= 0 && top < 300; }); // a link straight to it
  assert.equal(await settings.isChecked('#ds-saver'), true, 'kept after a reload');
  await settings.locator('.ds-helper').scrollIntoViewIfNeeded();
  await shot('settings-phone', settings);
  assert.ok(await settings.evaluate(() => [...document.querySelectorAll('#video, #video .ds-seg, #video .toggle')].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), 'fits a phone');
  await press('#video .toggle-field:has(#ds-saver) .track');

  // Without the helper program the video still plays, and the menu and Settings say what is needed.
  const bare = String(await serve({ PATH: home }));
  await signIn(bare);
  const other = await newPage();
  await files(other, bare);
  await other.evaluate(p => openPlayer(p, 'clip.mp4', 'video'), path.join(home, 'clip.mp4'));
  await other.waitForFunction(() => plState?.started && plState.helper && document.getElementById('player').currentTime > 0);
  await other.locator('#player-stage').hover(); await other.click('#pl-quality');
  assert.match(await other.textContent('#vc-quality-menu'), /^Native\s*Quality needs a free helper program\.Install it/);
  await shot('no-helper', other);
  await other.evaluate(() => { plState.owner = false; vcRenderQuality(); });
  assert.match(await other.textContent('#vc-quality-menu'), /Ask the owner of this dashboard to switch it on\./);
  // Install from that menu, with the download faked.
  let asked = 0;
  await other.route('**/api/video/helper**', r => r.fulfill({ json: r.request().url().endsWith('/install') || !asked++ ? { ready: false, canInstall: true, installing: { percent: 40 } } : { ready: true, canInstall: true, installing: null } }));
  await other.route('**/api/files/probe**', r => r.fulfill({ json: { duration: 10, height: 1080, bitrate: null, qualities: [], owner: true, helper: { ready: true }, prefs: { start: 'native', max: 'native' } } }));
  await other.evaluate(() => { plState.owner = true; vcRenderQuality(); });
  await other.click('#vc-quality-menu [data-install]');
  await other.waitForFunction(() => document.getElementById('vc-quality-menu').textContent.includes('Installing… 40%'));
  await other.waitForFunction(() => plState.helper.ready && !document.getElementById('vc-quality-menu').textContent.includes('helper program'));
  await other.unrouteAll();
  await other.evaluate(p => { closePlayer(); openPlayer(p, 'old.mkv', 'video'); }, path.join(home, 'old.mkv'));
  await other.waitForFunction(() => /quality menu/.test(document.getElementById('vc-note').textContent));

  // Install and remove from Settings, with the download faked.
  await settings.goto(bare + '/settings'); await settings.waitForSelector('#video:not([hidden])');
  assert.match(await settings.textContent('.ds-helper'), /needs a free helper program/);
  assert.equal(await settings.textContent('.ds-helper-btn'), 'Install it (about 60 MB)');
  const state = { ready: false, canInstall: true, own: false, hardware: false, message: '', installing: null, prefs: await prefs() };
  let polls = 0;
  await settings.route('**/api/video/helper**', r => {
    const url = r.request().url();
    if (url.endsWith('/install')) Object.assign(state, { installing: { percent: 40 } });
    else if (url.endsWith('/remove')) Object.assign(state, { ready: false, own: false });
    else if (state.installing && ++polls > 2) Object.assign(state, { installing: null, ready: true, own: true });
    return r.fulfill({ json: state });
  });
  await settings.click('.ds-helper-btn');
  await settings.waitForSelector('.ds-helper:has-text("Installing… 40%")');
  await settings.waitForSelector('.ds-helper:has-text("is installed")');
  await settings.click('.ds-helper-btn:has-text("Remove it")');
  await settings.waitForSelector('.ds-helper-btn:has-text("Install it")');

  // Pieces from two encoder runs meet exactly, so going back has no jump. Then: stopping the server.
  const third = await serve(), url = String(third);
  await signIn(url);
  const { id } = await (await context.request.post(url + '/api/video/session', { data: { path: path.join(home, 'long.mp4') }, headers: { Origin: url } })).json();
  const stamps = async n => {
    const file = path.join(t.dir, `${n}.ts`);
    writeFileSync(file, await (await context.request.get(`${url}/api/video/${id}/360/${n}.ts`)).body());
    return execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=dts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map(parseFloat);
  };
  const later = await stamps(1), first = await stamps(0); // the second request starts a run of its own, from the beginning
  assert.ok(Math.abs(later[0] - first.at(-1) - 1 / 15) < 0.005, `one frame apart: ${first.at(-1)} then ${later[0]}`);
  assert.ok(encoders() > 0, 'still encoding ahead');
  const exited = new Promise(done => third.child.once('exit', (code, signal) => done(signal || code)));
  third.child.kill('SIGTERM');
  assert.equal(await Promise.race([exited, wait(8000).then(() => 'still running')]), 'SIGTERM');
  assert.equal(await gone(), 0, 'no encoder left after the server stopped');

  assert.deepEqual(errors, []);
  console.log('video stream: ok');
} finally {
  await end();
}
