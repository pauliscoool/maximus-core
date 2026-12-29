/**
 * Cursor Agent CLI bridge — spawn `agent` (same binary as typing `agent` in a terminal)
 * for coding jobs with project cwd context.
 *
 * Supports stream-json progress, --model auto, longer timeouts, and cancel/kill by key.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { guarded } from './agent-guard.js';

const DEFAULT_AGENT = process.env.CURSOR_AGENT_BIN
  || path.join(os.homedir(), '.local', 'bin', 'agent');

const DEFAULT_TIMEOUT_MS = Number(process.env.CURSOR_AGENT_TIMEOUT_MS || 900000);

/** Cursor Grep/Glob die at 25s if they walk home or all of assistant/. */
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

/** run key (chat id) -> active run handle */
const activeRuns = new Map();

/** Fallbacks in order: explicit env, ~/.local/bin/agent, ~/.local/bin/cursor-agent, PATH. */
export function resolveAgentBin() {
  const candidates = [
    DEFAULT_AGENT,
    path.join(os.homedir(), '.local', 'bin', 'cursor-agent'),
  ];
  for (const bin of candidates) {
    try {
      if (bin && fs.existsSync(bin)) return bin;
    } catch {}
  }
  return 'cursor-agent';
}

export function agentAvailable() {
  const bin = resolveAgentBin();
  try {
    if (fs.existsSync(bin)) return true;
  } catch {}
  // Bare name — trust PATH only if it actually resolves
  return whichAgent() !== null;
}

function whichAgent() {
  const name = resolveAgentBin();
  if (name.includes(path.sep)) return name;
  const dirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return null;
}

/**
 * Kill an in-flight Cursor agent by its key.
 * @returns {{ ok: boolean, killed: boolean, runId?: string }}
 */
export function killCursorRun(key) {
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

/**
 * Turn a stream-json event into a short human progress line (or null).
 */
export function summarizeStreamEvent(evt) {
  if (!evt || typeof evt !== 'object') return null;
  const type = String(evt.type || evt.event || '').toLowerCase();

  if (type === 'system' && evt.subtype === 'init') {
    return evt.model ? `Starting (model: ${evt.model})` : 'Starting agent…';
  }
  if (type === 'user') return null;

  if (type === 'thinking' || type === 'reasoning') {
    const text = extractText(evt).slice(0, 160);
    return text ? `Thinking: ${text}` : 'Thinking…';
  }

  if (type === 'tool_call' || type === 'tool-call' || type === 'tool') {
    const name = evt.toolName || evt.name || evt.tool || evt.subtype || 'tool';
    const detail = evt.args?.command || evt.arguments?.command || evt.input?.command
      || evt.args?.path || evt.arguments?.path || evt.input?.path
      || evt.args?.query || evt.arguments?.query
      || '';
    const d = String(detail).trim().slice(0, 120);
    return d ? `${name}: ${d}` : `Using ${name}…`;
  }

  if (type === 'tool_result' || type === 'tool-result') {
    const name = evt.toolName || evt.name || 'tool';
    return `Finished ${name}`;
  }

  if (type === 'assistant' || type === 'message' || type === 'text' || type === 'content_block_delta') {
    const text = extractText(evt).trim();
    if (!text) return null;
    // Prefer short status-like lines over dumping full reply mid-stream
    if (text.length > 180) return `Writing: ${text.slice(0, 160)}…`;
    return text;
  }

  if (type === 'result' || type === 'error') {
    if (evt.is_error || type === 'error') {
      return `Error: ${String(evt.error || evt.message || 'failed').slice(0, 160)}`;
    }
    return null;
  }

  // Fallback: any nested message content
  const text = extractText(evt).trim();
  if (text && text.length < 200 && !type.includes('delta')) return text.slice(0, 160);
  return null;
}

function extractText(evt) {
  if (!evt) return '';
  if (typeof evt.text === 'string') return evt.text;
  if (typeof evt.delta === 'string') return evt.delta;
  if (typeof evt.content === 'string') return evt.content;
  if (typeof evt.message === 'string') return evt.message;
  if (evt.message?.content) {
    const c = evt.message.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) {
      return c.map((p) => (typeof p === 'string' ? p : p?.text || p?.content || '')).join('');
    }
  }
  if (Array.isArray(evt.content)) {
    return evt.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
  }
  if (evt.delta?.text) return String(evt.delta.text);
  return '';
}

