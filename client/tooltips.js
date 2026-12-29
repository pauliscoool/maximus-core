/* Hover bubbles for everything that has a title="" on the private dashboard, in place of the browser's own box.
   Based on the one in mc-theme.js, plus side placement. It opens away from the screen edge the element is on.
   Mouse and keyboard only. [data-tip] elements already have their own bubble and are left alone. */
(() => {
  if (window.__mcTips) return;
  window.__mcTips = true;

  const DELAY = 500, GAP = 10, PAD = 8, EDGE = 90;
  const css = `.mxtip{position:fixed;inset:auto;left:0;top:0;margin:0;overflow:visible;z-index:2147483000;width:max-content;
    max-width:min(280px,calc(100vw - 16px));padding:8px 12px;border:1px solid var(--g-47474f, #47474f);border-radius:calc(10px * var(--round, 1));background:var(--g-2a2a2f, #2a2a2f);color:var(--t-f0f0f2, #f0f0f2);
    font:500 calc(13px * var(--text-scale, 1))/1.4 Inter,system-ui,sans-serif;text-align:left;white-space:pre-line;overflow-wrap:anywhere;pointer-events:none;
    opacity:0;visibility:hidden;transition:opacity .16s ease,transform .16s ease,visibility 0s linear .16s}
    .mxtip.show{opacity:1;visibility:visible;transform:none;transition:opacity .16s ease,transform .16s ease}
    .mxtip i{position:absolute;width:9px;height:9px;background:var(--g-2a2a2f, #2a2a2f);border:solid var(--g-47474f, #47474f);border-width:1px 0 0 1px}
    .mxtip[data-side=bottom]{transform:translateY(-5px)}.mxtip[data-side=bottom] i{top:-6px;transform:rotate(45deg)}
    .mxtip[data-side=top]{transform:translateY(5px)}.mxtip[data-side=top] i{bottom:-6px;transform:rotate(225deg)}
    .mxtip[data-side=right]{transform:translateX(-5px)}.mxtip[data-side=right] i{left:-6px;transform:rotate(-45deg)}
    .mxtip[data-side=left]{transform:translateX(5px)}.mxtip[data-side=left] i{right:-6px;transform:rotate(135deg)}
    @media (prefers-reduced-motion:reduce){.mxtip,.mxtip.show{transform:none!important}}`;

  let box, label, arrow, anchor = null, timer = 0, watch = 0, hiddenAt = 0, observer;
  const held = new Map(); // element -> its title, taken off while hovered so the browser draws nothing
  const named = new Set(); // elements given an aria-label for that time

  function build() {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    box = document.createElement('div');
    box.className = 'mxtip';
    box.setAttribute('role', 'tooltip');
    if (box.showPopover) box.popover = 'manual'; // top layer, so it also shows over <dialog>s
    label = document.createElement('span');
    arrow = document.createElement('i');
    box.append(label, arrow);
    document.body.append(box);
  }

  function take(el) {
    const title = el.getAttribute('title');
    if (title === null) return;
    held.set(el, title);
    if (title && !el.hasAttribute('aria-label') && !el.textContent.trim()) {
      el.setAttribute('aria-label', title);
      named.add(el);
    }
    el.removeAttribute('title');
  }

  // A title that only repeats the words already on screen is not info, unless they are cut off.
  function textFor(el) {
    const text = (held.get(el) || '').trim();
    const shown = (el.innerText ?? el.textContent).replace(/\s+/g, ' ').trim(); // SVG has no innerText
    if (text.toLowerCase() !== shown.toLowerCase()) return text;
    return [el, ...el.querySelectorAll('*')].some(n => n.clientWidth && n.scrollWidth > n.clientWidth + 1) ? text : '';
  }

  function place(el) {
    const r = el.getBoundingClientRect();
    const w = box.offsetWidth, h = box.offsetHeight, W = document.documentElement.clientWidth, H = innerHeight;
    const first = r.top < EDGE ? 'bottom' : r.left < EDGE ? 'right' : r.right > W - EDGE ? 'left' : 'top';
    const fits = {
      top: r.top - h - GAP >= PAD, bottom: r.bottom + h + GAP <= H - PAD,
      left: r.left - w - GAP >= PAD, right: r.right + w + GAP <= W - PAD,
    };
    const side = [first, 'top', 'bottom', 'right', 'left'].find(s => fits[s]) || 'bottom';
    const clamp = (v, max) => Math.max(PAD, Math.min(v, max - PAD));
    const midX = r.left + r.width / 2, midY = r.top + r.height / 2;
    const across = side === 'top' || side === 'bottom';
    const x = across ? clamp(midX - w / 2, W - w) : side === 'right' ? r.right + GAP : r.left - GAP - w;
    const y = !across ? clamp(midY - h / 2, H - h) : side === 'bottom' ? r.bottom + GAP : r.top - GAP - h;
    box.dataset.side = side;
    box.style.left = `${x}px`;
    box.style.top = `${y}px`;
    arrow.style.left = across ? `${Math.max(8, Math.min(midX - x - 5.5, w - 19))}px` : '';
    arrow.style.top = across ? '' : `${Math.max(6, Math.min(midY - y - 5.5, h - 17))}px`;
  }

  function show(el) {
    const text = textFor(el);
    if (!text) return;
    if (!box) build();
    if (box.popover) { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); }
    label.textContent = text;
    box.classList.remove('show');
    delete box.dataset.side;
    box.style.left = box.style.top = '0px'; // measure at full width
    place(el);
    void box.offsetWidth; // so the fade starts from the hidden position
    box.classList.add('show');
  }

  function fade() {
    clearTimeout(timer);
    if (box?.classList.contains('show')) { box.classList.remove('show'); hiddenAt = Date.now(); }
  }

  function release() {
    fade();
    clearInterval(watch);
    observer?.disconnect();
    for (const [el, title] of held) if (!el.hasAttribute('title')) el.setAttribute('title', title);
    for (const el of named) el.removeAttribute('aria-label');
    held.clear();
    named.clear();
    anchor = null;
  }

  function arm(node, delay) {
    if (!(node instanceof Element)) return;
    if (anchor && anchor.contains(node) && !node.closest('[title]')) return; // still inside it
    let el = node.closest('[title]');
    release();
    if (!el || el.matches('iframe, html, body') || node.closest('[data-tip], .mc-tooltip-target')) return;
    anchor = el;
    for (let n = el; n; n = n.parentElement?.closest('[title]')) take(n); // outer titles would show natively
    observer = new MutationObserver(() => { // the page rewrote the title while hovered
      if (!anchor.hasAttribute('title')) return;
      const before = held.get(anchor);
      take(anchor);
      if (held.get(anchor) !== before && box?.classList.contains('show')) show(anchor);
    });
    observer.observe(anchor, { attributes: true, attributeFilter: ['title'] });
    timer = setTimeout(() => show(anchor), Date.now() - hiddenAt < 300 ? 0 : delay);
    watch = setInterval(() => { // redrawn or hidden without the mouse moving
      if (!anchor.isConnected || !anchor.getClientRects().length) release();
    }, 250);
  }

  document.addEventListener('pointerover', e => { if (e.pointerType === 'mouse') arm(e.target, DELAY); }, true);
  document.addEventListener('focusin', e => { if (e.target.matches?.(':focus-visible')) arm(e.target, 200); }, true);
  document.addEventListener('focusout', release, true);
  document.addEventListener('pointerdown', fade, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fade(); }, true);
  document.documentElement.addEventListener('mouseleave', release);
  addEventListener('scroll', fade, true);
})();
