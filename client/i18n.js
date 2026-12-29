// Languages. The pages are written in English; client/lang/<id>.json holds the same texts in another language, and this
// swaps them as they appear on the page. A text that is not in the file stays English. `{}` in a text stands for a
// changing part, `{1}` `{2}` in the translation say where each one goes. New texts: scripts/collect-strings.mjs.
(() => {
  'use strict';
  const LIST = [['en', 'English'], ['es', 'Español'], ['tl', 'Filipino'], ['ru', 'Русский'], ['uk', 'Українська']];
  const current = document.currentScript?.dataset.lang || 'en';

  /** Saves the choice and shows the page again in that language. */
  async function choose(id) {
    const res = await fetch('/api/language', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: id }) });
    if (res.ok) location.reload();
  }
  /** Puts the language buttons in `box`. */
  function mount(box) {
    if (!document.getElementById('lang-style')) {
      document.head.append(Object.assign(document.createElement('style'), { id: 'lang-style', textContent: `
        .lang-pick { display: flex; flex-wrap: wrap; gap: 6px; }
        .lang-pick button { flex: none; min-height: 36px; width: auto; margin: 0; padding: 0 14px; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 9px; background: transparent; color: inherit; font: 500 13px/1 inherit; font-family: inherit; opacity: 0.75; cursor: pointer; transition: opacity 0.15s; }
        .lang-pick button:hover, .lang-pick button[aria-pressed="true"] { opacity: 1; }
        .lang-pick button[aria-pressed="true"] { border-color: currentColor; }` }));
    }
    box.classList.add('lang-pick');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Language');
    box.replaceChildren(...LIST.map(([id, name]) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: name, lang: id });
      b.setAttribute('aria-pressed', String(id === current));
      b.onclick = () => id !== current && choose(id);
      return b;
    }));
  }
  window.MaximusLanguage = { current, choose, mount };

  const words = window.MAXIMUS_WORDS;
  if (!words) return;
  document.documentElement.lang = current;

  // What people or programs wrote is never translated, even when it matches a text of ours. data-translate opts back in.
  const LEAVE = 'script, style, code, pre, textarea, [contenteditable="true"], [data-own], .lang-pick, .xterm, .hljs, .bubble, .ai-msg, .prose, .cp-detail, .cp-more, .cp-ask pre, '
    + '.convo-item-title, .convo-entry, .message-files, #chat-title, .chat-row-title, .file-name, .fh-name, .bc-label, .ext-name, .legend-name, .iface-name, .log-text, .log-unit, '
    + '#sess-label:not([data-translate]), .sess-item .nm, .sess-group-name .nm, .slot-title, .tab-label, .docker-name, #breadcrumb';
  const ATTRS = ['placeholder', 'title', 'aria-label', 'alt', 'data-tooltip', 'data-tip'];

  const exact = new Map(), patterns = [];
  for (const [en, out] of Object.entries(words)) {
    if (!en.includes('{}')) { exact.set(en, out); continue; }
    const parts = en.split('{}').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    patterns.push({ test: new RegExp(`^${parts.join('([\\s\\S]*?)')}$`), out, fixed: en.replaceAll('{}', '').length });
  }
  patterns.sort((a, b) => b.fixed - a.fixed); // the most specific one wins

  const seen = new Map();
  function translate(text) {
    const core = text.trim().replace(/\s+/g, ' ');
    if (core.length < 2 || core.length > 700 || !/[A-Za-z]{2}/.test(core)) return text;
    let out = seen.get(core);
    if (out === undefined) {
      out = exact.get(core) ?? null;
      if (out === null) {
        for (const p of patterns) {
          const m = p.test.exec(core);
          if (!m) continue;
          out = p.out.replace(/\{(\d)\}/g, (_, n) => exact.get(m[n]) ?? m[n] ?? '');
          break;
        }
      }
      if (seen.size > 4000) seen.clear();
      seen.set(core, out);
    }
    return out === null ? text : /^\s*/.exec(text)[0] + out + /\s*$/.exec(text)[0];
  }
  window.MaximusLanguage.translate = translate;

  const mine = new WeakMap(); // what we last wrote, so a translation is never translated again
  const left = (el) => el?.closest(LEAVE) && !el.closest('[data-translate]');
  function textNode(node) {
    const el = node.parentElement;
    if (!el || mine.get(node) === node.data || !/[A-Za-z]{2}/.test(node.data) || left(el)) return;
    const out = el.dataset.word ? translate(el.dataset.word) : translate(node.data); // data-word: this place needs another word
    if (out === node.data || out === el.dataset.word) return;
    if (el.tagName === 'OPTION' && !el.hasAttribute('value')) el.value = el.text; // its text was also its value
    mine.set(node, out);
    node.data = out;
  }
  function attribute(el, name) {
    const value = el.getAttribute(name);
    if (!value) return;
    const written = mine.get(el) || mine.set(el, {}).get(el);
    if (written[name] === value || (name !== 'placeholder' && left(el))) return;
    const out = translate(value);
    if (out !== value) { written[name] = out; el.setAttribute(name, out); }
  }
  function walk(root) {
    if (root.nodeType === 3) return textNode(root);
    if (root.nodeType !== 1 || root.matches('script, style, .xterm')) return;
    const tree = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = root; n; n = tree.nextNode()) {
      if (n.nodeType === 3) textNode(n);
      else for (const a of ATTRS) if (n.hasAttribute(a)) attribute(n, a);
    }
  }
  walk(document.documentElement);
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === 'childList') c.addedNodes.forEach(walk);
      else if (c.type === 'characterData') textNode(c.target);
      else attribute(c.target, c.attributeName);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  // Dates in the same language, unless the page asks for a special format.
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const original = Date.prototype[name];
    Date.prototype[name] = function (locale, options) {
      return original.call(this, !locale || /^en(-US|-GB)?$/.test(locale) || !locale.length ? (current === 'tl' ? 'fil' : current) : locale, options);
    };
  }
  for (const name of ['alert', 'confirm', 'prompt']) {
    const original = window[name].bind(window);
    window[name] = (message, ...rest) => original(typeof message === 'string' ? translate(message) : message, ...rest);
  }
})();
