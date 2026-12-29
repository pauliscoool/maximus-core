// Checks the update checker against a pretend GitHub: which pull requests count as new, the 3-second wait, and
// that only the offered intervals are accepted. Run: node scripts/test-app-updates.mjs
import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert/strict';

process.env.ASSISTANT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'updates-test-'));
const { createChecker, installedCommit, readHours, settingsFile } = await import('../server/app-updates.js');

const pull = (number, sha, merged = true) => ({
  number, title: `Update ${number}`, html_url: `https://example.invalid/${number}`,
  merged_at: merged ? `2027-01-0${number}T00:00:00Z` : null, head: { sha }, merge_commit_sha: null,
});
let calls = 0;
const github = async (url) => {
  calls += 1;
  const body = url.includes('/compare/')
    ? { ahead_by: 2, commits: [{ sha: 'new-a' }, { sha: 'new-b' }] }
    : [pull(1, 'old'), pull(2, 'new-a'), pull(3, 'new-b'), pull(4, 'new-a', false)];
  return { ok: true, status: 200, json: async () => body };
};

let time = 1_000_000_000;
const checker = createChecker({ commit: 'a'.repeat(40), fetchImpl: github, now: () => time });
const first = await checker.check();
assert.deepEqual(first.updates.map((u) => u.number), [3, 2], 'only newer merged pull requests, newest first');
assert.equal(first.behindBy, 2);

await checker.check();
assert.equal(calls, 2, 'asking again straight away does not call GitHub');
time += 3000;
await checker.check();
assert.equal(calls, 4, 'after 3 seconds it does');

assert.equal(readHours(), 2, 'default is every 2 hours');
time += 2 * 3_600_000 - 1;
await checker.checkIfDue();
assert.equal(calls, 4, 'not due yet');
time += 1;
await checker.checkIfDue();
assert.equal(calls, 6, 'due after 2 hours');

fs.writeFileSync(settingsFile(), '{"hours":0.01}');
assert.equal(readHours(), 2, 'a value that is not offered is ignored');

const offline = createChecker({ commit: 'a'.repeat(40), fetchImpl: async () => ({ ok: false, status: 403 }), now: () => time });
assert.match((await offline.check()).error, /limiting/);

const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'updates-copy-'));
fs.writeFileSync(path.join(copy, 'build-commit.txt'), '$Format:%H$\n');
assert.equal(installedCommit(copy), null, 'an unstamped file is not a commit');
fs.writeFileSync(path.join(copy, 'build-commit.txt'), `${'b'.repeat(40)}\n`);
assert.equal(installedCommit(copy), 'b'.repeat(40));

const { rulePath, updateDenyRules } = await import('../server/agent-guard.js');
assert.equal(rulePath('/srv/core/server/app-updates.js'), '//srv/core/server/app-updates.js');
assert.equal(rulePath('C:\\Users\\a\\core'), '//c/Users/a/core');
const rules = updateDenyRules('/srv/core', '/srv/data');
assert.ok(rules.includes('Edit(//srv/core/server/app-updates.js)') && rules.includes('Edit(//srv/data/update-settings.json)'));

console.log('PASS update checker');
