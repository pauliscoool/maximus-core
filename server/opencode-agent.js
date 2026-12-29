/**
 * OpenCode CLI bridge — spawn `opencode run` for the OpenCode workspace page.
 *
 * OpenCode native sessions are first-class; we resume with --session <sessionID>.
 * Output is JSONL (--format json) with event types: step_start, tool_use, text, step_finish.
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { selectAutoModel, buildRoutedPrompt } from './opencode-router.js';
import { guarded } from './agent-guard.js';
import { findCli } from './cli-path.js';

const DEFAULT_BIN = process.env.OPENCODE_BIN || path.join(os.homedir(), '.opencode', 'bin', 'opencode');
const DEFAULT_TIMEOUT_MS = Number(process.env.OPENCODE_TIMEOUT_MS || 900000);

const activeRuns = new Map();

export function resolveOpenCodeBin() {
  const candidates = [
    DEFAULT_BIN,
    path.join(os.homedir(), '.opencode', 'bin', 'opencode'),
    findCli('opencode'),
  ];
  for (const bin of candidates) {
    try {
      if (bin && fs.existsSync(bin)) return bin;
    } catch {}
  }
  return 'opencode';
}

export function openCodeAvailable() {
  const bin = resolveOpenCodeBin();
  try {
    if (fs.existsSync(bin)) return true;
  } catch {}
  return whichOpenCode() !== null;
}

function whichOpenCode() {
  const name = resolveOpenCodeBin();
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

export function killOpenCodeRun(key) {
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
 * Run OpenCode non-interactively in a project directory.
 * @param {{
 *   prompt: string,
 *   cwd?: string,
 *   sessionId?: string,
 *   model?: string|false,
 *   timeoutMs?: number,
 *   key?: string,
 *   onEvent?: (evt: object) => void,
 * }} opts
 */
