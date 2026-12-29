/**
 * Claude Code CLI bridge for the Cursor Agents page.
 *
 * Spawns the real `claude` binary (never a shell alias) with print/stream-json
 * so tool cards, thinking, and text stream the same way Cursor Agents does.
 * `--setting-sources user,project,local` loads ~/.claude + project CLAUDE.md.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { guarded, updateDenyRules } from './agent-guard.js';
import { findCli } from './cli-path.js';

const DEFAULT_TIMEOUT_MS = Number(process.env.CLAUDE_CODE_TIMEOUT_MS || 900000);

const SEARCH_SCOPE_HINT = [
  'Tooling note: Grep and Glob time out after 25s on large trees (home directory, node_modules, Windows packaging).',
  'Always pass path to a small folder: server, client, or windows-app.',
  'Never Grep/Glob the home directory or assistant/ as a whole.',
].join(' ');

function withSearchScopeHint(prompt) {
  const text = String(prompt || '');
  if (/Grep and Glob time out after 25s/i.test(text)) return text;
  return `${SEARCH_SCOPE_HINT}\n\n${text}`;
}

const activeRuns = new Map();

function nvmClaudeCandidates() {
  const root = path.join(os.homedir(), '.nvm', 'versions', 'node');
  const out = [];
  try {
    for (const ver of fs.readdirSync(root)) {
      out.push(path.join(root, ver, 'bin', 'claude'));
    }
  } catch {}
  return out.sort().reverse();
}

export function resolveClaudeBin() {
  const candidates = [
    process.env.CLAUDE_CODE_BIN,
    ...nvmClaudeCandidates(),
    path.join(os.homedir(), '.local', 'bin', 'claude'),
    findCli('claude'),
    '/usr/local/bin/claude',
    '/usr/bin/claude',
  ].filter(Boolean);
  for (const bin of candidates) {
    try {
      if (bin && fs.existsSync(bin)) return bin;
    } catch {}
  }
  return 'claude';
}

function whichClaude(name) {
  if (String(name).includes(path.sep)) return fs.existsSync(name) ? name : null;
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return null;
}

export function claudeAvailable() {
  const bin = resolveClaudeBin();
  try {
    if (fs.existsSync(bin)) return true;
  } catch {}
  return whichClaude(bin) !== null;
}

export function listClaudeModels() {
  return [
    { id: 'default', label: 'Default', family: 'claude' },
    { id: 'sonnet', label: 'Sonnet', family: 'claude' },
    { id: 'opus', label: 'Opus', family: 'claude' },
    { id: 'fable', label: 'Fable', family: 'claude' },
    { id: 'haiku', label: 'Haiku', family: 'claude' },
  ];
}

export function killClaudeRun(key) {
  const id = String(key || '');
  const run = activeRuns.get(id);
  if (!run) return { ok: true, killed: false };
  run.cancelled = true;
  try { run.child.kill('SIGTERM'); } catch {}
  setTimeout(() => {
    try { run.child.kill('SIGKILL'); } catch {}
  }, 1500);
  return { ok: true, killed: true, runId: run.runId };
}

function permissionModeFor({ mode, force, autoReview, permissionMode }) {
  if (permissionMode) return String(permissionMode);
  const m = String(mode || 'agent').toLowerCase();
  if (m === 'plan') return 'plan';
  if (force) return 'bypassPermissions';
  if (autoReview) return 'acceptEdits';
  return 'default';
}

function ensurePath(envPath) {
  const extra = [
    path.join(os.homedir(), '.local', 'bin'),
    ...nvmClaudeCandidates().map((p) => path.dirname(p)),
  ];
  const parts = String(envPath || '').split(path.delimiter).filter(Boolean);
  const seen = new Set(parts);
  for (const dir of extra) {
    if (dir && !seen.has(dir) && fs.existsSync(dir)) {
      parts.unshift(dir);
      seen.add(dir);
    }
  }
  return parts.join(path.delimiter);
}

/**
 * @param {{
 *   prompt: string,
 *   cwd?: string,
 *   resume?: string,
 *   model?: string,
 *   mode?: string,
 *   force?: boolean,
 *   autoReview?: boolean,
 *   effort?: string,
 *   name?: string,
 *   timeoutMs?: number,
 *   key?: string,
 *   onEvent?: (evt: object, line: string|null) => void,
 * }} opts
 */
