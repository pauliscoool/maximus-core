// Language servers: they know the whole project, so the editor can complete names, show mistakes while typing and jump to a definition.
// One per open editor and language, connected to the page through a WebSocket. Also formatting with the language's own tool.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { dataDir, IS_WINDOWS as WIN } from '../platform.js';
import { inside, plainError } from './files.js';
import { cleanEnv, hasTool, which } from './tools.js';

const run = promisify(execFile);
const HOME = path.join(dataDir(), 'project-tools', 'servers'), BIN = path.join(HOME, 'bin');
const script = (...p) => { const file = path.join(HOME, 'node_modules', ...p); return fs.existsSync(file) ? [process.execPath, file] : null; };
const program = (name) => { const file = path.join(BIN, WIN ? `${name}.exe` : name); return fs.existsSync(file) ? [file] : which(name) ? [which(name)] : null; };
const npm = (...names) => ['npm', ['install', '--prefix', HOME, '--no-audit', '--no-fund', ...names]];
const rustAnalyzer = async () => { try { return [(await run('rustup', ['which', 'rust-analyzer'], { env: cleanEnv(), windowsHide: true })).stdout.trim()]; } catch { return null; } };

// id: name, which languages of the editor, size in MB, how to find it, how to get it, its flags, what it needs
const SERVERS = {
  typescript: { name: 'JavaScript and TypeScript', of: ['typescript', 'javascript'], size: 30, find: () => script('typescript', 'bin', 'tsc'), get: () => npm('typescript@^7.1.0', 'pyright@^1.1.400'), args: ['--lsp', '--stdio'] },
  python: { name: 'Python', of: ['python'], size: 20, find: () => script('pyright', 'langserver.index.js'), get: () => npm('typescript@^7.1.0', 'pyright@^1.1.400'), args: ['--stdio'] },
  go: { name: 'Go', of: ['go'], size: 40, needs: 'go', find: () => program('gopls'), get: () => ['go', ['install', 'golang.org/x/tools/gopls@latest']], args: [] },
  rust: { name: 'Rust', of: ['rust'], size: 50, needs: 'rust', find: rustAnalyzer, get: () => ['rustup', ['component', 'add', 'rust-analyzer', 'rust-src']], args: [] },
  c: { name: 'C and C++', of: ['c', 'cpp'], size: 0, needs: 'cc', find: () => program('clangd'), get: null, args: ['--background-index=0'] },
};
export const languageHelp = async () => Object.fromEntries(await Promise.all(Object.entries(SERVERS).map(async ([id, s]) => [id, { name: s.name, of: s.of, size: s.size, here: Boolean(await s.find()), can: Boolean(s.get) && (!s.needs || hasTool(s.needs)) }])));

const getting = new Map();
export function getServer(id) {
  const s = Object.hasOwn(SERVERS, id) && SERVERS[id];
  if (!s?.get) return Promise.reject(plainError('There is no helper for that language.'));
  if (!getting.has(id)) getting.set(id, (async () => {
    fs.mkdirSync(BIN, { recursive: true });
    if (!fs.existsSync(path.join(HOME, 'package.json'))) fs.writeFileSync(path.join(HOME, 'package.json'), '{"private":true}\n');
    const [cmd, args] = s.get(), env = cleanEnv({ GOBIN: BIN }), bin = which(cmd, env);
    if (!bin) throw plainError(`${cmd} is not installed on this computer.`);
    try { await run(bin, args, { env, cwd: HOME, timeout: 600_000, maxBuffer: 16e6, windowsHide: true, shell: /\.(cmd|bat)$/.test(bin) }); } catch (err) { throw plainError(`It could not be installed: ${String(err.stderr || err.message).trim().split('\n').at(-1)}`); }
  })().finally(() => getting.delete(id)));
  return getting.get(id);
}

