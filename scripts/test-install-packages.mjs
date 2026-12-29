// The progress line of the installer. Run: node scripts/test-install-packages.mjs (needs an installed node_modules)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FILES, line } from './install-packages.mjs';

const at = (o) => line({ files: 0, file: '', setup: '', seconds: 5, width: 80, ...o });
assert.match(at({}), /^ +0% .*downloading$/);
assert.match(at({ files: FILES / 2, file: 'openai/index.js', seconds: 75 }), /^ +49% .*1m 15s +openai\/index\.js$/);
assert.match(at({ files: FILES * 2 }), /^ +98% /, 'never says done before npm is');
assert.match(at({ setup: 'node-pty' }), /99% .*setting up node-pty$/);
for (const width of [60, 80, 200]) assert.ok(at({ width, file: `a/${'long/'.repeat(60)}end.js` }).length < width);

const real = fs.readdirSync(path.resolve(import.meta.dirname, '../node_modules'), { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).length;
assert.ok(Math.abs(real - FILES) / FILES < 0.1, `FILES is ${FILES}, but there are ${real}: update it in install-packages.mjs`);
console.log('install-packages: ok');
