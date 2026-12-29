/*
 * terminal-clipboard.js — Claude Code, OpenCode and other full-screen apps own the mouse, so the text
 * they highlight never becomes an xterm selection. They send it as OSC 52 instead; this puts it on the
 * clipboard. Shared by dashboard.html and terminal.html.
 */
(() => {
  // A copy only counts right after this device used the terminal: replayed history and other
  // devices' copies carry the same sequence and must not replace what is on this clipboard.
  const USER_COPY_MS = 5000;
  let pending = null;

  function decodeOsc52(data) {
    const payload = String(data).slice(String(data).indexOf(';') + 1).replace(/\s+/g, '');
    if (!payload || payload === '?') return '';
    try {
      return new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)));
    } catch {
      return '';
    }
  }

  /** `write(text)` resolves true once copied; `notify(state)` gets 'copied' or 'waiting'. Call after term.open(). */
  window.bindTerminalOsc52 = function (term, write, notify = () => {}) {
    const touched = () => { term._userCopyAt = Date.now(); };
    term.element.addEventListener('keydown', touched, true);
    term.element.addEventListener('pointerdown', () => {
      touched();
      // On window: a drag is often released outside the terminal.
      window.addEventListener('pointerup', touched, { once: true, capture: true });
    }, true);
    term.parser.registerOscHandler(52, (data) => {
      const text = decodeOsc52(data);
      if (!text || Date.now() - (term._userCopyAt || 0) > USER_COPY_MS) return true;
      write(text).then((ok) => {
        pending = ok ? null : { text, write, notify };
        notify(ok ? 'copied' : 'waiting');
      });
      return true;
    });
  };

  // Browsers can refuse a copy that arrives too long after the click; finish it on the next key or click.
  function flush() {
    if (!pending) return;
    const p = pending;
    pending = null;
    p.write(p.text).then((ok) => {
      if (ok) p.notify('copied');
      else pending = pending || p;
    });
  }
  document.addEventListener('pointerdown', flush, true);
  document.addEventListener('keydown', flush, true);
})();
