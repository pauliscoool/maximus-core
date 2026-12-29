// Routes of the AI chat: asking, allowing a command, connections, and memory.
import { assistantAllowed, licenseStatusPayload } from './license.js';
import { addMemory, clearMemories, deleteMemory, listMemories, ownsChat, rewindTo, savedConnections } from './chatdb.js';
import { can, chatOwner } from './users.js';
import { PROVIDERS, SEARCHERS, describeConnections, removeConnection, saveConnection } from './ai-connections.js';
import { readAttachment, streamChat } from './claude.js';

const EFFORTS = new Set(['lo', 'medium', 'high', 'xhigh', 'max']);
const waiting = new Map(); // request id -> { answer, user }

const SERVER_HELP = 'This chat is the small window on the dashboard page, for questions about this computer. Be short and practical. Use your tools to look things up on the computer instead of guessing.';

export function attachChatRoutes(app, requireAuth) {
  app.post('/api/chat/stream', requireAuth, async (req, res) => {
    if (!assistantAllowed()) {
      return res.status(402).json({ error: 'Assistant subscription required', code: 'ASSISTANT_LOCKED', accountUrl: licenseStatusPayload().accountUrl });
    }
    const { message, conversationId, contextPrefix, effort, webSearch, attachments, rewind, place } = req.body || {};
    if (typeof message !== 'string' || !message.trim() || typeof conversationId !== 'string' || !conversationId) {
      return res.status(400).json({ error: 'message and conversationId are required' });
    }
    const user = chatOwner(req.user);
    if (!ownsChat(conversationId, user, { make: true })) return res.status(404).json({ error: 'Not found' });
    let files;
    try { files = await Promise.all((Array.isArray(attachments) ? attachments : []).slice(0, 8).map(readAttachment)); } catch (err) {
      return res.status(400).json({ error: err.plain ? err.message : 'That file could not be read.' });
    }
    // Going back to an earlier question keeps the files that were sent with it.
    const before = typeof rewind === 'string' ? rewindTo(conversationId, rewind) : null;
    if (before?.files && !files.length) files = before.files;

    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    const send = (event) => { if (!res.writableEnded) { res.write(`data: ${JSON.stringify(event)}\n\n`); res.flush?.(); } };
    const beat = setInterval(() => { res.write(': ping\n\n'); res.flush?.(); }, 15_000);
    const stop = new AbortController();
    const asked = new Set();
    res.on('close', () => { clearInterval(beat); stop.abort(); asked.forEach((id) => waiting.get(id)?.answer(false)); });

    const ask = (tool, detail, why) => new Promise((resolve) => {
      const id = crypto.randomUUID();
      const answer = (yes) => { waiting.delete(id); asked.delete(id); resolve(yes === true); };
      waiting.set(id, { answer, user: req.session.userId });
      asked.add(id);
      send({ type: 'ask', id, name: tool, detail, why: typeof why === 'string' ? why : '' });
    });

    try {
      await streamChat(conversationId, message, {
        prefix: [place === 'dashboard' && SERVER_HELP, typeof contextPrefix === 'string' && contextPrefix].filter(Boolean).join('\n\n'),
        files, effort: EFFORTS.has(effort) ? effort : 'high', web: webSearch !== false, emit: send, ask, signal: stop.signal,
        user, name: user ? req.user.firstName : '', commands: can(req.user, 'terminal'),
      });
      send({ type: 'done' });
    } catch (err) {
      if (!err.plain) console.error('Chat error:', err);
      send({ type: 'error', error: err.plain ? err.message : 'Something went wrong. The reason is in the server log.' });
    } finally {
      clearInterval(beat);
      res.end();
    }
  });

  app.post('/api/chat/answer', requireAuth, (req, res) => {
    const request = waiting.get(req.body?.id);
    if (!request || request.user !== req.session.userId) return res.status(404).json({ error: 'That question is no longer open.' });
    request.answer(req.body.allow === true);
    res.json({ ok: true });
  });

  app.get('/api/ai/connections', requireAuth, async (req, res) => {
    const search = savedConnections('search')[0];
    res.set('Cache-Control', 'no-store').json({
      connections: (await describeConnections(req.query.fresh === '1')).map((c) => (req.user.owner ? c : { ...c, address: '' })),
      providers: PROVIDERS, searchers: SEARCHERS, search: search ? { id: search.id, name: search.name } : null,
    });
  });
  app.post('/api/ai/connections', requireAuth, async (req, res) => {
    try { res.json({ ok: true, id: await saveConnection(req.body || {}) }); } catch (err) {
      if (!err.plain) console.error('Connection error:', err.message);
      res.status(err.plain ? 400 : 500).json({ error: err.plain ? err.message : 'That did not work.' });
    }
  });
  app.delete('/api/ai/connections/:id', requireAuth, (req, res) => res.json({ ok: removeConnection(req.params.id) }));

  app.get('/api/ai/memory', requireAuth, (req, res) => res.set('Cache-Control', 'no-store').json(listMemories(chatOwner(req.user))));
  app.post('/api/ai/memory', requireAuth, (req, res) => {
    try {
      const saved = addMemory(req.body?.text, chatOwner(req.user));
      return saved ? res.json(saved) : res.status(400).json({ error: 'Write something to remember.' });
    } catch (err) { return res.status(400).json({ error: err.message }); }
  });
  app.delete('/api/ai/memory/:id', requireAuth, (req, res) => res.json({ ok: req.params.id === 'all' ? clearMemories(chatOwner(req.user)) >= 0 : deleteMemory(req.params.id, chatOwner(req.user)) }));
}
