// How a project is started, tested and built, worked out from its files. Also its packages.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IS_WINDOWS as WIN } from '../platform.js';
import { commandOf, hasTool, which } from './tools.js';

const STATIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'static.js');
const VENV = WIN ? '.venv\\Scripts\\python.exe' : '.venv/bin/python';
/** One argument for cmd.exe or sh. */
export const quote = (s) => (/^[\w@%+=:,./\\^~-]+$/.test(s) && !(WIN && /[%^]/.test(s)) ? s : WIN ? `"${s.replace(/"/g, '')}"` : `'${s.replace(/'/g, `'\\''`)}'`);
const read = (root, file) => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
const has = (root, file) => fs.existsSync(path.join(root, file));
const json = (text) => { try { return JSON.parse(text) || {}; } catch { return {}; } };

/** npm, or the one the project was made with if it is here. */
function manager(root) {
  for (const [file, cmd] of [['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['bun.lockb', 'bun']]) if (has(root, file) && which(cmd)) return cmd;
  return which('npm') || !which('bun') ? 'npm' : 'bun';
}
const nodeDeps = (p) => ({ ...p.dependencies, ...p.devDependencies });
const nodeReady = (root, p) => Object.keys(nodeDeps(p)).every((n) => has(root, `node_modules/${n}`));

/**
 * { kind, lang, manager, tools, web, main: { label, command }, tasks: [{ id, name, command }], install, ready }
 * `$PORT` in a command is filled in when it starts. `install` gets the packages; `ready` = they are there.
 */
export function detect(root, custom = '') {
  const found = { kind: '', lang: '', manager: null, tools: [], web: false, main: null, tasks: [], install: null, ready: true };
  const task = (id, name, command) => found.tasks.push({ id, name, command });
  const main = (command, web = false) => { found.main = { command }; found.web = web; };
  let names;
  try { names = fs.readdirSync(root); } catch { return found; }

  if (names.includes('package.json')) {
    const p = json(read(root, 'package.json')), scripts = p.scripts || {}, deps = nodeDeps(p), pm = manager(root);
    const bun = names.includes('bunfig.toml') || /^bun\b/.test(scripts.dev || scripts.start || '');
    Object.assign(found, { kind: 'node', manager: 'npm', lang: has(root, 'tsconfig.json') || deps.typescript ? 'typescript' : 'javascript', tools: bun ? ['bun'] : ['node'] });
    const cmd = bun ? 'bun' : pm;
    found.install = `${cmd} install`;
    found.ready = nodeReady(root, p);
    const name = ['dev', 'start', 'serve', 'watch'].find((s) => scripts[s]) || (scripts.build ? 'build' : '');
    found.web = ['vite', 'next', 'astro', 'nuxt', 'express', 'hono', '@hono/node-server', 'fastify', 'koa', '@sveltejs/kit', 'react-scripts', 'parcel', 'webpack-dev-server', 'elysia', '@nestjs/core', '@angular/core', '@remix-run/dev'].some((d) => deps[d]);
    if (name) {
      // These pick a port of their own and would land on one that another program has.
      const flag = /^(?:\S+=\S+ )*(?:bunx )?(?:vite(?: dev| serve)?|astro dev|next dev|nuxt dev|ng serve)(?: |$)/.test(scripts[name]) && !/--port|-p /.test(scripts[name]) ? ` ${pm === 'npm' && !bun ? '-- ' : ''}--port $PORT` : '';
      main(`${cmd} run ${name}${flag}`, found.web);
    } else {
      const file = [p.main, 'index.js', 'index.mjs', 'main.js', 'server.js', 'app.js', 'src/index.js', 'index.ts', 'src/index.ts'].find((f) => f && has(root, f));
      if (file) main(`${bun ? 'bun' : 'node'} ${quote(file)}`, found.web);
    }
    for (const s of Object.keys(scripts)) if (!/^(pre|post)[a-z]/.test(s) || scripts[s.replace(/^(pre|post)/, '')] === undefined) task(`npm-${s}`, s, `${cmd} run ${quote(s)}`);
  } else if (names.includes('deno.json') || names.includes('deno.jsonc')) {
    const tasks = json(read(root, 'deno.json').replace(/^\s*\/\/.*$/gm, '')).tasks || {};
    Object.assign(found, { kind: 'deno', lang: 'typescript', tools: ['deno'] });
    const name = ['dev', 'start'].find((t) => tasks[t]);
    if (name) main(`deno task ${name}`, /serve|--allow-net|--watch/.test(JSON.stringify(tasks[name])));
    else if (has(root, 'main.ts')) main('deno run -A main.ts');
    for (const t of Object.keys(tasks)) task(`deno-${t}`, t, `deno task ${quote(t)}`);
  } else if (['requirements.txt', 'pyproject.toml', 'main.py', 'app.py', 'manage.py'].some((f) => names.includes(f))) {
    const list = read(root, 'requirements.txt'), base = commandOf('python') || (WIN ? 'python' : 'python3');
    Object.assign(found, { kind: 'python', manager: 'pip', lang: 'python', tools: ['python'] });
    const venv = has(root, VENV) ? '' : `${base} -m venv .venv`;
    const pip = names.includes('requirements.txt') ? `${VENV} -m pip install -r requirements.txt && ${VENV} -c "import shutil; shutil.copy('requirements.txt', '.venv/installed.txt')"` : names.includes('pyproject.toml') && /\[project\]/.test(read(root, 'pyproject.toml')) && /\[build-system\]/.test(read(root, 'pyproject.toml')) ? `${VENV} -m pip install -e .` : '';
    found.install = [venv, pip].filter(Boolean).join(' && ') || null;
    found.ready = !venv && (!list.trim() || read(root, '.venv/installed.txt') === list);
    const app = read(root, 'app.py'), first = read(root, 'main.py'), at = (lib) => new RegExp(`^\\s*(?:import|from)\\s+${lib}\\b`, 'm');
    const api = [['main', first], ['app', app]].find(([, text]) => at('fastapi').test(text));
    if (names.includes('manage.py')) main(`${VENV} manage.py runserver $PORT`, true);
    else if (api) main(`${VENV} -m uvicorn ${api[0]}:app --reload --port $PORT`, true);
    else if (at('streamlit').test(app)) main(`${VENV} -m streamlit run app.py --server.port $PORT --server.headless true`, true);
    else if (at('flask').test(app)) main(`${VENV} -m flask --app app run --debug --port $PORT`, true);
    else {
      const file = ['main.py', 'app.py', 'bot.py', 'run.py'].find((f) => names.includes(f)) || names.find((f) => f.endsWith('.py'));
      if (file) main(`${VENV} -u ${quote(file)}`);
    }
    if (names.includes('tests') || names.some((f) => /^test_.*\.py$/.test(f))) task('test', 'test', /pytest/.test(list) ? `${VENV} -m pytest` : `${VENV} -m unittest`);
  } else if (names.includes('go.mod')) {
    Object.assign(found, { kind: 'go', manager: 'go', lang: 'go', tools: ['go'], install: 'go mod download', web: names.some((f) => f.endsWith('.go') && /net\/http"|gin-gonic|labstack\/echo|gofiber/.test(read(root, f))) });
    main('go run .', found.web);
    task('build', 'build', 'go build ./...'); task('test', 'test', 'go test ./...'); task('vet', 'check', 'go vet ./...');
  } else if (names.includes('Cargo.toml')) {
    Object.assign(found, { kind: 'rust', manager: 'cargo', lang: 'rust', tools: ['rust'], web: /^(axum|actix-web|rocket|warp|hyper)\b/m.test(read(root, 'Cargo.toml')) });
    main('cargo run', found.web);
    task('build', 'build', 'cargo build --release'); task('test', 'test', 'cargo test'); task('check', 'check', 'cargo check');
  } else if (names.some((f) => /\.(csproj|fsproj|sln)$/.test(f))) {
    Object.assign(found, { kind: 'dotnet', manager: 'nuget', lang: 'csharp', tools: ['dotnet'], web: names.some((f) => f.endsWith('proj') && /Sdk\.Web/.test(read(root, f))) });
    main(found.web ? 'dotnet run --urls http://localhost:$PORT' : 'dotnet run', found.web);
    task('build', 'build', 'dotnet build'); task('test', 'test', 'dotnet test');
  } else if (names.includes('Gemfile') || names.includes('main.rb')) {
    const gems = names.includes('Gemfile'), file = ['main.rb', 'app.rb'].find((f) => names.includes(f)) || 'main.rb';
    Object.assign(found, { kind: 'ruby', manager: gems ? 'bundler' : null, lang: 'ruby', tools: ['ruby'], install: gems ? 'bundle config set --local path vendor/bundle && bundle install' : null, ready: !gems || has(root, 'vendor/bundle'), web: /sinatra|rails|rack/.test(read(root, 'Gemfile')) });
    main(`${gems ? 'bundle exec ' : ''}ruby ${file}`, found.web);
  } else if (names.includes('composer.json') || names.includes('index.php')) {
    const pub = has(root, 'public/index.php') ? ' -t public' : '', libs = names.includes('composer.json') && /"require/.test(read(root, 'composer.json'));
    Object.assign(found, { kind: 'php', manager: libs ? 'composer' : null, lang: 'php', tools: ['php'], install: libs ? 'composer install' : null, ready: !libs || has(root, 'vendor') });
    main(`php -S localhost:$PORT${pub}`, true);
  } else if (names.includes('gleam.toml')) {
    Object.assign(found, { kind: 'gleam', lang: 'gleam', tools: ['gleam'] }); main('gleam run'); task('test', 'test', 'gleam test');
  } else if (names.includes('pubspec.yaml')) {
    Object.assign(found, { kind: 'dart', lang: 'dart', tools: ['dart'] }); main('dart run');
  } else {
    const out = WIN ? '.build\\main.exe' : '.build/main', mk = WIN ? '(if not exist .build mkdir .build)' : 'mkdir -p .build', cc = commandOf('cc') || 'cc';
    const cxx = which('c++') ? 'c++' : which('g++') ? 'g++' : 'clang++', lib = WIN ? '' : ' -lm';
    const files = (re) => names.filter((f) => re.test(f)).map(quote).join(' ');
    const ways = {
      'main.c': ['c', ['cc'], () => `${mk} && ${cc} -g -Wall ${files(/\.c$/)} -o ${out}${lib} && ${out}`],
      'main.cpp': ['cpp', ['cc'], () => `${mk} && ${cxx} -std=c++20 -g -Wall ${files(/\.(cpp|cc|cxx)$/)} -o ${out} && ${out}`],
      'Main.java': ['java', ['java'], () => 'java Main.java'],
      'main.lua': ['lua', ['lua'], () => `${commandOf('lua') || 'lua'} main.lua`],
      'main.zig': ['zig', ['zig'], () => 'zig run main.zig'],
      'main.kt': ['kotlin', ['kotlin', 'java'], () => `${mk} && kotlinc main.kt -include-runtime -d .build/main.jar && java -jar .build/main.jar`],
      'main.scala': ['scala', ['scala', 'java'], () => 'scala run main.scala'],
      'main.sh': ['shell', [], () => 'bash main.sh'],
      'main.ts': ['typescript', ['node'], () => 'node main.ts'],
      'main.js': ['javascript', ['node'], () => 'node main.js'],
      'index.js': ['javascript', ['node'], () => 'node index.js'],
      'main.jl': ['julia', ['julia'], () => 'julia main.jl'],
      'main.nim': ['nim', ['nim'], () => `${mk} && nim c -r --hints:off -o:${out} main.nim`],
      'main.cr': ['crystal', ['crystal'], () => 'crystal run main.cr'],
      'main.pl': ['perl', ['perl'], () => 'perl main.pl'],
      'main.dart': ['dart', ['dart'], () => 'dart run main.dart'],
      'build.zig': ['zig', ['zig'], () => 'zig build run'],
    };
    // A page with a script beside it is a site, not a Node.js program.
    const pick = names.includes('index.html') ? null : Object.keys(ways).find((f) => names.includes(f));
    if (pick) { const [lang, tools, command] = ways[pick]; Object.assign(found, { kind: 'single', lang, tools }); main(command()); }
    else if (names.includes('index.html')) { Object.assign(found, { kind: 'static', lang: 'html' }); main(`${quote(process.execPath)} ${quote(STATIC)} . $PORT`, true); }
  }
  if (names.includes('Makefile') && !WIN) for (const [, t] of read(root, 'Makefile').matchAll(/^([a-zA-Z][\w-]*):(?!=)/gm)) task(`make-${t}`, `make ${t}`, `make ${t}`);
  if (custom) found.main = { command: custom, custom: true };
  found.missing = found.tools.filter((t) => !hasTool(t));
  return found;
}

// ── Packages ─────────────────────────────────────────────────────────────────
const NAME = /^@?[a-zA-Z0-9][\w./~-]*(?:\[[\w,-]+\])?(?:(?:@|==|>=|<=|~=|\^)[\w.*^~-]+)?$/;
export const validPackage = (n) => typeof n === 'string' && n.length < 200 && NAME.test(n) && !n.includes('..');

export function packages(root, found = detect(root)) {
  const item = (name, version = '', dev = false) => ({ name, version, dev });
  const lines = (file) => read(root, file).split('\n');
  const of = {
    npm: () => { const p = json(read(root, 'package.json')); return [...Object.entries(p.dependencies || {}).map(([n, v]) => item(n, v)), ...Object.entries(p.devDependencies || {}).map(([n, v]) => item(n, v, true))]; },
    pip: () => lines('requirements.txt').map((l) => /^([\w.-]+(?:\[[\w,-]+\])?)\s*([=<>~!].*?)?\s*(?:#.*)?$/.exec(l.trim())).filter(Boolean).map((m) => item(m[1], m[2] || '')),
    go: () => lines('go.mod').map((l) => /^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/\S+)\s+(v\S+)(.*)/.exec(l)).filter((m) => m && !/indirect/.test(m[3])).map((m) => item(m[1], m[2])),
    cargo: () => { let on = false, dev = false; const list = []; for (const l of lines('Cargo.toml')) { const head = /^\[(.+)\]/.exec(l); if (head) { on = /^(dev-)?dependencies$/.test(head[1]); dev = head[1].startsWith('dev'); continue; } const m = on && /^([\w-]+)\s*=\s*(?:"([^"]+)"|\{.*?version\s*=\s*"([^"]+)")?/.exec(l); if (m) list.push(item(m[1], m[2] || m[3] || '', dev)); } return list; },
    bundler: () => lines('Gemfile').map((l) => /^\s*gem\s+["']([^"']+)["'](?:\s*,\s*["']([^"']+)["'])?/.exec(l)).filter(Boolean).map((m) => item(m[1], m[2] || '')),
    composer: () => Object.entries(json(read(root, 'composer.json')).require || {}).filter(([n]) => n.includes('/')).map(([n, v]) => item(n, v)),
    nuget: () => fs.readdirSync(root).filter((f) => f.endsWith('proj')).flatMap((f) => [...read(root, f).matchAll(/<PackageReference Include="([^"]+)"(?: Version="([^"]+)")?/g)].map((m) => item(m[1], m[2] || ''))),
  }[found.manager];
  const at = (name) => ({ npm: () => json(read(root, `node_modules/${name}/package.json`)).version }[found.manager]?.() || '');
  return { manager: found.manager, ready: found.ready, items: of ? of().map((p) => ({ ...p, installed: at(p.name) })) : [] };
}

/** The command that adds or takes out packages, or null. Names must have passed validPackage. */
export function packageCommand(root, action, names, { dev = false } = {}, found = detect(root)) {
  const list = names.map(quote).join(' '), add = action === 'add', npm = found.install?.split(' ')[0] || 'npm';
  switch (found.manager) {
    case 'npm': return add ? `${npm} ${npm === 'npm' ? 'install' : 'add'} ${dev ? '-D ' : ''}${list}` : `${npm} ${npm === 'npm' ? 'uninstall' : 'remove'} ${list}`;
    case 'go': return add ? `go get ${list}` : `go get ${names.map((n) => quote(`${n}@none`)).join(' ')} && go mod tidy`;
    case 'cargo': return `cargo ${add ? 'add' : 'remove'} ${dev ? '--dev ' : ''}${list}`;
    case 'bundler': return `bundle ${add ? 'add' : 'remove'} ${list}`;
    case 'composer': return `composer ${add ? 'require' : 'remove'} ${list}`;
    case 'nuget': return names.map((n) => `dotnet ${add ? 'add' : 'remove'} package ${quote(n)}`).join(' && ');
    default: return null;
  }
}
/** Python has no command that keeps requirements.txt up to date, so the file is changed here and then installed. */
export function changeRequirements(root, action, names) {
  const file = path.join(root, 'requirements.txt'), bare = (s) => s.split(/[[=<>~!@ ]/)[0].toLowerCase().replace(/[_.]/g, '-');
  const gone = new Set(names.map(bare)), kept = read(root, 'requirements.txt').split('\n').filter((l) => !l.trim() || l.trim().startsWith('#') || !gone.has(bare(l.trim())));
  while (kept.length && !kept.at(-1).trim()) kept.pop();
  fs.writeFileSync(file, `${[...kept, ...(action === 'add' ? names : [])].join('\n')}\n`);
}
