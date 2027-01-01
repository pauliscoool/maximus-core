// The languages on this computer, and installing the ones that are missing without an administrator: mise (MIT, jdx/mise)
// puts them in the dashboard's own data folder, so nothing else on the computer changes.
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { cliDirs } from '../cli-path.js';
import { dataDir, IS_WINDOWS as WIN } from '../platform.js';

const run = promisify(execFile);
const HOME = path.join(dataDir(), 'project-tools'), LIST = path.join(HOME, 'installed.json');
const MISE = { version: 'v2026.12.23', files: {
  'linux-x64': ['linux-x64.tar.gz', 'cf101073270391efedef26d4045b2b5b6a7f03972de11ba0ae62f10a31e4244b'],
  'linux-arm64': ['linux-arm64.tar.gz', 'c7b320bb0a87cc21fd2972b874a57ae4c629844eb29f307e0240e3150f3d90c2'],
  'darwin-x64': ['macos-x64.tar.gz', 'bf4124508ab0fee57fd4ff88670d65a1c6d84c1466f7f4759d0f512c4ba00d31'],
  'darwin-arm64': ['macos-arm64.tar.gz', '5c835c0f3e5705081981ab4e60eb53a7dfe9a16c92b63f3109af35c10b54ccaf'],
  'win32-x64': ['windows-x64.zip', '8b39a301da966a0b9f1055abceac9791ef99608f83fd547ca9304b2253c9d974'],
  'win32-arm64': ['windows-arm64.zip', '79679f7249407b19cd0dcf01ddd98a28cb7ddad42076a3ea352702ebcd91ceac'],
} };

// id: [name, icon, commands that show it is there, how to ask its version, size once installed, also needs]
const py = WIN ? ['python', 'py'] : ['python3', 'python'];
export const TOOLS = {
  node: ['Node.js', 'nodejs', ['node'], ['--version'], 233],
  python: ['Python', 'python', py, ['--version'], 106],
  bun: ['Bun', 'bun', ['bun'], ['--version'], 152],
  deno: ['Deno', 'deno', ['deno'], ['--version'], 95],
  go: ['Go', 'go', ['go'], ['version'], 284],
  rust: ['Rust', 'rust', ['cargo'], ['--version'], 1300],
  java: ['Java', 'java', ['java'], ['-version'], 304],
  kotlin: ['Kotlin', 'kotlin', ['kotlinc'], ['-version'], 95, ['java']],
  scala: ['Scala', 'scala', ['scala'], ['-version'], 184, ['java']],
  dotnet: ['.NET (C#)', 'csharp', ['dotnet'], ['--version'], 537],
  cc: ['C and C++', 'c', ['cc', 'gcc', 'clang'], ['--version'], 412],
  zig: ['Zig', 'zig', ['zig'], ['version'], 412],
  ruby: ['Ruby', 'ruby', ['ruby'], ['--version'], 519],
  php: ['PHP', 'php', ['php'], ['--version'], 0],
  lua: ['Lua', 'lua', ['lua', 'lua5.4', 'lua5.3'], ['-v'], 3],
  perl: ['Perl', 'perl', ['perl'], ['-e', 'print substr($^V,1)'], 101],
  dart: ['Dart', 'dart', ['dart'], ['--version'], 715],
  julia: ['Julia', 'julia', ['julia'], ['--version'], 1100],
  nim: ['Nim', 'nim', ['nim'], ['--version'], 202],
  crystal: ['Crystal', 'crystal', ['crystal'], ['--version'], 169],
  gleam: ['Gleam', 'gleam', ['gleam'], ['--version'], 29],
  git: ['Git', 'git', ['git'], ['--version'], 0],
};
// No ready-made version that works without an administrator, or none for this system.
const BY_HAND = { php: 'https://www.php.net/downloads', git: 'https://git-scm.com/downloads', ...(WIN && { crystal: 'https://crystal-lang.org/install', lua: 'https://www.lua.org/download.html' }) };
export const toolName = (id) => TOOLS[id]?.[0];

const installed = () => { try { return JSON.parse(fs.readFileSync(LIST, 'utf8')); } catch { return {}; } };

