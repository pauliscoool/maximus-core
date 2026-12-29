/* Applies the chosen theme. The server rewrites page colours into CSS variables (server/theme-css.js); this computes
   their values from a theme's five colours. The default look sets nothing. Runs in <head>, so there is no flash. */
(() => {
  'use strict';
  const script = document.currentScript;
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: light)');
  const list = () => window.MAXIMUS_THEMES || [];
  const names = (script?.dataset.vars || '').split(' ').filter(Boolean);
  const islands = script?.dataset.islands || '.xterm';

  const defaults = () => ({
    mode: 'dark', dark: 'original', light: list().find((t) => t.mode === 'light')?.id || 'paper',
    shade: 0, accent: null, textScale: 1, round: 1, contrast: 'normal', motion: 'full',
  });
  const num = (v, lo, hi, fallback) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : fallback);
  function clean(input) {
    const d = defaults();
    const c = { ...d, ...(input || {}) };
    return {
      mode: ['dark', 'light', 'auto'].includes(c.mode) ? c.mode : d.mode,
      dark: String(c.dark), light: String(c.light),
      shade: num(c.shade, -1, 1, 0),
      accent: /^#[0-9a-f]{6}$/i.test(c.accent || '') ? c.accent : null,
      textScale: num(c.textScale, 0.9, 1.25, 1),
      round: num(c.round, 0, 1.6, 1),
      contrast: c.contrast === 'high' ? 'high' : 'normal',
      motion: c.motion === 'less' ? 'less' : 'full',
    };
  }

  function themeOf(c) {
    const mode = c.mode === 'auto' ? (system.matches ? 'light' : 'dark') : c.mode;
    return list().find((t) => t.id === c[mode] && t.mode === mode) || list().find((t) => t.mode === mode);
  }

  // ── Colour maths ──────────────────────────────────────────
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const triplet = (c) => c.map(Math.round).join(' ');
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const lum = (c) => c.reduce((sum, v, i) => {
    v /= 255;
    return sum + (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  const contrast = (a, b) => {
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const BLACK = [0, 0, 0], WHITE = [255, 255, 255], ORIGINAL_SURFACE = [13, 13, 13];
  /** Move `colour` toward `pole` until it reads at `target`:1 on every backdrop. */
  function ensure(colour, backdrops, target, pole) {
    let out = colour;
    for (let t = 0.04; t <= 1.001 && backdrops.some((b) => contrast(out, b) < target); t += 0.04) out = mix(colour, pole, Math.min(t, 1));
    return out.map(Math.round);
  }

  /** Everything a choice needs: { '--g-000000': '#...', ... }. Empty for the default look. */
  function compute(choice) {
    const out = {};
    const t = themeOf(choice);
    if (choice.textScale !== 1) out['--text-scale'] = String(choice.textScale);
    if (choice.round !== 1) out['--round'] = String(choice.round);
    if (!t) return { vars: out, mode: null, colour: (h) => h, ink: null };

    const light = t.mode === 'light';
    const high = choice.contrast === 'high';
    const plain = t.id === 'original' && !choice.shade && !high; // surfaces and text stay exactly as written
    if (plain && !choice.accent) return { vars: out, mode: null, colour: (h) => h, ink: null };

    const pole = light ? BLACK : WHITE;
    let [bg, surface, ink, muted, accent] = [t.bg, t.surface, t.ink, t.muted, t.accent].map(rgb);
    const shadeBy = Math.abs(choice.shade) * (light ? 0.14 : 0.09);
    const shadeTo = choice.shade < 0 ? BLACK : WHITE;
    bg = mix(bg, shadeTo, shadeBy).map(Math.round);
    surface = mix(surface, shadeTo, shadeBy).map(Math.round);
    if (high) { ink = pole; muted = mix(muted, ink, 0.5).map(Math.round); }
    ink = ensure(ink, [bg, surface], 9, pole);
    muted = ensure(muted, [bg, surface], 4.5, pole);
    // The darkest (light themes) or lightest (dark themes) panel that text commonly sits on.
    const raised = mix(surface, ink, light ? 0.14 : 0.08);
    const backs = [bg, surface, raised];
    accent = ensure(choice.accent ? rgb(choice.accent) : accent, backs, 4.5, pole);
    const onAccent = [bg, ink, BLACK, WHITE].find((c) => contrast(c, accent) >= 4.5) || (contrast(BLACK, accent) > contrast(WHITE, accent) ? BLACK : WHITE);

    // A grey of brightness v in the original look (black page, #0d0d0d cards, #a0a0a0 quiet text, white text).
    const stops = [[0, bg], [13, surface], [160, muted], [255, ink]];
    const gamma = high ? 0.65 : light ? 0.85 : 1; // >1 step apart, so borders stay visible
    function ramp(v) {
      const i = stops.findIndex(([at]) => at >= v);
      if (i <= 0) return stops[0][1];
      const [a, from] = stops[i - 1], [b, to] = stops[i];
      let f = (v - a) / (b - a);
      if (a === 13) f **= gamma;
      return mix(from, to, f).map(Math.round);
    }
    const bright = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

    function value(kind, six) {
      const c = rgb('#' + six);
      if (kind === 'g' || kind === 'gr' || kind === 't') {
        if (plain) return six === 'e5e5e5' ? accent : null;
        if (six === 'e5e5e5') return accent; // the original look's accent grey
        const v = bright(c);
        const base = ramp(v);
        if (kind !== 't' || v < 80) return base; // dark text sits on light fills: it follows the ramp
        const target = Math.min(Math.max(contrast(c, ORIGINAL_SURFACE), 3.2), high ? 7 : 4.6);
        return ensure(base, backs, target, pole);
      }
      if (plain) return null;
      if (kind === 'b') {
        if (!light) return null;
        const peak = Math.max(...c, 1);
        return mix(surface, c.map((v) => v * 210 / peak), 0.2).map(Math.round);
      }
      // Coloured text, borders and icons: readable on the page, on cards and on a tint of itself.
      const next = ensure(c, [...backs, mix(surface, ink, 0.14), mix(surface, c, 0.16)], high ? 7 : light ? 5.2 : 4.6, pole);
      return hex(next) === '#' + six ? null : next;
    }

    for (const name of names) {
      const m = /^(g|gr|t|c|b)([0-9a-f]{6})$/.exec(name);
      const next = m && value(m[1], m[2]);
      if (next) out[`--${m[1]}-${m[2]}`] = m[1] === 'gr' ? triplet(next) : hex(next);
    }
    out['--acc'] = triplet(accent);
    out['--accent-theme'] = hex(accent);
    out['--on-accent'] = hex(onAccent);
    if (!plain) {
      out['--ink'] = triplet(ink);
      out['--scheme'] = t.mode;
      if (light) out['--shade'] = '0.3';
      // Faint text is a see-through ink: lift it until it reads on themed cards, which are lighter than black.
      let lift = high ? 0.45 : light ? 0.3 : 0.16;
      const card = ramp(42);
      while (lift < 0.6 && contrast(mix(card, ink, 0.5 + lift / 2), card) < 4.5) lift += 0.03;
      out['--ink-lift'] = lift.toFixed(2);
    }

    return {
      vars: out,
      mode: plain ? null : t.mode,
      meta: plain ? null : hex(bg),
      colour: (h) => {
        const c = rgb(h);
        const next = value(Math.max(...c) - Math.min(...c) <= 32 ? 'g' : 'c', h.slice(1).toLowerCase());
        return next ? hex(next) : h;
      },
      ink: plain ? null : ink,
      lift: Number(out['--ink-lift'] || 0),
    };
  }

  // ── Applying ──────────────────────────────────────────────
  let saved, current, applied = [], state = { colour: (h) => h, ink: null };
  const themeColor = () => document.querySelector('meta[name="theme-color"]');
  let originalThemeColor;

  const sheet = document.createElement('style');
  sheet.id = 'mxt-theme';
  (document.head || root).append(sheet);

  function apply(choice) {
    current = choice;
    state = compute(choice);
    const { vars, mode } = state;
    for (const k of applied) if (!(k in vars)) root.style.removeProperty(k);
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    applied = Object.keys(vars);

    if (mode) { root.dataset.mode = mode; root.style.colorScheme = mode; }
    else { delete root.dataset.mode; root.style.removeProperty('color-scheme'); }
    if (choice.motion === 'less') root.dataset.motion = 'less'; else delete root.dataset.motion;

    // Terminals and code keep the original colours: drop the variables there.
    let css = '';
    if (mode) {
      const reset = applied.filter((k) => !['--text-scale', '--round'].includes(k)).map((k) => `${k}:initial`).join(';');
      css += `html[data-mode] :where(${islands}){${reset};color-scheme:dark}`;
      // :where keeps any placeholder colour a page sets itself on top.
      css += ':where(html[data-mode]) ::placeholder{color:rgb(var(--ink) / .58)}';
      if (mode === 'light') {
        css += `:where(html[data-mode=light]) :where(${islands}){color:#e6e6e6}`;
        // The logos that are drawn in white only.
        css += `html[data-mode=light] :is(${['cursor-logo', '/cursor', '/openai', '/xai', '/kimi', '/glm', '/freellm', '/model-icons/codex', '/model-icons/opencode', '/brands/tailscale']
          .map((n) => `img[src*="${n}.svg"]`).join(',')}){filter:invert(1)}`;
      }
    }
    if (choice.motion === 'less') {
      css += 'html[data-motion=less] *,html[data-motion=less] *::before,html[data-motion=less] *::after{animation-duration:.001ms!important;'
        + 'animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.001ms!important;transition-delay:0s!important;scroll-behavior:auto!important}';
    }
    sheet.textContent = css;
    metaColor();
  }

  // The page's own <meta name=theme-color> comes after this script, so this also runs once the page is parsed.
  function metaColor() {
    let meta = themeColor();
    if (state.meta) {
      if (!meta) {
        if (document.readyState === 'loading') return;
        meta = Object.assign(document.createElement('meta'), { name: 'theme-color', id: 'mxt-color' });
        document.head.append(meta);
      }
      originalThemeColor ??= meta.content;
      meta.content = state.meta;
    } else if (meta?.id === 'mxt-color') {
      meta.remove();
    } else if (meta && originalThemeColor !== undefined) {
      meta.content = originalThemeColor;
    }
  }

  function announce() {
    window.dispatchEvent(new CustomEvent('maximus-theme'));
  }

  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('maximus-theme') : null;
  channel?.addEventListener('message', (e) => { saved = clean(e.data); apply(saved); announce(); });

  let parsed = {};
  try { parsed = JSON.parse(script?.dataset.theme || '{}'); } catch {}
  saved = clean(parsed);
  apply(saved);
  document.addEventListener('DOMContentLoaded', metaColor);
  system.addEventListener('change', () => { if (current.mode === 'auto') { apply(current); announce(); } });

  window.MaximusThemes = {
    get list() { return list(); },
    choice: () => ({ ...saved }),
    theme: () => themeOf(current),
    vars: (choice) => compute(clean(choice)).vars,
    preview: (choice) => apply(clean(choice)),
    save(choice) {
      saved = clean(choice);
      apply(saved);
      channel?.postMessage(saved);
      announce();
      return fetch('/api/theme', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(saved), keepalive: true,
      });
    },
    // For canvas drawing, which cannot read var(): the themed form of a #rrggbb colour, and of white at an alpha.
    color: (h) => state.colour(h),
    ink: (alpha) => (state.ink
      ? `rgba(${state.ink.join(',')},${alpha < 0.1 ? alpha * 1.6 : alpha + (1 - alpha) * (state.lift || 0)})` // under 0.1 is a line, not text
      : `rgba(255,255,255,${alpha})`),
  };
})();
