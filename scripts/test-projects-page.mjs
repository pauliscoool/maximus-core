// The Projects page in a real browser, on a home folder made for this test. Terminals are stand-ins, so nothing touches real ones.
// PLAYWRIGHT_FROM=<a playwright with installed browsers>/package.json node scripts/test-projects-page.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'projects-page-')), at = (...p) => path.join(dir, ...p), client = fileURLToPath(new URL('../client/', import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches' : process.platform === 'win32' ? 'AppData/Local' : '.cache', 'ms-playwright'); // the home folder changes below
fs.mkdirSync(at('data')); fs.mkdirSync(at('home'));
Object.assign(process.env, { HOME: at('home'), USERPROFILE: at('home'), ASSISTANT_DATA_DIR: at('data'), ALLOWED_ROOTS: at('home'), GIT_CONFIG_GLOBAL: at('gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });
const express = (await import('express')).default, { WebSocketServer } = await import('ws');
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const { attachProjects } = await import('../server/projects/index.js');

const app = express(), server = http.createServer(app), typed = [], closed = [];
app.use(express.json({ limit: '10mb' }));
const { attachSocket } = attachProjects(app, { sessionMiddleware: (req, res, next) => next(), isOwner: () => true });
attachSocket(server);
const fake = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => { if (req.url.startsWith('/ws/terminal')) fake.handleUpgrade(req, socket, head, (ws) => { ws.send(JSON.stringify({ type: 'output', data: 'ready $ ', replay: true })); ws.on('message', (m) => { m = JSON.parse(m); if (m.type === 'input') { typed.push(m.data); ws.send(JSON.stringify({ type: 'output', data: m.data })); } }); }); });
app.delete('/api/terminals/:id', (req, res) => { closed.push(req.params.id); res.json({}); });
app.use(express.static(client, { extensions: ['html'] })); app.use('/api', (req, res) => res.json({}));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch(), errors = [];
const watchdog = setTimeout(() => { console.error('Took too long'); process.exit(1); }, 110_000);
const open = async (more = {}) => { const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', ...more }), p = await c.newPage(); p.setDefaultTimeout(9000); p.on('pageerror', (e) => errors.push(e.stack)); await p.goto(`${base}/projects`); return p; };
const until = async (what, fn) => { for (let i = 0; i < 90; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error(`Never happened: ${what}`); };
const file = (...p) => at('home', 'Projects', ...p), read = (...p) => fs.readFileSync(file(...p), 'utf8');

let failed = null;
try {
  const p = await open(), row = (name) => p.locator(`.pw-row[data-path="${name}"]`), run = (fn, x) => p.evaluate(fn, x);

  // Make one from a starting point
  await p.click('.pj-start:has-text("Website")');
  await p.fill('.pj-new-name input', 'My first site'); await p.click('.pj-new-foot .is-main');
  await p.waitForSelector('.pw-tab');
  assert.ok(read('my-first-site', 'index.html').includes('My first site'));
  const box = await run(() => ['.pw-top', '.pw-group', '.pw-side', '.pw-bar'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom].map(Math.round); }));
  assert.ok(box[1][1] >= box[0][3] && box[1][0] >= box[2][2] - 1 && box[1][3] <= box[3][1], `The parts lie over each other: ${JSON.stringify(box)}`);

  await until('the left panel made room', () => run(() => { const s = document.getElementById('shared-workspace-sidebar'); return !s || getComputedStyle(s).visibility === 'hidden'; }));

  // Write, save by itself
  await row('script.js').click(); await p.waitForSelector('.pw-tab[aria-selected=true]:has-text("script.js")');
  await until('the script is open', () => run(() => window.Projects.work.group.editor?.getModel()?.uri.path.endsWith('script.js')));
  await run(() => { const e = window.Projects.work.group.editor; e.focus(); e.setPosition({ lineNumber: 1, column: 1 }); });
  await p.keyboard.type('// hello from the test\n');
  await until('saved by itself', () => read('my-first-site', 'script.js').startsWith('// hello from the test\n'));
  // Another program changes the file
  fs.writeFileSync(file('my-first-site', 'script.js'), '// from VS Code\n');
  await until('the change from outside shows', () => run(() => window.Projects.work.group.editor.getValue() === '// from VS Code\n'));

  // Files: make, rename, delete, undo
  await p.click('.pw-side-head [title^="New file"]'); await p.fill('.pw-name', 'lib/tools.js'); await p.keyboard.press('Enter');
  await until('the new file is there', () => fs.existsSync(file('my-first-site', 'lib', 'tools.js')));
  await row('lib/tools.js').click(); await p.keyboard.press('F2'); await p.fill('.pw-name', 'helpers.js'); await p.keyboard.press('Enter');
  await until('renamed', () => fs.existsSync(file('my-first-site', 'lib', 'helpers.js')));
  await until('the tab has the new name', () => p.locator('.pw-tab:has-text("helpers.js")').count());
  await row('lib/helpers.js').click(); await p.keyboard.press('Delete');
  await until('deleted', () => !fs.existsSync(file('my-first-site', 'lib', 'helpers.js')));
  await p.click('.pj-toast button:has-text("Undo")'); await until('back again', () => fs.existsSync(file('my-first-site', 'lib', 'helpers.js')));

  // Find a file
  await p.keyboard.press('Control+p'); await p.keyboard.type('stcss'); await until('found', () => p.locator('.pw-quick-list button').first().innerText().then((t) => t.includes('style.css'))); await p.keyboard.press('Enter');
  await p.waitForSelector('.pw-tab[aria-selected=true]:has-text("style.css")');
  // The bar behind the line follows
  await until('the style sheet is open', () => run(() => window.Projects.work.group.editor?.getModel()?.uri.path.endsWith('style.css')));
  await run(() => window.Projects.work.group.editor.setPosition({ lineNumber: 5, column: 1 }));
  await until('the line is marked', () => run(() => { const e = window.Projects.work.group.editor; return document.querySelector('.pw-line').style.transform === `translateY(${e.getTopForLineNumber(5)}px)`; }));
  // Two halves
  await p.keyboard.press('Control+\\'); await until('two halves', () => p.locator('.pw-group').count().then((n) => n === 2));
  await p.locator('.pw-group').nth(1).locator('.pw-x').first().click(); await until('one again', () => p.locator('.pw-group').count().then((n) => n === 1));

  // Search and replace in all files
  await p.keyboard.press('Control+Shift+F'); await p.fill('.pw-search input[type=search]', 'my first site');
  await until('found in files', () => p.locator('.pw-hit').count().then((n) => n >= 2));
  await p.click('.pw-search [title=Replace]'); await p.fill('[aria-label="Replace with"]', 'Our site'); await p.click('[title="Replace all"]'); await p.click('dialog[open] .is-main');
  await until('replaced', () => read('my-first-site', 'index.html').includes('Our site'));

  // Run, preview, live reload, stop
  await p.keyboard.press('F5');
  const page = await until('the preview shows the page', () => p.frames().find((f) => /localhost:\d+\/$/.test(f.url()) && f !== p.mainFrame()));
  await until('its heading', () => page.locator('h1').innerText().then((t) => t === 'Our site', () => false));
  fs.writeFileSync(file('my-first-site', 'index.html'), read('my-first-site', 'index.html').replace('<h1>Our site', '<h1>Brand new'));
  await until('reloads by itself', () => p.frames().at(-1).locator('h1').innerText().then((t) => t === 'Brand new', () => false));
  const size = () => run(() => Math.round(document.querySelector('.pw-device').getBoundingClientRect().width)), wide = await size();
  await p.click('.pw-view [aria-label="Phone"]'); await until('phone size', async () => await size() < wide);
  await p.keyboard.press('Shift+F5'); await until('stopped', () => p.locator('.pw-run:has-text("Run")').count());

  // Git
  await p.click('.pw-act[aria-label^="Git"]'); await p.waitForSelector('.pw-change');
  await p.fill('.pw-commit textarea', 'The start'); await p.click('.pw-commit .is-main');
  await p.fill('dialog[open] [aria-label=Name]', 'Test'); await p.fill('dialog[open] [aria-label=Email]', 'test@example.com'); await p.click('dialog[open] .is-main');
  await until('a version', () => p.locator('.pw-log li:has-text("The start")').count());
  fs.appendFileSync(file('my-first-site', 'style.css'), '\n.a { color: red; }\n');
  await p.click('.pw-change:has-text("style.css")'); await p.waitForSelector('.monaco-diff-editor .line-insert');

  // Terminals
  await p.keyboard.press('Control+`'); await p.waitForSelector('.pw-ptab[aria-selected=true]:has-text("Terminal") + *, .pw-ptab[aria-selected=true]:has-text("Terminal")');
  await until('the terminal has the keyboard', () => run(() => Boolean(document.activeElement?.closest('.pw-term')))); await p.keyboard.type('ls'); await until('typed', () => typed.join('') === 'ls');
  await p.locator('.pw-ptab[aria-selected=true] .pw-x').click(); await until('closed for real', () => closed.length === 1);

  // Look: theme, kept after a reload, with the open files
  await run(() => window.Projects.set({ theme: 'github' })); await until('kept', () => JSON.parse(fs.readFileSync(fs.readdirSync(at('data')).map((f) => at('data', f)).find((f) => /projects.*json$/.test(f)), 'utf8')).prefs?.theme === 'github');
  await new Promise((r) => setTimeout(r, 900)); await p.reload(); await p.waitForSelector('.pw-tab');
  assert.ok((await p.locator('.pw-tab').count()) >= 2, 'The open files were forgotten');
  assert.equal(await run(() => getComputedStyle(document.querySelector('.pw-group')).backgroundColor), 'rgb(255, 255, 255)');
  await p.click('[title="All projects"]'); await p.waitForSelector('.pj-card:has-text("My first site")');
  await until('the left panel is back, beside the cards', () => run(() => { const s = document.getElementById('shared-workspace-sidebar') || document.getElementById('sidebar'); return !s || (getComputedStyle(s).visibility === 'visible' && Math.round(s.getBoundingClientRect().right) <= document.querySelector('.pj-card').getBoundingClientRect().left); }));

  // A program with a mistake
  await p.keyboard.press('Escape'); fs.mkdirSync(file('broken'), { recursive: true });
  const made = await run(() => fetch('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Broken', template: 'node-script' }) }).then((r) => r.json()));
  assert.ok(made.id, JSON.stringify(made));
  const script = ['index.js', 'index.mjs', 'index.ts', 'main.js'].find((f) => fs.existsSync(path.join(made.full || made.path, f))), code = path.join(made.full || made.path, script);
  fs.writeFileSync(code, 'const a = 1;\n\nthrow new TypeError("that is wrong");\n');
  await p.goto(`${base}/projects#${made.id}`); await p.reload(); await p.waitForSelector('.pw-run'); await new Promise((r) => setTimeout(r, 600)); await p.click('.pw-run');
  await p.waitForSelector('.pw-card:has-text("that is wrong")'); await p.click('.pw-at');
  await until('jumped to the line', () => run(() => window.Projects.work.group.editor?.getPosition().lineNumber === 3));

  // Phones: one part at a time
  const m = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await m.tap('.pj-card:has-text("My first site") .pj-open'); await m.waitForSelector('.pw-phone button');
  for (const [id, part] of [['side', '.pw-side'], ['code', '.pw-groups'], ['run', '.pw-panel'], ['view', '.pw-view']]) {
    await m.tap(`.pw-phone [data-to=${id}]`); await new Promise((r) => setTimeout(r, 350));
    assert.deepEqual(await m.evaluate(() => ['.pw-side', '.pw-groups', '.pw-panel', '.pw-view'].filter((s) => getComputedStyle(document.querySelector(s)).display !== 'none' && document.querySelector(s).getClientRects().length)), [part]);
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${id} is wider than the phone`);
    assert.ok(await m.evaluate(() => !document.activeElement?.matches('input, textarea')), 'The keyboard would pop up');
  }
  assert.deepEqual(errors, []);
  console.log('ok');
} catch (err) { failed = err; for (const c of browser.contexts()) for (const [i, p] of c.pages().entries()) if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/fail-${i}-${p.viewportSize().width}.png` }).catch(() => {}); console.error(err, errors); }
clearTimeout(watchdog);
await browser.close(); for (const x of (await (await fetch(`${base}/api/projects`)).json()).projects) await fetch(`${base}/api/projects/${x.id}/stop`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: '{}' });
server.close(); await new Promise((r) => setTimeout(r, 500)); fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
