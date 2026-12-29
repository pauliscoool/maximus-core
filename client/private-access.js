// Guided Tailscale setup: does what it can by itself and shows the owner only what a person has to do. Used by the
// Tailscale page, the setup screen, Settings and the Android page: PrivateAccess.mount(element, { onReady, onState }).
window.PrivateAccess = {
  mount(box, { onReady, onState } = {}) {
    const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/private-access.css' });
    document.head.append(css);

    const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
    const text = (t) => el('p', { textContent: t });
    const row = (...children) => el('div', { className: 'pa-row' }, ...children);
    const own = (node) => { node.dataset.own = ''; return node; };
    const copyable = (value) => {
      const copy = el('button', { type: 'button', className: 'pa-btn plain', textContent: 'Copy' });
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(value); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it and copy'; }
        setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
      };
      return [own(el('code', { textContent: value })), row(copy)];
    };
    const link = (label, href, plain) => el('a', { className: `pa-btn${plain ? ' plain' : ''}`, href, target: '_blank', rel: 'noopener noreferrer', textContent: label });

    let shown = '';
    let auto = false; // the owner started the setup here: do every step that needs no person
    let pressed = false;
    let began = false;
    let timer;
    let gone = false;

    const button = (label, work) => {
      const b = el('button', { type: 'button', className: 'pa-btn', textContent: label });
      b.onclick = () => { b.disabled = true; b.textContent = 'One moment…'; work(); };
      return row(b);
    };
    const go = () => { auto = pressed = true; began = true; shown = ''; look(); };

    // ── The other devices ──
    const STORE = {
      android: ['Android', 'https://play.google.com/store/apps/details?id=com.tailscale.ipn'],
      iphone: ['iPhone or iPad', 'https://apps.apple.com/app/tailscale/id1470499037'],
      windows: ['Windows', 'https://tailscale.com/download/windows'],
      mac: ['Mac', 'https://tailscale.com/download/mac'],
      linux: ['Linux', 'https://tailscale.com/download/linux'],
    };
    let kind = /iPhone|iPad/.test(navigator.userAgent) ? 'iphone' : 'android';
    const code = (value, label) => {
      const holder = el('div', { className: 'pa-qr', role: 'img', ariaLabel: label });
      PrivateAccess.qr ||= new Promise((ok, fail) => { document.head.append(el('script', { src: '/lib/qrcode.js', onload: ok, onerror: fail })); });
      PrivateAccess.qr.then(() => {
        const q = qrcode(0, 'M'); // made here in the browser: the address is not sent anywhere
        q.addData(value); q.make();
        holder.innerHTML = q.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
      }, () => holder.remove());
      return holder;
    };
    const guide = (url) => {
      const tabs = el('div', { className: 'pa-tabs', role: 'group', ariaLabel: 'Which device?' });
      const list = el('ol', { className: 'pa-list' });
      const draw = () => {
        for (const b of tabs.children) b.setAttribute('aria-pressed', b.dataset.kind === kind);
        const [, store] = STORE[kind];
        const phone = kind === 'android' || kind === 'iphone';
        const item = (title, ...rest) => el('li', {}, el('b', { textContent: title }), ...rest);
        list.replaceChildren(
          phone
            ? item('Get the Tailscale app', text('Point the camera of your phone at this code, then install the app.'), code(store, 'Code that opens the Tailscale app in the store'), row(link(kind === 'android' ? 'Open Google Play' : 'Open the App Store', store, true)))
            : item('Get Tailscale on that computer', text('Open this address there and install it.'), ...copyable(store)),
          item('Sign in with the same account', text(phone
            ? 'Open the app and use the account you used on this computer. Say yes when it asks to add a VPN: that is the private connection.'
            : 'Use the account you used on this computer.')),
          item('Open your dashboard', text(phone ? 'Point the camera at this code, or type the address.' : 'Open this address in the browser there.'),
            ...(phone ? [code(url, 'Code that opens your dashboard')] : []), ...copyable(url)),
          item('Keep it as an app', text({
            android: 'In Chrome: press ⋮, then Add to Home screen.',
            iphone: 'In Safari: press Share, then Add to Home Screen.',
          }[kind] || 'In Chrome or Edge: open the menu and choose Install.')),
        );
      };
      for (const [id, [name]] of Object.entries(STORE)) {
        const b = el('button', { type: 'button', textContent: name, onclick: () => { kind = id; draw(); } });
        b.dataset.kind = id;
        tabs.append(b);
      }
      draw();
      return [tabs, list, el('p', { className: 'pa-phone' })];
    };

    // What to show inside the current step
    const UP = 'sudo tailscale up --operator=$USER'; // --operator lets the dashboard do the rest without a password
    const body = {
      install: (s) => {
        if (s.platform === 'win32') return [text('The dashboard downloads it from Tailscale and installs it. Windows asks once if that is OK: choose Yes.'), button('Set it up for me', go)];
        if (s.platform === 'linux') return [text('Paste this in a terminal on this computer. It asks for your password, then shows a link to sign in. The rest happens by itself.'), ...copyable(`curl -fsSL https://tailscale.com/install.sh | sh && ${UP}`)];
        return [text('Install it on this computer and open it. The rest happens here by itself.'), row(link('Get Tailscale', 'https://tailscale.com/download/mac'))];
      },
      installing: (s) => [text(s.asking
        ? 'Installing. Windows asks if that is OK: choose Yes. Nothing on the screen? Press the blinking shield in the taskbar.'
        : 'Downloading Tailscale…')],
      installfailed: (s) => [text(s.message), row(...button('Try again', go).children, link('Install it myself', 'https://tailscale.com/download/windows', true))],
      start: (s) => (s.platform === 'linux'
        ? [text('Tailscale is installed but not running. Paste this in a terminal:'), ...copyable('sudo systemctl enable --now tailscaled')]
        : auto ? [text('Tailscale is starting…')] : [text('Tailscale is installed but not open.'), button('Open Tailscale', go)]),
      signin: (s) => {
        if (s.url) return [text('Sign in on the page that opens, for example with Google. A new account is free. Then come back here.'), ...(s.platform === 'win32' ? [text('Tailscale may open a window of its own. You can close it.')] : []), row(link('Sign in to Tailscale', s.url))];
        if (s.platform === 'linux') return [text('Paste this in a terminal on this computer, then open the link it shows.'), ...copyable(UP)];
        return auto ? [text('Getting your sign-in link…')] : [text('Tailscale is installed. It only needs your account.'), button('Sign in', go)];
      },
      off: () => [text('Tailscale is switched off on this computer, so your other devices cannot reach it.'), button('Connect again', go)],
      enable: () => (auto ? [text('Making your private address…')] : [text('This makes a secure https address that only your own devices can open.'), button('Turn on private access', go)]),
      approve: (s) => [text('Tailscale asks you to allow https addresses once. Press the button, choose Enable, then come back here.'), row(link('Allow it', s.url))],
      permission: (s) => [text('Your computer wants your permission once. Paste this in a terminal:'), ...copyable(s.command), button('I did it', go)],
      failed: (s) => [text(s.message || 'That did not work.'), button('Try again', go)],
      ready: (s) => guide(s.url),
    };
    const STEPS = ['Get Tailscale on this computer', 'Sign in', 'Turn on private access', 'Open it on your phone or other devices'];
    const at = { install: 0, installing: 0, installfailed: 0, start: 1, signin: 1, off: 2, enable: 2, approve: 2, permission: 2, failed: 2, ready: 3 };

    function render(state) {
      const { self, devices, ...rest } = state;
      const key = JSON.stringify([rest, auto && state.step !== 'ready']);
      if (key !== shown) { // keeps focus and the Copied label while nothing changes
        shown = key;
        const now = at[state.step] ?? 2;
        box.replaceChildren(el('div', { className: 'pa' }, ...STEPS.map((title, i) => {
          const step = el('div', { className: `pa-step ${i < now ? 'done' : i === now ? 'now' : 'later'}` });
          const main = el('div', { className: 'pa-main' }, el('div', { className: 'pa-title', textContent: title }));
          if (i === now) main.append(...(body[state.step] || body.failed)(state));
          step.append(el('div', { className: 'pa-dot', textContent: i < now ? '✓' : i + 1 }), main);
          if (i === now) step.setAttribute('aria-current', 'step');
          return step;
        })));
        if (state.step === 'ready') onReady?.(state.url);
      }
      const phones = (devices || []).filter((d) => ['android', 'iOS'].includes(d.os));
      const line = box.querySelector('.pa-phone');
      const says = phones.length ? `Connected to your Tailscale: ${phones.map((d) => d.name).join(', ')}` : 'Your phone shows up here as soon as it is signed in.';
      if (line && line.textContent !== says) { line.textContent = says; line.classList.toggle('is-ok', phones.length > 0); }
      onState?.(state);
    }

    async function look() {
      clearTimeout(timer);
      if (document.hidden) { timer = setTimeout(look, 2000); return; }
      const asked = auto, press = pressed;
      pressed = false;
      let state;
      try {
        const res = await fetch(asked ? `/api/private-access/enable${press ? '?press=1' : ''}` : '/api/private-access', { method: asked ? 'POST' : 'GET' });
        state = await res.json();
        if (!state.step) throw new Error();
      } catch {
        state = { step: 'failed', message: 'Could not reach the dashboard. Is it still running?' };
      }
      if (gone) return;
      if (['install', 'installing', 'start', 'signin'].includes(state.step)) began = true; // seen from the start: finish it without more presses
      const person = ['install', 'permission', 'failed', 'installfailed', 'ready'].includes(state.step) || (state.platform === 'linux' && ['start', 'signin'].includes(state.step));
      auto = !person && (auto || (began && state.step === 'enable'));
      render(state);
      if (auto && !asked) return look();
      if (!['permission', 'failed', 'installfailed'].includes(state.step)) timer = setTimeout(look, state.step === 'ready' ? 8000 : 3000);
    }
    box.setAttribute('aria-live', 'polite');
    box.textContent = 'Looking for Tailscale…';
    look();
    return { look, destroy() { gone = true; clearTimeout(timer); css.remove(); box.replaceChildren(); } };
  },
};