export function runOpenCode(opts = {}) {
  const prompt = String(opts.prompt || '').trim();
  if (!prompt) {
    return Promise.resolve({
      ok: false,
      stdout: '',
      stderr: 'Empty prompt',
      code: 1,
      cwd: opts.cwd || process.cwd(),
      bin: resolveOpenCodeBin(),
    });
  }

  let cwd = String(opts.cwd || process.env.HOME || os.homedir()).trim();
  try {
    if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) cwd = os.homedir();
  } catch {
    cwd = os.homedir();
  }

  let routed = null;
  let promptForRun = prompt;
  let model = String(opts.model || 'auto');
  const rawModel = String(opts.model || 'auto').trim().toLowerCase();
  if (rawModel === 'auto' || !rawModel) {
    routed = selectAutoModel(prompt, { effort: opts.effort });
    model = routed.model;
    if (routed.task && routed.task !== 'trivial' && routed.task !== 'general') {
      promptForRun = buildRoutedPrompt(prompt, routed.task);
    }
  }
  const bin = resolveOpenCodeBin();
  const args = ['run', '--format', 'json'];
  const force = opts.force !== false && opts.force !== 0 && opts.force !== '0' && opts.force !== 'false';
  if (force) args.push('--auto');
  args.push('-m', model);
  const AGENT_FOR_MODE = { agent: 'build', plan: 'plan', ask: 'build' };
  const mode = String(opts.mode || 'agent').toLowerCase();
  args.push('--agent', AGENT_FOR_MODE[mode] || 'build');
  const effort = String(opts.effort || '').trim().toLowerCase();
  if (effort && effort !== 'medium') {
    // Only pass --variant when the target model actually declares variants;
    // otherwise the CLI errors or silently misroutes. Pick the declared tier
    // closest to what was asked for.
    const wanted = { low: ['minimal', 'none', 'low'], medium: ['medium', 'low', 'thinking'], high: ['high'], xhigh: ['xhigh', 'high', 'max'], max: ['max', 'xhigh', 'high'] }[effort] || [effort];
    let variants = Array.isArray(opts.modelVariants) ? opts.modelVariants : null;
    if (!variants && opts.lookupModelVariants) {
      try { variants = opts.lookupModelVariants(model) || null; } catch {}
    }
    if (variants && variants.length) {
      const hit = wanted.find((v) => variants.includes(v));
      if (hit) args.push('--variant', hit);
    } else if (!variants) {
      // Unknown catalog (no metadata): keep the legacy coarse mapping.
      let variant = 'high';
      if (effort === 'low') variant = 'minimal';
      else if (effort === 'xhigh' || effort === 'max') variant = 'max';
      args.push('--variant', variant);
    }
    // variants === [] (declared none): deliberately no --variant flag.
  }
  if (opts.sessionId) args.push('--session', String(opts.sessionId));
  else if (opts.continue) args.push('--continue');
  args.push('--dir', cwd);
  args.push(promptForRun);

  const timeoutMs = Math.max(5000, Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS);
  const runId = crypto.randomBytes(8).toString('hex');
  const key = opts.key ? String(opts.key) : null;

  if (key && activeRuns.has(key)) {
    try { killOpenCodeRun(key); } catch {}
  }

  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let lineBuf = '';
    let sessionId = opts.sessionId ? String(opts.sessionId) : null;
    const events = [];
    const onEvent = typeof opts.onEvent === 'function' ? opts.onEvent : null;
    let lastUsage = null;

    if (routed && onEvent) {
      try { onEvent({ type: 'routed', model: routed.model, task: routed.task, complexity: routed.complexity, mode: routed.mode }); } catch {}
    }

    const child = guarded(() => spawn(bin, args, {
      cwd,
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }));

    const run = {
      runId,
      child,
      cancelled: false,
      startedAt: Date.now(),
    };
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
        usage: lastUsage,
      });
    }, timeoutMs);

    function handleStdoutChunk(chunk) {
      const str = chunk.toString();
      stdout += str;
      if (stdout.length > 400000) stdout = stdout.slice(-300000);

      lineBuf += str;
      const parts = lineBuf.split('\n');
      lineBuf = parts.pop() || '';
      for (const rawLine of parts) {
        const line = rawLine.trim();
        if (!line) continue;
        let evt = null;
        try { evt = JSON.parse(line); } catch {
          if (onEvent) onEvent({ type: 'text', text: line });
          continue;
        }
        if (evt?.sessionID && !sessionId) sessionId = String(evt.sessionID);
        if (evt?.part?.tokens) lastUsage = evt.part.tokens;
        events.push(evt);
        if (events.length > 200) events.shift();
        if (onEvent) onEvent(evt);
      }
    }

    child.stdout.on('data', handleStdoutChunk);
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 80000) stderr = stderr.slice(-60000);
      const s = d.toString().trim();
      if (s && onEvent) onEvent({ type: 'stderr', text: s.split('\n')[0] });
    });

    child.on('error', (err) => {
      finish({
        ok: false,
        stdout: stdout.trim(),
        stderr: err.message || String(err),
        code: 1,
        cwd,
        bin,
        cancelled: !!run.cancelled,
        runId,
        events,
        usage: lastUsage,
      });
    });

    child.on('close', (code) => {
      if (lineBuf.trim()) {
        try {
          const evt = JSON.parse(lineBuf.trim());
          if (evt?.sessionID && !sessionId) sessionId = String(evt.sessionID);
          if (evt?.part?.tokens) lastUsage = evt.part.tokens;
          if (onEvent) onEvent(evt);
        } catch {
          if (onEvent) onEvent({ type: 'text', text: lineBuf.trim() });
        }
        lineBuf = '';
      }
      finish({
        ok: code === 0 && !run.cancelled,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        code,
        cwd,
        bin,
        cancelled: !!run.cancelled,
        runId,
        events,
        usage: lastUsage,
      });
    });
  });
}

/* ── Reducer: OpenCode JSONL -> normalized UI events ─────────────────────── */

function shortPath(p) {
  const s = String(p || '');
  if (!s) return '';
  const home = os.homedir();
  return s.startsWith(home) ? `~${s.slice(home.length)}` : s;
}