function collectAssistantText(evt, bag) {
  const type = String(evt?.type || '').toLowerCase();
  if (type === 'assistant' || type === 'message' || type === 'text' || type === 'result') {
    const t = extractText(evt);
    if (t) bag.push(t);
  }
}

/**
 * Run Cursor agent non-interactively (-p) in a project directory.
 * @param {{
 *   prompt: string,
 *   cwd?: string,
 *   resume?: string,
 *   model?: string|false,
 *   timeoutMs?: number,
 *   force?: boolean,
 *   stream?: boolean,
 *   agentId?: string,
 *   agentName?: string,
 *   onEvent?: (evt: object, line: string|null) => void,
 * }} opts
 * @returns {Promise<{ ok: boolean, stdout: string, stderr: string, code: number|null, cwd: string, bin: string, cancelled?: boolean, runId?: string, events?: object[] }>}
 */
export function runCursorAgent(opts = {}) {
  const rawPrompt = String(opts.prompt || '').trim();
  if (!rawPrompt) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: 'Empty prompt',
      code: 1,
      cwd: opts.cwd || process.cwd(),
      bin: resolveAgentBin(),
    });
  }
  const prompt = withSearchScopeHint(rawPrompt);

  let cwd = String(opts.cwd || process.env.HOME || os.homedir()).trim();
  try {
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
      cwd = os.homedir();
    }
  } catch {
    cwd = os.homedir();
  }

  const bin = resolveAgentBin();
  const useStream = opts.stream !== false;
  const args = ['-p', '--output-format', useStream ? 'stream-json' : 'text'];
  if (useStream) args.push('--stream-partial-output');
  if (opts.force !== false) args.push('--force');
  if (opts.autoReview) args.push('--auto-review');
  if (opts.resume) args.push('--resume', String(opts.resume));
  // `agent` mode is the CLI default and has no --mode value
  const mode = String(opts.mode || '').toLowerCase();
  if (mode === 'plan' || mode === 'ask') args.push('--mode', mode);
  // Auto unless explicitly overridden (model: false skips the flag)
  if (opts.model !== false) {
    args.push('--model', String(opts.model || 'auto'));
  }
  const extraDirs = [...new Set((opts.addDirs || []).map((d) => String(d || '').trim()).filter(Boolean))];
  for (const dir of extraDirs) args.push('--add-dir', dir);
  if (extraDirs.length || opts.trust) args.push('--trust');
  args.push(prompt);

  const timeoutMs = Math.max(5000, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS);
  const runId = crypto.randomBytes(8).toString('hex');
  const key = opts.key ? String(opts.key) : null;

  // Replace any previous run for this key
  if (key && activeRuns.has(key)) {
    try { killCursorRun(key); } catch {}
  }

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let lineBuf = '';
    let sessionId = opts.resume ? String(opts.resume) : null;
    const textParts = [];
    const events = [];
    const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;

    const child = guarded(() => spawn(bin, args, {
      cwd,
      env: { ...process.env, CURSOR_INVOKED_AS: 'agent' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }));

    const run = {
      runId,
      child,
      cancelled: false,
      agentId: opts.agentId || null,
      agentName: opts.agentName || 'Cursor',
      startedAt: Date.now(),
    };
    if (key) activeRuns.set(key, run);

    const finish = (payload) => {
      clearTimeout(timer);
      if (key && activeRuns.get(key)?.runId === runId) {
        activeRuns.delete(key);
      }
      if (settled) return;
      settled = true;
      resolve({ sessionId, ...payload });
    };

    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000);
      const assembled = textParts.join('').trim() || stdout.slice(-12000);
      finish({
        ok: false,
        stdout: assembled,
        stderr: (stderr + `\nTimed out after ${timeoutMs}ms`).trim(),
        code: null,
        cwd,
        bin,
        cancelled: !!run.cancelled,
        runId,
        events,
      });
    }, timeoutMs);

    function handleStdoutChunk(chunk) {
      const str = chunk.toString();
      stdout += str;
      if (stdout.length > 400000) stdout = stdout.slice(-300000);

      if (!useStream) return;

      lineBuf += str;
      const parts = lineBuf.split('\n');
      lineBuf = parts.pop() || '';
      for (const rawLine of parts) {
        const line = rawLine.trim();
        if (!line) continue;
        let evt = null;
        try { evt = JSON.parse(line); } catch {
          // Non-JSON line — treat as progress text
          if (onEvent) onEvent({ type: 'text', text: line }, line.slice(0, 160));
          textParts.push(line);
          continue;
        }
        if (!sessionId && evt?.session_id) sessionId = String(evt.session_id);
        events.push(evt);
        if (events.length > 200) events.shift();
        collectAssistantText(evt, textParts);
        const summary = summarizeStreamEvent(evt);
        if (onEvent) onEvent(evt, summary);
      }
    }

    child.stdout.on('data', handleStdoutChunk);
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 80000) stderr = stderr.slice(-60000);
      const s = d.toString().trim();
      if (s && onEvent) {
        const first = s.split('\n').find((l) => l.trim()) || '';
        if (first) onEvent({ type: 'stderr', text: first }, first.slice(0, 160));
      }
    });

    child.on('error', (err) => {
      finish({
        ok: false,
        stdout: textParts.join('').trim() || stdout,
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
      // Flush leftover buffer
      if (useStream && lineBuf.trim()) {
        try {
          const evt = JSON.parse(lineBuf.trim());
          events.push(evt);
          collectAssistantText(evt, textParts);
          const summary = summarizeStreamEvent(evt);
          if (onEvent) onEvent(evt, summary);
        } catch {
          textParts.push(lineBuf.trim());
        }
        lineBuf = '';
      }

      let finalOut = textParts.join('').trim();
      if (!finalOut) {
        // Fallback: try to parse whole stdout as stream-json lines
        if (useStream) {
          for (const line of stdout.split('\n')) {
            try {
              const evt = JSON.parse(line.trim());
              collectAssistantText(evt, textParts);
            } catch {}
          }
          finalOut = textParts.join('').trim();
        }
        if (!finalOut) finalOut = stdout.trim();
      }

      finish({
        ok: code === 0 && !run.cancelled,
        stdout: finalOut,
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

/* ── CLI helpers: model list + chat creation ───────────────────────────────── */

function runCli(args, { timeoutMs = 20000, cwd } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(resolveAgentBin(), args, {
      cwd: cwd || os.homedir(),
      env: { ...process.env, CURSOR_INVOKED_AS: 'agent' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout, stderr: err.message || String(err), code: 1 });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stdout, stderr, code });
    });
  });
}

const FALLBACK_MODELS = [{ id: 'auto', label: 'Auto' }];
let modelCache = { at: 0, models: null };
const MODEL_TTL_MS = 10 * 60 * 1000;

/** `--list-models` prints `id - Label` lines. Cached for 10 minutes. */
export async function listAgentModels({ force = false } = {}) {
  if (!force && modelCache.models && Date.now() - modelCache.at < MODEL_TTL_MS) {
    return modelCache.models;
  }
  const res = await runCli(['--list-models'], { timeoutMs: 25000 });
  const models = [];
  const seen = new Set();
  for (const rawLine of String(res.stdout || '').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z0-9._\-[\]=,:+]+)\s+-\s+(.+)$/);
    const id = m ? m[1] : (/^[A-Za-z0-9._\-]+$/.test(line) ? line : null);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({ id, label: m ? m[2].trim() : id });
  }
  if (!models.length) return modelCache.models || FALLBACK_MODELS;
  if (!seen.has('auto')) models.unshift({ id: 'auto', label: 'Auto' });
  modelCache = { at: Date.now(), models };
  return models;
}

