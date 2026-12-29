// Tells the owner when Maximus Core has newer merged pull requests on GitHub. This file only checks;
// installing is app-install.js, and only when the owner presses Update now.
// How often it checks is changed from Settings and nowhere else.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { appRoot, dataDir } from './platform.js';
import { attachInstallRoutes } from './app-install.js';
import { keepChange, handEditGuard } from './agent-guard.js';
import { assertPrivate } from './private-access.js';

const REPO = 'pauliscoool/maximus-core';
export const INTERVAL_HOURS = [1, 2, 3, 4, 6, 8, 12, 24];
const DEFAULT_HOURS = 2;
const COOLDOWN_MS = 3000;

export const settingsFile = () => path.join(dataDir(), 'update-settings.json');

export function readHours() {
  try {
    const { hours } = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    return INTERVAL_HOURS.includes(hours) ? hours : DEFAULT_HOURS;
  } catch {
    return DEFAULT_HOURS;
  }
}

// A clone knows its commit from git; a downloaded ZIP or tarball has it stamped into build-commit.txt.
export function installedCommit(root = appRoot()) {
  try {
    if (fs.existsSync(path.join(root, '.git'))) {
      return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
    }
    const stamp = fs.readFileSync(path.join(root, 'build-commit.txt'), 'utf8').trim();
    return /^[0-9a-f]{40}$/.test(stamp) ? stamp : null;
  } catch {
    return null;
  }
}

export async function findUpdates(commit, fetchImpl = fetch) {
  if (!commit) throw new Error("This copy doesn't know which version it is. Download it again from GitHub.");
  const github = async (url) => {
    const res = await fetchImpl(`https://api.github.com/repos/${REPO}${url}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'maximus-core' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests from your network. Try again later.');
    if (res.status === 404) throw new Error("GitHub doesn't know the version of this copy. Run the install line from the README once: it brings this copy up to date and keeps your account, settings and data.");
    if (!res.ok) throw new Error(`GitHub answered ${res.status}. Try again later.`);
    return res.json();
  };
  const compare = await github(`/compare/${commit}...main`);
  if (!compare.ahead_by) return { behindBy: 0, updates: [] };
  // shortcut: reads 250 commits and 50 pull requests at most; page through them if releases ever pile up past that.
  const newCommits = new Set(compare.commits.map((c) => c.sha));
  const pulls = await github('/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=50');
  const updates = pulls
    .filter((p) => p.merged_at && (newCommits.has(p.head.sha) || newCommits.has(p.merge_commit_sha)))
    .sort((a, b) => b.merged_at.localeCompare(a.merged_at))
    .map((p) => ({ number: p.number, title: p.title, url: p.html_url, mergedAt: p.merged_at }));
  return { behindBy: compare.ahead_by, updates };
}

export function createChecker({ commit = installedCommit(), fetchImpl = fetch, now = Date.now } = {}) {
  let result = { checkedAt: 0, behindBy: 0, updates: [], error: null };
  let running = null;

  const status = () => {
    const hours = readHours();
    return {
      ...result,
      commit: commit ? commit.slice(0, 7) : null,
      hours,
      choices: INTERVAL_HOURS,
      nextCheckAt: result.checkedAt ? result.checkedAt + hours * 3_600_000 : null,
      cooldownMs: COOLDOWN_MS,
    };
  };

  // Asking again within the cooldown returns the last answer without calling GitHub.
  const check = () => {
    if (running) return running;
    if (result.checkedAt && now() - result.checkedAt < COOLDOWN_MS) return Promise.resolve(status());
    running = findUpdates(commit, fetchImpl)
      .then((found) => { result = { checkedAt: now(), ...found, error: null }; })
      .catch((err) => { result = { ...result, checkedAt: now(), error: err.message }; })
      .then(() => { running = null; return status(); });
    return running;
  };

  const checkIfDue = () => (now() - result.checkedAt >= readHours() * 3_600_000 ? check() : Promise.resolve(status()));

  return { status, check, checkIfDue };
}

export function attachUpdateRoutes(app) {
  const checker = createChecker();
  attachInstallRoutes(app);
  app.get('/api/app-updates', (req, res) => res.json(checker.status()));
  app.post('/api/app-updates/check', async (req, res) => res.json(await checker.check()));
  app.put('/api/app-updates/interval', (req, res) => {
    const hours = req.body?.hours;
    if (!INTERVAL_HOURS.includes(hours)) return res.status(400).json({ error: `Choose one of ${INTERVAL_HOURS.join(', ')} hours.` });
    fs.writeFileSync(settingsFile(), JSON.stringify({ hours }) + '\n', { mode: 0o600 });
    keepChange(settingsFile());
    res.json(checker.status());
  });
  // Looks once a minute whether a check is due, so a new setting takes effect without a restart.
  setTimeout(() => checker.checkIfDue(), 15_000).unref();
  const undoHandEdits = handEditGuard();
  setInterval(() => { assertPrivate(); undoHandEdits(); checker.checkIfDue(); }, 60_000).unref();
}
