// Lists the English texts people can see, for client/lang/*.json. Developer tool:
//   ACORN_FROM=<a project with acorn installed>/package.json node scripts/collect-strings.mjs [--missing]
// Prints JSON: every text, or with --missing only those a language file does not have yet.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const { parse } = createRequire(process.env.ACORN_FROM || import.meta.url)('acorn');
const app = path.resolve(import.meta.dirname, '..');
const SKIP = /^(lib|icons|fonts|lang)[\\/]|^(sw|themes|i18n|install-cursor-agents|scrollbar)\.(js|html)$/;
const SERVER = ['ai-connections', 'ai-tools', 'app-install', 'app-updates', 'chat-api', 'claude', 'desktop-vnc', 'files', 'login', 'optimize', 'private-access', 'server-desktop', 'startup', 'setup', 'index', 'terminals', 'users', 'video-stream', ...['files', 'fixes', 'git', 'index', 'lsp', 'preview', 'run', 'tasks', 'tools'].map((f) => `projects/${f}`)];

const found = new Map(); // text → first place it is used
// Built from data, so the source has no such text: Docker's own words and a menu name.
const EXTRA = ['AI & Coding', 'Exited', 'Created', 'Download speed', 'Upload speed', // the last two: data-word
   'Up Less than a second', 'Up About a minute', 'Up About an hour', ...['seconds', 'minutes', 'hours', 'days', 'weeks', 'months'].map((u) => `Up {} ${u}`)];
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', middot: '·', rarr: '→', larr: '←', times: '×', bull: '•', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', copy: '©', darr: '↓', uarr: '↑' };
const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (m, n) => (n[0] === '#' ? String.fromCodePoint(n[1] === 'x' ? parseInt(n.slice(2), 16) : Number(n.slice(1))) : ENTITY[n] ?? m));

function add(raw, where) {
  const text = decode(raw).replace(/\s+/g, ' ').trim();
  const words = text.replace(/\{\}/g, ' ');
  if (text.length > 700 || !/[A-Za-z]{2}/.test(words) || (text.includes('{}') && words.replace(/[^A-Za-z]/g, '').length < 3)) return;
  if (/^\{\}[-\w]*$|^[\w-]*-\{\}[-\w{}]*$|^[a-z]+ [a-z]+-[a-z-]+/.test(text)) return;
  if (/^[\w.-]*[/_@#=\\][\w./#=&?%:{}@\\-]*$/.test(text) || /^(https?:|[a-z]+-[a-z-]+$|[a-z]+[A-Z]\w*$|--|\.\w|[MmLl]\d)/.test(text)) return; // paths, classes, names in code
  if (!found.has(text)) found.set(text, where);
}

const ATTRS = /\b(?:placeholder|title|aria-label|alt|data-tooltip|data-tip)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
function html(source, where) {
  const clean = source.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg|code|pre)\b[\s\S]*?<\/\1>/gi, '\u0001');
  for (const tag of clean.match(/<[a-z][^>]*>/gi) || []) for (const m of tag.matchAll(ATTRS)) add(m[1] ?? m[2], where);
  for (const text of clean.replace(/<\/?[a-z][^>]*(>|$)/gi, '\u0001').split('\u0001')) add(text, where);
}

