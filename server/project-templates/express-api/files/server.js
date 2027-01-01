import express from 'express';

const app = express();
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static('public')); // serves public/index.html at /

// Kept in memory, so they reset on restart. Swap for a database when you need to.
const notes = [{ id: 1, text: 'Edit server.js to add your own routes' }];

app.get('/api/notes', (req, res) => {
  res.json(notes);
});

app.post('/api/notes', (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  if (!text) return res.status(400).json({ error: 'Send {"text": "..."}' });

  const note = { id: notes.length + 1, text };
  notes.push(note);
  res.status(201).json(note);
});

// 127.0.0.1 keeps it on this computer. Remove it to let other devices connect.
app.listen(port, '127.0.0.1', (error) => {
  if (error) throw error;
  console.log(`Listening on http://localhost:${port}`);
});
