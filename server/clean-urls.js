// Dashboard pages without ".html" in the address: /terminal serves client/terminal.html, and a browser opening the old
// /terminal.html is redirected. Only page loads redirect (Accept: text/html); health checks and scripts still get the file.
const SAME_NAME = [
  'dashboard', 'network', 'optimize', 'startup', 'projects', 'tailscale', 'server-desktop', 'files', 'files-dashboard', 'logs', 'settings', 'updates', 'users', 'join', 'opencode',
  'cursor-agents', 'terminal', 'install-android', 'install-cursor-agents',
];
const FILE_OF = new Map([
  ...SAME_NAME.map((n) => [`/${n}`, `/${n}.html`]),
  ['/chat', '/index.html'],
]);
const CLEAN_OF = new Map([...FILE_OF].map(([clean, file]) => [file, clean]));

export function cleanUrls(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const q = req.url.indexOf('?');
  const path = q < 0 ? req.url : req.url.slice(0, q);
  const query = q < 0 ? '' : req.url.slice(q);
  if (FILE_OF.has(path)) { req.url = FILE_OF.get(path) + query; return next(); }
  if (CLEAN_OF.has(path) && String(req.headers.accept || '').includes('text/html')) {
    return res.redirect(302, CLEAN_OF.get(path) + query);
  }
  next();
}