const UI_NAME = /^(textContent|innerText|innerHTML|title|placeholder|label|text|desc|description|name|message|error|hint|ariaLabel|tag|summary|heading|tooltip|sub|subtitle|empty|note|detail|why|body)$/;
const looksWritten = (s) => /^[^a-zA-Z]*[A-Z{][^A-Z_]*[a-z]/.test(s) && !/[{}();=]\s*$|^\W*[A-Z][a-zA-Z]+[A-Z]\w*$/.test(s.replace(/\{\}/g, '')) || /^[A-Za-z’',.{}\s-]+ [a-z]/.test(s) && /[a-z]{3}/.test(s);
function js(source, where, onlyMessages = false) {
  let tree;
  try { tree = parse(source, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true }); } catch { tree = parse(source, { ecmaVersion: 'latest', allowReturnOutsideFunction: true }); }
  const visit = (node, parent, named) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression') {
      const [on, call] = [node.callee.object?.name, node.callee.property?.name];
      if (on === 'console' || /^(add|remove|toggle|contains|replace|querySelector|querySelectorAll|closest|matches|getElementById|addEventListener|getItem|setItem|includes|startsWith|sendToAI)$/.test(call || node.callee.name)) {
        node.arguments.filter((n) => /Function|Call/.test(n.type)).forEach((n) => visit(n, node, false));
        visit(node.callee, node, false);
        return;
      }
    }
    if (node.type === 'AssignmentExpression' && /^(className|cssText|id|transition|transform|fontFamily)$/.test(node.left.property?.name)) return;
    if (node.type === 'Property' && /^(className|id|cls|key|cmd|value|tags)$/.test(node.key.name)) return visit(node.value.type === 'Literal' || node.value.type === 'TemplateLiteral' ? null : node.value, node, false);
    if (node.type === 'BinaryExpression' && /^[=!]==?$/.test(node.operator)) return;
    let text = null;
    if (node.type === 'Literal' && typeof node.value === 'string') text = node.value;
    if (node.type === 'TemplateLiteral') text = node.quasis.map((q) => q.value.cooked ?? '').join('{}');
    if (node.type === 'BinaryExpression' && node.operator === '+' && parent?.type !== 'BinaryExpression') {
      const flat = (n) => (n.type === 'BinaryExpression' && n.operator === '+' ? flat(n.left) + flat(n.right) : n.type === 'Literal' ? String(n.value) : n.type === 'TemplateLiteral' ? n.quasis.map((q) => q.value.cooked ?? '').join('{}') : '{}');
      text = flat(node);
    }
    if (text !== null && !(parent?.type === 'ImportDeclaration' || (parent?.type === 'Property' && parent.key === node && !parent.computed))) {
      if (/<[a-z][^>]*>/i.test(text)) { if (!onlyMessages) html(text, where); } else if (onlyMessages ? named && / /.test(text) : (named && /[A-Za-z]{3}/.test(text)) || (looksWritten(text) && !/^(GET|POST|PUT|DELETE)$/.test(text))) add(text, where);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === 'type' || key === 'start' || key === 'end') continue;
      let name = named;
      if (node.type === 'Property' && key === 'value') name = UI_NAME.test(node.key.name || node.key.value);
      else if (node.type === 'AssignmentExpression' && key === 'right') name = UI_NAME.test(node.left.property?.name);
      else if (node.type === 'CallExpression' && key === 'arguments') name = /^(fail|plain|alert|confirm|prompt|showToast|toast|addSystemMessage|say|Error|setStatus|status)$/i.test(node.callee.name || node.callee.property?.name || '');
      else if (node.type === 'NewExpression' && key === 'arguments') name = node.callee.name === 'Error';
      else if (/Function/.test(node.type) || node.type === 'BlockStatement' || node.type === 'CallExpression') name = false;
      if (Array.isArray(value)) value.forEach((v) => visit(v, node, name));
      else if (value && typeof value === 'object') visit(value, node, name);
    }
  };
  visit(tree, null, false);
}

EXTRA.forEach((t) => add(t, 'extra'));
for (const file of fs.readdirSync(path.join(app, 'client'), { recursive: true }).sort()) {
  if (SKIP.test(file) || !/\.(html|js)$/.test(file)) continue;
  const source = fs.readFileSync(path.join(app, 'client', file), 'utf8');
  if (file.endsWith('.js')) { js(source, file); continue; }
  html(source, file);
  for (const m of source.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*type="(?!module))[^>]*>([\s\S]*?)<\/script>/gi)) js(m[1], file);
}
for (const name of SERVER) {
  const file = path.join(app, 'server', `${name}.js`);
  if (fs.existsSync(file)) js(fs.readFileSync(file, 'utf8'), `server/${name}.js`, true);
}

if (process.argv.includes('--missing')) {
  const dir = path.join(app, 'client/lang');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  const known = Object.fromEntries(files.map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))]));
  console.log(JSON.stringify(Object.fromEntries(files.map((f) => [f, [...found.keys()].filter((k) => !(k in known[f]))])), null, 1));
} else console.log(JSON.stringify(process.argv.includes('--where') ? Object.fromEntries(found) : [...found.keys()], null, 1));
