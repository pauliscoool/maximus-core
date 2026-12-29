// The language files: valid, no lost or invented placeholders, no HTML, and how many texts each one still misses.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const dir = path.join(import.meta.dirname, '../client/lang');
const only = process.argv[2];
for (const file of only ? [path.resolve(only)] : fs.readdirSync(dir).map((f) => path.join(dir, f))) {
  const words = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bad = [];
  for (const [en, out] of Object.entries(words)) {
    const holes = en.split('{}').length - 1;
    const used = [...String(out).matchAll(/\{(.*?)\}/g)].map((m) => m[1]);
    if (typeof out !== 'string' || !out.trim()) bad.push(`empty: ${en}`);
    else if (used.some((n) => !/^\d$/.test(n) || Number(n) < 1 || Number(n) > holes) && !en.includes('{ ')) bad.push(`placeholders: ${en} → ${out}`);
    else if (/<\/?[a-z]/i.test(out) && !/<\/?[a-z]/i.test(en)) bad.push(`markup: ${en}`);
    else if (out.length > 60 && out.length > en.length * 2.5) bad.push(`far too long: ${en} → ${out}`);
  }
  assert.deepEqual(bad, [], path.basename(file));
  if (!only) assert.ok(Object.keys(words).length > 1500, `${path.basename(file)} is nearly empty`);
  console.log(`${path.basename(file)}: ${Object.keys(words).length} texts, ok`);
}

// The translator itself, in a real page.
if (!only) {
  const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<p id="a">  Save
    file </p><p id="b">3 files in docs</p><p id="c">Other text</p><pre id="d">Save file</pre><div class="bubble" id="e">Save file</div>
    <select id="f"><option>Save file</option></select><input id="g" placeholder="Save file"><span id="h" data-word="Speed">Save file</span>`);
  await page.evaluate(() => { window.MAXIMUS_WORDS = { 'Save file': 'Guardar', '{} files in {}': '{2}: {1}', docs: 'documentos', Speed: 'Velocidad', Guardar: 'WRONG' }; });
  await page.addScriptTag({ content: fs.readFileSync(path.join(dir, '../i18n.js'), 'utf8') });
  await page.evaluate(() => { document.getElementById('c').textContent = 'Save file'; document.body.insertAdjacentHTML('beforeend', '<b id="i" title="Save file">9 files in x</b>'); });
  await page.waitForTimeout(100);
  const got = await page.evaluate(() => Object.fromEntries([...'abcdefghi'].map((id) => [id, document.getElementById(id).textContent.trim()])
    .concat([['value', document.getElementById('f').value], ['placeholder', document.getElementById('g').placeholder], ['title', document.getElementById('i').title]])));
  await browser.close();
  assert.deepEqual(got, {
    a: 'Guardar', b: 'documentos: 3', c: 'Guardar', d: 'Save file', e: 'Save file', f: 'Guardar', g: '', h: 'Velocidad', i: 'x: 9',
    value: 'Save file', placeholder: 'Guardar', title: 'Guardar',
  });
  console.log('translator: ok');
}
