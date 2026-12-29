/* Fades and arrows on the terminal tab strips. Click an arrow to jump; rest the pointer on it for a second to glide. */
(() => {
  const HOVER_MS = 1000, GLIDE_PX_PER_S = 70;
  document.head.append(Object.assign(document.createElement('style'), { textContent: `
    .tabscroll { position: relative; display: flex; flex: 1; min-width: 0; }
    .tabscroll-btn { position: absolute; top: 0; bottom: 0; z-index: 5; width: 46px; display: flex; align-items: center; border: 0; padding: 0 3px;
      color: var(--text-muted, var(--t-9ca3af, #9ca3af)); cursor: pointer; opacity: 0; visibility: hidden; transition: opacity .2s, visibility .2s, color .15s; }
    .tabscroll-btn.on { opacity: 1; visibility: visible; }
    .tabscroll-btn:hover, .tabscroll-btn:focus-visible { color: var(--text, var(--t-ffffff, #fff)); }
    .tabscroll-btn.left { left: 0; justify-content: flex-start; background: linear-gradient(to right, var(--surface3, var(--g-1a1a1a, #1a1a1a)) 45%, transparent); }
    .tabscroll-btn.right { right: 0; justify-content: flex-end; background: linear-gradient(to left, var(--surface3, var(--g-1a1a1a, #1a1a1a)) 45%, transparent); }
  ` }));

  function wire(strip) {
    const wrap = document.createElement('div');
    wrap.className = 'tabscroll';
    strip.before(wrap);
    wrap.append(strip);
    const buttons = [-1, 1].map((dir) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `tabscroll-btn ${dir < 0 ? 'left' : 'right'}`;
      b.setAttribute('aria-label', `Scroll tabs ${dir < 0 ? 'left' : 'right'}`);
      b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${dir < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'}"/></svg>`;
      let timer = 0, frame = 0;
      const stop = () => { clearTimeout(timer); cancelAnimationFrame(frame); };
      const glide = () => {
        let pos = strip.scrollLeft, last = performance.now();
        const step = (now) => {
          pos += dir * GLIDE_PX_PER_S * Math.min(now - last, 100) / 1000;
          last = now;
          strip.scrollLeft = pos;
          if (b.classList.contains('on')) frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      };
      b.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') { stop(); timer = setTimeout(glide, HOVER_MS); } });
      b.addEventListener('pointerleave', stop);
      b.addEventListener('click', () => { stop(); strip.scrollBy({ left: dir * strip.clientWidth * 0.7, behavior: 'smooth' }); });
      wrap.append(b);
      return b;
    });
    const update = () => {
      const max = strip.scrollWidth - strip.clientWidth;
      buttons[0].classList.toggle('on', strip.scrollLeft > 1);
      buttons[1].classList.toggle('on', strip.scrollLeft < max - 1);
    };
    strip.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(update).observe(strip);
    new MutationObserver(update).observe(strip, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style'] });
    update();
  }

  for (const id of ['terminal-tabs', 'term-fs-tabs']) {
    const strip = document.getElementById(id);
    if (strip) wire(strip);
  }
})();
