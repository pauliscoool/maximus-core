// One look for the main scrollbars (pages, dashboard terminals, Startup lists): it springs wider under the cursor.
// The choice is kept on this device and made in Dashboard Settings. Loaded by shared-sidebar.js.
(() => {
  if (window.MaximusScrollbar) return;
  const BOXES = ['html', '.xterm-viewport', '.st-long', '.st-pick', '.sb'];
  // [strip, thumb, thumb under the cursor] in px
  const SIZES = { thin: [10, 5, 8], normal: [13, 7, 11], wide: [18, 11, 16] };
  const COLORS = { gray: ['#6e6e6e', '#a6a6a6'], white: ['#bdbdbd', '#ffffff'], blue: ['#3b6fb5', '#60a5fa'], green: ['#2f8f53', '#4ade80'] };
  const MOTION = { bounce: '.38s cubic-bezier(.34, 2.4, .64, 1)', smooth: '.25s ease', off: '0s' };
  const KEY = 'maximus_scrollbar', root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)');
  const known = (list, value, other) => (Object.hasOwn(list, value) ? value : other);
  function read() {
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(KEY)); } catch {}
    return { size: known(SIZES, kept?.size, 'normal'), color: known(COLORS, kept?.color, 'gray'), motion: known(MOTION, kept?.motion, 'bounce') };
  }
  let prefs = read();

  const style = document.head.appendChild(document.createElement('style'));
  const each = (end) => BOXES.map((box) => box + end).join(',');
  function paint() {
    const [strip, thumb, lit] = SIZES[prefs.size], [color, bright] = COLORS[prefs.color];
    // Chrome redraws the thumb while these two move, which is what animates a scrollbar.
    // No scrollbar-color outside Firefox: it would switch every ::-webkit rule off.
    style.textContent = `
@property --sb-gap { syntax: '<length>'; inherits: true; initial-value: 0px; }
@property --sb-color { syntax: '<color>'; inherits: true; initial-value: #6e6e6e; }
@media (hover: hover) and (pointer: fine) {
  ${each('')} { --sb-gap: ${(strip - thumb) / 2}px; --sb-color: ${color}; transition: --sb-gap ${still.matches ? '0s' : MOTION[prefs.motion]}, --sb-color .2s; }
  ${each('.sb-hot')} { --sb-gap: ${(strip - lit) / 2}px; --sb-color: ${bright}; }
  ${each('::-webkit-scrollbar')} { width: ${strip}px; height: ${strip}px; }
  ${each('::-webkit-scrollbar-track')} { background: transparent; }
  .xterm-viewport::-webkit-scrollbar-track { background: #111; border-left: 1px solid #222; }
  ${each('::-webkit-scrollbar-thumb')} { min-height: 40px; border: solid transparent; border-width: max(0px, var(--sb-gap)); border-radius: 99px; background: var(--sb-color) padding-box; }
  @supports not selector(::-webkit-scrollbar) { ${each('')} { scrollbar-color: ${color} transparent; } }
}`;
  }
  paint();

  // CSS can't tell that the cursor is on a scrollbar, so look at where it is.
  const NEAR = 10, selector = BOXES.join(',');
  let hot = null;
  const scrolls = (el) => el.scrollHeight > el.clientHeight + 1;
  const reach = () => SIZES[prefs.size][0] + NEAR;
  function heat(el) {
    if (el === hot) return;
    hot?.classList.remove('sb-hot');
    el?.classList.add('sb-hot');
    hot = el;
  }
  function under(x, y) {
    // on the bar itself, or just left of it: a terminal's text lies over its scrolling box, so look right of the cursor too
    for (const at of [x, Math.min(x + NEAR, innerWidth - 1)]) {
      for (const el of document.elementsFromPoint(at, y)) {
        if (el === root || !el.matches(selector) || !scrolls(el)) continue;
        const right = el.getBoundingClientRect().right;
        if (x <= right && x >= right - reach()) return el;
      }
    }
    return scrolls(root) && x >= innerWidth - reach() ? root : null;
  }
  addEventListener('pointermove', (e) => { if (!e.buttons) heat(under(e.clientX, e.clientY)); }, { passive: true, capture: true });
  addEventListener('pointerup', (e) => heat(under(e.clientX, e.clientY)), true);
  // moving onto the page's own bar counts as leaving the page, so ask where the cursor went
  root.addEventListener('mouseleave', (e) => heat(scrolls(root) && e.clientX >= innerWidth - reach() ? root : null));
  addEventListener('storage', (e) => { if (e.key === KEY) { prefs = read(); paint(); } });

  window.MaximusScrollbar = {
    SIZES, COLORS, MOTION,
    get: () => ({ ...prefs }),
    set(change) {
      Object.assign(prefs, change);
      try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch {}
      paint();
    },
  };
})();
