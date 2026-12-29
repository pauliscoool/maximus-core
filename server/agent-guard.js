// AI agents may not change how Maximus Core checks for updates (the owner's choice, made in Settings) or who can reach it.
// Three layers: deny rules for the tools that read them; for every agent the dashboard starts, whatever it did to these
// files (shell commands included) is put back when it finishes; and while the dashboard runs, hand-made changes are put
// back every minute, whichever program made them.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { appRoot, dataDir } from './platform.js';

const CODE = ['server/private-access.js', 'server/app-updates.js', 'server/app-install.js', 'scripts/apply-update.mjs', 'client/update-banner.js', 'server/agent-guard.js', 'server/users.js', 'server/server-desktop.js', 'server/desktop-vnc.js', 'client/updates.html', 'client/update-panel.js', 'build-commit.txt'];
const GUARDED = [...CODE, '.claude/settings.local.json', '.cursor/cli.json', 'opencode.json'];
const guardedFiles = (root = appRoot(), data = dataDir()) => [...GUARDED.map((f) => path.join(root, f)), path.join(data, 'update-settings.json')];

// Claude writes absolute rule paths as //path, and C:\dir as //c/dir.
export const rulePath = (file) => '//' + file.replace(/^([A-Za-z]):/, (_, drive) => drive.toLowerCase()).replace(/\\/g, '/').replace(/^\/+/, '');

export const updateDenyRules = (root, data) => guardedFiles(root, data).map((f) => `Edit(${rulePath(f)})`);

const union = (a, b) => [...new Set([...(a || []), ...b])];
// Merges our rules into a tool's own settings file, keeping what is there.
function addRules(file, add) {
  try {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const current = text === null ? {} : JSON.parse(text);
    const next = add(current);
    if (text !== null && JSON.stringify(next) === JSON.stringify(current)) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  } catch (err) {
    console.warn(`Left ${file} as it was: ${err.message}`);
  }
}

/** Deny rules for Claude, Cursor and OpenCode run by hand in the install folder. */
export function writeRules(root = appRoot(), data = dataDir()) {
  addRules(path.join(root, '.claude/settings.local.json'), (s) => ({
    ...s, permissions: { ...s.permissions, deny: union(s.permissions?.deny, [...updateDenyRules(root, data), 'Bash(git pull:*)']) },
  }));
  addRules(path.join(root, '.cursor/cli.json'), (s) => ({
    ...s,
    permissions: {
      ...s.permissions,
      allow: s.permissions?.allow || [],
      deny: union(s.permissions?.deny, CODE.flatMap((f) => [`Write(${f})`, `Write(${path.join(root, f)})`])),
    },
  }));
  addRules(path.join(root, 'opencode.json'), (s) => {
    const edit = typeof s.permission?.edit === 'string' ? { '*': s.permission.edit } : s.permission?.edit;
    return { ...s, permission: { ...s.permission, edit: { ...edit, ...Object.fromEntries(CODE.map((f) => [f, 'deny'])) } } };
  });
}

const read = (file) => { try { return fs.readFileSync(file); } catch { return null; } };
const same = (a, b) => (a === null ? b === null : b !== null && a.equals(b));
function putBack(file, before) {
  try {
    fs.rmSync(file, { recursive: true, force: true }); // never write through a link the agent left there
    if (before !== null) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, before);
    }
    console.warn(`[agent-guard] ${file} was changed; put it back`);
  } catch (err) {
    console.warn(`[agent-guard] could not put back ${file}: ${err.message}`);
  }
}
let running = 0;
let saved = new Map();

// shortcut: an update the owner installs by hand while an agent is still running is put back too; run it again.
function remember() {
  if (!running++) saved = new Map(guardedFiles().map((f) => [f, read(f)]));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    running -= 1;
    for (const [file, before] of saved) if (!same(before, read(file))) putBack(file, before);
  };
}

/** Starts an agent process and undoes any change to the guarded files when it ends. */
export function guarded(start) {
  const putBack = remember();
  try {
    const child = start();
    child.once('close', putBack);
    return child;
  } catch (err) {
    putBack();
    throw err;
  }
}

/** The same for an agent that stays running: guards one request. */
export const guardedTask = (start) => {
  const putBack = remember();
  return Promise.resolve().then(start).finally(putBack);
};

const settingsPath = (data) => path.join(data, 'update-settings.json');
let chosen; // the interval file as the owner last left it through Settings

/** The owner changed a guarded file on purpose (through Settings): keep their change. */
export function keepChange(file) {
  if (running) saved.set(file, read(file));
  if (chosen !== undefined) chosen = read(file);
}

/**
 * For agents the dashboard did not start. Returns the check to run every minute. The interval goes back to what Settings
 * saved. In an install made by the installer from a git clone, uncommitted changes to the updater are undone too, with
 * the changed copy kept in guard-backup/ (commit on a local branch to keep a change of your own).
 */
export function handEditGuard(root = appRoot(), data = dataDir()) {
  chosen = read(settingsPath(data));
  const installed = fs.existsSync(path.join(root, '.claude/settings.local.json'));
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return () => {
    if (!same(chosen, read(settingsPath(data)))) putBack(settingsPath(data), chosen);
    if (!installed) return; // a developer's copy: leave their work alone
    writeRules(root, data);
    if (!fs.existsSync(path.join(root, '.git'))) return; // shortcut: a ZIP copy has nothing to compare with
    try {
      for (const file of git('diff', '--name-only', 'HEAD', '--', ...CODE).split('\n').filter(Boolean)) {
        const changed = read(path.join(root, file));
        if (changed !== null) {
          fs.mkdirSync(path.join(data, 'guard-backup'), { recursive: true });
          fs.writeFileSync(path.join(data, 'guard-backup', `${Date.now()}-${path.basename(file)}`), changed);
        }
        git('checkout', 'HEAD', '--', file);
        console.warn(`[agent-guard] ${file} was changed; put it back`);
      }
    } catch (err) {
      console.warn(`[agent-guard] could not check for changes: ${err.message}`);
    }
  };
}
