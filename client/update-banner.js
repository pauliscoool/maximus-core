// The one "Update available" banner, on every page (loaded by shared-sidebar.js). No close button on purpose: it stays
// until the update is in. Two cases: GitHub has a newer Maximus Core (install it, wait through the restart, reload), or
// this page is older than the files on this computer, for example updated from another device (load the new files).
// The Updates page says it all at the top (update-panel.js), so there it only passes the news on.
(function () {
  if (window.top !== window || window.__maximusUpdateBanner) return;
  window.__maximusUpdateBanner = true;

  let bar = null;
  let polling = false;
  let loaded; // build of the client files this page was opened with
  let stale = false;
  const onUpdates = /^\/updates(\.html)?\/?$/.test(location.pathname);
  const tell = (detail) => document.dispatchEvent(new CustomEvent('maximus-update-state', { detail }));
  const el = (id) => bar.shadowRoot.getElementById(id);

  function build() {
    if (bar) return;
    bar = document.createElement('div');
    bar.id = 'maximus-update-banner';
    bar.attachShadow({ mode: 'open' }).innerHTML = `
      <style>
        :host { all: initial; position: fixed; z-index: 2147482800; right: 16px; bottom: 84px; width: 340px; }
        @media (max-width: 700px) { :host { left: 10px; right: 10px; width: auto; bottom: calc(126px + env(safe-area-inset-bottom)); } }
        .bar { box-sizing: border-box; padding: 14px; border: 1px solid var(--c-f5b83d, #f5b83d); border-radius: calc(12px * var(--round, 1)); background: var(--g-17181b, #17181b); color: var(--t-f4f4f5, #f4f4f5); font: 14px/1.4 "Segoe UI", system-ui, sans-serif; }
        .title { font-weight: 650; }
        .sub { margin-top: 2px; color: var(--t-b4b6bd, #b4b6bd); font-size: 13px; overflow-wrap: anywhere; }
        .row { display: flex; align-items: center; gap: 14px; margin-top: 12px; }
        button { font: 650 14px "Segoe UI", system-ui, sans-serif; border: 0; border-radius: 8px; padding: 10px 16px; background: #f5b83d; color: #17181b; cursor: pointer; }
        a { color: var(--t-f4f4f5, #f4f4f5); font-size: 13px; }
        button:focus-visible, a:focus-visible { outline: 2px solid var(--g-f4f4f5, #f4f4f5); outline-offset: 2px; }
        progress { display: block; width: 100%; height: 8px; margin-top: 12px; appearance: none; border: 0; border-radius: 4px; overflow: hidden; background: var(--g-33353b, #33353b); }
        progress::-webkit-progress-bar { background: var(--g-33353b, #33353b); }
        progress::-webkit-progress-value { background: #f5b83d; transition: width .4s ease; }
        progress::-moz-progress-bar { background: #f5b83d; }
        [hidden] { display: none; }
      </style>
      <div class="bar" role="region" aria-label="Maximus Core update">
        <div class="title" id="title" role="status"></div>
        <div class="sub" id="sub"></div>
        <progress id="progress" max="100" aria-label="Update progress" hidden></progress>
        <div class="row" id="row"><button type="button" id="go"></button><a href="/updates">See what's new</a></div>
      </div>`;
    el('go').addEventListener('click', start);
    document.documentElement.appendChild(bar);
  }

  function show({ title, sub, percent = null, button = null }) {
    if (onUpdates) { tell({ title, sub, percent, button }); return; }
    build();
    el('title').textContent = title;
    el('sub').textContent = sub;
    el('progress').hidden = percent === null;
    if (percent !== null) el('progress').value = percent;
    el('row').hidden = !button;
    if (button) el('go').textContent = button;
  }

  const json = async (url, options) => {
    const res = await fetch(url, { cache: 'no-store', ...options });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const failed = (error) => show({ title: 'Update not installed', sub: error, button: 'Try again' });
  const progress = (s) => show({ title: `Updating Maximus Core… ${s.percent}%`, sub: `${s.step}. Keep this computer on.`, percent: s.percent });

  async function start() {
    if (polling) return;
    if (stale) { refresh(); return; }
    show({ title: 'Updating Maximus Core…', sub: 'Starting. Keep this computer on.', percent: 1 });
    try {
      await json('/api/app-updates/install', { method: 'POST' });
      follow();
    } catch {
      failed('The dashboard did not answer. Try again.');
    }
  }

  async function follow() {
    if (polling) return;
    polling = true;
    let last = { percent: 1, step: 'Starting' };
    for (;;) {
      try {
        const status = await json('/api/app-updates/install');
        if (status.state === 'done') break;
        if (status.state !== 'running') { polling = false; failed(status.error || 'Try again.'); return; }
        last = status;
        progress(status);
      } catch {
        progress({ percent: Math.max(last.percent, 85), step: 'Restarting' }); // no answer is expected while it restarts
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    show({ title: 'Maximus Core is up to date', sub: 'Loading the new version…', percent: 100 });
    done('Maximus Core was updated.');
  }

  // Load this page and its files again first, so a dropped connection never leaves half an update.
  async function refresh() {
    polling = true;
    const urls = [...new Set([location.href, ...[...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map((el) => el.src || el.href)])]
      .filter((u) => new URL(u).origin === location.origin);
    let count = 0;
    const step = () => show({ title: 'Updating…', sub: 'Loading the new version.', percent: Math.round((count / urls.length) * 100) });
    step();
    const results = await Promise.allSettled(urls.map(async (u) => {
      const res = await fetch(u, { cache: 'reload' });
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`); // a missing file must not block updating forever
      await res.blob();
      count += 1;
      step();
    }));
    if (results.some((r) => r.status === 'rejected')) { polling = false; failed('The connection dropped.'); return; }
    done('Update installed. You have the latest version.');
  }

  async function done(message) {
    try {
      const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
      if (reg) await Promise.race([reg.update(), new Promise((r) => setTimeout(r, 2500))]);
    } catch { /* reload anyway */ }
    sessionStorage.setItem('maximus_update_done', message);
    location.reload();
  }

  /** 'new' when this page is older than the files on the computer, else 'current' or 'offline'. */
  async function checkFiles() {
    try {
      const { id } = await json('/api/client-version');
      loaded ??= id;
      stale = id !== loaded;
      return stale ? 'new' : 'current';
    } catch { return 'offline'; }
  }

  async function check() {
    if (polling || document.hidden) return;
    const files = await checkFiles();
    if (polling) return;
    if (files === 'new') {
      show({ title: 'Update available', sub: 'A newer version of this dashboard is ready.', button: 'Update now' });
      return;
    }
    if (document.documentElement.dataset.lacks) return; // new versions are for the owner to install
    try {
      const status = await json('/api/app-updates'), { behindBy } = status;
      const install = await json('/api/app-updates/install');
      if (install.state === 'running') { follow(); return; }
      if (onUpdates && !(behindBy && install.state === 'failed')) { tell({ status }); return; }
      if (!behindBy) { if (bar) { bar.remove(); bar = null; } return; }
      if (install.state === 'failed') { failed(install.error); return; }
      show({ title: 'Update available', sub: `${behindBy} newer change${behindBy === 1 ? ' is' : 's are'} ready. It takes a minute or two and keeps your data.`, button: 'Update now' });
    } catch { /* signed out or offline */ }
  }

  document.addEventListener('maximus-update-now', start);       // Update now on the Updates page
  document.addEventListener('maximus-update-checked', check);   // Check for updates found something
  // The refresh button in the installed phone app asks here first.
  window.maximusCheckUpdate = async () => {
    const found = await checkFiles();
    if (found === 'new') await check();
    return found;
  };
  check();
  setInterval(check, 60_000);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('online', check);

  // Say what happened once the page is back.
  const sayDone = () => {
    const message = sessionStorage.getItem('maximus_update_done');
    if (!message || typeof window.showToast !== 'function') return;
    sessionStorage.removeItem('maximus_update_done');
    window.showToast(message, 'success', 3500);
  };
  if (document.readyState === 'complete') sayDone(); else window.addEventListener('load', sayDone);
})();
