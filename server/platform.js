import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const IS_WINDOWS = process.platform === 'win32';
export const IS_LINUX = process.platform === 'linux';

/** App root (assistant/) — where package.json / client / server live. */
export function appRoot() {
  return path.resolve(__dirname, '..');
}

/** Writable data dir for sqlite dbs, logs, .env overrides. */
export function dataDir() {
  if (process.env.ASSISTANT_DATA_DIR) {
    return path.resolve(process.env.ASSISTANT_DATA_DIR);
  }
  return appRoot();
}

export function userHome() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir() || (IS_WINDOWS ? 'C:\\Users\\Public' : '/tmp');
}

export function defaultShell() {
  if (IS_WINDOWS) {
    return process.env.SHELL
      || process.env.ComSpec
      || 'powershell.exe';
  }
  return process.env.SHELL || '/bin/bash';
}

export function defaultAllowedRoots() {
  if (process.env.ALLOWED_ROOTS) {
    return process.env.ALLOWED_ROOTS.split(path.delimiter).map((p) => p.trim()).filter(Boolean);
  }
  const home = userHome();
  if (IS_WINDOWS) {
    // Customer builds: home + data dir only (not entire SystemDrive)
    const roots = [home, os.tmpdir(), dataDir()];
    const docs = path.join(home, 'Documents');
    const downloads = path.join(home, 'Downloads');
    roots.push(docs, downloads);
    return [...new Set(roots.map((p) => path.resolve(p)))];
  }
  return [home, '/media', '/tmp', '/var/log'];
}

/** Paths the terminal must never write into (product / license). */
export function protectedPaths() {
  const list = [
    appRoot(),
    path.join(dataDir(), 'maximus-license.json'),
    path.join(dataDir(), 'maximus-license.json.bak'),
    path.join(dataDir(), 'update-settings.json'),
  ];
  if (process.env.LOCALAPPDATA) {
    list.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Maximus Core'));
    list.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Maximus Core Server'));
    // Pre-rebrand install folders (existing installs upgrade in place).
    list.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Maximus Dev Dashboard'));
    list.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Maximus Dev Dashboard Server'));
  }
  if (process.env.ProgramFiles) {
    list.push(path.join(process.env.ProgramFiles, 'Maximus Core'));
    list.push(path.join(process.env.ProgramFiles, 'Maximus Core Server'));
    // Pre-rebrand install folders (existing installs upgrade in place).
    list.push(path.join(process.env.ProgramFiles, 'Maximus Dev Dashboard'));
    list.push(path.join(process.env.ProgramFiles, 'Maximus Dev Dashboard Server'));
  }
  return [...new Set(list.map((p) => path.resolve(p)))];
}

export function isProtectedPath(target) {
  const resolved = path.resolve(target);
  return protectedPaths().some((root) => resolved === root || resolved.startsWith(root + path.sep));
}

/** Env vars passed into terminal daemons (policy + documentation for wrappers). */
export function terminalSandboxEnv() {
  const roots = defaultAllowedRoots();
  const protectedList = protectedPaths();
  return {
    MAXIMUS_ALLOWED_ROOTS: roots.join(path.delimiter),
    MAXIMUS_PROTECTED_PATHS: protectedList.join(path.delimiter),
    MAXIMUS_TERM_CWD: userHome(),
  };
}

/** True if a path is inside an allowed root and not a protected product path (for writes). */
export function isTerminalPathAllowed(target, { write = false } = {}) {
  const resolved = path.resolve(target);
  const roots = defaultAllowedRoots().map((r) => path.resolve(r));
  const inRoot = roots.some((r) => resolved === r || resolved.startsWith(r + path.sep));
  if (!inRoot) return false;
  if (write && isProtectedPath(resolved)) return false;
  return true;
}

export function termPortFile(termId) {
  return path.join(os.tmpdir(), `assistant-term-${termId}.port`);
}

export function termSocketPath(termId) {
  return path.join('/tmp', `assistant-term-${termId}.sock`);
}
