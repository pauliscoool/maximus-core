/**
 * Maximus mobile navigation
 * - Same-origin link transitions
 * - Left-edge swipe to go back / close overlays / open nav
 * - Mid-screen swipe right to open the left panel (and left to close it)
 */
(function () {
  const MOBILE_MQ = 900;
  const EDGE_ZONE = 56;       // generous left-edge hit area
  const BACK_DX = 48;         // distance to commit go-back
  const OPEN_NAV_DX = 52;     // open sidebar when nowhere to go back
  const MID_OPEN_DX = 78;     // longer pull mid-screen so it can't fire by accident
  const CLOSE_DX = -40;
  const AXIS_LOCK = 12;       // px before we decide horizontal vs vertical
  const NAV_STACK_KEY = 'maximus_nav_stack';
  const NAV_DIR_KEY = 'maximus_nav_dir'; // 'forward' | 'back'

  function isMobile() {
    return window.innerWidth <= MOBILE_MQ;
  }

  function currentPath() {
    return location.pathname + location.search + location.hash;
  }

  function readStack() {
    try {
      const raw = sessionStorage.getItem(NAV_STACK_KEY);
      const stack = raw ? JSON.parse(raw) : [];
      return Array.isArray(stack) ? stack : [];
    } catch {
      return [];
    }
  }

  function writeStack(stack) {
    try {
      sessionStorage.setItem(NAV_STACK_KEY, JSON.stringify(stack.slice(-40)));
    } catch {}
  }

  function ensureStackTop() {
    const stack = readStack();
    const cur = currentPath();
    if (stack[stack.length - 1] !== cur) {
      stack.push(cur);
      writeStack(stack);
    }
  }

  function canGoBack() {
    const stack = readStack();
    if (stack.length >= 2) return true;
    // PWA / first paint often still has history entries
    try {
      if (window.history.length > 1) return true;
    } catch {}
    return false;
  }

  function setNavDir(dir) {
    try { sessionStorage.setItem(NAV_DIR_KEY, dir); } catch {}
  }

  function consumeNavDir() {
    try {
      const d = sessionStorage.getItem(NAV_DIR_KEY);
      if (d == null) return null; // cold open / PWA launch — no page-enter animation
      sessionStorage.removeItem(NAV_DIR_KEY);
      return d === 'back' ? 'back' : 'forward';
    } catch {
      return null;
    }
  }

  // ── Enter animation direction ─────────────────────────────────────────────
  (function applyEnterDir() {
    const dir = consumeNavDir();
    if (!dir) return;
    document.documentElement.classList.add(dir === 'back' ? 'nav-from-back' : 'nav-from-forward');
    // Drop the class after paint so it doesn't stick for later CSS
    requestAnimationFrame(() => {
      setTimeout(() => {
        document.documentElement.classList.remove('nav-from-back', 'nav-from-forward');
      }, 320);
    });
  })();

  ensureStackTop();

  // Back/forward can restore this page exactly as it was left (the browser's back-forward cache): still mid-exit
  // (faded, not clickable) and with the account menu open. Put it right and play the "back" entrance.
  window.addEventListener('pageshow', (e) => {
    if (!e.persisted) return;
    document.body.classList.remove('exiting', 'exiting-forward', 'exiting-back', 'swipe-dragging');
    document.body.style.transform = '';
    document.body.style.transition = '';
    const pp = document.getElementById('profile-popup');
    if (pp) { pp.classList.remove('open'); pp.style.display = 'none'; }
    const html = document.documentElement;
    html.classList.remove('nav-from-forward', 'nav-from-back');
    void html.offsetWidth;
    html.classList.add('nav-from-back');
    setTimeout(() => html.classList.remove('nav-from-back'), 320);
  });

  function navigateTo(href, dir) {
    if (window.maximusSlides?.()) { // phones: the pages slide (bottom-bar.js), so no fade first
      window.maximusGoingBack = dir === 'back';
      location.href = href;
      return;
    }
    setNavDir(dir || 'forward');
    if (dir !== 'back') {
      const stack = readStack();
      const cur = currentPath();
      if (stack[stack.length - 1] !== cur) stack.push(cur);
      writeStack(stack);
    }
    document.body.classList.remove('exiting', 'exiting-forward', 'exiting-back', 'swipe-dragging');
    document.body.classList.add('exiting', dir === 'back' ? 'exiting-back' : 'exiting-forward');
    document.body.style.transform = '';
    document.body.style.transition = '';
    const delay = isMobile() ? 160 : 180;
    setTimeout(() => {
      window.location.href = href;
    }, delay);
  }

  function goBack() {
    const stack = readStack();
    const cur = currentPath();
    // This page, also when it changed its own #part since it was opened.
    while (stack.length && new URL(stack[stack.length - 1], location.href).pathname === location.pathname) stack.pop();
    const prev = stack.pop();
    writeStack(stack);

    if (window.maximusSlides?.()) {
      window.maximusGoingBack = true;
      // The browser's own way back when it leads to another page, so its back button stays right.
      const before = window.navigation?.entries()[navigation.currentEntry.index - 1];
      if (prev && prev !== cur && !(before && new URL(before.url).pathname !== location.pathname)) location.href = prev; else history.back();
      setTimeout(resetGesture, 600); // there was nowhere to go back to
      return;
    }
    setNavDir('back');
    document.body.classList.remove('exiting', 'exiting-forward', 'exiting-back', 'swipe-dragging');
    document.body.classList.add('exiting', 'exiting-back');
    document.body.style.transform = '';
    document.body.style.transition = '';

    setTimeout(() => {
      if (prev && prev !== cur) {
        window.location.href = prev;
        return;
      }
      try {
        history.back();
        // If history.back is a no-op in standalone PWA, fall through shortly
        setTimeout(() => {
          if (currentPath() === cur) {
            window.location.href = '/';
          }
        }, 350);
      } catch {
        window.location.href = '/';
      }
    }, 160);
  }

  // ── Close / open overlays ─────────────────────────────────────────────────
  function queryOpenOverlay() {
    // Priority: fullscreen terminal → sheets/modals → mobile nav
    const fs = document.getElementById('term-fullscreen');
    if (fs?.classList.contains('open')) {
      return {
        close() {
          const btn = document.getElementById('exit-fs-btn');
          if (btn) btn.click();
          else {
            fs.classList.remove('open');
            document.body.classList.remove('multi-terminal-active');
          }
        },
      };
    }

    const sheet = document.querySelector(
      '.mobile-bottom-sheet.open, .mobile-top-right-sheet.open, #mobile-tab-switcher.open, #mobile-search-screen.open, #mobile-hamburger-sheet.open'
    );
    if (sheet) {
      return {
        close() {
          sheet.classList.remove('open');
        },
      };
    }

    const modal = document.querySelector(
      '#ai-panel.open, #cmd-bar.open, #docker-logs-modal.open, #term-rename-modal.open, #term-group-modal.open, .modal.open, [data-modal].open'
    );
    if (modal) {
      return {
        close() {
          modal.classList.remove('open');
          if (modal.id === 'ai-panel') {
            document.getElementById('ai-close')?.click();
          }
          if (modal.id === 'cmd-bar') {
            document.getElementById('cmd-bar-close')?.click();
          }
        },
      };
    }

    const nav = document.getElementById('nav-sidebar');
    const overlay = document.getElementById('nav-overlay');
    if (nav?.classList.contains('mobile-open')) {
      return {
        close() {
          nav.classList.remove('mobile-open');
          overlay?.classList.remove('visible');
        },
        isNav: true,
      };
    }

    // The chat page (index.html) uses `open`
    const chatSidebar = document.getElementById('sidebar');
    if (
      chatSidebar &&
      isMobile() &&
      (chatSidebar.classList.contains('open') || chatSidebar.classList.contains('mobile-open'))
    ) {
      return {
        close() {
          const toggle = sidebarToggleBtn();
          if (toggle) {
            toggle.click();
            return;
          }
          chatSidebar.classList.remove('open', 'mobile-open');
          document.getElementById('sidebar-overlay')?.classList.remove('visible');
        },
        isNav: true,
      };
    }

    return null;
  }

  function sidebarToggleBtn() {
    return document.getElementById('sidebar-toggle-btn') || document.getElementById('menu-btn');
  }

  /** Is there a left panel on this page that a swipe could open? */
  function hasNavPanel() {
    if (document.getElementById('nav-sidebar')) return true;
    return !!(document.getElementById('sidebar') && sidebarToggleBtn());
  }

  function openMobileNav() {
    const nav = document.getElementById('nav-sidebar');
    const overlay = document.getElementById('nav-overlay');
    if (nav) {
      nav.classList.add('mobile-open');
      overlay?.classList.add('visible');
      return true;
    }
    const chatSidebar = document.getElementById('sidebar');
    if (chatSidebar) {
      // Between the mobile and desktop breakpoints the toggle collapses instead of
      // opening, so never poke it when the panel is already on screen.
      const rect = chatSidebar.getBoundingClientRect();
      if (rect.width > 8 && rect.right > 8) return true;

      // Prefer the page's own toggle so it can render the list / persist state
      const toggle = sidebarToggleBtn();
      if (toggle) {
        toggle.click();
        return true;
      }
      chatSidebar.classList.add('open');
      document.getElementById('sidebar-overlay')?.classList.add('visible');
      return true;
    }
    return false;
  }

  // Regions that own their own horizontal drag / swipe
  const GESTURE_OWNERS = [
    '.xterm', '#terminal-tabs', '.term-group', '#view-toggle-pill', '#view-toggle-track',
    '#preview-frame', 'iframe', '.mobile-bottom-sheet', '.mobile-overlay-screen',
    '.CodeMirror', '.cm-editor', 'pre', '[data-no-swipe]',
  ].join(',');

  function isIgnorableTarget(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    if (el instanceof Element && el.closest(GESTURE_OWNERS)) return true;
    // Don't steal horizontal scrollers mid-scroll
    let node = el;
    for (let i = 0; i < 6 && node; i++) {
      if (node.classList?.contains('xterm-viewport')) return true;
      if (node.classList?.contains('term-tab')) return true;
      const style = node instanceof Element ? getComputedStyle(node) : null;
      if (style && /(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 8) {
        if (node.scrollLeft > 0) return true;
      }
      node = node.parentElement;
    }
    return false;
  }

  // ── Link click transitions ────────────────────────────────────────────────
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href]');
    if (!link) return;

    const href = link.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;
    if (link.target === '_blank' || link.hasAttribute('download')) return;

    let url;
    try {
      url = new URL(href, location.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin) return;
    // Same-page hash only
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return;

    e.preventDefault();
    navigateTo(url.pathname + url.search + url.hash, 'forward');
  });

  // ── Spring-pop on buttons ─────────────────────────────────────────────────
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('button, .preset-color, #send-btn, #attach-btn');
    if (!btn) return;
    btn.classList.remove('spring-pop');
    void btn.offsetWidth;
    btn.classList.add('spring-pop');
    btn.addEventListener('animationend', () => btn.classList.remove('spring-pop'), { once: true });
  });

  // ── Edge swipe navigation ─────────────────────────────────────────────────
  let startX = 0;
  let startY = 0;
  let tracking = false;
  let armed = false; // passed axis lock as horizontal
  let mode = null;   // 'back' | 'open-nav' | 'close'
  let dragging = false;
  let fromEdge = true; // gesture began in the left-edge zone

  function resetGesture() {
    tracking = false;
    armed = false;
    mode = null;
    dragging = false;
    fromEdge = true;
    document.body.classList.remove('swipe-dragging');
    document.body.style.transition = 'transform 0.22s cubic-bezier(0.22,1,0.36,1)';
    document.body.style.transform = '';
    setTimeout(() => {
      document.body.style.transition = '';
    }, 240);
  }

  function onStart(e) {
    if (!isMobile() || e.touches.length !== 1) return;
    if (document.body.classList.contains('exiting')) return;

    const t = e.touches[0];
    const open = queryOpenOverlay();

    // Closing an open nav/sheet: allow swipe from further in
    if (open?.isNav) {
      startX = t.clientX;
      startY = t.clientY;
      tracking = true;
      mode = 'close';
      return;
    }

    if (isIgnorableTarget(e.target)) return;

    // Mid-screen: swipe right opens the left panel (no edge hunting needed)
    if (t.clientX > EDGE_ZONE) {
      if (open || !hasNavPanel()) return;
      startX = t.clientX;
      startY = t.clientY;
      tracking = true;
      fromEdge = false;
      mode = 'open-nav';
      return;
    }

    startX = t.clientX;
    startY = t.clientY;
    tracking = true;
    fromEdge = true;
    mode = open ? 'close' : (canGoBack() ? 'back' : 'open-nav');
  }

  function onMove(e) {
    if (!tracking || !mode) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (!armed) {
      if (Math.abs(dx) < AXIS_LOCK && Math.abs(dy) < AXIS_LOCK) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        // vertical scroll wins
        tracking = false;
        mode = null;
        return;
      }
      armed = true;
      dragging = true;
      document.body.classList.add('swipe-dragging');
    }

    // Follow the finger (rubber-band); damped when starting mid-screen
    if (mode === 'back' || mode === 'open-nav') {
      const damp = fromEdge ? 1 : 0.35;
      const pull = Math.max(0, Math.min(dx * damp, window.innerWidth * 0.55));
      document.body.style.transition = 'none';
      document.body.style.transform = `translateX(${pull}px)`;
      if (e.cancelable) e.preventDefault();
    } else if (mode === 'close') {
      // slight drag feedback only; commit on end
      if (e.cancelable && Math.abs(dx) > Math.abs(dy)) e.preventDefault();
    }
  }

  function onEnd(e) {
    if (!tracking) return;
    const t = (e.changedTouches && e.changedTouches[0]) || null;
    const dx = t ? t.clientX - startX : 0;
    const activeMode = mode;
    const wasArmed = armed;
    const wasFromEdge = fromEdge;

    tracking = false;
    armed = false;
    mode = null;

    if (!wasArmed) {
      resetGesture();
      return;
    }

    if (activeMode === 'close' && dx <= CLOSE_DX) {
      queryOpenOverlay()?.close();
      resetGesture();
      return;
    }

    if (activeMode === 'back' && dx >= BACK_DX) {
      // Keep the slide position, then finish as back exit
      document.body.style.transition = 'transform 0.16s ease-out, opacity 0.16s ease-out';
      document.body.style.transform = `translateX(${Math.min(window.innerWidth, Math.max(dx, window.innerWidth * 0.45))}px)`;
      document.body.style.opacity = '0.65';
      setTimeout(() => {
        document.body.style.opacity = '';
        goBack();
      }, 150);
      dragging = false;
      document.body.classList.remove('swipe-dragging');
      return;
    }

    if (activeMode === 'open-nav' && dx >= (wasFromEdge ? OPEN_NAV_DX : MID_OPEN_DX)) {
      resetGesture();
      // The dashboard fallback only makes sense for a deliberate edge swipe
      if (!openMobileNav() && wasFromEdge) {
        navigateTo('/', 'back');
      }
      return;
    }

    // Cancel — snap back
    resetGesture();
  }

  document.addEventListener('touchstart', onStart, { passive: true, capture: true });
  document.addEventListener('touchmove', onMove, { passive: false, capture: true });
  document.addEventListener('touchend', onEnd, { passive: true, capture: true });
  document.addEventListener('touchcancel', () => resetGesture(), { passive: true, capture: true });

  // Expose tiny API for pages that want to trigger back themselves
  window.MaximusNav = {
    goBack,
    navigateTo,
    openMobileNav,
    canGoBack,
  };
})();
