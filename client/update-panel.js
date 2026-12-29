// Updates: the state of this copy, how often it looks for a new version, and what is new. The settings page and the
// Updates page both show it: UpdatePanel.mount(box, { all: true }) lists every change instead of the newest three.
(() => {
  const when = (ms) => new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  const time = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

  async function request(url, options) {
    const res = await fetch(url, { cache: 'no-store', ...options });
    if (res.status === 401) location.href = '/login';
    if (!res.ok) throw new Error('The server did not answer. Try again.');
    return res.json();
  }

  function mount(box, { all = false } = {}) {
    box.classList.add('up-panel');
    box.innerHTML = `
      <div class="up-now"><i class="ph up-mark" aria-hidden="true"></i>
        <div class="up-say"><b role="status">Loading…</b><span></span><progress max="100" aria-label="Update progress" hidden></progress></div>
        <div class="up-do"><button type="button" class="up-btn up-go" hidden>Update now</button><button type="button" class="up-btn up-check" disabled>Check for updates</button></div></div>
      <div class="up-news" hidden><h3>What's new</h3><ul></ul><a href="/updates" hidden>See everything</a></div>
      <div class="up-every"><h3>Look for updates by itself</h3><p class="up-hint">It only looks. Nothing is installed until you press Update now.</p>
        <div class="up-hours" role="group" aria-label="Look for updates by itself"></div>
        <div class="up-day" aria-hidden="true"></div>
        <div class="up-facts"><span><small>Last look</small><b data-own class="up-last">—</b></span><span><small>Next look</small><b data-own class="up-next">—</b></span><span><small>In a day</small><b class="up-times">—</b></span></div></div>`;
    const $ = (sel) => box.querySelector(sel);
    let shown = null;
    let note = null; // what update-banner.js has to say, on the Updates page: progress, a failure, newer files

    function render(s) {
      shown = s;
      const state = s.error ? ['warning', 'is-bad', s.error] : !s.checkedAt ? ['clock', '', 'Not checked yet.']
        : s.behindBy ? ['arrow-circle-down', 'is-new', 'A new version is ready.'] : ['check-circle', 'is-good', 'You have the latest version.'];
      $('.up-mark').className = `ph ph-${state[0]} up-mark ${state[1]}`;
      $('.up-say b').textContent = state[2];
      $('.up-say span').textContent = s.commit ? `Version ${s.commit}` : '';
      $('.up-say progress').hidden = true;
      $('.up-do').hidden = false;
      $('.up-go').textContent = 'Update now';
      $('.up-go').hidden = !s.behindBy;
      $('.up-check').hidden = Boolean(s.behindBy); // one button: Update now takes its place
      $('.up-last').textContent = s.checkedAt ? time(s.checkedAt) : '—';
      $('.up-next').textContent = s.nextCheckAt ? time(Math.max(Date.now(), s.nextCheckAt)) : '—';
      const times = 24 / s.hours;
      $('.up-times').textContent = times === 1 ? 'Once' : `${times} times`;

      const list = all ? s.updates : s.updates.slice(0, 3);
      $('.up-news').hidden = !list.length;
      $('.up-news a[href="/updates"]').hidden = list.length === s.updates.length;
      $('.up-news ul').replaceChildren(...list.map((u) => {
        const item = make('li', ''), link = Object.assign(make('a', '', u.title), { href: u.url, target: '_blank', rel: 'noopener' });
        item.append(link, make('span', 'up-hint', when(u.mergedAt)));
        return item;
      }));

      if (!$('.up-hours').children.length) {
        $('.up-hours').append(...s.choices.map((h) => {
          const b = Object.assign(make('button', '', h === 1 ? '1 hour' : `${h} hours`), { type: 'button', value: h });
          b.addEventListener('click', () => choose(h));
          return b;
        }));
        $('.up-day').append(...Array.from({ length: 24 }, () => document.createElement('i')));
      }
      for (const b of $('.up-hours').children) b.setAttribute('aria-pressed', String(Number(b.value) === s.hours));
      [...$('.up-day').children].forEach((tick, hour) => tick.classList.toggle('on', hour % s.hours === 0));
      if (note) showNote();
    }

    function showNote() {
      const { title, sub, percent, button } = note, busy = percent !== null;
      $('.up-mark').className = `ph ${busy ? 'ph-arrows-clockwise is-busy' : 'ph-arrow-circle-down is-new'} up-mark`;
      $('.up-say b').textContent = title;
      $('.up-say span').textContent = sub;
      $('.up-say progress').hidden = !busy;
      if (busy) $('.up-say progress').value = percent;
      $('.up-do').hidden = !button;
      $('.up-go').hidden = false;
      $('.up-check').hidden = true;
      if (button) $('.up-go').textContent = button;
    }
    document.addEventListener('maximus-update-state', ({ detail }) => {
      note = detail.status ? null : detail;
      if (note) showNote(); else render(detail.status);
    });

    async function choose(hours) {
      const before = shown;
      render({ ...shown, hours, nextCheckAt: shown.checkedAt ? shown.checkedAt + hours * 3_600_000 : null });
      try {
        render(await request('/api/app-updates/interval', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hours }) }));
        window.showToast?.('Saved');
      } catch (err) {
        render(before);
        if (window.showToast) window.showToast('Failed to save', true); else $('.up-say b').textContent = err.message;
      }
    }

    // The button stays off for a few seconds after each check.
    function cooldown(ms) {
      const button = $('.up-check');
      button.disabled = ms > 0;
      button.textContent = ms > 0 ? `Check again in ${Math.ceil(ms / 1000)}` : 'Check for updates';
      if (ms > 0) setTimeout(() => cooldown(ms - 1000), 1000);
    }
    $('.up-check').addEventListener('click', async () => {
      $('.up-check').disabled = true;
      $('.up-check').textContent = 'Checking…';
      $('.up-mark').className = 'ph ph-arrows-clockwise up-mark is-busy';
      let wait = 3000;
      try {
        const status = await request('/api/app-updates/check', { method: 'POST' });
        wait = status.cooldownMs;
        render(status);
        document.dispatchEvent(new CustomEvent('maximus-update-checked'));
      } catch (err) {
        $('.up-mark').className = 'ph ph-warning up-mark is-bad';
        $('.up-say b').textContent = err.message;
      }
      cooldown(wait);
    });
    $('.up-go').addEventListener('click', () => document.dispatchEvent(new CustomEvent('maximus-update-now')));

    request('/api/app-updates').then((s) => { render(s); $('.up-check').disabled = false; })
      .catch((err) => { $('.up-say b').textContent = err.message; });
  }
  window.UpdatePanel = { mount };
})();
