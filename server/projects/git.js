// Git for one project: what changed, saving versions, branches, and sending to and getting from a server.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { inside, plainError, trash } from './files.js';
import { cleanEnv, which } from './tools.js';

export function git(root, args, { timeout = 15_000, input } = {}) {
  return new Promise((resolve, reject) => {
    const env = cleanEnv({ GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C' });
    if (!which('git', env)) return reject(plainError('Git is not installed on this computer.'));
    const child = execFile('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, env, timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      const said = `${stderr}\n${stdout}`.trim();
      reject(plainError(err.killed ? 'Git took too long.'
        : /Please tell me who you are|empty ident/i.test(said) ? 'Git does not know your name yet.'
          : /could not read Username|Authentication failed|Permission denied \(publickey/i.test(said) ? 'The server did not accept the sign-in of this computer. Sign in once in a terminal, then try again.'
            : said.split('\n').filter((l) => !/^hint:/.test(l)).slice(0, 6).join('\n') || 'Git stopped with an error.', 400));
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

const isRepo = (root) => fs.existsSync(path.join(root, '.git'));
/** The branch without starting git, for the list of projects. */
export function branchOf(root) {
  try { const head = fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8').trim(); return head.startsWith('ref: refs/heads/') ? head.slice(16) : head.slice(0, 7); } catch { return null; }
}
export async function status(root) {
  if (!isRepo(root)) return { repo: false };
  const out = await git(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']);
  const info = { repo: true, branch: '', ahead: 0, behind: 0, upstream: null, files: [] }, parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.startsWith('# branch.head ')) info.branch = p.slice(14);
    else if (p.startsWith('# branch.upstream ')) info.upstream = p.slice(18);
    else if (p.startsWith('# branch.ab ')) [info.ahead, info.behind] = p.slice(12).split(' ').map((n) => Math.abs(Number(n)));
    else if (p[0] === '1' || p[0] === '2' || p[0] === 'u') {
      const f = p.split(' '), at = f.slice(p[0] === '1' ? 8 : p[0] === '2' ? 9 : 10).join(' ');
      if (p[0] === '2') i++; // the old name follows
      info.files.push({ path: at, staged: f[1][0] !== '.' && p[0] !== 'u', state: p[0] === 'u' ? 'conflict' : { A: 'new', D: 'deleted', R: 'moved' }[f[1][0] !== '.' ? f[1][0] : f[1][1]] || 'changed', partly: f[1][0] !== '.' && f[1][1] !== '.' });
    } else if (p[0] === '?') info.files.push({ path: p.slice(2), staged: false, state: 'new' });
  }
  info.total = info.files.length;
  info.files = info.files.slice(0, 1000);
  info.remote = /\S/.test(await git(root, ['remote']).catch(() => ''));
  info.commits = await git(root, ['log', '-12', '--format=%h%x1f%s%x1f%ct%x1f%an%x1e']).then((t) => t.split('\x1e').map((l) => l.trim().split('\x1f')).filter((l) => l[1] !== undefined).map(([id, title, at, by]) => ({ id, title, at: Number(at) * 1000, by }))).catch(() => []);
  return info;
}

const branchName = (b) => { if (typeof b !== 'string' || !/^(?![-/.])(?!.*(?:\.\.|\/\/|@\{))[\w./-]{1,100}(?<![/.])$/.test(b)) throw plainError('That branch name can’t be used.'); return b; };
const paths = (root, list) => { if (!Array.isArray(list) || !list.length) throw plainError('Choose at least one file.'); return list.map((p) => { inside(root, p); return `:(literal)${p}`; }); };

export const ACTIONS = {
  init: (root) => git(root, ['init', '-b', 'main']),
  stage: (root, b) => git(root, ['add', '-A', '--', ...paths(root, b.paths)]),
  unstage: async (root, b) => {
    const born = await git(root, ['rev-parse', '--verify', '-q', 'HEAD']).catch(() => '');
    return git(root, born ? ['restore', '--staged', '--', ...paths(root, b.paths)] : ['rm', '-r', '--cached', '-q', '--', ...paths(root, b.paths)]);
  },
  /** Back to the last saved version. What was there goes to the trash first. */
  discard: async (root, b) => {
    const undo = [];
    for (const p of b.paths || []) {
      const full = inside(root, p), known = await git(root, ['ls-files', '--error-unmatch', '--', `:(literal)${p}`]).catch(() => '');
      if (fs.existsSync(full)) undo.push(await trash(full));
      const saved = await git(root, ['cat-file', '-e', `HEAD:${p}`]).then(() => true, () => false);
      if (saved) await git(root, ['restore', '--staged', '--worktree', '--source=HEAD', '--', `:(literal)${p}`]);
      else if (known) await git(root, ['rm', '--cached', '-q', '--', `:(literal)${p}`]);
    }
    return { undo };
  },
  commit: async (root, b) => {
    const message = String(b.message || '').trim();
    if (!message) throw plainError('Write a few words about what changed.');
    await git(root, ['var', 'GIT_AUTHOR_IDENT']); // says so before anything changes
    if (b.all) await git(root, ['add', '-A']);
    await git(root, ['commit', '-q', '-F', '-'], { input: message, timeout: 120_000 });
  },
  who: async (root, b) => {
    const name = String(b.name || '').trim(), email = String(b.email || '').trim();
    if (!name || !/^\S+@\S+$/.test(email)) throw plainError('Fill in a name and an email address.');
    await git(root, ['config', 'user.name', name]); await git(root, ['config', 'user.email', email]);
  },
  switch: (root, b) => git(root, ['switch', ...(b.create ? ['-c'] : []), branchName(b.branch)]),
  pull: (root) => git(root, ['pull', '--ff-only'], { timeout: 120_000 }),
  push: async (root) => git(root, ['push', '-u', 'origin', 'HEAD'], { timeout: 120_000 }),
  remote: async (root, b) => {
    const url = String(b.url || '').trim();
    if (!/^(https:\/\/|git@|ssh:\/\/)[^\s]+$/.test(url)) throw plainError('That address is not one Git can use. It starts with https:// or git@.');
    const has = (await git(root, ['remote'])).split('\n').includes('origin');
    await git(root, ['remote', has ? 'set-url' : 'add', 'origin', url]);
  },
};
export const branches = async (root) => (await git(root, ['branch', '--format=%(refname:short)', '--sort=-committerdate'])).split('\n').filter(Boolean);
/** A file as it was in the last saved version, for the comparison. */
export const savedText = (root, at) => { inside(root, at); return git(root, ['show', `HEAD:${at}`]).catch(() => ''); };
export async function clone(url, into) {
  if (!/^(https:\/\/|git@|ssh:\/\/)[^\s]+$/.test(url)) throw plainError('That address is not one Git can use. It starts with https:// or git@.');
  await git(path.dirname(into), ['clone', '--', url, into], { timeout: 600_000 });
}
