// The Tailscale page: the guided setup (private-access.js), the owner's devices and a connection check.
(() => {
  const $ = (id) => document.getElementById(id);
  const TITLE = { ready: 'Connected', off: 'Switched off', install: 'Not set up yet', installing: 'Installing…', failed: 'Something went wrong', installfailed: 'Something went wrong' };
  const ICON = { android: 'android-logo', iOS: 'apple-logo', macOS: 'apple-logo', tvOS: 'television', windows: 'windows-logo', linux: 'linux-logo' };
  const day = (at) => new Date(at).toLocaleDateString(document.documentElement.lang || undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  let drawn = '';

  function row(d, mine) {
    const li = document.createElement('li');
    const icon = Object.assign(document.createElement('i'), { className: `ph ph-${ICON[d.os] || 'desktop'}` });
    icon.setAttribute('aria-hidden', 'true');
    const text = Object.assign(document.createElement('div'), { className: 'op-text' });
    const name = Object.assign(document.createElement('b'), { textContent: d.name });
    name.dataset.own = '';
    text.append(name, Object.assign(document.createElement('small'), {
      textContent: mine ? 'This computer' : d.online ? 'Online' : d.seen > 0 ? `Last seen ${day(d.seen)}` : 'Offline',
    }));
    const dot = Object.assign(document.createElement('i'), { className: `ph ${d.online ? 'ph-check-circle is-ok' : 'ph-minus-circle'}` });
    dot.setAttribute('aria-hidden', 'true');
    li.append(icon, text, dot);
    return li;
  }

  function show(state) {
    const ready = state.step === 'ready';
    $('state').textContent = TITLE[state.step] || 'Almost there';
    $('test').disabled = !ready || $('test').dataset.busy === '1';
    const key = JSON.stringify([state.self, state.devices]);
    if (key === drawn) return;
    drawn = key;
    if (!ready) {
      const li = document.createElement('li');
      li.append(Object.assign(document.createElement('div'), { className: 'op-text', innerHTML: '<small>They show up here once this computer is connected.</small>' }));
      return $('devices').replaceChildren(li);
    }
    const rows = [row(state.self, true), ...state.devices.map((d) => row(d))];
    const { expires } = state.self;
    // Tailscale asks for a new sign-in after a while. Say so before it happens.
    if (expires && expires - Date.now() < 21 * 86400e3) {
      const li = document.createElement('li');
      li.innerHTML = '<i class="ph ph-warning-circle is-warn" aria-hidden="true"></i><div class="op-text"><b></b><small>Tailscale asks for this now and then. This page helps you when it is time.</small></div>';
      li.querySelector('b').textContent = `Sign in again before ${day(expires)}`;
      rows.push(li);
    }
    $('devices').replaceChildren(...rows);
  }

  $('test').onclick = async () => {
    const button = $('test'), result = $('result');
    button.disabled = true; button.dataset.busy = '1';
    result.textContent = 'Checking…';
    try {
      const r = await (await fetch('/api/private-access/test', { method: 'POST' })).json();
      result.textContent = r.ok ? `It works. Answered in ${r.ms} ms.` : r.step === 'ready' ? 'No answer. Wait a minute and try again: the first time, the secure address takes a moment.' : 'Tailscale is not connected. Follow the steps on this page.';
      if (!r.ok) guide.look();
    } catch { result.textContent = 'Could not reach the dashboard. Is it still running?'; }
    button.disabled = false; button.dataset.busy = '';
  };

  const guide = PrivateAccess.mount($('steps'), { onState: show });
})();
