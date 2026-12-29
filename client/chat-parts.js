// Shared by the AI Chat page and the small chat on the dashboard: reading the answer as it arrives, and showing what the
// AI is doing (searching, reading, remembering, asking to run a command).
(() => {
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const ICONS = {
    web_search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    read_page: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    remember: '<path d="M6 3h12v18l-6-4-6 4z"/>',
    forget: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>',
    search_chats: '<path d="M21 12a8 8 0 0 1-11.5 7.2L4 21l1.8-5.5A8 8 0 1 1 21 12z"/>',
    computer_status: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    run_command: '<path d="m5 7 5 5-5 5M13 17h6"/>',
    thinking: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  };
  const icon = (name) => { const s = el('span', 'cp-icon'); s.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.thinking}</svg>`; return s; };
  const LABELS = { // while it runs, when it is done
    web_search: ['Searching the web', 'Searched the web'],
    read_page: ['Reading a page', 'Read a page'],
    remember: ['Saving to memory', 'Saved to memory'],
    forget: ['Removing from memory', 'Removed from memory'],
    search_chats: ['Looking through old chats', 'Looked through old chats'],
    computer_status: ['Checking this computer', 'Checked this computer'],
    run_command: ['Running a command', 'Ran a command'],
  };

  /** Sends a question; `on(event)` gets every event. Throws with a readable message when the server refuses. */
  async function ask(body, on, signal) {
    const res = await fetch('/api/chat/stream', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || (res.status === 413 ? 'That file is too large.' : `The server answered with error ${res.status}.`));
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let rest = '', finished = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const event = JSON.parse(line.slice(6));
        if (event.type === 'error') throw new Error(event.error);
        if (event.type === 'done') finished = true;
        on(event);
      }
    }
    if (!finished) throw new Error('The connection to the server was lost.');
  }

  /** The list of steps above an answer. `box` is an empty element. */
  function activity(box) {
    const rows = new Map();
    let thought;
    box.classList.add('cp-steps');
    const step = (event) => {
      let row = rows.get(event.id);
      if (!row) {
        row = el('details', 'cp-step');
        row.append(el('summary'));
        rows.set(event.id ?? rows.size, row);
        box.append(row);
      }
      const running = event.state === 'run';
      const [doing, did] = LABELS[event.name] || ['Working', 'Worked'];
      row.className = `cp-step ${event.state}`;
      const head = row.firstChild;
      head.replaceChildren(icon(event.name), el('b', '', event.state === 'refused' ? 'Not allowed' : event.state === 'error' ? 'Did not work' : running ? doing : did), el('span', 'cp-detail', event.detail || ''));
      row.querySelectorAll('.cp-more').forEach((n) => n.remove());
      const more = el('div', 'cp-more');
      for (const { title, url } of event.links || []) {
        if (!/^https?:\/\//.test(url)) continue;
        const a = el('a', '', title || url);
        a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.title = url;
        more.append(a);
      }
      if (event.error) more.append(el('p', '', event.error));
      if (event.output) more.append(el('pre', '', event.output));
      if (more.childNodes.length) row.append(more);
      row.classList.toggle('empty', !more.childNodes.length);
    };
    return {
      step,
      thinking(text, over) {
        if (!thought) {
          thought = el('details', 'cp-step');
          thought.append(el('summary'), el('div', 'cp-more cp-thought'));
          box.prepend(thought);
        }
        thought.firstChild.replaceChildren(icon('thinking'), el('b', '', over ? 'Thought about it' : 'Thinking'));
        thought.classList.toggle('run', !over);
        thought.lastChild.textContent = text;
      },
      /** Asks before a command runs. */
      question(event) {
        const card = el('div', 'cp-ask');
        const memory = event.name === 'remember';
        card.append(el('strong', '', memory ? 'Save this to memory?' : 'Run this command on this computer?'));
        if (event.why) card.append(el('p', '', event.why));
        card.append(el('pre', '', event.detail));
        const buttons = el('div', 'cp-buttons');
        const yes = el('button', 'cp-yes', memory ? 'Save' : 'Allow');
        const no = el('button', 'cp-no', memory ? "Don't save" : "Don't allow");
        yes.type = no.type = 'button';
        const answer = async (allow) => {
          yes.disabled = no.disabled = true;
          await fetch('/api/chat/answer', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: event.id, allow }) }).catch(() => {});
          card.remove();
        };
        yes.onclick = () => answer(true);
        no.onclick = () => answer(false);
        buttons.append(no, yes);
        card.append(buttons);
        box.append(card);
      },
      /** The answer ended: nothing is still running or waiting. */
      close() {
        box.querySelectorAll('.cp-ask').forEach((n) => n.remove());
        rows.forEach((row) => row.classList.remove('run'));
      },
    };
  }

  /** A file ready to send: pictures are made smaller first, as services limit their size. */
  async function pack(file) {
    let blob = file;
    if (/^image\/(png|jpeg|webp|bmp|avif)$/.test(file.type)) {
      const picture = await createImageBitmap(file).catch(() => null);
      if (picture) {
        const scale = Math.min(1, 1568 / Math.max(picture.width, picture.height));
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
        const pen = canvas.getContext('2d');
        pen.fillStyle = '#ffffff'; pen.fillRect(0, 0, canvas.width, canvas.height);
        pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
        blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
      }
    }
    if (blob.size > 7 * 1024 * 1024) throw new Error('That file is too large. The limit is 7 MB.');
    const url = await new Promise((done, failed) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = () => failed(new Error('That file could not be read.')); r.readAsDataURL(blob); });
    return { name: file.name, type: blob.type, data: url.slice(url.indexOf(',') + 1) };
  }

  window.ChatParts = { ask, activity, pack };
})();