/** Create a fresh CLI chat session and return its uuid (for --resume). */
export async function createAgentChat({ cwd } = {}) {
  const res = await runCli(['create-chat'], { timeoutMs: 30000, cwd });
  const match = String(res.stdout || '').match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return match ? match[0] : null;
}

/* ── Structured reducer for the Cursor Agents chat page ────────────────────── */

/**
 * Map a `tool_call` payload key to a short kind + display title.
 * Real shapes (CLI 2026.08): shellToolCall / readToolCall / editToolCall / …
 */
const TOOL_KINDS = {
  shellToolCall: 'shell',
  readToolCall: 'read',
  editToolCall: 'edit',
  writeToolCall: 'edit',
  deleteToolCall: 'delete',
  globToolCall: 'search',
  grepToolCall: 'search',
  searchToolCall: 'search',
  codebaseSearchToolCall: 'search',
  semanticSearchToolCall: 'search',
  lsToolCall: 'list',
  listToolCall: 'list',
  todoWriteToolCall: 'todo',
  writeTodosToolCall: 'todo',
  taskToolCall: 'task',
  webSearchToolCall: 'web',
  fetchToolCall: 'web',
  webFetchToolCall: 'web',
  mcpToolCall: 'mcp',
  callMcpToolToolCall: 'mcp',
  updateMemoryToolCall: 'memory',
  awaitToolCall: 'await',
  awaitShellToolCall: 'await',
  createPlanToolCall: 'plan',
  editPlanToolCall: 'plan',
  readLintsToolCall: 'lint',
  editNotebookToolCall: 'edit',
  generateImageToolCall: 'image',
  switchModeToolCall: 'mode',
};

