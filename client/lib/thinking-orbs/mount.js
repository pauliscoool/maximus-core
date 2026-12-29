/**
 * Vanilla mount for thinking-orbs engine (no React).
 * Uses the official MODE_DRAWS + resolvePreset canvas painters.
 */
import { MODE_DRAWS, resolvePreset } from './engine.es.js';

const REDUCED = typeof matchMedia !== 'undefined'
  && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * @param {HTMLElement} host
 * @param {{ state?: string, size?: 20|64, theme?: 'auto'|'dark'|'light', speed?: number }} opts
 * @returns {{ setState(s:string):void, setPaused(p:boolean):void, destroy():void, canvas: HTMLCanvasElement }}
 */
export function mountThinkingOrb(host, opts = {}) {
  let orbState = engineStateFor(opts.state || 'working');
  let size = opts.size === 20 ? 20 : 64;
  let theme = opts.theme || 'dark';
  let speedMul = Number.isFinite(opts.speed) ? opts.speed : 1;
  let paused = !!opts.paused;
  let destroyed = false;
  let raf = 0;
  let visible = true;

  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', labelFor(orbState));
  canvas.style.display = 'block';
  canvas.style.width = `${size}px`;
  canvas.style.height = `${size}px`;
  host.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  const dpr = Math.min(typeof devicePixelRatio === 'number' ? devicePixelRatio : 1, 2);
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  function isDark() {
    if (theme === 'dark') return true;
    if (theme === 'light') return false;
    let el = host;
    while (el) {
      const dt = el.getAttribute?.('data-theme');
      if (dt === 'dark') return true;
      if (dt === 'light') return false;
      if (el.classList?.contains('dark')) return true;
      if (el.classList?.contains('light')) return false;
      el = el.parentElement;
    }
    return typeof matchMedia === 'undefined' || matchMedia('(prefers-color-scheme: dark)').matches;
  }

  function draw(tSec) {
    if (!ctx || destroyed) return;
    const resolved = resolvePreset(orbState, size);
    const drawFrame = MODE_DRAWS[resolved.mode];
    ctx.clearRect(0, 0, size, size);
    drawFrame(ctx, size, tSec * resolved.speed * speedMul, isDark(), resolved.opts);
  }

  function tick() {
    if (destroyed) return;
    if (!paused && visible && !REDUCED) {
      draw(performance.now() / 1000);
      raf = requestAnimationFrame(tick);
    } else {
      draw(0.35);
      raf = 0;
    }
  }

  function ensureLoop() {
    if (destroyed || raf) return;
    if (paused || !visible || REDUCED) {
      draw(0.35);
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  const io = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) ensureLoop();
      else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }, { threshold: 0.01 })
    : null;
  io?.observe(canvas);

  const onVis = () => {
    if (document.hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    } else ensureLoop();
  };
  document.addEventListener('visibilitychange', onVis);

  ensureLoop();

  return {
    canvas,
    setState(next) {
      if (!next || next === orbState) return;
      orbState = engineStateFor(next);
      canvas.setAttribute('aria-label', labelFor(next));
      if (!raf) draw(performance.now() / 1000);
    },
    setPaused(p) {
      paused = !!p;
      if (!paused) ensureLoop();
    },
    destroy() {
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
      io?.disconnect();
      canvas.remove();
    },
  };
}

function engineStateFor(state) {
  const map = {
    coding: 'shaping',
    web: 'connecting',
    thinking: 'composing',
    shell: 'solving',
    todo: 'weaving',
  };
  return map[state] || state || 'working';
}

function labelFor(state) {
  const map = {
    working: 'Working',
    searching: 'Searching',
    solving: 'Solving',
    listening: 'Listening',
    connecting: 'Searching the web',
    weaving: 'Weaving',
    composing: 'Thinking',
    breathing: 'Breathing',
    shaping: 'Writing',
    coding: 'Writing',
    web: 'Searching the web',
    thinking: 'Thinking',
    shell: 'Running',
    todo: 'Updating to-dos',
  };
  return map[state] || 'Thinking';
}

export const ORB_LABELS = {
  working: 'Working',
  searching: 'Searching',
  solving: 'Solving',
  listening: 'Listening',
  connecting: 'Searching the web',
  weaving: 'Weaving',
  composing: 'Thinking',
  breathing: 'Thinking',
  shaping: 'Writing',
  coding: 'Writing',
  web: 'Searching the web',
  thinking: 'Thinking',
  shell: 'Running',
  todo: 'Updating to-dos',
};
