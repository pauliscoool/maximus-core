// Around the editor of a project: top bar, Run, output with fixes, terminals, preview, search, Git, packages, smart help.
// Called by projects-work.js with the open project (W).
(() => {
  'use strict';
  const P = window.Projects, { h, icon, img, own, ask } = P, monaco = window.monaco, enc = encodeURIComponent;
  const LETTER = { new: 'N', changed: 'M', deleted: 'D', moved: 'R', conflict: '!' };

  // ── Smart help: language servers ───────────────────────────────────────────
  // Monaco keeps one client per language for as long as the page lives; behind it the connection changes with the project.
  // On the way it mends what that client gets wrong: it sends file names in small letters and fails on files that are not open.
  const ts = monaco.typescript || monaco.languages.typescript, links = new Map(), LAZY = /^textDocument\/(definition|references|implementation|typeDefinition|declaration|rename)$/;
  const nice = (uri) => monaco.Uri.parse(uri).toString(true);
  const walk = (x, fn) => { if (Array.isArray(x)) { for (const y of x) walk(y, fn); } else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (/^(uri|targetUri|oldUri|newUri)$/.test(k) && typeof v === 'string') x[k] = fn(v); else if (k === 'changes' && v && !Array.isArray(v)) x[k] = Object.fromEntries(Object.entries(v).map(([u, e]) => [fn(u), e])); else walk(v, fn); } return x; };
  class Link {
    constructor(lang, of) { this.lang = lang; this.of = of; this.asked = new Map(); this.have = new Set(); this.first = null; this.state = 'off'; }
    models() { return monaco.editor.getModels().filter((m) => m.uri.scheme === 'file' && this.of.includes(m.getLanguageId())); }
    /** Connects to the server of this project. `load(uri)` opens a file the answer points to. */
    open(id, load, say) {
      const begun = Date.now(); this.close(); this.load = load; this.say = say; this.set('starting');
      const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/projects/language?id=${id}&lang=${this.lang}`);
      ws.onmessage = (e) => { if (this.ws === ws) this.got(JSON.parse(e.data)); };
      ws.onopen = () => {
        if (!this.client) this.client = new monaco.lsp.MonacoLspClient(monaco.lsp.WebSocketTransport.fromWebSocket(this.pipe = { send: (s) => this.send(JSON.parse(s)), close() {}, url: this.lang }));
        else if (this.first) { this.back = true; this.asked.set(this.first.id, 'initialize'); this.raw(this.first); }
      };
      ws.onclose = (e) => { if (this.ws !== ws) return; this.ws = null; this.drop(); this.fails = Date.now() - begun > 30_000 ? 1 : (this.fails || 0) + 1; const end = e.code === 4004 || this.fails > 4; this.set(end ? 'broken' : 'lost'); if (!end) this.timer = setTimeout(() => this.open(id, load, say), 1500 * this.fails); };
    }
    close() { clearTimeout(this.timer); const ws = this.ws; this.ws = null; ws?.close(); this.drop(); this.set('off'); for (const m of this.models()) monaco.editor.setModelMarkers(m, 'lsp', []); }
    set(state) { this.state = state; this.say?.(state); if (this.lang === 'typescript') worker(state !== 'ready'); }
    raw(m) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
    give(m) { this.pipe.onmessage?.({ data: JSON.stringify(m) }); }
    nothing(m) { setTimeout(() => this.give({ jsonrpc: '2.0', id: m.id, result: m.method === 'textDocument/diagnostic' ? { kind: 'full', items: [] } : null }), 0); }
    drop() { for (const [id, method] of this.asked) if (!method.file) this.nothing({ id, method }); this.asked.clear(); this.ready = false; }
    send(m) {
      if (m.method === 'initialize') { this.first = structuredClone(m); this.asked.set(m.id, m.method); return this.raw(m); }
      if (m.method === 'initialized') { this.raw(m); this.ready = true; this.set('ready'); return; }
      const uri = m.params?.textDocument?.uri, model = uri && monaco.editor.getModels().find((x) => x.uri.toString(true).toLowerCase() === uri.toLowerCase());
      if (uri && model && !this.of.includes(model.getLanguageId()) || !this.ready) { if (m.id !== undefined && m.method) this.nothing(m); return; }
      if (model) { if (m.method === 'textDocument/didOpen') m.params.textDocument.languageId = this.kind(model); m.params.textDocument.uri = model.uri.toString(); }
      if (m.method === 'textDocument/diagnostic') delete m.params.previousResultId;
      if (m.id !== undefined && m.method) this.asked.set(m.id, m.method);
      this.raw(m);
    }
    /** Asks again what is wrong in the open files. The editor itself only asks after a change. */
    check() { if (this.ready && this.have.has('textDocument/diagnostic')) for (const x of this.models()) { const id = `check-${this.checks = (this.checks || 0) + 1}`, file = x.uri.toString(); this.asked.set(id, { file }); this.raw({ jsonrpc: '2.0', id, method: 'textDocument/diagnostic', params: { textDocument: { uri: file } } }); } }
    kind(model) { return /\.tsx$/.test(model.uri.path) ? 'typescriptreact' : /\.jsx$/.test(model.uri.path) ? 'javascriptreact' : model.getLanguageId(); }
    async got(m) {
      if (m.id !== undefined && /^workspace\/.*\/refresh$|^client\/unregisterCapability$/.test(m.method)) { this.raw({ jsonrpc: '2.0', id: m.id, result: null }); if (/diagnostic/.test(m.method)) this.check(); return; } // an error as answer makes Python's server quit
      if (m.method === 'client/registerCapability') { // the editor would offer everything twice after a new connection
        const fresh = (m.params.registrations || []).filter((r) => !this.have.has(r.method));
        for (const r of fresh) this.have.add(r.method);
        if (!fresh.length) return this.raw({ jsonrpc: '2.0', id: m.id, result: null });
        m.params.registrations = fresh;
      }
      if (m.id !== undefined && !m.method) {
        const method = this.asked.get(m.id);
        if (!method) return;
        this.asked.delete(m.id);
        if (method.file) { if (m.result?.items) this.got({ jsonrpc: '2.0', method: 'textDocument/publishDiagnostics', params: { uri: method.file, diagnostics: m.result.items } }); return; }
        if (method === 'initialize' && m.result?.capabilities?.diagnosticProvider) this.have.add('textDocument/diagnostic');
        if (method === 'initialize' && this.back) {
          this.back = false; this.ready = true; this.raw({ jsonrpc: '2.0', method: 'initialized', params: {} });
          for (const x of this.models()) this.raw({ jsonrpc: '2.0', method: 'textDocument/didOpen', params: { textDocument: { uri: x.uri.toString(), languageId: this.kind(x), version: x.getVersionId(), text: x.getValue() } } });
          this.set('ready'); return this.check();
        }
        if (LAZY.test(method) && m.result) m.result = await this.near(m.result);
      }
      if (m.method === 'textDocument/publishDiagnostics' || m.result) walk(m, nice);
      if (this.waiting?.()) for (const x of [m.params, m.result, ...Object.values(m.result?.relatedDocuments || {})]) for (const k of ['diagnostics', 'items']) if (Array.isArray(x?.[k]) && x[k][0]?.range && x[k][0].message) x[k] = x[k].filter((e) => this.lang === 'typescript' && e.code > 999 && e.code < 2000); // half of them only say that the packages are not there yet
      this.give(m);
    }
    /** Opens the files an answer names. What can't be opened (the language's own files) is left out. */
    async near(result) {
      const uris = new Set(); walk(structuredClone(result), (u) => { uris.add(u); return u; });
      const ok = new Set(); let n = 0;
      await Promise.all([...uris].filter((u) => u.startsWith('file:')).map(async (u) => { if (monaco.editor.getModel(monaco.Uri.parse(u)) || (n++ < 40 && await this.load(monaco.Uri.parse(u)).catch(() => false))) ok.add(u); }));
      const list = Array.isArray(result) ? result.filter((x) => ok.has(x.uri || x.targetUri)) : null;
      return list || (result.uri && !ok.has(result.uri) ? null : result);
    }
  }
  /** The editor's own JavaScript helper: off while the better one is there, so nothing shows twice. */
  function worker(on) {
    const mode = Object.fromEntries(['completionItems', 'hovers', 'documentSymbols', 'definitions', 'references', 'documentHighlights', 'rename', 'diagnostics', 'documentRangeFormattingEdits', 'signatureHelp', 'onTypeFormattingEdits', 'codeActions', 'inlayHints'].map((k) => [k, on || /Formatting/.test(k)]));
    for (const x of [ts.typescriptDefaults, ts.javascriptDefaults]) x.setModeConfiguration(mode);
  }

  P.panels = (W) => {
    const { d, api, at, key, cmd, docs, pathOf } = W, phone = () => P.phone.matches, info = P.info || {};
    const act = (name, ic, run, more) => h('button.pj-icon', { title: name, 'aria-label': name, onclick: run, ...more }, icon(ic));
    const tip = (name, keys) => `${name} (${key(keys)})`;

    // ── The panel below: output, problems, terminals ───────────────────────────
    const strip = h('div.pw-ptabs', { role: 'tablist' }), pbar = h('i.pw-tab-bar'), pbody = h('div.pw-pbody'), views = new Map();
    let shown = null;
    strip.append(pbar);
    const addView = (id, { name, ic, isOwn, el, show, close, before }) => {
      const mark = h('span.pw-pmark'), text = isOwn ? own(name) : h('span', null, name), x = close && h('button.pw-x', { 'aria-label': 'Close', title: 'Close', tabindex: '-1', onclick: (e) => { e.stopPropagation(); close(); } }, icon('x'));
      const tab = h('div.pw-ptab', { role: 'tab', tabindex: '0', onclick: () => openView(id), onkeydown: (e) => { if (e.key === 'Enter') openView(id); } }, mark, ic && icon(ic), text, x || null), v = { id, tab, el, mark, text, show };
      views.set(id, v); el.hidden = true; pbody.append(el);
      P.flip(() => strip.querySelectorAll('.pw-ptab'), () => (before && views.get(before) ? views.get(before).tab.before(tab) : strip.append(tab)), 260);
      return v;
    };
    function openView(id, focus = true) {
      const v = views.get(id); if (!v) return;
      const keys = [...strip.querySelectorAll('.pw-ptab')], back = shown && keys.indexOf(v.tab) < keys.indexOf(shown.tab);
      for (const x of views.values()) { x.el.hidden = x !== v; x.tab.setAttribute('aria-selected', String(x === v)); }
      if (shown !== v) P.animate(v.el, [{ opacity: 0, transform: `translateX(${shown ? (back ? -12 : 12) : 0}px)` }, { opacity: 1, transform: 'none' }], 220, 'cubic-bezier(.22, 1, .36, 1)');
      shown = v; at.view2 = id; P.glide(pbar, v.tab); strip.scrollLeft = Math.max(Math.min(strip.scrollLeft, v.tab.offsetLeft - 8), v.tab.offsetLeft + v.tab.offsetWidth + 8 - strip.clientWidth); v.show?.(focus); W.keep();
    }
    function dropView(id) { const v = views.get(id); if (!v) return; const all = [...views.keys()], next = all[all.indexOf(id) - 1] || all[1]; views.delete(id); v.el.remove(); P.flip(() => strip.querySelectorAll('.pw-ptab'), () => v.tab.remove(), 240); if (shown === v) { shown = null; openView(next, false); } else P.glide(pbar, shown?.tab); }
    W.panel.append(h('div.pw-panel-head', null, strip, act('New terminal', 'plus', () => W.newTerminal()), h('span.pw-gap'), act('Make it tall', 'arrows-out-line-vertical', () => { const big = W.main.clientHeight - 130; at.panel = at.panel > big - 20 ? 240 : big; W.frame.style.setProperty('--panel', `${at.panel}px`); W.keep(); }, { class: 'pj-icon is-tall' }), act(tip('Hide', 'mod+j'), 'x', () => W.showPanel(false), { class: 'pj-icon is-hide' })), pbody);

    const scheme = () => { const t = P.theme, mid = (n) => P.mix(t.bg, t.fg, n); return { background: t.bg, foreground: t.fg, cursor: t.accent, cursorAccent: t.bg, selectionBackground: P.mix(t.bg, t.accent, .38), black: t.light ? t.fg : mid(.22), red: t.red, green: t.green, yellow: t.yellow, blue: t.blue, magenta: t.purple, cyan: t.cyan, white: mid(.82), brightBlack: t.comment, brightRed: t.red, brightGreen: t.green, brightYellow: t.yellow, brightBlue: t.blue, brightMagenta: t.purple, brightCyan: t.cyan, brightWhite: t.fg }; };
    const screens = new Set(), xterm = () => Promise.all([P.loadOnce('/lib/xterm.css', 'css'), P.loadOnce('/lib/xterm.js').then(() => Promise.all([P.loadOnce('/lib/xterm-addon-fit.js'), P.loadOnce('/terminal-clipboard.js')]))]);
    let lastSize = { cols: 100, rows: 30 };
    /** A terminal screen in `box`. Text sent before it is ready waits. */
    function screen(box, { typed, sized }) {
      const s = { early: [], term: null, write: (x) => (s.term ? s.term.write(x) : s.early.push(x)), reset() { s.early = []; s.term?.reset(); }, focus: () => { if (!phone()) s.term?.focus(); }, end() { screens.delete(s); watch.disconnect(); s.term?.dispose(); } };
      const fit = s.fit = () => { if (!s.term || !box.offsetWidth || box.offsetHeight < 30) return; const was = `${s.term.cols} ${s.term.rows}`; try { s.fitter.fit(); } catch { return; } lastSize = { cols: s.term.cols, rows: s.term.rows }; if (was !== `${s.term.cols} ${s.term.rows}` || !s.told) { s.told = true; sized?.(s.term.cols, s.term.rows); } };
      let soon; const watch = new ResizeObserver(() => { clearTimeout(soon); soon = setTimeout(fit, 60); });
      xterm().then(() => {
        const term = new Terminal({ theme: scheme(), fontFamily: P.fontStack(P.prefs.font), fontSize: Math.max(11, P.prefs.size - 1), lineHeight: 1.3, cursorBlink: P.prefs.blink !== 'solid', cursorStyle: P.prefs.caret === 'line' ? 'bar' : P.prefs.caret, cursorInactiveStyle: 'none', scrollback: 8000, drawBoldTextInBrightColors: false, macOptionIsMeta: true, overviewRulerWidth: 0 });
        s.fitter = new FitAddon.FitAddon(); term.loadAddon(s.fitter); term.open(box);
        term.attachCustomKeyEventHandler((e) => { const mod = e.ctrlKey || e.metaKey; if (e.type !== 'keydown' || !mod) return true; if (e.code === 'KeyV') return false; if (e.code === 'KeyC' && (e.shiftKey || term.hasSelection())) { if (term.hasSelection()) { e.preventDefault(); P.copy(term.getSelection()); term.clearSelection(); } return false; } return true; });
        term.registerLinkProvider?.(links1(term));
        window.bindTerminalOsc52?.(term, (x) => P.copy(x).then(() => true));
        term.onData(typed); s.term = term; screens.add(s); fit(); watch.observe(box);
        for (const x of s.early) term.write(x); s.early = [];
        if (s.wantFocus) s.focus();
      }, P.oops);
      return s;
    }
    /** Places like src/app.js:12:5 and web addresses can be clicked. */
    const links1 = (term) => ({ provideLinks(y, done) {
      const line = term.buffer.active.getLine(y - 1)?.translateToString(true) || '', out = [];
      for (const m of line.matchAll(/https?:\/\/[^\s'"<>)\]]+|(?:\.\/|\/|[A-Za-z]:[\\/])?[\w@.()[\]+-]+(?:[\\/][\w@.()[\]+-]+)*\.[A-Za-z]\w{0,7}(?::\d+(?::\d+)?|", line \d+)/g)) {
        const text = m[0], web = /^https?:/.test(text), range = { start: { x: m.index + 1, y }, end: { x: m.index + text.length, y } };
        out.push({ range, text, activate: () => { if (web) { const port = Number(/^https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)/.exec(text)?.[1]); if (port && port === main()?.port) W.showView(true); else window.open(text, '_blank', 'noopener'); return; } const [, file, l, c] = /^(.*?)(?:", line |:)(\d+)(?::(\d+))?$/.exec(text), full = file.replace(/\\/g, '/'), path = full.startsWith(W.full) ? full.slice(W.full.length + 1) : full.replace(/^\.\//, ''); W.open(path, { line: Number(l), column: Number(c) || 1 }); } });
      }
      done(out);
    } });
    W.when('look', () => { for (const s of screens) { Object.assign(s.term.options, { theme: scheme(), fontFamily: P.fontStack(P.prefs.font), fontSize: Math.max(11, P.prefs.size - 1), cursorStyle: P.prefs.caret === 'line' ? 'bar' : P.prefs.caret, cursorBlink: P.prefs.blink !== 'solid' }); s.fit(); } P.glide(pbar, shown?.tab); });
    W.when('lay', () => { requestAnimationFrame(() => { for (const s of screens) s.fit(); P.glide(pbar, shown?.tab); }); });
    W.ends.push(() => { for (const s of [...screens]) s.end(); });

    // ── Problems ──
    const probList = h('div.pw-probs.sb'), fromEditor = () => monaco.editor.getModelMarkers({}).filter((m) => m.severity >= 4 && pathOf(m.resource)).map((m) => ({ path: pathOf(m.resource), line: m.startLineNumber, column: m.startColumn, title: m.message, bad: m.severity === 8 })).sort((a, b) => b.bad - a.bad || a.path.localeCompare(b.path) || a.line - b.line);
    let problems = [];
    const askButton = (text) => ((info.ais || []).length ? h('button.pw-ask', { title: 'Ask an AI to fix it', onclick: (e) => { e.stopPropagation(); W.askAi(text, e.currentTarget); } }, icon('sparkle'), h('span', null, 'Ask AI')) : null);
    addView('problems', { name: 'Problems', ic: 'warning-circle', el: probList });
    function drawProblems() {
      problems = fromEditor();
      const bad = problems.filter((p) => p.bad).length, soft = problems.length - bad, files = Map.groupBy ? Map.groupBy(problems, (p) => p.path) : problems.reduce((m, p) => m.set(p.path, [...(m.get(p.path) || []), p]), new Map());
      views.get('problems').mark.textContent = problems.length || ''; views.get('problems').mark.className = `pw-pmark${bad ? ' is-bad' : soft ? ' is-soft' : ''}`;
      probList.replaceChildren(...(problems.length ? [...files].flatMap(([path, list]) => [h('p.pw-prob-file', { 'data-own': true }, img(P.fileIcon(path.split('/').pop())), path), ...list.slice(0, 60).map((p) => h('div.pw-prob', { role: 'button', tabindex: '0', onclick: () => W.open(p.path, p), onkeydown: (e) => { if (e.key === 'Enter') W.open(p.path, p); } }, h(`i.ph.ph-${p.bad ? 'x-circle' : 'warning'}`, { class: `ph ph-${p.bad ? 'x-circle is-bad' : 'warning is-soft'}` }), h('span', { 'data-own': true }, p.title), h('small', { 'data-own': true }, `${p.line}:${p.column}`), askButton(`In ${p.path}, line ${p.line}: ${p.title}. Find the cause and fix it.`)))]) : [h('p.pw-calm', null, icon('check-circle'), h('span', null, 'No problems in the open files.'))]));
      sBad.replaceChildren(icon('x-circle'), own(bad), icon('warning'), own(soft)); sBad.classList.toggle('is-bad', bad > 0);
      paintTree();
    }
    let drawing; const soonProblems = () => { clearTimeout(drawing); drawing = setTimeout(drawProblems, 120); };
    const marks1 = monaco.editor.onDidChangeMarkers(soonProblems); W.ends.push(() => marks1.dispose()); W.when('problems', soonProblems);

    // ── Running ──
    const runs = new Map(), then = new Map(); // task -> { run, screen, cards }, task -> what to do when it worked
    const main = () => runs.get('run')?.run, isOn = () => main()?.state === 'running';
    const STATE = { running: 'is-on', done: 'is-done', failed: 'is-bad', stopped: '' };
    function outputOf(r) {
      let o = runs.get(r.task);
      if (o) return o;
      const box = h('div.pw-term'), cards = h('div.pw-cards'), again = act('Run again', 'arrow-clockwise', () => (o.run.task === 'command' ? W.run({ command: o.run.command }) : W.run({ task: o.run.task }))), stop = act('Stop', 'stop', () => W.stop(o.run.task)), what = h('code', { 'data-own': true }), how = h('small');
      o = { run: r, cards, what, how, again, stopB: stop, gone: new Set() }; runs.set(r.task, o);
      o.view = addView(`run:${r.task}`, { name: r.name, isOwn: !['App', 'Install packages', 'Packages'].includes(r.name), before: [...views.keys()].find((k) => k.startsWith('term:')), el: h('div.pw-out', null, h('div.pw-out-head', null, what, how, h('span.pw-gap'), stop, again), cards, box), show: (focus) => { o.screen.fit(); if (focus) { o.screen.wantFocus = true; o.screen.focus(); } } });
      o.screen = screen(box, { typed: (data) => o.run.state === 'running' && W.live.send({ type: 'input', task: r.task, data }), sized: (cols, rows) => W.live.send({ type: 'resize', task: r.task, cols, rows }) });
      return o;
    }
    const took = (r) => { const s = Math.round((r.endedAt - r.startedAt) / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
    function gotRun(r) {
      const o = outputOf(r), was = o.run.state, fresh = o.run.startedAt !== r.startedAt;
      if (fresh) { o.gone.clear(); if (r.task === 'run') auto = false; }
      o.run = r; o.view.mark.className = `pw-dot ${STATE[r.state]}`; o.view.text.textContent = r.name;
      o.what.textContent = r.command.includes('static.js') ? d.tasks.main : r.command; o.stopB.hidden = r.state !== 'running'; o.again.hidden = r.state === 'running';
      o.how.replaceChildren(...({ running: [], done: [`Finished in ${took(r)}`], stopped: ['Stopped'], failed: [`Ended with an error (${r.exitCode})`] }[r.state] || [])); o.how.className = STATE[r.state];
      drawCards(o);
      if (was === 'running' && r.state !== 'running' && !fresh) { const go = then.get(r.task); then.delete(r.task); if (go && r.state === 'done') go(); newTasks(); packages.stale = true; if (W.at.act === 'packages') packages.load(); }
      if (r.task === 'run') { drawRun(); drawPreview(was !== r.state || fresh); }
    }
    W.when('hello', (m) => { for (const r of m.runs) { const o = outputOf(r); o.screen.reset(); if (r.out) o.screen.write(r.out); gotRun(r); } if (shown?.id === 'problems' && runs.has('run')) openView('run:run', false); });
    W.when('run', (m) => gotRun(m.run)); W.when('out', (m) => { const o = runs.get(m.task); if (!o) return; if (m.replay) o.screen.reset(); o.screen.write(m.data); }); W.when('tool', (m) => { P.toolSaid(m); if (m.state === 'done') { getHelpers(); newTasks(); } });
    /** what: { task } or { command }. Saves first. */
    W.run = async (what = {}) => {
      await W.saveAll();
      runB.classList.add('is-wait');
      try {
        const r = await P.start(d.id, { task: 'run', ...lastSize, ...what });
        if (!r) return null;
        runs.get(r.task)?.screen.reset(); gotRun(r);
        if (!at.panelOn) W.showPanel(true); else if (phone()) W.screen('run');
        openView(`run:${r.task}`, false);
        return r;
      } catch (err) { P.oops(err); if (/Run settings/.test(err.message)) runSettings(); return null; } finally { runB.classList.remove('is-wait'); }
    };
    W.stop = (task = 'run') => api('POST', '/stop', { task }).catch(P.oops);
    const rerun = (task) => () => W.run(task === 'command' ? { command: runs.get('command').run.command } : { task });
    const FIX = {
      packages: (f, task) => api('POST', '/packages', { action: 'add', names: f.names }).then((r) => { then.set(r.task, rerun(task === r.task ? 'run' : task)); gotRun(r); openView(`run:${r.task}`, false); }, P.oops),
      install: async (f, task) => { then.set('install', rerun(task)); await W.run({ task: 'install' }); },
      port: (f, task) => W.run({ task, newPort: true }), command: async (f, task) => { if (task !== 'command') then.set('command', rerun(task)); await W.run({ command: f.command }); },
      tool: async (f, task) => { if (await P.install([f.tool])) rerun(task)(); }, open: (f) => W.open(f.path),
    };
    function drawCards(o) {
      const list = (o.run.problems || []).filter((p) => !o.gone.has(p.title)).slice(-3), sign = JSON.stringify(list);
      if (sign === o.sign) return; o.sign = sign;
      const have = new Map([...o.cards.children].map((c) => [c.title1, c]));
      for (const [t, c] of have) if (!list.some((p) => p.title === t)) { c.title1 = null; P.fold(c, false, 200).then(() => c.remove()); }
      for (const p of list) {
        if (have.has(p.title)) continue;
        const card = h('div.pw-card', { role: 'alert' }, icon('warning-circle'), h('div', null, h('b', p.detail && /\s/.test(p.detail) ? null : { 'data-own': true }, p.title), p.detail && h('p', null, p.detail), p.at && h('button.pw-at', { 'data-own': true, onclick: () => W.open(p.at.path, p.at) }, `${p.at.path}:${p.at.line}`)), h('div.pw-card-do', null, p.fix && h('button.pj-button.is-small.is-main', { onclick: () => FIX[p.fix.do]?.(p.fix, o.run.task) }, p.fix.label), askButton(`Running "${o.run.command}" in this project fails${p.at ? ` at ${p.at.path}:${p.at.line}` : ''}: ${p.detail && !/\s/.test(p.detail) ? `${p.detail}: ` : ''}${p.title}. Find the cause and fix it.`), act('Hide', 'x', () => { o.gone.add(p.title); drawCards(o); })));
        card.title1 = p.title; o.cards.append(card); P.fold(card, true, 260);
      }
    }
    async function runSettings() {
      const command = h('input.pj-field', { 'aria-label': 'Command', autocomplete: 'off', spellcheck: 'false', placeholder: d.tasks.main || '', 'data-own': true }), port = h('input.pj-field', { type: 'number', min: '1024', max: '65535', 'aria-label': 'Port', placeholder: 'Any free one' }), env = h('textarea.pj-field.pw-env', { 'aria-label': 'Variables', rows: '4', spellcheck: 'false', placeholder: 'NAME=value', 'data-own': true }), say = h('p.pj-wrong', { role: 'alert' });
      command.value = d.command || ''; port.value = d.port || ''; env.value = Object.entries(d.env || {}).map(([k, v]) => `${k}=${v}`).join('\n');
      const field = (name, el, about) => h('label.pw-field', null, h('b', null, name), el, about && h('small', null, about));
      const save = async () => { try { const vars = Object.fromEntries(env.value.split('\n').filter((l) => l.trim()).map((l) => { const i = l.indexOf('='); if (i < 1) throw new Error('Write each variable as NAME=value, one on a line.'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; })); const next = { command: command.value.trim(), port: Number(port.value) || null, env: vars }; await ask('PATCH', `/${d.id}`, next); Object.assign(d, next); d.tasks = await api('GET', '/tasks'); box.close(); P.toast(isOn() ? 'Saved. It counts from the next start.' : 'Saved.'); } catch (err) { say.textContent = err.message; } };
      const box = P.dialog('Run settings', h('div.pj-ask.sb', null, field('Command', command, 'Empty: the dashboard finds out by itself. $PORT stands for the port.'), field('Port', port), field('Variables', env, 'Given to the program when it starts, for example a key it needs. They stay on this computer.'), say, h('div.pj-do', null, h('button.pj-button', { onclick: () => box.close() }, 'Cancel'), h('button.pj-button.is-main', { onclick: save }, 'Save'))), { cls: 'is-small' });
    }
    const runMenu = (anchor) => P.menu(anchor, [
      ...(isOn() ? [{ label: 'Start again', icon: 'arrow-clockwise', hint: key('F5'), run: () => W.run() }, { label: 'Stop', icon: 'stop', hint: key('shift+F5'), run: () => W.stop() }] : [{ label: 'Run', icon: 'play', hint: key('F5'), about: d.tasks.main || undefined, run: () => W.run() }]),
      ...(d.tasks.tasks?.length ? ['-', ...d.tasks.tasks.map((t) => ({ label: t.name, own: true, icon: 'terminal', about: t.command, run: () => W.run({ task: t.id }) }))] : []), '-',
      ...(d.tasks.manager ? [{ label: 'Install packages', icon: 'download-simple', run: () => W.run({ task: 'install' }) }] : []),
      { label: 'Another command', icon: 'command', run: async () => { const c = await P.prompt('Run a command', { label: 'Command', button: 'Run' }); if (c) W.run({ command: c }); } }, { label: 'Run settings', icon: 'sliders-horizontal', run: runSettings },
    ], { end: true });

    // ── Terminals ──
    const terms = new Map(), quote = (x) => (info.windows ? `'${x.replace(/'/g, "''")}'` : `'${x.replace(/'/g, "'\\''")}'`);
    function terminal(t, first) {
      const box = h('div.pw-term'), keys = h('div.pw-keys', null, [['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl+C', '\x03'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C']].map(([n, c]) => h('button', { 'data-own': true, onpointerdown: (e) => e.preventDefault(), onclick: () => send(c) }, n)));
      let ws, over = false, tries = 0, timer, waiting = first, early = ''; // early: typed while it was still connecting
      const send = (data) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'input', data })); else if (!tries) early += data; };
      const s = screen(box, { typed: send, sized: (cols, rows) => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 'resize', cols, rows })) });
      const open = () => {
        ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/terminal?id=${enc(t.id)}&label=${enc(`${d.title}: ${t.name}`)}&cwd=${enc(t.cwd)}`);
        let fresh = true;
        ws.onopen = () => { tries = 0; s.told = false; s.fit(); if (early) send(early); early = ''; };
        ws.onmessage = (e) => {
          const m = JSON.parse(e.data);
          if (m.type === 'output') { if (m.replay && fresh) s.reset(); fresh = false; s.write(m.data); if (waiting) { const text = waiting; waiting = ''; setTimeout(() => send(`${text}\r`), 700); } } else if (m.type === 'exit' || m.type === 'closed') { over = true; W.closeTerminal(t.id, true); }
        };
        ws.onclose = () => { if (!over) timer = setTimeout(open, Math.min(8000, 600 * 2 ** tries++)); };
      };
      terms.set(t.id, { ...t, end() { over = true; clearTimeout(timer); ws.close(); s.end(); } });
      addView(`term:${t.id}`, { name: t.name, ic: 'terminal-window', isOwn: t.name !== 'Terminal', el: h('div.pw-out', null, box, keys), show: (focus) => { s.fit(); if (focus) { s.wantFocus = true; s.focus(); } }, close: () => W.closeTerminal(t.id) });
      open();
    }
    const keepTerms = () => { at.terms = [...terms.values()].map(({ id, name, cwd }) => ({ id, name, cwd })); W.keep(); };
    W.newTerminal = (dir = '', { run, name = 'Terminal' } = {}) => {
      const t = { id: `pj-${d.id.slice(1)}-${Math.random().toString(36).slice(2, 7)}`, name, cwd: dir ? `${d.full}/${dir}` : d.full };
      terminal(t, run); keepTerms(); if (!at.panelOn || phone()) W.showPanel(true); openView(`term:${t.id}`);
    };
    W.closeTerminal = (id, gone) => { const t = terms.get(id); if (!t) return; t.end(); terms.delete(id); dropView(`term:${id}`); keepTerms(); if (!gone) fetch(`/api/terminals/${enc(id)}`, { method: 'DELETE' }).catch(() => {}); };
    W.ends.push(() => { for (const t of terms.values()) t.end(); });
    W.askAi = (text, anchor) => {
      const go = (ai) => W.newTerminal('', { name: ai.name, run: `${ai.cmd}${ai.id === 'opencode' ? ' --prompt' : ''} ${quote(text.replace(/\s+/g, ' ').slice(0, 1500))}` }), ais = info.ais || [];
      if (ais.length === 1) return go(ais[0]);
      P.menu(anchor, [{ title: 'It opens in a terminal of this project and can change its files.' }, ...ais.map((ai) => ({ label: ai.name, icon: 'sparkle', own: true, run: () => go(ai) }))], { end: true });
    };

    // ── Preview ──
    const SIZES = { full: null, tablet: [820, 1180], phone: [390, 844] }, frameBox = h('div.pw-page'), address = h('input', { 'aria-label': 'Address', autocomplete: 'off', spellcheck: 'false', 'data-own': true, onkeydown: (e) => { if (e.key === 'Enter') { where = address.value.trim().replace(/^[a-z]+:\/\/[^/]+/, ''); if (!where.startsWith('/')) where = `/${where}`; load(); } } });
    let ready, auto = false, where = '/', base = '', page = null, device = at.device || 'full';
    const spin = act('Reload', 'arrow-clockwise', () => { P.animate(spin.firstChild, [{ transform: 'none' }, { transform: 'rotate(360deg)' }], 500, 'cubic-bezier(.22, 1, .36, 1)'); load(); });
    W.view.append(h('div.pw-view-head', null, spin, h('label.pw-address', null, address), P.seg('Size', [['full', icon('monitor'), 'Fill'], ['tablet', icon('device-tablet'), 'Tablet'], ['phone', icon('device-mobile'), 'Phone']], device, (v) => { device = at.device = v; fitPage(true); W.keep(); }), act('Open in a new tab', 'arrow-square-out', () => base && window.open(base + where, '_blank', 'noopener')), act('Close', 'x', () => W.showView(false), { class: 'pj-icon is-hide' })), frameBox);
    const say = (ic, text, more) => { page = null; frameBox.replaceChildren(h('div.pw-say', null, icon(ic), h('p', null, text), more)); };
    function load() { if (!base) return; address.value = where; if (!page) { page = h('iframe', { title: 'Preview', allow: 'clipboard-write; fullscreen; gamepad; autoplay', onload: () => page?.classList.add('is-there') }); frameBox.replaceChildren(h('div.pw-device', null, page)); fitPage(); } page.src = 'about:blank'; page.src = base + where; }
    function fitPage(move) {
      const box = frameBox.firstChild; if (!page || !box) return;
      const size = SIZES[device], w = frameBox.clientWidth, t = frameBox.clientHeight; if (!w) return;
      const was = box.getBoundingClientRect(), pad = size ? 20 : 0, k = size ? Math.min(1, (w - pad * 2) / size[0], (t - pad * 2) / size[1]) : 1, [fw, fh] = size || [w, t];
      Object.assign(box.style, { width: `${fw * k}px`, height: `${fh * k}px` }); Object.assign(page.style, { width: `${fw}px`, height: `${fh}px`, transform: k === 1 ? '' : `scale(${k})` }); box.classList.toggle('is-device', Boolean(size));
      if (move) { const now = box.getBoundingClientRect(); P.animate(box, [{ transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(${was.width / now.width}, ${was.height / now.height})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], 420); }
    }
    new ResizeObserver(() => fitPage()).observe(frameBox);
    async function drawPreview(force) {
      const r = main();
      if (r?.state === 'running' && r.port) {
        if (!auto) { auto = true; if (P.prefs.preview && !at.viewOn) { if (phone()) { if (W.frame.dataset.screen !== 'view') ready = P.toast('The app is running.', { action: 'Show', run: () => W.showView(true) }); } else W.showView(true); } }
        if (!at.viewOn && !phone()) return;
        const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname); let next = `http://localhost:${r.port}`;
        if (!local) {
          if (location.protocol !== 'https:') return say('lock', 'Open the dashboard over https to see the preview here. The app itself only answers the dashboard’s computer.');
          try { next = `https://${location.hostname}:${(await api('POST', '/preview', {})).door}`; } catch (err) { return say('warning-circle', err.message); }
        }
        if (next !== base || !page || force) { base = next; load(); }
        return;
      }
      base = '';
      if (r?.state === 'running') say('circle-notch', d.tasks.web ? 'Starting. The page shows here as soon as it answers.' : 'This program has no page to show. What it says is in the panel below.');
      else say('browser', r?.state === 'failed' ? 'The app stopped with an error. The panel below says why.' : 'Press Run and your app shows here.', h('button.pj-button.is-main', { onclick: () => W.run() }, icon('play'), 'Run'));
    }
    W.when('lay', () => { if (phone() && W.frame.dataset.screen === 'view') ready?.(); if ((at.viewOn || phone()) && !frameBox.firstChild) drawPreview(); else if (at.viewOn && isOn() && main().port && !page) drawPreview(); });

    // ── Search in all files ──
    const SO = { text: '', regex: false, cases: false, word: false }, hitsBox = h('div.pw-hits.sb'), count = h('p.pw-count-line'), find = h('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search in all files', autocomplete: 'off', spellcheck: 'false' }), change = h('input', { placeholder: 'Replace with', 'aria-label': 'Replace with', autocomplete: 'off', spellcheck: 'false' });
    const opt = (k, text, name) => h('button.pw-opt', { 'aria-pressed': 'false', title: name, 'aria-label': name, 'data-own': true, onclick: (e) => { SO[k] = !SO[k]; e.currentTarget.setAttribute('aria-pressed', String(SO[k])); look(); } }, text);
    const swapRow = h('div.pw-search-row', { hidden: true }, h('label.pw-input', null, change), act('Replace all', 'swap', () => replace())), more = act('Replace', 'caret-right', () => { const on = swapRow.hidden; more.classList.toggle('is-open', on); P.fold(swapRow, on, 200); });
    let found = null, turn = 0, wait, folder = '';
    const only = () => (folder ? found.files.filter((f) => f.path.startsWith(`${folder}/`)) : found.files);
    async function look() {
      clearTimeout(wait); SO.text = find.value; const n = ++turn;
      if (!SO.text) { found = null; hitsBox.replaceChildren(); count.textContent = ''; return; }
      try { const r = await api('POST', '/search', SO); if (n !== turn) return; found = r; drawHits(); } catch (err) { if (n === turn) { found = null; hitsBox.replaceChildren(); count.textContent = err.message; } }
    }
    function drawHits() {
      const files = only(), total = files.reduce((a, f) => a + f.hits.length, 0);
      count.replaceChildren(...(total ? [own(total), ' in ', own(files.length), ' files'] : ['Nothing found']), ...(found.cut ? ['. Only the first ones are shown.'] : []), ...(folder ? [h('button.pw-chip', { onclick: () => { folder = ''; drawHits(); } }, own(folder), icon('x'))] : []));
      hitsBox.replaceChildren(...files.map((f) => {
        const list = h('div.pw-hit-list', null, f.hits.map((x) => h('button.pw-hit', { 'data-own': true, title: `${f.path}:${x.line}`, onclick: () => W.open(f.path, { ...x, temp: !phone() }) }, x.text.slice(Math.max(0, x.at - 24), x.at).replace(/^\s+/, ''), h('mark', null, x.text.slice(x.at, x.at + x.length)), x.text.slice(x.at + x.length, x.at + x.length + 90))));
        const name = f.path.split('/').pop(), head = h('div.pw-hit-file', { role: 'button', tabindex: '0', 'data-own': true, title: f.path, 'aria-expanded': 'true', onclick: () => { const on = list.hidden; head.setAttribute('aria-expanded', String(on)); P.fold(list, on, 200); } }, h('i.ph.ph-caret-right.pw-caret'), img(P.fileIcon(name)), h('b', null, name), h('small', null, f.path.split('/').slice(0, -1).join('/')), h('span.pw-num', null, f.hits.length), act('Replace in this file', 'swap', (e) => { e.stopPropagation(); replace([f.path]); }, { class: 'pj-icon pw-row-more' }));
        return h('div', null, head, list);
      }));
    }
    async function replace(paths) {
      if (!found?.files.length) return;
      const list = paths || only().map((f) => f.path), total = found.files.filter((f) => list.includes(f.path)).reduce((a, f) => a + f.hits.length, 0);
      if (!paths && !await P.confirm('Replace all?', `${total} places in ${list.length} files change to “${change.value}”.`, 'Replace', { danger: false })) return;
      try { await W.saveAll(); const r = await api('POST', '/replace', { ...SO, to: change.value, only: list }); P.toast(r.total === 1 ? '1 place changed.' : `${r.total ?? total} places changed.`); look(); } catch (err) { P.oops(err); }
    }
    find.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(look, 220); });
    W.addSide('search', { title: 'Search', icon: 'magnifying-glass', keys: 'mod+shift+f', el: h('div.pw-search', null, h('div.pw-search-row', null, more, h('label.pw-input', null, find, opt('cases', 'Aa', 'Same capitals'), opt('word', 'ab', 'Whole words'), opt('regex', '.*', 'Pattern (regular expression)'))), swapRow, count, hitsBox), show: (focus) => { if (!focus || phone()) return; const e = W.group?.editor, sel = e?.getModel() && e.getModel().getValueInRange(e.getSelection()); if (sel && !sel.includes('\n')) { find.value = sel; look(); } find.focus(); find.select(); } });
    W.searchIn = (path) => { folder = path; W.openSide('search'); if (found) drawHits(); };

    // ── Git ──
    const gitBox = h('div.pw-git.sb'), message = h('textarea', { placeholder: 'What changed?', 'aria-label': 'What changed?', rows: '2', oninput: () => { message.style.height = 'auto'; message.style.height = `${Math.min(160, message.scrollHeight + 2)}px`; }, onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commit(); } } });
    let git = null, marks = new Map();
    const paintTree = () => { const warns = new Map(problems.filter((p) => p.bad).map((p) => [p.path, 'error'])); W.markTree(marks, warns); };
    W.when('tree', paintTree);
    function gotGit(g) {
      git = g; marks = new Map();
      for (const f of g.files || []) { marks.set(f.path.replace(/\/$/, ''), { text: LETTER[f.state], kind: f.state }); const parts = f.path.split('/'); for (let i = 1; i < parts.length; i++) { const dir = parts.slice(0, i).join('/'); if (!marks.has(dir)) marks.set(dir, { text: '•', kind: f.state === 'new' ? 'new' : 'changed' }); } }
      W.sides.git.count(g.files?.length || 0); paintTree();
      sGit.hidden = !g.repo; if (g.repo) sGit.replaceChildren(icon('git-branch'), own(g.branch || 'main'), ...(g.ahead || g.behind ? [own(`${g.ahead ? `↑${g.ahead}` : ''}${g.behind ? ` ↓${g.behind}` : ''}`)] : []));
      if (at.act === 'git') drawGit();
    }
    let gitTimer; const soonGit = (ms = 600) => { clearTimeout(gitTimer); gitTimer = setTimeout(() => api('GET', '/git').then((g) => JSON.stringify(g) !== JSON.stringify(git) && gotGit(g), () => {}), ms); };
    W.when('files', () => soonGit()); W.when('saved', () => soonGit(300)); addEventListener('focus', soonFocus); function soonFocus() { soonGit(200); } W.ends.push(() => { removeEventListener('focus', soonFocus); clearTimeout(gitTimer); });
    const git1 = async (what, body, said) => { try { const r = await api('POST', `/git/${what}`, body || {}); gotGit(r.status); if (said) P.toast(said); return r; } catch (err) { if (/know your name/.test(err.message)) return who(() => git1(what, body, said)); P.oops(err); return null; } };
    const who = (next) => new Promise((done) => {
      const name = h('input.pj-field', { 'aria-label': 'Name', placeholder: 'Name', autocomplete: 'name' }), email = h('input.pj-field', { type: 'email', 'aria-label': 'Email', placeholder: 'Email', autocomplete: 'email' }), wrong = h('p.pj-wrong', { role: 'alert' });
      const go = async () => { try { await api('POST', '/git/who', { name: name.value, email: email.value }); box.close(); done(next()); } catch (err) { wrong.textContent = err.message; } };
      const box = P.dialog('Who is saving?', h('div.pj-ask', null, h('p.pj-about', null, 'Git writes a name and an email address next to every version. They count for this project only. If you share the project, others can see them.'), name, email, wrong, h('div.pj-do', null, h('button.pj-button', { onclick: () => box.close() }, 'Cancel'), h('button.pj-button.is-main', { onclick: go }, 'Save'))), { cls: 'is-small', onclose: () => done(null) }); name.focus();
    });
    async function commit() { await W.saveAll(); const staged = git.files.some((f) => f.staged); if (!git.files.length) return P.toast('There is nothing new to save.'); if (!message.value.trim()) { message.focus(); return P.shake(message); } if (await git1('commit', { message: message.value, all: !staged }, 'Version saved.')) { message.value = ''; message.style.height = ''; } }
    const branchMenu = async (anchor) => { const list = await api('GET', '/git/branches').catch((err) => { P.oops(err); return []; }); P.menu(anchor, [...(Array.isArray(list) ? list : list.branches || []).map((b) => ({ label: b, own: true, icon: 'git-branch', on: b === git.branch, run: async () => { await W.saveAll(); git1('switch', { branch: b }); } })), '-', { label: 'New branch', icon: 'plus', run: () => P.prompt('New branch', { button: 'Create', check: async (b) => gotGit((await api('POST', '/git/switch', { branch: b, create: true })).status) }) }], { find: list.length > 8 ? 'Find a branch' : undefined }); };
    function drawGit() {
      const top = gitBox.scrollTop, one = (ic, name, text, button) => gitBox.replaceChildren(h('div.pw-say', null, icon(ic), h('b', null, name), h('p', null, text), button));
      if (!git) return gitBox.replaceChildren();
      if (!git.here) return one('git-branch', 'Git is not installed', 'It keeps every version of your project. Install it on this computer, then open this again.');
      if (!git.repo) return one('git-branch', 'Keep every version', 'Git remembers each step, so you can always go back.', h('button.pj-button.is-main', { onclick: () => git1('init', {}, 'Ready. Save your first version.') }, 'Start'));
      const row = (f) => { const name = f.path.split('/').pop(), dir = f.path.split('/').slice(0, -1).join('/'); return h('div.pw-change', { role: 'button', tabindex: '0', title: f.path, 'data-own': true, onclick: () => (f.state === 'deleted' ? W.compare(f.path) : f.state === 'new' ? W.open(f.path, { temp: true }) : W.compare(f.path)), onkeydown: (e) => { if (e.key === 'Enter' && e.target === e.currentTarget) e.currentTarget.click(); } }, img(P.fileIcon(name)), h('b', null, name), h('small', null, dir), h('span.pw-change-do', null, act('Undo the changes', 'arrow-counter-clockwise', async (e) => { e.stopPropagation(); const r = await git1('discard', { paths: [f.path] }); if (r) P.toast('Changes undone.', r.undo?.length ? { action: 'Bring back', run: () => api('POST', '/restore', { undo: r.undo }).then(() => soonGit(0), P.oops) } : {}); }), act(f.staged ? 'Leave out' : 'Pick for the next version', f.staged ? 'minus' : 'plus', (e) => { e.stopPropagation(); git1(f.staged ? 'unstage' : 'stage', { paths: [f.path] }); })), h('i', { class: `pw-letter is-${f.state}` }, LETTER[f.state])); };
      const staged = git.files.filter((f) => f.staged), rest = git.files.filter((f) => !f.staged || f.partly), part = (name, list) => (list.length ? [h('h3', null, h('span', null, name), own(list.length)), ...list.map(row)] : []);
      const sync = git.remote ? h('div.pw-sync', null, h('button.pj-button.is-small', { disabled: false, onclick: () => git1('pull', {}, 'Up to date.') }, icon('arrow-down'), 'Get', git.behind ? own(git.behind) : ''), h('button.pj-button.is-small', { onclick: () => git1('push', {}, 'Sent.') }, icon('arrow-up'), 'Send', git.ahead ? own(git.ahead) : '')) : h('button.pw-link', { onclick: async () => { await P.prompt('Connect to GitHub', { label: 'Address', button: 'Connect', about: 'Make an empty repository on GitHub and paste its address here.', check: async (url) => gotGit((await api('POST', '/git/remote', { url })).status) }); } }, icon('link'), 'Connect to GitHub');
      const focused = document.activeElement === message, sel = message.selectionStart;
      gitBox.replaceChildren(h('div.pw-commit', null, message, h('button.pj-button.is-main', { title: key('mod+Enter'), onclick: commit }, icon('check'), staged.length ? 'Save picked files as a version' : 'Save version')), sync, ...part('In the next version', staged), ...part('Changed', rest), ...(git.files.length ? [] : [h('p.pw-calm', null, icon('check-circle'), h('span', null, 'Everything is saved as a version.'))]), ...(git.commits?.length ? [h('h3', null, h('span', null, 'Versions')), h('ol.pw-log', null, git.commits.map((c, i) => h('li', { class: i < git.ahead ? 'is-new' : null }, h('b', { 'data-own': true }, c.title), h('small', { 'data-own': true }, `${c.by}, ${P.ago(c.at)}`))))] : []));
      if (focused) { message.focus(); message.setSelectionRange(sel, sel); } gitBox.scrollTop = top;
    }
    W.addSide('git', { title: 'Git', icon: 'git-branch', keys: 'mod+shift+g', el: gitBox, actions: [act('Branches', 'git-branch', (e) => git?.repo && branchMenu(e.currentTarget)), act('Refresh', 'arrow-clockwise', () => soonGit(0))], show: () => { drawGit(); soonGit(0); } });

    // ── Packages ──
    const pkSearch = h('input', { type: 'search', placeholder: 'Find a package', 'aria-label': 'Find a package', autocomplete: 'off', spellcheck: 'false' }), pkBox = h('div.pw-packs.sb');
    const packages = {
      stale: true, async load() { try { packages.now = await api('GET', '/packages'); packages.stale = false; } catch (err) { pkBox.replaceChildren(h('p.pw-calm', null, err.message)); return; } if (!pkSearch.value.trim()) packages.draw(); },
      draw() {
        const p = packages.now; if (!p) return;
        if (!p.manager) return pkBox.replaceChildren(h('div.pw-say', null, icon('package'), h('p', null, 'This project has no package list yet. Add a package.json or requirements.txt and packages show here.')));
        pkBox.replaceChildren(...(p.items.length && !p.ready ? [h('button.pj-button.is-main.pw-wide', { onclick: () => W.run({ task: 'install' }) }, icon('download-simple'), 'Install packages')] : []), ...p.items.map((x) => h('div.pw-pack', null, h('span', { 'data-own': true }, h('b', null, x.name), h('small', null, x.installed || x.version || '')), x.dev && h('em', null, 'For building'), act('Remove', 'trash', async () => { if (await P.confirm(`Remove ${x.name}?`, 'Code that still uses it stops working.', 'Remove')) packages.change('remove', x.name); }, { class: 'pj-icon pw-row-more' }))), ...(p.items.length ? [] : [h('p.pw-calm', null, 'No packages yet. Search above to add one.')]));
      },
      change: (action, name, dev) => api('POST', '/packages', { action, names: [name], dev }).then((r) => { gotRun(r); then.set(r.task, () => P.toast(action === 'add' ? 'Package added.' : 'Package removed.')); if (!at.panelOn) W.showPanel(true); openView(`run:${r.task}`, false); }, P.oops),
      async search() {
        const q = pkSearch.value.trim(), n = packages.turn = (packages.turn || 0) + 1;
        if (!q) return packages.draw();
        try {
          const list = await api('GET', `/packages/search?q=${enc(q)}`); if (n !== packages.turn) return;
          const have = new Set((packages.now?.items || []).map((x) => x.name));
          pkBox.replaceChildren(...list.map((x) => h('div.pw-pack', null, h('span', { 'data-own': true }, h('b', null, x.name), h('small', null, x.about || x.version || '')), have.has(x.name) ? h('i.ph.ph-check.pj-ok') : act('Add', 'plus', () => { pkSearch.value = ''; packages.draw(); packages.change('add', x.name); }, { class: 'pj-icon is-add' }))), ...(list.length ? [] : [h('p.pw-calm', null, 'Nothing found')]));
        } catch (err) { if (n === packages.turn) pkBox.replaceChildren(h('p.pw-calm', null, err.message)); }
      },
    };
    let pkWait; pkSearch.addEventListener('input', () => { clearTimeout(pkWait); pkWait = setTimeout(packages.search, 300); });
    W.addSide('packages', { title: 'Packages', icon: 'package', el: h('div.pw-search', null, h('div.pw-search-row', null, h('label.pw-input', null, icon('magnifying-glass'), pkSearch)), pkBox), show: () => { if (packages.stale) packages.load(); } });
    W.when('files', (m) => { if (m.paths.some((p) => /^(package\.json|requirements\.txt|go\.mod|Cargo\.toml|Gemfile|composer\.json|pyproject\.toml|deno\.json)$/.test(p))) { packages.stale = true; if (at.act === 'packages') packages.load(); newTasks(); } });

    // ── Top bar ──
    const runB = h('button.pw-run', { onclick: () => (isOn() ? W.stop() : W.run()) }), runMore = h('button.pw-run-more', { title: 'More ways to run', 'aria-label': 'More ways to run', 'aria-haspopup': 'menu', onclick: (e) => runMenu(e.currentTarget) }, icon('caret-down')), runBox = h('span.pw-run-box', null, runB, runMore);
    function drawRun() {
      const on = isOn();
      if (runBox.on === on) return; const first = runBox.on === undefined; runBox.on = on;
      const was = runB.offsetWidth; runBox.classList.toggle('is-on', on); runB.title = tip(on ? 'Stop' : 'Run', on ? 'shift+F5' : 'F5'); runB.replaceChildren(icon(on ? 'stop' : 'play'), h('span', null, on ? 'Stop' : 'Run'));
      if (!first && was) { P.animate(runB, [{ width: `${was}px` }, { width: `${runB.offsetWidth}px` }], 260); P.animate(runB.firstChild, [{ transform: 'scale(.4)' }, { transform: 'none' }], 360); }
    }
    const switcher = h('button.pw-switch', { 'aria-haspopup': 'menu', title: 'Switch project', onclick: async () => {
      const r = await ask('GET', '').catch(P.oops); if (!r) return;
      const me = r.projects.find((x) => x.id === d.id) || { ...d };
      P.menu(switcher, [...r.projects.filter((p) => p.id !== d.id && !p.gone).sort((a, b) => b.opened - a.opened).slice(0, 30).map((p) => ({ label: p.title, own: true, img: P.langIcon(p.lang || 'folder'), run: () => { location.hash = p.id; } })), '-', { label: 'New project', icon: 'plus', run: () => P.newProject() }, { label: 'This project', icon: 'gear-six', run: () => setTimeout(() => P.menu(switcher, P.projectMenu(me, switcher, { done: (p) => { if (p) { d.title = p.title; name(); } } })), 0) }], { find: r.projects.length > 6 ? 'Find a project' : undefined, wide: false });
    } });
    const name = () => { switcher.replaceChildren(img(P.langIcon(d.lang || 'folder'), 18), own(d.title), icon('caret-down')); document.title = d.title; };
    name();
    const toggles = [['files', tip('Files', 'mod+b'), 'sidebar-simple', () => W.showSide(), () => at.sideOn], ['panel', tip('Panel below', 'mod+j'), 'square-half-bottom', () => W.showPanel(), () => at.panelOn], ['view', tip('Preview', 'alt+p'), 'browser', () => W.showView(), () => at.viewOn]].map(([id, t, ic, run, on]) => { const b = act(t, ic, run, { class: `pj-icon is-${id}` }); W.when('lay', () => b.setAttribute('aria-pressed', String(on()))); return b; });
    W.top.append(
      h('div.pw-top-left', null, act('All projects', 'squares-four', () => P.closeProject()), switcher),
      h('button.pw-find', { title: tip('Find a file', 'mod+p'), onclick: () => W.quick() }, icon('magnifying-glass'), h('span', null, 'Find a file or command'), h('kbd', { 'data-own': true }, key('mod+p'))),
      h('div.pw-top-right', null, ...toggles, act('Open in another editor', 'arrow-square-out', (e) => P.menu(e.currentTarget, P.openIn(d, W.group?.now?.path, W.group?.editor?.getPosition()?.lineNumber), { end: true }), { class: 'pj-icon is-openin' }), act('Customize', 'palette', () => P.customize(), { class: 'pj-icon is-look' }), runBox));

    // ── Status bar ──
    const item = (title, run, ...kids) => h('button.pw-item', { title, 'aria-label': title, onclick: run }, kids);
    const sGit = item('Branches', (e) => branchMenu(e.currentTarget)), sBad = item('Problems', () => { if (!at.panelOn) W.showPanel(true); openView('problems'); }), sSaved = h('span.pw-saved'), sPos = item('Go to a line', () => W.quick(':')), sIndent = item('Indent', (e) => { const m = W.group?.doc?.model; if (m) P.menu(e.currentTarget, [['Spaces: 2', 2, true], ['Spaces: 4', 4, true], ['Spaces: 8', 8, true], ['Tabs', 4, false]].map(([label, n, sp]) => ({ label, on: m.getOptions().insertSpaces === sp && (!sp || m.getOptions().tabSize === n), run: () => { m.updateOptions({ tabSize: n, insertSpaces: sp }); drawStatus(); } })), { end: true }); }), sLang = item('Language of this file', (e) => { const m = W.group?.doc?.model; if (m) P.menu(e.currentTarget, monaco.languages.getLanguages().filter((l, i, all) => all.findIndex((x) => x.id === l.id) === i && !l.id.startsWith('freemarker')).map((l) => ({ label: l.aliases?.[0] || l.id, own: true, on: l.id === m.getLanguageId(), run: () => { monaco.editor.setModelLanguage(m, l.id); drawStatus(); } })), { find: 'Find a language', end: true }); }), sHelp = item('Smart help', () => helpMenu()), sGet = item('Install packages', () => W.run({ task: 'install' }), icon('package'), h('span', null, 'Install packages'));
    sGet.classList.add('is-get');
    sGit.hidden = true;
    W.status.append(sGit, sBad, sSaved, h('span.pw-gap'), sGet, sHelp, sPos, sIndent, sLang);
    function drawStatus() {
      const g = W.group, doc = g?.now?.type === 'file' ? g.doc : null, m = doc?.model, pos = m && g.editor?.getPosition();
      for (const x of [sPos, sIndent, sLang]) x.hidden = !m;
      if (m) { const o = m.getOptions(), sel = g.editor.getSelection(), many = sel && !sel.isEmpty() ? m.getValueLengthInRange(sel) : 0; sPos.replaceChildren(own(many ? `${pos.lineNumber}:${pos.column} (${many})` : `${pos?.lineNumber}:${pos?.column}`)); sIndent.replaceChildren(h('span', null, o.insertSpaces ? `Spaces: ${o.tabSize}` : 'Tabs')); sLang.replaceChildren(own(monaco.languages.getLanguages().find((l) => l.id === m.getLanguageId())?.aliases?.[0] || m.getLanguageId())); }
      const state = !doc ? '' : doc.clash ? 'Not saved' : doc.busy ? 'Saving…' : doc.dirty ? (P.prefs.autosave === 'pause' ? 'Saving…' : 'Not saved') : 'Saved'; if (sSaved.textContent !== state) { sSaved.replaceChildren(...(state ? [h('span', null, state)] : [])); sSaved.className = `pw-saved${state === 'Not saved' ? ' is-bad' : ''}`; }
      drawHelp();
    }
    for (const x of ['cursor', 'show', 'dirty', 'saved', 'clash', 'look']) W.when(x, drawStatus);
    W.when('saving', (doc, on) => { doc.busy = on; drawStatus(); });

    /** What can run may have changed. Once the packages are there, smart help reads the project again. */
    const newTasks = () => api('GET', '/tasks').then((t) => { const now = t.ready && !d.tasks.ready; d.tasks = t; drawGet(); if (now) for (const l of links.values()) if (l.for === d.id) l.open(d.id, loadFile, drawHelp); }, () => {});
    const drawGet = () => { sGet.hidden = !d.tasks.manager || d.tasks.ready; };

    // ── Smart help for the language of the open file ──
    let helpers = null;
    const helperFor = (m) => helpers && m && Object.entries(helpers).find(([, v]) => v.of.includes(m.getLanguageId()));
    async function loadFile(uri) { const path = pathOf(uri); if (!path) return false; if (!docs.has(path)) await W.docFor(path); return Boolean(docs.get(path)?.model); }
    function useHelper(m) { const hit = helperFor(m); if (!hit?.[1].here) return; const [lang, v] = hit; let link = links.get(lang); if (!link) links.set(lang, link = new Link(lang, v.of)); if (link.state === 'off' && link.for !== d.id) { link.for = d.id; link.waiting = () => Boolean(d.tasks.manager) && !d.tasks.ready; link.open(d.id, loadFile, drawHelp); } }
    function drawHelp() {
      const hit = helperFor(W.group?.now?.type === 'file' ? W.group.doc?.model : null), link = hit && links.get(hit[0]);
      sHelp.hidden = !hit || (!hit[1].here && !hit[1].can);
      if (sHelp.hidden) return;
      const state = hit[1].busy ? 'busy' : !hit[1].here ? 'get' : link?.state === 'ready' ? 'ready' : link?.state === 'broken' ? 'broken' : 'starting'; sHelp.className = `pw-item is-${state}`; sHelp.replaceChildren(state === 'busy' || state === 'starting' ? h('i.pj-spin') : icon({ ready: 'lightning', broken: 'warning' }[state] || 'download-simple'), h('span', null, { busy: 'Installing…', get: 'Get smart help', ready: 'Smart help', broken: 'Smart help stopped', starting: 'Smart help starts…' }[state]));
    }
    async function helpMenu() {
      const [lang, v] = helperFor(W.group?.doc?.model) || []; if (!v || v.busy) return;
      if (v.here) { P.menu(sHelp, [{ title: 'Completes names, shows mistakes as you type and jumps to where something is made.' }, { label: 'Start it again', icon: 'arrow-clockwise', run: () => { const l = links.get(lang); if (l) { l.fails = 0; l.open(d.id, loadFile, drawHelp); } } }], { end: true }); return; }
      if (!await P.confirm(`Smart help for ${v.name}?`, `It completes names, shows mistakes as you type and jumps to where something is made. About ${v.size} MB, in the dashboard’s own folder.`, 'Install', { danger: false })) return;
      v.busy = true; drawHelp();
      try { helpers = await P.getHelper(lang); P.toast('Smart help is ready.'); } catch (err) { P.oops(err); } delete v.busy; if (P.work === W) { useHelper(W.group?.doc?.model); drawHelp(); }
    }
    W.when('show', (g) => useHelper(g.doc?.model)); W.when('doc', (doc) => useHelper(doc.model));
    const getHelpers = () => ask('GET', '/helpers').then((x) => { helpers = x; for (const doc of docs.values()) useHelper(doc.model); drawStatus(); }, () => {});
    getHelpers();
    W.ends.push(() => { for (const l of links.values()) { l.close(); l.for = null; } });

    // ── Commands ──
    cmd('Run', 'play', 'F5', () => W.run()); cmd('Stop', 'stop', 'shift+F5', () => W.stop()); cmd('Run settings', 'sliders-horizontal', '', runSettings); cmd('Install packages', 'download-simple', '', () => W.run({ task: 'install' }), () => Boolean(d.tasks.manager));
    for (const t of d.tasks.tasks || []) cmd(`Run: ${t.name}`, 'terminal', '', () => W.run({ task: t.id }));
    cmd('Search in all files', 'magnifying-glass', 'mod+shift+f', () => W.openSide('search')); cmd('Git', 'git-branch', 'mod+shift+g', () => W.openSide('git')); cmd('Packages', 'package', '', () => W.openSide('packages'));
    cmd('Terminal', 'terminal-window', 'mod+`', () => { const last = [...terms.keys()].at(-1); if (at.panelOn && shown?.id.startsWith('term:') && shown.el.contains(document.activeElement)) { W.showPanel(false); W.group?.editor?.focus(); } else if (last) { if (!at.panelOn) W.showPanel(true); openView(shown?.id.startsWith('term:') ? shown.id : `term:${last}`); } else W.newTerminal(); }); cmd('New terminal', 'plus', 'mod+shift+`', () => W.newTerminal());
    cmd('Preview', 'browser', 'alt+p', () => W.showView()); cmd('Compare with the last version', 'git-diff', '', () => W.group?.now && W.compare(W.group.now.path)); cmd('Save a version', 'git-commit', '', () => W.openSide('git'));

    // ── Start ──
    for (const r of d.runs || []) gotRun(r);
    drawRun(); drawProblems(); drawGet(); soonGit(0);
    for (const t of at.terms || []) terminal(t);
    openView(views.has(at.view2) ? at.view2 : runs.has('run') ? 'run:run' : 'problems', false);
  };
})();
