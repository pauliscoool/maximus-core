// The phone's bottom bar, the same one on every page. In <head>, so it is there before the page is first painted.
// Between pages the browser keeps the bar still and slides what is behind it (view transitions, bottom-bar.css).
// A browser without that opens the page the plain way.
(() => {
  if (window.top !== window) return;
  // Phosphor icons (phosphoricons.com, MIT): the outline, and the filled one for the page you are on.
  const PAGES = [
    ['/dashboard', 'Dashboard',
      'M104,40H56A16,16,0,0,0,40,56v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,104,40Zm0,64H56V56h48v48Zm96-64H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm0,64H152V56h48v48Zm-96,32H56a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,104,136Zm0,64H56V152h48v48Zm96-64H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,200,136Zm0,64H152V152h48v48Z',
      'M120,56v48a16,16,0,0,1-16,16H56a16,16,0,0,1-16-16V56A16,16,0,0,1,56,40h48A16,16,0,0,1,120,56Zm80-16H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V56A16,16,0,0,0,200,40Zm-96,96H56a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,104,136Zm96,0H152a16,16,0,0,0-16,16v48a16,16,0,0,0,16,16h48a16,16,0,0,0,16-16V152A16,16,0,0,0,200,136Z'],
    ['/terminal', 'Terminal',
      'M128,128a8,8,0,0,1-3,6.25l-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32A8,8,0,0,1,128,128Zm48,24H136a8,8,0,0,0,0,16h40a8,8,0,0,0,0-16Zm56-96V200a16,16,0,0,1-16,16H40a16,16,0,0,1-16-16V56A16,16,0,0,1,40,40H216A16,16,0,0,1,232,56ZM216,200V56H40V200H216Z',
      'M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm-91,94.25-40,32a8,8,0,1,1-10-12.5L107.19,128,75,102.25a8,8,0,1,1,10-12.5l40,32a8,8,0,0,1,0,12.5ZM176,168H136a8,8,0,0,1,0-16h40a8,8,0,0,1,0,16Z'],
    ['/network', 'Network',
      'M232,112H136V88h8a16,16,0,0,0,16-16V40a16,16,0,0,0-16-16H112A16,16,0,0,0,96,40V72a16,16,0,0,0,16,16h8v24H24a8,8,0,0,0,0,16H56v32H48a16,16,0,0,0-16,16v32a16,16,0,0,0,16,16H80a16,16,0,0,0,16-16V176a16,16,0,0,0-16-16H72V128H184v32h-8a16,16,0,0,0-16,16v32a16,16,0,0,0,16,16h32a16,16,0,0,0,16-16V176a16,16,0,0,0-16-16h-8V128h32a8,8,0,0,0,0-16ZM112,40h32V72H112ZM80,208H48V176H80Zm128,0H176V176h32Z',
      'M240,120a8,8,0,0,1-8,8H200v32h8a16,16,0,0,1,16,16v32a16,16,0,0,1-16,16H176a16,16,0,0,1-16-16V176a16,16,0,0,1,16-16h8V128H72v32h8a16,16,0,0,1,16,16v32a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V176a16,16,0,0,1,16-16h8V128H24a8,8,0,0,1,0-16h96V88h-8A16,16,0,0,1,96,72V40a16,16,0,0,1,16-16h32a16,16,0,0,1,16,16V72a16,16,0,0,1-16,16h-8v24h96A8,8,0,0,1,240,120Z'],
    ['/files', 'Files',
      'M216,72H131.31L104,44.69A15.86,15.86,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.4,15.4,0,0,0,39.38,216H216.89A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM40,56H92.69l16,16H40ZM216,200H40V88H216Z',
      'M216,72H131.31L104,44.69A15.88,15.88,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.41,15.41,0,0,0,39.39,216h177.5A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM40,56H92.69l16,16H40Z'],
  ];
  const root = document.documentElement, phone = matchMedia('(max-width: 900px)'), calm = matchMedia('(prefers-reduced-motion: reduce)');
  const at = (path) => PAGES.findIndex(([url]) => path === url || path.startsWith(url + '-') || path.startsWith(url + '/'));
  const here = at(location.pathname);
  const keep = (side) => { try { sessionStorage.setItem('maximus_slide', side); } catch {} };
  // What this person may not see, as shared-sidebar.js last found it.
  try { root.dataset.lacks ??= localStorage.getItem('maximus_lacks') || ''; } catch {}
  // Is the left panel open or shut here? shared-sidebar.css needs it for the first paint; once the page is built the panel's own classes take over.
  try {
    const page = location.pathname, saved = (key) => localStorage.getItem(key);
    root.dataset.nav = page === '/files' || (page === '/dashboard' ? !JSON.parse(saved('maximus_nav_state_v2'))?.open : saved('maximus_nav_collapsed') === '1') ? 'shut' : 'open';
    document.addEventListener('DOMContentLoaded', () => requestAnimationFrame(() => requestAnimationFrame(() => { delete root.dataset.nav; })));
  } catch {}

  // The way back for a swipe (transitions.js), also from pages that don't load that file.
  try {
    const way = JSON.parse(sessionStorage.getItem('maximus_nav_stack') || '[]'), now = location.pathname + location.search + location.hash;
    if (way.at(-1) !== now) sessionStorage.setItem('maximus_nav_stack', JSON.stringify([...way, now].slice(-40)));
  } catch {}

  const bar = document.createElement('nav');
  bar.id = 'bottom-bar';
  bar.setAttribute('aria-label', 'Main');
  bar.innerHTML = '<div class="bar-glass"></div><div class="bar-pill"></div><div class="bar-links">' + PAGES.map(([url, name, line, full]) =>
    `<a href="${url}"><svg viewBox="0 0 256 256" aria-hidden="true"><path class="line" d="${line}"/><path class="full" d="${full}"/></svg><span>${name}</span></a>`).join('') + '</div>';
  const links = [...bar.querySelectorAll('a')], pill = bar.querySelector('.bar-pill');
  links[here]?.setAttribute('aria-current', 'page');
  // Beside <body>, not in it: a page that fades or follows a swipe leaves the bar alone.
  root.append(bar);

  let chosen;
  function choose(i, glide = false) {
    chosen = i;
    links.forEach((a, n) => a.classList.toggle('on', n === i));
    pill.classList.toggle('glides', glide);
    const wide = links[i]?.offsetWidth;
    pill.hidden = !wide;
    if (wide) { pill.style.width = wide + 'px'; pill.style.transform = `translateX(${links[i].offsetLeft}px)`; }
  }
  choose(here);
  const place = () => choose(chosen, pill.classList.contains('glides'));
  const sizes = new ResizeObserver(place); // turned sideways, or a button this person has no use for went away
  links.forEach((a) => sizes.observe(a));

  bar.addEventListener('click', (e) => {
    const i = links.indexOf(e.target.closest('a'));
    if (i < 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.stopPropagation(); // transitions.js would fade the page first
    if (location.pathname === PAGES[i][0]) { // already here: back to the top
      e.preventDefault();
      for (const el of [document.scrollingElement, ...document.querySelectorAll('#main-area, #file-area')]) el?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    keep(i < here ? 'left' : 'right');
    choose(i, true);
  });

  // The new page comes from the side of the button that was pressed; going back, from the left.
  window.maximusSlides = () => 'onpagereveal' in window && phone.matches && !calm.matches && root.dataset.motion !== 'less';
  addEventListener('pageswap', (e) => {
    if (!e.viewTransition) return;
    if (!window.maximusSlides()) { e.viewTransition.skipTransition(); return; }
    // A page dragged by a swipe is wider than the screen, and the browser drops the slide for that. The next page goes on from here.
    const { body } = document, dragged = new DOMMatrix(getComputedStyle(body).transform).m41;
    body.style.transition = 'none'; body.style.transform = '';
    try { sessionStorage.setItem('maximus_dragged', dragged); } catch {}
    const next = e.activation;
    if (!next?.entry) return;
    const to = at(new URL(next.entry.url).pathname);
    const back = window.maximusGoingBack || (next.navigationType === 'traverse' && next.entry.index < next.from?.index);
    keep((to >= 0 && here >= 0 && to !== here ? to < here : back) ? 'left' : 'right');
  });
  addEventListener('pagereveal', (e) => {
    choose(here);
    if (!e.viewTransition) return;
    if (!window.maximusSlides()) { e.viewTransition.skipTransition(); return; }
    try { root.dataset.slide = sessionStorage.getItem('maximus_slide') || 'right'; root.style.setProperty('--dragged', (Number(sessionStorage.getItem('maximus_dragged')) || 0) + 'px'); } catch {}
    e.viewTransition.finished.finally(() => { delete root.dataset.slide; root.style.removeProperty('--dragged'); });
  });
  addEventListener('pageshow', (e) => { if (e.persisted) { window.maximusGoingBack = false; choose(here); } }); // back on a page that was kept as it was left

  // The on-screen keyboard needs the room: the bar steps aside while it is open.
  const view = window.visualViewport;
  let tallest = view?.height || 0, width = innerWidth;
  view?.addEventListener('resize', () => {
    if (view.scale > 1.05) return; // zoomed in, not a keyboard
    if (width !== innerWidth) { width = innerWidth; tallest = 0; }
    tallest = Math.max(tallest, view.height);
    root.classList.toggle('keyboard-up', phone.matches && tallest - view.height > 140);
  });
})();
