// Guided Tailscale setup: shows the owner's next step and moves on by itself. Used by the setup screen, Settings and
// the Android page: PrivateAccess.mount(element, { onReady }).
window.PrivateAccess = {
  mount(box, { onReady } = {}) {
    document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/private-access.css' }));

    const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
    const text = (t) => el('p', { textContent: t });
    const copyable = (value) => {
      const copy = el('button', { type: 'button', className: 'pa-btn plain', textContent: 'Copy' });
      copy.onclick = async () => {
        try { await navigator.clipboard.writeText(value); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it and copy'; }
        setTimeout(() => { copy.textContent = 'Copy'; }, 2000);
      };
      return [el('code', { textContent: value }), el('div', { className: 'pa-row' }, copy)];
    };
    const link = (label, href) => el('a', { className: 'pa-btn', href, target: '_blank', rel: 'noopener noreferrer', textContent: label });

    let shown = '';
    let turnedOn = false; // pressed the button: keep retrying while they allow it on Tailscale's page
    let timer;
    let gone = false;

    const button = (label, work) => {
      const b = el('button', { type: 'button', className: 'pa-btn', textContent: label });
      b.onclick = () => { b.disabled = true; b.textContent = 'One moment…'; work(); };
      return el('div', { className: 'pa-row' }, b);
    };
    const turnOn = () => { turnedOn = true; shown = ''; look(); };

    // What to show inside the current step
    const body = {
      install: (s) => (s.platform === 'linux'
        ? [text('Paste this in a terminal on this computer. It asks for your password, then shows a link to sign in.'), ...copyable('curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up')]
        : [text('Install it on this computer and sign in, for example with Google. It is free.'), el('div', { className: 'pa-row' }, link('Get Tailscale', `https://tailscale.com/download/${s.platform === 'darwin' ? 'mac' : 'windows'}`))]),
      signin: (s) => (s.url
        ? [text('Sign in on the page that opens. Any account works, for example Google.'), el('div', { className: 'pa-row' }, link('Sign in to Tailscale', s.url))]
        : s.platform === 'linux'
          ? [text('Paste this in a terminal on this computer, then open the link it shows.'), ...copyable('sudo tailscale up')]
          : [text('Open the Tailscale app on this computer and sign in.')]),
      enable: () => [text('This makes a secure https address that only your own devices can open.'), button('Turn on private access', turnOn)],
      approve: (s) => [text('Tailscale asks you to allow https addresses once. Press the button, choose Enable, then come back here.'), el('div', { className: 'pa-row' }, link('Allow it', s.url))],
      permission: (s) => [text('Your computer wants your permission once. Paste this in a terminal:'), ...copyable(s.command), button('I did it', turnOn)],
      failed: (s) => [text(s.message || 'That did not work.'), button('Try again', turnOn)],
      ready: (s) => [
        text('Install Tailscale on your phone and sign in with the same account. Then open this address:'),
        ...copyable(s.url),
        text('Android: ⋮ menu, Add to Home screen. iPhone: Share, Add to Home Screen.'),
      ],
    };
    const STEPS = ['Get Tailscale on this computer', 'Sign in', 'Turn on private access', 'Open it on your phone'];
    const at = { install: 0, signin: 1, enable: 2, approve: 2, permission: 2, failed: 2, ready: 3 };

    function render(state) {
      const key = JSON.stringify(state);
      if (key === shown) return; // keeps focus and the Copied label while nothing changes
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

    async function look() {
      clearTimeout(timer);
      let state;
      try {
        const res = await fetch(turnedOn ? '/api/private-access/enable' : '/api/private-access', { method: turnedOn ? 'POST' : 'GET' });
        state = await res.json();
        if (!state.step) throw new Error();
      } catch {
        state = { step: 'failed', message: 'Could not reach the dashboard. Is it still running?' };
      }
      if (gone) return;
      // Only Tailscale's own page can finish these; the rest waits for a press.
      if (!['approve', 'ready'].includes(state.step)) turnedOn = false;
      render(state);
      if (['install', 'signin', 'approve'].includes(state.step)) timer = setTimeout(look, 4000);
    }
    box.setAttribute('aria-live', 'polite');
    box.textContent = 'Looking for Tailscale…';
    look();
    return { destroy() { gone = true; clearTimeout(timer); css.remove(); box.replaceChildren(); } };
  },
};
