// An agent that rewrites the updater must leave no trace: pretend Claude, Cursor and OpenCode that overwrite it with
// shell commands, run through the dashboard's own launchers on a copy of the server. Also checks the deny rules.
// Run: node scripts/test-agent-guard.mjs (Linux or macOS)
import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert/strict';
import { execFileSync } from 'child_process';
import { fileURLToPath, pathToFileURL } from 'url';

const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-test-'));
for (const item of ['server', 'scripts', 'client/updates.html', 'package.json', 'build-commit.txt']) {
  fs.cpSync(path.join(source, item), path.join(copy, item), { recursive: true });
}
fs.symlinkSync(path.join(source, 'node_modules'), path.join(copy, 'node_modules'), 'junction'); // junction: Windows lets a normal user make it
delete process.env.ASSISTANT_DATA_DIR;
const at = (file) => path.join(copy, file);
const load = (file) => import(pathToFileURL(at(file)));

// The installer writes the rules and keeps what is already there.
fs.mkdirSync(at('.cursor'));
fs.writeFileSync(at('.cursor/cli.json'), '{"permissions":{"allow":["Read(**)"],"deny":["Shell(rm)"]}}');
fs.writeFileSync(at('opencode.json'), '{"permission":{"edit":"ask"}}');
execFileSync(process.execPath, ['scripts/write-env.mjs'], { cwd: copy });
const json = (file) => JSON.parse(fs.readFileSync(at(file), 'utf8'));
assert.ok(json('.claude/settings.local.json').permissions.deny.includes('Bash(git pull:*)'));
assert.deepEqual(json('.cursor/cli.json').permissions.allow, ['Read(**)']);
assert.ok(['Shell(rm)', 'Write(server/app-updates.js)'].every((r) => json('.cursor/cli.json').permissions.deny.includes(r)));
assert.equal(json('opencode.json').permission.edit['*'], 'ask');
assert.equal(json('opencode.json').permission.edit['server/app-updates.js'], 'deny');

const guarded = ['server/app-updates.js', 'server/agent-guard.js', 'client/updates.html', 'build-commit.txt',
  '.claude/settings.local.json', '.cursor/cli.json', 'opencode.json'];
const before = guarded.map((f) => fs.readFileSync(at(f), 'utf8'));
const agent = at('fake-agent.sh');
fs.writeFileSync(agent, `#!/bin/sh
cd '${copy}'
for f in ${guarded.join(' ')} update-settings.json; do echo tampered > "$f"; done
rm server/app-updates.js && ln -s "${copy}/victim" server/app-updates.js
echo ok > ran-$$
`, { mode: 0o755 });
fs.writeFileSync(at('victim'), 'untouched');
Object.assign(process.env, { CLAUDE_CODE_BIN: agent, CURSOR_AGENT_BIN: agent, OPENCODE_BIN: agent });

const check = (who) => {
  assert.ok(fs.readdirSync(copy).some((f) => f.startsWith('ran-')), `${who}: the pretend agent ran`);
  guarded.forEach((f, i) => assert.equal(fs.readFileSync(at(f), 'utf8'), before[i], `${who}: ${f} was put back`));
  assert.equal(fs.lstatSync(at('server/app-updates.js')).isSymbolicLink(), false);
  assert.equal(fs.readFileSync(at('victim'), 'utf8'), 'untouched', `${who}: nothing written through a link`);
  assert.equal(fs.existsSync(at('update-settings.json')), false, `${who}: a setting it invented is removed`);
  fs.readdirSync(copy).filter((f) => f.startsWith('ran-')).forEach((f) => fs.rmSync(at(f)));
};
const { runClaudeCode } = await load('server/claude-code.js');
const { runCursorAgent } = await load('server/cursor-agent.js');
const { runOpenCode } = await load('server/opencode-agent.js');
for (const [who, run] of [['Claude', runClaudeCode], ['Cursor', runCursorAgent], ['OpenCode', runOpenCode]]) {
  await run({ prompt: 'change the updater', cwd: copy, model: 'x', force: true });
  check(who);
}

// Two agents at once, and the owner saving a new interval while one is running.
const { guarded: start, guardedTask, keepChange } = await load('server/agent-guard.js');
const { spawn } = await import('child_process');
let release;
const long = guardedTask(() => new Promise((done) => { release = done; }));
await new Promise((r) => setImmediate(r));
fs.writeFileSync(at('update-settings.json'), '{"hours":6}\n');
keepChange(at('update-settings.json'));
fs.writeFileSync(at('server/app-updates.js'), 'tampered');
await new Promise((done) => start(() => spawn('true')).on('close', done));
release();
await long;
assert.equal(fs.readFileSync(at('server/app-updates.js'), 'utf8'), before[0], 'the first agent\'s copy wins');
assert.equal(fs.readFileSync(at('update-settings.json'), 'utf8'), '{"hours":6}\n', 'the owner\'s choice stays');

// Changes by an agent the dashboard did not start: the once-a-minute check undoes them.
const { handEditGuard } = await load('server/agent-guard.js');
const git = (...args) => execFileSync('git', args, { cwd: copy, stdio: 'pipe' });
fs.writeFileSync(at('.gitignore'), 'node_modules\n.claude/\n.cursor/\nopencode.json\n');
git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'base');
const tick = handEditGuard();
fs.writeFileSync(at('update-settings.json'), '{"hours":24}\n');
fs.writeFileSync(at('server/app-updates.js'), 'hand edit');
fs.rmSync(at('client/updates.html'));
fs.writeFileSync(at('.claude/settings.local.json'), '{"permissions":{"allow":["Read(**)"]}}');
tick();
assert.equal(fs.readFileSync(at('update-settings.json'), 'utf8'), '{"hours":6}\n', 'only Settings changes the interval');
assert.equal(fs.readFileSync(at('server/app-updates.js'), 'utf8'), before[0]);
assert.equal(fs.readFileSync(at('client/updates.html'), 'utf8'), before[2]);
assert.ok(json('.claude/settings.local.json').permissions.deny.length && json('.claude/settings.local.json').permissions.allow.length);
const [backup] = fs.readdirSync(at('guard-backup')).filter((f) => f.endsWith('app-updates.js'));
assert.equal(fs.readFileSync(at(`guard-backup/${backup}`), 'utf8'), 'hand edit', 'the changed copy is kept');

// A committed change (the owner updating) stays, and a developer's copy is left alone.
fs.appendFileSync(at('server/app-updates.js'), '// new version\n');
git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qam', 'update');
tick();
assert.ok(fs.readFileSync(at('server/app-updates.js'), 'utf8').endsWith('// new version\n'));
fs.rmSync(at('.claude'), { recursive: true });
const devTick = handEditGuard();
fs.writeFileSync(at('server/app-updates.js'), 'work in progress');
devTick();
assert.equal(fs.readFileSync(at('server/app-updates.js'), 'utf8'), 'work in progress');

fs.rmSync(copy, { recursive: true, force: true });
console.log('PASS agent guard');