function kindFromToolCallKey(key) {
  if (TOOL_KINDS[key]) return TOOL_KINDS[key];
  const raw = String(key || '').replace(/ToolCall$/i, '');
  if (!raw) return 'tool';
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/_/g, '-')
    .toLowerCase();
}

function pickToolPayload(toolCall) {
  if (!toolCall || typeof toolCall !== 'object') return { key: 'tool', kind: 'tool', payload: {} };
  for (const key of Object.keys(toolCall)) {
    if (key.endsWith('ToolCall') && toolCall[key] && typeof toolCall[key] === 'object') {
      return { key, kind: kindFromToolCallKey(key), payload: toolCall[key] };
    }
  }
  // Some payloads nest under toolCall / tool_call
  if (toolCall.toolCall && typeof toolCall.toolCall === 'object') {
    return pickToolPayload(toolCall.toolCall);
  }
  return { key: 'tool', kind: 'tool', payload: toolCall };
}

function shortPath(p) {
  const s = String(p || '');
  if (!s) return '';
  const home = os.homedir();
  return s.startsWith(home) ? `~${s.slice(home.length)}` : s;
}

function describeTool(kind, args, fallback) {
  const target = args?.path || args?.file || args?.filePath || args?.target || '';
  switch (kind) {
    case 'shell': return String(args?.command || 'shell command');
    case 'read': return `Read ${shortPath(target)}`;
    case 'edit': return `Edit ${shortPath(target)}`;
    case 'delete': return `Delete ${shortPath(target)}`;
    case 'search': return `Search ${args?.query || args?.pattern || args?.globPattern || ''}`.trim();
    case 'list': return `List ${shortPath(args?.path || args?.directory || '')}`.trim();
    case 'todo': return args?.name ? `Todo: ${args.name}` : 'Update todo list';
    case 'task': {
      const type = args?.subagentType || args?.subagent_type || '';
      const desc = args?.description || args?.prompt || 'task';
      return `Subagent${type ? ` (${type})` : ''}: ${desc}`.slice(0, 160);
    }
    case 'web': return `Web: ${args?.query || args?.url || ''}`.trim();
    case 'mcp': return `MCP: ${args?.toolName || args?.name || ''}`.trim();
    case 'await': return args?.command ? `Await: ${args.command}` : 'Await';
    case 'plan': return args?.name || args?.description || 'Plan';
    case 'lint': return `Lints ${shortPath(target)}`.trim();
    case 'mode': return `Mode: ${args?.target_mode_id || args?.mode || ''}`.trim();
    case 'image': return args?.description || 'Generate image';
    case 'memory': return args?.title || args?.name || 'Memory';
    default: {
      const named = args?.name || args?.description || args?.title || args?.toolName;
      if (named) return String(named).slice(0, 160);
      if (fallback && fallback !== 'tool' && fallback !== kind) return String(fallback).slice(0, 160);
      if (kind && kind !== 'tool') return kind;
      return 'Tool call';
    }
  }
}

