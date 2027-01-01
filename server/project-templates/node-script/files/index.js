import { readdir, stat } from 'node:fs/promises';

// Change this first: the folder to look at. "." is this project.
const folder = process.argv[2] ?? '.';

const names = await readdir(folder);
const rows = [];

for (const name of names) {
  if (name === 'node_modules') continue;
  const info = await stat(`${folder}/${name}`);
  rows.push({ name, type: info.isDirectory() ? 'folder' : 'file', bytes: info.isFile() ? info.size : '' });
}

console.log(`What is inside "${folder}":`);
console.table(rows);