function isQuestionToolName(tool) {
  const s = String(tool || '').toLowerCase();
  return s.includes('question') || s === 'ask' || s === 'askuserquestion' || s === 'ask_user';
}

function normalizeQuestions(input) {
  const out = [];
  const pushQ = (q, opts, id) => {
    const question = String(q || '').trim();
    if (!question) return;
    const options = Array.isArray(opts) ? opts.map((o) => {
      if (typeof o === 'string') return { label: o, description: '' };
      return { label: String(o?.label || o?.text || o?.value || ''), description: String(o?.description || '') };
    }).filter((o) => o.label) : [];
    out.push({ id: String(id || `q-${out.length + 1}`), question, options, multi: !!input?.multi });
  };
  if (Array.isArray(input?.questions)) {
    for (const q of input.questions) {
      if (typeof q === 'string') pushQ(q, [], null);
      else pushQ(q?.question || q?.prompt || q?.text, q?.options || q?.choices, q?.id);
    }
  } else if (Array.isArray(input?.options) || typeof input?.question === 'string' || typeof input?.prompt === 'string') {
    pushQ(input.question || input.prompt, input.options || input.choices, input.id);
  } else if (typeof input === 'string' && input.trim()) {
    pushQ(input, [], null);
  }
  return out;
}

function describeOpenCodeTool(tool, input) {
  switch (tool) {
    case 'read': return `Read ${shortPath(input?.filePath || input?.path)}`;
    case 'write': return `Write ${shortPath(input?.filePath || input?.path)}`;
    case 'edit': return `Edit ${shortPath(input?.filePath || input?.path)}`;
    case 'bash': return String(input?.command || 'shell command');
    case 'websearch': return `Web search: ${input?.query || ''}`.trim();
    case 'webfetch': return `Web fetch: ${input?.url || ''}`.trim();
    case 'question':
    case 'ask': return `Question: ${String(input?.question || input?.prompt || '').slice(0, 80)}`;
    default: {
      if (isQuestionToolName(tool)) return `Question: ${String(input?.question || input?.prompt || '').slice(0, 80)}`;
      return `${tool || 'tool'}`;
    }
  }
}

