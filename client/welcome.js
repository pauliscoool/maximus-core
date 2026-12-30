// First visit to the dashboard: everything jumps in, a few pop-ups set the look, then a guided tour with a moving pointer
// and a closing pop-up. Runs once for a new owner (settings.welcome), or again from Settings (/dashboard?welcome=tour).
(() => {
  if (window.top !== window) return;
  const html = document.documentElement;
  const asked = new URLSearchParams(location.search).get('welcome');
  if (asked !== null) html.classList.add('wl-wait'); // hidden until it jumps in

  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches || html.dataset.motion === 'less';
  const $ = (sel) => document.querySelector(sel);
  const make = (cls, inner = '', tag = 'div') => { const n = document.createElement(tag); n.className = cls; n.innerHTML = inner; return n; };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const shown = (el) => { const r = el?.getBoundingClientRect(); return Boolean(r && r.width > 4 && r.height > 4 && r.right > 8 && r.left < innerWidth - 8 && getComputedStyle(el).visibility !== 'hidden'); };
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const phone = () => innerWidth <= 900;

  // A springy curve: overshoots, then settles.
  const spring = (() => {
    const points = Array.from({ length: 41 }, (_, i) => {
      const t = i / 40;
      return (1 - Math.exp(-6.2 * t) * Math.cos(11.5 * t)).toFixed(3);
    });
    points[40] = 1;
    return CSS.supports('transition-timing-function', 'linear(0, 1)') ? `linear(${points.join(', ')})` : 'cubic-bezier(.34,1.56,.64,1)';
  })();
  const jump = (el, { delay = 0, from = 70, ms = 1000 } = {}) => (calm()
    ? el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'backwards' })
    : (el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay, fill: 'backwards' }),
      el.animate([{ transform: `translateY(${from}px) scale(.82)` }, { transform: 'none' }], { duration: ms, delay, easing: spring, fill: 'backwards' })));

  // ── 1. Everything jumps in ─────────────────────────────────────────────────
  async function entrance() {
    const pieces = [...document.querySelectorAll('#nav-sidebar .shared-nav-category, #header > *, .dash-kicker, #system-banner, .metric-card, #history-panel, #log-preview, #terminals-section, #right-col > *, #ai-bubble, #bottom-bar')]
      .filter(shown)
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.top < innerHeight)
      .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
    const moves = pieces.map(({ el }, i) => jump(el, { delay: 120 + i * 65 }).finished.catch(() => {}));
    html.classList.remove('wl-wait');
    await Promise.race([Promise.all(moves), wait(3500)]);
  }

  // ── Pop-ups ────────────────────────────────────────────────────────────────
  let layer;
  let shade;
  function open() {
    layer = make('wl');
    shade = make('wl-shade');
    layer.append(shade);
    document.body.append(layer);
    window.addEventListener('keydown', keys, true);
  }
  function close() {
    window.removeEventListener('keydown', keys, true);
    layer.remove();
  }
  let onKey = null; // arrow keys and Escape during the tour
  // Nothing behind the pop-ups reacts to the keyboard, and Tab stays inside.
  function keys(e) {
    if (onKey?.(e)) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.key === 'Escape') { layer.querySelector('.wl-pop :is([data-go=none], [data-go=skip], [data-go=done], [data-go=next])')?.click(); e.stopPropagation(); return; }
    if (e.key === 'Tab') {
      const list = [...layer.querySelectorAll('button, input, summary, a[href]')].filter((n) => n.offsetParent !== null && !n.disabled);
      const i = list.indexOf(document.activeElement);
      const next = list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length];
      // Inside the pop-up the browser moves focus itself; only the ends and strays are caught.
      if (i < 0 || (e.shiftKey && i === 0) || (!e.shiftKey && i === list.length - 1)) { e.preventDefault(); next?.focus(); }
      e.stopPropagation();
    } else if (!layer.contains(e.target)) { e.preventDefault(); e.stopPropagation(); } else e.stopPropagation();
  }

  /** Shows a pop-up and resolves with the data-go of the button that was pressed. */
  function popup(inner, { cls = '', light = false, ready } = {}) {
    return new Promise((done) => {
      shade.classList.toggle('light', light);
      shade.classList.add('on');
      const pop = make(`wl-pop ${cls}`, inner);
      pop.setAttribute('role', 'dialog');
      pop.setAttribute('aria-modal', 'true');
      pop.setAttribute('aria-label', pop.querySelector('h2').textContent);
      pop.tabIndex = -1;
      layer.append(pop);
      jump(pop, { from: 90 });
      const tidy = ready?.(pop);
      pop.focus({ preventScroll: true });
      pop.addEventListener('click', async (e) => {
        const go = e.target.closest('[data-go]')?.dataset.go;
        if (!go) return;
        tidy?.destroy?.();
        await pop.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(24px) scale(.96)' }], { duration: calm() ? 0 : 180, easing: 'ease-in', fill: 'forwards' }).finished;
        pop.remove();
        done(go);
      });
    });
  }

  const choice = (go, icon, title, text) => `<button type="button" class="wl-choice" data-go="${go}"><i class="ph ph-${icon}" aria-hidden="true"></i><span><b>${title}</b><span>${text}</span></span><i class="ph ph-caret-right" aria-hidden="true"></i></button>`;

  // ── 2. Make it yours ───────────────────────────────────────────────────────
  async function looks(name) {
    const much = await popup(`
      <div class="wl-body">
        <img class="wl-logo" src="/logo.svg" alt="Maximus Core" width="978" height="277">
        <h2></h2>
        <div class="wl-lang"></div>
        <p>Your dashboard is ready. How much do you want to make it your own?</p>
        <div class="wl-choices">
          ${choice('colors', 'palette', 'Just the colors', 'Pick one of 30 themes, dark or bright')}
          ${choice('all', 'sliders-horizontal', 'Everything', 'Colors, accent, text size and corners')}
          ${choice('none', 'check', 'Keep it like this', 'You can change it later in Settings')}
        </div>
      </div>
      <div class="wl-foot"></div>`, {
      ready: (pop) => {
        pop.querySelector('h2').textContent = name ? `Welcome, ${name}` : 'Welcome';
        pop.setAttribute('aria-label', 'Welcome');
        MaximusLanguage.mount(pop.querySelector('.wl-lang'));
        pop.querySelectorAll('.wl-choice').forEach((c, i) => jump(c, { delay: 180 + i * 90, from: 40 }));
      },
    });
    if (much === 'none') return;
    const picker = (kind) => (pop) => {
      const box = pop.querySelector('.wl-look');
      const mounted = MaximusThemePicker.mount(box);
      if (kind === 'details') box.querySelector('.mxt-more').open = true;
      return mounted;
    };
    const steps = [`
      <div class="wl-body"><h2>Pick your colors</h2><p>Slide between darker and brighter, then choose a theme. The dashboard changes right away.</p><div class="wl-look colors"></div></div>
      <div class="wl-foot"><span class="wl-space"></span><button type="button" class="wl-btn" data-go="next">Next</button></div>`, `
      <div class="wl-body"><h2>Fine-tune it</h2><p>Accent color, text size, corners and motion.</p><div class="wl-look details"></div></div>
      <div class="wl-foot"><button type="button" class="wl-btn plain" data-go="back">Back</button><span class="wl-space"></span><button type="button" class="wl-btn" data-go="next">Next</button></div>`, `
      <div class="wl-body"><h2>Pick your favorites</h2><p>They stay at the top of the menu. Press minus to put a page back where it was, plus to add one.</p><div class="wl-favs"></div></div>
      <div class="wl-foot"><button type="button" class="wl-btn plain" data-go="back">Back</button><span class="wl-space"></span><button type="button" class="wl-btn" data-go="next">Looks good</button></div>`];
    const ready = [picker('colors'), picker('details'), (pop) => { window.maximusFavorites.mount(pop.querySelector('.wl-favs')); }];
    const order = much === 'all' ? [0, 1, 2] : [0, 2];
    for (let i = 0; i < order.length;) {
      if (order[i] === 2) await setSidebar(!phone()); // the menu beside it changes as you choose
      const go = await popup(steps[order[i]], { cls: 'side', light: true, ready: ready[order[i]] });
      i += go === 'back' ? -1 : 1;
    }
  }

  // ── 3. The tour ────────────────────────────────────────────────────────────
  const sidebar = () => $('#nav-sidebar');
  const group = (id) => $(`.shared-nav-category[data-category="${id}"]`);
  const sidebarOpen = () => shown(sidebar()) && !sidebar().classList.contains('collapsed') && sidebar().getBoundingClientRect().width > 150;
  const setSidebar = async (want) => { if (sidebarOpen() !== want) { $('#sidebar-toggle').click(); await wait(calm() ? 50 : 420); } };
  const expanded = (id) => group(id)?.querySelector('.shared-category-toggle').getAttribute('aria-expanded') === 'true';
  const closeSearch = () => { if ($('#cmd-overlay')?.classList.contains('open')) window.closeCmdBar?.(); };

  const STEPS = [
    {
      at: () => $('#sidebar-toggle'), when: phone, sidebar: false,
      title: 'Your menu', text: 'Every page is in here. The three lines at the top left open and close it.',
      demo: async (hand) => { await hand.press($('#sidebar-toggle')); },
    },
    {
      at: () => (sidebarOpen() ? $('.shared-brand') : $('#sidebar-toggle')), when: () => !phone(), sidebar: true,
      title: 'Your menu', text: 'Every page is in here. Press the logo to close it. Three lines then appear in its place: press them to open it again.',
      demo: async (hand) => {
        const logo = $('.shared-brand'), over = (el) => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
        await hand.point(logo, 0);
        over(logo); // its real description shows
        await hand.pause(1900);
        over(document.body);
        await hand.press(logo);
        await hand.pause(1900); // the lines fade in after 2 seconds
        await hand.press($('#sidebar-toggle'));
      },
    },
    {
      at: () => $('.shared-search'), also: () => $('.shared-navigation.searching .shared-search-results'), when: () => $('.shared-search'), sidebar: true,
      title: 'Find any page', text: 'Type a few letters and the menu shows only what matches.',
      demo: async (hand) => { await hand.press($('.shared-search')); await hand.type($('.shared-search input'), 'term'); },
      after: () => { const f = $('.shared-search input'); f.value = ''; f.dispatchEvent(new Event('input')); f.blur(); },
    },
    {
      at: () => group('favorites'), when: () => !phone(), sidebar: true,
      title: 'Your favorites', text: 'The pages you open most. The three dots on a page add it here, move it to another menu or take it out. Right-click a menu to pin it or move it up.',
      demo: async (hand) => { if (!expanded('favorites')) await hand.press(group('favorites').querySelector('.shared-category-toggle')); await hand.point($('.fav-row .nav-more')); await hand.point($('[data-category="favorites"] .shared-cat-add')); },
    },
    {
      at: () => group('agents'), when: () => !phone(), sidebar: true,
      title: 'AI that works for you', text: 'Claude Code, Codex, Cursor and OpenCode, all from here. You can watch them work and answer from your phone.',
      demo: async (hand) => { if (!expanded('agents')) await hand.press(group('agents').querySelector('.shared-category-toggle')); await hand.point($('[data-shared-app="claude-code"]')); },
    },
    {
      at: () => group('files'), when: () => !phone(), sidebar: true,
      title: 'Your files', text: 'Open, upload, move and preview files on this computer. File Analytics shows what fills your disk.',
      demo: async (hand) => { if (!expanded('files')) await hand.press(group('files').querySelector('.shared-category-toggle')); await hand.point($('[data-shared-app="file-analytics"]')); },
    },
    {
      at: () => group('workspace'), when: () => !phone(), sidebar: true,
      title: 'Dashboard Settings', text: 'Your colors, cards, graph and favorites, your phone setup and this tour. Change them any time.',
      demo: async (hand) => { if (!expanded('workspace')) await hand.press(group('workspace').querySelector('.shared-category-toggle')); await hand.point($('[data-shared-app="dashboard-settings"]')); },
    },
    {
      at: () => group('system'), when: () => !phone(), sidebar: true,
      title: 'Updates and more', text: 'New versions show up in Updates. The pages for your network and logs are here too.',
      demo: async (hand) => { if (!expanded('system')) await hand.press(group('system').querySelector('.shared-category-toggle')); await hand.point($('[data-shared-app="updates"]')); },
    },
    {
      at: () => ($('#cmd-overlay').classList.contains('open') ? $('#cmd-box') : $('#cmd-bar-btn')), sidebar: () => !phone(),
      title: 'Search everything', text: phone() ? 'One tap finds pages, settings, files, chats and quick commands.' : `Press <kbd>${mod}</kbd> <kbd>K</kbd> on almost any page to find pages, settings, files, chats and quick commands.`,
      demo: async (hand) => { await hand.press($('#cmd-bar-btn')); await hand.type($('#cmd-input'), 'disk'); },
      after: closeSearch,
    },
    {
      at: () => $('#metrics-grid'), sidebar: () => !phone(),
      title: 'Your computer, live', text: 'Processor, memory, disk and network, updated every few seconds.',
      demo: async (hand) => { for (const id of ['#cpu-card', '#mem-card', '#disk-card']) await hand.point($(id), 260); },
    },
    {
      at: () => $('#history-panel'), when: () => shown($('#history-panel')), sidebar: () => !phone(),
      title: 'The last hour', text: 'Pick a line to see how busy the computer has been.',
      demo: async (hand) => { await hand.press($('.hist-btn[data-key="mem"]')); await wait(700); await hand.press($('.hist-btn[data-key="cpu"]')); },
    },
    {
      at: () => $('#terminals-section'), sidebar: () => !phone(),
      title: 'A real terminal', text: 'It keeps running when you close the page, and it is the same one on your phone. Press + for another.',
      demo: async (hand) => { await hand.point($('#add-terminal-btn-icon')); },
    },
    {
      at: () => $('#ai-bubble'), when: () => shown($('#ai-bubble')), sidebar: () => !phone(),
      title: 'Ask about your computer', text: 'This chat knows how the computer is doing. Connect a free model on this computer or your own AI key on the AI Chat page.',
      demo: async (hand) => { await hand.point($('#ai-bubble')); },
    },
  ];

  /** The pretend mouse pointer. Every move stops as soon as the step changes. */
  function pointer(alive, reveal) {
    const cursor = layer.querySelector('.wl-cursor');
    const pause = async (ms) => { await wait(calm() ? Math.min(ms, 60) : ms); if (!alive()) throw pointer; };
    const hand = {
      pause,
      async point(el, rest = 420) {
        if (!shown(el)) return;
        const r = el.getBoundingClientRect();
        const to = { x: Math.min(r.left + Math.min(r.width * 0.6, r.width - 8), innerWidth - 20), y: Math.max(8, Math.min(r.top + r.height * 0.55, innerHeight - 20)) };
        const from = pointer.spot || { x: innerWidth / 2, y: innerHeight / 2 };
        const far = Math.hypot(to.x - from.x, to.y - from.y);
        cursor.classList.add('on');
        // A small arc looks like a hand, a straight line looks like a robot.
        const mid = { x: (from.x + to.x) / 2 + (to.y - from.y) * 0.12, y: (from.y + to.y) / 2 - (to.x - from.x) * 0.12 };
        const path = Array.from({ length: 13 }, (_, i) => { const t = i / 12, u = 1 - t; return { transform: `translate(${u * u * from.x + 2 * u * t * mid.x + t * t * to.x}px, ${u * u * from.y + 2 * u * t * mid.y + t * t * to.y}px)` }; });
        const ms = calm() ? 0 : Math.min(950, 320 + far * 0.7);
        cursor.animate(path, { duration: ms, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' });
        pointer.spot = to;
        await pause(ms + rest);
      },
      async press(el) {
        await hand.point(el, 120);
        if (!shown(el)) return;
        const tap = make('wl-tap');
        tap.style.left = `${pointer.spot.x}px`;
        tap.style.top = `${pointer.spot.y}px`;
        layer.append(tap);
        tap.animate([{ transform: 'scale(.3)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], { duration: 450, easing: 'ease-out', fill: 'forwards' }).finished.then(() => tap.remove());
        cursor.firstElementChild.animate([{ transform: 'none' }, { transform: 'scale(.78)' }, { transform: 'none' }], { duration: 260 });
        await pause(130);
        el.click();
        await pause(320);
        reveal(); // what it opened may reach past the window
        await pause(320);
      },
      async type(input, word) {
        for (let i = 1; i <= word.length; i += 1) {
          input.value = word.slice(0, i);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await pause(150);
        }
      },
    };
    return hand;
  }

  function tour() {
    const steps = STEPS.filter((s) => !s.when || s.when());
    shade.classList.remove('on');
    const catcher = make('wl-catch'); // clicks don't reach the page during the tour
    const ring = make('wl-ring');
    const card = make('wl-card');
    const cursor = make('wl-cursor', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2.5 19.5 12l-6.7 1.4 4 7.2-2.9 1.6-4-7.3L4 20z" fill="#fff" stroke="#000" stroke-width="1.4" stroke-linejoin="round"/></svg>');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-live', 'polite');
    card.tabIndex = -1;
    layer.append(catcher, ring, card, cursor);
    pointer.spot = null;

    let index = -1;
    let run = 0;
    let frame = 0;
    let box = null; // where the ring is now; it glides to the target every frame, so it also follows scrolling
    let last = 0;
    let end;

    const EDGE = 7; // the ring stays this far inside the window, so no side of it is ever cut off
    function goal() {
      const el = steps[index]?.at();
      if (!shown(el)) return null;
      const more = steps[index].also?.();
      const all = [el, more].filter(shown).map((n) => n.getBoundingClientRect());
      const r = { left: Math.min(...all.map((n) => n.left)), top: Math.min(...all.map((n) => n.top)), right: Math.max(...all.map((n) => n.right)), bottom: Math.max(...all.map((n) => n.bottom)) };
      const pad = 6;
      const left = Math.max(EDGE, r.left - pad), top = Math.max(EDGE, r.top - pad);
      const right = Math.min(innerWidth - EDGE, r.right + pad), bottom = Math.min(innerHeight - EDGE, r.bottom + pad);
      if (right - left < 10 || bottom - top < 10) return null;
      const own = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      const round = getComputedStyle(el).borderTopLeftRadius.endsWith('%') ? 999 : own;
      return { left, top, width: right - left, height: bottom - top, radius: Math.min(Math.max(12, round + pad), (bottom - top) / 2) };
    }
    function follow(now) {
      frame = requestAnimationFrame(follow);
      const to = goal();
      if (!to) return;
      const pull = calm() || !box ? 1 : 1 - Math.exp(-(Math.min(now - last, 60)) / 85);
      last = now;
      box = box || to;
      for (const k of Object.keys(to)) box[k] = Math.abs(to[k] - box[k]) < 0.4 ? to[k] : box[k] + (to[k] - box[k]) * pull;
      ring.style.cssText = `transform: translate(${box.left}px, ${box.top}px); width: ${box.width}px; height: ${box.height}px; border-radius: ${box.radius}px;`;
      place(to);
    }
    // Beside the target where there is room, otherwise over its lower part.
    function place(t) {
      const w = card.offsetWidth, h = card.offsetHeight, gap = 16, m = 12;
      const inX = (x) => Math.max(m, Math.min(x, innerWidth - w - m));
      const inY = (y) => Math.max(m, Math.min(y, innerHeight - h - m));
      const spots = [
        innerWidth - (t.left + t.width) >= w + gap + m && [t.left + t.width + gap, inY(t.top + Math.min(24, t.height / 2 - h / 2))],
        innerHeight - (t.top + t.height) >= h + gap + m && [inX(t.left + t.width / 2 - w / 2), t.top + t.height + gap],
        t.top >= h + gap + m && [inX(t.left + t.width / 2 - w / 2), t.top - h - gap],
        t.left >= w + gap + m && [t.left - w - gap, inY(t.top)],
      ];
      const [x, y] = spots.find(Boolean) || [inX(innerWidth - w - 28), inY(innerHeight - h - (phone() ? 84 : 28))];
      card.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    }

    async function show(next) {
      const mine = ++run;
      const alive = () => mine === run;
      if (index >= 0) steps[index].after?.();
      if (next >= steps.length || next < 0) return end();
      card.style.opacity = 0;
      cursor.classList.remove('on');
      const step = steps[next];
      const want = typeof step.sidebar === 'function' ? step.sidebar() : step.sidebar;
      await setSidebar(want);
      if (!alive()) return undefined;
      index = next;
      const el = step.at();
      if (!shown(el)) return show(next + 1);
      const reveal = () => step.at()?.scrollIntoView({ block: innerHeight - el.offsetHeight < 480 ? 'start' : 'center', behavior: calm() ? 'auto' : 'smooth' });
      reveal();
      card.innerHTML = `
        <div class="wl-count">${next + 1} of ${steps.length}</div><h2>${step.title}</h2><p>${step.text}</p>
        <div class="wl-foot"><button type="button" class="wl-btn text" data-tour="skip">Skip tour</button><span class="wl-space"></span>
        ${next ? '<button type="button" class="wl-btn plain" data-tour="back">Back</button>' : ''}<button type="button" class="wl-btn" data-tour="next">${next === steps.length - 1 ? 'Finish' : 'Next'}</button></div>`;
      card.setAttribute('aria-label', step.title);
      ring.classList.add('on');
      await wait(calm() ? 0 : 380);
      if (!alive()) return undefined;
      card.style.opacity = 1;
      if (!calm()) card.animate([{ opacity: 0, scale: 0.86, translate: '0 18px' }, { opacity: 1, offset: 0.3 }, { opacity: 1, scale: 1, translate: '0 0' }], { duration: 750, easing: spring });
      card.querySelector('[data-tour=next]').focus({ preventScroll: true });
      try {
        const hand = pointer(alive, reveal);
        await hand.pause(500);
        await step.demo(hand);
        cursor.classList.remove('on');
      } catch (err) {
        if (err !== pointer) console.warn('[welcome]', err);
      }
      if (alive()) card.querySelector('[data-tour=next]')?.focus({ preventScroll: true }); // a demo may have taken it
      return undefined;
    }

    return new Promise((done) => {
      end = () => {
        run += 1;
        cancelAnimationFrame(frame);
        onKey = null;
        for (const n of [catcher, ring, card, cursor]) n.remove();
        $('#main-area')?.scrollTo({ top: 0, behavior: 'smooth' });
        done();
      };
      card.addEventListener('click', (e) => {
        const go = e.target.closest('[data-tour]')?.dataset.tour;
        if (go === 'next') show(index + 1);
        if (go === 'back') show(index - 1);
        if (go === 'skip') show(steps.length);
      });
      onKey = (e) => {
        if (e.key === 'ArrowRight') show(index + 1);
        else if (e.key === 'ArrowLeft' && index > 0) show(index - 1);
        else if (e.key === 'Escape') show(steps.length);
        else return false;
        return true;
      };
      frame = requestAnimationFrame(follow);
      show(0);
    }).then(() => (phone() ? setSidebar(false) : undefined));
  }

  // ── 4. What you will use most ──────────────────────────────────────────────
  const feature = (icon, title, text) => `<div class="wl-feature"><i class="ph ph-${icon}" aria-hidden="true"></i><b>${title}</b><span>${text}</span></div>`;
  const shortcut = (text, ...pressed) => `<li><span>${text}</span><span>${pressed.map((k) => `<kbd>${k}</kbd>`).join(' ')}</span></li>`;
  const finale = () => popup(`
    <div class="wl-body">
      <h2>You are all set</h2>
      <p>These are the things you will use most.</p>
      <div class="wl-grid">
        ${feature('squares-four', 'Dashboard', 'How your computer is doing')}
        ${feature('terminal-window', 'Terminal', 'Keeps running when you leave')}
        ${feature('folder-simple', 'Files', 'Browse, upload and preview')}
        ${feature('robot', 'AI & Coding', 'Claude Code, Codex, Cursor, OpenCode')}
        ${feature('magnifying-glass', 'Search', 'Pages and quick commands')}
        ${feature('device-mobile', 'Phone', 'Server, Tailscale')}
        ${feature('palette', 'Themes', 'Settings, Appearance')}
        ${feature('arrows-clockwise', 'Updates', 'One press installs them')}
      </div>
      <ul class="wl-keys" ${phone() ? 'hidden' : ''}>
        ${shortcut('Search on the dashboard', mod, 'K')}
        ${shortcut('Find text in a terminal', mod, 'F')}
        ${shortcut('Save a file you are editing', mod, 'S')}
        ${shortcut('Select every file', mod, 'A')}
      </ul>
    </div>
    <div class="wl-foot"><button type="button" class="wl-btn text" data-go="again">Show the tour again</button><span class="wl-space"></span><button type="button" class="wl-btn" data-go="done">Start</button></div>`, {
    cls: 'wide',
    ready: (pop) => {
      pop.querySelectorAll('.wl-feature').forEach((f, i) => {
        jump(f, { delay: 200 + i * 80, from: 60 });
        // The icon hops once more after its card has landed.
        if (!calm()) f.firstElementChild.animate([{ transform: 'none' }, { transform: 'translateY(-12px)', easing: 'ease-in' }, { transform: 'none' }, { transform: 'translateY(-4px)', easing: 'ease-in' }, { transform: 'none' }], { duration: 620, delay: 1100 + i * 90, easing: 'ease-out' });
      });
    },
  });

  async function start(settings) {
    const again = asked === 'tour';
    // Runs over a full page: the menu, the numbers and the terminal have to be there first.
    if (document.readyState !== 'complete') await Promise.race([new Promise((r) => addEventListener('load', r, { once: true })), wait(4000)]);
    await wait(250);
    open();
    await entrance();
    if (!again) await looks(settings.userName === 'User' ? '' : settings.userName);
    const go = again ? 'tour' : await popup(`
      <div class="wl-body"><h2>Want a quick look around?</h2><p>One minute. The pointer shows you the important buttons and you press Next.</p></div>
      <div class="wl-foot"><button type="button" class="wl-btn text" data-go="skip">Skip</button><span class="wl-space"></span><button type="button" class="wl-btn" data-go="tour">Show me around</button></div>`);
    if (go === 'tour') do await tour(); while (await finale() === 'again');
    shade.classList.remove('on');
    await wait(calm() ? 0 : 350);
    close();
    if (asked !== null) history.replaceState(null, '', location.pathname);
    fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ welcome: false }) }).catch(() => {});
  }

  fetch('/api/settings').then((res) => res.json()).then((settings) => {
    if (asked === 'tour' || settings.welcome) return start(settings);
    html.classList.remove('wl-wait');
    return undefined;
  }).catch((err) => { console.warn('[welcome]', err); html.classList.remove('wl-wait'); });
})();