/** Flatten TaskSuccess.conversationSteps into UI-friendly step objects. */
export function normalizeTaskSteps(rawSteps) {
  const steps = [];
  if (!Array.isArray(rawSteps)) return steps;
  for (const step of rawSteps) {
    if (!step || typeof step !== 'object') continue;
    // protobuf-json oneof shapes
    const thinking = step.thinkingMessage || step.thinking_message
      || (step.message?.case === 'thinkingMessage' ? step.message.value : null)
      || (step.message?.thinkingMessage);
    const assistant = step.assistantMessage || step.assistant_message
      || (step.message?.case === 'assistantMessage' ? step.message.value : null)
      || (step.message?.assistantMessage);
    const tool = step.toolCall || step.tool_call
      || (step.message?.case === 'toolCall' ? step.message.value : null)
      || (step.message?.toolCall);

    if (thinking?.text) {
      steps.push({ kind: 'thinking', text: String(thinking.text) });
      continue;
    }
    if (assistant?.text) {
      steps.push({ kind: 'assistant', text: String(assistant.text) });
      continue;
    }
    if (tool && typeof tool === 'object') {
      const { kind, payload } = pickToolPayload(tool);
      const args = payload?.args || {};
      steps.push({
        kind: 'tool',
        toolKind: kind,
        title: describeTool(kind, args, kind),
        command: kind === 'shell' ? String(args.command || '') : '',
        target: shortPath(args.path || args.file || args.directory || ''),
      });
    }
  }
  return steps;
}

function extractTaskSuccess(payload) {
  const result = payload?.result;
  if (!result) return null;
  // stream-json often uses { success: { ... } } or { result: { case:'success', value } }
  if (result.success) return result.success;
  if (result.result?.case === 'success') return result.result.value || result.result.success;
  if (result.case === 'success') return result.value;
  if (Array.isArray(result.conversationSteps) || Array.isArray(result.conversation_steps)) return result;
  return null;
}

function formatTaskStdout(args, success) {
  const parts = [];
  const prompt = args?.prompt || args?.description;
  if (prompt) parts.push(`Prompt:\n${String(prompt).slice(0, 4000)}`);
  const steps = normalizeTaskSteps(success?.conversationSteps || success?.conversation_steps);
  if (steps.length) {
    parts.push('Subagent activity:');
    for (const s of steps) {
      if (s.kind === 'thinking') parts.push(`  💭 ${s.text.slice(0, 1200)}`);
      else if (s.kind === 'assistant') parts.push(`  ✦ ${s.text.slice(0, 1200)}`);
      else if (s.kind === 'tool') {
        parts.push(`  ⚙ ${s.title}${s.command ? `\n    $ ${s.command}` : ''}`);
      }
    }
  }
  const suffix = success?.resultSuffix || success?.result_suffix;
  if (suffix) parts.push(String(suffix));
  const agentId = success?.agentId || success?.agent_id || args?.agentId || args?.agent_id;
  if (agentId) parts.push(`Agent id: ${agentId}`);
  return parts.join('\n\n').slice(0, 50000);
}

/**
 * Stateful reducer converting raw stream-json events into normalized UI events.
 *
 * Deliberately NOT using collectAssistantText: the CLI streams text deltas
 * (each stamped with timestamp_ms), then repeats the whole message once more
 * without a stamp, then a third time inside `result.result`. Concatenating all
 * of them triples the reply.
 */
