// Theme picker: MaximusThemePicker.mount(el) -> { destroy() }.
// Needs theme-list.js, themes.js (window.MaximusThemes) and theme-picker.css.
window.MaximusThemePicker = (function () {
  const GROUPS = ['Neutral', 'Cool', 'Warm', 'Nature', 'Bold'];
  const SWATCHES = [
    ['#3b82f6', 'Blue'], ['#8b5cf6', 'Purple'], ['#ec4899', 'Pink'], ['#ef4444', 'Red'],
    ['#f97316', 'Orange'], ['#eab308', 'Yellow'], ['#22c55e', 'Green'], ['#14b8a6', 'Teal'],
  ];
  let mounts = 0;

  function mount(container) {
    const api = window.MaximusThemes;
    if (!api) return { destroy() {} };

    const id = 'mxt' + (++mounts);
    const system = window.matchMedia('(prefers-color-scheme: light)');
    const root = document.createElement('div');
    root.className = 'mxt-picker';
    let choice = { ...api.choice() };

    const card = (t) => `
      <label class="mxt-theme">
        <input type="radio" name="${id}-${t.mode}" value="${t.id}">
        <span class="mxt-face">
          <span class="mxt-mock" data-theme-id="${t.id}" aria-hidden="true">
            <span class="mxt-side"><i></i><i></i><i></i></span>
            <span class="mxt-main"><span class="mxt-sheet"><i></i><i></i><b></b></span></span>
          </span>
          <span class="mxt-name">${t.name}</span>
          <i class="ph ph-check mxt-tick" aria-hidden="true"></i>
        </span>
      </label>`;

    const list = (mode, label) => `
      <div class="mxt-list" data-mode="${mode}" role="radiogroup" aria-label="${label}">
        ${GROUPS.map((group) => `
          <p class="mxt-group">${group}</p>
          <div class="mxt-grid">${api.list.filter((t) => t.mode === mode && t.group === group).map(card).join('')}</div>`).join('')}
      </div>`;

    const slider = (key, label, min, max, step, low, high) => `
      <div class="mxt-slider">
        <div class="mxt-slider-top"><label for="${id}-${key}">${label}</label><output data-out="${key}"></output></div>
        <input type="range" id="${id}-${key}" data-key="${key}" min="${min}" max="${max}" step="${step}">
        <div class="mxt-ends" aria-hidden="true"><span>${low}</span><span>${high}</span></div>
      </div>`;

    const check = (key, label, hint) => `
      <label class="mxt-check">
        <input type="checkbox" data-check="${key}">
        <span><span>${label}</span>${hint ? `<small>${hint}</small>` : ''}</span>
      </label>`;

    root.innerHTML = `
      <div class="mxt-switch" role="radiogroup" aria-label="Darker or brighter">
        <span class="mxt-thumb" aria-hidden="true"></span>
        <label><input type="radio" name="${id}-mode" value="dark"><span><i class="ph ph-moon" aria-hidden="true"></i>Darker</span></label>
        <label><input type="radio" name="${id}-mode" value="light"><span><i class="ph ph-sun" aria-hidden="true"></i>Brighter</span></label>
      </div>
      ${check('auto', 'Match my computer', 'Follows your computer’s light or dark setting')}
      ${slider('shade', 'Background shade', -1, 1, 0.1, 'Deeper', 'Lighter')}
      <p class="mxt-status" role="status"></p>
      ${list('dark', 'Dark themes')}
      ${list('light', 'Bright themes')}
      <details class="mxt-more">
        <summary>More options<i class="ph ph-caret-down" aria-hidden="true"></i></summary>
        <div class="mxt-options">
          <div class="mxt-accent">
            <span class="mxt-label" id="${id}-accent-label">Accent color</span>
            <div class="mxt-swatches" role="radiogroup" aria-labelledby="${id}-accent-label">
              <label class="mxt-auto-accent"><input type="radio" name="${id}-accent" value=""><span>Theme</span></label>
              ${SWATCHES.map(([hex, name]) => `<label class="mxt-swatch" title="${name}"><input type="radio" name="${id}-accent" value="${hex}" aria-label="${name}"><span data-hex="${hex}"></span></label>`).join('')}
              <label class="mxt-custom" title="Pick your own"><input type="color" aria-label="Custom accent color"><span><i class="ph ph-eyedropper" aria-hidden="true"></i></span></label>
            </div>
          </div>
          ${slider('textScale', 'Text size', 0.9, 1.25, 0.05, 'Smaller', 'Larger')}
          ${slider('round', 'Corners', 0, 1.6, 0.1, 'Square', 'Round')}
          ${check('contrast', 'High contrast', 'Stronger text and borders')}
          ${check('motion', 'Less motion', 'Turns off animations')}
          <button type="button" class="mxt-reset"><i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i>Reset look</button>
        </div>
      </details>`;

    const $ = (sel) => root.querySelector(sel);
    const $$ = (sel) => root.querySelectorAll(sel);

    // Set from script so the server's colour rewriting never touches a theme's own preview.
    for (const mock of $$('.mxt-mock')) {
      const t = api.list.find((x) => x.id === mock.dataset.themeId);
      for (const key of ['bg', 'surface', 'ink', 'muted', 'accent']) mock.style.setProperty('--p-' + key, t[key]);
    }
    for (const dot of $$('[data-hex]')) dot.style.background = dot.dataset.hex;

    const shownMode = () => (choice.mode === 'auto' ? (system.matches ? 'light' : 'dark') : choice.mode);

    function readout(key, value) {
      const v = Number(value);
      const text = key === 'textScale' ? Math.round(v * 100) + '%'
        : key === 'shade' ? (v === 0 ? 'Normal' : `${Math.abs(Math.round(v * 100))}% ${v < 0 ? 'deeper' : 'lighter'}`)
        : v === 1 ? 'Normal' : v === 0 ? 'Square' : Math.round(v * 100) + '%';
      $(`[data-out="${key}"]`).textContent = text;
      $(`[data-key="${key}"]`).setAttribute('aria-valuetext', text);
    }

    function render() {
      const mode = shownMode();
      $('.mxt-switch').dataset.mode = mode;
      $(`input[name="${id}-mode"][value="${mode}"]`).checked = true;
      for (const el of $$('.mxt-list')) el.hidden = el.dataset.mode !== mode;
      for (const m of ['dark', 'light']) {
        const picked = $(`input[name="${id}-${m}"][value="${choice[m]}"]`);
        if (picked) picked.checked = true;
      }
      for (const el of $$('[data-key]')) {
        el.value = choice[el.dataset.key];
        readout(el.dataset.key, choice[el.dataset.key]);
      }
      $('[data-check="auto"]').checked = choice.mode === 'auto';
      $('[data-check="contrast"]').checked = choice.contrast === 'high';
      $('[data-check="motion"]').checked = choice.motion === 'less';

      const accent = (choice.accent || '').toLowerCase();
      for (const el of $$(`input[name="${id}-accent"]`)) el.checked = el.value === accent;
      const custom = !!accent && !SWATCHES.some(([hex]) => hex === accent);
      $('.mxt-custom').classList.toggle('is-on', custom);
      $('.mxt-custom input').value = accent || api.list.find((t) => t.id === choice[mode])?.accent || '#3b82f6';
      $('.mxt-custom span').style.background = custom ? accent : '';
      $('.mxt-custom i').style.visibility = custom ? 'hidden' : '';
    }

    function save(patch) {
      choice = { ...choice, ...patch };
      render();
      const status = $('.mxt-status');
      status.textContent = '';
      const failed = () => { status.textContent = 'Could not save your look. Check your connection and try again.'; };
      try {
        Promise.resolve(api.save(choice)).then((res) => { if (res === false || res?.ok === false) failed(); }, failed);
      } catch {
        failed();
      }
    }

    function preview(patch) {
      choice = { ...choice, ...patch };
      api.preview(choice);
    }

    root.addEventListener('input', (e) => {
      const { key } = e.target.dataset;
      if (key) {
        readout(key, e.target.value);
        // Text size waits for release: resizing while dragging moves the slider under the pointer.
        if (key !== 'textScale') preview({ [key]: Number(e.target.value) });
      } else if (e.target.type === 'color') {
        preview({ accent: e.target.value });
      }
    });

    root.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.key) save({ [el.dataset.key]: Number(el.value) });
      else if (el.dataset.check === 'auto') save({ mode: el.checked ? 'auto' : shownMode() });
      else if (el.dataset.check === 'contrast') save({ contrast: el.checked ? 'high' : 'normal' });
      else if (el.dataset.check === 'motion') save({ motion: el.checked ? 'less' : 'full' });
      else if (el.type === 'color') save({ accent: el.value });
      else if (el.name === `${id}-mode`) save({ mode: el.value });
      else if (el.name === `${id}-accent`) save({ accent: el.value || null });
      else if (el.name === `${id}-dark`) save({ dark: el.value });
      else if (el.name === `${id}-light`) save({ light: el.value });
    });

    $('.mxt-reset').addEventListener('click', () => save({
      mode: 'dark', dark: 'original', light: api.list.find((t) => t.mode === 'light').id,
      shade: 0, accent: null, textScale: 1, round: 1, contrast: 'normal', motion: 'full',
    }));

    // Keep in step with saves made elsewhere and with the computer's light/dark setting.
    const sync = () => { choice = { ...api.choice() }; render(); };
    window.addEventListener('maximus-theme', sync);
    system.addEventListener('change', render);

    render();
    container.appendChild(root);

    return {
      destroy() {
        window.removeEventListener('maximus-theme', sync);
        system.removeEventListener('change', render);
        root.remove();
      },
    };
  }

  return { mount };
})();
