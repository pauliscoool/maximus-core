// The Optimize page. What is found, deleted and switched is decided by server/optimize.js and its Rust helper.
(() => {
  const $ = (sel) => document.querySelector(sel);
  const lang = window.MaximusLanguage?.current;
  const size = (b) => (b >= 1e9 ? `${(b / 2 ** 30).toFixed(1)} GB` : b >= 2 ** 20 ? `${Math.round(b / 2 ** 20)} MB` : b > 0 ? '< 1 MB' : '0 MB');
  const when = (t) => new Date(t).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' });
  const date = (t) => new Date(t).toLocaleDateString(lang, { dateStyle: 'medium' });
  function make(tag, props = {}, ...inside) {
    const { own, ...rest } = props;
    const n = Object.assign(document.createElement(tag), rest);
    if (own) n.dataset.own = ''; // names of programs are never translated
    n.append(...inside.filter((x) => x != null));
    return n;
  }
  const icon = (name, more = '') => { const i = make('i', { className: `ph ph-${name} ${more}` }); i.ariaHidden = 'true'; return i; };
  const text = (title, small, more, own) => make('span', { className: 'op-text' }, make('b', { textContent: title, own }), small && make('small', { textContent: small }), more);

  async function ask(url, body) {
    const res = await fetch(`/api/optimize${url}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 401) location.href = '/login';
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error || 'The server did not answer. Try again.');
    return answer;
  }

  // ── How this computer is doing ──
  const ADVICE = {
    memory: ([used, total], level) => [`Memory: ${used}% of ${size(total)} in use`, { ok: 'Enough room for more programs.', warn: 'Getting full. Close programs and browser tabs you do not use.', bad: 'Full, so everything gets slow. Close the biggest programs below.' }[level]],
    swap: ([used]) => [`${size(used)} moved from memory to the disk`, 'The disk is much slower than memory. Closing programs or a restart brings it back.'],
    disk: ([free, mount], level) => [`Disk ${mount.replace(/(.)\\$/, '$1')}: ${size(free)} free`, { ok: 'Enough room.', warn: 'Getting full. Clean up, then look for big files.', bad: 'Almost full. Updates and programs can stop working.' }[level], level !== 'ok' && ['/files-dashboard', 'Find big files']],
    drive: ([free, mount]) => [`Disk ${mount.replace(/(.)\\$/, '$1')}: ${size(free)} free`, 'Getting full. Move or delete big files there.', ['/files-dashboard', 'Find big files']],
    cpu: ([busy, cores], level) => [`Processor: ${busy}% busy in the last hour, ${cores} cores`, { ok: 'Has time to spare.', warn: 'Often busy. See on the Dashboard which program it is.', bad: 'Working at its limit. See on the Dashboard which program it is.' }[level], level !== 'ok' && ['/dashboard', 'Dashboard']],
    startup: ([n], level) => [n === 1 ? '1 program starts with the computer' : `${n} programs start with the computer`, level === 'ok' ? 'That is a normal number.' : 'Switch off the ones you do not need right away.', level !== 'ok' && ['#startup', 'Choose']],
    clean: ([bytes]) => [`${size(bytes)} can be cleaned`, 'Leftovers that programs do not need.', ['#clean', 'Clean up']],
    calm: ([total]) => [`This computer has ${size(total)} of memory`, 'Set the dashboard to Calm, so its numbers move less and it uses less itself.', ['/settings#live', 'Settings']],
  };
  const FACE = { ok: 'check-circle', warn: 'warning-circle', bad: 'warning-circle', tip: 'lightbulb' };
  function showCheck(items) {
    const todo = items.filter((i) => i.level === 'warn' || i.level === 'bad').length;
    $('.op-verdict').textContent = todo === 0 ? 'Everything looks good' : todo === 1 ? '1 thing to look at' : `${todo} things to look at`;
    $('#check .op-list').replaceChildren(...items.map(({ id, level, values }) => {
      const [title, small, link] = ADVICE[id](values, level);
      return make('li', {}, icon(FACE[level], `is-${level}`), text(title, small), link ? make('a', { href: link[0], textContent: link[1] }) : null);
    }));
  }

  // ── Clean up ──
  const GROUPS = {
    browser: ['Browser cache', 'Copies of web pages. Sites open a little slower the first time after it.'],
    temp: ['Temporary files', 'Left behind by programs, and not used for a week or more.'],
    thumbs: ['Small previews of pictures', 'Made again when you open a folder.'],
    apps: ['App cache', 'Discord, Slack and VS Code.'],
    dev: ['Downloads of coding tools', 'npm, pip, Go and NuGet fetch them again when needed.'],
    crash: ['Crash reports', 'Older than a week.'],
    trash: ['Trash', 'Everything in it is deleted for good.'],
  };
  const ADMIN = {
    apt: ['Downloaded installers', 'sudo apt clean'], dnf: ['Downloaded installers', 'sudo dnf clean packages'], pacman: ['Downloaded installers', 'sudo pacman -Sc'],
    journal: ['System logs', 'sudo journalctl --vacuum-size=200M'],
  };
  let state = null, found = null, sure = false, working = false;
  const chosen = () => (found?.groups || []).filter((g) => state.kinds.includes(g.id));

  function showButton() {
    const go = $('#go'), sum = chosen().reduce((n, g) => n + g.size, 0);
    if (working) return;
    go.disabled = !found || !sum;
    go.textContent = !found ? 'Looking for files…' : !found.canClean ? 'Not available on this system' : !sum ? 'Nothing to clean' : sure ? 'Yes, empty the trash too' : `Clean ${size(sum)}`;
  }
  function showGroups() {
    $('#clean .op-list').replaceChildren(...found.groups.map((g) => {
      const [title, small] = GROUPS[g.id];
      const box = make('input', { type: 'checkbox', checked: state.kinds.includes(g.id) });
      box.addEventListener('change', () => {
        state.kinds = box.checked ? [...state.kinds, g.id] : state.kinds.filter((k) => k !== g.id);
        sure = false;
        showButton();
        keep({ kinds: state.kinds });
      });
      const more = make('small');
      if (g.waiting) more.append(make('span', { textContent: `Close ${g.apps.join(', ')} to clean ${size(g.waiting)} more.` }));
      if (g.back) more.append(make('span', { className: 'is-back', textContent: ` ${size(g.back)} came back since ${date(g.cleanedAt)}.` }));
      return make('li', {}, make('label', {}, box, text(title, small, more.childNodes.length ? more : null), make('span', { className: 'op-size', textContent: size(g.size) })));
    }), ...found.admin.filter((a) => a.size > 1e8).map((a) => make('li', {}, icon('terminal'),
      make('span', { className: 'op-text' }, make('b', { textContent: ADMIN[a.id][0] }), make('small', { textContent: 'Needs your password. Run this in the Terminal:' }), make('code', { textContent: ADMIN[a.id][1] })),
      make('span', { className: 'op-size', textContent: size(a.size) }))));
    showButton();
  }
  $('#go').addEventListener('click', async () => {
    const groups = chosen().filter((g) => g.size).map((g) => g.id);
    if (groups.includes('trash') && !sure) { sure = true; return showButton(); }
    sure = false;
    working = true;
    $('#go').disabled = true;
    $('#go').textContent = 'Cleaning…';
    $('#done').textContent = '';
    try {
      const run = await ask('/clean', { groups });
      $('#done').textContent = run.failed ? `Freed ${size(run.freed)}. ${run.failed} files were in use and stayed.` : `Freed ${size(run.freed)}.`;
    } catch (err) { $('#done').textContent = err.message; }
    working = false;
    await load();
  });

  // ── Clean by itself ──
  const failed = (err) => { $('#next').textContent = err.message; };
  function keep(changes) { ask('/schedule', changes).then((s) => { Object.assign(state, s); showSchedule(); }).catch(failed); }
  function showSchedule() {
    for (const b of document.querySelectorAll('.op-seg button')) b.setAttribute('aria-pressed', String(b.value === state.every));
    $('#day').value = state.day;
    $('#hour').value = state.hour;
    $('#day-box').hidden = state.every !== 'week';
    $('#hour-box').hidden = state.every === 'off';
    $('#next').textContent = !state.next ? 'It only cleans when you press the button.' : state.kinds.length ? `Next time: ${when(state.next)}` : 'Tick something in Clean up first.';
    $('.op-runs').replaceChildren(...(state.runs.length ? state.runs.slice(0, 6).map((r) => make('li', {}, make('span', { textContent: r.auto ? `${when(r.at)}, by itself` : when(r.at) }), make('b', { textContent: size(r.freed) })))
      : [make('li', { textContent: 'None yet.' })]));
  }
  for (let d = 0; d < 7; d++) $('#day').append(make('option', { value: d, textContent: new Date(2023, 0, 1 + d).toLocaleDateString(lang, { weekday: 'long' }) }));
  for (let h = 0; h < 24; h++) $('#hour').append(make('option', { value: h, textContent: new Date(2023, 0, 1, h).toLocaleTimeString(lang, { timeStyle: 'short' }) }));
  $('.op-seg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) keep({ every: b.value }); });
  for (const key of ['day', 'hour']) $(`#${key}`).addEventListener('change', (e) => keep({ [key]: Number(e.target.value) }));

  // ── Programs ──
  function showPrograms() {
    const most = found.programs[0]?.mem || 1;
    $('.op-bars').replaceChildren(...found.programs.map((p) => {
      const bar = make('i');
      bar.style.setProperty('--part', `${(p.mem / most) * 100}%`);
      return make('li', {}, make('div', {}, make('span', { own: true }, p.count > 1 ? `${p.name} × ${p.count} ` : `${p.name} `, make('small', { textContent: p.hint || '' })), make('b', { textContent: size(p.mem) })), bar);
    }));
  }
  function showStartup(list) {
    $('#startup').hidden = !list;
    if (!list) return;
    const rank = (p) => (p.back ? 0 : p.isNew ? 1 : p.on ? 2 : 3);
    $('#startup .op-list').replaceChildren(...(list.length ? [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((p) => {
      const note = p.back ? 'You switched this off, and it is on again.' : p.isNew ? 'New in this list.' : null;
      const more = p.can ? null : make('small', { textContent: 'For everyone on this computer: change it in Windows Settings, Apps, Startup.' });
      const line = text(p.name, null, more, true);
      if (note) line.append(make('small', { className: 'is-back', textContent: note }));
      const sw = make('button', { type: 'button', className: 'op-switch', disabled: !p.can, title: p.cmd });
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', String(p.on));
      sw.setAttribute('aria-label', p.name);
      sw.addEventListener('click', async () => {
        sw.disabled = true;
        try { showStartup((await ask('/startup', { id: p.id, on: !p.on })).startup); } catch (err) { sw.disabled = false; line.append(make('small', { textContent: err.message })); }
      });
      return make('li', {}, line, sw);
    }) : [make('li', {}, text('Nothing found', 'No programs of yours start with this computer.'))]));
  }

  // ── Speed test ──
  function showSpeed() {
    const [now, before] = state.speed;
    if (!now) return $('.op-speed').replaceChildren();
    const row = (name, key, unit, note) => {
      const step = before?.[key] && now[key] != null ? Math.round((now[key] / before[key] - 1) * 100) : null;
      const than = step == null ? null : Math.abs(step) < 5 ? 'Same as last time' : step > 0 ? `${step}% faster than last time` : `${-step}% slower than last time`;
      return make('div', {}, make('dt', { textContent: name }), make('dd', {}, now[key] == null ? '—' : `${now[key].toLocaleString(lang)} ${unit}`, than && make('small', { textContent: than }), note && make('small', { textContent: note })));
    };
    $('.op-speed').replaceChildren(row('Processor, one core', 'one', 'M/s'), row('Processor, all cores', 'all', 'M/s'), row('Memory', 'memory', 'GB/s'),
      row('Writing to the disk', 'disk', 'MB/s', now.disk != null && now.disk < 200 ? 'As slow as a hard disk. An SSD would help most.' : null));
    $('#tested').textContent = when(now.at);
  }
  $('#test').addEventListener('click', async () => {
    const b = $('#test');
    b.disabled = true;
    b.textContent = 'Testing…';
    $('#tested').textContent = '';
    try { state.speed = (await ask('/speed', {})).speed; showSpeed(); } catch (err) { $('#tested').textContent = err.message; }
    b.disabled = false;
    b.textContent = 'Run the speed test';
  });

  async function load() {
    $('#again').disabled = true;
    try {
      state = await ask('');
      showSchedule();
      showSpeed();
      $('#speed').hidden = $('#schedule').hidden = !state.canClean;
      found = await ask('/look');
      showCheck(found.check);
      showGroups();
      showPrograms();
      showStartup(found.startup);
    } catch (err) { $('.op-verdict').textContent = err.message; }
    $('#again').disabled = false;
  }
  $('#again').addEventListener('click', load);
  load();
})();
