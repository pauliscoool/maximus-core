// The settings page: its tabs, and the Dashboard tab, whose widgets show each choice the way the dashboard will.
// Every choice there is saved the moment it is made. The other tabs are in settings.html and saved by settings.js.
(() => {
  const main = document.querySelector('main');
  // key, icon, name, word for other languages, its name in the history, how its number reads
  const pct = (v) => `${Math.round(v)}%`, load = (v) => v.toFixed(2);
  const speed = (b) => (b >= 1e6 ? `${(b / 1048576).toFixed(1)} MB/s` : `${Math.round(b / 1024)} KB/s`);
  const CARDS = [['cpu', 'cpu', 'CPU', '', 'c', pct], ['mem', 'memory', 'Memory', '', 'm', pct], ['disk', 'hard-drives', 'Disk', '', '', pct], ['load', 'gauge', 'Load average', '', 'l', load],
    ['netrx', 'arrow-down', 'Download', 'Download speed', 'rx', speed], ['nettx', 'arrow-up', 'Upload', 'Upload speed', 'tx', speed], ['gpu', 'graphics-card', 'Graphics card', '', 'g', pct], ['vram', 'memory', 'Graphics memory', '', 'v', pct]];
  const GRAPHS = ['cpu', 'mem', 'netrx', 'nettx', 'load'].map((key) => CARDS.find((c) => c[0] === key));
  const SPEEDS = [[0, 'Always live', 'Every number moves, every 2.5 seconds.', 4], [15, 'When busy', 'Busy cards move, calm ones rest. Recommended.', 2], [50, 'Calm', 'A card only moves when it works really hard.', 0]];
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  main.insertAdjacentHTML('afterbegin', `
    <nav class="ds-tabs" role="tablist" aria-label="Settings"><i class="ds-pill" aria-hidden="true"></i>
      <button type="button" role="tab" data-to="dashboard">Dashboard</button><button type="button" role="tab" data-to="chat">AI Chat</button><button type="button" role="tab" data-to="system">System</button></nav>
    <section data-tab="dashboard" id="cards"><h2><i class="ph ph-squares-four" aria-hidden="true"></i>Your cards</h2>
      <p class="ds-say">These are your real numbers. Press a card to hide it on the dashboard, press again to bring it back.</p>
      <div class="ds-cards"></div></section>
    <section data-tab="dashboard" id="graph"><h2><i class="ph ph-chart-line-up" aria-hidden="true"></i>Your graph</h2>
      <p class="ds-say">Pick what the dashboard opens with.</p>
      <div class="ds-row"><div class="ds-seg" id="ds-graph" role="group" aria-label="Start with"></div><div class="ds-seg" id="ds-range" role="group" aria-label="Time shown"></div></div>
      <div class="ds-plot" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="ds-area"/><path class="ds-line"/></svg></div>
      <div class="ds-facts"><div><span>Now</span><b></b></div><div><span>Average</span><b></b></div><div><span>Peak</span><b></b></div></div></section>
    <section data-tab="dashboard" id="live"><h2><i class="ph ph-pulse" aria-hidden="true"></i>How fast numbers move</h2>
      <p class="ds-say">Green means live.</p><div class="ds-speeds" role="group" aria-label="How fast numbers move"></div></section>
    <section data-tab="dashboard" id="menu"><h2><i class="ph ph-star" aria-hidden="true"></i>Favorites</h2>
      <p class="ds-say">They stay at the top of the menu, on this device.</p>
      <div class="ds-favorites"></div>
      <button type="button" class="secondary-btn ds-reset">Put the menu back in its first order</button></section>
    <section data-tab="dashboard" id="terminal"><h2><i class="ph ph-terminal-window" aria-hidden="true"></i>Terminal text</h2>
      <p class="ds-say">Drag to change the size, on this device.</p>
      <pre class="ds-term" aria-hidden="true"><i>$</i> uptime\n up 12 days, 3 users\n<i>$</i> ls\n Documents  Music  Videos\n<i>$</i> <b></b></pre>
      <div class="slider-row"><input type="range" id="ds-term" min="8" max="32" step="1" aria-label="Text size" /><span id="ds-term-val" class="slider-val"></span></div>
      <p class="ds-say">Open terminals change after a reload.</p></section>
    <section data-tab="dashboard" id="scroll"><h2><i class="ph ph-arrows-down-up" aria-hidden="true"></i>Scrollbar</h2>
      <p class="ds-say">For pages, terminals and long lists, on this computer. Point at a bar to see it move. Phones keep their own.</p>
      <div class="ds-thicks" role="group" aria-label="Thickness"></div>
      <div class="ds-row"><div class="ds-seg" id="ds-color" role="group" aria-label="Colour"></div><div class="ds-seg" id="ds-motion" role="group" aria-label="When you point at it"></div></div>
      <div class="sb ds-try" tabindex="0" aria-label="Try it"><p>Point at the bar on the right, then drag it.</p><p>Line 2</p><p>Line 3</p><p>Line 4</p><p>Line 5</p><p>Line 6</p><p>Line 7</p><p>Line 8</p><p>Line 9</p><p>Line 10</p><p>Line 11</p><p>Line 12</p></div></section>
    <section data-tab="dashboard" id="panel"><h2><i class="ph ph-sidebar-simple" aria-hidden="true"></i>Left side panel</h2>
      <p class="ds-say">Try it: press the logo to close the panel. The three lines open it again.</p>
      <div class="ds-mini"><div class="ds-mini-side"><button type="button" title="Close left side panel" aria-label="Close left side panel"><i class="ph ph-app-window" aria-hidden="true"></i><u></u></button><u></u><u></u><u></u></div>
        <div class="ds-mini-page"><button type="button" title="Open left side panel" aria-label="Open left side panel"><i class="ph ph-list" aria-hidden="true"></i></button><div><u></u><u></u><u></u><u></u></div></div></div></section>
    <section data-tab="dashboard" id="projects"><h2><i class="ph ph-code" aria-hidden="true"></i>Projects</h2>
      <p class="ds-say">Colours, font, motion and saving for the code editor. You see each choice before you pick it.</p>
      <a class="secondary-btn" href="/projects#look">Customize the editor</a></section>
    <section data-tab="dashboard" id="video" hidden><h2><i class="ph ph-film-strip" aria-hidden="true"></i>Video</h2>
      <p class="ds-say">For videos on the Files page. A change counts from the next video you open.</p>
      <div class="ds-video">
        <div class="field"><label>Start with</label><div class="ds-seg" id="ds-start" role="group" aria-label="Start with"></div></div>
        <div class="field"><label>Highest quality for Auto</label><div class="ds-seg" id="ds-most" role="group" aria-label="Highest quality for Auto"></div></div>
        <div class="field toggle-field"><div><label for="ds-saver">Data saver</label><span class="hint">480p at most, and less is loaded ahead.</span></div><label class="toggle"><input type="checkbox" id="ds-saver"><span class="track"></span></label></div>
        <div class="field toggle-field" id="ds-card"><div><label for="ds-hardware">Use the graphics card</label><span class="hint">Converts video with less work for the processor.</span></div><label class="toggle"><input type="checkbox" id="ds-hardware"><span class="track"></span></label></div>
      </div>
      <p class="ds-say ds-helper" role="status"></p><button type="button" class="secondary-btn ds-helper-btn" hidden></button></section>
    <section data-tab="system" id="cleaning" hidden><h2><i class="ph ph-broom" aria-hidden="true"></i>Clean by itself</h2>
      <p class="ds-say">Removes leftovers that programs do not need, never your own files.</p>
      <div class="ds-speeds" role="group" aria-label="Clean by itself"></div>
      <p class="ds-say ds-clean-now"></p><a class="secondary-btn" href="/optimize">Choose what and when</a></section>`);
  const $ = (sel) => main.querySelector(sel);

  /** Moves the pill of a row of buttons behind the chosen one. */
  function glide(row, button, animate) {
    const pill = row.querySelector('.ds-pill');
    if (!animate) pill.style.transition = 'none';
    Object.assign(pill.style, { width: `${button.offsetWidth}px`, transform: `translateX(${button.offsetLeft}px)` });
    if (!animate) { void pill.offsetWidth; pill.style.transition = ''; }
  }

  // ── Tabs: each one gets a box of its own, so it can lay its widgets out by itself ──
  const tabs = [...main.querySelectorAll('.ds-tabs button')], save = document.getElementById('save-btn');
  const boxes = Object.fromEntries(tabs.map((b) => [b.dataset.to, Object.assign(document.createElement('div'), { className: `ds-tab ds-tab-${b.dataset.to}` })]));
  for (const s of main.querySelectorAll(':scope > section')) boxes[s.dataset.tab || 'chat'].append(s);
  main.append(...Object.values(boxes));
  let tab = 'dashboard';
  function show(name, animate = true) {
    tab = name;
    for (const b of tabs) {
      const on = b.dataset.to === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on) glide($('.ds-tabs'), b, animate);
      boxes[b.dataset.to].hidden = !on;
    }
    save.hidden = name !== 'chat'; // the other tabs save by themselves
  }
  /** #updates opens the tab that section is on, #chat opens a tab. */
  function fromAddress(animate) {
    const id = location.hash.slice(1), at = id && main.querySelector(`.ds-tab > section [id="${CSS.escape(id)}"], .ds-tab > section[id="${CSS.escape(id)}"]`), section = at && at.closest('.ds-tab > section');
    show(section ? section.dataset.tab || 'chat' : boxes[id] ? id : 'dashboard', animate);
    if (!at) return;
    const field = section === at ? null : at.closest('.field') || at;
    const go = () => (field ? field.scrollIntoView({ block: 'center' }) : section.scrollIntoView());
    go();
    // the browser's own jump to #… can come later and leave a field above the screen, so go there once more
    if (document.readyState !== 'complete') addEventListener('load', () => setTimeout(go), { once: true });
    if (field) {
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) field.animate([{ backgroundColor: 'rgba(128,128,128,.3)' }, { backgroundColor: 'transparent' }], { duration: 1400 });
    }
  }
  $('.ds-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    history.replaceState(history.state, '', `#${b.dataset.to}`);
    show(b.dataset.to);
    scrollTo(0, 0);
  });
  $('.ds-tabs').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = tabs[(tabs.indexOf(document.activeElement) + step + tabs.length) % tabs.length];
    next.focus();
    next.click();
  });
  addEventListener('hashchange', () => fromAddress(true));
  new ResizeObserver(() => show(tab, false)).observe(tabs[0]); // window, fonts, language
  fromAddress(false);

  // ── Clean by itself: the schedule of the Optimize page ──
  const CLEAN = [['off', 'Off', 'Only when you press the button.'], ['day', 'Every day', 'For a computer with a small disk.'], ['week', 'Every week', 'Right for most computers.'], ['month', 'Every month', 'For a computer with plenty of room.']];
  async function cleaning(body) {
    const res = await fetch('/api/optimize' + (body ? '/schedule' : ''), body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const s = res?.ok ? await res.json() : null;
    if (body) showToast(s ? 'Saved' : 'Failed to save', !s);
    if (!s?.canClean) return;
    $('#cleaning').hidden = false;
    for (const b of document.querySelectorAll('#cleaning button')) b.setAttribute('aria-pressed', String(b.value === s.every));
    $('.ds-clean-now').textContent = s.next ? `Next time: ${new Date(s.next).toLocaleString(window.MaximusLanguage?.current, { dateStyle: 'medium', timeStyle: 'short' })}` : '';
  }
  $('#cleaning .ds-speeds').append(...CLEAN.map(([every, name, say]) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ds-speed', value: every, innerHTML: `<i class="ph ph-check" aria-hidden="true"></i><span><b>${name}</b><small>${say}</small></span>` });
    b.addEventListener('click', () => cleaning({ every }));
    return b;
  }));
  cleaning();

  // ── What the dashboard shows ──
  let choices = null, timer = 0, stats = null, samples = [];
  function keep() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const res = await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dashboard: choices }) }).catch(() => null);
      showToast(res?.ok ? 'Saved' : 'Failed to save', !res?.ok);
    }, 350);
  }

  /** A row of buttons with a gliding pill. items: [value, text, word for other languages] */
  function segments(row, items, value, pick, save = keep) {
    row.innerHTML = '<i class="ds-pill" aria-hidden="true"></i>';
    const mark = (animate) => { for (const b of row.querySelectorAll('button')) { const on = b.value === String(value); b.setAttribute('aria-pressed', String(on)); if (on) glide(row, b, animate); } };
    for (const [v, text, word] of items) {
      const b = Object.assign(document.createElement('button'), { type: 'button', value: v, textContent: text });
      if (word) b.dataset.word = word;
      b.addEventListener('click', () => { value = v; mark(true); pick(v); save(); });
      row.append(b);
    }
    new ResizeObserver(() => mark(false)).observe(row.querySelector('button'));
  }

  // The last readings of one number, as 60 points from 0 to 1.
  function line(field, minutes, top) {
    const from = Date.now() - minutes * 60000, step = minutes * 1000, sums = Array.from({ length: 60 }, () => [0, 0]);
    for (const s of samples) { const at = sums[Math.floor((s.t - from) / step)]; if (at && s[field] != null) { at[0] += s[field]; at[1] += 1; } }
    const known = sums.map(([sum, n]) => (n ? sum / n : null));
    let last = known.find((v) => v != null) ?? 0;
    const values = known.map((v) => (last = v ?? last));
    const most = top || Math.max(...values) * 1.15 || 1;
    return { values, points: values.map((v) => Math.min(1, v / most)) };
  }
  const path = (points, low = 97, high = 6) => `M${points.map((v, i) => `${(i / (points.length - 1) * 100).toFixed(2)} ${(low - v * (low - high)).toFixed(2)}`).join('L')}`;

  const tiles = {};
  function tile([key, icon, name, word]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ds-tile';
    b.dataset.card = key;
    b.innerHTML = `<span class="ds-tile-top"><i class="ph ph-${icon}" aria-hidden="true"></i><span></span><i class="ph ds-eye" aria-hidden="true"></i></span><span class="ds-tile-now"><b>—</b><i class="ds-dot"></i></span>${key === 'disk' ? '<span class="ds-bar"><i></i></span>' : '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="ds-area"/><path class="ds-line"/></svg>'}`;
    const label = b.querySelector('.ds-tile-top span'), eye = b.querySelector('.ds-eye');
    label.textContent = name;
    if (word) label.dataset.word = word;
    const mark = () => { const on = !choices.hide.includes(key); b.setAttribute('aria-pressed', String(on)); eye.className = `ph ds-eye ph-${on ? 'eye' : 'eye-slash'}`; b.title = on ? 'On your dashboard. Press to hide.' : 'Hidden. Press to show.'; };
    b.addEventListener('click', () => { choices.hide = choices.hide.includes(key) ? choices.hide.filter((k) => k !== key) : [...choices.hide, key]; mark(); keep(); });
    mark();
    return b;
  }

  let drawn = null, frame = 0;
  function drawGraph(animate) {
    const [key, , , , field, read] = GRAPHS.find((c) => c[0] === choices.graph), { values, points } = line(field, choices.range, read === pct ? 100 : key === 'load' ? Math.max(stats.coreCount, ...samples.map((s) => s.l)) : 0);
    const from = drawn || points.map(() => 0), began = performance.now(), length = still.matches || !animate ? 0 : 520;
    const [a, l] = main.querySelectorAll('.ds-plot path');
    $('#graph').dataset.card = key;
    cancelAnimationFrame(frame);
    (function step(now) {
      const t = length ? Math.min(1, Math.max(0, now - began) / length) : 1, e = 1 - (1 - t) ** 3;
      drawn = points.map((v, i) => from[i] + (v - from[i]) * e);
      const d = path(drawn);
      l.setAttribute('d', d);
      a.setAttribute('d', `${d}L100 100L0 100Z`);
      if (t < 1) frame = requestAnimationFrame(step);
    })(began);
    const now = stats.cards[key]?.value ?? values.at(-1), facts = [now, values.reduce((m, v) => m + v, 0) / values.length, Math.max(now, ...values)];
    main.querySelectorAll('.ds-facts b').forEach((n, i) => { n.textContent = read(facts[i] || 0); });
  }
  function fill() {
    for (const [key, , , , field, read] of CARDS) {
      const c = stats.cards[key], t = tiles[key];
      if (!t) continue;
      t.querySelector('b').textContent = c ? read(c.value) : '—';
      t.classList.toggle('is-live', Boolean(c?.live));
      if (key === 'disk') { t.querySelector('.ds-bar i').style.width = `${c?.value || 0}%`; continue; }
      const d = path(line(field, 10, read === pct ? 100 : 0).points), [a, l] = t.querySelectorAll('path');
      l.setAttribute('d', d);
      a.setAttribute('d', `${d}L100 100L0 100Z`);
    }
    drawGraph(true);
  }
  const ask = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
  async function read() {
    const [now, past] = await Promise.all([ask('/api/metrics/now'), ask(`/api/metrics/history?since=${samples.at(-1)?.t || 0}`)]);
    if (!now.cards || !past.samples) throw new Error('no numbers');
    stats = now;
    samples = samples.concat(past.samples).filter((s) => s.t > Date.now() - 3600000);
  }
  async function keepReading() {
    if (!document.hidden && tab === 'dashboard') try { await read(); fill(); } catch {}
    setTimeout(keepReading, stats.everyMs || 2500);
  }

  // Each speed has four little cards that move the way yours will.
  function speeds() {
    const box = $('.ds-speeds'), near = choices.liveFrom < 5 ? 0 : choices.liveFrom <= 30 ? 15 : 50;
    const mark = (from) => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.value === String(from))); };
    for (const [from, name, text, moving] of SPEEDS) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ds-speed', value: from });
      b.innerHTML = `<span class="ds-demo" aria-hidden="true">${[62, 38, 24, 14].map((h, i) => `<i class="${i < moving ? 'moves' : ''}"><u style="height:${h}%"></u></i>`).join('')}</span><span><b>${name}</b><small>${text}</small></span><i class="ph ph-check" aria-hidden="true"></i>`;
      b.addEventListener('click', () => { choices.liveFrom = from; mark(from); keep(); });
      box.append(b);
    }
    mark(near);
    setInterval(() => { if (!document.hidden && tab === 'dashboard' && !still.matches) for (const bar of box.querySelectorAll('.moves u')) bar.style.height = `${20 + Math.random() * 75}%`; }, 900);
  }

  read().then(() => {
    choices = { ...stats.choices };
    for (const c of CARDS) if (stats.cards[c[0]] || (c[0] === 'gpu' && stats.gpu)) $('.ds-cards').append(tiles[c[0]] = tile(c));
    segments($('#ds-graph'), GRAPHS.map(([key, , name, word]) => [key, key === 'load' ? 'Load' : name, word]), choices.graph, (v) => { choices.graph = v; drawGraph(true); });
    segments($('#ds-range'), [[10, '10 min'], [30, '30 min'], [60, '1 hour']], choices.range, (v) => { choices.range = v; drawGraph(true); });
    speeds();
    fill();
    setTimeout(keepReading, stats.everyMs || 2500);
  }).catch(() => { $('#cards .ds-say').textContent = 'Could not load your choices. Reload the page to try again.'; for (const id of ['#graph', '#live']) $(id).hidden = true; });

  // ── Video: how the Files page plays, and the helper program it needs (the owner's only) ──
  const QUALITIES = [[1080, '1080p'], [720, '720p'], [480, '480p'], [360, '360p']];
  async function video() {
    const call = async (url, options) => {
      const res = await fetch(url, options).catch(() => null);
      const body = await res?.json().catch(() => null);
      return res?.ok ? body : { error: body?.error || 'Could not reach your computer. Try again.' };
    };
    let helper = await call('/api/video/helper');
    if (!helper.prefs) return; // not the owner
    const prefs = helper.prefs, section = $('#video'), saver = $('#ds-saver'), hardware = $('#ds-hardware'), button = $('.ds-helper-btn');
    async function save() {
      const res = await call('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ video: prefs }) });
      showToast(res.error ? 'Failed to save' : 'Saved', Boolean(res.error));
    }
    function draw() {
      const { ready, installing, canInstall, own, message } = helper;
      $('#ds-card').hidden = !helper.hardware;
      $('.ds-helper').textContent = installing ? `Installing… ${installing.percent}%`
        : message || (ready ? (own ? 'The helper program for video quality is installed.' : 'This computer already has the helper program for video quality (ffmpeg).')
          : canInstall ? 'Changing quality needs a free helper program (ffmpeg). Without it, videos play as they are.'
            : 'Install ffmpeg on this computer to change video quality.');
      button.hidden = Boolean(installing) || (ready ? !own : !canInstall);
      button.textContent = ready ? 'Remove it' : 'Install it (about 60 MB)';
    }
    async function watch() {
      while (helper.installing) {
        await new Promise((done) => setTimeout(done, 700));
        const next = await call('/api/video/helper');
        if (!next.error) helper = next;
        draw();
      }
    }
    button.addEventListener('click', async () => {
      button.disabled = true;
      const next = await call(`/api/video/helper/${helper.ready ? 'remove' : 'install'}`, { method: 'POST' });
      button.disabled = false;
      if (next.error) showToast(next.error, true);
      else { helper = next; draw(); watch(); }
    });
    saver.checked = prefs.dataSaver;
    hardware.checked = prefs.hardware;
    saver.addEventListener('change', () => { prefs.dataSaver = saver.checked; save(); });
    hardware.addEventListener('change', () => { prefs.hardware = hardware.checked; save(); });
    section.hidden = false; // the pills are measured, so it has to be on screen first
    segments($('#ds-start'), [['auto', 'Auto'], ['native', 'Native'], ...QUALITIES], prefs.start, (v) => { prefs.start = v; }, save);
    segments($('#ds-most'), [['native', 'Native'], ...QUALITIES], prefs.max, (v) => { prefs.max = v; }, save);
    draw();
    if (location.hash === '#video') section.scrollIntoView(); // it was not there yet when the address was read
    watch();
  }
  video();

  // ── Scrollbar: each card shows one thickness the way it will look (scrollbar.js keeps the choice) ──
  function scrollbar() {
    const bars = window.MaximusScrollbar, box = $('.ds-thicks');
    if (!bars) return void ($('#scroll').hidden = true);
    function draw() {
      const { size, color, motion } = bars.get();
      for (const b of box.children) b.setAttribute('aria-pressed', String(b.value === size));
      box.style.setProperty('--bar', bars.COLORS[color][0]);
      box.style.setProperty('--bar-lit', bars.COLORS[color][1]);
      box.style.setProperty('--bar-move', bars.MOTION[motion]);
    }
    const choose = (change) => { bars.set(change); draw(); showToast('Saved'); };
    for (const [key, name] of [['thin', 'Thin'], ['normal', 'Normal'], ['wide', 'Wide']]) {
      const [strip, thumb, lit] = bars.SIZES[key];
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ds-thick', value: key });
      b.style.cssText = `--strip:${strip}px;--thumb:${thumb}px;--lit:${lit}px`;
      b.innerHTML = `<span class="ds-thick-demo" aria-hidden="true"><u></u><u></u><u></u><u></u><i></i></span><b>${name}</b>`;
      b.addEventListener('click', () => choose({ size: key }));
      box.append(b);
    }
    const now = bars.get(), nothing = () => {};
    segments($('#ds-color'), [['gray', 'Gray'], ['white', 'White'], ['blue', 'Blue'], ['green', 'Green']], now.color, (color) => choose({ color }), nothing);
    segments($('#ds-motion'), [['bounce', 'Bouncy'], ['smooth', 'Smooth'], ['off', 'No motion']], now.motion, (motion) => choose({ motion }), nothing);
    for (const b of $('#ds-color').querySelectorAll('button')) b.style.setProperty('--dot', bars.COLORS[b.value][1]);
    draw();
  }
  scrollbar();

  // ── Only on this device ──
  const term = $('#ds-term'), showTerm = () => { $('#ds-term-val').textContent = `${term.value}px`; $('.ds-term').style.fontSize = `${term.value}px`; };
  let kept = null;
  try { kept = Number(localStorage.getItem('term_font_size')); } catch {}
  term.value = kept || (innerWidth <= 600 ? 12 : 14);
  showTerm();
  term.addEventListener('input', () => { showTerm(); try { localStorage.setItem('term_font_size', term.value); } catch {} });
  // The menu is built after this file; it brings the favorites picker and the panel.
  addEventListener('DOMContentLoaded', () => {
    const side = document.querySelector('.shared-side'), mini = $('.ds-mini');
    if (!window.maximusFavorites || !side) return void ($('#menu').hidden = $('#panel').hidden = true);
    maximusFavorites.mount($('.ds-favorites'));
    $('.ds-reset').addEventListener('click', maximusFavorites.reset);
    const [logo, lines] = mini.querySelectorAll('button');
    const follow = () => { const open = side.classList.contains('open'); mini.classList.toggle('shut', !open); logo.disabled = !open; lines.disabled = open; };
    logo.addEventListener('click', () => side.querySelector('.shared-brand').click());
    lines.addEventListener('click', () => document.querySelector('.nav-burger').click());
    new MutationObserver(follow).observe(side, { attributes: true, attributeFilter: ['class'] });
    follow();
  });

  // ── AI Chat tab: a small chat that looks the way yours will ──
  const bubble = $('#preview-bubble'), field = (id) => document.getElementById(id)?.value.trim() || '';
  const chat = document.createElement('div');
  chat.className = 'ds-chat';
  chat.innerHTML = '<div class="ds-chat-top"><b data-own></b><span data-own></span></div><p data-own></p><div class="ds-me">What can you do?</div>';
  bubble.before(chat);
  chat.append(bubble);
  function likeYours() {
    const name = field('assistantName') || 'Maximus AI', me = chat.querySelector('.ds-me');
    chat.querySelector('b').textContent = field('assistantAvatar') || name[0];
    chat.querySelector('span').textContent = name;
    chat.querySelector('p').textContent = field('greetingMessage');
    Object.assign(me.style, { borderRadius: bubble.style.borderRadius, fontSize: bubble.style.fontSize });
    chat.style.setProperty('--mine', field('accentColor'));
  }
  new MutationObserver(likeYours).observe(bubble, { attributes: true, attributeFilter: ['style'] }); // settings.js filled the form
  main.addEventListener('input', likeYours);
  likeYours();
})();
