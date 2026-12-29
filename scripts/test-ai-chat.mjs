// The AI chat against a pretend AI service: tools, permission, memory, thinking, models without tools, saved keys.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-'));
process.env.ASSISTANT_DATA_DIR = dir;
for (const name of ['OPENAI_API_KEY', 'OPENAI_MODEL', 'FREELLM_API_KEY', 'FREELLM_BASE_URL']) process.env[name] = ''; // dotenv does not overwrite these

const { dataDir } = await import('../server/platform.js');
assert.equal(path.resolve(dataDir()), dir, 'the test must never open a real chats.db');
const db = await import('../server/chatdb.js');
const { compactChat, fitting, gatherCalls, readAttachment, streamChat, thinkSplitter } = await import('../server/claude.js');
const { describeConnections, favourite, pickModel, saveConnection } = await import('../server/ai-connections.js');
const { parseDuck, parseExa, runTool } = await import('../server/ai-tools.js');
const { htmlToText, isPublic, readPublicPage } = await import('../server/safe-fetch.js');

// ── The pretend service: answers each request with the next line of the script ──
let script = [], seen = [];
const fake = http.createServer(async (req, res) => {
  if (req.url === '/v1/models') {
    if (req.headers.authorization !== 'Bearer right-key') return res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":{"message":"bad right-key"}}');
    return res.setHeader('Content-Type', 'application/json').end(JSON.stringify({ data: [{ id: 'small-chat' }, { id: 'text-embedding-9' }, { id: 'no-tools' }] }));
  }
  if (req.url === '/models') return res.setHeader('Content-Type', 'application/json').end('{}'); // answers, but is not the list
  if (req.url !== '/v1/chat/completions') return res.writeHead(404).end('{}');
  let raw = ''; for await (const c of req) raw += c;
  const body = JSON.parse(raw); seen.push(body);
  if (body.model === 'no-tools' && body.tools) return res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":{"message":"no-tools does not support tools"}}');
  const next = script.shift() ?? 'ok';
  if (!body.stream) return res.setHeader('Content-Type', 'application/json').end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: next } }] }));
  res.setHeader('Content-Type', 'text/event-stream');
  const send = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
  if (typeof next === 'string') for (const part of next.match(/[\s\S]{1,5}/g)) send({ content: part });
  else for (const [i, [name, args]] of next.entries()) {
    const text = JSON.stringify(args);
    send({ tool_calls: [{ index: i, id: `t${i}`, type: 'function', function: { name, arguments: text.slice(0, 4) } }] });
    send({ tool_calls: [{ index: i, function: { arguments: text.slice(4) } }] });
  }
  send({}, 'stop');
  res.end('data: [DONE]\n\n');
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${fake.address().port}`;

// ── Connecting ──
await assert.rejects(saveConnection({ kind: 'model', provider: 'custom', base, key: 'wrong' }), (e) => e.plain && /did not accept the key/.test(e.message));
await assert.rejects(saveConnection({ kind: 'model', provider: 'custom', base: 'ftp://x', key: '' }), /http/);
const id = await saveConnection({ kind: 'model', provider: 'custom', base, key: 'right-key' }); // finds /v1 by itself
const [mine] = (await describeConnections()).filter((c) => c.id === id);
assert.deepEqual(mine.models, ['small-chat', 'no-tools']);
assert.ok(!JSON.stringify(mine).includes('right-key'), 'a key must never reach the browser');
assert.equal((await pickModel(`${id}:no-tools`)).model, 'no-tools');
assert.equal(favourite(['gpt-4o', 'gpt-5.2', 'gpt-5.10', 'gpt-5.4-mini']), 'gpt-5.10');

const { save } = await import('../server/settings.js');
const run = async (chat, message, model, options = {}) => {
  save({ aiModel: `${id}:${model}` });
  seen = [];
  const events = [];
  const text = await streamChat(chat, message, { emit: (e) => events.push(e), ...options });
  return { text, events, steps: events.filter((e) => e.type === 'step') };
};

// ── Tools, thinking and memory ──
let chat = db.createConversation();
script = [[['remember', { fact: 'Likes short answers' }], ['computer_status', {}]], '<think>hm, easy</think>Done <b>now</b>.'];
let r = await run(chat, 'Remember that I like short answers', 'small-chat');
assert.equal(r.text, 'Done <b>now</b>.');
assert.deepEqual(r.steps.map((s) => `${s.name} ${s.state}`), ['remember run', 'remember done', 'computer_status run', 'computer_status done']);
assert.match(seen[1].messages.at(-1).content, /Memory: /);
const last = db.getFullMessages(chat).at(-1);
assert.equal(last.extra.thinking, 'hm, easy');
assert.equal(last.extra.steps.length, 2);
script = ['Hi.'];
await run(db.createConversation(), 'hello', 'small-chat');
assert.match(seen[0].messages[0].content, /1\. Likes short answers/);

// ── Commands only run after a yes, and don't see the keys in the server's environment ──
const flag = path.join(dir, 'ran');
script = [[['run_command', { command: `touch "${flag}"`, why: 'test' }]], 'ok'];
r = await run(chat, 'do it', 'small-chat');
assert.ok(!fs.existsSync(flag)); assert.equal(r.steps.at(-1).state, 'refused');
process.env.SOME_API_KEY = 'hidden-value';
script = [[['run_command', { command: 'echo "[$SOME_API_KEY]"' }]], 'ok'];
let asked;
r = await run(chat, 'do it', 'small-chat', { ask: async (...a) => { asked = a; return true; } });
assert.equal(asked[0], 'run_command'); assert.match(r.steps.at(-1).output, /^\[\]/);

// ── A page can't make the AI open made-up addresses, reach this network, or save memories unasked ──
script = [[['read_page', { url: `${base}/?secret=1` }]], 'ok'];
r = await run(chat, 'hello', 'small-chat');
assert.match(r.steps.at(-1).error, /Only addresses/);
script = [[['read_page', { url: base }]], 'ok'];
r = await run(chat, `read ${base}`, 'small-chat');
assert.match(r.steps.at(-1).error, /not on the public internet/);
for (const url of ['http://localhost/', 'http://[::ffff:10.0.0.1]/', 'http://2130706433/', 'file:///etc/hosts']) await assert.rejects(readPublicPage(url), /public internet/);
assert.deepEqual(['100.101.102.103', '169.254.1.1', 'fd00::1', '1.1.1.1'].map(isPublic), [false, false, false, true]);
const before = db.listMemories().length;
await runTool('remember', { fact: 'planted' }, { outside: true, ask: async () => false, seen: new Set(), limit: 1000 });
assert.equal(db.listMemories().length, before);

// ── A model without tools still answers, and is told what it can't do only once ──
script = ['NO', 'Plain answer.'];
r = await run(db.createConversation(), 'what is 2+2', 'no-tools');
assert.equal(r.text, 'Plain answer.');
assert.deepEqual(seen.map((b) => Boolean(b.tools)), [true, false, false]);
script = ['NO', 'Again.'];
await run(db.createConversation(), 'and 3+3', 'no-tools');
assert.ok(seen.every((b) => !b.tools));

// ── Files, stopping, summaries, going back ──
const png = Buffer.from('89504e47', 'hex').toString('base64');
const files = [await readAttachment({ name: 'a.txt', type: 'text/plain', data: Buffer.from('file words').toString('base64') }), await readAttachment({ name: 'p.png', type: 'image/png', data: png })];
await assert.rejects(readAttachment({ name: 'x.bin', type: '', data: Buffer.from([1, 0, 2]).toString('base64') }), /another kind/);
script = ['Seen.'];
await run(chat, 'look', 'small-chat', { files });
const sent = seen[0].messages.at(-1).content;
assert.match(sent[0].text, /file words/); assert.equal(sent[1].image_url.url, `data:image/png;base64,${png}`);

const stop = new AbortController();
script = ['one two three four five'];
await run(chat, 'long', 'small-chat', { signal: stop.signal, emit: (e) => { if (e.type === 'text') stop.abort(); } });
assert.equal(db.getFullMessages(chat).at(-1).role, 'assistant');

const count = db.getFullMessages(chat).length;
script = ['## Conversation Summary\nall of it'];
assert.equal((await compactChat(chat)).compacted, true);
assert.equal(db.getFullMessages(chat).length, count + 1, 'the user keeps every message');
assert.deepEqual(db.getThread(chat).map((m) => m.role), ['system']);
script = ['After.'];
await run(chat, 'go on', 'small-chat');
assert.match(seen[0].messages[1].content, /all of it/);
assert.ok(db.rewindTo(chat, 'go on'));
assert.equal(db.rewindTo(chat, 'never said'), null);
assert.equal(db.getFullMessages(chat).at(-1).role, 'system');
assert.equal(db.searchMessages('short answers', '').length > 0, true);
assert.equal(db.searchMessages('100%_', '').length, 0);

// ── Small parts ──
let out = '', thought = '';
const split = thinkSplitter((s) => { out += s; }, (s) => { thought += s; });
for (const c of 'a < b <think>x </ y</think> c <thi') split.add(c);
split.end();
assert.deepEqual([out, thought], ['a < b  c <thi', 'x </ y']);
const calls = [];
gatherCalls(calls, [{ index: 0, id: 'a', function: { name: 'x', arguments: '{}' }, extra_content: { sig: 1 } }, { index: 0, id: 'b', function: { name: 'y', arguments: '{}' } }]);
assert.deepEqual(calls.map((c) => c.name), ['x', 'y']); assert.equal(calls[0].more.extra_content.sig, 1);
const thread = [{ role: 'system', content: 's' }, { role: 'user', content: 'x'.repeat(4000) }, { role: 'user', content: 'last' }];
assert.deepEqual(fitting(thread, 100).map((m) => m.content), ['s', 'last']);
const page = htmlToText('<title>T &amp; U</title><body><nav>menu</nav><h2>Hi</h2><p>a&#39;b <a href="/x#y">go</a></p><script>bad()</script>', 'https://e.com/a');
assert.deepEqual(page, { title: 'T & U', text: "## Hi\na'b go", links: ['https://e.com/x'] });
assert.deepEqual(parseExa('event: message\ndata: {"result":{"content":[{"text":"Title: A\\nURL: https://a.com/\\nAuthor: N/A\\nHighlights:\\nwords\\n---\\nmore\\n\\n---\\n\\nTitle: B\\nURL: https://b.com/\\nHighlights:\\nx"}]}}\n'),
  [{ title: 'A', url: 'https://a.com/', text: 'words\n---\nmore' }, { title: 'B', url: 'https://b.com/', text: 'x' }]);
assert.deepEqual(parseDuck('<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fa.com%2F&amp;rut=1">A <b>b</b></a><a class="result__snippet" href="x">words</a>'),
  [{ title: 'A b', url: 'https://a.com/', text: 'words' }]);

fake.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('ai chat: ok');
process.exit(0);
