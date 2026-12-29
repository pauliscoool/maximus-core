// Where the AI chat gets its models: programs on this computer (found by themselves), keys saved here, and the .env keys.
// All of them speak the OpenAI chat format, so one client works for every one.
import OpenAI from 'openai';
import { addConnection, deleteConnection, savedConnections } from './chatdb.js';

/** Programs that run models on this computer, at the address they use out of the box. */
const LOCAL = [
  { id: 'ollama', name: 'Ollama', base: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', name: 'LM Studio', base: 'http://127.0.0.1:1234/v1' },
  { id: 'jan', name: 'Jan', base: 'http://127.0.0.1:1337/v1' },
];

export const PROVIDERS = [
  { id: 'openai', name: 'OpenAI', base: 'https://api.openai.com/v1', keys: 'https://platform.openai.com/api-keys' },
  { id: 'anthropic', name: 'Anthropic (Claude)', base: 'https://api.anthropic.com/v1', keys: 'https://platform.claude.com/keys/api-keys' },
  { id: 'gemini', name: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai', keys: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', name: 'OpenRouter', base: 'https://openrouter.ai/api/v1', keys: 'https://openrouter.ai/keys' },
  { id: 'groq', name: 'Groq', base: 'https://api.groq.com/openai/v1', keys: 'https://console.groq.com/keys' },
  { id: 'mistral', name: 'Mistral', base: 'https://api.mistral.ai/v1', keys: 'https://console.mistral.ai/api-keys' },
  { id: 'deepseek', name: 'DeepSeek', base: 'https://api.deepseek.com/v1', keys: 'https://platform.deepseek.com/api_keys' },
  { id: 'xai', name: 'xAI (Grok)', base: 'https://api.x.ai/v1', keys: 'https://console.x.ai' },
  { id: 'custom', name: 'Another address', base: '', keys: '' },
];

export const SEARCHERS = [
  { id: 'brave', name: 'Brave Search', keys: 'https://api-dashboard.search.brave.com/app/keys' },
  { id: 'tavily', name: 'Tavily', keys: 'https://app.tavily.com' },
  { id: 'searxng', name: 'SearXNG', address: true },
];

const env = (name) => String(process.env[name] || '').trim();

/** Every connection except the ones found on this computer. `key` never leaves the server. */
function configured() {
  const list = savedConnections('model').map((c) => ({ id: `c${c.id}`, provider: c.provider, name: c.name, base: c.base, key: c.key, saved: true }));
  if (env('OPENAI_API_KEY')) list.unshift({ id: 'openai', provider: 'openai', name: 'OpenAI', base: PROVIDERS[0].base, key: env('OPENAI_API_KEY') });
  if (env('FREELLM_API_KEY') && env('FREELLM_BASE_URL')) {
    list.unshift({ id: 'freellm', provider: 'freellm', name: 'FreeLLMAPI', base: env('FREELLM_BASE_URL').replace(/\/+$/, ''), key: env('FREELLM_API_KEY') });
  }
  return list;
}

export function clientFor(conn) {
  const headers = conn.provider === 'anthropic' ? { 'x-api-key': conn.key, 'anthropic-version': '2023-06-01' } : undefined;
  return new OpenAI({ apiKey: conn.key || 'none', baseURL: conn.base, defaultHeaders: headers, maxRetries: 1 });
}

// Lists hold voice, picture and search models too; these are the ones you can't chat with.
const NOT_CHAT = /embed|whisper|tts|transcri|dall-e|image|imagen|veo|sora|moderation|realtime|audio|rerank|guard|davinci|babbage|aqa|lyria/i;

const lists = new Map(); // address and key -> { at, models, wait }
export async function modelsOf(conn, { fresh = false, timeout = 8000 } = {}) {
  const id = `${conn.base} ${conn.key}`;
  const known = lists.get(id);
  if (!fresh && known && Date.now() - known.at < (conn.local ? 10_000 : 300_000)) return known.models;
  const page = await clientFor(conn).models.list({ timeout, maxRetries: 0 });
  if (!page.data?.length && page.object !== 'list') throw fail('That address answered, but not with a list of AI models.');
  const all = page.data.map((m) => String(m.id || '').replace(/^models\//, '')).filter(Boolean);
  const chat = all.filter((m) => !NOT_CHAT.test(m));
  const models = [...new Set(chat.length ? chat : all)];
  lists.set(id, { at: Date.now(), models });
  return models;
}

let found = { at: 0, list: [] };
/** Local programs that answer right now. */
export async function localConnections(fresh = false) {
  if (!fresh && Date.now() - found.at < 10_000) return found.list;
  const taken = new Set(configured().map((c) => c.base));
  const tried = await Promise.all(LOCAL.filter((l) => !taken.has(l.base)).map(async (l) => {
    const conn = { ...l, provider: l.id, key: '', local: true };
    try { await modelsOf(conn, { fresh, timeout: 1200 }); return conn; } catch { return null; }
  }));
  found = { at: Date.now(), list: tried.filter(Boolean) };
  return found.list;
}

export const allConnections = async (fresh) => [...configured(), ...await localConnections(fresh)];

/** For the model menu and the connections window: no keys, and a plain reason when one does not answer. */
export async function describeConnections(fresh = false) {
  return Promise.all((await allConnections(fresh)).map(async (c) => {
    const shown = { id: c.id, provider: c.provider, name: c.name, local: !!c.local, saved: !!c.saved, address: c.local || c.provider === 'custom' ? c.base : '' };
    try { return { ...shown, models: await modelsOf(c, { fresh }) }; } catch (err) { return { ...shown, models: [], error: plainError(err, c) }; }
  }));
}

/** What went wrong, in words that say what to do. Never repeats the key. */
export function plainError(err, conn = {}) {
  const name = conn.name || 'The AI service';
  const said = String(err?.error?.message || err?.message || err).split(conn.key || '\0').join('…').slice(0, 300);
  if (err?.status === 401 || err?.status === 403) return `${name} did not accept the key.`;
  if (err?.status === 402 || /insufficient_quota|billing|credit balance/i.test(said)) return `${name} says this account has no credit left.`;
  if (err?.status === 429) return `${name} is limiting requests right now. Wait a moment and try again.`;
  if (/connection error|ECONNREFUSED|ENOTFOUND|fetch failed|timed? ?out/i.test(said)) return `${name} does not answer.${conn.local ? ' Is it still running?' : ' Check the address and the internet connection.'}`;
  return `${name}: ${said}`;
}

const fail = (message) => Object.assign(new Error(message), { status: 400, plain: true });

/** Tries a new connection and keeps it only when it works. */
export async function saveConnection({ kind, provider, key, base }) {
  key = String(key || '').trim();
  base = String(base || '').trim().replace(/\/+$/, '');
  if (key.length > 500 || /\s/.test(key)) throw fail('That key does not look right.');
  if (base && !/^https?:\/\/[^\s/]+/i.test(base)) throw fail('The address has to start with http:// or https://');

  if (kind === 'search') {
    const known = SEARCHERS.find((s) => s.id === provider);
    if (!known) throw fail('Unknown search service.');
    if (known.address ? !base : !key) throw fail(known.address ? 'Enter its address.' : 'Enter the key.');
    const { searchWith } = await import('./ai-tools.js');
    try { await searchWith({ provider, base, key }, 'weather'); } catch (err) { throw fail(`${known.name} did not answer: ${err.message}`); }
    savedConnections('search').forEach((c) => deleteConnection(c.id)); // one at a time
    return addConnection({ kind, provider, name: known.name, base, key });
  }

  const known = PROVIDERS.find((p) => p.id === provider);
  if (!known) throw fail('Unknown service.');
  if (known.base && !key) throw fail('Enter the key.');
  if (!known.base && !base) throw fail('Enter the address.');
  const conn = { provider, name: known.base ? known.name : new URL(base).host, base: known.base || base, key };
  try { await modelsOf(conn, { fresh: true }); } catch (err) {
    // People paste "http://computer:11434"; the chat format lives under /v1.
    if (known.base || /\/v\d/.test(conn.base)) throw fail(plainError(err, conn));
    conn.base += '/v1';
    try { await modelsOf(conn, { fresh: true }); } catch (again) { throw fail(plainError(again, conn)); }
  }
  return `c${addConnection({ kind: 'model', ...conn })}`;
}

export const removeConnection = (id) => deleteConnection(String(id).replace(/^c/, ''));

/**
 * The connection and model behind the menu's choice: "connection:model", or "auto". Names saved by older versions have no
 * connection in front and belong to the .env key. Null when nothing is connected.
 */
export async function pickModel(choice) {
  const text = String(choice || 'auto');
  const at = text.indexOf(':');
  const list = await allConnections();
  if (!list.length) return null;
  const named = at > 0 && list.find((c) => c.id === text.slice(0, at));
  if (named) return { conn: named, model: text.slice(at + 1) };
  const first = list[0];
  if (first.id === 'freellm') return { conn: first, model: at > 0 ? 'auto' : text };
  if (text !== 'auto' && at < 0 && first.id === 'openai' && /^(gpt|o\d|chatgpt)/.test(text)) return { conn: first, model: text };
  // Automatic: the first connection that answers, with OPENAI_MODEL when it is set for OpenAI.
  for (const conn of list) {
    const models = await modelsOf(conn).catch(() => []);
    const wanted = conn.id === 'openai' && env('OPENAI_MODEL');
    if (wanted) return { conn, model: wanted };
    if (models.length) return { conn, model: favourite(models) };
  }
  return { conn: first, model: first.id === 'openai' ? 'gpt-5.4' : 'auto' };
}

/** A sensible first choice from a long list: the newest general model rather than the first in the alphabet. */
export function favourite(models) {
  const good = [/^gpt-5\.\d+$/, /^gpt-5/, /^claude-sonnet/, /^gemini-[\d.]+-flash$/, /^gemini-.*flash/, /^openrouter\/auto$/, /^mistral-(medium|large)-latest$/, /^deepseek-(chat|v)/, /^grok/, /^(qwen|gpt-oss|openai\/gpt-oss|llama|gemma|mistral)/];
  for (const re of good) {
    const hit = models.filter((m) => re.test(m)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
    if (hit) return hit;
  }
  return models[0];
}

/** Local models remember far less than they are asked to unless they are sent only what fits. */
export async function contextOf(conn, model) {
  if (conn.provider === 'ollama') {
    try {
      const { models } = await (await fetch(conn.base.replace(/\/v1$/, '/api/ps'), { signal: AbortSignal.timeout(1500) })).json();
      const size = models.find((m) => m.name === model || m.model === model)?.context_length;
      if (size) return size;
    } catch {}
    return 4096; // Ollama's own default until the model is loaded
  }
  if (conn.local) return 8192;
  if (/^gemini/.test(model)) return 1_000_000;
  if (/claude|gpt-5|^auto$|fusion/.test(model)) return 200_000;
  return 128_000;
}