export function runClaudeCode(opts = {}) {
  const rawPrompt = String(opts.prompt || '').trim();
  if (!rawPrompt) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: 'Empty prompt',
      code: 1,
      cwd: opts.cwd || process.cwd(),
      bin: resolveClaudeBin(),
    });
  }
  let prompt = withSearchScopeHint(rawPrompt);
  const mode = String(opts.mode || 'agent').toLowerCase();
  if (mode === 'ask' && !/Ask mode:/i.test(prompt)) {
    prompt = `Ask mode: read-only — do not edit files or run commands that change state.\n\n${prompt}`;
  }

  let cwd = String(opts.cwd || process.env.HOME || os.homedir()).trim();
  try {
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) cwd = os.homedir();
  } catch {
    cwd = os.homedir();
  }

  const bin = resolveClaudeBin();
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--setting-sources', 'user,project,local',
    '--settings', JSON.stringify({ permissions: { deny: updateDenyRules() } }),
  ];
  const perm = permissionModeFor(opts);
  if (perm) args.push('--permission-mode', perm);
  const model = String(opts.model || '').trim();
  if (model && model !== 'default' && model !== 'auto') args.push('--model', model);
  const effort = String(opts.effort || '').trim().toLowerCase();
  if (effort && ['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) {
    args.push('--effort', effort);
  }
  if (opts.resume) args.push('--resume', String(opts.resume));
  const name = String(opts.name || '').trim();
  if (name && !/^new chat$/i.test(name)) args.push('--name', name.slice(0, 80));
  args.push(prompt);

  const timeoutMs = Math.max(5000, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS);
  const runId = crypto.randomBytes(8).toString('hex');
  const key = opts.key ? String(opts.key) : null;

  if (key && activeRuns.has(key)) {
    try { killClaudeRun(key); } catch {}
  }

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let lineBuf = '';
    let sessionId = opts.resume ? String(opts.resume) : null;
    const events = [];
    const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;

    const child = guarded(() => spawn(bin, args, {
      cwd,
      env: {
        ...process.env,
        HOME: os.homedir(),
        PATH: ensurePath(process.env.PATH),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }));

    const run = { runId, child, cancelled: false, startedAt: Date.now() };
    if (key) activeRuns.set(key, run);

    const finish = (payload) => {
      clearTimeout(timer);
      if (key && activeRuns.get(key)?.runId === runId) activeRuns.delete(key);
      if (settled) return;
      settled = true;
      resolve({ sessionId, ...payload });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000);
      finish({
        ok: false,
        stdout: stdout.slice(-12000),
        stderr: (stderr + `\nTimed out after ${timeoutMs}ms`).trim(),
        code: null,
        cwd,
        bin,
        cancelled: !!run.cancelled,
        runId,
        events,
      });
    }, timeoutMs);

    function handleLine(line) {
      const raw = String(line || '').trim();
      if (!raw) return;
      let evt = null;
      try { evt = JSON.parse(raw); } catch {
        if (onEvent) onEvent({ type: 'text', text: raw }, raw.slice(0, 160));
        return;
      }
      if (!sessionId && (evt?.session_id || evt?.sessionId)) {
        sessionId = String(evt.session_id || evt.sessionId);
      }
      events.push(evt);
      if (events.length > 200) events.shift();
      if (onEvent) onEvent(evt, null);
    }

    child.stdout.on('data', (chunk) => {
      const str = chunk.toString();
      stdout += str;
      if (stdout.length > 400000) stdout = stdout.slice(-300000);
      lineBuf += str;
      const parts = lineBuf.split('\n');
      lineBuf = parts.pop() || '';
      for (const part of parts) handleLine(part);
    });

    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 80000) stderr = stderr.slice(-60000);
      const first = d.toString().split('\n').find((l) => l.trim()) || '';
      if (first && onEvent) onEvent({ type: 'stderr', text: first }, first.slice(0, 160));
    });

    child.on('error', (err) => {
      finish({
        ok: false,
        stdout,
        stderr: err.message || String(err),
        code: 1,
        cwd,
        bin,
        cancelled: !!run.cancelled,
        runId,
        events,
      });
    });

    child.on('close', (code) => {
      if (lineBuf.trim()) handleLine(lineBuf);
      lineBuf = '';
      finish({
        ok: code === 0 && !run.cancelled,
        stdout,
        stderr: stderr.trim(),
        code,
        cwd,
        bin,
        cancelled: !!run.cancelled,
        runId,
        events,
      });
    });
  });
}

/* ── stream-json → Cursor Agents event contract ─────────────────────────── */

