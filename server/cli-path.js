// Finds a command-line tool the owner installed. A dashboard started by systemd, launchd or Windows has a short PATH,
// so the usual install folders are searched too.
import fs from 'fs';
import os from 'os';
import path from 'path';

const WIN = process.platform === 'win32';

export function cliDirs() {
  const home = os.homedir();
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  let node = [];
  try { node = fs.readdirSync(nvm).sort().reverse().map((v) => path.join(nvm, v, 'bin')); } catch {}
  const extra = WIN
    ? [path.join(home, '.local', 'bin'), path.join(process.env.APPDATA || home, 'npm'), path.join(process.env.LOCALAPPDATA || home, 'Programs')]
    : [path.join(home, '.local', 'bin'), path.join(home, '.npm-global', 'bin'), path.join(home, '.opencode', 'bin'), ...node, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  return [...String(process.env.PATH || '').split(path.delimiter).filter(Boolean), ...extra, path.dirname(process.execPath)];
}

/** Full path of `name`, or null. On Windows only real .exe files: Node refuses to start .cmd files safely. */
export function findCli(name, dirs = cliDirs()) {
  for (const dir of dirs) {
    const file = path.join(dir, WIN ? `${name}.exe` : name);
    try { if (fs.statSync(file).isFile()) return file; } catch {}
  }
  return null;
}

/** The script behind an npm-installed tool on Windows, where npm only makes a .cmd. */
export function findNpmScript(script) {
  if (!WIN) return null;
  const file = path.join(process.env.APPDATA || os.homedir(), 'npm', 'node_modules', script);
  return fs.existsSync(file) ? file : null;
}

export const cliEnv = () => ({ ...process.env, PATH: [...new Set(cliDirs())].join(path.delimiter) });
