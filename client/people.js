// Pictures of people: the round avatar, and the editor for it (picture, colour, icon). Used by the left panel, the Users
// page and the join page.
window.People = (() => {
  'use strict';
  const COLORS = ['#2563eb', '#0891b2', '#15803d', '#65a30d', '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#78716c', '#334155'];
  const ICONS = ['cat', 'dog', 'bird', 'fish', 'butterfly', 'leaf', 'tree', 'sun', 'moon', 'planet', 'rocket-launch', 'star', 'heart', 'crown', 'fire', 'lightning',
    'ghost', 'robot', 'game-controller', 'soccer-ball', 'bicycle', 'camera', 'music-notes', 'book-open', 'coffee', 'pizza'];
  const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
  const icon = (name) => el('i', { className: `ph ph-${name}`, ariaHidden: 'true' });

  /** Dark letters on a light colour, white on a dark one. */
  const ink = (hex) => ([1, 3, 5].reduce((sum, i, k) => sum + parseInt(hex.slice(i, i + 2), 16) * [0.299, 0.587, 0.114][k], 0) > 160 ? '#111111' : '#ffffff');
  const colorOf = (u) => u.color || COLORS[(u.id || 0) % COLORS.length];

  function avatar(u, size = 40) {
    const box = el('span', { className: 'who', ariaHidden: 'true' });
    box.style.setProperty('--who-size', `${size}px`);
    box.dataset.own = '';
    if (u.picture) box.append(el('img', { src: u.picture, alt: '', draggable: false }));
    else {
      box.style.setProperty('--who', colorOf(u));
      box.style.setProperty('--who-ink', ink(colorOf(u)));
      box.append(u.icon ? icon(u.icon) : (u.name || '?').split(/\s+/).map((w) => [...w][0] || '').slice(0, 2).join('').toUpperCase());
    }
    return box;
  }

  /** Lets the person move and zoom their picture in a circle. Gives back a small square picture, or null. */
  async function crop(file) {
    const img = await createImageBitmap(file);
    const SIZE = 256, canvas = el('canvas', { width: SIZE, height: SIZE, className: 'who-crop', tabIndex: 0, ariaLabel: 'Your picture. Drag it, or use the arrow keys.' });
    canvas.setAttribute('role', 'img');
    const zoom = el('input', { type: 'range', min: 1, max: 4, step: 0.01, value: 1, ariaLabel: 'Zoom' });
    const ctx = canvas.getContext('2d'), fit = SIZE / Math.min(img.width, img.height);
    let x = 0, y = 0;
    const draw = () => {
      const w = img.width * fit * zoom.value, h = img.height * fit * zoom.value, edge = (v, d) => Math.max(-(d - SIZE) / 2, Math.min((d - SIZE) / 2, v));
      x = edge(x, w); y = edge(y, h);
      ctx.clearRect(0, 0, SIZE, SIZE);
      ctx.drawImage(img, (SIZE - w) / 2 + x, (SIZE - h) / 2 + y, w, h);
    };
    zoom.oninput = draw;
    canvas.onpointerdown = (e) => canvas.setPointerCapture(e.pointerId);
    canvas.onpointermove = (e) => { if (e.buttons) { const k = SIZE / canvas.clientWidth; x += e.movementX * k; y += e.movementY * k; draw(); } };
    canvas.onkeydown = (e) => {
      const move = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[e.key];
      if (move) { e.preventDefault(); x += move[0]; y += move[1]; draw(); }
    };
    const use = el('button', { type: 'submit', value: 'use', className: 'who-btn is-main', textContent: 'Use this picture' });
    const box = el('dialog', { className: 'who-dialog' }, el('form', { method: 'dialog' },
      el('h2', { textContent: 'Move it into place' }), canvas,
      el('label', { className: 'who-zoom' }, icon('image'), zoom, icon('magnifying-glass-plus')),
      el('div', { className: 'who-row' }, el('button', { type: 'submit', value: '', className: 'who-btn', textContent: 'Cancel' }), use)));
    document.body.append(box);
    draw();
    box.showModal();
    canvas.focus();
    const done = await new Promise((ok) => { box.onclose = () => ok(box.returnValue === 'use'); });
    const data = done ? canvas.toDataURL('image/webp', 0.85) : null;
    box.remove();
    return data;
  }

  /** The editor. `save(change)` gets {picture: data url or null}, {color} or {icon}, and gives back the person as they are now. */
  function look(box, person, save) {
    let me = person;
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/heic', hidden: true });
    const say = el('p', { className: 'who-say', role: 'status' });
    const change = async (what) => { say.textContent = ''; try { me = await save(what); } catch (err) { say.textContent = err.message; } draw(); };
    const face = el('div', { className: 'who-face' }), pick = el('button', { type: 'button', className: 'who-btn', textContent: 'Choose a picture' });
    const drop = el('button', { type: 'button', className: 'who-btn', textContent: 'Remove picture' });
    pick.onclick = () => file.click();
    drop.onclick = () => change({ picture: null });
    file.onchange = async () => {
      const [chosen] = file.files;
      file.value = '';
      if (!chosen) return;
      let data;
      try { data = await crop(chosen); } catch { say.textContent = 'This browser can not open that picture. Try a JPG or PNG.'; return; }
      if (data) await change({ picture: data });
      pick.focus();
    };
    const swatch = (value, label) => {
      const b = el('button', { type: 'button', className: 'who-color', value, title: label });
      b.setAttribute('aria-label', label); b.style.setProperty('--who', value);
      b.onclick = () => change({ color: value });
      return b;
    };
    const names = ['Blue', 'Teal', 'Green', 'Lime', 'Gold', 'Orange', 'Red', 'Pink', 'Stone', 'Slate'];
    const own = el('input', { type: 'color', title: 'Your own color', ariaLabel: 'Your own color', onchange: () => change({ color: own.value }) });
    const colors = el('div', { className: 'who-colors', role: 'group', ariaLabel: 'Color' }, ...COLORS.map((c, i) => swatch(c, names[i])), own);
    const letters = el('button', { type: 'button', value: '', title: 'Letters', ariaLabel: 'Letters', onclick: () => change({ icon: null }) });
    const icons = el('div', { className: 'who-icons', role: 'group', ariaLabel: 'Icon' }, letters,
      ...ICONS.map((name) => { const b = el('button', { type: 'button', value: name, ariaLabel: name.replace('-', ' '), onclick: () => change({ icon: name }) }, icon(name)); return b; }));
    letters.dataset.own = '';
    const rest = el('div', { className: 'who-rest' }, el('b', { textContent: 'Color' }), colors, el('b', { textContent: 'Icon' }), icons);
    function draw() {
      face.replaceChildren(avatar(me, 112));
      drop.hidden = !me.picture;
      rest.hidden = Boolean(me.picture); // they only show without a picture
      own.value = colorOf(me);
      letters.textContent = avatar({ ...me, picture: null, icon: null }).textContent;
      for (const b of colors.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.value === colorOf(me)));
      for (const b of icons.children) b.setAttribute('aria-pressed', String(b.value === (me.icon || '')));
    }
    draw();
    box.classList.add('who-look');
    box.replaceChildren(el('div', { className: 'who-top' }, face, el('div', { className: 'who-row' }, pick, drop, file)), rest, say);
    return { set(next) { me = { ...me, ...next }; draw(); } };
  }

  /** What somebody may do, in a few words. */
  function perks(access) {
    if (!access) return [['crown', 'Everything']];
    return [
      ['gauge', 'Dashboard'],
      access.chat && ['chat', 'AI Chat'],
      access.files && ['folder-simple', access.files === 'change' ? 'Change files' : 'Look at files'],
      access.terminal && ['terminal-window', 'Terminal'],
      access.server && ['hard-drives', 'Server details'],
      access.manage && ['wrench', 'Start, stop and clean'],
    ].filter(Boolean);
  }
  const chips = (access) => el('ul', { className: 'who-perks' }, ...perks(access).map(([i, name]) => el('li', {}, icon(i), el('span', { textContent: name }))));

  if (!document.querySelector('link[href="/people.css"]')) document.head.append(el('link', { rel: 'stylesheet', href: '/people.css' }));
  return { COLORS, avatar, look, chips, el, icon };
})();
