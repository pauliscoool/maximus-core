/**
 * speech-dedupe.js — collapse double-committed browser/OS speech-to-text.
 *
 * WhisperFlow / Windows Voice Typing / mobile IMEs often:
 *  1) paste the phrase once, then
 *  2) on Space or Enter, paste the same clipboard again (sometimes via Ctrl+V),
 *     so the PTY sees "hello hello" before the space/submit.
 *
 * Also guards the Ctrl+V fallback race: if a paste event is suppressed as a
 * duplicate, we still stamp _lastPasteTs so the 80ms clipboard re-read does
 * not paste a second copy.
 */
(function (global) {
  'use strict';

  /** Minimum length to treat as a dictation/paste payload (short phrases matter). */
  const MIN_PHRASE = 2;
  /** How long a committed dictation/paste is treated as "already sent". */
  const VOICE_PHRASE_TTL_MS = 6000;
  const PASTE_BURST_MS = 2000;
  const CONFIRM_SUPPRESS_MS = 800;

  function looksLikeSpokenPhrase(s) {
    if (!s) return false;
    const t = String(s).replace(/\s+/g, ' ').trim();
    return t.length >= MIN_PHRASE;
  }

  function normalizeSpeech(s) {
    return String(s || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .trim();
  }

  /** If value is exactly phrase+phrase (optional whitespace join), return one copy. */
  function collapseDuplicatedSpeech(value) {
    if (!value || value.length < MIN_PHRASE * 2) return value;

    if (value.length % 2 === 0) {
      const half = value.length / 2;
      const left = value.slice(0, half);
      if (left === value.slice(half) && looksLikeSpokenPhrase(left.trim())) {
        return left;
      }
    }

    const center = Math.floor(value.length / 2);
    for (let delta = 0; delta <= 12; delta++) {
      for (const pos of delta === 0 ? [center] : [center - delta, center + delta]) {
        if (pos <= 0 || pos >= value.length) continue;
        const left = value.slice(0, pos).replace(/\s+$/, '');
        const right = value.slice(pos).replace(/^\s+/, '');
        if (looksLikeSpokenPhrase(left) && left === right) return left;
      }
    }

    return value;
  }

  function stampPasteSeen(term) {
    if (term) term._lastPasteTs = Date.now();
  }

  function rememberVoicePhrase(term, text, { alreadySent = false } = {}) {
    if (!term || text == null) return;
    const cleaned = String(text).replace(/\r$/, '');
    if (!cleaned || cleaned.length < MIN_PHRASE) return;
    if (!cleaned.replace(/\s/g, '').length) return;
    term._lastVoiceInsert = {
      text: cleaned,
      norm: normalizeSpeech(cleaned),
      ts: Date.now(),
      // When clipboard handler notes then term.paste()s, onData must still send once.
      sentOnce: !!alreadySent,
    };
    stampPasteSeen(term);
  }

  function recentVoicePhrase(term, ttl = VOICE_PHRASE_TTL_MS) {
    const voice = term && term._lastVoiceInsert;
    if (!voice || !voice.text) return null;
    if (Date.now() - voice.ts > ttl) return null;
    return voice;
  }

  /** True when `candidate` is the same spoken phrase we already accepted. */
  function matchesRecentVoice(term, candidate) {
    const voice = recentVoicePhrase(term);
    if (!voice || candidate == null) return false;
    const raw = String(candidate).replace(/\r$/, '');
    if (!raw) return false;
    if (raw === voice.text) return true;
    const norm = normalizeSpeech(raw);
    if (norm && norm === (voice.norm || normalizeSpeech(voice.text))) return true;
    if (norm && voice.norm && (norm === voice.norm + ' ' || voice.norm === norm + ' ')) return true;
    return false;
  }

  /**
   * Should this clipboard/payload be forwarded to the PTY?
   * Stamps _lastPasteTs on rejects so Ctrl+V fallbacks do not re-paste.
   */
  function shouldAcceptTerminalPaste(term, text) {
    if (!text) return false;
    const voice = recentVoicePhrase(term);
    if (matchesRecentVoice(term, text)) {
      // Allow the first paste that established the memory (note → term.paste).
      if (voice && !voice.sentOnce) return true;
      stampPasteSeen(term);
      return false;
    }
    const collapsed = collapseDuplicatedSpeech(String(text).replace(/\r$/, ''));
    if (collapsed !== String(text).replace(/\r$/, '') && matchesRecentVoice(term, collapsed)) {
      if (voice && !voice.sentOnce) return true;
      stampPasteSeen(term);
      return false;
    }
    return true;
  }

  function noteTerminalPaste(term, text) {
    if (!term || !text) return;
    // Not yet delivered to PTY — onData / term.paste will mark sentOnce.
    rememberVoicePhrase(term, text, { alreadySent: false });
    stampPasteSeen(term);
  }

  function markVoiceSent(term, text) {
    const voice = recentVoicePhrase(term);
    if (!voice) {
      rememberVoicePhrase(term, text, { alreadySent: true });
      return;
    }
    if (matchesRecentVoice(term, text) || matchesRecentVoice(term, String(text).replace(/[ \t]+$/, ''))) {
      voice.sentOnce = true;
      voice.ts = Date.now();
      stampPasteSeen(term);
    }
  }

  function attachSpeechDedupe(el) {
    if (!el || el._speechDedupeBound) return () => {};
    el._speechDedupeBound = true;
    let lastValue = el.value || '';

    function scrub() {
      const before = el.value;
      let next = before;

      if (lastValue && lastValue.trim().length >= MIN_PHRASE) {
        const lv = lastValue;
        if (next === lv + lv) next = lv;
        else if (next === lv + ' ' + lv || next === lv + '\n' + lv) next = lv;
        else if (next.endsWith(lv)) {
          const head = next.slice(0, next.length - lv.length).replace(/\s+$/, '');
          if (head === lv.replace(/\s+$/, '')) next = lv;
        }
      }

      next = collapseDuplicatedSpeech(next);
      if (next !== before) {
        const start = el.selectionStart;
        const end = el.selectionEnd;
        el.value = next;
        try {
          const pos = next.length;
          el.setSelectionRange(
            start === end && start >= before.length - 2 ? pos : Math.min(start, pos),
            end === start && end >= before.length - 2 ? pos : Math.min(end, pos)
          );
        } catch (_) {}
      }
      lastValue = el.value;
    }

    el.addEventListener('input', scrub);
    el.addEventListener('compositionend', scrub);
    function onConfirmScrub(e) {
      if ((e.key === 'Enter' || e.key === ' ') && !e.shiftKey) scrub();
    }
    el.addEventListener('keydown', onConfirmScrub);
    return () => {
      el.removeEventListener('input', scrub);
      el.removeEventListener('compositionend', scrub);
      el.removeEventListener('keydown', onConfirmScrub);
      el._speechDedupeBound = false;
    };
  }

  function bindTerminalSpeechGuards(term) {
    function attach() {
      if (term._speechGuardBound) return;
      const ta = term.element?.querySelector('.xterm-helper-textarea');
      if (!ta) {
        requestAnimationFrame(attach);
        return;
      }
      term._speechGuardBound = true;
      term._recentInputBurst = null;

      ta.addEventListener('beforeinput', (e) => {
        const t = e.inputType || '';
        if (
          (t === 'insertText' || t === 'insertFromPaste' || t === 'insertReplacementText') &&
          e.data &&
          e.data.length >= MIN_PHRASE
        ) {
          if (matchesRecentVoice(term, e.data)) {
            const voice = recentVoicePhrase(term);
            if (voice && voice.sentOnce) {
              e.preventDefault();
              e.stopImmediatePropagation();
              stampPasteSeen(term);
              return;
            }
          }
          rememberVoicePhrase(term, e.data, { alreadySent: false });
        }
      });

      // Capture: only BLOCK duplicates that were already delivered. Do not remember
      // here — that would make the bubble-phase handler reject the first real paste.
      ta.addEventListener(
        'paste',
        (e) => {
          const text = e.clipboardData?.getData('text/plain');
          if (!text) return;
          const voice = recentVoicePhrase(term);
          if (matchesRecentVoice(term, text) && voice && voice.sentOnce) {
            e.preventDefault();
            e.stopImmediatePropagation();
            stampPasteSeen(term);
          }
        },
        true
      );

      ta.addEventListener(
        'keydown',
        (e) => {
          if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 'Enter') {
            term._voiceEnterTs = Date.now();
            term._voiceConfirmTs = Date.now();
          } else if (e.key === ' ' || e.code === 'Space') {
            term._voiceSpaceTs = Date.now();
            term._voiceConfirmTs = Date.now();
          }
        },
        true
      );
    }
    attach();

    return function wrapOnDataSend(data, send) {
      if (!data) return;
      const now = Date.now();

      const looksLikePaste = data.length > 1 && data.charCodeAt(0) !== 0x1b;
      const prev = term._recentInputBurst;
      if (
        looksLikePaste &&
        prev &&
        prev.data === data &&
        now - prev.ts < PASTE_BURST_MS
      ) {
        stampPasteSeen(term);
        return;
      }

      const voice = recentVoicePhrase(term);
      const confirmRecent =
        (term._voiceConfirmTs && now - term._voiceConfirmTs < CONFIRM_SUPPRESS_MS) ||
        (term._voiceEnterTs && now - term._voiceEnterTs < CONFIRM_SUPPRESS_MS) ||
        (term._voiceSpaceTs && now - term._voiceSpaceTs < CONFIRM_SUPPRESS_MS);

      if (voice && looksLikePaste) {
        const body = data.endsWith('\r') ? data.slice(0, -1) : data;
        const bodyNoTrailSpace = body.replace(/[ \t]+$/, '');
        const matched =
          matchesRecentVoice(term, body) || matchesRecentVoice(term, bodyNoTrailSpace);

        if (matched) {
          if (!voice.sentOnce) {
            voice.sentOnce = true;
            stampPasteSeen(term);
            term._recentInputBurst = { data, ts: now };
            send(data);
            return;
          }
          // Duplicate after first delivery — keep Enter only (Space is its own key event).
          stampPasteSeen(term);
          if (data.endsWith('\r')) {
            term._recentInputBurst = { data: '\r', ts: now };
            send('\r');
          }
          return;
        }

        const collapsed = collapseDuplicatedSpeech(bodyNoTrailSpace || body);
        if (collapsed !== body && looksLikeSpokenPhrase(collapsed)) {
          if (matchesRecentVoice(term, collapsed) && voice.sentOnce) {
            stampPasteSeen(term);
            if (data.endsWith('\r')) {
              term._recentInputBurst = { data: '\r', ts: now };
              send('\r');
            }
            return;
          }
          rememberVoicePhrase(term, collapsed, { alreadySent: true });
          const out = data.endsWith('\r') ? collapsed + '\r' : collapsed;
          term._recentInputBurst = { data: out, ts: now };
          send(out);
          return;
        }
      }

      if (
        looksLikePaste &&
        confirmRecent &&
        matchesRecentVoice(term, data.replace(/\r$/, '').replace(/[ \t]+$/, ''))
      ) {
        stampPasteSeen(term);
        if (data.endsWith('\r')) send('\r');
        return;
      }

      if (looksLikePaste && looksLikeSpokenPhrase(data.replace(/\r$/, ''))) {
        markVoiceSent(term, data.replace(/\r$/, ''));
      }

      term._recentInputBurst = { data, ts: now };
      send(data);
    };
  }

  global.collapseDuplicatedSpeech = collapseDuplicatedSpeech;
  global.attachSpeechDedupe = attachSpeechDedupe;
  global.bindTerminalSpeechGuards = bindTerminalSpeechGuards;
  global.matchesRecentVoicePhrase = matchesRecentVoice;
  global.rememberVoicePhrase = rememberVoicePhrase;
  global.shouldAcceptTerminalPaste = shouldAcceptTerminalPaste;
  global.noteTerminalPaste = noteTerminalPaste;
})(typeof window !== 'undefined' ? window : globalThis);
