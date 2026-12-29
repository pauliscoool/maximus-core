/**
 * HTTP + SSE surface for the Cursor Agents page (/cursor-agents.html).
 *
 * One `cursor-agent` process per message, threaded with --resume <session id>.
 * A run intentionally OUTLIVES the SSE connection: phones background tabs all
 * the time, so disconnecting detaches instead of killing, the turn keeps
 * writing to sqlite, and reopening the chat shows the finished reply.
 */
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { spawn } from 'child_process';
import multer from 'multer';
import { transcribeDictation } from './claude.js';
import {
  runCursorAgent,
  killCursorRun,
  createEventReducer,
  listAgentModels,
  createAgentChat,
  agentAvailable,
  resolveAgentBin,
} from './cursor-agent.js';
import {
  runClaudeCode,
  killClaudeRun,
  createClaudeEventReducer,
  listClaudeModels,
  claudeAvailable,
} from './claude-code.js';
import {
  runOpenCode,
  killOpenCodeRun,
  createOpenCodeEventReducer,
  listOpenCodeModels,
  getOpenCodeModelVariants,
  openCodeAvailable,
} from './opencode-agent.js';
import { runCodex, killCodexRun, createCodexEventReducer, listCodexModels, codexAvailable } from './codex-agent.js';
import * as store from './cursor-chat.js';
import { userHome, dataDir } from './platform.js';
import { guarded } from './agent-guard.js';

/** chatId -> live run state (survives client disconnects) */
const activeRuns = new Map();
const startingTurns = new Set();
const PENDING_DRAIN_MS = 3500;
const pendingDrainTimers = new Map();
let onTurnDoneHook = null;

const SUMMARY_ROOT = path.join(userHome(), 'Desktop', 'Conversation Summaries');
const SUMMARY_FOLDER = 'Server & Dashboard Summaries';

const IMAGE_MIMES = new Set([
  'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
  'image/heic', 'image/heif', 'image/avif',
]);
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_IMAGES_PER_MSG = 4;

function chatImageDir(chatId) {
  return path.join(dataDir(), 'cursor-chat-images', String(chatId));
}

function mimeFromExt(file) {
  switch (path.extname(String(file || '')).toLowerCase()) {
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    case '.gif': return 'image/gif';
    case '.heic':
    case '.heif': return 'image/heic';
    case '.avif': return 'image/avif';
    default: return '';
  }
}

function mimeToExt(mime) {
  switch (String(mime || '').toLowerCase()) {
    case 'image/jpeg':
    case 'image/jpg': return '.jpg';
    case 'image/png': return '.png';
    case 'image/webp': return '.webp';
    case 'image/gif': return '.gif';
    case 'image/heic':
    case 'image/heif': return '.heic';
    case 'image/avif': return '.avif';
    default: return '.jpg';
  }
}

function sniffImageMime(buf, fallback = '') {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12).toLowerCase();
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  const fb = String(fallback || '').toLowerCase();
  if (IMAGE_MIMES.has(fb)) return fb === 'image/jpg' ? 'image/jpeg' : fb;
  return '';
}

function safeImageName(name) {
  const base = path.basename(String(name || 'image')).replace(/[^\w.\-()+@ ]+/g, '_');
  return base.slice(0, 120) || 'image';
}

function resolveImagePath(chatId, file) {
  const safe = path.basename(String(file || ''));
  if (!safe || safe.includes('..')) return null;
  const root = chatImageDir(chatId);
  const full = path.join(root, safe);
  if (!full.startsWith(root + path.sep) && full !== root) return null;
  return full;
}

function imageUrl(chatId, file) {
  return `/api/cursor-chats/${encodeURIComponent(String(chatId))}/images/${encodeURIComponent(path.basename(String(file || '')))}`;
}

function normalizeIncomingImages(chatId, images) {
  if (!Array.isArray(images) || !images.length) return [];
  const out = [];
  for (const raw of images.slice(0, MAX_IMAGES_PER_MSG)) {
    const file = path.basename(String(raw?.file || ''));
    if (!file) continue;
    const absPath = resolveImagePath(chatId, file);
    if (!absPath || !fs.existsSync(absPath)) continue;
    out.push({
      id: String(raw.id || file),
      name: safeImageName(raw.name || file),
      file,
      mime: String(raw.mime || 'image/jpeg'),
      size: Number(raw.size) || fs.statSync(absPath).size,
      width: Number(raw.width) || null,
      height: Number(raw.height) || null,
      url: imageUrl(chatId, file),
      absPath,
    });
  }
  return out;
}

function agentImageStageDir(chatId) {
  return path.join(os.tmpdir(), 'maximus-chat-images', String(chatId));
}

function stageImagesForAgent(chatId, images) {
  if (!images?.length) return [];
  const dir = agentImageStageDir(chatId);
  fs.mkdirSync(dir, { recursive: true });
  const out = [];
  for (const img of images) {
    if (!img?.absPath || !fs.existsSync(img.absPath)) continue;
    const dest = path.join(dir, path.basename(img.file || img.absPath));
    try { fs.copyFileSync(img.absPath, dest); } catch { continue; }
    out.push({ ...img, absPath: dest });
  }
  return out;
}

function buildAgentPromptWithImages(prompt, images = []) {
  if (!images?.length) return prompt;
  const refs = images.map((img) => `@${img.absPath}`).join('\n');
  const body = String(prompt || '').trim() || 'Please describe what you see in the attached image(s).';
  return `${refs}\n\nThe @ paths above are attached photos. Look at them (vision) before answering.\n\n${body}`;
}

function shortHome(p) {
  const s = String(p || '');
  const home = userHome();
  return s.startsWith(home) ? `~${s.slice(home.length)}` : s;
}

function expandHome(p) {
  const raw = String(p || '').trim();
  if (!raw) return '';
  if (raw === '~') return userHome();
  if (raw.startsWith('~/')) return path.join(userHome(), raw.slice(2));
  return raw;
}

function sudoWithPassword(password, args, { timeoutMs = 15000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('sudo', ['-S', '-p', '', ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let err = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
      reject(new Error('sudo timed out'));
    }, timeoutMs);
    child.stderr.on('data', (d) => { err += String(d); });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ ok: true });
      else reject(new Error(err.trim() || `sudo failed (${code})`));
    });
    try {
      child.stdin.write(`${String(password).split('\n')[0]}\n`);
      child.stdin.end();
    } catch (e) {
      clearTimeout(timer);
      reject(e);
    }
  });
}

function runSummary(chatId) {
  const run = activeRuns.get(String(chatId));
  if (!run) return null;
  return {
    running: true,
    startedAt: run.startedAt,
    prompt: run.prompt,
    model: run.model,
    mode: run.mode,
    messageId: run.userMessageId,
  };
}

function messagePage(chatId, { limit, before } = {}) {
  const rawLimit = Number(limit);
  // Default 3 — enough recent context when opening a session without loading the full thread
  const cap = Math.min(80, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 3));
  const rawBefore = Number(before);
  const beforeId = Number.isFinite(rawBefore) ? rawBefore : null;
  const messages = store.getMessages(chatId, { limit: cap, before: beforeId });
  const oldestId = messages[0]?.id;
  return {
    messages,
    hasOlder: oldestId ? store.hasMessagesBefore(chatId, oldestId) : false,
  };
}

/* ── slash commands ───────────────────────────────────────────────────────── */

