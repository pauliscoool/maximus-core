// The number cards on the dashboard (CPU, memory, disk, load, network, graphics) and the window each one opens.
// Loaded by dashboard.html, whose format, bar and chart helpers it uses. The server decides which cards are live
// (server/system-stats.js): a busy one shows every reading, a quiet one its average every 30 seconds.
(() => {
  const $ = (id) => document.getElementById(id);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canHover = matchMedia('(hover: hover)');
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const pct = (v, digits = 0) => `${v.toFixed(digits)}%`;
  const size = (b) => (b >= 1e12 ? `${(b / 1024 ** 4).toFixed(2)} TB` : b >= 1e9 ? fmt(b) : b >= 1e6 ? `${Math.round(b / 1048576)} MB` : `${Math.round(b / 1024)} KB`);
  const speed = (b) => fmtSpeed(Math.round(b));

  /** Swaps a text with a crossfade. The same text again does nothing. A unit after a number is drawn small when asked. */
  function fadeText(el, text, unit = false) {
    if (!el || el.dataset.shown === text) return;
    const before = el.dataset.shown;
    el.dataset.shown = text;
    const next = make('span');
    const m = unit && /^(-?[\d.,]+)\s*([^\d.,\s].*)$/.exec(text);
    if (m) next.append(m[1], make('small', '', m[2])); else next.textContent = text;
    el.classList.add('fade-host');
    const old = el.lastElementChild;
    if (before === undefined || !old || still.matches || document.hidden) return el.replaceChildren(next);
    for (const n of [...el.children]) if (n !== old) n.remove();
    old.setAttribute('aria-hidden', 'true');
    el.append(next);
    old.animate({ opacity: [1, 0] }, { duration: 200, easing: 'ease-out', fill: 'forwards' }).onfinish = () => old.remove();
    next.animate({ opacity: [0, 1] }, { duration: 340, delay: 140, easing: 'ease-out', fill: 'backwards' });
  }

  // ── What each card shows ──
  // value: how its number reads. of: a program's share of it. rest: what the difference with the programs' total is.
  const CARDS = {
    cpu: { card: 'cpu-card', val: 'cpu-val', sub: 'cpu-sub', bar: ['cpu-bar', 'purple'], icon: 'cpu', tint: 'purple', name: 'CPU', list: 'Programs using the processor', value: (v) => pct(v),
      subText: (s) => (s.load ? `${s.coreCount} cores · load ${s.load[0].toFixed(2)}` : `${s.coreCount} cores`), of: (a) => a.cpu, row: (v) => pct(v, 1), total: (s) => s.cards.cpu.value, pid: 1, rest: 'Short-lived programs and the system itself' },
    mem: { card: 'mem-card', val: 'mem-val', sub: 'mem-sub', bar: ['mem-bar', 'blue'], icon: 'memory', tint: 'blue', name: 'Memory', list: 'Programs using memory', value: (v) => pct(v),
      subText: (s) => `${fmt(s.mem.used)} / ${fmt(s.mem.total)}`, of: (a) => a.mem, row: size, total: (s) => s.mem.used, pid: 2, rest: 'Memory programs share, and the system itself' },
    disk: { card: 'disk-card', val: 'disk-val', sub: 'disk-sub', bar: ['disk-bar', 'green'], icon: 'hard-drives', tint: 'green', name: 'Disk', list: 'Programs using the disk', chart: 'Reading and writing', value: (v) => pct(v),
      subText: (s) => `${fmt(s.drives[0].used)} used · ${fmt(s.drives[0].avail)} free`, of: (a) => a.r + a.w, row: speed, total: (s) => s.io.read + s.io.write, pid: [4, 5], rest: 'Docker, other users and the system itself' },
    load: { card: 'load-card', val: 'load-val', sub: 'load-sub', icon: 'gauge', tint: 'orange', name: 'Load average', list: 'Programs keeping the computer busy', value: (v) => v.toFixed(2),
      subText: (s) => `5m ${s.load[1].toFixed(2)} · 15m ${s.load[2].toFixed(2)}`, of: (a) => a.load, row: (v) => v.toFixed(2), pid: 3 },
    netrx: { card: 'net-rx-card', val: 'net-rx-val', icon: 'arrow-down', tint: 'cyan', name: 'Download', word: 'Download speed', list: 'Programs downloading', value: speed, of: (a) => a.rx, row: speed, total: (s) => s.net.rx, pid: 6, rest: 'Docker, the system, and traffic no program is named for' },
    nettx: { card: 'net-tx-card', val: 'net-tx-val', icon: 'arrow-up', tint: 'cyan', name: 'Upload', word: 'Upload speed', list: 'Programs uploading', value: speed, of: (a) => a.tx, row: speed, total: (s) => s.net.tx, pid: 7, rest: 'Docker, the system, and traffic no program is named for' },
    gpu: { card: 'gpu-card', val: 'gpu-util', sub: 'gpu-sub', bar: ['gpu-bar', 'yellow'], icon: 'graphics-card', tint: 'yellow', name: 'Graphics card', list: 'Programs using the graphics card', value: (v) => pct(v),
      subText: (s) => gpuLine(s), of: (a) => a.g, row: (v) => pct(v), pid: 8 },
    vram: { card: 'vram-card', val: 'vram-util', sub: 'vram-sub', bar: ['vram-bar', 'purple'], icon: 'memory', tint: 'purple', name: 'Graphics memory', list: 'Programs using graphics memory', value: (v) => pct(v),
      subText: (s) => `${size(s.gpu.memUsed)} / ${size(s.gpu.memTotal)}`, of: (a) => a.v, row: size, total: (s) => s.gpu.memUsed, pid: 9, rest: 'Not named by the graphics card' },
  };
  const gpuLine = (s) => s.gpu.name + (s.gpu.temp == null ? '' : ` · ${s.gpu.temp}°C`);

  // ── What the owner chose on the settings page. The last answer is kept here, so a hidden card never flashes by. ──
  const KEPT = 'maximus_dashboard_choices';
  let choices = { hide: [], range: 60 };
  let chosen = '';
  function choose(next) {
    const text = JSON.stringify(next);
    if (!next || text === chosen) return;
    chosen = text;
    choices = next;
    try { localStorage.setItem(KEPT, text); } catch {}
    for (const [key, d] of Object.entries(CARDS)) $(d.card)?.classList.toggle('not-chosen', next.hide.includes(key));
    document.querySelector(`.hist-btn[data-key="${next.graph}"]:not(.active)`)?.click();
    window.setHistoryRange?.(next.range);
  }
  try { choose(JSON.parse(localStorage.getItem(KEPT))); } catch {}

  // ── The cards ──
  let stats = null;
  let timer = 0;
  let busy = null;
  const clocks = {}; // the time each card's graph has reached: it runs while live and moves in steps while quiet

  function clock(key) {
    const now = Date.now(), c = clocks[key];
    if (!c) return now;
    const target = c.live ? now : c.at;
    if (c.time === undefined || still.matches || Math.abs(target - c.time) > 120000) c.time = target;
    else c.time += (target - c.time) * 0.1;
    if (Math.abs(target - c.time) < 40) c.time = target;
    return c.time;
  }

  function show(key, s) {
    const d = CARDS[key], c = s.cards[key];
    const el = $(d.card);
    const present = Boolean(c || (key === 'gpu' && s.gpu));
    if (key === 'gpu' || key === 'vram') el.classList.toggle('visible', present); else el.hidden = !present;
    if (!present) return;
    const state = clocks[key] ||= {};
    state.live = Boolean(c?.live);
    el.classList.toggle('is-live', state.live);
    if (state.seen === (c ? c.at : 0)) return;
    state.seen = c ? c.at : 0;
    state.at = Date.now();
    fadeText($(d.val), c ? d.value(c.value) : '—', true);
    if (d.sub) fadeText($(d.sub), c ? d.subText(s) : `${gpuLine(s)} · usage not reported`);
    if (!c) return;
    if (d.bar) setBar($(d.bar[0]), Math.min(100, c.value), d.bar[1]);
    if (d.bar && key !== 'vram') setCardAlert(d.card, Math.round(c.value));
  }

  async function refresh() {
    if (updatesFrozen || document.hidden) return;
    busy ||= dashFetch('/api/metrics/now', { timeout: 8000 }).finally(() => { busy = null; });
    const s = await busy;
    if (!s?.cards) return;
    stats = s;
    choose(s.choices);
    lastCores = s.coreCount || lastCores;
    for (const key of Object.keys(CARDS)) show(key, s);
    if (open) fillTop();
  }
  async function loop() {
    clearTimeout(timer);
    try { await refresh(); } catch {}
    timer = setTimeout(loop, stats?.everyMs || 2500);
  }

  /** The five busiest programs, beside the chart. */
  function showTop(programs) {
    const body = $('proc-tbody');
    while (body.rows.length > programs.length) body.lastElementChild.remove();
    programs.forEach((p, i) => {
      let row = body.rows[i];
      if (!row) { row = body.insertRow(); for (let n = 0; n < 3; n++) row.insertCell().append(make('div')); row.cells[0].firstChild.dataset.own = ''; }
      row.cells[0].title = p.hint ? `${p.name} (${p.hint})` : p.name;
      [p.hint ? p.hint.split('/').slice(-2).join('/') : p.name, p.cpu.toFixed(1), p.mem.toFixed(1)].forEach((t, n) => fadeText(row.cells[n].firstChild, t));
    });
  }

  // ── The window behind a card ──
  const JUMP = (() => { // a springy curve: goes a little too far, then settles
    const points = Array.from({ length: 41 }, (_, i) => { const t = i / 40; return i === 40 ? 1 : +(1 - Math.exp(-6 * t) * Math.cos(9.5 * t)).toFixed(4); });
    const curve = `linear(${points.join(',')})`;
    return CSS.supports('transition-timing-function', curve) ? curve : 'cubic-bezier(.2,1.35,.35,1)';
  })();
  let open = null; // { key, box, view, programs, rows, order }
  let appsTimer = 0;

  function fact(host, label) {
    const box = make('div', 'sd-fact'), name = make('span', '', label), b = make('b');
    const word = Object.values(CARDS).find((c) => c.name === label)?.word;
    if (word) name.dataset.word = word;
    box.append(name, b); host.append(box);
    return b;
  }
  const FACTS = {
    cpu: [['Cores in use', (s) => `${(s.cards.cpu.value / 100 * s.coreCount).toFixed(1)} / ${s.coreCount}`], ['Load average', (s) => (s.load ? s.load[0].toFixed(2) : '—')]],
    mem: [['Used', (s) => fmt(s.mem.used)], ['Available', (s) => fmt(s.mem.total - s.mem.used)], ['Files kept ready', (s) => fmt(s.mem.cached), (s) => s.mem.cached], ['Swap on disk', (s) => `${fmt(s.swap.used)} / ${fmt(s.swap.total)}`, (s) => s.swap.total]],
    disk: [['Reading', (s) => speed(s.io.read)], ['Writing', (s) => speed(s.io.write)]],
    load: [['1 minute', (s) => s.load[0].toFixed(2)], ['5 minutes', (s) => s.load[1].toFixed(2)], ['15 minutes', (s) => s.load[2].toFixed(2)], ['Cores', (s) => String(s.coreCount)]],
    netrx: [['Download', (s) => speed(s.cards.netrx.value)], ['Upload', (s) => speed(s.cards.nettx.value)], ['Cable speed', (s) => `${s.net.link / 125e6} Gbit/s`, (s) => s.net.link]],
    gpu: [['Usage', (s) => (s.cards.gpu ? pct(s.cards.gpu.value) : '—')], ['Temperature', (s) => `${s.gpu.temp}°C`, (s) => s.gpu.temp != null], ['Memory', (s) => `${size(s.gpu.memUsed)} / ${size(s.gpu.memTotal)}`, (s) => s.gpu.memTotal]],
  };
  FACTS.nettx = FACTS.netrx;
  FACTS.vram = FACTS.gpu;
  const about = (key, s) => (key === 'cpu' ? $('info-cpu').textContent.replace('—', '') : key === 'gpu' || key === 'vram' ? s.gpu.name : '') || '';

  function build(key) {
    const d = CARDS[key];
    const box = make('dialog', 'sd');
    box.setAttribute('aria-labelledby', 'sd-title');
    box.innerHTML = `<div class="sd-in">
      <header class="sd-head"><span class="metric-icon ${d.tint}"><i class="ph ph-${d.icon}" aria-hidden="true"></i></span>
        <div class="sd-name"><h2 id="sd-title"></h2><p></p></div><div class="sd-value"></div>
        <button type="button" class="sd-x" aria-label="Close"><i class="ph ph-x" aria-hidden="true"></i></button></header>
      <div class="sd-body"><div class="sd-facts"></div><div class="sd-extra"></div>
        <section class="sd-chart"><div class="sd-row-head"><h3></h3><div class="sd-ranges" role="group" aria-label="History range"><i class="sd-pill" aria-hidden="true"></i>
          <button type="button" data-min="10">10 min</button><button type="button" data-min="30">30 min</button><button type="button" data-min="60">1 hour</button></div></div>
          <div class="sd-canvas"><canvas></canvas><div class="sd-tip"></div></div>
          <div class="sd-stats"><div><span>Now</span><b></b></div><div><span>Average</span><b></b></div><div><span>Peak</span><b></b></div><div><span>Lowest</span><b></b></div></div></section>
        <section class="sd-programs"><div class="sd-find"><h3></h3><label><i class="ph ph-magnifying-glass" aria-hidden="true"></i><input type="search" placeholder="Search programs" aria-label="Search programs" autocomplete="off" spellcheck="false"></label></div>
          <ul class="sd-list"></ul><p class="sd-say" role="status"></p></section></div></div>`;
    const q = (sel) => box.querySelector(sel);
    q('h2').textContent = d.name;
    if (d.word) q('h2').dataset.word = d.word; // other languages: the noun, not "download this"
    q('.sd-chart h3').textContent = d.chart || 'History';
    q('.sd-programs h3').textContent = d.list;
    const b = [...box.querySelectorAll('.sd-stats b')];
    const view = { canvas: q('canvas'), key, range: choices.range * 60000, hoverX: null, morph: null, tip: q('.sd-tip'), stats: { now: b[0], avg: b[1], peak: b[2], min: b[3] } };
    q('.sd-ranges').addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      histRangeTo(view, t.dataset.min * 60000);
      markRange();
      drawHistoryChart(view);
    });
    const markRange = () => {
      for (const n of box.querySelectorAll('.sd-ranges button')) {
        const on = n.dataset.min * 60000 === view.range;
        n.setAttribute('aria-pressed', String(on));
        if (on) Object.assign(q('.sd-pill').style, { width: `${n.offsetWidth}px`, transform: `translateX(${n.offsetLeft}px)` });
      }
    };
    view.canvas.addEventListener('pointermove', (e) => { view.hoverX = e.clientX - view.canvas.getBoundingClientRect().left; drawHistoryChart(view); });
    view.canvas.addEventListener('pointerleave', () => { view.hoverX = null; drawHistoryChart(view); });
    q('.sd-list').addEventListener('pointermove', () => { if (open) open.pointedAt = Date.now(); });
    q('.sd-x').addEventListener('click', close);
    box.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    box.addEventListener('pointerdown', (e) => { if (e.target === box) close(); });
    q('input').addEventListener('input', () => fillList(true));
    q('input').addEventListener('keydown', (e) => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.target.value = ''; fillList(true); } });
    return { key, box, view, programs: null, rows: new Map(), pointedAt: 0, q, markRange };
  }

  function fillTop() {
    const { key, q } = open, d = CARDS[key], s = stats, c = s.cards[key];
    if (open.at !== undefined && open.at === (c ? c.at : s.t)) return;
    open.at = c ? c.at : s.t;
    fadeText(q('.sd-value'), c ? d.value(c.value) : '—', true);
    open.box.classList.toggle('is-live', Boolean(c?.live));
    const p = q('.sd-name p');
    if (!p.textContent) p.textContent = about(key, s);
    const note = key === 'gpu' && !c ? 'This graphics card does not report how busy it is.' : key === 'load' ? 'At the number of cores, every core is busy. Above it, programs wait their turn.' : '';
    if (note && !open.told) { open.told = true; q('.sd-extra').append(make('p', 'sd-note', note)); }
    open.facts ||= FACTS[key].filter((f) => !f[2] || f[2](s)).map((f) => [fact(q('.sd-facts'), f[0]), f[1]]);
    for (const [el, text] of open.facts) fadeText(el, text(s));
    const extra = q('.sd-extra');
    if (key === 'cpu' && s.cores.length) {
      if (!open.bars) {
        const host = make('div', 'sd-cores');
        host.setAttribute('role', 'img');
        host.setAttribute('aria-label', 'How busy each core is');
        open.bars = s.cores.map((_, i) => { const n = make('div'), f = make('i'); n.append(f, make('span', '', String(i + 1))); host.append(n); return f; });
        extra.append(host);
      }
      s.cores.forEach((v, i) => { if (open.bars[i]) { open.bars[i].style.height = `${Math.max(3, v)}%`; open.bars[i].parentElement.title = pct(v); } });
    }
    if (key === 'disk') {
      open.bars ||= s.drives.map((v) => {
        const n = make('div', 'sd-drive'), name = make('span', '', v.mount), text = make('b'), track = make('div', 'bar-track big'), fill = make('div', 'bar-fill green');
        name.dataset.own = '';
        track.append(fill); n.append(name, text, track); extra.append(n);
        return { fill, text };
      });
      s.drives.forEach((v, i) => { if (!open.bars[i]) return; const used = v.used / v.size * 100; setBar(open.bars[i].fill, used, 'green'); fadeText(open.bars[i].text, `${pct(used)} · ${size(v.avail)} free`); });
    }
  }

  // One row per program, busiest first. Rows glide to their new place, but not while the mouse is choosing one.
  function row(id) {
    const li = make('li'), b = make('button', 'sd-app'), fill = make('i', 'sd-fill'), name = make('span', 'sd-app-name'), n = make('b'), h = make('small'), other = make('span', 'sd-other'), v = make('span', 'sd-app-value');
    b.type = 'button';
    b.setAttribute('aria-expanded', 'false');
    name.append(n, h); b.append(fill, name, other, v); li.append(b);
    const r = { id, li, b, fill, n, h, other, v, open: false };
    b.addEventListener('click', () => { if (!r.app.p.length) return; r.open = !r.open; b.setAttribute('aria-expanded', String(r.open)); fillRow(r, true); });
    return r;
  }
  function fillRow(r, moved) {
    const { key } = open, d = CARDS[key], a = r.app;
    if (r.shown !== a.c) { r.shown = a.c; r.n.textContent = a.n; if (a.p.length) r.n.dataset.own = ''; }
    const info = a.h || (a.c > 1 ? '' : a.u);
    if (r.h.textContent !== info) { r.h.textContent = info; if (a.p.length) r.h.dataset.own = ''; }
    fadeText(r.v, d.row(r.value));
    fadeText(r.other, a.p.length ? (key === 'cpu' || key === 'load' ? size(a.mem) : `CPU ${pct(a.cpu, 1)}`) : '');
    r.fill.style.transform = `scaleX(${open.most ? Math.min(1, r.value / open.most) : 0})`;
    r.li.classList.toggle('idle', r.value < (key === 'mem' || key === 'vram' ? 1 : 0.01));
    if (!r.count && a.c > 1) { r.count = make('em'); r.n.after(r.count); }
    if (r.count) { r.count.hidden = a.c < 2; fadeText(r.count, `×${a.c}`); }
    if (r.open) {
      if (!r.pids) { r.pids = make('ul', 'sd-pids'); r.li.append(r.pids); }
      const value = (p) => (Array.isArray(d.pid) ? d.pid.reduce((m, i) => m + p[i], 0) : p[d.pid]);
      const list = [...a.p].sort((x, y) => value(y) - value(x));
      while (r.pids.children.length > list.length) r.pids.lastElementChild.remove();
      list.forEach((p, i) => {
        let li = r.pids.children[i];
        if (!li) { li = make('li'); li.append(make('span'), make('b')); r.pids.append(li); }
        fadeText(li.firstChild, `Process ${p[0]}`);
        fadeText(li.lastChild, d.row(value(p)));
      });
      if (a.c > a.p.length) { const more = `and ${a.c - a.p.length} smaller ones`; if (!r.more) { r.more = make('p', 'sd-more'); r.li.append(r.more); } fadeText(r.more, more); }
    }
    if (moved && r.pids && !still.matches) {
      const full = r.pids.scrollHeight;
      if (r.open) r.pids.hidden = false;
      if (r.more) r.more.hidden = !r.open;
      const height = r.pids.scrollHeight || full;
      const run = r.pids.animate({ height: r.open ? ['0px', `${height}px`] : [`${full}px`, '0px'], opacity: r.open ? [0, 1] : [1, 0] }, { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
      run.onfinish = () => { r.pids.hidden = !r.open; };
    } else if (r.pids) { r.pids.hidden = !r.open; if (r.more) r.more.hidden = !r.open; }
  }

  function fillList(searched) {
    if (!open?.programs) return;
    const { key, q, rows } = open, d = CARDS[key], list = q('.sd-list'), say = q('.sd-say');
    const words = q('input').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const programs = open.programs.map((a) => ({ a, id: `${a.n}\n${a.h}`, value: d.of(a) }));
    const known = programs.reduce((m, p) => m + p.value, 0);
    // Nothing named at all: this system or card does not tell, which is not the same as nothing in use.
    const silent = !known && (key === 'gpu' || key === 'vram' ? 'This graphics card does not say which programs use it.' : (key === 'netrx' || key === 'nettx') && stats.platform !== 'linux' ? 'This system does not say which program uses the network.' : '');
    const rest = d.total && !silent ? d.total(stats) - known : 0;
    if (rest > d.total?.(stats) * 0.03 && rest > 0.05) programs.push({ a: { n: 'Everything else', h: d.rest, u: '', c: 1, cpu: 0, mem: 0, p: [] }, id: '*', value: rest });
    open.most = Math.max(...programs.map((p) => p.value), 0);
    const speeds = !['cpu', 'mem', 'load'].includes(key);
    const found = silent ? [] : programs.filter((p) => (words.length || !speeds || p.value > 0) && words.every((w) => `${p.a.n} ${p.a.h} ${p.a.u}`.toLowerCase().includes(w)));
    const old = new Map([...rows].filter(([, r]) => r.li.isConnected).map(([id, r]) => [id, r.li.offsetTop]));
    const hold = !searched && old.size && Date.now() - open.pointedAt < 3000;
    found.sort((x, y) => (hold ? (old.get(x.id) ?? 1e9) - (old.get(y.id) ?? 1e9) : y.value - x.value) || y.value - x.value || y.a.mem - x.a.mem || x.id.localeCompare(y.id));
    const here = list.contains(document.activeElement) && document.activeElement;
    const nodes = found.map((p) => { let r = rows.get(p.id); if (!r) rows.set(p.id, r = row(p.id)); r.app = p.a; r.value = p.value; fillRow(r); return r.li; });
    if (nodes.some((n, i) => list.children[i] !== n) || list.children.length !== nodes.length) list.replaceChildren(...nodes);
    if (here && here !== document.activeElement) here.focus({ preventScroll: true });
    for (const id of rows.keys()) if (!programs.some((p) => p.id === id)) rows.delete(id);
    say.textContent = silent || (found.length ? '' : words.length ? 'No program matches your search.' : 'No program is using it right now.');
    q('.sd-find label').hidden = Boolean(silent);
    if (still.matches || !old.size) return;
    const top = q('.sd-body').scrollTop - list.offsetTop - 200, bottom = top + q('.sd-body').clientHeight + 400;
    for (const p of found) {
      const li = rows.get(p.id).li, now = li.offsetTop, was = old.get(p.id);
      if (now < top || now > bottom + 200) continue;
      if (was === undefined) li.animate({ opacity: [0, 1] }, { duration: 300 });
      else if (was !== now) li.animate({ transform: [`translateY(${Math.max(-260, Math.min(260, was - now))}px)`, 'none'] }, { duration: 460, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
  }

  async function loadPrograms() {
    clearTimeout(appsTimer);
    const mine = open;
    if (!mine) return;
    try {
      if (!document.hidden) {
        const { apps } = await dashFetch(`/api/metrics/apps?for=${mine.key}`, { timeout: 15000 });
        if (open !== mine) return;
        mine.programs = apps;
        mine.box.classList.remove('loading');
        fillList();
      }
    } catch { if (open === mine && !mine.programs) mine.q('.sd-say').textContent = 'Could not read the programs. Trying again…'; }
    if (open === mine) appsTimer = setTimeout(loadPrograms, stats?.cards[mine.key]?.live || !mine.programs ? 2500 : 10000);
  }

  function fromCard(box, key) {
    const a = $(CARDS[key].card).getBoundingClientRect(), b = box.getBoundingClientRect();
    return `translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${Math.max(0.2, a.width / b.width)})`;
  }
  function show_(key) {
    if (open || !stats) return;
    open = build(key);
    const { box, q } = open;
    box.classList.add('loading');
    document.body.append(box);
    box.showModal();
    open.markRange();
    fillTop();
    drawHistoryChart(open.view);
    if (canHover.matches) q('input').focus({ preventScroll: true }); else q('.sd-x').focus({ preventScroll: true });
    requestAnimationFrame(() => box.classList.add('in'));
    if (still.matches) box.animate({ opacity: [0, 1] }, { duration: 150 });
    else {
      box.animate({ transform: [fromCard(box, key), 'none'] }, { duration: 760, easing: JUMP });
      box.animate({ opacity: [0, 1] }, { duration: 200, easing: 'ease-out' });
    }
    loadPrograms();
  }
  function close() {
    if (!open) return;
    const { box, key } = open;
    open = null;
    clearTimeout(appsTimer);
    box.classList.remove('in');
    const done = () => { box.close(); box.remove(); $(CARDS[key].card).focus({ preventScroll: true }); };
    if (still.matches) return void (box.animate({ opacity: [1, 0] }, { duration: 120, fill: 'forwards' }).onfinish = done);
    box.animate({ opacity: [1, 1, 0], offset: [0, 0.55, 1] }, { duration: 380, fill: 'forwards' });
    box.animate([{ transform: 'none', easing: 'ease-out' }, { transform: 'scale(1.025)', offset: 0.24, easing: 'cubic-bezier(.55,0,.75,.3)' }, { transform: fromCard(box, key) }], { duration: 380, fill: 'forwards' }).onfinish = done;
  }

  for (const [key, d] of Object.entries(CARDS)) {
    const el = $(d.card);
    if (!el) continue;
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-haspopup', 'dialog');
    el.setAttribute('aria-label', `${d.name}: open details`);
    const dot = make('i', 'metric-dot');
    dot.title = 'Green: busy, updates live. Grey: quiet, updates every 30 seconds.';
    el.querySelector('.metric-header').append(dot);
    el.addEventListener('click', () => show_(key));
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show_(key); } });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loop(); });
  loop();

  /** What a card shows now, for the "Now" under its graph. The disk card shows how full it is, its graph how busy. */
  const now = (key) => (key === 'disk' ? stats && stats.io.read + stats.io.write : stats?.cards[key]?.value);
  window.SystemCards = { refresh, clock, now, fadeText, showTop, draw: () => { if (open) drawHistoryChart(open.view); }, open: show_, close };
})();
