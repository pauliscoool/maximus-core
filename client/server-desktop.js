// The Server Desktop page: a guided setup that fits the computer the dashboard runs on, and after that its live screen.
// Linux: the picture is Selkies' own page in a frame (server/server-desktop.js passes it on). Windows and Mac: noVNC draws it.
(() => {
  const $ = (id) => document.getElementById(id);
  const API = '/api/server-desktop';
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const icon = (name) => { const i = el('i', { className: `ph ph-${name}` }); i.setAttribute('aria-hidden', 'true'); return i; };
  const text = (textContent, className = '') => el('p', { textContent, className });
  let now = null; // the last answer of the server
  let timer = 0;
  if (location.hash === '#window') document.body.classList.add('sd-window', 'sd-full');

  async function ask(path = '', body, method = body ? 'POST' : 'GET') {
    let res, data;
    try {
      res = await fetch(API + path, { method, cache: 'no-store', ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
      data = await res.json();
    } catch { throw new Error('Could not reach the dashboard. Is it still running?'); }
    if (!res.ok) throw new Error(data.error || 'That did not work. Try again.');
    now = data;
    return data;
  }

  // ── The live screen ──
  /** Fills the box with the picture and a cover over it. Returns say(message, button, work) for that cover; no message takes it away. */
  function covered(host, picture) {
    const words = text('');
    const button = el('button', { type: 'button', className: 'pa-btn' });
    const cover = el('div', { className: 'sd-say' }, icon('monitor'), words, button);
    host.replaceChildren(picture, cover);
    return (message, label, work) => {
      cover.classList.toggle('is-gone', !message);
      if (!message) return;
      cover.querySelector('form')?.remove();
      words.textContent = message;
      button.hidden = !label;
      button.textContent = label || '';
      button.onclick = work;
    };
  }
  const isLinux = () => now.computer.platform === 'linux';
  const screenView = (...args) => (isLinux() ? selkiesView : vncView)(...args);

  // Windows and Mac, through the computer's own VNC server.
  let login = null; // the owner's account on a Mac: only in this page, gone when it closes
  function vncView(host, { onState }) {
    const box = el('div', { className: 'sd-vnc' });
    const say = covered(host, box);
    const keys = el('textarea', { className: 'sd-keys', ariaLabel: 'Keyboard', autocapitalize: 'off', autocomplete: 'off', spellcheck: false, tabIndex: -1 });
    host.append(keys);
    let rfb = null, turn = 0, tries = 0, seen = 0, clip = '', codes = null;

    function close() { const old = rfb; rfb = null; old?.disconnect(); }
    function place() {
      if (!rfb) return;
      const { lookOnly, quality } = now.settings;
      rfb.viewOnly = lookOnly;
      [rfb.qualityLevel, rfb.compressionLevel] = { auto: [8, 2], sharp: [9, 2], smooth: [6, 1], save: [1, 9] }[quality];
    }
    async function connect() {
      const mine = ++turn;
      close();
      onState('busy');
      say(tries ? 'Connecting again…' : 'Opening the desktop…');
      let RFB, password;
      try {
        ({ password } = await ask('/start', {}));
        [{ default: RFB }, { default: codes }] = await Promise.all(['rfb', 'input/keysymdef'].map((f) => import(`${API}/novnc/core/${f}.js`)));
      } catch (err) { return mine === turn && lost(err.message); }
      if (mine !== turn) return;
      const it = rfb = new RFB(box, `${location.origin.replace(/^http/, 'ws')}${API}/view/live`, { credentials: password ? { password } : login || {} });
      const on = (name, work) => it.addEventListener(name, (e) => { if (it === rfb) work(e.detail); });
      it.scaleViewport = true;
      it.background = 'transparent';
      place();
      on('connect', () => { seen = Date.now(); say(''); onState('live', null); if (document.activeElement === document.body) it.focus(); });
      on('credentialsrequired', ({ types }) => signIn(types));
      on('securityfailure', () => (login ? signIn(Object.keys(login), 'That name or password is not right.') : lost('The desktop program did not accept the connection. Remove Server Desktop in its settings, then set it up again.')));
      on('disconnect', () => {
        rfb = null;
        if (Date.now() - seen > 20_000) tries = 0;
        if (tries++ >= 4) return lost('The connection keeps dropping. Try again in a moment.');
        onState('busy');
        setTimeout(() => { if (mine === turn) connect(); }, 1000 * tries);
      });
      on('clipboard', async ({ text: copied }) => {
        if (!now.settings.clipboard) return;
        if (copied.includes('?')) copied = (await ask('/clipboard', {}).catch(() => null))?.text || copied; // "?" can stand for a letter VNC does not know
        if (copied === clip) return;
        clip = copied;
        navigator.clipboard?.writeText(copied).catch(() => {});
      });
    }
    function signIn(types, wrong = '') {
      close();
      login = null;
      onState('off');
      say('Sign in with your account on that computer. The password is not saved.');
      const field = (name, label, type) => el('input', { name, type, placeholder: label, ariaLabel: label, required: true, autocapitalize: 'off', autocomplete: name === 'username' ? 'username' : 'current-password' });
      const form = el('form', { className: 'sd-login' }, ...(types.includes('username') ? [field('username', 'Account name', 'text')] : []), field('password', 'Password', 'password'),
        el('button', { className: 'pa-btn', textContent: 'Sign in' }), ...(wrong ? [text(wrong, 'sd-wrong')] : []));
      form.onsubmit = (e) => { e.preventDefault(); login = Object.fromEntries(new FormData(form)); tries = 0; connect(); };
      host.querySelector('.sd-say').append(form);
      form.elements[0].focus({ preventScroll: true });
    }
    function lost(message) {
      close();
      onState('off');
      say(message, 'Try again', () => { tries = 0; connect(); });
    }
    // What you copied here goes over when you go into the picture.
    async function hand() {
      if (!rfb || !now.settings.clipboard || now.settings.lookOnly) return;
      const mine = await navigator.clipboard?.readText().catch(() => '');
      if (!mine || mine === clip) return;
      clip = mine;
      if (/[^\0-\xff]/.test(mine) && await ask('/clipboard', { text: mine }).catch(() => null)) return;
      rfb?.clipboardPasteFrom(mine);
    }
    for (const at of ['focusin', 'pointerdown']) box.addEventListener(at, hand, true);
    window.addEventListener('focus', hand);

    // Phones only open their keyboard for a text field, and may rewrite a word while you type: the difference is sent.
    const FILL = '_'.repeat(50); // so Backspace always has something to take away
    let before = keys.value = FILL;
    const press = (code) => { if (code) rfb?.sendKey(code, null); };
    keys.oninput = () => {
      const after = keys.value;
      let same = 0;
      while (same < before.length && before[same] === after[same]) same++;
      for (let i = before.length; i > same; i--) press(0xff08);
      for (const letter of after.slice(same)) press(letter === '\n' ? 0xff0d : codes.lookup(letter.codePointAt(0)));
      before = after;
      if (after.length < 10 || after.length > 400 || after.endsWith('\n')) before = keys.value = FILL;
    };
    return {
      connect() { tries = 0; connect(); },
      wait() { onState('off'); say('The desktop is not started.', 'Start', () => connect()); },
      place,
      keyboard() { keys.focus({ preventScroll: true }); },
      end() { turn += 1; close(); window.removeEventListener('focus', hand); host.replaceChildren(); },
    };
  }

  function selkiesView(host, { onState }) {
    const frame = el('iframe', { title: 'The screen of this computer', allow: 'clipboard-read; clipboard-write; autoplay' });
    // The program draws hard square dots, which makes text jagged as soon as the picture is not shown at exactly its own size.
    frame.onload = () => frame.contentDocument?.head?.append(el('style', { textContent: '#videoStream, canvas { image-rendering: auto !important; }' }));
    const clip = el('div', { className: 'sd-clip' }, frame);
    const say = covered(host, clip);
    let watch = 0, tries = 0, gone = false, turn = 0, base = 0, settle = 0, showing = false;
    // The program always sends every screen in one picture. For one screen the rest is cut off around it.
    // It fits the picture into its page only once, so the page keeps the size it opened with (base) and is scaled from there.
    function place() {
      const all = now?.computer.picture;
      frame.inert = now?.settings.lookOnly === true;
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      if (!all) { // Wayland doesn't tell the sizes
        clip.style.cssText = 'inset:0';
        frame.style.cssText = 'width:100%;height:100%;left:0;top:0';
        return;
      }
      const one = all.screens.length > 1 && all.screens.find((s) => s.name === now.settings.screen) || { x: 0, y: 0, width: all.width, height: all.height };
      const by = Math.min(w / one.width, h / one.height);
      base ||= by;
      clip.style.cssText = `width:${one.width * by}px;height:${one.height * by}px;left:${(w - one.width * by) / 2}px;top:${(h - one.height * by) / 2}px`;
      frame.style.cssText = `width:${all.width * base}px;height:${all.height * base}px;left:${-one.x * by}px;top:${-one.y * by}px;transform:scale(${by / base})`;
    }
    const resized = new ResizeObserver(() => {
      place();
      clearTimeout(settle);
      if (now && !now.computer.picture && showing) settle = setTimeout(connect, 500);
    });
    resized.observe(host);

    async function connect() {
      const mine = ++turn;
      clearInterval(watch);
      onState('busy');
      showing = false;
      say(tries ? 'Connecting again…' : 'Opening the desktop…');
      try { await ask('/start', {}); } catch (err) { return mine === turn && !gone && lost(err.message); }
      if (gone || mine !== turn) return;
      base = 0;
      place();
      frame.src = `${API}/view/?t=${Date.now()}`;
      const from = Date.now();
      let seen = 0, missing = 0, told = false, first = '';
      watch = setInterval(() => {
        let live = false, shown = false, info = null, size = '';
        try {
          const inside = frame.contentWindow;
          live = inside.selkiesTransport?.readyState === 1;
          shown = !['', 'unknown', undefined].includes(inside.stream_client?.decoder); // it decoded a picture
          const { videoWidth, videoHeight } = inside.document.getElementById('videoStream');
          if (videoWidth) size = `${videoWidth}x${videoHeight}`;
          info = inside.stream_info; // how it is made: only the first viewer hears that
        } catch {}
        if (live && shown) {
          missing = 0;
          first ||= size;
          if (size && size !== first) return connect(); // the real screen got another size
          if (info && !told) { told = true; onState('live', info); }
          if (!seen) { seen = Date.now(); showing = true; say(''); if (!told) onState('live', info); if (!gone && document.activeElement === document.body) frame.focus(); }
          if (Date.now() - seen > 20_000) tries = 0;
          return;
        }
        missing ||= Date.now();
        if (seen ? Date.now() - missing > 5000 : Date.now() - from > 20_000) {
          clearInterval(watch);
          if (live) lost('This browser gets the picture but can not show it. Update it, or use Chrome, Edge, Firefox or Safari.');
          else retry();
        } else if (seen) onState('busy');
      }, 500);
    }
    function retry() {
      if (tries++ >= 4) return lost('The connection keeps dropping. Try again in a moment.');
      setTimeout(() => { if (!gone) connect(); }, 1000 * tries);
    }
    function lost(message) {
      clearInterval(watch);
      onState('off');
      say(message, 'Try again', () => { tries = 0; connect(); });
    }
    return {
      connect() { tries = 0; connect(); },
      wait() { onState('off'); say('The desktop is not started.', 'Start', () => connect()); },
      place,
      // Straight into the frame, so a phone still counts it as your own tap and opens its keyboard.
      keyboard() { frame.contentDocument?.getElementById('keyboard-input-assist')?.focus(); },
      size: () => ({ width: host.clientWidth * devicePixelRatio, height: host.clientHeight * devicePixelRatio }),
      end() { gone = true; turn += 1; clearInterval(watch); clearTimeout(settle); resized.disconnect(); host.replaceChildren(); },
    };
  }

  // ── The guide ──
  const steps = () => ['Check this computer', now.computer.platform === 'darwin' ? 'Switch on Screen Sharing' : 'Install the desktop program', 'Test the picture', 'Open your desktop'];
  const AT = { check: 0, install: 1, installing: 1, installfailed: 1, test: 2 };
  const TITLE = { check: 'Not possible yet', install: 'Ready to set up', installing: 'Installing…', installfailed: 'Something went wrong', test: 'Almost there' };
  let test = null, drawn = '';
  const button = (label, work, plain) => {
    const b = el('button', { type: 'button', className: plain ? 'pa-btn plain' : 'pa-btn', textContent: label });
    b.onclick = async () => {
      b.disabled = true;
      try { await work(); } catch (err) { b.disabled = false; b.closest('.pa-main').append(text(err.message, 'sd-wrong')); }
    };
    return b;
  };
  const row = (...buttons) => el('div', { className: 'pa-row' }, ...buttons);
  const install = () => ask('/install', {}).then(draw);

  const PROBLEM = {
    system: () => [text('Server Desktop works on Linux, Windows and Mac. This computer runs something else.')],
    taken: () => [text('TightVNC is already on this computer and was not set up here, so it is left alone. Remove it in the settings of Windows under Apps, then check again.'), row(button('Check again', look))],
    processor: () => [text('The desktop program is not made for the processor in this computer, so nothing is installed.')],
    nodesktop: () => [
      text('No desktop is open on this computer right now. Sign in once on its own screen, and this page goes on by itself.'),
      text('Does it restart by itself now and then? Switch on automatic sign-in in the settings of its system, or the desktop stays closed until somebody signs in.'),
      text('A server that only shows black text has no desktop. Then there is nothing to show, and nothing is installed.'),
    ],
    space: (c) => [text(`There is only ${c.free} MB free on this computer. It needs 400 MB. Make some room, then check again.`), row(button('Check again', look))],
  };
  const BODY = {
    check: (s) => PROBLEM[s.problem](s.computer),
    install: (s) => (s.computer.platform === 'win32' ? [
      text('TightVNC is a free, open source program that shares the screen. The dashboard downloads it from its official place (2.5 MB) and checks it. It only answers this computer itself, never the network.'),
      text('Windows then asks once if it may be installed, on the screen of the computer. Be there for this step and choose Yes.'),
      text('Server Desktop is new on Windows (Beta).'),
      row(button('Install', install)),
    ] : s.computer.platform === 'darwin' ? [
      text('A Mac can share its screen without any extra program. Press the button: the settings open on the screen of the Mac. Switch on Screen Sharing there, and this page goes on by itself.'),
      text('Good to know: while it is on, other devices in your own network can ask for the screen too. They need the name and password of an account on the Mac.'),
      text('Server Desktop is new on Macs (Beta).'),
      row(button('Open the settings on the Mac', () => ask('/install', {}))),
    ] : [
      text('Selkies is a free, open source program that sends the screen to your browser. The dashboard downloads it from its official place (48 MB), checks it and puts it in its own folder. No password, and nothing else on this computer changes.'),
      ...(s.computer.session === 'wayland' ? [text('This desktop uses Wayland. That is new here (Beta): the computer may ask on its own screen if sharing is OK, so be near it the first time. If it does not work, sign out there and choose the Xorg or X11 session on the sign-in screen.')] : []),
      row(button('Install', install)),
    ]),
    installing: (s) => {
      if (s.say === 'Asking') return [text('Windows is asking for permission on the screen of the computer. Choose Yes there. Nothing to see? Look for a shield in the taskbar.')];
      const bar = el('i');
      bar.style.width = `${s.percent}%`;
      return [text(s.say === 'Unpacking' ? 'Unpacking…' : 'Downloading…'), el('div', { className: 'sd-bar', role: 'progressbar', ariaValueNow: s.percent, ariaLabel: 'Installing' }, bar)];
    },
    installfailed: (s) => [text(s.message, 'sd-wrong'), row(button('Try again', install))],
    test: () => {
      const box = el('div', { className: 'sd-try' });
      const result = text(isLinux() ? 'Starting it for the first time…' : '');
      const yes = button('This is my desktop', async () => { await ask('/done', {}); test?.end(); test = null; draw(); });
      yes.disabled = true;
      test = screenView(box, {
        onState(is, info) {
          if (is !== 'live') return;
          yes.disabled = false;
          result.textContent = !info ? 'It works.' : info.hardware ? `It works. The graphics card (${info.gpu}) does the work, so it stays light and smooth.` : 'It works. The processor does the work: a little heavier, but fine.';
        },
      });
      test.connect();
      return [text('Below you should see the screen of this computer. Move the mouse over it to try it.'), box, result, row(yes)];
    },
  };

  function facts(c) {
    const item = (name, title, detail, own) => {
      const b = el('b', { textContent: title });
      if (own) b.dataset.own = '';
      return el('li', {}, icon(name), el('div', { className: 'op-text' }, b, el('small', { textContent: detail })));
    };
    const list = [item('hard-drives', c.name, c.system, true)];
    if (c.session) list.push(item('app-window', c.session === 'wayland' ? 'Desktop with Wayland' : 'Desktop with X11', c.desktop || 'Open and ready'));
    for (const s of c.picture?.screens || []) list.push(item('monitor', s.name, `${s.width} × ${s.height}`, true));
    if (c.graphics) list.push(item('graphics-card', c.graphics, 'Graphics card: used when it can, so the processor stays free', true));
    if (c.platform === 'linux') list.push(item('hard-drive', `${(c.free / 1000).toFixed(1)} GB free`, 'It needs 0.4 GB'));
    $('facts').replaceChildren(...list);
  }

  function draw() {
    clearTimeout(timer);
    const s = now;
    if (s.step === 'ready') return open();
    document.body.classList.remove('sd-on');
    $('view').hidden = $('tools').hidden = true;
    $('guide').hidden = false;
    facts(s.computer);
    for (const line of document.querySelectorAll('.sd-help [data-mac]')) line.hidden = (line.dataset.mac === 'yes') !== (s.computer.platform === 'darwin');
    $('state').textContent = TITLE[s.step];
    const key = JSON.stringify([s.step, s.problem, s.message, s.percent, s.say]);
    if (key !== drawn) {
      drawn = key;
      test?.end();
      test = null;
      const at = AT[s.step];
      $('steps').replaceChildren(...steps().map((title, i) => {
        const main = el('div', { className: 'pa-main' }, el('div', { className: 'pa-title', textContent: title }));
        const step = el('div', { className: `pa-step ${i < at ? 'done' : i === at ? 'now' : 'later'}` }, el('div', { className: 'pa-dot', textContent: i < at ? '✓' : i + 1 }), main);
        if (i === at) { main.append(...BODY[s.step](s)); step.setAttribute('aria-current', 'step'); }
        return step;
      }));
    }
    if (s.step === 'installing') timer = setTimeout(look, 700);
    else if (s.problem === 'nodesktop') timer = setTimeout(look, 5000);
    else if (s.step === 'install' && s.computer.platform === 'darwin') timer = setTimeout(look, 3000); // until it is switched on
  }
  async function look() {
    try { await ask(); draw(); } catch (err) {
      $('guide').hidden = false;
      $('state').textContent = err.message;
      timer = setTimeout(look, 3000);
    }
  }

  // ── After the setup ──
  let live = null;
  const meter = connectionMeter($('live'), $('delay'), () => {
    try { return $('stage').querySelector('iframe').contentWindow.stream_client.connection === 'poor'; } catch { return false; }
  });
  function open() {
    if (live) return;
    $('guide').hidden = true;
    $('view').hidden = $('tools').hidden = false;
    document.body.classList.add('sd-on');
    live = screenView($('stage'), { onState: (is) => meter(is, is === 'busy' ? 'Connecting' : 'Not connected') });
    if (now.settings.autoStart || document.body.classList.contains('sd-window')) live.connect(); else live.wait();
  }

  async function change(path, body, method) {
    const note = $('panel').querySelector('.sd-wrong');
    note.textContent = '';
    try {
      await ask(path, body, method);
      live.place();
      if (isLinux() && ['quality', 'clipboard', 'sound'].some((k) => k in body) && $('live').dataset.is !== 'off') live.connect(); // it started anew with these
    } catch (err) { note.textContent = err.message; }
    panel();
  }
  const set = (values) => change('/settings', values, 'PUT');

  function panel() {
    const { settings: own, computer: c } = now;
    const choice = (key, title, detail) => {
      const b = el('button', { type: 'button', className: 'op-switch', role: 'switch', ariaChecked: String(own[key]), ariaLabel: title });
      b.onclick = () => { b.disabled = true; set({ [key]: !own[key] }); };
      return el('div', { className: 'sd-row' }, el('div', {}, el('b', { textContent: title }), el('small', { textContent: detail })), b);
    };
    const pick = (title, options, value, work) => {
      const select = el('select', {}, ...options.map(([v, label]) => el('option', { value: v, textContent: label })));
      select.value = value;
      select.onchange = () => { select.disabled = true; work(select.value); };
      return el('label', { className: 'sd-pick' }, el('span', { textContent: title }), select);
    };
    const looks = { auto: 'Auto', sharp: 'Sharp', smooth: 'Smooth', save: 'Save data' };
    const about = { auto: 'Finds the best balance for your connection.', sharp: 'Clear small text. Needs a good connection.', smooth: 'For moving pictures and video.', save: 'For slow or mobile internet.' };
    const quality = el('div', { className: 'op-seg', role: 'group', ariaLabel: 'Picture quality' }, ...Object.entries(looks).map(([id, label]) => {
      const b = el('button', { type: 'button', textContent: label, ariaPressed: String(own.quality === id) });
      b.onclick = () => set({ quality: id });
      return b;
    }));
    const parts = [text('', 'sd-note sd-wrong'), el('h2', { textContent: 'Picture quality' }), quality, text(about[own.quality], 'sd-note')];

    const all = c.picture?.screens || [];
    const one = all.find((s) => s.name === own.screen) || all.find((s) => s.primary) || all[0];
    if (all.length > 1 || one?.sizes.length > 1) {
      parts.push(el('h2', { textContent: 'Screen' }));
      if (all.length > 1) parts.push(pick('Show', [['', 'All screens'], ...all.map((s) => [s.name, `${s.name} (${s.width} × ${s.height})`])], all.some((s) => s.name === own.screen) ? own.screen : '', (screen) => set({ screen })));
      const size = (s) => `${s.width}x${s.height}`;
      const resize = (value) => { const [width, height] = value.split('x').map(Number); change('/size', { screen: one.name, width, height }); };
      if (one.sizes.length > 1) {
        const normal = own.normalSize?.screen === one.name ? size(own.normalSize) : size(one);
        parts.push(pick(all.length > 1 ? `Size of ${one.name}` : 'Size', one.sizes.map((s) => [size(s), `${s.width} × ${s.height}${size(s) === normal ? ' ★' : ''}`]), size(one), resize));
        const fit = el('button', { type: 'button', className: 'op-small', textContent: 'Fit to my window' });
        fit.onclick = () => {
          const w = live.size();
          const far = (s) => 4 * Math.abs(Math.log(s.width / s.height / (w.width / w.height))) + Math.abs(Math.log(s.width * s.height / (w.width * w.height))) / 2;
          resize(size(one.sizes.reduce((a, b) => (far(b) < far(a) ? b : a))));
        };
        parts.push(el('div', { className: 'sd-row' }, fit), text('This changes the real screen too. The star is its normal size.', 'sd-note'));
      }
    }
    parts.push(
      el('h2', { textContent: 'Using it' }),
      choice('lookOnly', 'Look only', 'Your mouse and keyboard do nothing there.'),
      choice('clipboard', 'Shared copy and paste', 'Copy on one computer, paste on the other.'),
      ...(c.sound || own.sound ? [choice('sound', 'Sound', 'Hear the sound of that computer here.')] : []),
      el('h2', { textContent: 'Starting and stopping' }),
      choice('autoStart', 'Start when I open this page', 'Off: you press Start first.'),
      ...(isLinux() ? [choice('stopIdle', 'Stop when nobody is watching', 'After one minute, so it costs nothing.')] : []),
      el('h2', { textContent: 'Remove' }),
      text({
        linux: 'Takes the program and these settings off this computer, and puts the screen back to its normal size.',
        win32: 'Takes the program and these settings off this computer. Windows asks for permission once more, on its own screen.',
        darwin: 'Forgets these settings. Screen Sharing itself you switch off on the Mac: System Settings, General, Sharing.',
      }[c.platform], 'sd-note'),
    );
    const away = el('button', { type: 'button', className: 'op-small', textContent: 'Remove Server Desktop' });
    away.onclick = async () => {
      if (!confirm('Remove Server Desktop from this computer? You can set it up again later.')) return;
      away.disabled = true;
      if (isLinux()) live.end(); // on Windows the picture stays: the permission question can be answered in it
      try { await ask('/remove', {}); } catch (err) { alert(err.message); await ask().catch(() => {}); }
      live.end();
      meter('off');
      live = login = null;
      gear(false);
      if (document.body.classList.contains('sd-full')) full(false);
      drawn = '';
      draw();
    };
    parts.push(el('div', { className: 'sd-row' }, away));
    const top = $('panel').scrollTop;
    $('panel').replaceChildren(...parts);
    $('panel').scrollTop = top;
  }

  function gear(on) {
    $('panel').hidden = !on;
    $('gear').setAttribute('aria-expanded', String(on));
    if (on) { panel(); ask().then(panel).catch(() => {}); } // screens may have changed since
  }
  // Not the browser's own full screen: some browsers warn that a page showing another desktop is a scam. F11 does the rest.
  function full(on) {
    document.body.classList.toggle('sd-full', on);
    if (on) $('stage').querySelector('iframe')?.focus();
  }
  const small = (name, label, className, work) => {
    const b = el('button', { type: 'button', className, title: label, ariaLabel: label, onclick: work }, icon(name));
    return b;
  };
  document.body.append(el('div', { className: 'sd-float' }, small('keyboard', 'Keyboard', 'sd-touch', () => live?.keyboard()), small('arrows-in', 'Leave full screen', 'sd-leave', () => full(false))));
  $('keys').onclick = () => live?.keyboard();
  $('again').onclick = () => live?.connect();
  $('full').onclick = () => full(true);
  $('gear').onclick = () => gear($('panel').hidden);
  $('out').onclick = () => window.open('/server-desktop#window', 'server-desktop', 'popup=yes,width=1280,height=800');

  look();
})();