export function createOpenCodeEventReducer() {
  const state = {
    sessionId: null,
    model: null,
    streamed: '',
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
    if (evt.sessionID && !state.sessionId) state.sessionId = String(evt.sessionID);

    if (type === 'step_start') {
      const taskHint = evt.step?.type || evt.part?.type || '';
      const label = taskHint ? `${taskHint}…` : 'Thinking…';
      state.thinking += (state.thinking ? '\n' : '') + label;
      out.push({ kind: 'thinking', text: state.thinking.endsWith(label) ? `${label}\n` : `${label}\n` });
      return out;
    }
    if (type === 'reasoning' || evt.part?.type === 'reasoning' || evt.part?.reasoning) {
      const text = evt.part?.text || evt.part?.reasoning || evt.text || '';
      if (text) {
        state.thinking += text;
        out.push({ kind: 'thinking', text });
      }
      return out;
    }

    if (type === 'tool_use') {
      const part = evt.part || {};
      const tool = part.tool || 'tool';
      const callId = String(part.callID || `${tool}_${state.seq}`);
      const input = part.state?.input || {};
      const status = part.state?.status || 'completed';
      const isQ = isQuestionToolName(tool) || normalizeQuestions(input).length > 0;
      const title = describeOpenCodeTool(tool, input);
      const seq = state.seq++;
      state.open.set(callId, { seq, kind: isQ ? 'question' : tool });
      let argsForUi = input;
      if (isQ) {
        const qs = normalizeQuestions(input);
        if (qs.length) argsForUi = { ...input, questions: qs, _normalized: true };
      }
      out.push({
        kind: 'tool_start',
        callId,
        seq,
        tool: {
          kind: isQ ? 'question' : tool,
          title,
          command: tool === 'bash' ? String(input.command || '') : '',
          target: shortPath(input.filePath || input.path || input.directory || ''),
          args: argsForUi,
        },
      });

      // Question stays open until user answers via next prompt — don't auto-close even if status=completed
      if (isQ) return out;

      if (status === 'completed' || status === 'error' || status === 'aborted') {
        state.open.delete(callId);
        const output = part.state?.output || '';
        const failed = status === 'error';
        out.push({
          kind: 'tool_end',
          callId,
          seq,
          result: {
            status: status === 'aborted' ? 'aborted' : failed ? 'failed' : 'done',
            title,
            command: tool === 'bash' ? String(input.command || '') : '',
            stdout: String(output).slice(0, 50000),
            stderr: failed ? String(output).slice(0, 50000) : '',
            exitCode: failed ? 1 : 0,
            diff: '',
            linesAdded: null,
            linesRemoved: null,
            durationMs: null,
          },
        });
      }
      return out;
    }
    // Fallback: some opencode builds emit question as a top-level type
    if (type === 'question' || type === 'ask' || type === 'askuserquestion') {
      const input = evt.part || evt.input || evt;
      const qs = normalizeQuestions(input);
      if (qs.length) {
        const callId = String(evt.callID || `question_${state.seq}`);
        const seq = state.seq++;
        state.open.set(callId, { seq, kind: 'question' });
        out.push({
          kind: 'tool_start',
          callId,
          seq,
          tool: { kind: 'question', title: `Question: ${qs[0].question.slice(0,80)}`, command: '', target: '', args: { questions: qs, _normalized: true, ...input } },
        });
        // keep open until answered via next turn; don't auto-close
        return out;
      }
    }

    if (type === 'text') {
      const text = evt.part?.text || evt.text || '';
      if (text) {
        state.streamed += text;
        out.push({ kind: 'delta', text });
      }
      return out;
    }

    if (type === 'step_finish') {
      const tokens = evt.part?.tokens || evt.tokens;
      if (tokens) {
        state.usage = {
          input_tokens: Number(tokens.input) || 0,
          output_tokens: Number(tokens.output) || 0,
          total_tokens: Number(tokens.total) || 0,
          reasoning_tokens: Number(tokens.reasoning) || 0,
        };
      }
      out.push({ kind: 'usage', usage: state.usage, durationMs: null, isError: state.isError });
      return out;
    }

    if (type === 'routed') {
      if (evt.model) state.model = String(evt.model);
      const routeThought = `Auto routed: ${evt.model}${evt.task ? ` (${evt.task}/${evt.complexity})` : ''} · ${evt.mode || 'balance'}\n`;
      state.thinking += routeThought;
      out.push({ kind: 'thinking', text: routeThought });
      out.push({ kind: 'model_routed', model: evt.model || '', task: evt.task || '', complexity: evt.complexity || '', mode: evt.mode || '' });
      return out;
    }

    if (type === 'error' || type === 'stderr') {
      const text = String(evt.message || evt.text || '').trim();
      if (text) {
        state.isError = true;
        state.errorMessage = text;
        out.push({ kind: 'error', message: text });
      }
      return out;
    }

    return out;
  }

  function finalize() {
    const text = state.streamed.trim();
    return {
      sessionId: state.sessionId,
      text,
      thinking: state.thinking.trim(),
      usage: state.usage,
      durationMs: state.durationMs,
      isError: state.isError,
      errorMessage: state.errorMessage,
      model: state.model,
      cwd: null,
      openToolCalls: [...state.open.keys()],
    };
  }

  return { push, finalize, state };
}