function shortPath(p) {
  const s = String(p || '');
  const home = os.homedir();
  return s.startsWith(home) ? `~${s.slice(home.length)}` : s;
}

function claudeToolKind(name) {
  const n = String(name || '').toLowerCase();
  if (n === 'bash' || n.startsWith('bash')) return 'shell';
  if (n === 'read') return 'read';
  if (n === 'edit' || n === 'write' || n === 'notebookedit') return 'edit';
  if (n === 'glob' || n === 'grep') return 'search';
  if (n.startsWith('web')) return 'web';
  if (n === 'todowrite' || n === 'todo') return 'todo';
  if (n === 'task' || n === 'agent') return 'task';
  if (n.startsWith('mcp__')) return 'mcp';
  return 'tool';
}

function toolMeta(name, input = {}) {
  const kind = claudeToolKind(name);
  const args = input && typeof input === 'object' ? input : {};
  const command = kind === 'shell' ? String(args.command || '') : '';
  const target = shortPath(args.file_path || args.path || args.file || args.directory || args.url || '');
  const title = String(args.description || name || kind).trim() || kind;
  return {
    kind,
    title,
    command,
    target,
    args: {
      command: command || undefined,
      path: args.file_path || args.path || undefined,
      pattern: args.pattern || args.glob || undefined,
      query: args.query || undefined,
      url: args.url || undefined,
      description: args.description || undefined,
    },
  };
}

function contentText(block) {
  if (!block) return '';
  if (typeof block === 'string') return block;
  if (typeof block.text === 'string') return block.text;
  if (typeof block.thinking === 'string') return block.thinking;
  if (typeof block.content === 'string') return block.content;
  return '';
}

function unwrapStreamEvent(evt) {
  if (!evt || typeof evt !== 'object') return evt;
  if (String(evt.type || '') === 'stream_event' && evt.event && typeof evt.event === 'object') {
    return evt.event;
  }
  return evt;
}