export function createEventReducer() {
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
  };

  function push(evt) {
    const out = [];
    if (!evt || typeof evt !== 'object') return out;
    const type = String(evt.type || '').toLowerCase();
    if (evt.session_id && !state.sessionId) state.sessionId = String(evt.session_id);

    if (type === 'system' && evt.subtype === 'init') {
      state.model = evt.model || state.model;
      state.cwd = evt.cwd || state.cwd;
      out.push({
        kind: 'init',
        sessionId: state.sessionId,
        model: evt.model || null,
        cwd: evt.cwd || null,
        permissionMode: evt.permissionMode || null,
      });
      return out;
    }

    if (type === 'thinking') {
      const text = extractText(evt);
      if (evt.subtype === 'delta' && text) {
        state.thinking += text;
        out.push({ kind: 'thinking', text });
      } else if (evt.subtype === 'completed' && text && !state.thinking) {
        state.thinking = text;
        out.push({ kind: 'thinking', text });
      }
      return out;
    }

    if (type === 'assistant' || type === 'message') {
      const text = extractText(evt);
      if (!text) return out;
      if (evt.timestamp_ms) {
        state.streamed += text;
        out.push({ kind: 'delta', text });
      } else {
        // Unstamped = full-message repeat. Only useful if deltas never arrived.
        state.finalText = text;
        if (!state.streamed) {
          state.streamed = text;
          out.push({ kind: 'delta', text });
        }
      }
      return out;
    }

    if (type === 'tool_call') {
      const callId = String(evt.call_id || evt.tool_call?.toolCallId || `tool_${state.seq}`);
      const { kind, payload } = pickToolPayload(evt.tool_call);
      const args = payload?.args || {};
      const title = String(
        evt.tool_call?.description || payload?.description || args?.description || '',
      ).trim() || describeTool(kind, args, kind);

      if (evt.subtype === 'started') {
        if (state.open.has(callId)) return out;
        const seq = state.seq++;
        state.open.set(callId, { seq, kind, startedAt: Number(evt.tool_call?.startedAtMs) || Date.now() });
        out.push({
          kind: 'tool_start',
          callId,
          seq,
          tool: {
            kind,
            title,
            command: kind === 'shell' ? String(args.command || '') : '',
            target: shortPath(args.path || args.file || args.directory || ''),
            args: sanitizeToolArgs(kind, args),
            subagentType: args.subagentType || args.subagent_type || null,
            prompt: kind === 'task' ? String(args.prompt || args.description || '').slice(0, 8000) : null,
          },
        });
        return out;
      }

      if (evt.subtype === 'delta') {
        // Live subagent / tool progress (TaskToolCallDelta, etc.)
        const deltaText = extractText(evt)
          || String(payload?.delta?.text || payload?.text || evt.text || '').trim();
        if (deltaText) {
          out.push({ kind: 'tool_delta', callId, text: deltaText.slice(0, 4000) });
        }
        return out;
      }

      if (evt.subtype === 'completed' || evt.subtype === 'error' || evt.subtype === 'aborted') {
        const open = state.open.get(callId);
        state.open.delete(callId);
        const result = payload?.result || {};
        const success = result.success || null;
        const failure = result.error || result.failure || null;
        const startedAt = open?.startedAt || Number(evt.tool_call?.startedAtMs) || 0;
        const completedAt = Number(evt.tool_call?.completedAtMs) || Date.now();
        const exitCode = Number.isFinite(success?.exitCode) ? success.exitCode : null;
        const failed = !!failure || evt.subtype === 'error' || (exitCode != null && exitCode !== 0);

        const taskSuccess = kind === 'task' ? extractTaskSuccess(payload) : null;
        const taskSteps = taskSuccess
          ? normalizeTaskSteps(taskSuccess.conversationSteps || taskSuccess.conversation_steps)
          : [];
        const taskStdout = kind === 'task'
          ? formatTaskStdout(args, taskSuccess)
          : '';

        out.push({
          kind: 'tool_end',
          callId,
          seq: open?.seq ?? state.seq++,
          result: {
            status: evt.subtype === 'aborted' ? 'aborted' : failed ? 'failed' : 'done',
            title,
            command: kind === 'shell' ? String(args.command || '') : '',
            stdout: taskStdout
              || String(success?.stdout ?? success?.content ?? success?.message ?? '')
              || (typeof result === 'string' ? result : ''),
            stderr: String(success?.stderr || '')
              || (failure ? stringifyFailure(failure) : ''),
            exitCode,
            diff: String(success?.diffString || ''),
            linesAdded: Number.isFinite(success?.linesAdded) ? success.linesAdded : null,
            linesRemoved: Number.isFinite(success?.linesRemoved) ? success.linesRemoved : null,
            durationMs: Number.isFinite(success?.executionTime)
              ? success.executionTime
              : Number.isFinite(taskSuccess?.durationMs || taskSuccess?.duration_ms)
                ? Number(taskSuccess.durationMs || taskSuccess.duration_ms)
                : (startedAt && completedAt > startedAt ? completedAt - startedAt : null),
            steps: taskSteps,
            agentId: taskSuccess?.agentId || taskSuccess?.agent_id || args.agentId || args.agent_id || null,
            transcriptPath: taskSuccess?.transcriptPath || taskSuccess?.transcript_path || null,
            subagentType: args.subagentType || args.subagent_type || null,
            prompt: kind === 'task' ? String(args.prompt || args.description || '').slice(0, 8000) : null,
          },
        });
        return out;
      }
      return out;
    }

    if (type === 'result') {
      if (typeof evt.result === 'string' && evt.result.trim()) state.finalText = evt.result;
      if (evt.usage) state.usage = evt.usage;
      if (Number.isFinite(evt.duration_ms)) state.durationMs = evt.duration_ms;
      if (evt.is_error) {
        state.isError = true;
        state.errorMessage = String(evt.error || evt.message || 'Agent reported an error');
      }
      out.push({
        kind: 'usage',
        usage: evt.usage || null,
        durationMs: Number.isFinite(evt.duration_ms) ? evt.duration_ms : null,
        isError: !!evt.is_error,
      });
      return out;
    }

    if (type === 'error') {
      state.isError = true;
      state.errorMessage = String(evt.error || evt.message || extractText(evt) || 'Agent error');
      out.push({ kind: 'error', message: state.errorMessage });
      return out;
    }

    if (type === 'stderr' || type === 'text') {
      const text = extractText(evt).trim();
      if (text) out.push({ kind: 'log', text });
      return out;
    }

    return out;
  }

  function finalize() {
    // result.result is authoritative; deltas are the live fallback.
    const text = (state.finalText || state.streamed || '').trim();
    return {
      sessionId: state.sessionId,
      text,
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

function stringifyFailure(failure) {
  if (!failure) return '';
  if (typeof failure === 'string') {
    const trimmed = failure.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        return String(parsed.errorMessage || parsed.message || parsed.error || trimmed).slice(0, 4000);
      } catch {}
    }
    return failure;
  }
  return String(
    failure.errorMessage || failure.message || failure.error || failure.reason || JSON.stringify(failure),
  ).slice(0, 4000);
}

/** Keep tool args small and safe to store/render. */
function sanitizeToolArgs(kind, args) {
  if (!args || typeof args !== 'object') return null;
  const keep = {};
  const fields = ['command', 'workingDirectory', 'path', 'file', 'directory', 'query', 'pattern',
    'globPattern', 'url', 'description', 'prompt', 'toolName', 'name', 'timeout', 'streamContent',
    'subagentType', 'subagent_type', 'agentId', 'agent_id', 'model', 'resume'];
  for (const f of fields) {
    if (args[f] === undefined || args[f] === null) continue;
    const val = typeof args[f] === 'string' ? args[f].slice(0, 8000) : args[f];
    keep[f] = val;
  }
  return Object.keys(keep).length ? keep : null;
}
