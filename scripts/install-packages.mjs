// Installs the packages for install.sh and install.ps1, and shows how far it is: percent, files and the one it is on.
// npm's own output goes to install.log.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

// shortcut: a fixed number, because npm does not say how many files are coming; test-install-packages.mjs fails when it is far off.
export const FILES = 20_900;

/** One line of progress that fits in the window. */
export function line({ files, file, setup, seconds, width }) {
  const percent = setup ? 99 : Math.min(98, Math.floor((files / FILES) * 98));
  const time = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  const what = setup ? `setting up ${setup}` : file || 'downloading';
  const head = `   ${String(percent).padStart(2)}%  ${files.toLocaleString('en')} files  ${time}  `;
  const room = Math.max(12, width - head.length - 1);
  return head + (what.length > room ? `…${what.slice(1 - room)}` : what);
}

async function main() {
  const root = path.resolve(import.meta.dirname, '..');
  const modules = path.join(root, 'node_modules');
  const log = fs.createWriteStream(path.join(root, 'install.log'), { flags: 'a' });
  const started = Date.now();
  const seen = new Set();
  let file = '', setup = '', shownTen = -1, done = false;

  const show = () => {
    const text = line({ files: seen.size, file, setup, seconds: Math.round((Date.now() - started) / 1000), width: process.stdout.columns || 100 });
    if (process.stdout.isTTY) return process.stdout.write(`\r${text.padEnd((process.stdout.columns || 100) - 1)}`);
    const ten = Math.floor(parseInt(text, 10) / 10); // no window to redraw: a line for every 10%
    if (ten > shownTen) { shownTen = ten; console.log(text); }
  };

  // Files of an earlier try would count as progress; npm ci deletes them anyway.
  if (fs.existsSync(modules)) {
    console.log('   Clearing the earlier packages');
    fs.rmSync(modules, { recursive: true, force: true, maxRetries: 3 });
  }

  // One string, because npm is a .cmd file on Windows and needs the shell there.
  const npm = spawn('npm ci --omit=dev --no-audit --no-fund --loglevel=info', { cwd: root, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const stream of [npm.stdout, npm.stderr]) {
    stream.on('data', (chunk) => {
      log.write(chunk);
      for (const [, name] of String(chunk).matchAll(/npm info run (\S+)@\S+ \w*install /g)) setup = name;
    });
  }
  const code = new Promise((resolve) => { npm.once('error', () => resolve(1)); npm.once('close', (c) => resolve(c ?? 1)); });
  code.then(() => { done = true; });

  while (!done) {
    try {
      for (const entry of await fs.promises.readdir(modules, { recursive: true, withFileTypes: true })) {
        if (entry.isDirectory()) continue;
        const name = path.relative(modules, path.join(entry.parentPath ?? entry.path, entry.name));
        if (!seen.has(name)) { seen.add(name); file = name; }
      }
    } catch { /* not there yet, or npm moved a folder while it was read */ }
    if (!done) show();
    await Promise.race([code, new Promise((r) => { setTimeout(r, 700); })]);
  }
  if (process.stdout.isTTY) process.stdout.write(`\r${' '.repeat((process.stdout.columns || 100) - 1)}\r`);
  const result = await code;
  if (result === 0) console.log(`   100%  Packages installed`);
  log.end(() => process.exit(result));
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(import.meta.filename)) await main();