// Full known-good catalog used whenever `opencode models` fails/times out, so
// the picker never goes empty. Mirrors FreeLLM policy: GLM-5.2 first, free
// vision tier next, no >1.5T giants (deepseek-v4-pro, longcat-2.0,
// qwen3.8-max, kimi-k3 — disabled).
const FALLBACK_MODELS = [
  { id: 'auto', label: 'Auto' },
  ...[
    ['glm-5.2', 'GLM-5.2', ['high', 'max'], false],
    ['minimax-m3', 'MiniMax M3', ['none', 'thinking'], false],
    ['mimo-v2.5', 'MiMo-V2.5', null, true],
    ['mimo-v2.5-pro', 'MiMo-V2.5 Pro', null, true],
    ['glm-5.3', 'GLM-5.3', ['low', 'high', 'max'], false],
    ['gpt-5.6-luna', 'GPT 5.6 Luna', ['none', 'low', 'medium', 'high', 'xhigh', 'max'], true],
    ['grok-4.5', 'Grok 4.5', ['low', 'medium', 'high'], true],
    ['hy3', 'Hy3', ['none', 'low', 'high'], false],
    ['minimax-m2.7', 'MiniMax M2.7', null, false],
    ['minimax-m2.5', 'MiniMax M2.5', null, false],
    ['deepseek-v4-flash', 'DeepSeek V4 Flash', ['low', 'high', 'max'], false],
    ['deepseek-v4-flash-vision-exp', 'DeepSeek V4 Flash Vision Exp', ['low', 'high', 'max'], true],
    ['glm-5.1', 'GLM-5.1', null, false],
    ['glm-5', 'GLM-5', null, false],
    ['kimi-k2.6', 'Kimi K2.6', null, true],
    ['kimi-k2.7-code', 'Kimi K2.7 Code', null, true],
    ['qwen3.7-plus', 'Qwen3.7 Plus', null, true],
    ['qwen3.6-plus', 'Qwen3.6 Plus', null, true],
    ['qwen3.5-plus', 'Qwen3.5 Plus', null, true],
    ['muse-spark-1.2-contributor', 'Muse Spark 1.2 Contributor', ['minimal', 'low', 'medium', 'high', 'xhigh'], true],
  ].map(([id, name, variants, attachment]) => ({
    id: `opencode-go/${id}`, label: name, variants, attachment,
  })),
  // Zen freebies (no Go plan needed)
  { id: 'opencode/big-pickle', label: 'Big Pickle', variants: null, attachment: false },
  { id: 'opencode/x-preview-f-free', label: 'Ox Alpha Free', variants: ['low', 'high', 'max'], attachment: true },
  { id: 'opencode/hy3-free', label: 'Hy3 Free', variants: ['none', 'low', 'high'], attachment: false },
  { id: 'opencode/mimo-v2.5-free', label: 'MiMo-V2.5 Free', variants: null, attachment: true },
  { id: 'opencode/nemotron-3-ultra-free', label: 'Nemotron 3 Ultra Free', variants: null, attachment: false },
  { id: 'opencode/nemotron-3.5-lightning-free', label: 'Nemotron 3.5 Lightning Free', variants: null, attachment: false },
  { id: 'opencode/muse-spark-1.2-contributor-free', label: 'Muse Spark 1.2 Contributor Free', variants: ['minimal', 'low', 'medium', 'high', 'xhigh'], attachment: true },
];

let ocModelCache = { at: 0, models: null };
const OC_MODEL_TTL_MS = 10 * 60 * 1000;

