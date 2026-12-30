// What File Analytics reads from the disk. Linux keeps using `find`; Windows and macOS have no `find -printf`, so
// they (and a Linux without GNU find) walk the folder with plain Node, bounded in depth, items and time.
import { execFile } from 'child_process';
import { promisify } from 'util';
import { lstat, opendir, readdir, statfs } from 'fs/promises';
import path from 'path';

const run = promisify(execFile);
const SKIP = ['node_modules', '.git', '.cache', '__pycache__', '.npm', '.nvm'];

async function find(root, depth) {
  const skip = SKIP.flatMap((n, i) => [...(i ? ['-o'] : []), '-name', n]);
  let cut = false;
  const { stdout } = await run('find', [root, '-maxdepth', String(depth), '(', ...skip, ')', '-prune', '-o', '-printf', '%y\\t%s\\t%.10T@\\t%p\\n'],
    { timeout: 15000, maxBuffer: 50 * 1024 * 1024 }).catch((err) => {
    cut = Boolean(err.killed) || err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
    return { stdout: err.stdout || '' }; // folders it may not open are left out
  });
  if (!stdout) return null; // find always lists at least the folder itself, so this one did not work
  const entries = [];
  for (const line of stdout.slice(0, stdout.lastIndexOf('\n') + 1).split('\n')) { // a cut-off last line is dropped
    if (!line) continue;
    const [type, size, mtime, ...rest] = line.split('\t');
    entries.push({ path: rest.join('\t'), type, size: parseInt(size, 10) || 0, mtime: Math.round(parseFloat(mtime) * 1000) });
  }
  return { entries, cut };
}

/** The same list as `find`, without the folder itself. Links are listed and never followed. */
export async function walk(root, depth, { maxItems = 200_000, maxMs = 15_000 } = {}) {
  const until = Date.now() + maxMs, entries = [];
  let level = [root];
  for (let d = 0; d < depth && level.length; d++) {
    const next = [];
    for (const dir of level) {
      const names = (await readdir(dir).catch(() => [])).filter((n) => !SKIP.includes(n));
      for (let i = 0; i < names.length; i += 64) {
        if (entries.length >= maxItems || Date.now() > until) return { entries, cut: true };
        await Promise.all(names.slice(i, i + 64).map(async (name) => {
          const p = path.join(dir, name);
          const s = await lstat(p).catch(() => null);
          if (!s) return;
          const type = s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : 'f';
          entries.push({ path: p, type, size: s.size, mtime: Math.floor(s.mtimeMs / 1000) * 1000 });
          if (type === 'd') next.push(p);
        }));
      }
    }
    level = next;
  }
  return { entries, cut: false };
}

/** { entries: [{ path, type: 'f'|'d'|'l', size, mtime }], cut }. Throws ENOENT, EACCES... if `root` can't be read. */
export async function scanFolder(root, depth, platform = process.platform) {
  await (await opendir(root)).close(); // an unplugged drive is an error, not an empty folder
  return (platform === 'linux' && await find(root, depth)) || walk(root, depth);
}

/** { total, used, avail, percent } of the disk `p` is on, or null. */
export async function statfsUsage(p) {
  let timer;
  const late = new Promise((done) => { timer = setTimeout(done, 3000, null); }); // a sleeping or network drive
  const s = await Promise.race([statfs(p).catch(() => null), late]);
  clearTimeout(timer);
  if (!s?.blocks) return null;
  const used = (s.blocks - s.bfree) * s.bsize, avail = s.bavail * s.bsize;
  return { total: s.blocks * s.bsize, used, avail, percent: Math.ceil((used / (used + avail || 1)) * 100) };
}

/** C:\, D:\ ... that have a disk in them. */
export async function driveLetters() {
  const found = await Promise.all([...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(async (l) => (await statfsUsage(`${l}:\\`) ? `${l}:\\` : null)));
  return found.filter(Boolean);
}
