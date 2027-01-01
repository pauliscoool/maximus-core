// Reads what a program printed and says in plain words what went wrong, where, and what would fix it. Nothing here runs anything.
import { pathToFileURL } from 'node:url';

// eslint-disable-next-line no-control-regex
export const plain = (text) => text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r(?!\n)/g, '\n').replace(/\r/g, '');

/** The npm package behind an import: "@a/b/c" is in "@a/b", "x/y" in "x". Null for a file of the project. */
export function npmName(from) {
  if (!from || /^[./~#$]|^node:|^@\/|^[a-z]+:|^[A-Z]:\\/i.test(from) && !/^@[a-z0-9]/i.test(from)) return null;
  const name = from.split('/').slice(0, from[0] === '@' ? 2 : 1).join('/');
  return /^(@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*$/i.test(name) ? name : null;
}
// What to install when the name in the code is another one on PyPI.
const PYPI = {
  cv2: 'opencv-python', PIL: 'pillow', yaml: 'pyyaml', bs4: 'beautifulsoup4', sklearn: 'scikit-learn', dotenv: 'python-dotenv', discord: 'discord.py', telegram: 'python-telegram-bot',
  skimage: 'scikit-image', serial: 'pyserial', Crypto: 'pycryptodome', jwt: 'pyjwt', dateutil: 'python-dateutil', git: 'gitpython', magic: 'python-magic', docx: 'python-docx', pptx: 'python-pptx',
  OpenGL: 'pyopengl', usb: 'pyusb', attr: 'attrs', MySQLdb: 'mysqlclient', psycopg2: 'psycopg2-binary', wx: 'wxpython', multipart: 'python-multipart', jose: 'python-jose', slugify: 'python-slugify',
};
const TOOL_OF = {
  node: 'node', npm: 'node', npx: 'node', pnpm: 'node', yarn: 'node', python: 'python', python3: 'python', pip: 'python', go: 'go', cargo: 'rust', rustc: 'rust', java: 'java', javac: 'java', dotnet: 'dotnet',
  ruby: 'ruby', bundle: 'ruby', gem: 'ruby', php: 'php', composer: 'php', lua: 'lua', zig: 'zig', cc: 'cc', gcc: 'cc', 'c++': 'cc', 'g++': 'cc', clang: 'cc', bun: 'bun', bunx: 'bun', deno: 'deno',
  kotlinc: 'kotlin', kotlin: 'kotlin', scala: 'scala', dart: 'dart', julia: 'julia', nim: 'nim', crystal: 'crystal', perl: 'perl', gleam: 'gleam',
};
const pkg = (names) => ({ label: `Install ${names.join(', ')}`, do: 'packages', names });
const RULES = [
  [/(?:Cannot find (?:module|package)|Could not resolve|Can't resolve|Failed to resolve import|Rollup failed to resolve import|Cannot find module or type declarations for side-effect import of) ['"]([^'"\n]+)['"]/g, ([, from], ctx) => {
    const name = npmName(from);
    if (!name) return { title: `The file ${from} is not there`, detail: 'An import points to a file that does not exist. Check its name and folder.' };
    return ctx.listed?.includes(name)
      ? { title: 'Some packages are not installed yet', detail: `${name} is on the list of this project, but not on this computer.`, fix: { label: 'Install packages', do: 'install' } }
      : { title: `The package ${name} is missing`, detail: 'The code uses it, but the project does not have it.', fix: pkg([name]) };
  }],
  [/ModuleNotFoundError: No module named '([\w.]+)'/g, ([, full]) => {
    const name = full.split('.')[0], real = PYPI[name] || name;
    return { title: `The Python package ${name} is missing`, detail: real === name ? 'The code imports it, but it is not installed.' : `It is called ${real} where Python packages come from.`, fix: pkg([real]) };
  }],
  [/[^\n]*(?:EADDRINUSE|[Aa]ddress already in use|[Pp]ort \d+ is (?:already )?in use|port is already allocated)[^\n]*/g, ([line]) => {
    if (/trying another|using available port|instead/i.test(line)) return null;
    const port = /(?::|[Pp]ort )(\d{2,5})\b/.exec(line)?.[1];
    return { title: port ? `Port ${port} is already taken` : 'The port is already taken', detail: 'Another program on this computer uses it.', fix: { label: 'Use another port', do: 'port' } };
  }],
  [/(?:\bno required module provides package|cannot find module providing package) ([\w./-]+)/g, ([, name]) => ({ title: `The Go package ${name} is missing`, fix: pkg([name]) })],
  [/go: (?:updates to go\.(?:mod|sum) needed|.*missing go\.sum entry)/g, () => ({ title: 'The package list of Go is out of date', fix: { label: 'Tidy it up', do: 'command', command: 'go mod tidy' } })],
  [/error\[E043[23]\]: (?:failed to resolve|unresolved import|cannot find)[^\n]*?(?:crate or module|unlinked crate|import) `([a-z]\w*)/g, ([, name]) => ({ title: `The crate ${name} is missing`, fix: pkg([name.replace(/_/g, '-')]) })],
  [/cannot load such file -- ([\w/-]+) \(LoadError\)/g, ([, name]) => ({ title: `The gem ${name} is missing`, fix: pkg([name.replace(/\//g, '-')]) })],
  [/(?:Could not find .* in (?:any of the sources|locally installed gems)|Run `bundle install`)/g, () => ({ title: 'Some gems are not installed yet', fix: { label: 'Install packages', do: 'install' } })],
  [/(?:^|\n)(?:[^\n]*?: )?(?:line )?(?:\d+: )?([\w+-]+): (?:command )?not found|'([\w+-]+)' is not recognized as an internal/g, ([, a, b], ctx) => {
    const name = a || b, tool = TOOL_OF[name];
    if (tool) return { title: `${ctx.toolName?.(tool) || name} is not installed`, detail: 'This project needs it to run.', fix: { label: `Install ${ctx.toolName?.(tool) || name}`, do: 'tool', tool } };
    return ctx.manager === 'npm' ? { title: `The command ${name} is missing`, detail: 'It normally comes with the packages of the project.', fix: { label: 'Install packages', do: 'install' } } : null;
  }],
  [/EACCES|[Pp]ermission denied/g, () => ({ title: 'The program was not allowed to do that', detail: 'A file or port it wants belongs to someone else. Ports under 1024 need an administrator.' })],
  [/ENOSPC: System limit for number of file watchers|No space left on device/g, ([all]) => (/watchers/.test(all)
    ? { title: 'This computer watches too many files', detail: 'Linux has a limit for that. Close another project, or raise fs.inotify.max_user_watches.' } : { title: 'The drive is full', detail: 'Free some space, then run it again.' })],
  [/JavaScript heap out of memory|MemoryError|Out of memory|OOMKilled/g, () => ({ title: 'The program ran out of memory', detail: 'It tried to hold more than it may. Look for a list or loop that never stops growing.' })],
  [/Missing script: "?([\w:-]+)/g, ([, name]) => ({ title: `package.json has no script called ${name}`, fix: { label: 'Open package.json', do: 'open', path: 'package.json' } })],
  [/error:0308010C|ERR_OSSL_EVP_UNSUPPORTED/g, () => ({ title: 'These packages are too old for this Node.js', detail: 'Update the packages of the project.', fix: { label: 'Update packages', do: 'command', command: 'npm update' } })],
  [/EBADENGINE|Unsupported engine|requires Node(?:\.js)? (?:version )?[>=v\d]/g, () => ({ title: 'A package wants another version of Node.js', fix: { label: 'Install the newest Node.js', do: 'tool', tool: 'node' } })],
];
// Lines that end an error message, e.g. "TypeError: x is not a function".
const NAMED = /^(?:Uncaught |Unhandled |\s*)?((?:[A-Z]\w*)?(?:Error|Exception)|panic|fatal error|error(?:\[E?\d+\]| TS\d+| CS\d+)?)(?: \[[\w_]+\])?: (.{3,300})$/;
const AT = [
  /File "([^"\n]+)", line (\d+)/, // Python
  /((?:[A-Za-z]:)?[^\s:()'"[\]]+\.[A-Za-z]\w{0,9}):(\d+)(?::(\d+))?/, // most compilers
  /((?:[A-Za-z]:)?[^\s:()'"[\]]+\.\w{1,6})\((\d+),(\d+)\)/, // TypeScript, C#
  / in ([^\s]+\.php)(?: on line |:)(\d+)/,
];

/** `own(path)` gives the path inside the project, or null when the file is not the user's. */
function place(line, own) {
  for (const re of AT) {
    const m = re.exec(line), file = m && own(m[1].replace(/^file:\/\//, ''));
    if (file) return { path: file, line: Number(m[2]), column: Number(m[3]) || 1 };
  }
  return null;
}

/** ctx: { own, roots, listed, manager, toolName }. At most 20, the newest last. */
export function findProblems(raw, ctx) {
  let text = plain(raw).slice(-60_000);
  for (const root of ctx.roots || []) text = text.replaceAll(`${pathToFileURL(root).href}/`, './').replaceAll(`${root}/`, './').replaceAll(`${root}\\`, './'); // a folder name may have spaces
  const lines = text.split('\n'), found = new Map();
  const starts = []; // where each line begins, to go from a match to its line
  for (let i = 0, at = 0; i < lines.length; i++) { starts.push(at); at += lines[i].length + 1; }
  const lineOf = (at) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= at) lo = mid; else hi = mid - 1; } return lo; };
  const near = (i) => {
    for (let n = 0; n < 16; n++) for (const k of n ? [i + n, i - n] : [i]) { const spot = lines[k] !== undefined && place(lines[k], ctx.own); if (spot) return spot; }
    return null;
  };
  const add = (i, problem) => {
    const spot = problem.at === null ? null : near(i), key = problem.title;
    if (!found.has(key)) found.set(key, { order: i, ...problem, ...(spot && { at: spot }) });
  };
  for (const [re, say] of RULES) for (const m of text.matchAll(re)) { const p = say(m, ctx); if (p) add(lineOf(m.index + (m[0][0] === '\n' ? 1 : 0)), p); }
  const known = new Set([...found.values()].map((p) => p.order));
  lines.forEach((line, i) => {
    const m = NAMED.exec(line) || NAMED.exec(line.replace(/^.*?\.\w+(?:\(\d+,\d+\)|:\d+(?::\d+)?): (?=(?:fatal )?error)/, ''));
    if (!m || [...known].some((k) => Math.abs(k - i) < 3)) return;
    if (/^error$/i.test(m[1]) && /^(?:could not compile|aborting due to|script .* exited|process .*did ?n.t exit)/i.test(m[2])) return;
    add(i, { title: m[2].trim(), detail: /^error$/i.test(m[1]) ? '' : m[1], error: true });
  });
  // Python's own syntax errors and everything that only a traceback names
  return [...found.values()].sort((a, b) => a.order - b.order).slice(-20).map(({ order, error, ...p }) => p);
}

/** Addresses a program says it listens on. */
export function findPorts(raw) {
  const ports = [];
  for (const m of plain(raw).matchAll(/https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})/g)) if (!ports.includes(Number(m[1]))) ports.push(Number(m[1]));
  return ports;
}