const SLASH_COMMANDS = [
  { name: 'new', args: '[prompt]', desc: 'Start a fresh conversation in the same folder' },
  { name: 'model', args: '<id|search>', desc: 'Switch model for this conversation' },
  { name: 'mode', args: 'agent|plan|ask', desc: 'Agent runs commands, plan drafts, ask is read-only' },
  { name: 'effort', args: '[low|medium|high|xhigh|max]', desc: 'Set reasoning effort (also /variant)' },
  { name: 'variant', args: '[minimal|low|medium|high|max]', desc: 'Alias for /effort (OpenCode variant)' },
  { name: 'cwd', args: '<path>', desc: 'Change the working folder' },
  { name: 'opencode', args: '[prompt]', desc: 'Switch to the OpenCode product' },
  { name: 'resume', args: '<session-id>', desc: 'Attach this chat to an existing CLI session' },
  { name: 'fork', args: '[<session-id>]', desc: 'Fork session on next resume (--fork)' },
  { name: 'title', args: '<title>', desc: 'Alias for /rename' },
  { name: 'rename', args: '<title>', desc: 'Rename this conversation' },
  { name: 'pin', args: '', desc: 'Pin or unpin in the sidebar' },
  { name: 'stop', args: '', desc: 'Stop the running turn' },
  { name: 'clear', args: '', desc: 'Delete every message in this conversation' },
  { name: 'summary', args: '', desc: 'Summarize history + free context (Cursor Agents)' },
  { name: 'compact', args: '', desc: 'Summarize + free context (OpenCode)' },
  { name: 'summarize', args: '', desc: 'Alias for /summary' },
  { name: 'compress', args: '', desc: 'Alias for /summary' },
  { name: 'files', args: '<query>', desc: 'Search files in the working folder' },
  { name: 'save-summary', args: '', desc: 'Save this conversation to Conversation Summaries' },
  { name: 'export-opencode', args: '', desc: 'Export conversation for OpenCode handoff' },
  { name: 'help', args: '', desc: 'List slash commands' },
];

export function listSlashCommands(product) {
  const p = store.normalizeProduct(product || 'cursor-agents');
  return SLASH_COMMANDS.filter((c) => {
    if (c.name === 'compact') return p === 'opencode';
    if (c.name === 'summary') return p !== 'opencode';
    if (c.name === 'summarize' || c.name === 'compress') return false; // typed aliases only
    return true;
  });
}

function helpText(product) {
  return ['Slash commands:', ...listSlashCommands(product).map((c) => `  /${c.name}${c.args ? ` ${c.args}` : ''} — ${c.desc}`)].join('\n');
}

/** System bubble written by /summary (context free). Prior messages stay in the thread. */
export function isCompactSummaryMessage(msg) {
  if (!msg || msg.role !== 'system') return false;
  return /Conversation Summary|Context compacted|Context summarized/i.test(String(msg.content || ''));
}

function lastCompactIndex(messages) {
  const list = messages || [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (isCompactSummaryMessage(list[i])) return i;
  }
  return -1;
}

function messagesAfterLastCompact(messages) {
  const idx = lastCompactIndex(messages);
  if (idx < 0) return messages || [];
  return (messages || []).slice(idx); // include summary + everything after
}

async function handleSlash(chat, raw) {
  const body = String(raw || '').trim().slice(1);
  const [cmdRaw, ...rest] = body.split(/\s+/);
  const cmd = (cmdRaw || '').toLowerCase();
  const argStr = rest.join(' ').trim();
  const say = (content) => {
    store.addMessage(chat.id, { role: 'system', content });
    return { handled: true };
  };

  switch (cmd) {
    case 'help':
    case '?':
      return say(helpText(store.chatProduct(chat)));

    case 'new': {
      const created = store.createChat({
        cwd: chat.cwd,
        model: chat.model,
        mode: chat.mode,
        product: store.chatProduct(chat),
        approvalMode: chat.approval_mode || chat.approvalMode || 'auto-review',
      });
      return { handled: true, newChatId: created.id, forwardPrompt: argStr || '' };
    }

    case 'model': {
      const models = store.chatProduct(chat) === 'claude-code'
        ? listClaudeModels()
        : await listAgentModels();
      if (!argStr) {
        return say(`Current model: ${chat.model}\n\n${models.slice(0, 30).map((m) => `  ${m.id} — ${m.label}`).join('\n')}\n\n…${models.length} models available. Use /model <id>.`);
      }
      const exact = models.find((m) => m.id.toLowerCase() === argStr.toLowerCase());
      const fuzzy = exact || models.find((m) => m.id.toLowerCase().includes(argStr.toLowerCase()))
        || models.find((m) => m.label.toLowerCase().includes(argStr.toLowerCase()));
      if (!fuzzy) return say(`No model matches "${argStr}". Try /model to list them.`);
      store.updateChat(chat.id, { model: fuzzy.id });
      return say(`Model set to ${fuzzy.id} (${fuzzy.label}).`);
    }

    case 'mode': {
      if (!argStr) return say(`Current mode: ${chat.mode}. Use /mode agent|plan|ask.`);
      const mode = store.normalizeMode(argStr);
      if (!['agent', 'plan', 'ask'].includes(argStr.toLowerCase())) {
        return say(`Unknown mode "${argStr}". Choose agent, plan or ask.`);
      }
      store.updateChat(chat.id, { mode });
      const note = mode === 'ask' ? ' (read-only — no edits or commands)'
        : mode === 'plan' ? ' (drafts a plan instead of editing)'
        : ' (runs commands and edits files)';
      return say(`Mode set to ${mode}${note}.`);
    }

    case 'effort':
    case 'variant': {
      const ui = store.getUiState();
      if (!argStr) return say(`Current effort: ${ui.effort || 'medium'}. Use /effort low|medium|high|xhigh|max (variant: minimal|high|max).`);
      const raw = String(argStr).toLowerCase().replace(/[_\s]+/g, '-');
      let eff = raw;
      if (raw === 'minimal' || raw === 'min') eff = 'low';
      else if (raw === 'extra-high' || raw === 'extrahigh' || raw === 'xhigh') eff = 'xhigh';
      else if (!['low', 'medium', 'high', 'xhigh', 'max'].includes(raw)) eff = null;
      if (!eff) return say(`Unknown effort "${argStr}". Choose low, medium, high, xhigh, or max (variant: minimal, high, max).`);
      store.saveUiState({ effort: eff });
      return say(`Effort set to ${eff}. Next turn will use ${eff === 'low' ? 'minimal' : eff === 'medium' ? 'balanced' : 'high/max'} variant.`);
    }

    case 'cwd': {
      if (!argStr) return say(`Working folder: ${chat.cwd}`);
      const target = expandHome(argStr);
      if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
        return say(`Not a folder: ${target}`);
      }
      store.updateChat(chat.id, { cwd: target });
      return say(`Working folder set to ${target}.`);
    }

    case 'opencode': {
      return { handled: true, navigate: '/cursor-agents.html?product=opencode', message: 'Switching to OpenCode…' };
    }

    case 'resume': {
      if (!argStr) return say(`Session id: ${chat.session_id || '(none yet)'}`);
      const sessionId = argStr.trim();
      const taken = store.getChatBySession(sessionId);
      if (taken && taken.id !== chat.id) {
        return say('That session is already open in another conversation.');
      }
      const session = store.chatProduct(chat) === 'claude-code'
        ? store.findClaudeSession(sessionId)
        : store.findCliSession(sessionId);
      const patch = { sessionId };
      const named = String(session?.title || '').trim();
      if (named && named !== 'Terminal session' && named !== 'Claude Code session' && store.isLooseTitle(chat.title)) {
        patch.title = named;
      }
      store.updateChat(chat.id, patch);
      return say(named && named !== 'Terminal session'
        ? `Attached to "${named}". Next message continues it.`
        : `Attached to CLI session ${sessionId}. Next message continues it.`);
    }

    case 'rename':
    case 'title': {
      if (!argStr) return say('Usage: /rename <title> (alias /title)');
      store.updateChat(chat.id, { title: argStr });
      return say(`Renamed to "${argStr}".`);
    }

    case 'fork': {
      // Fork is a flag for next --session/--continue turn: opencode run --fork
      if (!argStr) return say('Usage: /fork <session-id> or just continue with --fork on next /resume. Next /resume will fork when you pass --fork.');
      const sessionId = argStr.trim().split(/\s+/)[0];
      const flag = argStr.toLowerCase().includes('--fork') ? sessionId : argStr.trim();
      // Store a marker message so user knows fork requested; actual fork happens on next run with --fork
      store.addMessage(chat.id, { role: 'system', content: `Fork requested for ${flag}. Next turn will run with --fork.` });
      return say(`Fork queued for ${flag}. The next turn will use --fork if supported.`);
    }

    case 'pin': {
      const next = !chat.pinned;
      store.updateChat(chat.id, { pinned: next });
      return say(next ? 'Pinned to the top of the sidebar.' : 'Unpinned.');
    }

    case 'stop': {
      const killed = stopRun(chat.id);
      return say(killed ? 'Stopped the running turn.' : 'Nothing is running.');
    }

    case 'clear': {
      store.clearChatMessages(chat.id);
      return { handled: true, cleared: true };
    }

    case 'summary':
    case 'compact':
    case 'summarize':
    case 'compress': {
      if (store.chatProduct(chat) === 'claude-code') {
        return say('Claude Code keeps its own session context. Use /new for a fresh session — Claude auto-compacts when the window fills.');
      }
      const result = await compactCursorChat(chat, { reason: 'manual' });
      if (result.skipped) return say(result.reason || 'Nothing to summarize.');
      return { handled: true, compacted: true, messageCount: result.messageCount };
    }

    case 'files': {
      if (!argStr) return say('Usage: /files <query>');
      const hits = await searchFiles(chat.cwd, argStr, 30);
      return say(hits.length
        ? `Files matching "${argStr}" in ${shortHome(chat.cwd)}:\n${hits.map((f) => `  ${f}`).join('\n')}`
        : `No files match "${argStr}" in ${shortHome(chat.cwd)}.`);
    }

    case 'save-summary':
    case 'savesummary': {
      const saved = saveSummary(chat.id);
      return say(saved.ok ? `Saved to ${shortHome(saved.file)}` : `Could not save summary: ${saved.error}`);
    }

    case 'export-opencode':
    case 'export': {
      const exported = exportForOpenCode(chat.id);
      if (!exported.ok) return say(`Could not export: ${exported.error}`);
      return say(`Exported for OpenCode: ${exported.label}\nOpenCode can pick this up from ${shortHome(path.join(chat.cwd, '.opencode'))}/`);
    }

    default:
      return say(`Unknown command /${cmd}. ${helpText(store.chatProduct(chat))}`);
  }
}

