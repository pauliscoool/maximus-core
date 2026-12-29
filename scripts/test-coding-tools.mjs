// The Codex bridge (server/codex-agent.js) with a pretend `codex`, and the tool finder. Needs no account.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mxc-'));
const events = [
  { type: 'thread.started', thread_id: 't-1' }, { type: 'turn.started' },
  { type: 'item.completed', item: { id: 'a', type: 'agent_message', text: 'Working on it.' } },
  { type: 'item.started', item: { id: 'b', type: 'command_execution', command: '/bin/bash -lc "ls -a"', exit_code: null, status: 'in_progress' } },
  { type: 'item.completed', item: { id: 'b', type: 'command_execution', command: '/bin/bash -lc "ls -a"', aggregated_output: 'x\n', exit_code: 0, status: 'completed' } },
  { type: 'item.completed', item: { id: 'c', type: 'file_change', changes: [{ path: '/p/x.txt', kind: 'add' }], status: 'failed' } },
  { type: 'item.completed', item: { id: 'd', type: 'agent_message', text: 'Done.' } },
  { type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 2 } },
];
const fake = path.join(dir, 'codex');
fs.writeFileSync(fake, `#!${process.execPath}
let p = ''; process.stdin.on('data', (d) => { p += d; }).on('end', () => {
  if (p.includes('hang')) return setInterval(() => {}, 1000);
  require('fs').writeFileSync(${JSON.stringify(path.join(dir, 'got.json'))}, JSON.stringify({ p, args: process.argv.slice(2) }));
  process.stdout.write(${JSON.stringify(events.map((e) => JSON.stringify(e)).join('\n'))});
});`, { mode: 0o755 });
process.env.CODEX_BIN = fake;
const { codexArgs, createCodexEventReducer, killCodexRun, runCodex } = await import('../server/codex-agent.js');
const { findCli } = await import('../server/cli-path.js');

try {
  assert.equal(findCli('no-such-tool-xyz'), null);
  if (process.platform !== 'win32') {
    assert.equal(findCli('codex', ['/nowhere', dir]), fake);

    const reducer = createCodexEventReducer(), out = [];
    const result = await runCodex({ prompt: '--help "$(x)"', cwd: dir, key: 1, onEvent: (e) => out.push(...reducer.push(e)) });
    assert.equal(result.ok, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'got.json'))).p, '--help "$(x)"', 'the prompt is text, never an option');
    assert.deepEqual(out.map((e) => e.kind), ['delta', 'tool_start', 'tool_end', 'tool_start', 'tool_end', 'delta', 'usage']);
    assert.equal(out[1].tool.command, 'ls -a');
    assert.equal(out[2].result.stdout, 'x\n');
    assert.equal(out[4].result.status, 'failed');
    const end = reducer.finalize();
    assert.equal(end.sessionId, 't-1');
    assert.equal(end.text, 'Working on it.\n\nDone.');

    const hung = runCodex({ prompt: 'hang', cwd: dir, key: 2 });
    setTimeout(() => killCodexRun(2), 200);
    assert.equal((await hung).cancelled, true);
  }
  const reducer = createCodexEventReducer();
  assert.equal(reducer.push({ type: 'error', message: 'no' }).length, 1);
  assert.equal(reducer.push({ type: 'turn.failed', error: { message: 'no' } }).length, 0, 'one error, shown once');

  // Only the owner's "Run everything" switch lifts the sandbox, and never in plan or ask.
  const has = (o, a) => codexArgs({ cwd: '/', ...o }).includes(a);
  assert.ok(has({ mode: 'agent' }, 'workspace-write'));
  assert.ok(has({ mode: 'agent', force: true }, '--dangerously-bypass-approvals-and-sandbox'));
  assert.ok(has({ mode: 'plan', force: true }, 'read-only') && has({ mode: 'ask', force: true }, 'read-only'));
  assert.deepEqual(codexArgs({ cwd: '/', mode: 'agent', sessionId: 's' }).slice(-3), ['resume', 's', '-']);
  console.log('coding tools: ok');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
