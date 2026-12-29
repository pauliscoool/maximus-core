/**
 * agy.js — Anti-Gravity CLI session manager
 *
 * Manages a persistent PTY running `agy`. Exposes:
 *   sendMessage(text, onChunk, onDone, onError) — send a user message, stream response
 *   resetSession() — kill and respawn agy (new conversation)
 *   getStatus() — 'starting' | 'ready' | 'working' | 'dead'
 *
 * How it works:
 *   agy is a full-screen TUI. We parse its output by tracking the visible
 *   "content region" lines — text lines that appear between the border lines
 *   (sequences of ─ chars). When the prompt line ("> ") reappears after a
 *   response, we know the response is complete.
 *
 *   Rather than fighting the cursor-movement codes, we accumulate all raw PTY
 *   data, strip escape sequences, reconstruct the logical text, and extract
 *   the response content.
 */

import * as pty from 'node-pty';
import { EventEmitter } from 'events';
import os from 'os';
import path from 'path';
import { guardedTask } from './agent-guard.js';

const AGY_BIN = process.env.AGY_BIN || path.join(os.homedir(), '.local/bin/agy');
// agy idle prompt: a line that is just ">" optionally followed by spaces
const PROMPT_RE = /(?:^|\n|\r)>\s*(?:\n|\r|$)/;
// agy "ready" footer line that only appears when idle (not while generating)
const SHORTCUTS_RE = /for shortcuts/i;
const GENERATING_RE = /Generating\.|Running\.|Awaiting/i;
const BORDER_RE = /^[─\-]{10,}/;                   // ─────────── separator lines

// ── ANSI strip ────────────────────────────────────────────────────────────────
function stripAnsi(s) {
  return s
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '')       // CSI sequences
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '') // OSC sequences
    .replace(/\x1b[()][AB012]/g, '')               // charset
    .replace(/\x1b[=>]/g, '')                      // keypad mode
    .replace(/\x1b[MNOPQRSTUVWXYZ\\]/g, '')        // other escapes
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ''); // control chars
}