/* ── context window + compact ──────────────────────────────────────────────── */

function toolCallChars(tool) {
  if (!tool || typeof tool !== 'object') return 0;
  let n = 0;
  for (const k of ['title', 'command', 'target', 'stdout', 'stderr', 'diff', 'prompt']) {
    n += String(tool[k] || '').length;
  }
  if (tool.args) n += typeof tool.args === 'string' ? tool.args.length : JSON.stringify(tool.args).length;
  return n;
}

/** Conversation occupancy (messages + tools), not billed CLI inputTokens. */
export function estimateConversationTokens(messages) {
  let chars = 0;
  for (const msg of messages || []) {
    chars += String(msg.content || '').length;
    chars += String(msg.thinking || '').length;
    for (const t of msg.toolCalls || []) chars += toolCallChars(t);
  }
  return Math.ceil(chars / 4);
}

/** Rough context window size for Cursor agent model ids / picker labels. */
export function contextLimitForAgentModel(modelId, label = '') {
  const s = `${modelId || ''} ${label || ''}`.toLowerCase();
  if (/context\s*=\s*1m|\b1m\b|1000k/.test(s)) return 1_000_000;
  if (/context\s*=\s*300k|\b300k\b/.test(s)) return 300_000;
  if (/context\s*=\s*200k|\b200k\b/.test(s)) return 200_000;
  // Cursor agent CLI working window (not the model's advertised max).
  return 200_000;
}

export function billedInputTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  return Math.max(0, Number(usage.inputTokens ?? usage.input_tokens ?? 0) || 0);
}

/**
 * Prompt-side tokens for one LLM call (input + cache, disjoint).
 * Cursor/Claude agent `result.usage` is cumulative across tool rounds — do not
 * treat values above the model window as occupancy.
 */
export function billedContextTokens(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  const input = billedInputTokens(usage);
  const cacheRead = Math.max(0, Number(
    usage.cacheReadTokens ?? usage.cache_read_tokens ?? usage.cache_read_input_tokens ?? 0,
  ) || 0);
  const cacheWrite = Math.max(0, Number(
    usage.cacheWriteTokens ?? usage.cache_write_tokens ?? usage.cache_creation_input_tokens ?? 0,
  ) || 0);
  return input + cacheRead + cacheWrite;
}

/** @deprecated Occupancy is billedContextTokens / estimateConversationTokens. */
export function contextTokensFromUsage(usage) {
  return billedContextTokens(usage);
}

export function estimateContextPct(chat) {
  if (!chat?.id) return 0;
  const all = store.getMessages(chat.id, { limit: 500 });
  const msgs = messagesAfterLastCompact(all);
  let used = 0;
  let model = chat.model || 'auto';
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const msg = msgs[i];
    if (!used && msg?.usage) used = billedContextTokens(msg.usage);
    const routed = msg?.usage?.resolvedModel
      || (msg?.role === 'assistant' && msg.model && msg.model !== 'auto' ? msg.model : null);
    if (routed) model = routed;
    if (used && routed) break;
  }
  const limit = contextLimitForAgentModel(model);
  // Cumulative multi-tool billing often exceeds the window — fall back to estimate.
  if (!used || used > limit) used = estimateConversationTokens(msgs);
  if (!used) return 0;
  return Math.min(100, Math.round((100 * used) / Math.max(1, limit)));
}

function runQuickCli(args, { timeoutMs = 120000, cwd } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    const child = guarded(() => spawn(resolveAgentBin(), args, {
      cwd: cwd || os.homedir(),
      env: { ...process.env, CURSOR_INVOKED_AS: 'agent' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }));
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stdout, stderr: err.message || String(err) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stdout, stderr, code });
    });
  });
}

async function summarizeForCompact(transcript, cwd) {
  const key = String(process.env.FREELLM_API_KEY || '').trim();
  const base = String(process.env.FREELLM_BASE_URL || '').trim();
  if (key && base) {
    try {
      const { default: OpenAI } = await import('openai');
      const client = new OpenAI({ apiKey: key, baseURL: base });
      const res = await client.chat.completions.create({
        model: 'auto',
        max_completion_tokens: 1500,
        messages: [
          {
            role: 'system',
            content: 'You are a conversation summarizer for a coding agent. Write a dense structured summary that preserves goals, decisions, file paths, commands, bugs, and next steps so work can continue seamlessly. Start with "## Conversation Summary".',
          },
          { role: 'user', content: `Summarize this conversation:\n\n${transcript.slice(0, 70000)}` },
        ],
      });
      const text = res.choices?.[0]?.message?.content;
      if (text) return text;
    } catch {}
  }

  const prompt = `Summarize this coding-agent conversation densely for continuity. Start with "## Conversation Summary". Preserve goals, decisions, paths, commands, and next steps.\n\n${transcript.slice(0, 40000)}`;
  const res = await runQuickCli(
    ['-p', '--output-format', 'text', '--force', '--model', 'auto', prompt],
    { timeoutMs: 180000, cwd },
  );
  const out = String(res.stdout || '').trim();
  if (out) return out;
  throw new Error(res.stderr?.slice(0, 240) || 'Could not build a summary');
}

