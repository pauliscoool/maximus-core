// The Startup Apps page. What starts, in which order, and every change is decided by server/startup.js.
(() => {
  const $ = (sel) => document.querySelector(sel);
  const lang = window.MaximusLanguage?.current, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  function make(tag, props = {}, ...inside) {
    const { own, ...rest } = props;
    const n = Object.assign(document.createElement(tag), rest);
    if (own) n.dataset.own = ''; // names of programs are never translated
    n.append(...inside.filter((x) => x != null));
    return n;
  }
  const icon = (name) => { const i = make('i', { className: `ph ph-${name}` }); i.ariaHidden = 'true'; return i; };
  async function ask(url, body) {
    const res = await fetch(`/api/startup${url}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status === 401) location.href = '/login';
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(answer.error || 'The server did not answer. Try again.');
    return answer;
  }
  const SLIDE = 'cubic-bezier(.22,1,.36,1)';
  let now = null, tab = 'mine';
  const say = (text) => { $('#say').textContent = text; };

  /** The logo of an app, or a plain window when it has none. */
  function logo(id, of = '') {
    const img = make('img', { alt: '', loading: 'lazy', src: `/api/startup/icon?${new URLSearchParams({ id, of })}` });
    img.onerror = () => img.replaceWith(icon('app-window'));
    return make('span', { className: 'st-logo' }, img);
  }
  const text = (name, ...small) => make('span', { className: 'op-text' }, make('b', { textContent: name, own: true }), ...small);
  function toggle(item, name = item.name) {
    const b = make('button', { type: 'button', className: 'op-switch' });
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(item.on));
    b.setAttribute('aria-label', name);
    b.onclick = () => { b.disabled = true; b.setAttribute('aria-checked', String(!item.on)); send('/switch', { id: item.id, on: !item.on }); };
    return b;
  }
  /** Sends a change and shows the new list. Errors are said, and the list goes back to what is true. */
  async function send(url, body, done = '') {
    try { now = await ask(url, body); say(done); } catch (err) { say(err.message); }
    show();
  }

  // ── Apps ──
  const starts = (a) => (now.system !== 'linux' ? null : make('small', { className: 'st-text-time', textContent: a.delay ? `Starts after ${a.delay} seconds` : a.fixed && now.gap ? 'Always starts right away' : 'Starts right away' }));
  function row(a) {
    const li = make('li', { title: a.cmd });
    li.dataset.id = a.id;
    if (now.system === 'linux' && a.on) {
      const grip = make('button', { type: 'button', className: 'st-icon st-grip', title: 'Drag to change the order' }, icon('dots-six-vertical'));
      grip.setAttribute('aria-label', `Move ${a.name}: arrow up or down`);
      grip.onpointerdown = (e) => drag(e, li);
      grip.onkeydown = (e) => {
        const to = e.key === 'ArrowUp' ? li.previousElementSibling : e.key === 'ArrowDown' ? li.nextElementSibling : null;
        if (!to) return;
        e.preventDefault();
        if (e.key === 'ArrowUp') to.before(li); else to.after(li);
        keepOrder().then(() => document.querySelector(`#on [data-id="${CSS.escape(a.id)}"] .st-grip`)?.focus());
      };
      li.append(grip, make('span', { className: 'st-turn' }));
    }
    li.append(logo(a.id), text(a.name, a.note && make('small', { textContent: a.note, own: true }), a.on ? starts(a) : null));
    if (a.removable) {
      const b = make('button', { type: 'button', className: 'st-icon', title: 'Remove from startup' }, icon('trash'));
      b.setAttribute('aria-label', `Remove ${a.name} from startup`);
      b.onclick = () => send('/remove', { id: a.id }, 'Removed from startup. The app itself stays on this computer.');
      li.append(b);
    }
    if (a.can) li.append(toggle(a));
    else li.append(make('small', { className: 'op-say', textContent: 'Change it in Windows Settings' }));
    return li;
  }
  function keepOrder() {
    const ids = [...document.querySelectorAll('.st-apps li')].map((l) => l.dataset.id), first = !now.gap;
    return send('/order', { ids, gap: now.gap || 5 }, first ? 'The apps now start 5 seconds apart. Without a pause they all start at once.' : 'Saved. It counts from the next time you sign in.');
  }
  /** Slides a row up or down past its neighbours, with a mouse or a finger. */
  function drag(e, li) {
    if (e.button !== 0) return;
    const grip = e.currentTarget, list = li.parentElement, y0 = e.clientY + scrollY, was = [...list.children].indexOf(li), home = li.offsetTop;
    let y = e.clientY, raf = 0;
    grip.setPointerCapture(e.pointerId);
    li.classList.add('st-moving');
    document.body.classList.add('st-drag');
    const place = () => {
      const top = home + y + scrollY - y0, mid = top + li.offsetHeight / 2;
      for (let go = true; go;) {
        const prev = li.previousElementSibling, next = li.nextElementSibling;
        const swap = prev && mid < prev.offsetTop + prev.offsetHeight / 2 ? prev : next && mid > next.offsetTop + next.offsetHeight / 2 ? next : null;
        go = !!swap;
        if (!swap) break;
        const from = swap.offsetTop;
        if (swap === prev) prev.before(li); else next.after(li);
        if (!grip.hasPointerCapture(e.pointerId)) try { grip.setPointerCapture(e.pointerId); } catch {} // moving it in the page lets go
        if (!calm) swap.animate([{ transform: `translateY(${from - swap.offsetTop}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
      li.style.transform = `translateY(${top - li.offsetTop}px)`;
    };
    const edge = () => { const step = y < 90 ? -8 : y > innerHeight - 90 ? 8 : 0; if (step) { scrollBy(0, step); place(); } raf = requestAnimationFrame(edge); };
    const move = (ev) => { y = ev.clientY; place(); };
    const stop = () => {
      cancelAnimationFrame(raf);
      removeEventListener('pointermove', move); removeEventListener('pointerup', stop); removeEventListener('pointercancel', stop);
      const from = li.style.transform;
      li.style.transform = '';
      li.classList.remove('st-moving');
      document.body.classList.remove('st-drag');
      const settled = calm ? null : li.animate([{ transform: from }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' }).finished.catch(() => {});
      if ([...list.children].indexOf(li) !== was) Promise.resolve(settled).then(keepOrder);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', stop); addEventListener('pointercancel', stop);
    raf = requestAnimationFrame(edge);
  }
  /** Puts the highlight under the pressed choice. CSS slides it from where it was, except the first time. */
  function mark(box) {
    const b = box.querySelector('[aria-pressed=true]');
    if (!b?.offsetWidth) return;
    for (const [k, v] of [['x', b.offsetLeft], ['y', b.offsetTop], ['w', b.offsetWidth], ['h', b.offsetHeight]]) box.style.setProperty(`--${k}`, `${v}px`);
    box.offsetWidth; // the first place is set before sliding is switched on
    box.classList.add('st-ready');
  }
  const sized = new ResizeObserver((all) => all.forEach((e) => mark(e.target)));
  document.querySelectorAll('.st-seg').forEach((box) => sized.observe(box));
  function choices(box, list, chosen, pick) {
    box.replaceChildren(...list.map(([value, name, count]) => {
      const b = make('button', { type: 'button', textContent: name }, count == null ? null : make('small', { textContent: count, own: true }));
      b.setAttribute('aria-pressed', String(value === chosen));
      b.onclick = () => {
        for (const other of box.children) other.setAttribute('aria-pressed', String(other === b));
        mark(box);
        pick(value);
      };
      return b;
    }));
    mark(box);
  }
  function showApps() {
    const mine = now.apps.filter((a) => !a.part), on = mine.filter((a) => a.on), off = mine.filter((a) => !a.on), linux = now.system === 'linux';
    $('.op-verdict').textContent = now.system === 'mac' ? 'macOS keeps this list itself' : on.length === 1 ? '1 app starts when you sign in' : `${on.length} apps start when you sign in`;
    $('#how').textContent = now.system === 'mac' ? 'Open System Settings, General, Login Items on that Mac.' : linux ? (on.length > 1 ? 'The first one is on top. Drag an app to change the order.' : '') : 'Windows decides the order itself. Fewer apps here means a faster start.';
    $('#pause').hidden = !linux || on.length < 2;
    choices($('#pause .op-seg'), now.pauses.map((s) => [s, s ? `${s} s` : 'None']), now.gap, (gap) => send('/order', { ids: [...on, ...off].map((a) => a.id), gap }, gap ? 'Saved. It counts from the next time you sign in.' : 'All apps start at once again.'));
    $('#on').replaceChildren(...on.map(row));
    $('#off').replaceChildren(...off.map(row));
    $('#off-box').hidden = !off.length;
    $('#removed').hidden = !now.removed.length;
    $('#removed .op-list').replaceChildren(...now.removed.map((r) => {
      const b = make('button', { type: 'button', className: 'op-small', textContent: 'Put back' });
      b.onclick = () => send('/back', { id: r.id }, 'It is back in the list.');
      return make('li', {}, text(r.name), b);
    }));
  }

  // ── In the background ──
  function when(s) {
    if (s.after != null) return s.after < 2 ? 'Started with the computer' : `Started ${s.after} seconds after the computer came on`;
    if (s.at) return `Started again on ${new Date(s.at).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}`;
    return s.on ? 'Not running now' : 'Switched off';
  }
  function service(s) {
    const li = make('li', {}, make('span', { className: 'st-logo' }, icon(s.dashboard ? 'squares-four' : s.docker ? 'cube' : 'gear-six')),
      text(s.name, s.note && make('small', { textContent: s.note, own: true }), make('small', { textContent: when(s) })));
    if (s.dashboard) li.append(make('small', { className: 'op-say', textContent: 'This dashboard' }));
    else if (s.can) li.append(toggle(s));
    else if (s.command) {
      const b = make('button', { type: 'button', className: 'st-icon', title: s.command }, icon('copy'));
      b.setAttribute('aria-label', `Copy the command for ${s.name}`);
      b.onclick = async () => {
        try { await navigator.clipboard.writeText(s.command); b.replaceChildren(icon('check')); say(`Copied: ${s.command}. Run it in the Terminal.`); setTimeout(() => b.replaceChildren(icon('copy')), 1600); } catch { prompt('Run this in the Terminal:', s.command); }
      };
      li.append(b);
    }
    return li;
  }
  function showServices() {
    const sets = {
      mine: now.services.filter((s) => !s.part && !s.docker), docker: now.services.filter((s) => s.docker),
      system: [...now.services.filter((s) => s.part), ...now.apps.filter((a) => a.part && a.on).map((a) => ({ ...a, note: a.note || a.cmd, atSignIn: true }))],
    };
    if (!sets[tab].length) tab = Object.keys(sets).find((k) => sets[k].length) || 'mine';
    $('#services').hidden = !sets[tab].length;
    choices($('#services .op-seg'), [['mine', 'Services'], ['docker', 'Containers'], ['system', 'System']].filter(([k]) => sets[k].length).map(([k, n]) => [k, n, sets[k].length]), tab, (to) => {
      const order = Object.keys(sets), way = Math.sign(order.indexOf(to) - order.indexOf(tab)), list = $('.st-long');
      tab = to;
      showServices();
      list.scrollTop = 0;
      if (way && !calm) list.animate([{ opacity: 0, transform: `translateX(${way * 28}px)` }, { opacity: 1, transform: 'none' }], { duration: 320, easing: SLIDE });
    });
    $('.st-long').replaceChildren(...sets[tab].map((s) => (s.atSignIn ? make('li', {}, logo(s.id), text(s.name, make('small', { textContent: s.note, own: true }), make('small', { textContent: 'Part of the desktop, starts when you sign in' }))) : service(s))));
  }
  function show() {
    if (!now) return;
    const at = $('.st-long').scrollTop;
    showApps();
    showServices();
    $('.st-long').scrollTop = at;
    $('#add').hidden = now.system !== 'linux' || (document.documentElement.dataset.lacks || '').split(' ').includes('owner');
  }

  // ── Add an app ──
  const box = $('#adder');
  let programs = [];
  function pickList() {
    const q = $('#find').value.trim().toLowerCase(), hits = programs.filter((p) => `${p.name} ${p.note}`.toLowerCase().includes(q));
    $('.st-pick').replaceChildren(...(hits.length ? hits.map((p) => {
      const b = make('button', { type: 'button' }, logo(p.id, 'installed'), text(p.name, p.note && make('small', { textContent: p.note, own: true })));
      b.onclick = () => { box.close(); send('/add', { app: p.id }, 'Added. It starts the next time you sign in.'); };
      return make('li', {}, b);
    }) : [make('li', { className: 'op-say', textContent: 'No app with that name.' })]));
  }
  $('#add').onclick = async () => {
    $('#find').value = '';
    $('#own').reset();
    $('#own p').textContent = '';
    box.showModal();
    try { programs = (await ask('/installed')).apps; } catch (err) { $('#own p').textContent = err.message; }
    pickList();
    if (!calm) [...$('.st-pick').children].slice(0, 12).forEach((li, i) => li.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: i * 28, easing: SLIDE, fill: 'backwards' }));
  };
  $('#find').oninput = pickList;
  box.onclick = (e) => { if (e.target === box || e.target.closest('[data-close]')) box.close(); };
  $('#own').onsubmit = async (e) => {
    e.preventDefault();
    const { name, command } = e.target.elements;
    try { now = await ask('/add', { name: name.value, command: command.value }); box.close(); say('Added. It starts the next time you sign in.'); show(); } catch (err) { $('#own p').textContent = err.message; }
  };

  async function load() {
    $('#again').disabled = true;
    try { now = await ask(''); say(''); show(); } catch (err) { $('.op-verdict').textContent = err.message; }
    $('#again').disabled = false;
  }
  $('#again').onclick = () => {
    if (!calm) {
      $('#again i').animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], { duration: 700, easing: SLIDE });
      document.querySelectorAll('main .op-list').forEach((list) => list.animate([{ opacity: .2 }, { opacity: 1 }], { duration: 600, easing: 'ease-out' }));
    }
    load();
  };
  load();
})();