function fetchOpenCodeModels() {
  return new Promise((resolve) => {
    const bin = resolveOpenCodeBin();
    const child = spawn(bin, ['models', '--verbose'], { env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 25000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return resolve(null);
      // Verbose output = `provider/id` header line followed by a JSON blob per model.
      const models = [{ id: 'auto', label: 'Auto', variants: null, attachment: false }];
      const seen = new Set(['auto']);
      const blocks = stdout.split(/\n(?=[\w.\-]+\/[\w.\-]+\n\{)/);
      for (const block of blocks) {
        const m = block.match(/^([\w.\-]+\/[\w.\-]+)\n(\{.*)/s);
        if (!m) continue;
        const id = m[1];
        if (seen.has(id)) continue;
        let meta = null;
        try {
          const js = m[2];
          let depth = 0, end = -1, inStr = false, esc = false;
          for (let i = 0; i < js.length; i++) {
            const ch = js[i];
            if (esc) { esc = false; continue; }
            if (ch === '\\') { esc = true; continue; }
            if (ch === '"') inStr = !inStr;
            if (inStr) continue;
            if (ch === '{') depth++;
            else if (ch === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
          }
          if (end > 0) meta = JSON.parse(js.slice(0, end));
        } catch {}
        if (!meta || typeof meta !== 'object') continue;
        seen.add(id);
        models.push({
          id,
          label: meta.name || id,
          variants: Array.isArray(meta.variants)
            ? meta.variants
            : (meta.variants && typeof meta.variants === 'object' ? Object.keys(meta.variants) : null),
          attachment: !!(meta.capabilities && meta.capabilities.attachment),
        });
      }
      resolve(models.length > 1 ? models : null);
    });
  });
}

// Policy: models disabled house-wide (>1.5T params / explicitly banned).
// Filtered from every picker surface regardless of catalog source.
const DISABLED_MODEL_PATTERNS = [/deepseek-v4-pro/i, /\blongcat-2\.0\b/i, /qwen3\.8-max/i, /kimi-k3/i];
// House ordering: these surface at the top of the picker (after Auto).
const PREFERRED_MODEL_ORDER = ['glm-5.2', 'minimax-m3', 'mimo-v2.5', 'glm-5.3', 'ox-alpha-free'];

export async function listOpenCodeModels({ force = false } = {}) {
  const decorate = (list) => {
    const filtered = list.filter((m) => !DISABLED_MODEL_PATTERNS.some((re) => re.test(String(m.id || ''))));
    const base = (id) => String(id || '').split('/').pop();
    const seenBases = new Set();
    // Prefer freellm/* over same-named direct-provider models so picks route
    // through the local proxy (vision-aware auto, cooldowns, policy).
    const rank = (m) => {
      const id = String(m.id || '');
      if (base(id) === 'auto') return -1; // Auto always first
      const idx = PREFERRED_MODEL_ORDER.findIndex((p) => base(id) === p);
      return idx === -1 ? PREFERRED_MODEL_ORDER.length : idx;
    };
    const providerRank = (m) => (String(m.id).startsWith('freellm/') ? 0 : 1);
    return filtered
      .map((m, i) => ({ m, i }))
      .sort((a, b) => rank(a.m) - rank(b.m) || providerRank(a.m) - providerRank(b.m) || a.i - b.i)
      .filter(({ m }) => {
        // keep first occurrence per base model id
        if (seenBases.has(base(m.id))) return false;
        seenBases.add(base(m.id));
        return true;
      })
      .map((x) => x.m);
  };
  if (!force && ocModelCache.models && Date.now() - ocModelCache.at < OC_MODEL_TTL_MS) {
    return ocModelCache.models;
  }
  const fetched = await fetchOpenCodeModels();
  if (fetched && fetched.length) {
    ocModelCache = { at: Date.now(), models: decorate(fetched) };
    return ocModelCache.models;
  }
  return ocModelCache.models || FALLBACK_MODELS;
}

/** Reasoning-variant tiers for a model id (bare or provider-prefixed), or null
 *  when the catalog has no metadata for it. Empty array = model declares none. */
export function getOpenCodeModelVariants(modelId) {
  const list = ocModelCache.models || FALLBACK_MODELS;
  const want = String(modelId || '').trim();
  if (!want || want === 'auto') return null;
  const entry = list.find((x) => x && (x.id === want || String(x.id).endsWith(`/${want}`)));
  return entry ? entry.variants : null;
}

export function formatOpenCodeResult(result) {
  if (!result) return 'OpenCode: no result.';
  if (result.cancelled) return 'OpenCode was stopped.';
  if (result.ok && result.stdout) return result.stdout;
  const err = result.stderr || result.stdout || `exit ${result.code}`;
  return `OpenCode failed (${result.bin}):\n${err.slice(0, 2000)}`;
}

// Warm the model cache shortly after boot so the first picker request is instant
// (the CLI spawn can take seconds; never make the user wait for it).
setTimeout(() => { listOpenCodeModels().catch(() => {}); }, 3000);