/**
 * Manual/auto summary for dashboard chats:
 * summarize turns since last summary → new CLI session → keep a turquoise
 * summary bubble. Prior messages stay visible above the divider.
 * Cursor also auto-compacts resumed sessions near ~90% fill server-side.
 */
export async function compactCursorChat(chat, { reason = 'manual' } = {}) {
  const messages = store.getMessages(chat.id, { limit: 500 });
  const idx = lastCompactIndex(messages);
  const window = idx < 0 ? messages : messages.slice(idx + 1);
  const substantive = window.filter((m) => m.role === 'user' || m.role === 'assistant');
  if (substantive.length < 2) {
    return { skipped: true, reason: 'Too short to summarize yet (need at least a couple turns).' };
  }

  const transcript = substantive.map((m) => {
    const who = m.role === 'user' ? 'User' : 'Assistant';
    const tools = (m.toolCalls || []).map((t) => t.command || t.title).filter(Boolean).join('; ');
    return `${who}: ${m.content || ''}${tools ? `\n(tools: ${tools})` : ''}`;
  }).join('\n\n');

  const summary = await summarizeForCompact(transcript, chat.cwd);
  // Only Cursor hands out a session up front; the others start a new one on the next turn.
  const newSession = store.chatProduct(chat) === 'cursor-agents' ? await createAgentChat({ cwd: chat.cwd }) : null;
  store.updateChat(chat.id, { sessionId: newSession || null });
  store.addMessage(chat.id, {
    role: 'system',
    content: `## Conversation Summary\n\nContext summarized (${reason}). `
      + 'A fresh CLI session was started; Cursor also auto-compacts around ~90% context fill.\n\n'
      + `${summary}\n\n*[Continue from this summary]*`,
  });
  return {
    compacted: true,
    messageCount: substantive.length,
    sessionId: newSession,
    summaryPreview: String(summary).slice(0, 900),
  };
}

function promptWithCompactSummary(chatId, prompt) {
  const msgs = store.getMessages(chatId, { limit: 500 });
  const idx = lastCompactIndex(msgs);
  if (idx < 0) return prompt;
  const after = msgs.slice(idx + 1);
  const usersAfter = after.filter((m) => m.role === 'user');
  // First user turn after a fresh summarized session — inject the summary
  if (usersAfter.length !== 1) return prompt;
  const sys = msgs[idx];
  if (!sys?.content) return prompt;
  return `${sys.content}\n\n---\n\nThe user continues:\n${prompt}`;
}

/* ── helpers ──────────────────────────────────────────────────────────────── */

function stopRun(chatId) {
  const id = String(chatId);
  const run = activeRuns.get(id);
  killCursorRun(id);
  killClaudeRun(id);
  killOpenCodeRun(id);
  killCodexRun(id);
  if (run) run.cancelled = true;
  return !!run;
}

function searchFiles(cwd, query, limit = 40) {
  const dir = expandHome(cwd) || userHome();
  const q = String(query || '').trim().toLowerCase();
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (list) => {
      if (done) return;
      done = true;
      resolve(list);
    };
    const child = spawn('rg', ['--files', '--hidden', '--glob', '!.git', '--glob', '!node_modules'], {
      cwd: dir,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 6000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.length > 4_000_000) { try { child.kill('SIGKILL'); } catch {} }
    });
    child.on('error', () => { clearTimeout(timer); finish([]); });
    child.on('close', () => {
      clearTimeout(timer);
      const all = out.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!q) return finish(all.slice(0, limit));
      const scored = [];
      for (const rel of all) {
        const lower = rel.toLowerCase();
        const base = path.basename(lower);
        let score = -1;
        if (base === q) score = 0;
        else if (base.startsWith(q)) score = 1;
        else if (base.includes(q)) score = 2;
        else if (lower.includes(q)) score = 3;
        if (score >= 0) scored.push([score, rel.length, rel]);
      }
      scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      finish(scored.slice(0, limit).map((s) => s[2]));
    });
  });
}

function listWorkspaces() {
  const home = userHome();
  const seen = new Set();
  const out = [];
  const add = (dir, kind) => {
    const resolved = expandHome(dir);
    if (!resolved || seen.has(resolved)) return;
    try {
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return;
    } catch { return; }
    seen.add(resolved);
    out.push({ path: resolved, label: shortHome(resolved), name: path.basename(resolved) || resolved, kind });
  };

  add(home, 'home');
  for (const chat of store.listChats({ limit: 60 })) add(chat.cwd, 'recent');
  try {
    const entries = fs.readdirSync(home, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b));
    for (const name of entries) add(path.join(home, name), 'project');
  } catch {}
  return out.slice(0, 80);
}

function ensureDir(dir) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
}

/** Keep at most 10 files per summary folder, oldest first. */
function pruneSummaries(dir) {
  try {
    const files = fs.readdirSync(dir)
      .filter((f) => f.endsWith('.txt'))
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => a.t - b.t);
    while (files.length > 10) {
      const victim = files.shift();
      try { fs.unlinkSync(path.join(dir, victim.f)); } catch {}
    }
  } catch {}
}

