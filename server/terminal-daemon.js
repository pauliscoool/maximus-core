import './hide-windows.js'; // first: before anything can start a program
import * as pty from 'node-pty';
import net from 'net';
import fs from 'fs';
import os from 'os';
import path from 'path';

const termId = process.argv[2];
const cols = parseInt(process.argv[3] || '80', 10);
const rows = parseInt(process.argv[4] || '24', 10);
const shell = process.argv[5] || (process.platform === 'win32' ? (process.env.ComSpec || 'powershell.exe') : '/bin/bash');
const modeArg = process.argv[6] || '';
const useTcp = modeArg === 'tcp' || process.platform === 'win32';

if (!termId) {
  console.error('Missing termId argument');
  process.exit(1);
}

const socketPath = path.join('/tmp', `assistant-term-${termId}.sock`);
const portFile = path.join(os.tmpdir(), `assistant-term-${termId}.port`);
/** Chunk count alone is not enough — Agent/Cursor redraws are huge, so also cap bytes. */
const SCROLLBACK_CHUNK_LIMIT = 2000;
const SCROLLBACK_BYTE_LIMIT = 512 * 1024; // 512 KiB — keeps recent output, not multi‑MB context dumps
const scrollback = [];
let scrollbackBytes = 0;
let lastUsed = Date.now();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function pushScrollback(data) {
  if (!data) return;
  scrollback.push(data);
  scrollbackBytes += data.length;
  while (scrollback.length > SCROLLBACK_CHUNK_LIMIT) {
    const dropped = scrollback.shift();
    scrollbackBytes -= (dropped ? dropped.length : 0);
  }
  while (scrollbackBytes > SCROLLBACK_BYTE_LIMIT && scrollback.length > 1) {
    const dropped = scrollback.shift();
    scrollbackBytes -= (dropped ? dropped.length : 0);
  }
  if (scrollbackBytes < 0) scrollbackBytes = 0;
}

if (!useTcp) {
  try { fs.unlinkSync(socketPath); } catch {}
}
try { fs.unlinkSync(portFile); } catch {}

const cwd = process.env.MAXIMUS_TERM_CWD
  || process.env.USERPROFILE
  || process.env.HOME
  || os.homedir()
  || process.cwd();
const ptyProc = pty.spawn(shell, [], {
  name: 'xterm-256color',
  cols,
  rows,
  cwd,
  env: {
    ...process.env,
    TERM: 'xterm-256color',
    // Policy hints for tools / future wrappers (product install dir is read-only intent)
    MAXIMUS_TERM_SANDBOX: '1',
  },
});

const pid = ptyProc.pid;
const clients = new Set();

ptyProc.onData((data) => {
  pushScrollback(data);
  const payload = JSON.stringify({ type: 'output', data }) + '\n';
  for (const client of clients) {
    try { client.write(payload); } catch {}
  }
});

ptyProc.onExit(({ exitCode }) => {
  const payload = JSON.stringify({ type: 'exit', exitCode }) + '\n';
  for (const client of clients) {
    try {
      client.write(payload);
      client.end();
    } catch {}
  }
  cleanupAndExit();
});

const server = net.createServer((socket) => {
  clients.add(socket);
  lastUsed = Date.now();

  socket.write(JSON.stringify({
    type: 'init',
    pid,
    scrollback,
  }) + '\n');

  let buffer = '';
  socket.on('data', (chunk) => {
    lastUsed = Date.now();
    buffer += chunk.toString('utf8');
    let boundary = buffer.indexOf('\n');
    while (boundary !== -1) {
      const line = buffer.substring(0, boundary);
      buffer = buffer.substring(boundary + 1);
      if (line) {
        try {
          const msg = JSON.parse(line);
          if (msg.type === 'input') {
            ptyProc.write(msg.data);
          } else if (msg.type === 'resize') {
            ptyProc.resize(msg.cols, msg.rows);
          } else if (msg.type === 'kill') {
            try { ptyProc.kill(); } catch {}
            cleanupAndExit();
          }
        } catch {}
      }
      boundary = buffer.indexOf('\n');
    }
  });

  socket.on('close', () => {
    clients.delete(socket);
    lastUsed = Date.now();
  });

  socket.on('error', () => {});
});

function cleanupAndExit() {
  try { server.close(); } catch {}
  if (!useTcp) {
    try { fs.unlinkSync(socketPath); } catch {}
  }
  try { fs.unlinkSync(portFile); } catch {}
  process.exit(0);
}

if (useTcp) {
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    fs.writeFileSync(portFile, String(port), 'utf8');
  });
} else {
  server.listen(socketPath, () => {
    try { fs.chmodSync(socketPath, 0o600); } catch {}
  });
}

setInterval(() => {
  if (clients.size === 0 && (Date.now() - lastUsed) > SESSION_TTL_MS) {
    try { ptyProc.kill(); } catch {}
    cleanupAndExit();
  }
}, 60 * 60 * 1000);
