#!/usr/bin/env node
// Self-check for the category/session edits behind the /terminal.html menu.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
await import('../client/terminal-sessions.js');
const m = globalThis.TerminalSessionsModel;

const ui = m.normalize({ layout: [{ type: 'term', id: 'a' }, { type: 'term', id: 'b' }], order: ['a', 'b'] });
m.createGroup(ui, 'g1', 'One');
m.createGroup(ui, 'g2', 'Two');
m.place(ui, 'a', 'g1');
m.place(ui, 'b', 'g1', 'a');
assert.deepEqual(ui.groups.g1.termIds, ['b', 'a']);
assert.equal(ui.layout.some((it) => it.type === 'term'), false);
m.place(ui, 'a', 'g2');
assert.deepEqual([ui.groups.g1.termIds, ui.groups.g2.termIds], [['b'], ['a']]);
m.moveGroup(ui, 'g2', -1);
assert.deepEqual(m.sortedGroups(ui).map((g) => g.id), ['g2', 'g1']);
m.deleteGroup(ui, 'g2');
assert.ok(ui.layout.some((it) => it.type === 'term' && it.id === 'a'), 'sessions survive category delete');
m.place(ui, 'c', '', 'a');
assert.deepEqual(m.looseIds(ui, ['a', 'b', 'c']), ['c', 'a']);
assert.equal(new Set(m.ICONS).size, m.ICONS.length, 'no icon listed twice');
assert.ok(m.findIcons('game').includes('joystick'), 'icon search knows related words');
assert.deepEqual(m.findIcons('discord'), ['discord-logo']);
assert.deepEqual(m.findIcons('zzz'), []);
// Only the open menu may set `visible`: on a child it leaves invisible, tappable sessions over the terminal.
const css = readFileSync(new URL('../client/terminal-sessions.css', import.meta.url), 'utf8');
assert.deepEqual(css.match(/^.*visibility:\s*visible.*$/gm).map((l) => l.split(' {')[0]), ['#sess-menu.open']);
// An AI started by the AI in the terminal must not take over its icon.
const server = readFileSync(new URL('../server/terminal.js', import.meta.url), 'utf8');
const inspect = new Function(`${server.slice(server.indexOf('const AI_COMMS'), server.indexOf('// Cache process-tree scans'))} return inspectTree;`)();
const tree = inspect(1, new Map([[1, [{ pid: 2, comm: 'claude', state: 'S' }]], [2, [{ pid: 3, comm: 'bash', state: 'S' }]], [3, [{ pid: 4, comm: 'opencode', state: 'R' }]]]));
assert.deepEqual([tree.claude, tree.opencode, tree.busy, tree.claudePid], [true, false, true, 2]);
assert.equal(inspect(1, new Map([[1, [{ pid: 2, comm: 'opencode', state: 'S' }]]])).opencode, true);
console.log('terminal-sessions: ok');