// ── Reconstruct visible lines from a chunk of PTY data ────────────────────────
// agy constantly redraws, so we take the last "screen paint" — the segment after
// the last clear-screen or erase-display sequence. Within that we strip ANSI and
// clean up carriage-return based overwriting.
function extractVisibleLines(raw) {
  // Find the last full-screen repaint anchor: ESC[H ESC[2J or ESC[J
  const parts = raw.split(/\x1b\[(?:2J|3J|H\x1b\[2J|\d*J)/);
  const lastPaint = parts[parts.length - 1];
  const clean = stripAnsi(lastPaint);

  // Process carriage returns (overwriting)
  const lines = [];
  for (const rawLine of clean.split('\n')) {
    // Split on \r and take last non-empty segment (last overwrite wins)
    const segments = rawLine.split('\r').filter(s => s.length > 0);
    lines.push(segments.length ? segments[segments.length - 1] : '');
  }
  return lines;
}

// ── Extract the AI response from a set of visible lines ───────────────────────
// agy layout (after stripping ANSI):
//   ─────────────  ← top border
//   > (or content lines)
//   ─────────────  ← bottom border
//   ? for shortcuts    Gemini ...
//
// The response text sits between the first border and the prompt/next border.
// We grab all non-border, non-prompt, non-spinner content lines.
function extractResponse(lines) {
  const result = [];
  let inContent = false;

  for (const line of lines) {
    const trimmed = line.trim();

    // Skip the initial splash screen elements
    if (trimmed.startsWith('Antigravity CLI') ||
        /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(trimmed) ||
        trimmed.startsWith('Gemini ') || trimmed === '~') continue;

    // Border lines toggle content region
    if (BORDER_RE.test(trimmed)) {
      if (!inContent) { inContent = true; continue; }
      break; // second border = end of content
    }

    if (!inContent) continue;

    // Skip prompt lines and footer hints
    if (PROMPT_RE.test(trimmed)) break;
    if (trimmed === '? for shortcuts' || trimmed.startsWith('esc to cancel') ||
        trimmed.startsWith('Tip:') || trimmed.startsWith('Press up') ||
        trimmed.startsWith('> ') || trimmed.match(/^[▸▹]\s*agy/)) continue;

    // Skip tool-use lines (● Read(...), ● Bash(...))
    if (/^[●•○◉]\s+(Read|Bash|Write|Edit)\(/.test(trimmed)) continue;

    // Skip spinner lines
    if (GENERATING_RE.test(trimmed) && trimmed.length < 30) continue;
    if (/^[⣷⣯⣟⡿⢿⣻⣽⣾⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/.test(trimmed)) continue;

    result.push(line.trimEnd());
  }

  // Trim leading/trailing blank lines
  while (result.length && !result[0].trim()) result.shift();
  while (result.length && !result[result.length - 1].trim()) result.pop();

  return result.join('\n');
}

// ── AgySession ────────────────────────────────────────────────────────────────
class AgySession extends EventEmitter {
  constructor() {
    super();
    this._pty = null;
    this._status = 'dead';
    this._rawBuf = '';
    this._respBuf = '';
    this._streaming = false;
    this._pendingResolve = null;
    this._pendingReject = null;
    this._onChunk = null;
    this._idleTimer = null;
    this._startPromise = null;
    this.spawn();
  }

  get status() { return this._status; }

  spawn() {
    if (this._pty) {
      try { this._pty.kill(); } catch {}
      this._pty = null;
    }
    this._status = 'starting';
    this._rawBuf = '';
    this._respBuf = '';
    this._streaming = false;
    this._startPromise = new Promise((resolve) => {
      this._startResolve = resolve;
    });

    this._spawnTime = Date.now();
    this._pty = pty.spawn(AGY_BIN, [], {
      name: 'xterm-256color',
      cols: 120,
      rows: 40,
      cwd: process.env.HOME || os.homedir(),
      env: { ...process.env, TERM: 'xterm-256color', FORCE_COLOR: '0', NO_COLOR: '1' },
    });

    this._pty.onData(data => this._onData(data));

    this._pty.onExit(() => {
      this._status = 'dead';
      this._rawBuf = '';
      if (this._pendingReject) {
        this._pendingReject(new Error('agy session died'));
        this._pendingReject = null;
        this._pendingResolve = null;
        this._onChunk = null;
      }
      this.emit('statusChange', 'dead');
      // Auto-respawn after 3 seconds
      setTimeout(() => this.spawn(), 3000);
    });
  }

  _onData(data) {
    this._rawBuf += data;

    // Keep buffer from growing unboundedly (keep last 200KB)
    if (this._rawBuf.length > 200 * 1024) {
      this._rawBuf = this._rawBuf.slice(-200 * 1024);
    }

    // Check if agy is ready (prompt visible)
    const stripped = stripAnsi(this._rawBuf);

    if (this._status === 'starting') {
      // Ready when we see the idle prompt (>) AND the shortcuts hint,
      // OR just the prompt if we've been waiting > 8s (agy may have skipped the splash).
      const hasPrompt = PROMPT_RE.test(stripped);
      const hasFooter = SHORTCUTS_RE.test(stripped);
      const elapsed = Date.now() - this._spawnTime;
      if (hasPrompt && (hasFooter || elapsed > 8000)) {
        this._status = 'ready';
        if (this._startResolve) { this._startResolve(); this._startResolve = null; }
        this.emit('statusChange', 'ready');
      }
      return;
    }

    if (this._status === 'working' && this._pendingResolve) {
      // Response is complete when the idle prompt (>) reappears.
      // We check the last portion of the stripped buffer.
      const lines = stripped.split('\n');
      const lastFewLines = lines.slice(-10).join('\n');

      // "? for shortcuts" appears in the idle footer below the prompt.
      // Accept either: prompt + shortcuts hint, OR prompt alone if we've been
      // waiting a while (some agy versions omit the hint on short responses).
      const elapsedWorking = Date.now() - (this._workingStart || 0);
      const promptVisible = PROMPT_RE.test(lastFewLines) &&
        (SHORTCUTS_RE.test(lastFewLines) || elapsedWorking > 20000);

      if (promptVisible) {
        // Extract the response from the accumulated buffer
        const visibleLines = extractVisibleLines(this._rawBuf);
        const response = extractResponse(visibleLines);

        this._status = 'ready';
        this.emit('statusChange', 'ready');

        const resolve = this._pendingResolve;
        this._pendingResolve = null;
        this._pendingReject = null;
        this._onChunk = null;
        this._rawBuf = ''; // clear for next interaction

        // Clear idle timer
        if (this._idleTimer) { clearTimeout(this._idleTimer); this._idleTimer = null; }

        resolve(response);
      } else {
        // Stream partial content to onChunk
        if (this._onChunk) {
          const visibleLines = extractVisibleLines(this._rawBuf);
          const partial = extractResponse(visibleLines);
          if (partial && partial !== this._respBuf) {
            const newText = partial.slice(this._respBuf.length);
            if (newText) {
              this._respBuf = partial;
              this._onChunk(newText);
            }
          }
        }

        // Reset idle timer — if nothing happens for 45s, give up
        if (this._idleTimer) clearTimeout(this._idleTimer);
        this._idleTimer = setTimeout(() => {
          if (this._status === 'working' && this._pendingReject) {
            const reject = this._pendingReject;
            this._pendingResolve = null;
            this._pendingReject = null;
            this._onChunk = null;
            this._status = 'ready';
            this._rawBuf = '';
            this.emit('statusChange', 'ready');
            reject(new Error('agy response timeout'));
          }
        }, 45000);
      }
    }
  }

  // Wait for agy to be ready
  async waitReady(timeoutMs = 15000) {
    if (this._status === 'ready') return;
    if (this._status === 'dead') {
      this.spawn();
    }
    return Promise.race([
      this._startPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('agy startup timeout')), timeoutMs)),
    ]);
  }

  // Send a message and get a streaming response
  async send(text, onChunk) {
    if (this._status === 'working') throw new Error('agy is busy');

    await this.waitReady();

    this._rawBuf = '';
    this._respBuf = '';
    this._status = 'working';
    this._workingStart = Date.now();
    this._onChunk = onChunk || null;
    this.emit('statusChange', 'working');

    return guardedTask(() => new Promise((resolve, reject) => {
      this._pendingResolve = resolve;
      this._pendingReject = reject;
      // Send the message to agy
      this._pty.write(text + '\r');
    }));
  }

  // Send a slash command (no streaming needed for control commands)
  sendRaw(text) {
    if (this._pty) this._pty.write(text + '\r');
  }

  // Reset — send /new to start a fresh conversation
  async reset() {
    if (this._status === 'working') {
      // Interrupt first
      this._pty.write('\x03');
      await new Promise(r => setTimeout(r, 500));
    }
    // /new clears the conversation context in agy
    this.sendRaw('/new');
    this._status = 'ready';
    this._rawBuf = '';
    this._respBuf = '';
  }

  destroy() {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    if (this._pty) try { this._pty.kill(); } catch {}
  }
}

// ── Singleton session ─────────────────────────────────────────────────────────
let _session = null;

export function getAgySession() {
  if (!_session) _session = new AgySession();
  return _session;
}

export function destroyAgySession() {
  if (_session) { _session.destroy(); _session = null; }
}