/** Only what a program needs to run: the dashboard's own keys and passwords never reach a project. */
const PASS = /^(HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TZ|TMPDIR|DISPLAY|WAYLAND_DISPLAY|XAUTHORITY|XDG_\w+|DBUS_SESSION_BUS_ADDRESS|SSH_AUTH_SOCK|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|PATHEXT|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES.*|COMMONPROGRAM.*|PROCESSOR_\w+|NUMBER_OF_PROCESSORS|OS|USERNAME|USERDOMAIN|COMPUTERNAME)$/i;
export function cleanEnv(more = {}) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => PASS.test(k)));
  const uid = process.getuid?.();
  if (process.platform === 'linux') {
    env.XDG_RUNTIME_DIR ||= `/run/user/${uid}`;
    env.DBUS_SESSION_BUS_ADDRESS ||= `unix:path=/run/user/${uid}/bus`;
  }
  const ours = installed(), dirs = Object.values(ours).flatMap((t) => t.bins);
  if (ours.rust) Object.assign(env, { RUSTUP_HOME: path.join(HOME, 'rustup'), CARGO_HOME: path.join(HOME, 'cargo') });
  if (ours.dotnet) env.DOTNET_ROOT = ours.dotnet.bins[0];
  env.PATH = [...new Set([...dirs, path.join(HOME, 'bin'), ...cliDirs()])].join(path.delimiter);
  return { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', NEXT_TELEMETRY_DISABLED: '1', ASTRO_TELEMETRY_DISABLED: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', ...more };
}

/** Full path of a command as a project sees it. */
export function which(name, env = cleanEnv()) {
  for (const dir of env.PATH.split(path.delimiter)) for (const end of WIN ? ['.exe', '.cmd', '.bat'] : ['']) {
    const file = path.join(dir, name + end);
    try { if (fs.statSync(file).isFile()) { if (!WIN) fs.accessSync(file, fs.constants.X_OK); return file; } } catch {}
  }
  return null;
}
/** The first command of a language that is there, e.g. "python3". */
export const commandOf = (id, env = cleanEnv()) => TOOLS[id][2].find((c) => which(c, env)) || null;
export const hasTool = (id, env) => Boolean(commandOf(id, env));

const versions = new Map(); // file -> { mtime, version }
async function look(id, env) {
  const [name, icon, , ask, size, needs = []] = TOOLS[id], command = commandOf(id, env), file = command && which(command, env);
  const info = { id, name, icon, size, needs, here: Boolean(file), ours: Boolean(installed()[id]), byHand: BY_HAND[id] || null };
  if (!file) return info;
  const { mtimeMs } = fs.statSync(file), known = versions.get(file);
  if (known?.mtimeMs === mtimeMs) return { ...info, here: known.works, version: known.version };
  let version = '', works = true;
  try {
    const { stdout, stderr } = await run(file, ask, { env, timeout: 8000, windowsHide: true, shell: /\.(cmd|bat)$/.test(file) });
    version = /\d+(?:\.\d+)+/.exec(stdout + stderr)?.[0] || '';
  } catch (err) { works = err.killed === true; } // macOS has stand-ins for java and git that only ask to install the real one
  versions.set(file, { mtimeMs, version, works });
  return { ...info, here: works, version };
}
export async function listTools() {
  const env = cleanEnv();
  return (await Promise.all(Object.keys(TOOLS).map((id) => look(id, env)))).map((t) => ({ ...t, busy: queue.includes(t.id) }));
}

// ── Installing ───────────────────────────────────────────────────────────────
const queue = []; // ids, the first one is being installed
let working = null;

async function getMise(say) {
  const bin = path.join(HOME, MISE.version, 'mise', 'bin', WIN ? 'mise.exe' : 'mise');
  if (fs.existsSync(bin)) return bin;
  const [file, sum] = MISE.files[`${process.platform}-${process.arch}`] || [];
  if (!file) throw new Error('There is no installer for this kind of computer.');
  const dir = path.join(HOME, MISE.version), archive = path.join(dir, file);
  fs.mkdirSync(dir, { recursive: true });
  say('Getting the installer (about 85 MB, only the first time)\n');
  const res = await fetch(`https://github.com/jdx/mise/releases/download/${MISE.version}/mise-${MISE.version}-${file}`, { signal: AbortSignal.timeout(600_000) });
  if (!res.ok) throw new Error(`The download answered ${res.status}.`);
  const hash = createHash('sha256'), total = Number(res.headers.get('content-length'));
  let got = 0, told = 0;
  await pipeline(Readable.fromWeb(res.body), new Transform({ transform(chunk, _, done) {
    hash.update(chunk); got += chunk.length;
    if (total && got / total - told > 0.1) { told = got / total; say(`${Math.round(told * 100)}%\n`); }
    done(null, chunk);
  } }), fs.createWriteStream(archive));
  if (hash.digest('hex') !== sum) { fs.rmSync(archive, { force: true }); throw new Error('The download was damaged, so it was not used. Try again.'); }
  await run('tar', ['-xf', archive, '-C', dir], { windowsHide: true }); // Windows has tar too, and it reads zip files
  fs.rmSync(archive, { force: true });
  return bin;
}

