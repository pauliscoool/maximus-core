// Node runs TypeScript directly: no build step.
import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';

type Book = { id: number; title: string; read: boolean };

// Change these first: your own data and routes.
const books: Book[] = [
  { id: 1, title: 'The Hobbit', read: true },
  { id: 2, title: 'Dune', read: false },
];

const app = new Hono();
const page = readFileSync('index.html', 'utf8');

app.get('/', (c) => c.html(page));

app.get('/api/books', (c) => c.json(books));

app.get('/api/books/:id', (c) => {
  const book = books.find((item) => item.id === Number(c.req.param('id')));
  return book ? c.json(book) : c.json({ error: 'No book with that id' }, 404);
});

app.post('/api/books', async (c) => {
  const body = await c.req.json<{ title?: unknown }>().catch(() => null);
  if (typeof body?.title !== 'string' || !body.title.trim()) {
    return c.json({ error: 'Send {"title": "..."}' }, 400);
  }
  const book: Book = { id: books.length + 1, title: body.title.trim(), read: false };
  books.push(book);
  return c.json(book, 201);
});

const port = Number(process.env.PORT) || 3000;
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => console.log(`Listening on http://localhost:${port}`));
