// A small web server for projects that are only HTML files. The page reloads by itself when a file is saved.
// node static.js <folder> <port>
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const root = fs.realpathSync(process.argv[2]), port = Number(process.argv[3]);
const TYPES = {
  html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg',
  jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain', md: 'text/plain', wasm: 'application/wasm', xml: 'text/xml', pdf: 'application/pdf',
};
const RELOAD = '<script>new EventSource("/__reload").onmessage = () => location.reload()</script>';
const open = new Set();

http.createServer((req, res) => {
  let at;
  try { at = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return res.writeHead(400).end(); }
  if (at === '/__reload') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }).write(': ok\n\n');
    open.add(res);
    return req.on('close', () => open.delete(res));
  }
  let file = path.join(root, at);
  try {
    if (fs.statSync(file).isDirectory()) {
      if (!at.endsWith('/')) return res.writeHead(302, { Location: `${at}/` }).end();
      file = path.join(file, 'index.html');
    }
    file = fs.realpathSync(file);
  } catch { file = ''; }
  const hidden = path.relative(root, file).split(path.sep).some((part) => part.startsWith('.'));
  if (!file || hidden || !file.startsWith(root + path.sep)) {
    console.log(`404 ${at}`);
    return res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end(`There is no ${at} in this project.`);
  }
  const ext = path.extname(file).slice(1).toLowerCase(), type = TYPES[ext] || 'application/octet-stream';
  const head = { 'Content-Type': /^text|json|javascript|xml/.test(type) ? `${type}; charset=utf-8` : type, 'Cache-Control': 'no-store' };
  if (ext === 'html') {
    const text = fs.readFileSync(file, 'utf8');
    return res.writeHead(200, head).end(text.includes('</body>') ? text.replace('</body>', `${RELOAD}</body>`) : text + RELOAD);
  }
  const { size } = fs.statSync(file), part = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (part && size) { // videos ask for pieces
    const from = part[1] ? Number(part[1]) : Math.max(0, size - Number(part[2])), to = part[1] && part[2] ? Math.min(Number(part[2]), size - 1) : size - 1;
    if (from > to) return res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': to - from + 1, 'Accept-Ranges': 'bytes' });
    return fs.createReadStream(file, { start: from, end: to }).pipe(res);
  }
  res.writeHead(200, { ...head, 'Content-Length': size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}).on('error', (err) => { console.error(err.message); process.exit(1); })
  .listen(port, '127.0.0.1', () => console.log(`Your site is ready: http://localhost:${port}`));

// Folders are looked at one by one: watching a whole tree at once is slow on Linux.
let timer;
const watched = new Map();
function look(dir) {
  if (watched.size > 500 || watched.has(dir)) return;
  try {
    watched.set(dir, fs.watch(dir, (_, name) => {
      clearTimeout(timer);
      timer = setTimeout(() => { for (const res of open) res.write('data: 1\n\n'); }, 80);
      if (name) try { if (fs.statSync(path.join(dir, String(name))).isDirectory()) look(path.join(dir, String(name))); } catch {}
    }).on('error', () => watched.delete(dir)));
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) if (d.isDirectory() && !/^\.|^node_modules$/.test(d.name)) look(path.join(dir, d.name));
  } catch {}
}
look(root);