function saveSummary(chatId) {
  const chat = store.getChat(chatId);
  if (!chat) return { ok: false, error: 'Chat not found' };
  const messages = store.getMessages(chatId, { limit: 2000 });
  const dir = path.join(SUMMARY_ROOT, SUMMARY_FOLDER);
  ensureDir(dir);

  const date = new Date();
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const safeTitle = String(chat.title || 'Max Agents')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[.\s]+$/, '') || 'Max Agents';
  const file = path.join(dir, `${stamp} - ${safeTitle}.txt`);

  const lines = [
    `Max Agents — ${chat.title}`,
    `Saved: ${date.toLocaleString()}`,
    `Folder: ${chat.cwd}`,
    `Model: ${chat.model} · Mode: ${chat.mode}${chat.session_id ? ` · Session: ${chat.session_id}` : ''}`,
    '',
    '='.repeat(70),
    '',
  ];
  for (const m of messages) {
    const who = m.role === 'user' ? 'You' : m.role === 'system' ? 'System' : 'Agent';
    lines.push(`[${who}] ${new Date(m.createdAt).toLocaleTimeString()}`);
    if (m.content) lines.push(m.content);
    for (const t of m.toolCalls || []) {
      const head = t.command ? `$ ${t.command}` : t.title;
      lines.push(`  · ${head}${t.exitCode != null ? ` (exit ${t.exitCode})` : ''}`);
    }
    lines.push('');
  }

  try {
    fs.writeFileSync(file, lines.join('\n'), 'utf8');
    pruneSummaries(dir);
    return { ok: true, file };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function autoSaveConversation(chatId) {
  try {
    const chat = store.getChat(chatId);
    if (!chat) return;
    const messages = store.getMessages(chatId, { limit: 2000 });
    if (!messages.length) return;
    const cwd = chat.cwd || userHome();
    const dir = path.join(cwd, '.opencode', 'conversations');
    ensureDir(dir);
    const safeTitle = String(chat.title || 'conversation')
      .replace(/[\\/:*?"<>|]/g, '-')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60)
      .replace(/[.\s]+$/, '') || 'conversation';
    const file = path.join(dir, `${safeTitle}.md`);
    const product = store.chatProduct(chat);
    const lines = [
      `# ${chat.title}`,
      '',
      `- **Product**: ${product}`,
      `- **Folder**: ${chat.cwd}`,
      `- **Model**: ${chat.model}`,
      `- **Mode**: ${chat.mode}`,
      chat.session_id ? `- **Session**: ${chat.session_id}` : null,
      `- **Saved**: ${new Date().toLocaleString()}`,
      '',
      '---',
      '',
    ].filter(Boolean);
    for (const m of messages) {
      const who = m.role === 'user' ? 'You' : m.role === 'system' ? 'System' : 'Agent';
      lines.push(`## ${who}`);
      lines.push('');
      if (m.content) lines.push(m.content);
      if (m.toolCalls?.length) {
        lines.push('');
        lines.push('### Tool calls');
        for (const t of m.toolCalls) {
          const head = t.command ? `$ ${t.command}` : t.title;
          lines.push(`- ${head}${t.exitCode != null ? ` (exit ${t.exitCode})` : ''}`);
          if (t.stdout) {
            lines.push('');
            lines.push('```');
            lines.push(t.stdout.slice(0, 8000));
            lines.push('```');
          }
        }
      }
      lines.push('');
    }
    fs.writeFileSync(file, lines.join('\n'), 'utf8');
  } catch {}
}

function exportForOpenCode(chatId) {
  const chat = store.getChat(chatId);
  if (!chat) return { ok: false, error: 'Chat not found' };
  const messages = store.getMessages(chatId, { limit: 2000 });
  if (!messages.length) return { ok: false, error: 'No messages to export' };
  const cwd = chat.cwd || userHome();
  const dir = path.join(cwd, '.opencode');
  ensureDir(dir);
  const date = new Date();
  const stamp = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const safeTitle = String(chat.title || 'conversation')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/[.\s]+$/, '') || 'conversation';
  const convFile = path.join(dir, `${stamp}-${safeTitle}.md`);
  const product = store.chatProduct(chat);
  const lines = [
    `# Conversation Handoff: ${chat.title}`,
    '',
    `Exported from Max Agents (${product}) on ${date.toLocaleString()}`,
    '',
    '## Context',
    '',
    `- **Folder**: ${chat.cwd}`,
    `- **Model**: ${chat.model}`,
    `- **Mode**: ${chat.mode}`,
    chat.session_id ? `- **Session ID**: ${chat.session_id}` : null,
    '',
    '## Conversation',
    '',
  ].filter(Boolean);
  for (const m of messages) {
    const who = m.role === 'user' ? 'You' : m.role === 'system' ? 'System' : 'Agent';
    lines.push(`### ${who}`);
    lines.push('');
    if (m.content) lines.push(m.content);
    if (m.toolCalls?.length) {
      lines.push('');
      lines.push('**Tool calls:**');
      for (const t of m.toolCalls) {
        const head = t.command ? `$ ${t.command}` : t.title;
        lines.push(`- ${head}${t.exitCode != null ? ` (exit ${t.exitCode})` : ''}`);
        if (t.stdout) {
          lines.push('');
          lines.push('```');
          lines.push(t.stdout.slice(0, 8000));
          lines.push('```');
        }
      }
    }
    lines.push('');
  }
  lines.push('## Remaining Work');
  lines.push('');
  lines.push('_Continue from where this conversation left off._');
  lines.push('');
  try {
    fs.writeFileSync(convFile, lines.join('\n'), 'utf8');
    return { ok: true, file: convFile, label: shortHome(convFile) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/* ── the streaming turn ───────────────────────────────────────────────────── */

/**
 * Start a turn. Returns a handle whose `subscribe` pipes normalized events to
 * an SSE response; the run continues even with nobody subscribed.
 */
async function startTurn(chat, { prompt, model, mode, force, autoReview, retry, images, effort }) {
  const chatId = chat.id;
  if (activeRuns.has(chatId) || startingTurns.has(chatId)) {
    const err = new Error('A turn is already running in this conversation');
    err.code = 'BUSY';
    throw err;
  }
  startingTurns.add(chatId);
  try {
    return await startTurnBody(chat, { prompt, model, mode, force, autoReview, retry, images, effort });
  } finally {
    startingTurns.delete(chatId);
  }
}

async function startTurnBody(chat, { prompt, model, mode, force, autoReview, retry, images, effort }) {
  const chatId = chat.id;
  const product = store.chatProduct(chat);
  const isClaude = product === 'claude-code';
  const isOpenCode = product === 'opencode';
  const isCodex = product === 'codex';
  const resolvedModel = String(model || chat.model || (isClaude || isCodex ? 'default' : 'auto'));
  const resolvedMode = store.normalizeMode(mode || chat.mode);
  const runEverything = force !== false && force !== 0 && force !== '0' && force !== 'false';
  const useAutoReview = !!autoReview && !runEverything;
  const resolvedEffort = String(effort || '').trim().toLowerCase() || 'medium';
  if (resolvedModel !== chat.model || resolvedMode !== chat.mode) {
    store.updateChat(chatId, { model: resolvedModel, mode: resolvedMode });
  }

  // Near-full window: compact locally so the next turn has room.
  // Cursor also auto-compacts resumed sessions around ~90% fill.
  let working = store.getChat(chatId) || chat;
  const pctBefore = estimateContextPct(working);
  if (product === 'cursor-agents' && pctBefore >= 92) {
    try {
      await compactCursorChat(working, { reason: 'auto' });
      working = store.getChat(chatId) || working;
    } catch (err) {
      store.addMessage(chatId, {
        role: 'system',
        content: `Auto-compact skipped: ${err.message || err}. Continuing with the current session — Cursor may still compact server-side.`,
      });
    }
  }

  store.autoTitle(chatId, prompt);
  let attachments = normalizeIncomingImages(chatId, images);
  const storedAttachments = attachments.map(({ absPath, ...rest }) => rest);
  attachments = stageImagesForAgent(chatId, attachments);
  let userMessageId;
  if (retry) {
    const msgs = store.getMessages(chatId, { limit: 80 });
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    userMessageId = lastUser?.id || store.addMessage(chatId, { role: 'user', content: prompt, attachments: storedAttachments });
    if (!attachments.length && lastUser?.attachments?.length) {
      attachments = stageImagesForAgent(chatId, normalizeIncomingImages(chatId, lastUser.attachments));
    }
  } else {
    userMessageId = store.addMessage(chatId, { role: 'user', content: prompt, attachments: storedAttachments });
  }
  let agentPrompt = promptWithCompactSummary(chatId, prompt);
  agentPrompt = buildAgentPromptWithImages(agentPrompt, attachments);

  // Cursor conversations own a CLI session via create-chat; the others assign on first run.
  let sessionId = working.session_id || null;
  store.autoTitle(chatId, prompt);
  const titled = store.getChat(chatId);

  const reducer = isClaude
    ? createClaudeEventReducer()
    : isOpenCode
      ? createOpenCodeEventReducer()
      : isCodex
      ? createCodexEventReducer()
      : createEventReducer();
  const toolRows = new Map();
  const listeners = new Set();
  const buffer = [];

  const run = {
    chatId,
    startedAt: Date.now(),
    prompt,
    model: resolvedModel,
    mode: resolvedMode,
    userMessageId,
    cancelled: false,
    listeners,
    buffer,
  };
  activeRuns.set(chatId, run);

  const emit = (event) => {
    buffer.push(event);
    if (buffer.length > 4000) buffer.splice(0, buffer.length - 4000);
    for (const fn of listeners) {
      try { fn(event); } catch {}
    }
  };

  emit({ kind: 'start', messageId: userMessageId, model: resolvedModel, mode: resolvedMode, sessionId, title: titled?.title || null });

  const persistNormalized = (event) => {
    if (event.kind === 'tool_start') {
      const rowId = store.addToolCall(chatId, {
        callId: event.callId,
        seq: event.seq,
        kind: event.tool.kind,
        title: event.tool.title,
        command: event.tool.command,
        target: event.tool.target,
        args: event.tool.args,
      });
      toolRows.set(event.callId, rowId);
      return { ...event, id: rowId };
    }
    if (event.kind === 'tool_end') {
      const rowId = toolRows.get(event.callId);
      if (rowId) store.completeToolCall(rowId, event.result);
      return { ...event, id: rowId || null };
    }
    return event;
  };

  const runnerOpts = {
    prompt: agentPrompt,
    cwd: working.cwd || chat.cwd,
    key: chatId,
    resume: sessionId || undefined,
    sessionId: sessionId || undefined,
    model: resolvedModel,
    mode: resolvedMode,
    force: runEverything,
    autoReview: useAutoReview,
    effort: resolvedEffort,
    // Per-model reasoning-variant metadata from the cached `opencode models
    // --verbose` listing; lets the runner validate --variant against the model.
    lookupModelVariants: (mid) => getOpenCodeModelVariants(mid),
    name: titled?.title,
    stream: true,
    addDirs: [
      chatImageDir(chatId),
      agentImageStageDir(chatId),
    ].filter((d) => {
      try { return fs.existsSync(d); } catch { return false; }
    }),
    onEvent: (evt) => {
      for (const normalized of reducer.push(evt)) {
        emit(persistNormalized(normalized));
      }
    },
  };

  const runnerPromise = isClaude
    ? runClaudeCode(runnerOpts)
    : isOpenCode
      ? runOpenCode(runnerOpts)
      : isCodex
      ? runCodex(runnerOpts)
      : runCursorAgent(runnerOpts);
  const promise = runnerPromise.then((result) => {
    const final = reducer.finalize();
    if (final.sessionId && final.sessionId !== sessionId) {
      store.updateChat(chatId, { sessionId: final.sessionId });
    }
    store.abandonRunningToolCalls(chatId);

    const cancelled = !!result.cancelled || run.cancelled;
    let content = final.text;
    if (!content) {
      if (cancelled) content = '_Stopped._';
      else if (final.errorMessage) content = final.errorMessage;
      else if (result.stderr) content = result.stderr.slice(0, 4000);
      else content = '_No output._';
    }

    const routedModel = final.model || resolvedModel;
    const usage = final.usage && typeof final.usage === 'object'
      ? { ...final.usage, resolvedModel: final.model || undefined }
      : (final.model ? { resolvedModel: final.model } : null);

    const messageId = store.addMessage(chatId, {
      role: 'assistant',
      content,
      thinking: final.thinking,
      usage,
      model: routedModel,
      durationMs: final.durationMs,
      isError: !cancelled && (final.isError || (!result.ok && !final.text)),
      cancelled,
    });
    store.attachToolCalls(chatId, messageId);
    const named = store.adoptCliSessionTitle(chatId);
    autoSaveConversation(chatId);

    emit({
      kind: 'done',
      messageId,
      content,
      thinking: final.thinking,
      usage,
      model: routedModel,
      durationMs: final.durationMs,
      cancelled,
      isError: !cancelled && (final.isError || (!result.ok && !final.text)),
      sessionId: final.sessionId || sessionId,
      title: named?.title || store.getChat(chatId)?.title || null,
    });
    return { messageId, content, cancelled };
  }).catch((err) => {
    store.abandonRunningToolCalls(chatId);
    const messageId = store.addMessage(chatId, {
      role: 'assistant',
      content: `Agent failed to run: ${err?.message || String(err)}`,
      isError: true,
    });
    store.attachToolCalls(chatId, messageId);
    emit({ kind: 'done', messageId, isError: true, content: `Agent failed to run: ${err?.message || String(err)}` });
    return { messageId, isError: true };
  }).finally(() => {
    run.finishedAt = Date.now();
    activeRuns.delete(chatId);
    for (const fn of [...listeners]) {
      try { fn({ kind: 'close' }); } catch {}
    }
    listeners.clear();
  });

  run.promise = promise;
  promise.finally(() => {
    schedulePendingDrain(chatId);
  });
  notifyTurnDone(run, chat);
  return run;
}

function notifyTurnDone(run, chat) {
  if (typeof onTurnDoneHook !== 'function' || !run?.promise) return;
  run.promise.then((result) => {
    try {
      const msgs = store.getMessages(chat.id, { limit: 12 });
      const last = [...(msgs || [])].reverse().find((m) => m.role === 'assistant');
      onTurnDoneHook({
        chatId: chat.id,
        title: store.getChat(chat.id)?.title || 'Max Agents',
        cancelled: !!result?.cancelled,
        isError: !!result?.isError,
        messageId: last?.id || null,
        preview: notifyPreview(last?.content || ''),
      });
    } catch {}
  });
}

function schedulePendingDrain(chatId) {
  const id = String(chatId || '');
  if (!id) return;
  if (!store.peekNextPending(id)) return;
  clearTimeout(pendingDrainTimers.get(id));
  pendingDrainTimers.set(id, setTimeout(() => {
    pendingDrainTimers.delete(id);
    drainPendingChat(id).catch((err) => {
      console.error('[pending-drain]', id, err?.message || err);
    });
  }, PENDING_DRAIN_MS));
}

function kickIdlePending() {
  for (const id of store.pendingChatIds()) {
    if (!activeRuns.has(id) && !startingTurns.has(id)) schedulePendingDrain(id);
  }
}

const pendingDrainFails = new Map();

async function drainPendingChat(chatId) {
  if (activeRuns.has(chatId) || startingTurns.has(chatId)) {
    schedulePendingDrain(chatId);
    return;
  }
  const item = store.peekNextPending(chatId);
  if (!item?.text) {
    pendingDrainFails.delete(chatId);
    return;
  }
  const chat = store.getChat(chatId);
  if (!chat) {
    store.consumePending(chatId, item.id);
    return;
  }
  const ui = store.getUiState();
  try {
    const run = await startTurn(chat, {
      prompt: item.text,
      model: chat.model || ui.model,
      mode: chat.mode || ui.mode,
      force: ui.approvalMode === 'run-everything',
      autoReview: ui.approvalMode === 'auto-review' || ui.autoReview,
      effort: ui.effort || 'medium',
    });
    store.consumePending(chatId, item.id);
    pendingDrainFails.delete(chatId);
    void run;
  } catch (err) {
    if (err?.code === 'BUSY') {
      schedulePendingDrain(chatId);
      return;
    }
    const n = (pendingDrainFails.get(chatId) || 0) + 1;
    pendingDrainFails.set(chatId, n);
    console.error('[pending-drain] start failed', chatId, err?.message || err);
    if (n < 4) schedulePendingDrain(chatId);
  }
}

/** Attach an SSE response to a run, replaying anything already emitted. */
function pipeRunToResponse(run, res) {
  const send = (event, data) => {
    if (res.writableEnded) return;
    try {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {}
  };

  // Long agent turns can be quiet for a while (thinking / tools). Disable
  // Node's socket idle timeout so the response isn't killed mid-stream.
  try {
    res.socket?.setTimeout?.(0);
    res.socket?.setKeepAlive?.(true, 10_000);
  } catch {}

  for (const event of run.buffer) send(event.kind, event);

  if (!activeRuns.has(run.chatId) && run.finishedAt) {
    send('close', { kind: 'close' });
    try { res.end(); } catch {}
    return;
  }

  const listener = (event) => {
    if (event.kind === 'close') {
      send('close', event);
      cleanup();
      try { res.end(); } catch {}
      return;
    }
    send(event.kind, event);
  };
  run.listeners.add(listener);

  // Real ping events (not SSE comments) — many proxies only reset idle timers on data frames.
  // Keep under ~15s so Tailscale / phone radios don't drop the stream around the old 25s gap.
  const heartbeat = setInterval(() => {
    if (res.writableEnded) return;
    send('ping', { t: Date.now() });
  }, 8000);
  send('ping', { t: Date.now() });

  function cleanup() {
    clearInterval(heartbeat);
    run.listeners.delete(listener);
  }

  // Client vanished (phone locked, tab closed): detach, never kill the agent.
  res.req.on('close', cleanup);
}

function sseHeaders(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  try { res.flushHeaders(); } catch {}
}

/* ── router ───────────────────────────────────────────────────────────────── */

function notifyPreview(text) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain) return '';
  if (plain.length <= 90) return plain;
  const half = Math.ceil(plain.length / 2);
  const cut = Math.min(half, 160);
  const sp = plain.lastIndexOf(' ', cut);
  const end = sp > 40 ? sp : cut;
  return `${plain.slice(0, end).trim()}…`;
}

/**
 * @param {import('express').Express} app
 * @param {{ requireAuth: Function, onTurnDone?: Function }} deps
 */
export function attachCursorChatApi(app, { requireAuth, onTurnDone } = {}) {
  onTurnDoneHook = typeof onTurnDone === 'function' ? onTurnDone : null;
  const auth = typeof requireAuth === 'function' ? requireAuth : (req, res, next) => next();
  const guard = (req, res, next) => auth(req, res, next);

  const findChat = (req, res, { importCli = true } = {}) => {
    const chat = store.resolveChat(req.params.id, { importCli });
    if (!chat) {
      res.status(404).json({ error: 'Conversation not found' });
      return null;
    }
    return chat;
  };

  const dictationUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024 },
  });

  const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMAGE_BYTES },
    fileFilter: (_req, file, cb) => {
      const mime = String(file.mimetype || '').toLowerCase();
      if (IMAGE_MIMES.has(mime) || mime === 'application/octet-stream' || !mime) cb(null, true);
      else cb(new Error('Unsupported image type'));
    },
  });

  app.post('/api/cursor-chats/:id/images', guard, (req, res, next) => {
    imageUpload.single('image')(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Upload failed' });
      next();
    });
  }, (req, res) => {
    try {
      const chat = findChat(req, res);
      if (!chat) return;
      if (!req.file?.buffer?.length) return res.status(400).json({ error: 'No image uploaded' });
      const mime = sniffImageMime(req.file.buffer, req.file.mimetype);
      if (!mime) return res.status(400).json({ error: 'Unsupported image type' });
      const id = crypto.randomUUID();
      const file = `${id}${mimeToExt(mime)}`;
      const dir = chatImageDir(chat.id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, file), req.file.buffer);
      const meta = {
        id,
        name: safeImageName(req.body?.name || req.file.originalname),
        file,
        mime,
        size: req.file.size,
        width: Number(req.body?.width) || null,
        height: Number(req.body?.height) || null,
        url: imageUrl(chat.id, file),
      };
      res.json({ image: meta });
    } catch (err) {
      res.status(500).json({ error: err.message || 'Upload failed' });
    }
  });

  app.get('/api/cursor-chats/:id/images/:file', guard, (req, res) => {
    const chat = store.resolveChat(req.params.id, { importCli: false });
    if (!chat) return res.status(404).end();
    const full = resolveImagePath(chat.id, req.params.file);
    if (!full || !fs.existsSync(full)) return res.status(404).end();
    try {
      const fd = fs.openSync(full, 'r');
      const head = Buffer.alloc(16);
      fs.readSync(fd, head, 0, 16, 0);
      fs.closeSync(fd);
      const mime = sniffImageMime(head, mimeFromExt(full));
      if (mime) res.setHeader('Content-Type', mime);
    } catch {}
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(full);
  });

  // ── collection + static sub-paths (before /:id) ──
  app.post('/api/cursor-chats/transcribe', guard, dictationUpload.single('audio'), async (req, res) => {
    try {
      const draft = String(req.body?.draft || '').trim();
      const filename = req.file?.originalname || 'speech.webm';
      const result = await transcribeDictation(req.file?.buffer, filename, { draft });
      if (!result?.ok) {
        return res.status(500).json({ error: result?.error || 'Transcription failed' });
      }
      res.json({ text: result.text || '', raw: result.text || '' });
    } catch (err) {
      console.warn('[dictation] transcribe route:', err?.message || err);
      res.status(500).json({ error: err.message || 'Transcription failed' });
    }
  });

  app.post('/api/cursor-chats/sudo', guard, async (req, res) => {
    const password = String(req.body?.password || '');
    const action = String(req.body?.action || 'validate');
    if (!password) return res.status(400).json({ error: 'Password required' });
    const allowed = new Set(['validate', 'restart-assistant']);
    if (!allowed.has(action)) return res.status(400).json({ error: 'Unknown action' });
    try {
      if (action === 'restart-assistant') {
        await sudoWithPassword(password, ['systemctl', 'restart', 'maximus-core'], { timeoutMs: 25000 });
        return res.json({ ok: true, restarting: true });
      }
      await sudoWithPassword(password, ['-v'], { timeoutMs: 15000 });
      res.json({ ok: true });
    } catch (err) {
      const msg = String(err.message || '');
      const bad = /incorrect password|sorry, try again|not in the sudoers/i.test(msg);
      res.status(403).json({ error: bad ? 'Incorrect password' : 'Could not verify password' });
    }
  });

  app.get('/api/cursor-chats', guard, (req, res) => {
    try {
      const product = store.normalizeProduct(req.query.product);
      const agentAvailableForProduct = product === 'claude-code'
        ? claudeAvailable()
        : product === 'opencode'
          ? openCodeAvailable()
          : product === 'codex'
            ? codexAvailable()
            : agentAvailable();
      res.json({
        chats: store.listAllChats({ includeCli: req.query.cli !== '0', product }),
        uiState: store.getUiState(),
        agentAvailable: agentAvailableForProduct,
        claudeAvailable: claudeAvailable(),
        openCodeAvailable: openCodeAvailable(),
        product,
        running: [...new Set([...activeRuns.keys(), ...startingTurns])],
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

   app.post('/api/cursor-chats', guard, async (req, res) => {
    try {
      const body = req.body || {};
      const fallbackProduct = store.getUiState().product || 'cursor-agents';
      const product = body.product ? store.normalizeProduct(body.product) : store.normalizeProduct(fallbackProduct);
      const chat = store.createChat({
        title: body.title || 'New chat',
        cwd: body.cwd || store.getUiState().cwd || userHome(),
        model: body.model || (product === 'claude-code' || product === 'codex' ? 'default' : 'auto'),
        mode: body.mode || 'agent',
        approvalMode: body.approvalMode || 'auto-review',
        product,
      });
      res.json({ chat: store.shapeChat(chat) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/cursor-chats/models', guard, async (req, res) => {
    try {
      const product = store.normalizeProduct(req.query.product);
      if (product === 'claude-code') {
        return res.json({ models: listClaudeModels(), product });
      }
      if (product === 'codex') {
        return res.json({ models: await listCodexModels({ force: req.query.refresh === '1' }), product });
      }
      if (product === 'opencode') {
        return res.json({ models: await listOpenCodeModels({ force: req.query.refresh === '1' }), product });
      }
      res.json({ models: await listAgentModels({ force: req.query.refresh === '1' }), product });
    } catch (err) {
      res.status(500).json({ error: err.message, models: [{ id: 'auto', label: 'Auto' }] });
    }
  });

  app.get('/api/cursor-chats/commands', guard, (req, res) => {
    const product = String(req.query.product || '').trim() || undefined;
    res.json({ commands: listSlashCommands(product) });
  });

  app.get('/api/cursor-chats/workspaces', guard, (req, res) => {
    try {
      res.json({ workspaces: listWorkspaces(), home: userHome() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/cursor-chats/files', guard, async (req, res) => {
    try {
      const cwd = expandHome(req.query.cwd) || userHome();
      const files = await searchFiles(cwd, req.query.q || '', Number(req.query.limit) || 40);
      res.json({ files, cwd });
    } catch (err) {
      res.status(500).json({ error: err.message, files: [] });
    }
  });

  app.get('/api/cursor-chats/file', guard, async (req, res) => {
    try {
      const cwd = expandHome(req.query.cwd) || userHome();
      const rel = String(req.query.path || req.query.file || '').trim();
      if (!rel) return res.status(400).json({ error: 'Missing path' });
      if (rel.includes('\0')) return res.status(400).json({ error: 'Bad path' });
      const abs = path.isAbsolute(rel) ? path.resolve(rel) : path.resolve(cwd, rel);
      const realCwd = (() => { try { return fs.realpathSync(cwd); } catch { return cwd; } })();
      const realAbs = (() => { try { return fs.realpathSync(abs); } catch { return abs; } })();
      const allowed = realAbs === realCwd || realAbs.startsWith(realCwd + path.sep) || realAbs.startsWith(userHome() + path.sep);
      if (!allowed && realAbs !== abs) {
        // allow reading within home even if cwd is home subdir, but block escaping home
        try {
          const relToHome = path.relative(userHome(), realAbs);
          if (relToHome.startsWith('..' + path.sep) || relToHome === '..') {
            return res.status(403).json({ error: 'Path outside allowed root' });
          }
        } catch {}
      }
      let stat;
      try { stat = fs.statSync(realAbs); } catch { return res.status(404).json({ error: 'Not found' }); }
      if (!stat.isFile()) return res.status(400).json({ error: 'Not a file' });
      if (stat.size > 512 * 1024) return res.status(413).json({ error: 'File too large (>512KB)' });
      const text = fs.readFileSync(realAbs, 'utf8');
      res.json({ path: path.relative(cwd, realAbs) || path.basename(realAbs), abs: realAbs, cwd, content: text.slice(0, 200000), size: stat.size, truncated: text.length > 200000 });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/cursor-chats/ui-state', guard, (req, res) => {
    res.json(store.getUiState());
  });

  app.put('/api/cursor-chats/ui-state', guard, (req, res) => {
    try {
      res.json(store.saveUiState(req.body || {}));
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/cursor-chats/cli-sessions', guard, (req, res) => {
    try {
      res.json({ sessions: store.listCliSessions({ limit: Number(req.query.limit) || 200 }) });
    } catch (err) {
      res.status(500).json({ error: err.message, sessions: [] });
    }
  });

  // ── single conversation ──
  app.get('/api/cursor-chats/:id', guard, (req, res) => {
    try {
      const chat = findChat(req, res);
      if (!chat) return;
      const page = messagePage(chat.id, {
        limit: req.query.limit,
        before: req.query.before,
      });
      res.json({
        chat: store.shapeChat(chat),
        ...page,
        run: runSummary(chat.id),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.patch('/api/cursor-chats/:id', guard, (req, res) => {
    try {
      const chat = findChat(req, res);
      if (!chat) return;
      const updated = store.updateChat(chat.id, req.body || {});
      res.json({ chat: store.shapeChat(updated) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/cursor-chats/:id', guard, (req, res) => {
    try {
      const chat = store.resolveChat(req.params.id, { importCli: false });
      if (!chat) return res.json({ ok: true, deleted: false });
      stopRun(chat.id);
      res.json({ ok: true, deleted: store.deleteChat(chat.id) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cursor-chats/:id/clear', guard, (req, res) => {
    try {
      const chat = findChat(req, res);
      if (!chat) return;
      store.clearChatMessages(chat.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cursor-chats/:id/cancel', guard, (req, res) => {
    try {
      const chat = findChat(req, res, { importCli: false });
      if (!chat) return;
      res.json({ ok: true, stopped: stopRun(chat.id) });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/cursor-chats/:id/summary', guard, (req, res) => {
    const chat = findChat(req, res, { importCli: false });
    if (!chat) return;
    const saved = saveSummary(chat.id);
    if (!saved.ok) return res.status(500).json({ error: saved.error });
    res.json({ ok: true, file: saved.file, label: shortHome(saved.file) });
  });

  app.post('/api/cursor-chats/:id/command', guard, async (req, res) => {
    try {
      const chat = findChat(req, res);
      if (!chat) return;
      const raw = String(req.body?.command || '').trim();
      if (!raw.startsWith('/')) return res.status(400).json({ error: 'Not a slash command' });
      const result = await handleSlash(chat, raw);
      const updated = store.getChat(chat.id);
      res.json({
        ok: true,
        ...result,
        chat: store.shapeChat(updated),
        ...messagePage(chat.id, { limit: result?.compacted ? 48 : 3 }),
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Reattach to an in-flight turn (reopened tab / woken phone)
  app.get('/api/cursor-chats/:id/stream', guard, (req, res) => {
    const chat = store.resolveChat(req.params.id, { importCli: false });
    if (!chat) return res.status(404).json({ error: 'Conversation not found' });
    const run = activeRuns.get(chat.id);
    if (!run) return res.status(409).json({ error: 'Nothing is running' });
    sseHeaders(res);
    pipeRunToResponse(run, res);
  });

  app.post('/api/cursor-chats/:id/stream', guard, async (req, res) => {
    const chat = store.resolveChat(req.params.id, { importCli: true });
    if (!chat) return res.status(404).json({ error: 'Conversation not found' });

    const prompt = String(req.body?.prompt || '').trim();
    const images = Array.isArray(req.body?.images) ? req.body.images : [];
    if (!prompt && !images.length) return res.status(400).json({ error: 'Empty prompt' });
    if (images.length > MAX_IMAGES_PER_MSG) {
      return res.status(400).json({ error: `At most ${MAX_IMAGES_PER_MSG} images per message` });
    }
    const product = store.chatProduct(chat);
    if (product === 'claude-code') {
      if (!claudeAvailable()) {
        return res.status(503).json({ error: 'Claude Code CLI not found on this machine' });
      }
    } else if (product === 'opencode') {
      if (!openCodeAvailable()) {
        return res.status(503).json({ error: 'OpenCode CLI not found on this machine' });
      }
    } else if (product === 'codex') {
      if (!codexAvailable()) {
        return res.status(503).json({ error: 'Codex is not installed on this computer' });
      }
    } else if (!agentAvailable()) {
      return res.status(503).json({ error: 'cursor-agent CLI not found on this machine' });
    }
    if (activeRuns.has(chat.id) || startingTurns.has(chat.id)) {
      return res.status(409).json({ error: 'A turn is already running in this conversation' });
    }

    let run;
    try {
      run = await startTurn(chat, {
        prompt: prompt || 'Please look at the attached image(s).',
        model: req.body?.model,
        mode: req.body?.mode,
        force: req.body?.force,
        autoReview: req.body?.autoReview,
        retry: !!req.body?.retry,
        images,
        effort: req.body?.effort,
      });
    } catch (err) {
      const status = err.code === 'BUSY' ? 409 : 500;
      return res.status(status).json({ error: err.message || 'Failed to start agent' });
    }

    sseHeaders(res);
    pipeRunToResponse(run, res);
  });

  setTimeout(() => {
    try { kickIdlePending(); } catch {}
  }, 2500);

  return { activeRuns };
}

export default attachCursorChatApi;
