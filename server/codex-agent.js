/**
 * Codex CLI bridge: runs `codex exec --json` for the agents page. Codex keeps its own sessions; we resume by thread id.
 * Events: https://developers.openai.com/codex/noninteractive
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import { guarded } from './agent-guard.js';
import { cliEnv, findCli, findNpmScript } from './cli-path.js';

const TIMEOUT_MS = Number(process.env.CODEX_TIMEOUT_MS || 900000);
const activeRuns = new Map();

function command() {
  const bin = process.env.CODEX_BIN || findCli('codex');
  if (bin) return [bin];
  const script = findNpmScript('@openai/codex/bin/codex.js');
  return script ? [process.execPath, script] : null;
}

export const codexAvailable = () => !!command();

export function killCodexRun(key) {
  const run = activeRuns.get(String(key || ''));
  if (!run) return { ok: true, killed: false };
  run.cancelled = true;
  run.child.kill('SIGTERM');
  setTimeout(() => run.child.kill('SIGKILL'), 1500).unref();
  return { ok: true, killed: true };
}

export function codexArgs({ mode, force, model, effort, cwd, sessionId }) {
  const args = ['exec', '--json', '--skip-git-repo-check', '-C', cwd];
  if (mode === 'plan' || mode === 'ask') args.push('-s', 'read-only');
  else if (force) args.push('--dangerously-bypass-approvals-and-sandbox'); // the user's own "Run everything" switch
  else args.push('-s', 'workspace-write');
  if (model && model !== 'default' && model !== 'auto') args.push('-m', model);
  if (['low', 'medium', 'high', 'xhigh', 'max'].includes(effort)) args.push('-c', `model_reasoning_effort=${effort}`);
  if (sessionId) args.push('resume', sessionId);
  args.push('-'); // the prompt comes in on stdin
  return args;
}

export function runCodex(opts = {}) {
  const cmd = command();
  let cwd = String(opts.cwd || os.homedir());
  try { if (!fs.statSync(cwd).isDirectory()) cwd = os.homedir(); } catch { cwd = os.homedir(); }
  if (!cmd) return Promise.resolve({ ok: false, stdout: '', stderr: 'Codex is not installed on this computer', code: 1, cwd });
  const mode = String(opts.mode || 'agent').toLowerCase();
  let prompt = String(opts.prompt || '').trim();
  if (mode === 'plan') prompt = `Plan mode: write a step-by-step plan. Do not change anything yet.\n\n${prompt}`;
  if (mode === 'ask') prompt = `Ask mode: answer the question. Do not change anything.\n\n${prompt}`;
  const key = String(opts.key || '');
  if (activeRuns.has(key)) killCodexRun(key);

  return new Promise((resolve) => {
    const args = [...cmd.slice(1), ...codexArgs({ ...opts, mode, cwd })];
    const child = guarded(() => spawn(cmd[0], args, { cwd, env: cliEnv(), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }));
    const run = { child, cancelled: false };
    activeRuns.set(key, run);
    let stdout = '', stderr = '', rest = '';
    const line = (text) => {
      let evt;
      try { evt = JSON.parse(text); } catch { return; }
      opts.onEvent?.(evt);
    };
    const done = (code) => {
      clearTimeout(timer);
      if (activeRuns.get(key) === run) activeRuns.delete(key);
      if (rest.trim()) line(rest);
      rest = '';
      resolve({ ok: code === 0 && !run.cancelled, stdout: stdout.trim(), stderr: stderr.trim(), code, cwd, bin: cmd[0], cancelled: run.cancelled });
    };
    const timer = setTimeout(() => { stderr += `\nTimed out after ${TIMEOUT_MS / 60000} minutes`; child.kill('SIGKILL'); }, TIMEOUT_MS);
    child.stdout.setEncoding('utf8').on('data', (d) => {
      stdout = (stdout + d).slice(-300000);
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      lines.forEach(line);
    });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr = (stderr + d).slice(-60000); });
    child.on('error', (err) => { stderr += err.message; done(1); });
    child.on('close', done);
    child.stdin.on('error', () => {}); // it can exit before reading the prompt
    child.stdin.end(prompt);
  });
}

const home = (p) => String(p || '').replace(os.homedir(), '~');
// "/bin/bash -lc \"ls\"" → "ls"
const plainCommand = (c) => String(c || '').replace(/^\S*(?:ba|z)?sh -l?c (['"])([\s\S]*)\1$/, '$2');

/** Turns Codex's events into the ones the agents page draws. */
export function createCodexEventReducer() {
  const state = { sessionId: null, streamed: '', thinking: '', usage: null, isError: false, errorMessage: '' };
  const open = new Map(); // item id → seq
  let seq = 0;

  function toolOf(item) {
    if (item.type === 'command_execution') return { kind: 'shell', title: plainCommand(item.command), command: plainCommand(item.command), target: '', args: {} };
    if (item.type === 'file_change') {
      const files = (item.changes || []).map((c) => home(c.path));
      const verb = (item.changes || []).every((c) => c.kind === 'add') ? 'Write' : 'Edit';
      return { kind: 'edit', title: `${verb} ${files.join(', ')}`, command: '', target: files[0] || '', args: { changes: item.changes || [] } };
    }
    if (item.type === 'web_search') return { kind: 'web', title: `Web search: ${item.query || ''}`, command: '', target: '', args: { query: item.query || '' } };
    if (item.type === 'mcp_tool_call') return { kind: 'mcp', title: `${item.server || 'tool'}: ${item.tool || ''}`, command: '', target: '', args: item.arguments || {} };
    return null;
  }

  function push(evt) {
    const type = String(evt?.type || '');
    if (type === 'thread.started') { state.sessionId = evt.thread_id || null; return []; }
    if (type === 'turn.completed') {
      const u = evt.usage || {};
      const input = Number(u.input_tokens) || 0, output = Number(u.output_tokens) || 0;
      state.usage = { input_tokens: input, output_tokens: output, total_tokens: input + output, reasoning_tokens: Number(u.reasoning_output_tokens) || 0 };
      return [{ kind: 'usage', usage: state.usage, durationMs: null, isError: false }];
    }
    if (type === 'error' || type === 'turn.failed') {
      const message = String(evt.message || evt.error?.message || 'Codex stopped with an error');
      if (state.errorMessage === message) return []; // the same error comes twice
      state.isError = true;
      state.errorMessage = message;
      return [{ kind: 'error', message }];
    }
    const item = evt.item;
    if (!item || !type.startsWith('item.')) return [];
    const ended = type === 'item.completed';

    if (item.type === 'agent_message' && ended && item.text) {
      const text = (state.streamed ? '\n\n' : '') + item.text;
      state.streamed += text;
      return [{ kind: 'delta', text }];
    }
    if (item.type === 'reasoning' && ended && item.text) {
      state.thinking += `${item.text}\n`;
      return [{ kind: 'thinking', text: `${item.text}\n` }];
    }
    const tool = toolOf(item);
    if (!tool) return []; // to-do lists and warnings
    const out = [], callId = String(item.id);
    if (!open.has(callId)) {
      open.set(callId, seq++);
      out.push({ kind: 'tool_start', callId, seq: open.get(callId), tool });
    }
    if (ended) {
      const failed = item.status === 'failed' || item.status === 'declined' || (item.exit_code ?? 0) !== 0;
      const output = String(item.aggregated_output || item.error?.message || (item.result ? JSON.stringify(item.result) : '')).slice(0, 50000);
      out.push({
        kind: 'tool_end', callId, seq: open.get(callId),
        result: { status: failed ? 'failed' : 'done', title: tool.title, command: tool.command, stdout: failed ? '' : output, stderr: failed ? output : '', exitCode: item.exit_code ?? (failed ? 1 : 0), diff: '', linesAdded: null, linesRemoved: null, durationMs: null },
      });
      open.delete(callId);
    }
    return out;
  }

  const finalize = () => ({ sessionId: state.sessionId, text: state.streamed.trim(), thinking: state.thinking.trim(), usage: state.usage, durationMs: null, isError: state.isError, errorMessage: state.errorMessage, model: null, cwd: null, openToolCalls: [...open.keys()] });
  return { push, finalize, state };
}

let models = { at: 0, list: null };
/** Codex's own list for this account. Older versions can't tell: then only "Default". */
export async function listCodexModels({ force = false } = {}) {
  if (!force && models.list && Date.now() - models.at < 600000) return models.list;
  const cmd = command();
  const list = [{ id: 'default', label: 'Default', variants: ['low', 'medium', 'high'] }];
  const text = cmd && await new Promise((resolve) => {
    const child = spawn(cmd[0], [...cmd.slice(1), 'debug', 'models'], { env: cliEnv(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 15000 });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(out));
  });
  try {
    for (const m of JSON.parse(text).models) {
      if (m.visibility === 'list') list.push({ id: m.slug, label: m.display_name || m.slug, variants: (m.supported_reasoning_levels || []).map((l) => l.effort) });
    }
  } catch {}
  models = { at: Date.now(), list };
  return list;
}
