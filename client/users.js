// The Users page. The owner adds people and chooses what each may do; everyone has their own profile here.
// The page only shows the choices: server/users.js decides and checks every request.
(() => {
  'use strict';
  const { el, icon, avatar, chips } = People;
  const $ = (id) => document.getElementById(id);
  const t = (text) => window.MaximusLanguage?.translate?.(text) ?? text;
  const DAY = 86400e3;
  const text = (words, className = 'op-say') => el('p', { className, textContent: words });
  const button = (label, onclick, className = 'op-small', mark) => el('button', { type: 'button', className, onclick }, ...(mark ? [icon(mark)] : []), label);

  async function api(url, method = 'GET', body) {
    let res;
    try {
      res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    } catch { throw new Error('Could not reach the dashboard. Is it still running?'); }
    if (res.status === 401) { location.href = '/login?next=/users'; throw new Error('Sign in again.'); }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'That did not work.');
    return out;
  }
  let hide;
  function toast(message) {
    $('toast').textContent = message;
    $('toast').classList.remove('hidden');
    clearTimeout(hide);
    hide = setTimeout(() => $('toast').classList.add('hidden'), 3500);
  }
  const attempt = (work) => async (...args) => { try { return await work(...args); } catch (err) { toast(err.message); return undefined; } };

  const locale = () => { const id = window.MaximusLanguage?.current || 'en'; return id === 'tl' ? 'fil' : id; };
  function ago(at) {
    const minutes = Math.round((Date.now() - at) / 60e3), say = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
    return minutes < 60 ? say.format(-Math.max(1, minutes), 'minute') : minutes < 1440 ? say.format(-Math.round(minutes / 60), 'hour') : say.format(-Math.round(minutes / 1440), 'day');
  }
  const day = (at) => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'long', ...(at - Date.now() < 2 * DAY ? { hour: 'numeric', minute: '2-digit' } : {}) });
  function status(u) {
    if (u.state === 'invited') return u.linkEnds ? `Invited. The link works until ${day(u.linkEnds)}` : 'Invited, but the link ran out. Make a new one.';
    if (u.state === 'paused') return 'Paused: can not sign in';
    if (u.state === 'ended') return `Access ended ${day(u.endsAt)}`;
    if (u.online) return 'Here now';
    return u.lastSeen ? `Last here ${ago(u.lastSeen)}` : 'Not here yet';
  }

  // ── What somebody may do ──
  const PRESETS = [
    ['eye', 'Look around', 'See the dashboard and open files.', { files: 'look' }],
    ['handshake', 'Helper', 'Chat, change files and see how the server is doing.', { chat: true, files: 'change', server: true }],
    ['crown', 'Full control', 'Everything except settings, updates and people.', { chat: true, files: 'change', terminal: true, server: true, manage: true }],
  ];
  const SWITCHES = [
    ['chat', 'chat', 'AI Chat', 'Their own chats and memories. Uses the AI you connected, so with a paid key you pay.'],
    ['server', 'hard-drives', 'Server details', 'Network, logs and Docker. Only looking.'],
    ['manage', 'wrench', 'Start, stop and clean', 'Start and stop Docker containers, and use Optimize.'],
    ['terminal', 'terminal-window', 'Terminal and coding tools', 'Full control of this computer, with your account. Only for people you trust completely.'],
  ];
  function segments(label, choices, now, pick) {
    const box = el('div', { className: 'op-seg us-seg', role: 'group', ariaLabel: label });
    const mark = (value) => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.choice === value)); };
    for (const [value, name] of choices) box.append(Object.assign(button(name, () => { mark(value); pick(value); }, ''), { choice: value }));
    mark(now);
    return Object.assign(box, { mark });
  }

  /** Every permission as a switch, with ready-made choices on top. `access` is changed in place. */
  function accessForm(access) {
    const box = el('div', { className: 'us-access' });
    const presets = el('div', { className: 'us-presets', role: 'group', ariaLabel: 'Ready-made choices' });
    const list = el('ul', { className: 'us-switches' });
    const warn = el('p', { className: 'us-warn', role: 'note' });
    const folders = el('div', { className: 'us-folders' });
    const same = (set) => ['chat', 'files', 'terminal', 'server', 'manage'].every((k) => (access[k] || false) === (set[k] || false));
    const line = (mark, name, about, control) => el('li', {}, icon(mark), el('div', { className: 'op-text' }, el('b', { textContent: name }), el('small', { textContent: about })), control);
    const files = segments('Files', [['', 'No'], ['look', 'Look'], ['change', 'Change']], access.files || '', (v) => { if (v) access.files = v; else { delete access.files; delete access.folders; } draw(); });
    const toggles = SWITCHES.map(([key, mark, name, about]) => {
      const b = el('button', { type: 'button', className: 'op-switch', role: 'switch', ariaLabel: name, onclick: () => { if (access[key]) delete access[key]; else access[key] = true; draw(); } });
      b.dataset.key = key;
      list.append(line(mark, name, about, b));
      return b;
    });
    const fileLine = line('folder-simple', 'Files', 'Hidden files, passwords and the dashboard’s own data stay closed.', files);
    fileLine.classList.add('us-files');
    fileLine.append(folders);
    list.children[0].after(fileLine);

    function drawFolders() {
      folders.hidden = !access.files;
      if (!access.files) return folders.replaceChildren();
      const some = Array.isArray(access.folders);
      const which = segments('Which files?', [[false, 'All my files'], [true, 'Only these folders']], some, (only) => { if (only) { access.folders = []; browse(); } else { delete access.folders; drawFolders(); } });
      const rows = (access.folders || []).map((f) => {
        const off = button('', () => { access.folders = access.folders.filter((x) => x !== f); drawFolders(); }, 'us-x', 'x');
        off.title = 'Remove this folder'; off.setAttribute('aria-label', 'Remove this folder');
        const name = el('span', { textContent: f }); name.dataset.own = '';
        return el('li', {}, icon('folder-simple'), name, off);
      });
      folders.replaceChildren(which, ...(some ? [el('ul', { className: 'us-chosen' }, ...rows), button('Add a folder', () => browse(), 'op-small', 'folder-plus')] : []));
      return undefined;
    }
    /** A small folder browser. `trail` is the way here; empty is the list of drives. */
    async function browse(trail = []) {
      const at = trail.at(-1);
      let dirs;
      try {
        dirs = at ? (await api(`/api/files?path=${encodeURIComponent(at.path)}`)).items.filter((i) => i.isDir && !i.name.startsWith('.'))
          : (await api('/api/drives')).drives.map((d) => ({ name: d.label, path: d.path }));
      } catch (err) { toast(err.message); drawFolders(); return; }
      if (!folders.isConnected) return;
      const name = el('code', { textContent: at ? at.path : t('Choose a folder') }); name.dataset.own = '';
      folders.replaceChildren(
        el('div', { className: 'us-browse' }, name,
          el('div', { className: 'us-dirs' }, ...(at ? [button('Up', () => browse(trail.slice(0, -1)), 'us-dir', 'arrow-left')] : []),
            ...dirs.map((i) => { const b = button(i.name, () => browse([...trail, i]), 'us-dir', at ? 'folder-simple' : 'hard-drives'); if (at) b.dataset.own = ''; return b; })),
          el('div', { className: 'us-line' }, ...(at ? [button('Share this folder', () => { access.folders = [...new Set([...access.folders || [], at.path])]; drawFolders(); }, 'op-main')] : []),
            button('Cancel', () => { if (!access.folders?.length) delete access.folders; drawFolders(); }))));
      folders.querySelector('button')?.focus({ preventScroll: true });
    }
    function draw() {
      presets.replaceChildren(...PRESETS.map(([mark, name, about, set]) => {
        const b = el('button', { type: 'button', onclick: () => { const keep = access.folders; for (const k of Object.keys(access)) delete access[k]; Object.assign(access, set, keep && { folders: keep }); draw(); presets.querySelector('[aria-pressed=true]')?.focus(); } },
          icon(mark), el('b', { textContent: name }), el('small', { textContent: about }));
        b.setAttribute('aria-pressed', String(same(set)));
        return b;
      }));
      for (const b of toggles) b.setAttribute('aria-checked', String(Boolean(access[b.dataset.key])));
      files.mark(access.files || '');
      warn.hidden = !access.terminal;
      warn.textContent = 'With Terminal the other limits do not hold: a terminal can open every file and change everything on this computer.';
      drawFolders();
    }
    draw();
    box.append(presets, list, warn);
    return box;
  }
  const LASTING = [[null, 'Always'], [1, '1 day'], [7, '1 week'], [30, '1 month']];

  // ── Dialogs ──
  function dialog(title) {
    const head = el('h2', { textContent: title }), body = el('div', { className: 'us-body' }), foot = el('div', { className: 'us-foot' });
    const shut = button('', () => box.close(), 'us-x', 'x');
    shut.title = 'Close'; shut.setAttribute('aria-label', 'Close');
    const box = el('dialog', { className: 'us-dialog op' }, el('div', { className: 'us-head' }, head, shut), body, foot);
    box.setAttribute('aria-label', title);
    box.addEventListener('close', () => { box.remove(); refresh(); });
    document.body.append(box);
    box.showModal();
    return { box, head, body, foot, close: () => box.close() };
  }
  const copy = (value, b, label) => async () => {
    try { await navigator.clipboard.writeText(value()); b.textContent = 'Copied'; } catch { b.textContent = 'Select it and copy'; }
    setTimeout(() => { b.textContent = label; }, 2000);
  };
  let qr;
  function code(value) {
    const holder = el('div', { className: 'us-qr', role: 'img', ariaLabel: 'Code that opens the invitation' });
    qr ||= new Promise((ok, fail) => { document.head.append(el('script', { src: '/lib/qrcode.js', onload: ok, onerror: fail })); });
    qr.then(() => { const q = qrcode(0, 'M'); q.addData(value); q.make(); holder.innerHTML = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true }); }, () => holder.remove()); // made here, not sent anywhere
    return holder;
  }

  /** The finished invitation: a message to send, the code, and word when they are in. */
  function invitation({ user, link, address, share, outside }) {
    const url = address + link;
    const lines = user.state === 'invited' ? [
      t(`Hi ${user.name}! I share my dashboard with you.`),
      ...(outside ? [
        ...(share ? [`${t('Open this link and accept it. Make a free Tailscale account if you have none:')} ${share}`] : []),
        `${t('Install the Tailscale app on your device and sign in with that same account:')} https://tailscale.com/download`,
      ] : []),
      `${t('Open this link and choose your password:')} ${url}`,
    ] : [`${t('Open this link and choose a new password:')} ${url}`];
    const [hello, ...steps] = lines;
    const message = `${steps.length ? [hello, ...steps.map((s, i) => `${i + 1}. ${s}`)].join('\n') : hello}\n\n${t('The link works once, for 7 days. Do not pass it on.')}`;
    const words = el('textarea', { readOnly: true, value: message, rows: 9, ariaLabel: 'The invitation' });
    words.dataset.own = '';
    const take = button('Copy the message', null, 'op-main'); take.onclick = copy(() => words.value, take, 'Copy the message');
    const joined = text('', 'us-in'); joined.setAttribute('role', 'status');
    const watch = setInterval(async () => {
      if (!joined.isConnected) return clearInterval(watch);
      const now = (await api('/api/users').catch(() => [])).find((u) => u.id === user.id);
      if (now && !now.linkEnds) { clearInterval(watch); joined.textContent = `${now.name} is in.`; }
      return undefined;
    }, 4000);
    return [
      text('Send this only to them, for example in a chat. Whoever opens the link first gets the account.'), words,
      el('div', { className: 'us-line' }, take, ...(navigator.share ? [button('Share', () => navigator.share({ text: message }).catch(() => {}), 'op-small', 'share-network')] : [])),
      el('details', { className: 'us-code' }, el('summary', { textContent: 'They are next to you? Show the code' }), code(url)), joined,
    ];
  }

  // ── Adding someone, step by step ──
  async function add() {
    const d = dialog('Add someone');
    const who = { name: '', days: null, access: { files: 'look' }, outside: true, share: '' };
    const bars = el('div', { className: 'us-bars', ariaHidden: 'true' }, ...[0, 1, 2, 3].map(() => el('i')));
    d.box.querySelector('.us-head').after(bars);
    let step = 0, place = null;
    api('/api/private-access').then((s) => { place = s; if (step === 2) draw(); }, () => { place = {}; if (step === 2) draw(); });
    const address = () => (place?.step === 'ready' ? place.url : location.origin);

    const STEPS = [
      ['Who is it?', () => {
        const name = el('input', { type: 'text', id: 'us-name', maxLength: 60, autocomplete: 'off', value: who.name, placeholder: 'Ann', oninput: () => { who.name = name.value; } });
        name.dataset.focus = '';
        name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); next(); } };
        return [el('label', { htmlFor: 'us-name', textContent: 'Name' }), name, el('b', { className: 'us-label', textContent: 'How long do they get access?' }),
          segments('How long do they get access?', LASTING, who.days, (v) => { who.days = v; }), text('You can change or end it at any time.')];
      }],
      ['What may they do?', () => [accessForm(who.access)]],
      ['Let them in', () => {
        if (!place) return [text('Looking for Tailscale…')];
        if (place.step !== 'ready') return [text('Your dashboard only opens on this computer right now. For other devices, turn on Tailscale first: it is free and takes a few minutes.'),
          el('a', { className: 'op-main', href: '/tailscale', textContent: 'Set up Tailscale' }), text('Do they use this computer? Then just go on.')];
        const link = el('input', { type: 'text', id: 'us-share', value: who.share, placeholder: 'https://login.tailscale.com/…', autocomplete: 'off', spellcheck: false, oninput: () => { who.share = link.value.trim(); check(); } });
        const said = text('', 'us-in'); said.setAttribute('role', 'status');
        const check = () => { said.textContent = !who.share ? '' : goodShare(who.share) ? 'Good. It goes into the invitation.' : 'That is not a Tailscale link. It starts with https://login.tailscale.com/'; said.classList.toggle('is-bad', Boolean(who.share) && !goodShare(who.share)); };
        check();
        const machine = el('b', { textContent: place.self?.name || new URL(place.url).hostname.split('.')[0] }); machine.dataset.own = '';
        return [
          segments('Where are they?', [[true, 'Someone else'], [false, 'Already in my Tailscale']], who.outside, (v) => { who.outside = v; draw(); }),
          ...(who.outside ? [
            text('Your dashboard is private, so Tailscale has to let them in as well. They get this one computer, never your other devices.'),
            el('ol', { className: 'us-how' },
              el('li', {}, el('span', { textContent: 'Open your list of computers in Tailscale.' }), el('a', { className: 'op-small', href: 'https://console.tailscale.com/admin/machines', target: '_blank', rel: 'noopener noreferrer', textContent: 'Open Tailscale' })),
              el('li', {}, el('span', { textContent: 'Find this computer, press ⋯ next to it, then Share:' }), ' ', machine),
              el('li', {}, el('span', { textContent: 'Choose Copy invite link, copy it, and paste it here.' }), link)),
            said, text('Other programs on this computer that are open on the network can be reached too. They keep their own passwords.'),
          ] : [text('For a device that is signed in to your own Tailscale account, or a person you invited there. Nothing to do here.')]),
        ];
      }],
      ['Send the invitation', () => invitation({ user: who.user, link: who.link, address: address(), share: goodShare(who.share) ? who.share : '', outside: who.outside && place?.step === 'ready' })],
    ];
    const goodShare = (v) => { try { const u = new URL(v); return u.protocol === 'https:' && /(^|\.)tailscale\.com$/.test(u.hostname) && !/\s/.test(v); } catch { return false; } };

    function draw() {
      const [title, make] = STEPS[step];
      d.head.textContent = title;
      [...bars.children].forEach((b, i) => b.classList.toggle('on', i <= step));
      d.body.replaceChildren(...make());
      const last = step === 3;
      const go = button(last ? 'Done' : step === 2 ? 'Make the invitation' : 'Continue', last ? d.close : next, 'op-main');
      d.foot.replaceChildren(...(step && !last ? [button('Back', () => { step -= 1; draw(); })] : []), go);
      d.body.scrollTop = 0;
      (d.body.querySelector('[data-focus]') || go).focus({ preventScroll: true });
    }
    const next = attempt(async () => {
      if (step === 0 && !who.name.trim()) { toast('Enter a name.'); return d.body.querySelector('input').focus(); }
      if (step === 1 && who.access.folders && !who.access.folders.length) throw new Error('Choose at least one folder.');
      if (step === 2) {
        const go = d.foot.lastChild;
        go.disabled = true;
        try { Object.assign(who, await api('/api/users', 'POST', { name: who.name, access: who.access, days: who.days })); } finally { go.disabled = false; }
      }
      step += 1;
      return draw();
    });
    draw();
  }

  // ── One person ──
  function edit(u) {
    const d = dialog(u.name);
    d.head.dataset.own = '';
    const access = structuredClone(u.access), change = {};
    const name = el('input', { type: 'text', id: 'us-edit-name', maxLength: 60, value: u.name, autocomplete: 'off' });
    const facts = el('div', { className: 'op-text' }, el('b', { textContent: u.email || u.name }), el('small', { textContent: status(u) }));
    facts.firstChild.dataset.own = '';
    const ends = text(u.endsAt ? `Now until ${day(u.endsAt)}` : '');
    const act = (work, said) => attempt(async () => { await work(); toast(said); d.close(); });
    const newLink = attempt(async () => {
      const [{ user, link }, place] = await Promise.all([api(`/api/users/${u.id}/link`, 'POST'), api('/api/private-access').catch(() => ({}))]);
      const ready = place.step === 'ready';
      d.body.replaceChildren(...invitation({ user, link, address: ready ? place.url : location.origin, share: '', outside: ready && user.state === 'invited' }));
      d.foot.replaceChildren(button('Done', d.close, 'op-main'));
    });
    const remove = button('Remove', null, 'op-small us-danger', 'trash');
    remove.onclick = () => { // a second press on the same button, so nobody is removed by accident
      if (remove.dataset.sure) return act(() => api(`/api/users/${u.id}`, 'DELETE'), `${u.name} was removed`)();
      remove.dataset.sure = '1';
      remove.lastChild.textContent = 'Press again to remove them and their chats';
      return undefined;
    };
    d.body.append(
      el('div', { className: 'us-top' }, avatar(u, 56), facts),
      el('label', { htmlFor: 'us-edit-name', textContent: 'Name' }), name,
      el('b', { className: 'us-label', textContent: 'What may they do?' }), accessForm(access),
      el('b', { className: 'us-label', textContent: 'How long do they get access?' }), segments('How long do they get access?', LASTING, u.endsAt ? undefined : null, (v) => { change.days = v; }), ends,
      el('b', { className: 'us-label', textContent: 'More' }),
      el('div', { className: 'us-line' },
        button(u.state === 'invited' ? 'New invitation' : 'New password link', newLink, 'op-small', 'link'),
        ...(u.state === 'invited' ? [] : [
          u.state === 'paused' ? button('Let them in again', act(() => api(`/api/users/${u.id}`, 'PATCH', { paused: false }), `${u.name} can sign in again`), 'op-small', 'play')
            : button('Pause', act(() => api(`/api/users/${u.id}`, 'PATCH', { paused: true }), `${u.name} is paused`), 'op-small', 'pause'),
          button('Sign out everywhere', act(() => api(`/api/users/${u.id}/sign-out`, 'POST'), `${u.name} is signed out everywhere`), 'op-small', 'sign-out'),
        ]), remove),
    );
    d.foot.append(button('Cancel', d.close), button('Save', act(() => {
      if (access.folders && !access.folders.length) throw new Error('Choose at least one folder.');
      return api(`/api/users/${u.id}`, 'PATCH', { ...change, access, name: name.value });
    }, 'Saved'), 'op-main'));
  }

  // ── The page ──
  let me = null, shown = '';
  function card(u) {
    const row = el('button', { type: 'button', className: 'us-person', onclick: () => edit(u) });
    const name = el('b', { textContent: u.name }); name.dataset.own = '';
    const face = el('span', { className: `us-face${u.online && u.state === 'active' ? ' is-on' : ''}` }, avatar(u, 46));
    row.append(face, el('span', { className: 'op-text' }, name, el('small', { textContent: status(u) }), chips(u.access)), icon('caret-right'));
    row.classList.toggle('is-off', ['paused', 'ended'].includes(u.state));
    return el('li', {}, row);
  }
  async function refresh() {
    if (!me?.owner || document.hidden || document.querySelector('.us-dialog')) return;
    const list = (await api('/api/users').catch(() => null))?.filter((u) => !u.owner);
    if (!list) return;
    const now = JSON.stringify(list.map((u) => [u, status(u)]));
    if (now === shown) return; // keeps the focus where it is
    shown = now;
    document.querySelector('.us-list').replaceChildren(...list.map(card));
    document.querySelector('.us-empty').hidden = list.length > 0;
  }
  function remember(user) {
    Object.assign(me, user);
    window.dispatchEvent(new CustomEvent('maximus-me', { detail: me })); // the left panel shows the new picture
    return me;
  }
  const start = attempt(async () => {
    me = await api('/api/me');
    People.look($('look'), me, async (change) => remember((await ('picture' in change
      ? change.picture ? api('/api/me/picture', 'PUT', { data: change.picture.split(',')[1] }) : api('/api/me/picture', 'DELETE')
      : api('/api/me', 'PATCH', change))).user));
    $('name').value = me.name;
    $('email').textContent = me.email;
    $('for').value = me.email;
    for (const id of ['add', 'people']) $(id).hidden = !me.owner;
    if (!me.owner) {
      $('mine').hidden = false;
      $('mine').querySelector('.us-pad').append(chips(me.access), text(me.endsAt ? `Your access ends ${day(me.endsAt)}.` : 'Need more? Ask the owner of this dashboard.'));
    }
    await refresh();
    setInterval(refresh, 10_000);
  });
  document.addEventListener('visibilitychange', refresh);
  $('add').onclick = add;
  document.querySelector('[data-add]').onclick = add;
  $('rename').onsubmit = (e) => { e.preventDefault(); attempt(async () => { remember((await api('/api/me', 'PATCH', { name: $('name').value })).user); toast('Saved'); })(); };
  $('password').onsubmit = (e) => {
    e.preventDefault();
    attempt(async () => { await api('/api/me/password', 'POST', { current: $('current').value, password: $('fresh').value }); e.target.reset(); $('for').value = me.email; e.target.closest('details').open = false; toast('Password changed'); })();
  };
  $('others').onclick = attempt(async () => { await api('/api/me/sign-out', 'POST'); toast('Your other devices are signed out'); });
  start();
})();
