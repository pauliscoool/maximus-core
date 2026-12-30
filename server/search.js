/** What the search popup (Ctrl+K) can't look up in the browser: words inside chats, and files by name. */
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { searchChats } from './chatdb.js';

const SKIP = new Set(['node_modules', '__pycache__', 'venv', 'AppData', '$RECYCLE.BIN', 'System Volume Information', 'lost+found']);
const wordsOf = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);

/** Folder by folder, so what lies near the top is found first. Hidden folders are left out. */
export async function findFiles(root, words, { shown = () => true, stopped = () => false, time = 2500, limit = 12 } = {}) {
  const until = Date.now() + time, found = [];
  const over = () => stopped() || Date.now() > until || found.length >= 80;
  let level = [root], timer;
  const late = new Promise((done) => { timer = setTimeout(done, time); }); // one huge folder must not hold everything up
  while (level.length && !over() && found.length < limit) {
    const next = [];
    await Promise.race([late, Promise.all(Array.from({ length: 8 }, async () => {
      for (let dir; !over() && (dir = level.pop());) {
        for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) { // folders it may not open are left out
          if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
          const full = path.join(dir, entry.name), name = entry.name.toLowerCase();
          if (!shown(full, entry.isSymbolicLink())) continue;
          if (words.every((w) => name.includes(w))) found.push({ name: entry.name, path: full, isDir: entry.isDirectory() });
          if (entry.isDirectory()) next.push(full);
        }
      }
    }))]);
    if (level.length) next.push(...level);
    level = next;
  }
  clearTimeout(timer);
  const all = !level.length && Date.now() < until && found.length <= limit;
  const first = ({ name }) => (name.toLowerCase().startsWith(words[0]) ? 0 : 1);
  return { items: found.sort((a, b) => first(a) - first(b)).slice(0, limit), all };
}

/** `chatsOf` says whose chats, `filter` what this person may see under a folder that `safePath` allowed. */
export function attachSearch(app, { safePath, chatsOf, filter }) {
  app.get('/api/search/chats', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ items: searchChats(wordsOf(req.query.q), chatsOf?.(req.user)) });
  });
  app.get('/api/search/files', async (req, res) => {
    try {
      const root = safePath(req, req.query.root), words = wordsOf(req.query.q);
      let gone = false;
      res.on('close', () => { gone = true; });
      res.set('Cache-Control', 'no-store').json(words.length ? await findFiles(root, words, { shown: filter?.(req.user, root), stopped: () => gone }) : { items: [], all: true });
    } catch (err) {
      res.status(err.message === 'Access denied' ? 403 : 500).json({ error: err.message });
    }
  });
}
