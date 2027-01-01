// Themes: the colour rewriting (server/theme-css.js), the saved choice, and the built-in themes. No browser needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

process.env.ASSISTANT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mxt-'));
const { themeCss, themeHtml, themeVars, attachThemes, validChoice } = await import('../server/theme-css.js');
const express = (await import('express')).default;
const client = new URL('../client/', import.meta.url);

// What a browser computes when no theme variable is set: every var() falls back.
const OURS = /var\(--(?:(?:g|gr|t|c|b)-[0-9a-f]{6}|ink|ink-lift|acc|accent-theme|on-accent|scheme|shade)\b/;
function fallback(css) {
  const at = css.search(OURS);
  if (at < 0) return css;
  let depth = 0, comma = 0, i = at + 3;
  for (; i < css.length; i++) {
    if (css[i] === '(') depth++;
    else if (css[i] === ')') { if (--depth === 0) break; }
    else if (css[i] === ',' && depth === 1 && !comma) comma = i;
  }
  assert.ok(comma, `var() without a fallback: ${css.slice(at, i + 1)}`);
  return fallback(css.slice(0, at) + css.slice(comma + 1, i).trim() + css.slice(i + 1));
}

// ── Left alone ──
for (const css of [
  '#add { margin: 0 }', 'a#fff:hover, .x[data-c="#fff"] > #bad { display: none }',
  '.a{background-image:url("img.svg#fff")}', '.a{mask:url(#000)}', '/* color: #fff */', '.a::after{content:"#fff; { color: #000 }"}',
  '@import url(\'https://fonts.example/css?family=A:wght@400;500&display=swap\');', '@media (max-width: 700px) { }',
  '.lightbox{background:rgba(0,0,0,0.6);color:#fff}', '.a{background:#ef4444;color:#fff;border-color:rgba(255,255,255,.2)}',
  '.a{border-radius:999px}', '.a{border-radius:50%}', '.a{color:transparent}',
]) assert.equal(themeCss(css), css);

// ── Rewritten ──
assert.equal(themeCss('.a{box-shadow:0 8px 24px rgba(0,0,0,0.5)}'), '.a{box-shadow:0 8px 24px rgb(0 0 0 / calc(0.5 * var(--shade, 1)))}');
assert.equal(themeCss('.a{color:#fff}'), '.a{color:var(--t-ffffff, #fff)}');
assert.equal(themeCss('.a{background:#0D0D0D;border:1px solid #222}'), '.a{background:var(--g-0d0d0d, #0D0D0D);border:1px solid var(--g-222222, #222)}');
assert.equal(themeCss('.a{color:#f87171}'), '.a{color:var(--c-f87171, #f87171)}');
assert.equal(themeCss('.a{background:rgba(255,255,255,.08)}'), '.a{background:rgb(var(--ink, 255 255 255) / 0.08)}');
assert.match(themeCss('.a{color:rgba(255,255,255,.3)}'), /^\.a\{color:rgb\(var\(--ink, 255 255 255\) \/ calc\(0\.3 \+ 0\.7 \* var\(--ink-lift, 0\)\)\)\}$/);
assert.equal(themeCss('.a{font-size:13px;border-radius:8px 0 0 8px}'),
  '.a{font-size:calc(13px * var(--text-scale, 1));border-radius:calc(8px * var(--round, 1)) 0 0 calc(8px * var(--round, 1))}');
assert.match(themeCss(':root{--accent:#e5e5e5}'), /--accent:var\(--accent-theme, #e5e5e5\)\}\nhtml\[data-mode\] :where\(\.xterm/);
assert.match(themeCss('.b{background:var(--accent);color:#000}'), /color:var\(--on-accent, #000\)/);
assert.match(themeCss('@media print { .a { color: #000 } }'), /^@media print \{ \.a \{ color: var\(--t-000000, #000\) \} \}$/);
assert.match(themeCss(':root{ /* why */ --text: #c8c8c8; }'), /\/\* why \*\/ --text: var\(--t-c8c8c8, #c8c8c8\)/);
assert.equal(themeCss('.a{font: 600 14px inherit}'), '.a{font: 600 14px inherit}');
assert.equal(themeCss(themeCss('.a{color:#fff}')), themeCss('.a{color:#fff}'), 'rewriting twice changes nothing');

// ── Every real style sheet and page falls back to exactly what it was ──
const hex8 = (m) => {
  const h = m.slice(1).length === 4 ? [...m.slice(1)].map((c) => c + c).join('') : m.slice(1);
  const [r, g, b, a] = [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${Math.round((a / 255) * 1000) / 1000})`;
};
const same = (s) => s.replace(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{4})(?![\w-])/g, hex8).replace(/calc\(([\d.]+) \+ [\d.]+ \* 0\)/g, '$1').replace(/calc\(([\d.]+) \* 1\)/g, '$1').replace(/(?<![\w-])(rgba?)\(([^()]*)\)/g, (m, f, inner) => {
  const [r, g, b, a = '1'] = inner.split(/[\s,/]+/).filter(Boolean);
  return `rgba(${r},${g},${b},${Number(a)})`;
}).replace(/calc\((\d*\.?\d+(?:px|rem)) \* 1\)/g, '$1');
const bare = (css) => same(fallback(css)
  .replace(/\nhtml\[data-mode\] :where\([^)]*\)\{[^}]*\}/g, '')
  .replace(/calc\((\d*\.?\d+(?:px|rem)) \* var\(--(?:round|text-scale), 1\)\)/g, '$1')
);
let sheets = 0;
for (const file of fs.readdirSync(client, { recursive: true })) {
  if (!/\.(css|html)$/.test(file) || /^lib/.test(file)) continue;
  const text = fs.readFileSync(new URL(file, client), 'utf8');
  const blocks = file.endsWith('.css') ? [text] : [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  for (const css of blocks) {
    const out = themeCss(css);
    const [a, b] = [bare(out), bare(css)];
    let at = 0;
    while (at < a.length && a[at] === b[at]) at++;
    assert.ok(a === b, `${file} changed with no theme set: ${JSON.stringify(b.slice(at - 60, at + 60))} became ${JSON.stringify(a.slice(at - 60, at + 60))}`);
    assert.equal(out.split('{').length - out.split('}').length, css.split('{').length - css.split('}').length, file);
    sheets++;
  }
}
assert.ok(sheets > 15);

// ── Pages ──
const page = themeHtml('<head>\n<meta charset="UTF-8"><style>a{color:#fff}</style></head><i style="color:#fff"></i><i style="color:${c}"></i>', { mode: 'light' }, 'gffffff');
assert.match(page, /<meta charset="UTF-8"><script src="\/i18n\.js" data-lang="en"><\/script><script src="\/theme-list\.js"><\/script><script src="\/themes\.js" data-theme=/);
assert.match(page, /<style>a\{color:var\(--t-ffffff, #fff\)\}<\/style>/);
assert.match(page, /<i style="color:var\(--t-ffffff, #fff\)"><\/i><i style="color:\$\{c\}">/);
assert.ok(!themeHtml('<head></head>', { mode: '</script><script>alert(1)' }).includes('alert'));
assert.match(themeVars(client.pathname), /\bg000000\b.*\b[tc][0-9a-f]{6}\b/);

// ── The saved choice ──
const good = { mode: 'auto', dark: 'midnight', light: 'sky', shade: -0.5, accent: '#AbCdEf', textScale: 1.1, round: 0, contrast: 'high', motion: 'less' };
assert.deepEqual(validChoice(good), good);
assert.equal(validChoice({}).dark, 'original');
for (const bad of [
  null, 'x', [], { mode: 'x' }, { dark: '</script>' }, { light: 5 }, { shade: 2 }, { shade: '0' }, { shade: NaN },
  { accent: 'red' }, { accent: '#fff' }, { accent: '#000000</script>' }, { textScale: 9 }, { round: -1 }, { contrast: true },
  { motion: {} }, { extra: 1 }, { __proto__x: 1 }, JSON.parse('{"__proto__": 1}'), { toString: 1 },
]) assert.equal(validChoice(bad), null, JSON.stringify(bad));

const app = express();
app.use(express.json());
const themedStatic = attachThemes(app, { requireAuth: (req, res, next) => next(), clientDir: client.pathname });
app.get('/login', (req, res) => res.sendFile(path.join(client.pathname, 'login.html')));
app.use(themedStatic);
app.use(express.static(client.pathname));
const server = await new Promise((done) => { const s = app.listen(0, '127.0.0.1', () => done(s)); });
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = (body) => fetch(`${base}/api/theme`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  for (const bad of [{ dark: '</script>' }, { textScale: '1' }, [], { mode: 'dark', x: 1 }]) assert.equal((await put(bad)).status, 400);
  assert.equal((await put(good)).status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/theme`)).json(), good);
  for (const url of ['/login', '/dashboard.html', '/optimize.html', '/startup.html', '/projects.html', '/tailscale.html', '/server-desktop.html', '/']) {
    const res = await fetch(base + url);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /data-theme="\{&#34;mode&#34;:&#34;auto&#34;/, url);
  }
  const css = await fetch(`${base}/style.css`);
  assert.equal(css.headers.get('cache-control'), 'public, max-age=300, must-revalidate');
  assert.match(await css.text(), /var\(--g-000000, #000000\)/);
  assert.ok(!(await (await fetch(`${base}/lib/xterm.css`)).text()).includes('var(--'));
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status >= 400, true);
  assert.equal((await fetch(`${base}/nope.css`)).status, 404);
} finally { server.close(); fs.rmSync(process.env.ASSISTANT_DATA_DIR, { recursive: true, force: true }); }

// ── Built-in themes ──
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('theme-list.js', client), 'utf8'), { window });
const themes = window.MAXIMUS_THEMES;
const lum = (hex) => [1, 3, 5].reduce((sum, i, n) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return sum + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][n];
}, 0);
const contrast = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
assert.equal(themes.filter((t) => t.mode === 'dark').length, 15);
assert.equal(themes.filter((t) => t.mode === 'light').length, 15);
assert.equal(new Set(themes.map((t) => t.id)).size, 30);
assert.equal([themes[0].id, themes[0].bg, themes[0].surface, themes[0].ink, themes[0].muted, themes[0].accent].join(' '),
  'original #000000 #0d0d0d #ffffff #a0a0a0 #e5e5e5');
for (const t of themes) {
  assert.ok(validChoice({ [t.mode]: t.id }), t.id);
  assert.ok(contrast(t.ink, t.bg) >= 10 && contrast(t.ink, t.surface) >= 9, `${t.id} ink`);
  assert.ok(contrast(t.muted, t.surface) >= 4.5 && contrast(t.accent, t.surface) >= 4.5, `${t.id} muted/accent`);
}
console.log('themes ok');
