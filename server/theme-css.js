/**
 * Themes. The pages keep their hardcoded colours; they are rewritten while served so each literal becomes a CSS
 * variable with the original as its fallback. With the default look nothing sets those variables, so nothing changes.
 * client/themes.js computes the values:
 *   --g-rrggbb  neutral as surface / border      --gr-rrggbb  the same as "r g b", for translucent use
 *   --t-rrggbb  neutral as text                  --c-rrggbb   colour as text / border / fill
 *   --b-rrggbb  very dark colour used as a background
 */
import fs from 'fs';
import path from 'path';
import { languageScripts } from './language.js';
import { load, save } from './settings.js';

/** Parts that keep a dark screen in every theme: terminals and highlighted code. themes.js resets its variables there. */
export const ISLANDS = '.xterm,.slot-body,.term-pane,.term-fs-pane,#terminal-container,#term-fullscreen,#term-fs-container,'
  + '#term-tab-preview-inner,#term-tab-preview-arrow,#term-wrap,#agent-term-host,.ds-term,.code-block-wrapper,.code-wrap,#panel-code-tab';

const MASK = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^)]*)\)/gi;
const LITERAL = /(?<!var\(--(?:g|t|c|b)-[0-9a-f]{6},\s{0,3})(?<![\w&-])(#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|rgba?\(\s*\d[\d.]*[\s,]+\d[\d.]*[\s,]+\d[\d.]*(?:\s*[,/]\s*[\d.]+%?)?\s*\))/g;
const VAR_NAME = /--(g|gr|t|c|b)-([0-9a-f]{6})(?![0-9a-f])/g;

function parse(literal) {
  let r, g, b, a = 1;
  if (literal[0] === '#') {
    let h = literal.slice(1);
    if (h.length < 6) h = [...h].map((c) => c + c).join('');
    [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    if (h.length === 8) a = parseInt(h.slice(6), 16) / 255;
  } else {
    const n = literal.match(/[\d.]+%?/g);
    [r, g, b] = n.slice(0, 3).map(Number);
    if (n[3]) a = n[3].endsWith('%') ? parseFloat(n[3]) / 100 : Number(n[3]);
  }
  return { r, g, b, a: Math.round(a * 1000) / 1000, hex: [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('') };
}

const chroma = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
const lum = (c) => [c.r, c.g, c.b].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const neutral = (c) => chroma(c) <= 32;
const darkTint = (c) => !neutral(c) && lum(c) < 0.035;
const solidColour = (c) => !neutral(c) && !darkTint(c) && c.a >= 0.6;

function kindOf(prop) {
  if (prop.startsWith('--')) {
    if (/shadow/.test(prop)) return 'shadow';
    if (/text|muted|subtle|faint|(^|-)fg|ink|dim|label/.test(prop)) return 'text';
    return /bg|surface|card|panel|soft/.test(prop) ? 'bg' : 'other';
  }
  if (/^(color|caret-color|-webkit-text-fill-color)$/.test(prop)) return 'text';
  if (/^background/.test(prop)) return 'bg';
  if (/shadow|filter/.test(prop)) return 'shadow';
  return /mask/.test(prop) ? null : 'other';
}

/** One colour literal -> its themed form. `keep` = the rule paints its own fixed fill, so its neutrals stay. */
function colour(literal, prop, kind, keep, onAccent) {
  const c = parse(literal);
  const rgb = `${c.r} ${c.g} ${c.b}`;
  if (c.a === 0) return literal;
  if (prop === '--gradient' && c.a === 1 && !neutral(c)) return `var(--accent-theme, ${literal})`; // flat accent when themed
  if (prop === '--accent' && c.a === 1) return `var(--accent-theme, ${literal})`;
  if (prop === '--accent-fg' && c.a === 1) return `var(--on-accent, ${literal})`;

  if (!neutral(c)) {
    if (c.a < 1) return kind === 'text' && c.a >= 0.4 ? `var(--c-${c.hex}, ${literal})` : literal;
    if (kind === 'bg') return darkTint(c) ? `var(--b-${c.hex}, ${literal})` : literal;
    return kind === 'shadow' || keep === 'all' ? literal : `var(--c-${c.hex}, ${literal})`;
  }

  if (onAccent && kind === 'text') return `var(--on-accent, ${literal})`;
  if (keep === 'all' && kind !== 'shadow') return literal;
  if (keep === 'backdrop' && (kind === 'text' || (kind === 'bg' && Math.max(c.r, c.g, c.b) <= 16))) return literal;
  const black = Math.max(c.r, c.g, c.b) <= 8;
  if (kind === 'shadow' && black) return `rgb(0 0 0 / calc(${c.a} * var(--shade, 1)))`; // softer on bright pages
  if (c.a === 1) return `var(--${kind === 'text' ? 't' : 'g'}-${c.hex}, ${literal})`;

  const lifted = kind === 'text' ? `calc(${c.a} + ${Math.round((1 - c.a) * 1000) / 1000} * var(--ink-lift, 0))` : c.a;
  if (Math.min(c.r, c.g, c.b) >= 200) {
    const name = c.hex === 'e5e5e5' ? '--acc' : '--ink';
    return `rgb(var(${name}, ${rgb}) / ${lifted})`;
  }
  if (black && kind === 'other') return literal;
  return `rgb(var(--gr-${c.hex}, ${rgb}) / ${kind === 'text' && !black ? lifted : c.a})`;
}

const PX = /(?<![\w.#-])(\d*\.?\d+)(px|rem)\b/g;
const scale = (value, name, max = Infinity) => value.replace(PX, (m, n) => (
  Number(n) === 0 || Number(n) >= max ? m : `calc(${m} * var(--${name}, 1))`
));

// Dimmers behind dialogs and image viewers stay black, with their light text.
const BACKDROP = /overlay|backdrop|scrim|lightbox/i;

/** The declarations of one rule. `solid` = custom properties of this sheet that hold a strong colour. */
function rewriteRule(decls, solid, selector) {
  const parsed = decls.map((text) => /^((?:\s|\u0001\d+\u0001)*)(--[\w-]+|-?[a-zA-Z][\w-]*)(\s*:)([\s\S]*)$/.exec(text));
  // A rule with its own strong fill keeps the text that sits on it, e.g. white on a red button.
  let keep = false, onAccent = false;
  const mixed = new Set();
  const has = (prop, value) => parsed.some((m) => m && m[2] === prop && value.test(m[4]));
  const dimmer = BACKDROP.test(selector) || (has('position', /fixed/) && has('inset', /^\s*0(px)?\s*(!important)?$/));
  for (const m of parsed) {
    if (!m || !/^background(-color|-image)?$/i.test(m[2])) continue;
    const value = m[4];
    if (/var\(\s*--accent\s*[,)]/.test(value) || (/var\(\s*--gradient\s*[,)]/.test(value) && solid.has('--gradient'))) onAccent = true;
    const found = (value.match(LITERAL) || []).map(parse);
    // A fill mixing greys and colours (a page glow) is scenery, not a button: tint its colours instead.
    const scenery = found.some(solidColour) && found.some((c) => neutral(c) && c.a === 1);
    if (scenery) mixed.add(m);
    if ((!scenery && found.some(solidColour)) || [...value.matchAll(/var\(\s*(--[\w-]+)/g)].some((v) => !/^--(accent|gradient)$/.test(v[1])
      && (solid.has(v[1]) || /^--(red|green|blue|yellow|orange|purple|cyan|pink|danger|success|warn)/.test(v[1])))) keep = 'all';
    else if (!keep && dimmer && found.some((c) => Math.max(c.r, c.g, c.b) <= 16 && c.a > 0.3 && c.a < 1)) keep = 'backdrop';
  }
  return decls.map((text, i) => {
    const m = parsed[i];
    if (!m) return text;
    const [, indent, name, colon] = m;
    let value = m[4];
    const prop = name.startsWith('--') ? name : name.toLowerCase();
    if (/font-size$|^--fs/.test(prop)) return indent + name + colon + scale(value, 'text-scale');
    // `font: 600 14px inherit` is invalid and ignored today; with a var() in it, it would reset the font instead.
    if (prop === 'font' && /\s(inherit|initial|unset)\b/.test(value)) return text;
    if (prop === 'font') return indent + name + colon + value.replace(/(?<![\w.-])(\d*\.?\d+)px(?=\s*[/\s])/, 'calc($& * var(--text-scale, 1))');
    if (/radius/.test(prop)) return indent + name + colon + scale(value, 'round', 99);
    if (prop === 'color-scheme') return indent + name + colon + value.replace(/\bdark\b/, 'var(--scheme, dark)');
    const kind = prop.startsWith('--') && value.includes('gradient(') ? 'bg' : kindOf(prop);
    if (!kind) return text;
    value = value.replace(LITERAL, (literal) => {
      const c = parse(literal);
      return mixed.has(m) && !neutral(c) && c.a === 1 ? `var(--b-${c.hex}, ${literal})` : colour(literal, prop, kind, keep, onAccent);
    });
    return indent + name + colon + value;
  });
}

// Avatars sit on colours that scripts choose.
const LEFT_ALONE = /\.av\b/;

export function themeCss(css) {
  const masked = [];
  const source = String(css).replace(MASK, (m) => `\u0001${masked.push(m) - 1}\u0001`);
  const unmask = (s) => s.replace(/\u0001(\d+)\u0001/g, (_, i) => masked[i]);

  const solid = new Set();
  for (const [, name, value] of source.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+)/g)) {
    if ((value.match(LITERAL) || []).map(parse).some(solidColour)) solid.add(name);
  }

  // Split at { } ; outside parentheses. Text before "{" is a selector or at-rule and is never touched.
  const tokens = source.match(/(?:[^{};()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*[{};]?|[\s\S]/g) || [];
  let out = '', pending = [], selector = '';
  const flush = () => {
    if (!pending.length) return;
    const done = rewriteRule(pending.map((p) => p.body), solid, selector);
    done.forEach((body, i) => { out += body + pending[i].end; });
    // Islands re-declare the page's own variables, so they resolve to the original colours there.
    const vars = done.map((d) => d.replace(/\u0001\d+\u0001/g, '')).filter((d) => /^\s*--/.test(d));
    if (selector === ':root' && vars.length && pending.at(-1).end === '}') out += `\nhtml[data-mode] :where(${ISLANDS}){${vars.join(';')}}`;
    pending = [];
  };
  for (const token of tokens) {
    const end = /[{};]$/.test(token) ? token.slice(-1) : '';
    const body = end ? token.slice(0, -1) : token;
    if (end === '{') {
      flush();
      selector = body.replace(/\u0001\d+\u0001/g, '').trim();
      out += token;
      continue;
    }
    if (LEFT_ALONE.test(selector)) { out += token; if (end === '}') selector = ''; continue; }
    pending.push({ body, end });
    if (end === '}') { flush(); selector = ''; }
  }
  flush();
  return unmask(out);
}

const attr = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const styleAttrs = (html) => html.replace(/(\sstyle=")([^"<>]*)(")/g, (m, open, css, close) => (
  /\$\{|'\s*\+|\+\s*'/.test(css) ? m : open + themeCss(css) + close
));

/** Rewrites a page's own colours. No script tags yet: see withThemeScripts. */
export function rewriteHtml(html) {
  const out = String(html).replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, open, css, close) => (
    css.includes('${') ? m : open + themeCss(css) + close
  ));
  // The one accent-grey drawing in markup (SVG attributes take var() too).
  return styleAttrs(out).replace(/\b(fill|stroke)="#e5e5e5"/g, '$1="var(--g-e5e5e5, #e5e5e5)"');
}

const DEFAULT_CHOICE = {
  mode: 'dark', dark: 'original', light: 'paper', shade: 0, accent: null, textScale: 1, round: 1, contrast: 'normal', motion: 'full',
};
const range = (lo, hi) => (v) => typeof v === 'number' && v >= lo && v <= hi;
const oneOf = (...list) => (v) => list.includes(v);
const id = (v) => typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v);
const RULES = {
  mode: oneOf('dark', 'light', 'auto'), dark: id, light: id, shade: range(-1, 1),
  accent: (v) => v === null || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)),
  textScale: range(0.9, 1.25), round: range(0, 1.6), contrast: oneOf('normal', 'high'), motion: oneOf('full', 'less'),
};

/** A complete choice, or null if anything in the input is not allowed. This text ends up inside HTML. */
export function validChoice(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (!Object.keys(input).every((k) => Object.hasOwn(RULES, k) && RULES[k](input[k]))) return null;
  return { ...DEFAULT_CHOICE, ...input };
}

const scripts = (saved, vars) => '<script src="/theme-list.js"></script>'
  + `<script src="/themes.js" data-theme="${attr(JSON.stringify(validChoice(saved) || DEFAULT_CHOICE))}"`
  + ` data-vars="${attr(vars)}" data-islands="${attr(ISLANDS)}"></script>`;

// First in <head> (after the charset line), so the colours are set before anything is painted.
function withThemeScripts(html, saved, vars) {
  const at = /<meta\s+charset[^>]*>/i.exec(html) || /<head(\s[^>]*)?>/i.exec(html);
  if (!at) return html;
  const cut = at.index + at[0].length;
  return html.slice(0, cut) + languageScripts() + scripts(saved, vars) + html.slice(cut);
}

export function themeHtml(html, saved, vars = '') {
  return withThemeScripts(rewriteHtml(html), saved, vars);
}

/** Every variable name the client folder uses, e.g. "g0d0d0d t555555". */
export function themeVars(clientDir) {
  const names = new Set();
  for (const file of fs.readdirSync(clientDir, { recursive: true })) {
    if (!/\.(html|css|js)$/.test(file) || /^(lib|icons|fonts)[\\/]/.test(file)) continue;
    let text = fs.readFileSync(path.join(clientDir, file), 'utf8');
    if (file.endsWith('.css')) text = themeCss(text);
    else if (file.endsWith('.html')) text = rewriteHtml(text);
    for (const m of text.matchAll(VAR_NAME)) names.add(m[1] + m[2]);
  }
  return [...names].join(' ');
}

/**
 * Adds GET/PUT /api/theme, themes every res.sendFile of a client page, and returns the middleware that themes
 * .html and .css requests: mount it where express.static is, behind the same sign-in checks.
 */
export function attachThemes(app, { requireAuth, clientDir }) {
  const root = path.resolve(clientDir) + path.sep;
  const cache = new Map();
  let vars = null;

  const themable = (file) => file.startsWith(root) && /\.(html|css)$/.test(file)
    && !/^(lib|icons|fonts)[\\/]/.test(file.slice(root.length));

  // False = not ours or not there; express.static / sendFile then answer as before.
  function send(res, file) {
    let mtime;
    try { mtime = fs.statSync(file).mtimeMs; } catch { return false; }
    let hit = cache.get(file);
    if (hit?.mtime !== mtime) {
      const text = fs.readFileSync(file, 'utf8');
      hit = { mtime, body: file.endsWith('.css') ? themeCss(text) : rewriteHtml(text) };
      cache.set(file, hit);
    }
    const html = file.endsWith('.html');
    if (html) vars ??= themeVars(clientDir);
    res.type(html ? 'html' : 'css');
    res.send(html ? withThemeScripts(hit.body, load().theme, vars) : hit.body);
    return true;
  }

  app.use((req, res, next) => {
    const sendFile = res.sendFile;
    res.sendFile = function themedSendFile(file, ...rest) {
      const full = path.resolve(String(file));
      if (!rest.length && themable(full)) {
        if (!res.get('Cache-Control')) res.set('Cache-Control', 'public, max-age=0');
        if (send(res, full)) return undefined;
      }
      return sendFile.call(this, file, ...rest);
    };
    next();
  });

  app.get('/api/theme', requireAuth, (req, res) => res.json(validChoice(load().theme) || DEFAULT_CHOICE));
  app.put('/api/theme', requireAuth, (req, res) => {
    const theme = validChoice(req.body);
    if (!theme) return res.status(400).json({ error: 'That theme choice is not valid.' });
    save({ theme });
    res.json(theme);
  });

  return function themedStatic(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let file;
    try { file = decodeURIComponent(req.path); } catch { return next(); }
    file = path.join(clientDir, file.endsWith('/') ? `${file}index.html` : file);
    file = path.resolve(file);
    if (!themable(file) || !fs.existsSync(file)) return next();
    res.set('Cache-Control', file.endsWith('.html') ? 'no-cache' : 'public, max-age=300, must-revalidate');
    if (!send(res, file)) next();
  };
}