const miseEnv = () => cleanEnv({
  MISE_DATA_DIR: path.join(HOME, 'data'), MISE_CONFIG_DIR: path.join(HOME, 'config'), MISE_CACHE_DIR: path.join(HOME, 'cache'), MISE_STATE_DIR: path.join(HOME, 'state'), MISE_YES: '1',
  ...Object.fromEntries(['', 'MISE_'].flatMap((p) => [[`${p}RUSTUP_HOME`, path.join(HOME, 'rustup')], [`${p}CARGO_HOME`, path.join(HOME, 'cargo')]])),
});

async function install(id, say) {
  const mise = await getMise(say), env = miseEnv(), name = id === 'cc' ? 'zig' : id, what = `${name}@latest`;
  say(`Installing ${toolName(id)}\n`);
  await new Promise((resolve, reject) => {
    const child = spawn(mise, ['install', what], { env, cwd: HOME, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', say);
    child.on('error', reject).on('close', (code) => (code ? reject(new Error('The installer stopped with an error. The last lines say why.')) : resolve()));
  });
  const { stdout } = await run(mise, ['bin-paths', what], { env, cwd: HOME, windowsHide: true });
  const bins = stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  if (id === 'cc') { // Zig carries a complete C and C++ compiler
    const dir = path.join(HOME, 'bin'), zig = path.join(bins[0], WIN ? 'zig.exe' : 'zig');
    fs.mkdirSync(dir, { recursive: true });
    for (const c of ['cc', 'c++']) WIN ? fs.writeFileSync(path.join(dir, `${c}.cmd`), `@"${zig}" ${c} %*\r\n`) : fs.writeFileSync(path.join(dir, c), `#!/bin/sh\nexec "${zig}" ${c} "$@"\n`, { mode: 0o755 });
  }
  fs.writeFileSync(LIST, JSON.stringify({ ...installed(), [id]: { bins, at: Date.now() } }, null, 1));
  versions.clear();
}

/** `tell({ tool, state: waiting|working|done|failed, text, error })` follows along. */
export function installTools(ids, tell) {
  const want = ids.flatMap((id) => [...(TOOLS[id]?.[5] || []).filter((n) => !hasTool(n)), id]);
  for (const id of want) {
    if (!TOOLS[id] || BY_HAND[id]) throw new Error('This one has to be installed by hand.');
    if (!queue.includes(id)) { queue.push(id); tell({ tool: id, state: 'waiting' }); }
  }
  fs.mkdirSync(HOME, { recursive: true });
  // One at a time: they share their lists.
  working ||= (async () => {
    while (queue.length) {
      const id = queue[0];
      tell({ tool: id, state: 'working' });
      try { await install(id, (text) => tell({ tool: id, state: 'working', text })); queue.shift(); tell({ tool: id, state: 'done' }); }
      catch (err) { queue.shift(); tell({ tool: id, state: 'failed', error: err.message }); }
    }
    working = null;
  })();
}
export async function removeTool(id) {
  const list = installed();
  if (!list[id] || queue.length) throw new Error(queue.length ? 'Wait until the other one is ready.' : 'The dashboard did not install this one.');
  const shared = (id === 'cc' && list.zig) || (id === 'zig' && list.cc);
  if (!shared) await run(await getMise(() => {}), ['uninstall', '--all', id === 'cc' ? 'zig' : id], { env: miseEnv(), cwd: HOME, windowsHide: true });
  if (id === 'cc') for (const c of ['cc', 'c++']) fs.rmSync(path.join(HOME, 'bin', WIN ? `${c}.cmd` : c), { force: true });
  delete list[id];
  fs.writeFileSync(LIST, JSON.stringify(list, null, 1));
  versions.clear();
}
