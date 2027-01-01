// The editor of the Projects page: file tree, tabs, split editors, quick open, saving. What sits around it
// (running, preview, terminals, search, Git, packages) is in projects-panels.js. Needs projects-look.js and Monaco.
(() => {
  'use strict';
  const P = window.Projects, { h, icon, img, own, ask } = P, monaco = window.monaco, enc = encodeURIComponent;
  const mac = /Mac|iP/.test(navigator.platform), key = (k) => k.replace('mod', mac ? '⌘' : 'Ctrl').replace('shift', mac ? '⇧' : 'Shift').replace('alt', mac ? '⌥' : 'Alt').split('+').map((x) => (x.length === 1 ? x.toUpperCase() : x)).join(mac ? '' : '+');

  // ── Monaco: workers, more languages, colours ───────────────────────────────
  self.MonacoEnvironment = { getWorker: (_, label) => new Worker(`/lib/monaco/${{ typescript: 'ts', javascript: 'ts', css: 'css', scss: 'css', less: 'css', json: 'json', html: 'html', handlebars: 'html', razor: 'html' }[label] || 'editor'}.worker.js`) };
  const MODE = { vue: 'html', svelte: 'html', astro: 'html', jsonc: 'json', zig: 'rust', gleam: 'rust', nim: 'python', cr: 'ruby', toml: 'ini', lock: 'ini', env: 'ini', conf: 'ini', cfg: 'ini', ipynb: 'json', mjs: 'javascript', cjs: 'javascript', mts: 'typescript', cts: 'typescript', jl: 'julia', erb: 'html', ejs: 'html', txt: 'plaintext', log: 'plaintext', csv: 'plaintext', bash: 'shell', zsh: 'shell' };
  const NAMES = new Map(monaco.languages.getLanguages().flatMap((l) => [...(l.extensions || []).map((e) => [e.slice(1).toLowerCase(), l.id]), ...(l.filenames || []).map((f) => [f.toLowerCase(), l.id])]));
  P.modeOf = (path) => { const name = path.split('/').pop().toLowerCase(), end = name.split('.').pop(); return /^\.env/.test(name) ? 'ini' : /^(\.gitignore|\.dockerignore|procfile)$/.test(name) ? 'shell' : /^(gemfile|rakefile)$/.test(name) ? 'ruby' : MODE[end] || NAMES.get(name) || NAMES.get(end) || 'plaintext'; };
  // Names before a bracket get the colour of a function, and tags inside JavaScript the colour of a tag.
  const CALL = [/[a-zA-Z_$][\w$]*(?=\s*\()/, { cases: { '@keywords': 'keyword', '@default': 'function' } }];
  const JSX = [[/(<\/)([A-Za-z][\w.]*)(>)/, ['delimiter', 'tag', 'delimiter']], [/(<)([A-Za-z][\w.]*)(?=\s*$|\s+[\w-]+[=\s>/{]|\s*\/?>\s*$|>[^()=;]*<)/, ['delimiter', 'tag']]];
  for (const l of monaco.languages.getLanguages()) if (/^(typescript|javascript|python|go|rust|java|kotlin|csharp|cpp|c|ruby|php|lua|swift|dart|scala|julia|elixir)$/.test(l.id)) l.loader?.().then(({ language }) => {
    if (!language?.tokenizer || language.calls) return;
    language.calls = true;
    const at = language.tokenizer.common || language.tokenizer.root;
    at.unshift(...(/script$/.test(l.id) ? JSX : []), language.keywords ? CALL : [CALL[0], 'function']);
  }, () => {});
  const ts = monaco.typescript || monaco.languages.typescript, quiet = { noSemanticValidation: true, noSyntaxValidation: false, noSuggestionDiagnostics: true };
  const COMPILER = { allowJs: true, allowNonTsExtensions: true, jsx: 4, module: 99, moduleResolution: 2, target: 99, esModuleInterop: true };
  for (const d of [ts.typescriptDefaults, ts.javascriptDefaults]) { d.setDiagnosticsOptions(quiet); d.setCompilerOptions(COMPILER); d.setEagerModelSync(true); }
  monaco.json?.jsonDefaults?.setDiagnosticsOptions({ validate: true, allowComments: true, trailingCommas: 'ignore', enableSchemaRequest: false });
  const A = (c, n) => c + n;
  function paintEditor() {
    const t = P.theme, k = t.kinds, w = P.w, rule = (token, c, more) => ({ token, foreground: c.slice(1), ...more });
    monaco.editor.defineTheme('pj', {
      base: t.light ? 'vs' : 'vs-dark', inherit: true,
      rules: [rule('', t.fg), rule('comment', k.comment, { fontStyle: 'italic' }), ...['string', 'string.value.json', 'attribute.value', 'regexp', 'string.sql'].map((x) => rule(x, k.string)), ...['number', 'number.hex', 'constant', 'boolean', 'attribute.value.number', 'attribute.value.unit', 'enumMember'].map((x) => rule(x, k.number)), ...['keyword', 'keyword.json', 'storage', 'metatag', 'modifier', 'keyword.flow', 'macro'].map((x) => rule(x, k.keyword)), ...['function', 'method', 'predefined', 'predefined.sql', 'support.function'].map((x) => rule(x, k.func)), ...['type', 'type.identifier', 'class', 'interface', 'enum', 'struct', 'typeParameter', 'namespace', 'annotation', 'type.yaml'].map((x) => rule(x, k.type)), ...['tag', 'tag.html', 'metatag.html'].map((x) => rule(x, k.tag)), ...['attribute.name', 'attribute.name.html'].map((x) => rule(x, k.attr)), ...['string.key.json', 'property.json', 'key'].map((x) => rule(x, k.key)), ...['identifier', 'variable', 'parameter', 'property', 'variable.name'].map((x) => rule(x, t.fg)), ...['delimiter', 'operator', 'delimiter.bracket', 'delimiter.html'].map((x) => rule(x, P.mix(t.bg, t.fg, .72))), rule('invalid', t.red)],
      colors: {
        'editor.background': t.bg, 'editor.foreground': t.fg, 'editorGutter.background': t.bg, 'minimap.background': t.bg, 'editorCursor.foreground': t.accent, 'editorLineNumber.foreground': P.enough(P.mix(t.bg, t.muted, .62), t.bg, 3), 'editorLineNumber.activeForeground': t.fg, 'editorBracketHighlight.foreground1': P.enough(t.light ? t.blue : t.yellow, t.bg, 4), 'editorBracketHighlight.foreground2': P.enough(t.light ? t.orange : t.purple, t.bg, 4), 'editorBracketHighlight.foreground3': P.enough(t.light ? t.green : t.blue, t.bg, 4), 'editor.lineHighlightBackground': w.now, 'editor.lineHighlightBorder': A(t.bg, '00'),
        'editor.selectionBackground': P.mix(t.bg, t.accent, .3), 'editor.inactiveSelectionBackground': P.mix(t.bg, t.accent, .17), 'editor.selectionHighlightBackground': A(t.accent, '26'), 'editor.wordHighlightBackground': A(t.accent, '24'), 'editor.wordHighlightStrongBackground': A(t.accent, '33'), 'editor.findMatchBackground': A(t.yellow, '66'), 'editor.findMatchHighlightBackground': A(t.yellow, '2e'), 'editorBracketMatch.background': A(t.accent, '22'), 'editorBracketMatch.border': A(t.accent, '77'),
        'editorIndentGuide.background1': A(t.muted, '26'), 'editorIndentGuide.activeBackground1': A(t.muted, '77'), 'editorWhitespace.foreground': A(t.muted, '55'), 'editorRuler.foreground': w.line, 'editorOverviewRuler.border': A(t.bg, '00'), 'editorStickyScroll.background': t.bg, 'editorStickyScrollHover.background': w.raise, 'editorStickyScroll.border': w.line, 'editorStickyScroll.shadow': A(t.bg, '00'), 'scrollbar.shadow': A(t.bg, '00'),
        'editorWidget.background': w.raise, 'editorWidget.border': w.line, 'widget.shadow': '#00000000', 'editorHoverWidget.background': w.raise, 'editorHoverWidget.border': w.line, 'editorSuggestWidget.background': w.raise, 'editorSuggestWidget.border': w.line, 'editorSuggestWidget.selectedBackground': P.mix(t.bg, t.accent, .22), 'editorSuggestWidget.selectedForeground': t.fg, 'editorSuggestWidget.highlightForeground': t.accent, 'editorSuggestWidget.focusHighlightForeground': t.accent, 'list.hoverBackground': w.hover, 'list.focusBackground': P.mix(t.bg, t.accent, .22), 'list.highlightForeground': t.accent,
        'input.background': t.side, 'input.border': w.line, 'input.foreground': t.fg, focusBorder: A(t.accent, '99'), 'scrollbarSlider.background': A(t.muted, '33'), 'scrollbarSlider.hoverBackground': A(t.muted, '55'), 'scrollbarSlider.activeBackground': A(t.muted, '77'), 'editorError.foreground': t.red, 'editorWarning.foreground': t.yellow, 'editorInfo.foreground': t.blue, 'diffEditor.insertedTextBackground': A(t.green, '2b'), 'diffEditor.removedTextBackground': A(t.red, '2b'), 'diffEditor.insertedLineBackground': A(t.green, '14'), 'diffEditor.removedLineBackground': A(t.red, '14'), 'menu.background': w.raise, 'menu.foreground': t.fg, 'menu.selectionBackground': w.pick, 'menu.border': w.line, 'menu.separatorBackground': w.line, 'quickInput.background': w.raise, 'peekView.border': t.accent, 'peekViewEditor.background': t.bg, 'peekViewResult.background': t.side, 'peekViewTitle.background': t.side, 'button.background': t.accent, 'button.foreground': w.on, 'textLink.foreground': t.accent, 'inlineEdit.gutterIndicator.background': w.raise,
      },
    });
    monaco.editor.setTheme('pj');
  }
  const editorLook = (width = 999) => { const p = P.prefs, small = P.phone.matches, off = p.motion === 'off'; return {
    fontFamily: P.fontStack(p.font), fontSize: small ? Math.max(13, p.size - 1) : p.size, lineHeight: Math.round(p.size * p.height), fontLigatures: p.liga, cursorStyle: p.caret, cursorWidth: 2, cursorBlinking: off && p.blink !== 'solid' ? 'blink' : p.blink, cursorSmoothCaretAnimation: p.glide && !off ? 'on' : 'off', smoothScrolling: !off, renderLineHighlight: p.glide ? 'none' : 'line', renderLineHighlightOnlyWhenFocus: false,
    minimap: { enabled: p.minimap && !small && width > 560, renderCharacters: false, showSlider: 'mouseover', scale: 1, maxColumn: 90, size: 'proportional' }, wordWrap: p.wrap || small ? 'on' : 'off', lineNumbers: p.numbers, lineNumbersMinChars: small ? 3 : 4, renderWhitespace: p.space ? 'all' : 'selection', guides: { indentation: p.guides, bracketPairs: p.guides ? 'active' : false, highlightActiveIndentation: true }, stickyScroll: { enabled: p.sticky && !small }, folding: !small, glyphMargin: false,
  }; };
  const ALWAYS = { theme: 'pj', automaticLayout: true, padding: { top: 14, bottom: 120 }, scrollBeyondLastLine: false, bracketPairColorization: { enabled: false }, fixedOverflowWidgets: true, mouseWheelZoom: false, tabSize: 2, detectIndentation: true, linkedEditing: true, 'semanticHighlighting.enabled': true, suggest: { showWords: true, preview: true }, scrollbar: { verticalScrollbarSize: 11, horizontalScrollbarSize: 11, useShadows: false }, overviewRulerBorder: false, hideCursorInOverviewRuler: true, roundedSelection: true, occurrencesHighlight: 'singleFile', dragAndDrop: true, unicodeHighlight: { ambiguousCharacters: false }, contextmenu: true, accessibilitySupport: 'auto' };
  P.editorLook = editorLook; P.ALWAYS = ALWAYS;

  /** A bar behind the current line that slides to the next one. */
  function glideLine(editor) {
    const bar = h('div.pw-line');
    const place = (jump) => {
      if (!bar.isConnected) editor.getDomNode()?.querySelector('.lines-content')?.prepend(bar); // the editor builds itself anew for every file
      const at = editor.getPosition(), on = P.prefs.glide && at && editor.getModel() && !editor.getOption(monaco.editor.EditorOption.readOnly);
      bar.hidden = !on;
      if (!on) return;
      const top = editor.getTopForLineNumber(at.lineNumber), end = editor.getBottomForLineNumber?.(at.lineNumber) ?? top + editor.getOption(monaco.editor.EditorOption.lineHeight);
      bar.classList.toggle('is-jump', Boolean(jump) || Math.abs(top - (bar.top ?? top)) > 900); bar.top = top;
      bar.style.transform = `translateY(${top}px)`; bar.style.height = `${end - top}px`;
    };
    editor.onDidChangeCursorPosition(() => place()); editor.onDidChangeModel(() => place(true)); editor.onDidContentSizeChange(() => place()); editor.onDidLayoutChange(() => place(true)); editor.onDidChangeConfiguration(() => place(true));
    place(true);
  }

  const fuzzy = P.fuzzy = (text, q) => {
    if (!q) return { score: 0, at: [] };
    const t = text.toLowerCase(), name = t.lastIndexOf('/') + 1, straight = t.indexOf(q, name);
    if (straight >= 0) return { score: 1000 - (straight - name) * 4 - t.length / 10, at: [...q].map((_, i) => straight + i) };
    const at = []; let i = -1, score = 0;
    for (const c of q) { if (c === ' ') continue; const n = t.indexOf(c, i + 1); if (n < 0) return null; score += n === i + 1 ? 8 : /[/._ -]/.test(t[n - 1] || '/') ? 6 : 1; if (n >= name) score += 2; at.push(n); i = n; }
    return { score: score - t.length / 40, at };
  };

  // ── One open project ───────────────────────────────────────────────────────
  P.openWork = async (d, host) => {
    await P.loadOnce('/projects-panels.js');
    paintEditor();
    const api = (method, url, body, more) => ask(method, `/${d.id}${url}`, body, more), phone = () => P.phone.matches;
    const at = Object.assign({ side: 262, sideOn: true, panel: 240, panelOn: false, view: 440, viewOn: false, act: 'files', groups: [], open: [] }, d.layout);
    const W = P.work = { id: d.id, d, at, api, key, docs: new Map(), groups: [], commands: [], ends: [], on: {}, full: d.full.replace(/\\/g, '/') };
    const tell = (what, ...x) => { for (const fn of W.on[what] || []) fn(...x); };
    W.tell = tell; W.when = (what, fn) => (W.on[what] ||= []).push(fn);
    let layoutTimer;
    W.keep = () => { clearTimeout(layoutTimer); layoutTimer = setTimeout(W.keepNow, 700); };
    W.keepNow = () => { clearTimeout(layoutTimer); layoutTimer = 0; at.groups = W.groups.map((g) => ({ tabs: g.tabs.filter((t) => t.type === 'file' && !t.temp).map((t) => t.path), now: g.now?.type === 'file' ? g.now.path : null })); at.open = [...open]; return ask('PATCH', `/${d.id}`, { layout: at }, { keepalive: true }).catch(() => {}); };
    const uri = (path) => monaco.Uri.file(`${W.full}/${path}`);
    const pathOf = W.pathOf = (u) => { const p = u.fsPath ? u.path.replace(/^\/([a-z]:)/i, '$1') : '', root = W.full; return p.toLowerCase().startsWith(`${root.toLowerCase()}/`) ? p.slice(root.length + 1) : null; };

    // ── The frame ──
    const acts = h('nav.pw-acts', { 'aria-label': 'Tools' }), side = h('aside.pw-side'), main = h('div.pw-main', { role: 'main' }), view = h('aside.pw-view'), groupsBox = h('div.pw-groups'), panel = h('div.pw-panel'), status = h('footer.pw-bar'), top = h('div.pw-top'), phoneBar = h('nav.pw-phone', { 'aria-label': 'Parts' });
    const grip = (cls, name, start, move) => { const g = h('div', { class: `pw-grip ${cls}`, role: 'separator', 'aria-label': name, tabindex: '-1' }); g.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); g.setPointerCapture(e.pointerId); frame.classList.add('is-sizing'); const from = start(), x = e.clientX, y = e.clientY; const go = (m) => move(from, m.clientX - x, m.clientY - y); g.addEventListener('pointermove', go); g.addEventListener('lostpointercapture', () => { g.removeEventListener('pointermove', go); frame.classList.remove('is-sizing'); W.keep(); }, { once: true }); }); return g; };
    const flip = () => (P.prefs.side === 'right' ? -1 : 1), limit = (v, lo, hi) => Math.round(Math.min(Math.max(hi, lo), Math.max(lo, v)));
    const size = () => { const s = frame.style; s.setProperty('--side', `${at.side}px`); s.setProperty('--panel', `${at.panel}px`); s.setProperty('--view', `${at.view}px`); };
    const sideGrip = grip('is-side', 'Width of the files', () => at.side, (from, x) => { const w = from + x * flip(); if (w < 120) return W.showSide(false); if (!at.sideOn) W.showSide(true); at.side = limit(w, 180, innerWidth * .5); size(); });
    const panelGrip = grip('is-panel', 'Height of the panel', () => at.panel, (from, _, y) => { if (from - y < 60) return W.showPanel(false); if (!at.panelOn) W.showPanel(true); at.panel = limit(from - y, 110, main.clientHeight - 120); size(); });
    const viewGrip = grip('is-view', 'Width of the preview', () => at.view, (from, x) => { at.view = limit(from - x * flip(), 260, innerWidth * .7); size(); });
    main.append(groupsBox, panelGrip, panel);
    const frame = h('div.pw', null, top, h('div.pw-body', null, acts, side, sideGrip, main, viewGrip, view), status, phoneBar);
    Object.assign(W, { frame, top, acts, side, main, view, panel, status, phoneBar });
    const lay = () => {
      frame.classList.toggle('has-side', at.sideOn); frame.classList.toggle('has-panel', at.panelOn); frame.classList.toggle('has-view', at.viewOn); frame.classList.toggle('is-right', P.prefs.side === 'right');
      side.inert = !at.sideOn && !phone(); panel.inert = !at.panelOn && !phone(); view.inert = !at.viewOn && !phone();
      tell('lay');
    };
    W.showSide = (on = !at.sideOn) => { at.sideOn = on; lay(); W.keep(); }; W.showPanel = (on = !at.panelOn) => { at.panelOn = on; lay(); W.keep(); if (phone() && on) W.screen('run'); }; W.showView = (on = !at.viewOn) => { at.viewOn = on; lay(); W.keep(); if (phone()) W.screen(on ? 'view' : 'code'); };
    W.zen = () => { const on = frame.classList.toggle('is-zen'); if (on) P.toast('Only the code. Press Esc twice to come back.'); };
    size();

    // ── Left tools ──
    const actBar = h('i.pw-act-bar'); acts.append(actBar);
    W.sides = {};
    /** def: { title, icon, el, actions, show } */
    W.addSide = (id, def) => {
      const count = h('span.pw-count', { 'data-own': true });
      const b = h('button.pw-act', { 'aria-label': def.title, title: `${def.title}${def.keys ? ` (${key(def.keys)})` : ''}`, onclick: () => (at.act === id && at.sideOn && !phone() ? W.showSide(false) : W.openSide(id)) }, icon(def.icon), count);
      acts.append(b); W.sides[id] = { ...def, button: b, count: (n) => { const next = n ? String(n > 99 ? '99+' : n) : ''; if (next && next !== count.textContent) P.animate(count, [{ transform: 'scale(.4)' }, { transform: 'none' }], 320); count.textContent = next; } };
    };
    W.openSide = (id, focus = true) => {
      const def = W.sides[id], was = at.act, changed = side.dataset.now !== id;
      at.act = id; if (!at.sideOn) { at.sideOn = true; lay(); }
      for (const [k, s] of Object.entries(W.sides)) s.button.setAttribute('aria-pressed', String(k === id));
      P.glide(actBar, def.button);
      if (changed) {
        side.dataset.now = id;
        const ids = Object.keys(W.sides), down = ids.indexOf(id) > ids.indexOf(was) ? 1 : -1;
        side.replaceChildren(h('div.pw-side-head', null, h('h2', null, def.title), ...(def.actions || [])), def.el);
        P.animate(def.el, [{ opacity: 0, transform: `translateY(${10 * down}px)` }, { opacity: 1, transform: 'none' }], 260);
      }
      def.show?.(focus); W.keep();
      if (phone()) W.screen('side');
    };

    // ── Files open in the editor ──
    const docs = W.docs;
    async function getDoc(path) {
      if (docs.has(path)) return docs.get(path);
      const f = await api('GET', `/file?path=${enc(path)}`);
      if (docs.has(path)) return docs.get(path);
      const doc = { path, kind: f.kind, mtime: f.mtime, size: f.size, dirty: false };
      if (f.kind === 'text') {
        doc.model = monaco.editor.getModel(uri(path)) || monaco.editor.createModel(f.text, P.modeOf(path), uri(path));
        doc.at = doc.model.getAlternativeVersionId();
        doc.model.onDidChangeContent(() => {
          if (doc.loading) return;
          const dirty = doc.model.getAlternativeVersionId() !== doc.at;
          if (dirty !== doc.dirty) { doc.dirty = dirty; tell('dirty', doc); }
          for (const g of W.groups) { const t = g.tabs.find((x) => x.path === path && x.temp); if (t) { t.temp = false; g.draw(); } }
          clearTimeout(doc.timer);
          if (P.prefs.autosave === 'pause' && dirty && !doc.clash) doc.timer = setTimeout(() => save(doc), 900);
        });
      }
      docs.set(path, doc);
      tell('doc', doc);
      return doc;
    }
    /** Saves one file. `byHand` also tidies it up. `force` writes over what another program changed. */
    async function save(doc, { byHand, force } = {}) {
      if (!doc?.model || doc.model.isDisposed()) return true;
      clearTimeout(doc.timer);
      if (doc.saving) { doc.again = true; return doc.saving; }
      if (byHand && P.prefs.format) await W.tidy(doc).catch((err) => P.toast(err.message, { bad: true }));
      if (!doc.dirty && !force) return true;
      doc.saving = (async () => {
        const version = doc.model.getAlternativeVersionId();
        tell('saving', doc, true);
        try {
          const r = await api('PUT', '/file', { path: doc.path, text: doc.model.getValue(undefined, true), mtime: force ? 0 : doc.mtime });
          doc.mtime = r.mtime; doc.at = version; doc.clash = false; doc.dirty = doc.model.getAlternativeVersionId() !== version;
          tell('dirty', doc); tell('saved', doc);
          return true;
        } catch (err) { if (err.changed || err.gone) { doc.clash = err.gone ? 'gone' : 'changed'; tell('clash', doc); } else P.oops(err); return false; } finally { tell('saving', doc, false); }
      })();
      const ok = await doc.saving;
      doc.saving = null;
      if (doc.again) { doc.again = false; if (doc.dirty && ok) return save(doc); }
      return ok;
    }
    W.docFor = getDoc; W.save = save; W.saveAll = () => Promise.all([...docs.values()].filter((x) => x.dirty).map((x) => save(x)));
    /** The language's own tool first, else what the editor knows. */
    W.tidy = async (doc) => {
      const { text } = await api('POST', '/format', { path: doc.path, text: doc.model.getValue() });
      if (text !== null && text !== undefined) return setText(doc, text);
      const e = W.group?.editor;
      if (e?.getModel() === doc.model) await e.getAction('editor.action.formatDocument')?.run();
    };
    /** Puts a new text in, only where it differs, so the cursor and undo stay. */
    function setText(doc, text) {
      const m = doc.model, old = m.getValue();
      const eol = m.getEOL(); text = text.replace(/\r\n|\n/g, eol);
      if (old === text) return;
      let a = 0, b = 0; const most = Math.min(old.length, text.length);
      while (a < most && old[a] === text[a]) a++;
      while (b < most - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
      m.pushEditOperations([], [{ range: monaco.Range.fromPositions(m.getPositionAt(a), m.getPositionAt(old.length - b)), text: text.slice(a, text.length - b) }], () => null);
    }
    /** Another program changed a file that is open here. */
    async function refresh(doc) {
      await doc.saving;
      const turn = doc.turn = (doc.turn || 0) + 1, before = doc.mtime;
      let f;
      try { f = await api('GET', `/file?path=${enc(doc.path)}`); } catch (err) { if (err.status === 404 && !doc.dirty) { closeEverywhere((p) => p === doc.path); } else if (err.status === 404) { doc.clash = 'gone'; tell('clash', doc); } return; }
      if (docs.get(doc.path) !== doc || turn !== doc.turn || (f.mtime === doc.mtime && (doc.dirty || !doc.model))) return; // same time, other text: changed in the same instant
      if (doc.saving || doc.mtime !== before) return refresh(doc); // saved meanwhile: this answer may be older than the editor
      if (!doc.model || f.kind !== 'text') { doc.mtime = f.mtime; for (const g of W.groups) if (g.now?.path === doc.path) g.show(g.now, { force: true }); return; }
      if (f.text === doc.model.getValue(undefined, true)) { doc.mtime = f.mtime; doc.at = doc.model.getAlternativeVersionId(); if (doc.dirty) { doc.dirty = false; tell('dirty', doc); } return; }
      if (doc.dirty) { doc.clash = 'changed'; clearTimeout(doc.timer); tell('clash', doc); return; }
      doc.loading = true; setText(doc, f.text); doc.loading = false;
      doc.mtime = f.mtime; doc.at = doc.model.getAlternativeVersionId();
      for (const g of W.groups) if (g.now?.path === doc.path) P.animate(g.host, [{ opacity: .55 }, { opacity: 1 }], 300, 'ease-out');
    }
    function drop(path) { const doc = docs.get(path); if (!doc || W.groups.some((g) => g.tabs.some((t) => t.path === path))) return; clearTimeout(doc.timer); docs.delete(path); doc.model?.dispose(); tell('problems'); }
    const closeEverywhere = (match) => { for (const g of [...W.groups]) for (const t of g.tabs.filter((x) => match(x.path))) g.close(t, { sure: true }); };
    async function mayClose(list) {
      const dirty = list.filter((x) => x?.dirty);
      if (!dirty.length) return true;
      if (P.prefs.autosave !== 'off' && dirty.every((x) => !x.clash)) return (await Promise.all(dirty.map((x) => save(x)))).every(Boolean);
      return new Promise((resolve) => {
        let out = false;
        const box = P.dialog('Save your changes?', h('div.pj-ask', null, h('p.pj-about', { 'data-own': true }, dirty.map((x) => x.path).join(', ')), h('div.pj-do', null, h('button.pj-button', { onclick: () => box.close() }, 'Cancel'), h('button.pj-button', { onclick: () => { out = true; for (const x of dirty) x.dirty = false; box.close(); } }, 'Don’t save'), h('button.pj-button.is-main', { onclick: async () => { out = (await Promise.all(dirty.map((x) => save(x, { force: Boolean(x.clash) })))).every(Boolean); box.close(); } }, 'Save'))), { cls: 'is-small', onclose: () => resolve(out) });
      });
    }

    // ── Editor groups: each has its own tabs ──
    class Group {
      constructor() {
        this.tabs = []; this.now = null; this.states = new Map();
        this.bar = h('i.pw-tab-bar'); this.strip = h('div.pw-tabs', { role: 'tablist' }, this.bar); this.crumbs = h('div.pw-crumbs', { 'data-own': true }); this.host = h('div.pw-host'); this.note = h('div.pw-note', { hidden: true });
        this.more = h('div.pw-tab-acts', null, h('button.pj-icon', { title: `Split (${key('mod+\\')})`, 'aria-label': 'Split', onclick: () => W.split(this) }, icon('square-split-horizontal')), h('button.pj-icon', { title: 'More', 'aria-label': 'More', 'aria-haspopup': 'menu', onclick: (e) => this.menu(e.currentTarget) }, icon('dots-three')));
        this.el = h('div.pw-group', { onpointerdown: () => W.use(this), onfocusin: () => W.use(this) }, h('div.pw-tab-row', null, this.strip, this.more), this.crumbs, this.note, this.host);
        this.strip.addEventListener('wheel', (e) => { if (!e.deltaX) { this.strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
        new ResizeObserver(() => this.mark()).observe(this.strip);
      }
      get doc() { return this.now && docs.get(this.now.path); }
      menu(anchor, tab = this.now) {
        if (!tab) return P.menu(anchor, [{ label: 'Close this half', icon: 'x', disabled: W.groups.length < 2, run: () => W.unsplit(this) }], { end: true });
        P.menu(anchor, [
          { label: 'Close', icon: 'x', hint: key('alt+w'), run: () => this.close(tab) }, { label: 'Close the others', icon: 'x-square', disabled: this.tabs.length < 2, run: () => { for (const t of this.tabs.filter((x) => x !== tab)) this.close(t); } }, '-',
          { label: 'Open to the side', icon: 'square-split-horizontal', run: () => W.split(this, tab) }, { label: 'Show in the files', icon: 'tree-view', run: () => { W.openSide('files'); reveal(tab.path, true); } }, { label: 'Compare with the last commit', icon: 'git-diff', run: () => W.compare(tab.path) }, '-',
          { label: 'Copy the path', icon: 'copy', run: () => P.copy(`${W.d.full}/${tab.path}`) }, { label: 'Download', icon: 'download-simple', run: () => W.download(tab.path) }, ...(phone() ? [] : P.openIn(d, tab.path, this.editor?.getPosition()?.lineNumber).filter((x) => x.label).map((x) => ({ ...x, label: `Open in ${x.label}` }))),
        ], { end: true });
      }
      draw() {
        const make = (t) => {
          if (t.el) return t.el;
          const name = t.path.split('/').pop(), shut = h('button.pw-x', { 'aria-label': 'Close', title: 'Close', tabindex: '-1', onclick: (e) => { e.stopPropagation(); this.close(t); } }, icon('x'));
          t.el = h('div.pw-tab', { role: 'tab', title: t.path, tabindex: '0', onclick: () => this.show(t), ondblclick: () => { t.temp = false; this.draw(); }, onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); this.close(t); } }, onkeydown: (e) => { if (e.key === 'Enter') this.show(t); }, oncontextmenu: (e) => { e.preventDefault(); this.menu(shut, t); } }, img(t.type === 'diff' ? '/lib/file-icons/git.svg' : P.fileIcon(name)), own(name), shut);
          this.drag(t);
          return t.el;
        };
        const want = this.tabs.map(make);
        for (const t of this.tabs) { t.el.classList.toggle('is-temp', Boolean(t.temp)); t.el.classList.toggle('is-dirty', Boolean(docs.get(t.path)?.dirty) && t.type === 'file'); t.el.setAttribute('aria-selected', String(t === this.now)); }
        const have = [...this.strip.querySelectorAll('.pw-tab:not(.is-out)')];
        if (have.length !== want.length || want.some((el, i) => have[i] !== el)) P.flip(() => this.strip.querySelectorAll('.pw-tab:not(.is-out)'), () => { for (const el of have) if (!want.includes(el)) el.remove(); this.strip.append(...want); }, 300);
        this.mark(); tell('tabs');
      }
      mark() { const el = this.now?.el; P.glide(this.bar, el); if (el) { const s = this.strip, l = el.offsetLeft - 30, r = el.offsetLeft + el.offsetWidth + 30; if (l < s.scrollLeft || r > s.scrollLeft + s.clientWidth) s.scrollTo({ left: l < s.scrollLeft ? l : r - s.clientWidth, behavior: P.ms(1) ? 'smooth' : 'auto' }); } }
      /** Tabs follow the finger or mouse, the others make room. */
      drag(t) {
        t.el.addEventListener('pointerdown', (e) => {
          if (e.button || e.target.closest('button') || e.pointerType === 'touch') return;
          const x = e.clientX; let moving = false;
          const move = (m) => {
            if (!moving && Math.abs(m.clientX - x) < 6) return;
            if (!moving) { moving = true; t.el.setPointerCapture(e.pointerId); t.el.classList.add('is-drag'); this.show(t); }
            const i = this.tabs.indexOf(t), box = (n) => this.tabs[n]?.el.getBoundingClientRect(), nx = box(i + 1), pv = box(i - 1);
            const to = nx && m.clientX > nx.x + nx.width / 2 ? i + 1 : pv && m.clientX < pv.x + pv.width / 2 ? i - 1 : i;
            if (to !== i) { this.tabs.splice(i, 1); this.tabs.splice(to, 0, t); this.draw(); }
          };
          addEventListener('pointermove', move);
          addEventListener('pointerup', () => { removeEventListener('pointermove', move); t.el.classList.remove('is-drag'); W.keep(); }, { once: true });
        });
      }
      async open(path, { temp, type = 'file', line, column, length, focus = true } = {}) {
        let t = this.tabs.find((x) => x.path === path && x.type === type);
        if (!t) {
          const old = temp && this.tabs.findIndex((x) => x.temp && !docs.get(x.path)?.dirty);
          t = { path, type, temp };
          if (temp && old >= 0) { const gone = this.tabs[old]; this.tabs[old] = t; this.states.delete(gone.path); setTimeout(() => drop(gone.path), 0); } else this.tabs.splice(this.now ? this.tabs.indexOf(this.now) + 1 : this.tabs.length, 0, t);
        } else if (!temp) t.temp = false;
        await this.show(t, { line, column, length, focus });
        W.keep();
      }
      async show(t, { line, column, length, focus = true, force } = {}) {
        W.use(this);
        if (this.now !== t || force) {
          const back = this.tabs.indexOf(t) < this.tabs.indexOf(this.now) ? -1 : 1, was = this.now;
          if (this.editor && was?.type === 'file') this.states.set(was.path, this.editor.saveViewState());
          if (P.prefs.autosave === 'leave' && this.doc?.dirty) save(this.doc);
          this.now = t; this.draw();
          try { await this.fill(t); } catch (err) { if (this.now === t) { this.tabs = this.tabs.filter((x) => x !== t); this.now = null; this.draw(); if (was && this.tabs.includes(was)) await this.show(was); else this.empty(); } P.oops(err); return; }
          if (this.now !== t) return;
          P.animate(this.host, [{ opacity: 0, transform: `translateX(${was ? back * 14 : 0}px)` }, { opacity: 1, transform: 'none' }], 240, 'cubic-bezier(.22, 1, .36, 1)');
          tell('show', this);
        }
        if (line && this.editor && t.type === 'file' && this.doc?.model) {
          const range = new monaco.Range(line, column || 1, line, (column || 1) + (length || 0));
          this.editor.setSelection(range); this.editor.revealRangeInCenterIfOutsideViewport(range, P.ms(1) ? 0 : 1);
          const spot = this.editor.createDecorationsCollection([{ range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'pw-spot' } }]); setTimeout(() => spot.clear(), 1300);
        }
        if (focus && !phone()) this.editor?.hasModel?.() && t.type === 'file' ? this.editor.focus() : 0;
        if (phone()) W.screen('code');
      }
      async fill(t) {
        const doc = t.type === 'file' ? await getDoc(t.path) : null;
        if (this.now !== t) return;
        for (const el of this.host.children) el.hidden = true;
        this.crumbs.replaceChildren(...t.path.split('/').flatMap((part, i, all) => [i ? h('i.ph.ph-caret-right', { 'aria-hidden': 'true' }) : null, h('button', { onclick: () => { W.openSide('files'); reveal(all.slice(0, i + 1).join('/'), true); } }, part)]).filter(Boolean));
        this.clash();
        if (t.type === 'diff') return W.fillDiff(this, t);
        if (doc.model) {
          if (!this.editor) this.make();
          this.code.hidden = false;
          this.editor.setModel(doc.model); this.editor.restoreViewState(this.states.get(t.path) || null);
          return;
        }
        this.other?.remove();
        const raw = `/api/projects/${d.id}/raw?path=${enc(t.path)}&v=${doc.mtime}`, size1 = doc.size > 1e6 ? `${(doc.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(doc.size / 1e3))} KB`;
        const body = doc.kind === 'picture' ? h('img', { src: raw, alt: t.path, onload() { info.textContent = `${this.naturalWidth} × ${this.naturalHeight}, ${size1}`; } }) : doc.kind === 'video' ? h('video', { src: raw, controls: true }) : doc.kind === 'sound' ? h('audio', { src: raw, controls: true }) : h('p', null, doc.kind === 'large' ? 'This file is too big for the editor.' : 'This is not a text file.');
        const info = h('small', { 'data-own': true }, size1);
        this.host.append(this.other = h('div.pw-other', null, body, info, h('button.pj-button', { onclick: () => W.download(t.path) }, icon('download-simple'), 'Download')));
      }
      make() {
        this.code = h('div.pw-code'); this.host.append(this.code);
        const e = this.editor = monaco.editor.create(this.code, { ...ALWAYS, ...editorLook(this.host.clientWidth), model: null });
        glideLine(e);
        e.onDidLayoutChange(({ width }) => { const on = P.prefs.minimap && !P.phone.matches && width > 560; if (this.map !== on) { this.map = on; setTimeout(() => e.updateOptions({ minimap: editorLook(width).minimap }), 0); } });
        e.onDidChangeCursorPosition(() => tell('cursor', this)); e.onDidChangeModel(() => tell('cursor', this)); e.onDidChangeModelLanguage(() => tell('cursor', this));
        e.onDidBlurEditorText(() => { if (P.prefs.autosave === 'leave' && this.doc?.dirty) save(this.doc); });
        e.addAction({ id: 'pj-palette', label: 'Commands', contextMenuGroupId: 'z', contextMenuOrder: 9, run: () => W.quick('>') });
      }
      clash() {
        const doc = this.now?.type === 'file' && this.doc, on = Boolean(doc?.clash);
        if (on) this.note.replaceChildren(icon('warning'), h('span', null, doc.clash === 'gone' ? 'This file was deleted outside the editor.' : 'Another program changed this file while you were editing it.'), h('button', { onclick: () => save(doc, { force: true }).then(() => this.clash()) }, 'Keep mine'), doc.clash === 'gone' ? h('button', { onclick: () => { doc.dirty = false; closeEverywhere((p) => p === doc.path); } }, 'Close it') : h('button', { onclick: async () => { const f = await api('GET', `/file?path=${enc(doc.path)}`).catch(P.oops); if (!f) return; doc.loading = true; setText(doc, f.text); doc.loading = false; doc.mtime = f.mtime; doc.at = doc.model.getAlternativeVersionId(); doc.dirty = false; doc.clash = false; tell('dirty', doc); this.clash(); } }, 'Use theirs'));
        if (on === this.note.hidden) P.fold(this.note, on, 220);
      }
      async close(t, { sure } = {}) {
        if (!t) return;
        const doc = docs.get(t.path), last = !W.groups.some((g) => g.tabs.some((x) => x !== t && x.path === t.path && x.type === 'file'));
        if (!sure && t.type === 'file' && last && !await mayClose([doc])) return;
        const i = this.tabs.indexOf(t); if (i < 0) return;
        this.tabs.splice(i, 1); this.states.delete(t.path);
        if (this.now === t) { this.now = null; const next = this.tabs[i] || this.tabs[i - 1]; if (next) { this.draw(); await this.show(next, { focus: false }); } else this.empty(); }
        this.draw(); drop(t.path); W.keep();
        if (!this.tabs.length && W.groups.length > 1) W.unsplit(this);
      }
      empty() { this.now = null; this.editor?.setModel(null); for (const el of this.host.children) el.hidden = true; this.note.hidden = true; this.crumbs.replaceChildren(); this.start?.remove(); this.host.append(this.start = W.welcome()); this.draw(); tell('show', this); P.animate(this.start, [{ opacity: 0 }, { opacity: 1 }], 260, 'ease-out'); }
      end() { this.editor?.dispose(); this.diff?.dispose(); }
    }
    W.use = (g) => { if (W.group === g) return; W.group = g; for (const x of W.groups) x.el.classList.toggle('is-now', x === g); tell('show', g); tell('cursor', g); };
    W.newGroup = () => { const g = new Group(), some = W.groups.length; W.groups.push(g); groupsBox.append(g.el); if (some) P.animate(g.el, [{ opacity: 0, flexGrow: .01 }, { opacity: 1, flexGrow: 1 }], 320, 'cubic-bezier(.22, 1, .36, 1)'); groupsBox.classList.toggle('is-split', W.groups.length > 1); g.empty(); return g; };
    W.split = async (from = W.group, tab = from?.now) => { if (W.groups.length > 2 || phone()) return; const g = W.newGroup(); W.use(g); if (tab) await g.open(tab.path, { type: tab.type }); };
    W.unsplit = async (g) => { if (W.groups.length < 2) return; for (const t of [...g.tabs]) { await g.close(t); if (!W.groups.includes(g)) return; if (g.tabs.includes(t)) return; } if (!W.groups.includes(g)) return; W.groups.splice(W.groups.indexOf(g), 1); g.end(); const gone = P.animate(g.el, [{ opacity: 1, flexGrow: 1 }, { opacity: 0, flexGrow: .01 }], 240, 'cubic-bezier(.22, 1, .36, 1)'); gone.finished.finally(() => { g.el.remove(); groupsBox.classList.toggle('is-split', W.groups.length > 1); }); W.use(W.groups[0]); W.keep(); };
    /** Opens a file: in the group in use, or where it already is. */
    W.open = (path, more = {}) => { const g = !more.side && W.groups.find((x) => x.now?.path === path && x.now.type === 'file') || W.group || W.groups[0]; return g.open(path, more); };
    W.compare = (path) => (W.group || W.groups[0]).open(path, { type: 'diff' });
    W.fillDiff = async (g, t) => {
      const [{ text: old }, f] = await Promise.all([api('GET', `/git/saved?path=${enc(t.path)}`), docs.has(t.path) ? docs.get(t.path) : api('GET', `/file?path=${enc(t.path)}`).catch(() => ({ text: '' }))]);
      if (g.now !== t) return;
      if (!g.diff) { g.diffBox = h('div.pw-code'); g.host.append(g.diffBox); g.diff = monaco.editor.createDiffEditor(g.diffBox, { ...ALWAYS, ...editorLook(), renderLineHighlight: 'none', readOnly: true, originalEditable: false, renderSideBySide: !phone(), useInlineViewWhenSpaceIsLimited: true, hideUnchangedRegions: { enabled: true } }); }
      g.diffBox.hidden = false;
      const before = g.diff.getModel(), mode = P.modeOf(t.path);
      g.diff.setModel({ original: monaco.editor.createModel(old, mode), modified: monaco.editor.createModel(f.model ? f.model.getValue() : f.text || '', mode) });
      before?.original.dispose(); before?.modified.dispose();
    };
    W.download = (path) => { const a = h('a', { href: `/api/projects/${d.id}/raw?path=${enc(path)}&download=1`, download: path.split('/').pop() }); document.body.append(a); a.click(); a.remove(); };
    W.welcome = () => h('div.pw-welcome', null, img(P.langIcon(d.lang || 'folder'), 56), h('b', { 'data-own': true }, d.title), h('ul', null, [['mod+p', 'Find a file', () => W.quick()], ['mod+shift+p', 'All commands', () => W.quick('>')], ['F5', 'Run', () => W.run()], ['mod+`', 'Terminal', () => W.newTerminal?.()]].map(([k, name, run]) => h('li', null, h('button', { onclick: run }, h('span', null, name), h('kbd', { 'data-own': true }, key(k)))))));

    // ── The file tree ──
    const open = W.openFolders = new Set(at.open), folders = new Map(), rows = new Map(); // folder -> entries, path -> row
    const tree = h('div.pw-tree', { role: 'tree', 'aria-label': 'Files', tabindex: '0', 'data-own': true }), pickBar = h('i.pw-pick'), treeBox = h('div.pw-tree-box.sb', null, tree);
    let picked = null; tree.append(pickBar);
    const parent = (p) => p.split('/').slice(0, -1).join('/'), join = (a, b) => (a ? `${a}/${b}` : b), baseOf = (p) => p.split('/').pop();
    const list = async (dir) => { const l = await api('GET', `/files?path=${enc(dir)}`); folders.set(dir, l); return l; };
    function makeRow(dir, e) {
      const path = join(dir, e.name), deep = path.split('/').length - 1;
      const pic = img(e.folder ? P.folderIcon(e.name, open.has(path)) : P.fileIcon(e.name)), name = h('span.pw-row-name', null, e.name), mark = h('span.pw-row-mark');
      const row = h('div.pw-row', { role: 'treeitem', 'data-path': path, draggable: 'true', style: `--deep:${deep}`, class: `pw-row${e.dim ? ' is-dim' : ''}`, title: e.name.length > 26 ? e.name : null }, e.folder ? h('i.ph.ph-caret-right.pw-caret', { 'aria-hidden': 'true' }) : h('i.pw-caret'), pic, name, mark, h('button.pj-icon.pw-row-more', { 'aria-label': 'More', tabindex: '-1', onclick: (x) => { x.stopPropagation(); pick(path); treeMenu(path, x.currentTarget); } }, icon('dots-three')));
      row.info = { path, folder: e.folder, pic, name, mark }; rows.set(path, row);
      if (e.folder) { row.kids = h('div.pw-kids', { role: 'group', style: `--deep:${deep}` }); row.kids.hidden = true; row.setAttribute('aria-expanded', 'false'); }
      return row;
    }
    /** Makes the rows of one folder match what is on the drive. */
    function fillFolder(dir, box, fresh) {
      const want = folders.get(dir) || [], have = new Map([...box.children].filter((x) => x.info).map((x) => [x.info.path, x]));
      const out = [];
      for (const e of want) {
        const path = join(dir, e.name); let row = have.get(path);
        if (row && Boolean(row.info.folder) !== Boolean(e.folder)) row = null;
        if (!row) { row = makeRow(dir, e); if (!fresh) P.animate(row, [{ opacity: 0, transform: 'translateX(-8px)' }, { opacity: 1, transform: 'none' }], 280); } else have.delete(path);
        out.push(row); if (row.kids) out.push(row.kids);
      }
      for (const [path, row] of have) { rows.delete(path); row.kids?.remove(); row.remove(); }
      if (!want.length && dir) out.push(h('p.pw-nothing', { style: `--deep:${dir.split('/').length}` }, 'Empty'));
      for (const x of [...box.children]) if (x.className === 'pw-nothing') x.remove();
      out.forEach((el, i) => { const now = box.children[dir ? i : i + 1]; if (now !== el) box.insertBefore(el, now || null); });
      tell('tree');
    }
    async function toggle(path, on = !open.has(path), quick) {
      const row = rows.get(path); if (!row?.kids) return;
      if (on === !row.kids.hidden) return;
      if (on) { open.add(path); if (!folders.has(path)) { row.classList.add('is-wait'); try { await list(path); } catch (err) { open.delete(path); P.oops(err); return; } finally { row.classList.remove('is-wait'); } } fillFolder(path, row.kids, true); } else open.delete(path);
      row.setAttribute('aria-expanded', String(on)); row.info.pic.src = P.folderIcon(baseOf(path), on);
      const done = P.fold(row.kids, on, quick ? 0 : Math.min(320, 160 + row.kids.childElementCount * 8));
      follow(); W.keep();
      if (on) for (const e of folders.get(path)) if (e.folder && open.has(join(path, e.name))) await toggle(join(path, e.name), true, true);
      await done; placeBar();
    }
    const placeBar = () => { let row = rows.get(picked); while (row && !row.offsetParent) row = rows.get(parent(row.info.path)); P.glide(pickBar, row); };
    const follow = () => { const end = performance.now() + 360; const step = () => { const was = pickBar.style.transition; pickBar.style.transition = 'none'; placeBar(); pickBar.offsetWidth; pickBar.style.transition = was; if (performance.now() < end) requestAnimationFrame(step); }; step(); };
    function pick(path, see) { rows.get(picked)?.removeAttribute('aria-selected'); picked = path; const row = rows.get(path); row?.setAttribute('aria-selected', 'true'); placeBar(); if (see) row?.scrollIntoView({ block: 'nearest', behavior: 'instant' }); }
    /** Opens the folders above a file and marks it. */
    async function reveal(path, see) { const parts = path.split('/'); for (let i = 1; i < parts.length; i++) await toggle(parts.slice(0, i).join('/'), true, true); if (rows.has(path)) pick(path, see); }
    async function reread(dirs) {
      for (const dir of dirs) { const box = dir ? rows.get(dir)?.kids : tree; if (!box || !folders.has(dir)) continue; if (dir && box.hidden) { folders.delete(dir); continue; } try { await list(dir); } catch { folders.delete(dir); continue; } if (dir ? rows.get(dir)?.kids === box : true) fillFolder(dir, box); }
      placeBar();
    }
    tree.addEventListener('click', (e) => { const row = e.target.closest('.pw-row'); if (!row || e.target.closest('input, button')) return; pick(row.info.path); if (row.info.folder) toggle(row.info.path); else W.open(row.info.path, { temp: !phone(), focus: false }); });
    tree.addEventListener('dblclick', (e) => { const row = e.target.closest('.pw-row'); if (row && !row.info.folder && !e.target.closest('input')) W.open(row.info.path); });
    treeBox.addEventListener('contextmenu', (e) => { if (e.target.closest('input')) return; e.preventDefault(); const row = e.target.closest('.pw-row'); if (row) pick(row.info.path); treeMenu(row?.info.path || '', treeBox, [e.clientX, e.clientY]); });
    tree.addEventListener('keydown', (e) => {
      if (e.target !== tree) return;
      const seen = [...tree.querySelectorAll('.pw-row')].filter((r) => r.offsetParent), i = seen.findIndex((r) => r.info.path === picked), row = seen[i], go = (n) => seen[n] && pick(seen[n].info.path, true);
      const does = { ArrowDown: () => go(i + 1), ArrowUp: () => go(Math.max(0, i - 1)), Home: () => go(0), End: () => go(seen.length - 1), ArrowRight: () => row?.info.folder && (row.kids.hidden ? toggle(picked, true) : go(i + 1)), ArrowLeft: () => (row?.info.folder && !row.kids.hidden ? toggle(picked, false) : row && parent(picked) && pick(parent(picked), true)), Enter: () => row && (row.info.folder ? toggle(picked) : W.open(picked)), ' ': () => row && (row.info.folder ? toggle(picked) : W.open(picked, { temp: true, focus: false })), F2: () => row && rename(picked), Delete: () => row && remove([picked]) }[e.key];
      if (does && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); does(); }
    });
    const treeMenu = (path, anchor, spot) => {
      const row = rows.get(path), dir = !path ? '' : row?.info.folder ? path : parent(path);
      P.menu(anchor, [
        { label: 'New file', icon: 'file-plus', run: () => create(dir, false) }, { label: 'New folder', icon: 'folder-plus', run: () => create(dir, true) }, { label: 'Upload files', icon: 'upload-simple', run: () => pickUpload(dir) }, '-',
        ...(path ? [...(row?.info.folder ? [] : [{ label: 'Open to the side', icon: 'square-split-horizontal', disabled: phone(), run: () => W.split(W.group, { path, type: 'file' }) }]), { label: 'Rename', icon: 'pencil-simple', hint: 'F2', run: () => rename(path) }, { label: 'Duplicate', icon: 'copy-simple', run: () => api('POST', '/duplicate', { path }).then((r) => reread([parent(path)]).then(() => pick(r.path, true)), P.oops) }, ...(row?.info.folder ? [{ label: 'Search in this folder', icon: 'magnifying-glass', run: () => W.searchIn?.(path) }] : [{ label: 'Download', icon: 'download-simple', run: () => W.download(path) }]), { label: 'Open a terminal here', icon: 'terminal-window', run: () => W.newTerminal(dir) }, { label: 'Copy the path', icon: 'copy', run: () => P.copy(path) }, '-', { label: 'Delete', icon: 'trash', hint: 'Del', danger: true, run: () => remove([path]) }] : [{ label: 'Open a terminal here', icon: 'terminal-window', run: () => W.newTerminal('') }]),
      ], { at: spot, end: !spot });
    };
    /** A name field inside the tree. */
    const nameRow = (value, select) => { const field = h('input.pw-name', { 'aria-label': 'Name', autocomplete: 'off', spellcheck: 'false' }); field.value = value; setTimeout(() => { field.focus(); field.setSelectionRange(0, select); }, 0); return field; };
    async function create(dir, folder) {
      if (phone()) W.openSide('files'); else if (at.act !== 'files' || !at.sideOn) W.openSide('files', false);
      if (dir) await reveal(dir).then(() => toggle(dir, true));
      const box = dir ? rows.get(dir)?.kids : tree; if (!box) return;
      const field = nameRow('', 0), pic = img(folder ? P.folderIcon('x') : P.fileIcon('x')), row = h('div.pw-row.is-new', { style: `--deep:${dir ? dir.split('/').length : 0}` }, h('i.pw-caret'), pic, field);
      if (!folder) field.addEventListener('input', () => { pic.src = P.fileIcon(field.value.split('/').pop() || 'x'); });
      box.insertBefore(row, dir ? box.firstChild : pickBar.nextSibling); P.fold(row, true, 180);
      let done = false;
      const end = async (ok) => {
        if (done) return; done = true;
        const name = field.value.trim().replace(/^\/+|\/+$/g, '');
        if (!ok || !name) { await P.fold(row, false, 140); return row.remove(); }
        try { await api('POST', '/create', { path: join(dir, name), folder }); row.remove(); const first = name.split('/')[0]; await reread([dir]); await reveal(join(dir, name), true); if (!folder) W.open(join(dir, name)); else if (first) toggle(join(dir, name), true); } catch (err) { done = false; P.oops(err); P.shake(field); field.focus(); }
      };
      field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }); field.addEventListener('blur', () => end(Boolean(field.value.trim())));
    }
    async function rename(path) {
      await reveal(path, true);
      const row = rows.get(path); if (!row) return;
      const name = baseOf(path), dot = row.info.folder ? -1 : name.lastIndexOf('.'), field = nameRow(name, dot > 0 ? dot : name.length);
      row.info.name.hidden = true; row.info.name.after(field); row.draggable = false;
      let done = false;
      const end = async (ok) => {
        if (done) return; done = true;
        const next = field.value.trim();
        if (ok && next && next !== name) { const to = join(parent(path), next); try { await moveAll([[path, to]]); } catch (err) { done = false; P.oops(err); P.shake(field); field.focus(); return; } }
        field.remove(); row.info.name.hidden = false; row.draggable = true; tree.focus({ preventScroll: true });
      };
      field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); }); field.addEventListener('blur', () => end(true)); field.addEventListener('click', (e) => e.stopPropagation());
    }
    /** Moves files and keeps their tabs and undo. */
    async function moveAll(moves) {
      await W.saveAll();
      await api('POST', '/move', { moves });
      const to = (p) => { for (const [a, b] of moves) if (p === a || p.startsWith(`${a}/`)) return b + p.slice(a.length); return p; };
      for (const g of W.groups) for (const t of g.tabs) { const next = to(t.path); if (next !== t.path) { const now = g.now === t, state = now && g.editor?.saveViewState(); t.moved = next; if (now) t.state = state; } }
      const moved = [...docs.keys()].filter((p) => to(p) !== p);
      for (const g of W.groups) { for (const t of g.tabs) if (t.moved) { if (t.state) g.states.set(t.moved, t.state); t.path = t.moved; t.el = null; delete t.moved; delete t.state; } }
      for (const p of moved) { const doc = docs.get(p); docs.delete(p); setTimeout(() => doc.model?.dispose(), 0); }
      for (const p of [...open]) if (to(p) !== p) { open.delete(p); open.add(to(p)); }
      await reread([...new Set(moves.flatMap(([a, b]) => [parent(a), parent(b)]))]);
      for (const g of W.groups) { g.draw(); if (g.now && moves.some(([, b]) => g.now.path === b || g.now.path.startsWith(`${b}/`))) await g.show(g.now, { force: true, focus: false }); }
      await reveal(moves[0][1], true); W.keep();
    }
    async function remove(paths) {
      const one = paths.length === 1 && baseOf(paths[0]);
      if (rows.get(paths[0])?.info.folder && !await P.confirm('Delete this folder?', `${one} and everything in it goes to the trash. You can undo it.`, 'Delete')) return;
      try {
        const back = await api('POST', '/trash', { paths });
        closeEverywhere((p) => paths.some((x) => p === x || p.startsWith(`${x}/`)));
        for (const p of paths) { const row = rows.get(p); if (row) { row.inert = true; await P.animate(row, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-14px)' }], 150, 'ease-in').finished; } }
        await reread([...new Set(paths.map(parent))]);
        P.toast('Deleted.', { action: 'Undo', run: () => api('POST', '/restore', back).then(() => reread([...new Set(paths.map(parent))])).then(() => reveal(paths[0], true), P.oops) });
      } catch (err) { P.oops(err); }
    }
    // Dropping: files of the tree move, files of the computer are uploaded.
    const upload = async (files, dir) => {
      let n = 0, bad = '';
      P.toast(files.length === 1 ? 'Uploading…' : `Uploading ${files.length} files…`);
      for (const [path, file] of files) try { const res = await fetch(`/api/projects/${d.id}/upload?path=${enc(join(dir, path))}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file }); if (!res.ok) bad = `${path}: ${(await res.json()).error}`; else n++; } catch { bad = `${path} could not be uploaded.`; }
      await reread([dir]); if (dir) toggle(dir, true); if (bad) P.toast(bad, { bad: true }); else P.toast(n === 1 ? 'Uploaded.' : `${n} files uploaded.`);
    };
    const pickUpload = (dir) => { const f = h('input', { type: 'file', multiple: true, style: 'display:none', onchange: () => { upload([...f.files].map((x) => [x.name, x]), dir); f.remove(); } }); document.body.append(f); f.click(); };
    const dropped = async (items) => { const out = [], walk = async (entry, base) => { if (entry.isFile) out.push([base + entry.name, await new Promise((ok, no) => entry.file(ok, no))]); else { const r = entry.createReader(); for (;;) { const some = await new Promise((ok, no) => r.readEntries(ok, no)); if (!some.length) break; for (const x of some) await walk(x, `${base}${entry.name}/`); } } }; for (const e of [...items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean)) await walk(e, ''); return out; };
    let over = null, overTimer;
    const aim = (dir) => { if (over === dir) return; over = dir; clearTimeout(overTimer); for (const el of treeBox.querySelectorAll('.is-over')) el.classList.remove('is-over'); treeBox.classList.toggle('is-over', dir === ''); if (dir) { const r = rows.get(dir); r?.classList.add('is-over'); overTimer = setTimeout(() => toggle(dir, true), 650); } };
    tree.addEventListener('dragstart', (e) => { const row = e.target.closest?.('.pw-row'); if (!row) return; e.dataTransfer.setData('application/x-pj', row.info.path); e.dataTransfer.setData('text/plain', row.info.path); e.dataTransfer.effectAllowed = 'copyMove'; });
    treeBox.addEventListener('dragover', (e) => { const row = e.target.closest?.('.pw-row'); e.preventDefault(); e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move'; aim(row ? (row.info.folder ? row.info.path : parent(row.info.path)) : ''); });
    treeBox.addEventListener('dragleave', (e) => { if (!treeBox.contains(e.relatedTarget)) aim(null); });
    treeBox.addEventListener('drop', async (e) => { e.preventDefault(); const dir = over ?? ''; aim(null); const from = e.dataTransfer.getData('application/x-pj'); if (from) { const to = join(dir, baseOf(from)); if (to !== from && !`${dir}/`.startsWith(`${from}/`)) moveAll([[from, to]]).catch(P.oops); } else upload(await dropped(e.dataTransfer.items), dir); });
    const act = (name, ic, run) => h('button.pj-icon', { title: name, 'aria-label': name, onclick: run }, icon(ic));
    const nowDir = () => { const r = rows.get(picked); return !r ? '' : r.info.folder ? picked : parent(picked); };
    W.addSide('files', { title: 'Files', icon: 'files', keys: 'mod+shift+e', el: treeBox, actions: [act('New file', 'file-plus', () => create(nowDir(), false)), act('New folder', 'folder-plus', () => create(nowDir(), true)), act('Close all folders', 'arrows-in-line-vertical', async () => { for (const p of [...open].sort((a, b) => b.length - a.length)) await toggle(p, false, true); })], show: () => placeBar() });
    W.reveal = reveal; W.newFile = () => create(nowDir(), false); W.rows = rows; W.treePick = () => picked;
    /** Colours and letters beside the names. marks: path -> { text, kind } */
    W.markTree = (marks, warns) => { for (const [path, row] of rows) { const m = marks.get(path), w = warns.get(path); row.dataset.git = m?.kind || ''; row.classList.toggle('has-error', w === 'error'); const text = w && !row.info.folder ? '!' : m?.text || ''; if (row.info.mark.textContent !== text) row.info.mark.textContent = text; } };
    W.when('show', (g) => { if (g === W.group && g.now && rows.size) { const p = g.now.path; if (rows.has(p)) pick(p, true); else if (at.act === 'files') reveal(p, true); } });
    W.when('dirty', () => { for (const g of W.groups) g.draw(); }); W.when('clash', () => { for (const g of W.groups) g.clash(); }); W.when('saved', () => { for (const g of W.groups) if (!g.note.hidden) g.clash(); });

    // ── Find a file, a command or a line ──
    let files = null;
    const allFiles = W.allFiles = async () => (files ||= (await api('GET', '/all')).files);
    W.quick = async (start = '') => {
      if (W.palette) return W.palette.close();
      const field = h('input', { type: 'text', placeholder: 'Find a file. > for commands, : for a line', 'aria-label': 'Find a file or command', autocomplete: 'off', spellcheck: 'false' }), bar = h('i.pw-quick-bar'), listBox = h('div.pw-quick-list.sb', { role: 'listbox' }, bar), box = h('dialog.pw-quick', { 'aria-label': 'Find a file or command' }, h('label', null, icon('magnifying-glass'), field), listBox);
      field.value = start;
      let hits = [], now = 0;
      const lit = (text, on) => { const out = h('span', { 'data-own': true }); let last = 0; for (const i of on) { out.append(text.slice(last, i), h('b', null, text[i] || '')); last = i + 1; } out.append(text.slice(last)); return out; };
      const mark = (i, see = true) => { hits[now]?.el.setAttribute('aria-selected', 'false'); now = i; const el = hits[i]?.el; el?.setAttribute('aria-selected', 'true'); P.glide(bar, el); if (see) el?.scrollIntoView({ block: 'nearest' }); };
      const go = (x) => { close(); x?.run(); };
      const draw = async () => {
        const raw = field.value, recent = [...new Set(W.groups.flatMap((g) => g.tabs.map((t) => t.path)))]; let found;
        if (raw.startsWith(':')) { const [l, c] = raw.slice(1).split(':').map(Number); found = [{ name: l ? `Go to line ${l}` : 'Type a line number', icon: 'arrow-bend-down-right', run: () => { if (l) W.group?.now && W.group.show(W.group.now, { line: l, column: c || 1 }); } }]; } else if (raw.startsWith('>')) { const q = raw.slice(1).trim().toLowerCase(); found = W.commands.filter((c) => !c.when || c.when()).map((c) => ({ c, f: fuzzy(c.label, q) })).filter((x) => x.f).sort((a, b) => b.f.score - a.f.score).map(({ c }) => ({ name: c.label, icon: c.icon, hint: c.keys && key(c.keys), run: c.run })); } else {
          const [text, line] = raw.trim().toLowerCase().split(':'), all = await allFiles().catch(() => []);
          if (raw !== field.value) return;
          found = (text ? all.map((p) => ({ p, f: fuzzy(p, text) })).filter((x) => x.f).sort((a, b) => b.f.score - a.f.score) : [...recent, ...all.filter((p) => !recent.includes(p))].map((p) => ({ p, f: { at: [] } }))).slice(0, 60).map(({ p, f }) => { const cut = p.lastIndexOf('/') + 1; return { el1: lit(p.slice(cut), f.at.filter((i) => i >= cut).map((i) => i - cut)), dir: p.slice(0, Math.max(0, cut - 1)), img: P.fileIcon(p.slice(cut)), run: () => W.open(p, { line: Number(line) || undefined }) }; });
        }
        hits = found.slice(0, 80).map((x) => ({ ...x, el: h('button', { role: 'option', tabindex: '-1', onclick: () => go(x), onpointermove: (e) => { if (e.pointerType === 'mouse' && hits[now]?.run !== x.run) mark(hits.findIndex((y) => y.run === x.run), false); } }, x.img ? img(x.img, 18) : icon(x.icon || 'caret-right'), x.el1 || h('span', null, x.name), x.dir && h('small', { 'data-own': true }, x.dir), x.hint && h('kbd', { 'data-own': true }, x.hint)) }));
        listBox.replaceChildren(bar, ...hits.map((x) => x.el), ...(hits.length ? [] : [h('p', null, 'Nothing found')]));
        mark(0);
      };
      const close = () => { if (W.palette !== me) return; W.palette = null; box.inert = true; P.animate(box, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(-6px) scale(.985)' }], 130, 'ease-in').finished.finally(() => { box.close(); box.remove(); if (!phone() && !document.querySelector('dialog[open]')) W.group?.editor?.focus(); }); };
      const me = W.palette = { close };
      field.addEventListener('input', draw);
      box.addEventListener('keydown', (e) => { const n = hits.length; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (n) mark((now + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); } else if (e.key === 'Enter') { e.preventDefault(); if (hits[now]) go(hits[now]); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
      box.addEventListener('cancel', (e) => { e.preventDefault(); close(); }); box.addEventListener('pointerdown', (e) => { if (e.target === box) close(); });
      frame.append(box); box.showModal(); P.animate(box, [{ opacity: 0, transform: 'translateY(-10px) scale(.98)' }, { opacity: 1, transform: 'none' }], 280);
      field.focus(); field.setSelectionRange(field.value.length, field.value.length); draw();
    };

    // ── Commands and keys ──
    const cmd = W.cmd = (label, ic, keys, run, when) => W.commands.push({ label, icon: ic, keys, run, when });
    const edit = (id) => () => { const e = W.group?.editor; e?.focus(); e?.getAction(id)?.run(); };
    cmd('Find a file', 'magnifying-glass', 'mod+p', () => W.quick()); cmd('All commands', 'command', 'mod+shift+p', () => W.quick('>'));
    cmd('Save', 'floppy-disk', 'mod+s', () => save(W.group?.doc, { byHand: true })); cmd('Save all files', 'floppy-disk', 'mod+alt+s', () => W.saveAll());
    cmd('New file', 'file-plus', 'alt+n', () => W.newFile()); cmd('Close tab', 'x', 'alt+w', () => W.group?.close(W.group.now)); cmd('Split the editor', 'square-split-horizontal', 'mod+\\', () => W.split(), () => !phone());
    cmd('Show or hide the files', 'sidebar-simple', 'mod+b', () => W.showSide()); cmd('Show or hide the panel below', 'square-half-bottom', 'mod+j', () => W.showPanel());
    cmd('Files', 'files', 'mod+shift+e', () => W.openSide('files')); cmd('Only the code', 'arrows-out', 'alt+shift+z', () => W.zen());
    cmd('Customize', 'palette', 'mod+,', () => P.customize()); cmd('Break long lines', 'text-align-left', 'alt+z', () => P.set({ wrap: !P.prefs.wrap }));
    cmd('Find in this file', 'text-aa', 'mod+f', edit('actions.find')); cmd('Replace in this file', 'swap', mac ? 'mod+alt+f' : 'mod+h', edit('editor.action.startFindReplaceAction')); cmd('Tidy up this file', 'magic-wand', 'shift+alt+f', () => W.group?.doc?.model && W.tidy(W.group.doc).catch(P.oops)); cmd('Turn lines into a comment', 'chat-slash', 'mod+/', edit('editor.action.commentLine')); cmd('Rename everywhere', 'textbox', 'F2', edit('editor.action.rename')); cmd('Go to where it is made', 'arrow-bend-up-right', 'F12', edit('editor.action.revealDefinition')); cmd('Jump to a part of this file', 'list-magnifying-glass', 'mod+shift+o', edit('editor.action.quickOutline')); cmd('Select the next same word', 'selection-plus', 'mod+d', edit('editor.action.addSelectionToNextFindMatch')); cmd('Fold everything', 'arrows-in-line-vertical', '', edit('editor.foldAll')); cmd('Unfold everything', 'arrows-out-line-vertical', '', edit('editor.unfoldAll'));
    cmd('Bigger text', 'magnifying-glass-plus', 'mod+alt+=', () => P.set({ size: Math.min(28, P.prefs.size + 1) })); cmd('Smaller text', 'magnifying-glass-minus', 'mod+alt+-', () => P.set({ size: Math.max(10, P.prefs.size - 1) }));
    cmd('All projects', 'squares-four', '', () => P.closeProject()); cmd('Languages', 'stack', '', () => P.languages());
    for (const t of P.THEMES) cmd(`Colours: ${t.name}`, 'palette', '', () => P.set({ theme: t.id, accent: '' }));
    const OWN = /^(mod\+f|mod\+h|mod\+alt\+f|mod\+\/|F2|F12|mod\+shift\+o|mod\+d|shift\+alt\+f)$/; // Monaco has these itself
    let esc = 0;
    const keys = (e) => {
      if (document.querySelector('dialog[open]:not(.pw-quick)')) return;
      if (e.key === 'Escape') { if (frame.classList.contains('is-zen') && e.timeStamp - esc < 500) W.zen(); esc = e.timeStamp; return; }
      const mod = mac ? e.metaKey : e.ctrlKey, k = /^F\d+$/.test(e.key) ? e.key : e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : { Backquote: '`', Backslash: '\\', Comma: ',', Equal: '=', Minus: '-', Slash: '/' }[e.code] || e.key.toLowerCase();
      if (!mod && !e.altKey && !/^F\d+$/.test(k)) return;
      const inTerm = e.target.closest?.('.xterm'), n = /^Digit([1-9])$/.exec(e.code);
      if (e.altKey && !mod && n && !inTerm) { const t = W.group?.tabs[n[1] - 1]; if (t) { e.preventDefault(); W.group.show(t); } return; }
      const combo = (c) => { const p = c.split('+').filter(Boolean), last = c.endsWith('++') ? '+' : p.at(-1); return last === k && p.includes('mod') === mod && p.includes('shift') === e.shiftKey && p.includes('alt') === e.altKey; };
      const hit = W.commands.find((c) => c.keys && !OWN.test(c.keys) && combo(c.keys));
      if (!hit || (hit.when && !hit.when())) return;
      if (inTerm && !/shift|`|F5/.test(hit.keys)) return; // the shell needs Ctrl+P, Ctrl+B, Ctrl+J…
      e.preventDefault(); e.stopImmediatePropagation(); hit.run();
    };
    addEventListener('keydown', keys, true); W.ends.push(() => removeEventListener('keydown', keys, true));
    const opener = monaco.editor.registerEditorOpener({ openCodeEditor(_, to, spot) { const path = pathOf(to); if (!path) { P.toast('That is outside this project.'); return true; } const s = spot && ('startLineNumber' in spot ? { line: spot.startLineNumber, column: spot.startColumn } : { line: spot.lineNumber, column: spot.column }); W.open(path, s || {}); return true; } }); W.ends.push(() => opener.dispose());

    // ── Live ──
    W.live = P.connect(d.id, (m) => {
      if (m.project && m.project !== d.id) return; // the gallery hears about every project
      if (m.type === 'files') { files = null; const dirs = new Set(m.paths.map(parent)); reread([...dirs]); for (const p of m.paths) { const doc = docs.get(p); if (doc) refresh(doc); } }
      tell(m.type, m);
    }, (again) => { if (again) { files = null; reread([...folders.keys()]); for (const doc of docs.values()) refresh(doc); } });

    // ── Phones show one part at a time ──
    const SCREENS = [['side', 'files', 'Files'], ['code', 'code', 'Code'], ['run', 'terminal-window', 'Run'], ['view', 'browser', 'Preview'], ['more', 'dots-three', 'More']], phonePill = h('i.pw-phone-bar');
    phoneBar.append(phonePill, ...SCREENS.map(([id, ic, name]) => h('button', { 'data-to': id, onclick: (e) => { if (id === 'more') return W.phoneMenu(e.currentTarget); if (id === 'side') return W.openSide('files'); if (id === 'view') at.viewOn = true; if (id === 'run') at.panelOn = true; lay(); W.screen(id); } }, icon(ic), h('span', null, name))));
    W.screen = (id) => {
      const ids = SCREENS.map((s) => s[0]), was = frame.dataset.screen, back = ids.indexOf(id) < ids.indexOf(was);
      if (was === id) return;
      frame.dataset.screen = id; for (const b of phoneBar.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.to === id));
      P.glide(phonePill, phoneBar.querySelector(`[data-to=${id}]`));
      if (phone()) { P.animate({ side, code: groupsBox, run: panel, view }[id], [{ opacity: .3, transform: `translateX(${back ? -26 : 26}px)` }, { opacity: 1, transform: 'none' }], 260, 'cubic-bezier(.22, 1, .36, 1)'); document.activeElement?.blur?.(); tell('lay'); }
    };
    W.phoneMenu = (anchor) => P.menu(anchor, [{ label: 'Find a file', icon: 'magnifying-glass', run: () => W.quick() }, { label: 'All commands', icon: 'command', run: () => W.quick('>') }, '-', ...Object.entries(W.sides).filter(([id]) => id !== 'files').map(([id, s]) => ({ label: s.title, icon: s.icon, run: () => W.openSide(id) })), '-', { label: 'Customize', icon: 'palette', run: () => P.customize() }]);

    // ── Put it on the page ──
    const look = P.onLook(() => { paintEditor(); for (const g of W.groups) { g.editor?.updateOptions(editorLook(g.host.clientWidth)); g.diff?.updateOptions({ ...editorLook(), renderLineHighlight: 'none' }); g.mark(); } lay(); tell('look'); placeBar(); });
    W.ends.push(look);
    document.fonts.load(`14px "${P.prefs.font}"`).then(() => monaco.editor.remeasureFonts(), () => {});
    host.replaceChildren(frame);
    P.panels(W);
    for (const g of at.groups.length ? at.groups.slice(0, phone() ? 1 : 3) : [{ tabs: [] }]) { const x = W.newGroup(); x.want = g; for (const p of g.tabs || []) x.tabs.push({ path: p, type: 'file' }); }
    W.use(W.groups[0]); lay(); frame.dataset.screen = ''; W.screen('code');
    main.style.viewTransitionName = 'pj-pane';
    document.title = d.title;
    W.leave = async () => mayClose([...docs.values()]);
    W.end = () => { W.keepNow(); for (const fn of W.ends) fn(); W.live.close(); for (const g of W.groups) g.end(); for (const doc of docs.values()) { clearTimeout(doc.timer); doc.model?.dispose(); } docs.clear(); host.replaceChildren(); if (P.work === W) P.work = null; };
    const bye = (e) => { if ([...docs.values()].some((x) => x.dirty)) { W.saveAll(); e.preventDefault(); } if (layoutTimer) W.keepNow(); };
    addEventListener('beforeunload', bye); W.ends.push(() => removeEventListener('beforeunload', bye));
    const placed = () => { placeBar(); for (const s of Object.values(W.sides)) s; P.glide(actBar, W.sides[at.act]?.button); P.glide(phonePill, phoneBar.querySelector('[aria-pressed=true]')); tell('lay'); };
    addEventListener('resize', placed); W.ends.push(() => removeEventListener('resize', placed));

    const first = list('').then(async (l) => { fillFolder('', tree, true); for (const e of l) if (e.folder && open.has(e.name)) await toggle(e.name, true, true); });
    const act1 = W.sides[at.act] ? at.act : 'files', was = at.sideOn; W.openSide(act1, false); at.sideOn = was; lay(); W.screen('code');
    await Promise.race([first, new Promise((r) => setTimeout(r, 500))]);
    first.catch(P.oops);
    const begin = async () => {
      let some = false;
      for (const g of [...W.groups]) { g.draw(); const t = g.tabs.find((x) => x.path === g.want?.now) || g.tabs[0]; delete g.want; if (t) { some = true; await g.show(t, { focus: false }); } }
      if (!some && d.open && !d.layout) for (const p of d.open) await W.open(p, { focus: false }).catch(() => {});
      if (phone() && !W.group?.now) W.openSide('files', false);
      W.use(W.groups[0]);
    };
    await Promise.race([begin(), new Promise((r) => setTimeout(r, 700))]);
    delete main.dataset.wait;
  };
})();
