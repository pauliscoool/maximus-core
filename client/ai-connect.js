// The "AI connections" window: which AI the chat uses, how it searches the web, and what it remembers.
(() => {
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
  const api = async (path, method = 'GET', body) => {
    const res = await fetch(`/api/ai/${path}`, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  };
  const changed = () => window.dispatchEvent(new Event('ai-connections'));
  const link = (href, text) => el('a', { href, textContent: text, target: '_blank', rel: 'noopener noreferrer' });
  let win;

  /** Buttons to pick a service, and the form for its key or address. */
  function adder(list, kind, done) {
    const choices = el('div', { className: 'choices' });
    const slot = el('div');
    for (const p of list) {
      const button = el('button', { type: 'button', textContent: p.name });
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => {
        choices.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        const needsAddress = p.address || p.id === 'custom';
        const base = el('input', { type: 'text', placeholder: p.id === 'custom' ? 'http://other-computer:11434' : 'https://search.example.com', autocomplete: 'off', spellcheck: false });
        base.setAttribute('aria-label', 'Address');
        const key = el('input', { type: 'password', placeholder: p.id === 'custom' ? 'Key, if it needs one' : 'Paste the key', autocomplete: 'off' });
        key.setAttribute('aria-label', 'Key');
        const save = el('button', { type: 'submit', className: 'solid', textContent: 'Connect' });
        const note = el('p', { className: 'note' });
        note.setAttribute('role', 'status');
        if (p.keys) note.append('Get a key at ', link(p.keys, new URL(p.keys).host), '. It is stored only on this computer.');
        else if (p.id === 'custom') note.append('Any server that speaks the OpenAI format: Ollama or LM Studio on another computer, vLLM, llama.cpp and more.');
        const form = el('form', {}, ...(needsAddress ? [base] : []), ...(p.address ? [] : [key]), save, note);
        form.onsubmit = async (e) => {
          e.preventDefault();
          save.disabled = true; save.textContent = 'Checking…';
          try { await api('connections', 'POST', { kind, provider: p.id, base: base.value, key: key.value }); changed(); await done(); } catch (err) {
            note.className = 'note bad'; note.textContent = err.message;
            save.disabled = false; save.textContent = 'Connect';
          }
        };
        slot.replaceChildren(form);
        form.querySelector('input').focus();
      };
      choices.append(button);
    }
    return [choices, slot];
  }

  async function models(section, fresh) {
    const data = await api(`connections${fresh ? '?fresh=1' : ''}`);
    const local = data.connections.filter((c) => c.local);
    const rows = data.connections.map((c) => {
      const row = el('div', { className: 'row' }, el('span', { className: `dot${c.error ? ' off' : ''}` }), el('div', { className: 'grow' }, c.name,
        el('small', { textContent: c.error || c.local ? `Models on this computer: ${c.models.length}` : `Models: ${c.models.length}${c.address ? `, ${c.address}` : ''}` })));
      if (c.saved) row.append(el('button', { type: 'button', textContent: 'Remove', onclick: async () => { await api(`connections/${c.id}`, 'DELETE'); changed(); models(section); } }));
      return row;
    });
    const again = el('button', { type: 'button', className: 'line', textContent: 'Look again', onclick: async () => { again.disabled = true; await models(section, true); changed(); } });
    section.models.replaceChildren(
      el('h3', { textContent: 'Connected' }),
      ...(rows.length ? rows : [el('p', { textContent: 'Nothing yet. Use a free model on this computer, or add a key below.' })]),
    );
    section.local.replaceChildren(el('h3', { textContent: 'Free and private: models on this computer' }), ...(local.length
      ? [el('p', { textContent: `${local.map((c) => c.name).join(' and ')} found. ${local.some((c) => c.models.length) ? 'Pick its models in the menu at the top of the chat.' : 'It has no model yet.'}` })]
      : [el('p', {}, 'Install ', link('https://ollama.com/download', 'Ollama'), ' or ', link('https://lmstudio.ai', 'LM Studio'), ' and it shows up here by itself. LM Studio: also switch on its local server.')]),
    el('p', {}, 'With Ollama, get a model in the Terminal: ', el('code', { textContent: 'ollama pull qwen3:4b' }), '. Bigger models answer better and need more memory.'), again);
    section.add.replaceChildren(el('h3', { textContent: 'Add an online AI' }), el('p', { textContent: 'You need your own account and key there.' }), ...adder(data.providers, 'model', () => models(section)));
    section.search.replaceChildren(el('h3', { textContent: 'Web search' }), ...(data.search
      ? [el('div', { className: 'row' }, el('span', { className: 'dot' }), el('div', { className: 'grow', textContent: data.search.name }),
        el('button', { type: 'button', textContent: 'Remove', onclick: async () => { await api(`connections/${data.search.id}`, 'DELETE'); models(section); } }))]
      : [el('p', { textContent: 'Works without a key: search words go to Exa, or DuckDuckGo and Wikipedia when that is busy. For many searches a day, or your own search server:' }), ...adder(data.searchers, 'search', () => models(section))]));
  }

  async function memory(box) {
    const [known, settings] = await Promise.all([api('memory'), fetch('/api/settings').then((r) => r.json())]);
    const use = el('input', { type: 'checkbox', checked: settings.memoryEnabled !== false });
    use.onchange = () => fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memoryEnabled: use.checked }) });
    const text = el('input', { type: 'text', maxLength: 500, placeholder: 'I prefer short answers' });
    text.setAttribute('aria-label', 'Something to remember');
    const note = el('p', { className: 'note bad' });
    const form = el('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('memory', 'POST', { text: text.value }); await memory(box); box.querySelector('input[type=text]').focus(); } catch (err) { note.textContent = err.message; } } },
      text, el('button', { type: 'submit', className: 'line', textContent: 'Add' }), note);
    box.replaceChildren(el('h3', { textContent: 'Memory' }),
      el('p', { textContent: 'Facts the AI keeps for every chat. It adds them when you say "remember", and you can change them here. They stay on this computer and are sent only to the AI you chat with.' }),
      ...(document.documentElement.dataset.lacks ? [] : [el('label', { className: 'check' }, use, 'Use memory in chats')]),
      ...known.map((m) => el('div', { className: 'row' }, el('div', { className: 'grow', textContent: m.text }),
        el('button', { type: 'button', textContent: 'Forget', onclick: async () => { await api(`memory/${m.id}`, 'DELETE'); memory(box); } }))), form);
  }

  function open(where) {
    const member = Boolean(document.documentElement.dataset.lacks); // somebody the owner added: only their own memories
    const title = member ? 'What the AI remembers about you' : 'AI connections and memory';
    if (!win) {
      const section = Object.fromEntries(['models', 'local', 'add', 'search', 'memory'].map((k) => [k, el('section')]));
      const close = el('button', { type: 'button', className: 'close', textContent: '✕', onclick: () => win.close() });
      close.setAttribute('aria-label', 'Close');
      win = el('dialog', { className: 'ai-window' }, el('header', {}, el('h2', { textContent: title }), close), el('div', { className: 'body' }, ...(member ? [section.memory] : Object.values(section))));
      win.setAttribute('aria-label', title);
      win.onclick = (e) => { if (e.target === win) win.close(); };
      win.section = section;
      document.body.append(win);
    }
    const { section } = win;
    if (!section.models.childNodes.length) section.models.append(el('p', { textContent: 'Looking for AI on this computer…' }));
    win.showModal();
    const failed = (box) => (err) => box.replaceChildren(el('p', { textContent: err.message }));
    return Promise.all([!member && models(section).catch(failed(section.models)), memory(section.memory).catch(failed(section.memory))])
      .then(() => { if (where === 'memory') section.memory.scrollIntoView({ block: 'start' }); });
  }

  window.AiConnect = { open, connections: () => api('connections').then((d) => d.connections) };
})();