export function createClaudeEventReducer() {
  const state = {
    sessionId: null,
    model: null,
    cwd: null,
    streamed: '',
    finalText: '',
    thinking: '',
    usage: null,
    durationMs: null,
    isError: false,
    errorMessage: '',
    seq: 0,
    open: new Map(),
    jsonBuf: new Map(),
  };

  function rememberSession(evt) {
    const id = evt?.session_id || evt?.sessionId;
    if (id && !state.sessionId) state.sessionId = String(id);
  }

  function startTool(callId, name, input) {
    if (!callId || state.open.has(callId)) return null;
    const seq = state.seq++;
    const tool = toolMeta(name, input);
    state.open.set(callId, { seq, name, ...tool, startedAt: Date.now() });
    return {
      kind: 'tool_start',
      callId,
      seq,
      tool: {
        kind: tool.kind,
        title: tool.title,
        command: tool.command,
        target: tool.target,
        args: tool.args,
      },
    };
  }

  function endTool(callId, result = {}, failed = false) {
    const open = state.open.get(callId);
    if (!open && !callId) return null;
    state.open.delete(callId);
    const stdout = typeof result === 'string'
      ? result
      : String(result.content ?? result.stdout ?? result.output ?? '');
    return {
      kind: 'tool_end',
      callId,
      seq: open?.seq ?? state.seq++,
      result: {
        status: failed ? 'failed' : 'done',
        title: open?.title || open?.name || 'tool',
        command: open?.command || '',
        stdout: stdout.slice(0, 200000),
        stderr: String(result.stderr || ''),
        exitCode: failed ? 1 : 0,
        durationMs: open?.startedAt ? Date.now() - open.startedAt : null,
      },
    };
  }

  function push(rawEvt) {
    const out = [];
    if (!rawEvt || typeof rawEvt !== 'object') return out;
    rememberSession(rawEvt);
    const evt = unwrapStreamEvent(rawEvt);
    rememberSession(evt);
    const type = String(evt.type || rawEvt.type || '').toLowerCase();

    if (type === 'system' && (rawEvt.subtype === 'init' || evt.subtype === 'init')) {
      const src = rawEvt.subtype === 'init' ? rawEvt : evt;
      state.model = src.model || state.model;
      state.cwd = src.cwd || state.cwd;
      rememberSession(src);
      out.push({
        kind: 'init',
        sessionId: state.sessionId,
        model: src.model || null,
        cwd: src.cwd || null,
        permissionMode: src.permissionMode || null,
      });
      return out;
    }

    if (type === 'content_block_start') {
      const block = evt.content_block || {};
      if (block.type === 'tool_use' && block.id) {
        const started = startTool(String(block.id), block.name, block.input || {});
        if (started) out.push(started);
      }
      return out;
    }

    if (type === 'content_block_delta') {
      const delta = evt.delta || {};
      if (delta.type === 'thinking_delta' && delta.thinking) {
        state.thinking += delta.thinking;
        out.push({ kind: 'thinking', text: delta.thinking });
      } else if (delta.type === 'text_delta' && delta.text) {
        state.streamed += delta.text;
        out.push({ kind: 'delta', text: delta.text });
      } else if (delta.type === 'input_json_delta' && delta.partial_json) {
        const idx = String(evt.index ?? '');
        state.jsonBuf.set(idx, (state.jsonBuf.get(idx) || '') + delta.partial_json);
      }
      return out;
    }

    if (type === 'assistant' || (evt.message && Array.isArray(evt.message.content) && type !== 'user')) {
      const msg = evt.message || rawEvt.message || {};
      if (msg.model) state.model = msg.model;
      const blocks = Array.isArray(msg.content) ? msg.content : [];
      let text = '';
      for (const block of blocks) {
        if (block?.type === 'thinking' && block.thinking && !state.thinking) {
          state.thinking = block.thinking;
          out.push({ kind: 'thinking', text: block.thinking });
        }
        if (block?.type === 'text') text += contentText(block);
        if (block?.type === 'tool_use' && block.id) {
          const started = startTool(String(block.id), block.name, block.input || {});
          if (started) out.push(started);
        }
      }
      if (text) {
        state.finalText = text;
        if (!state.streamed) {
          state.streamed = text;
          out.push({ kind: 'delta', text });
        }
      }
      return out;
    }

    if (type === 'user') {
      const msg = evt.message || rawEvt.message || {};
      const blocks = Array.isArray(msg.content) ? msg.content : [];
      for (const block of blocks) {
        if (block?.type !== 'tool_result') continue;
        const ended = endTool(
          String(block.tool_use_id || ''),
          { content: contentText(block) || (typeof block.content === 'string' ? block.content : JSON.stringify(block.content || '')) },
          !!block.is_error,
        );
        if (ended) out.push(ended);
      }
      return out;
    }

    if (type === 'result') {
      if (typeof evt.result === 'string' && evt.result.trim()) state.finalText = evt.result;
      if (typeof rawEvt.result === 'string' && rawEvt.result.trim()) state.finalText = rawEvt.result;
      const usage = evt.usage || rawEvt.usage;
      if (usage) {
        state.usage = {
          inputTokens: usage.input_tokens ?? usage.inputTokens,
          outputTokens: usage.output_tokens ?? usage.outputTokens,
          cacheReadTokens: usage.cache_read_input_tokens,
          cacheWriteTokens: usage.cache_creation_input_tokens,
        };
      }
      if (Number.isFinite(evt.duration_ms) || Number.isFinite(rawEvt.duration_ms)) {
        state.durationMs = Number(evt.duration_ms ?? rawEvt.duration_ms);
      }
      if (evt.is_error || rawEvt.is_error) {
        state.isError = true;
        state.errorMessage = String(evt.error || rawEvt.error || evt.result || 'Claude Code reported an error');
      }
      rememberSession(rawEvt);
      out.push({
        kind: 'usage',
        usage: state.usage,
        durationMs: state.durationMs,
        isError: state.isError,
      });
      return out;
    }

    if (type === 'error') {
      state.isError = true;
      state.errorMessage = String(evt.error || evt.message || 'Claude Code error');
      out.push({ kind: 'error', message: state.errorMessage });
      return out;
    }

    if (type === 'stderr' || type === 'text') {
      const text = String(evt.text || evt.message || '').trim();
      if (text) out.push({ kind: 'log', text });
    }

    return out;
  }

  function finalize() {
    return {
      sessionId: state.sessionId,
      text: (state.finalText || state.streamed || '').trim(),
      thinking: state.thinking.trim(),
      usage: state.usage,
      durationMs: state.durationMs,
      isError: state.isError,
      errorMessage: state.errorMessage,
      model: state.model,
      cwd: state.cwd,
      openToolCalls: [...state.open.keys()],
    };
  }

  return { push, finalize, state };
}

export default {
  resolveClaudeBin,
  claudeAvailable,
  listClaudeModels,
  runClaudeCode,
  killClaudeRun,
  createClaudeEventReducer,
};