/** What a server asks the editor for. Python has to know the packages of this project. */
const settings = (root, section) => {
  const python = path.join(root, WIN ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  return { python: { ...(fs.existsSync(python) && { pythonPath: python }), analysis: { typeCheckingMode: 'basic', diagnosticMode: 'openFilesOnly', autoImportCompletions: true, useLibraryCodeForTypes: true } } }[section] ?? null;
};

export function attachLanguageServers({ project, rootOf }) {
  return async (ws, id, lang) => {
    const early = [], hold = (raw) => early.push(raw);
    ws.on('message', hold);
    let root, command;
    try { root = fs.realpathSync(rootOf(project(id))); command = Object.hasOwn(SERVERS, lang) && await SERVERS[lang].find(); } catch {}
    if (!command) return ws.close(4004, 'no server');
    const child = spawn(command[0], [...command.slice(1), ...SERVERS[lang].args], { cwd: root, env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const write = (msg) => { const body = Buffer.from(typeof msg === 'string' ? msg : JSON.stringify(msg)); child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`); child.stdin.write(body); };
    child.stdin.on('error', () => {});
    child.on('error', () => ws.close(1011)).on('exit', () => ws.close(1000));
    let end;
    ws.on('close', () => { write({ jsonrpc: '2.0', id: 'bye', method: 'shutdown' }); write({ jsonrpc: '2.0', method: 'exit' }); end = setTimeout(() => child.kill('SIGKILL'), 2000); child.on('exit', () => clearTimeout(end)); });

    const uri = pathToFileURL(root).href;
    const take = (raw) => {
      const text = String(raw);
      if (!text.includes('"method":"initialize"')) return write(text);
      const msg = JSON.parse(text); // the editor does not know which folder this is
      Object.assign(msg.params, { processId: process.pid, rootUri: uri, rootPath: root, workspaceFolders: [{ uri, name: path.basename(root) }] });
      msg.params.capabilities.workspace = { ...msg.params.capabilities.workspace, configuration: true, workspaceFolders: true };
      return write(msg);
    };
    ws.off('message', hold).on('message', take);
    early.forEach(take);

    let rest = Buffer.alloc(0);
    child.stdout.on('data', (chunk) => {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      for (;;) {
        const gap = rest.indexOf('\r\n\r\n');
        if (gap < 0) return;
        const size = Number(/Content-Length: (\d+)/i.exec(rest.subarray(0, gap).toString('latin1'))?.[1]);
        if (!size) { rest = rest.subarray(gap + 4); continue; }
        if (rest.length < gap + 4 + size) return;
        const text = rest.subarray(gap + 4, gap + 4 + size).toString('utf8');
        rest = rest.subarray(gap + 4 + size);
        if (/"method":\s*"workspace\/(configuration|workspaceFolders)"/.test(text.slice(0, 300))) {
          const msg = JSON.parse(text);
          write({ jsonrpc: '2.0', id: msg.id, result: msg.method.endsWith('Folders') ? [{ uri, name: path.basename(root) }] : msg.params.items.map((i) => settings(root, i.section)) });
        } else if (ws.readyState === 1) ws.send(text);
      }
    });
  };
}

// ── Formatting ──
const FORMAT = { go: ['gofmt'], rs: ['rustfmt', '--edition', '2021', '--emit', 'stdout'], zig: ['zig', 'fmt', '--stdin'], dart: ['dart', 'format', '-o', 'show'], py: ['ruff', 'format', '-'] };
export function format(root, at, text) {
  inside(root, at);
  const [cmd, ...args] = FORMAT[path.extname(at).slice(1)] || [], env = cleanEnv();
  const local = cmd === 'ruff' ? path.join(root, WIN ? '.venv/Scripts/ruff.exe' : '.venv/bin/ruff') : '';
  const bin = cmd && (fs.existsSync(local) ? local : which(cmd, env));
  if (!bin || text.length > 2_000_000) return { text: null };
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { cwd: root, env, timeout: 10_000, maxBuffer: 8e6, windowsHide: true }, (err, out, said) => (err ? reject(plainError(`The file has a mistake, so it was not tidied up: ${said.trim().split('\n')[0]}`)) : resolve({ text: out || null })));
    child.stdin.on('error', () => {}).end(text);
  });
}
