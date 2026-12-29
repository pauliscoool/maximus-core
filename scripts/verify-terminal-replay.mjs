#!/usr/bin/env node
/**
 * Verify dashboard terminal replay/refresh/tab-switch protocol against live :47821.
 * Does NOT restart services. Run with the dashboard's Node:
 *   /home/USER/.nvm/versions/node/v25.9.0/bin/node scripts/verify-terminal-replay.mjs
 */
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import signature from 'cookie-signature';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const HOST = '127.0.0.1';
const PORT = 47821;

function loadEnv() {
  const envPath = path.join(ROOT, '.env');
  const out = {};
  try {
    for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {}
  return out;
}

function getCookie() {
  const env = loadEnv();
  const secret = env.SESSION_SECRET || 'change-me';
  const db = new Database(path.join(ROOT, 'sessions.db'), { readonly: true });
  const rows = db.prepare('SELECT sid, sess FROM sessions ORDER BY expire DESC').all();
  db.close();
  const now = Date.now();
  for (const row of rows) {
    let sess;
    try { sess = typeof row.sess === 'string' ? JSON.parse(row.sess) : row.sess; } catch { continue; }
    if (!sess?.userId && !sess?.authenticated) continue;
    const exp = sess.cookie?.expires ? Date.parse(sess.cookie.expires) : 0;
    if (exp && exp < now) continue;
    const signed = 's:' + signature.sign(row.sid, secret);
    return { cookie: 'connect.sid=' + encodeURIComponent(signed), sid: row.sid };
  }
  throw new Error('No live authenticated session cookie found');
}

async function api(cookie, pathname, method = 'GET') {
  const res = await fetch(`http://${HOST}:${PORT}${pathname}`, {
    method,
    headers: { Cookie: cookie, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`${pathname} -> ${res.status}`);
  if (method === 'DELETE') return {};
  return res.json();
}

function looksLikeTui(data) {
  return typeof data === 'string' && (
    data.includes('\x1b[?1049h') ||
    data.includes('\x1b[?2026h') ||
    data.includes('\x1b[2J') ||
    /cursor agent|agent mode|follow-up/i.test(data)
  );
}

/** Mirrors dashboard.html client helpers — keep in sync. */
function extractLastTuiFrame(buf) {
  if (!buf) return '';
  const syncClose = '\x1b[?2026l';
  const syncOpen = '\x1b[?2026h';
  const syncEnd = buf.lastIndexOf(syncClose);
  if (syncEnd >= 0) {
    const syncStart = buf.lastIndexOf(syncOpen, syncEnd);
    if (syncStart >= 0) return buf.slice(syncStart, syncEnd + syncClose.length);
  }
  let best = -1;
  const re = /\x1b\[2J[\s\S]{0,4}\x1b\[H|\x1b\[H[\s\S]{0,4}\x1b\[2J|\x1b\[2J|\x1b\[3J|\x1b\[1;1H/g;
  for (const m of buf.matchAll(re)) best = m.index;
  if (best >= 0) return buf.slice(best);
  if (buf.length > 24000) return buf.slice(-24000);
  return buf;
}

function prepareTuiReplay(frame) {
  if (!frame) return '';
  const body = extractLastTuiFrame(frame) || frame;
  const stripped = String(body).replace(/\x1b\[\?1049[hl]/g, '');
  return '\x1b[?1049h\x1b[2J\x1b[3J\x1b[H' + stripped;
}

function ensureAltScreenFrame(frame) {
  return prepareTuiReplay(frame);
}

function shouldSyncPty(cols, rows, t, lastCols, lastRows) {
  if (!cols || !rows) return false;
  if (cols !== lastCols || rows !== lastRows) return true;
  if (!t) return false;
  if (t.remoteCols && t.remoteCols !== cols) return true;
  if (t.remoteRows && t.remoteRows !== rows) return true;
  if (t.sentPtyCols && t.sentPtyCols !== cols) return true;
  if (t.sentPtyRows && t.sentPtyRows !== rows) return true;
  return false;
}

function runClientHelperTests() {
  const prompt1 = 'Add a follow-up one';
  const prompt2 = 'Add a follow-up two';
  const history =
    '\x1b[?1049h' +
    '\x1b[?2026h' + prompt1 + '\x1b[?2026l' +
    '\x1b[?2026h' + prompt2 + '\x1b[?2026l';
  const painted = prepareTuiReplay(history);
  const promptCount = (painted.match(/Add a follow-up/g) || []).length;
  if (promptCount !== 1) {
    throw new Error('prepareTuiReplay must keep a single prompt, got ' + promptCount);
  }
  if (!painted.includes('\x1b[2J') || !painted.includes('\x1b[?1049h')) {
    throw new Error('prepareTuiReplay must hard-clear alt screen');
  }
  if (painted.includes(prompt1) || !painted.includes(prompt2)) {
    throw new Error('prepareTuiReplay must use the last sync block only');
  }
  const widePane = shouldSyncPty(140, 36, { remoteCols: 80, remoteRows: 36 }, 140, 36);
  if (!widePane) {
    throw new Error('shouldSyncPty must resize when PTY is narrower than the pane');
  }
  const matched = shouldSyncPty(140, 36, { remoteCols: 140, remoteRows: 36, sentPtyCols: 140, sentPtyRows: 36 }, 140, 36);
  if (matched) {
    throw new Error('shouldSyncPty must not resize when PTY already matches');
  }
  return {
    singlePrompt: promptCount === 1,
    hardClear: painted.includes('\x1b[2J'),
    lastSyncOnly: painted.includes(prompt2) && !painted.includes(prompt1),
    ptyMismatchResizes: widePane,
    ptyMatchSkips: !matched,
  };
}

function connectTerm(cookie, termId, label) {
  const url = `ws://${HOST}:${PORT}/ws/terminal?id=${encodeURIComponent(termId)}&label=${encodeURIComponent(label || termId)}`;
  const ws = new WebSocket(url, { headers: { Cookie: cookie } });
  const events = [];
  const waiters = [];

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    events.push({ ...msg, at: Date.now() });
    for (const w of waiters.slice()) w();
  });

  function waitFor(pred, ms) {
    return new Promise((resolve, reject) => {
      const start = Date.now();
      const check = () => {
        const hit = events.find(pred);
        if (hit) {
          const idx = waiters.indexOf(check);
          if (idx >= 0) waiters.splice(idx, 1);
          clearTimeout(timer);
          resolve(hit);
          return true;
        }
        return false;
      };
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(check);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error(`timeout after ${ms}ms (${Date.now() - start}ms, ${events.length} events)`));
      }, ms);
      waiters.push(check);
      if (ws.readyState === 1 && check()) return;
      ws.once('open', () => check());
    });
  }

  const opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', (err) => reject(err));
  });

  return {
    ws,
    events,
    opened,
    waitFor,
    send(obj) {
      ws.send(JSON.stringify(obj));
    },
    close() {
      try { ws.close(); } catch {}
    },
    outputs() {
      return events.filter((e) => e.type === 'output');
    },
    replays() {
      return events.filter((e) => e.type === 'output' && e.replay);
    },
  };
}

async function probeConnectAndRefresh(cookie, termId, label) {
  const c = connectTerm(cookie, termId, label);
  const errors = [];
  await c.opened;
  c.send({ type: 'resize', cols: 120, rows: 36 });

  let connectReplay = null;
  try {
    connectReplay = await c.waitFor((e) => e.type === 'output' && e.replay, 8000);
  } catch (err) {
    // Some idle shells have little/no scrollback — not a hard fail by itself
    errors.push('connect-replay: ' + err.message);
  }

  const beforeRefresh = c.events.length;
  const refreshAt = Date.now();
  c.send({ type: 'refresh' });

  let refreshReplay = null;
  try {
    refreshReplay = await c.waitFor(
      (e) => e.type === 'output' && e.replay && e.at >= refreshAt && c.events.indexOf(e) >= beforeRefresh,
      8000,
    );
  } catch (err) {
    errors.push('refresh-replay: ' + err.message);
  }

  const result = {
    termId,
    label,
    connectReplay: !!connectReplay,
    connectReplayLen: connectReplay?.data?.length || 0,
    connectTui: looksLikeTui(connectReplay?.data),
    connectHasAlt: !!(connectReplay?.data?.includes('\x1b[?1049h')),
    refreshReplay: !!refreshReplay,
    refreshReplayLen: refreshReplay?.data?.length || 0,
    refreshTui: looksLikeTui(refreshReplay?.data),
    refreshHasAlt: !!(refreshReplay?.data?.includes('\x1b[?1049h')),
    clientWouldEnterAlt: !!(refreshReplay?.data && ensureAltScreenFrame(refreshReplay.data).includes('\x1b[?1049h')),
    errors,
  };
  c.close();
  return result;
}

async function probeTabSwitch(cookie, termId, label) {
  // First viewer (like leaving a tab connected)
  const a = connectTerm(cookie, termId, label);
  await a.opened;
  a.send({ type: 'resize', cols: 120, rows: 36 });
  try { await a.waitFor((e) => e.type === 'output', 8000); } catch {}
  // Give the session a moment, then open a second watcher (tab switch / new pane)
  await new Promise((r) => setTimeout(r, 250));

  const b = connectTerm(cookie, termId, label + '#tab');
  await b.opened;
  // Resize only — no Down Arrow, no Ctrl+C, no input
  b.send({ type: 'resize', cols: 120, rows: 36 });
  let replay = null;
  const errors = [];
  try {
    replay = await b.waitFor((e) => e.type === 'output' && e.replay, 8000);
  } catch (err) {
    errors.push('tab-switch-replay: ' + err.message);
  }
  a.close();
  b.close();
  return {
    termId,
    label,
    tabSwitchReplay: !!replay,
    tabSwitchReplayLen: replay?.data?.length || 0,
    tabSwitchTui: looksLikeTui(replay?.data),
    tabSwitchHasAlt: !!(replay?.data?.includes('\x1b[?1049h')),
    clientWouldEnterAlt: !!(replay?.data && ensureAltScreenFrame(replay.data).includes('\x1b[?1049h')),
    sentInput: false,
    errors,
  };
}

async function probeAgent(cookie) {
  const freshId = 'term_verify_' + Date.now();
  const c = connectTerm(cookie, freshId, 'Verify Agent');
  await c.opened;
  c.send({ type: 'resize', cols: 120, rows: 36 });
  await new Promise((r) => setTimeout(r, 600));
  c.send({ type: 'input', data: 'agent\r' });

  let agentTui = null;
  const errors = [];
  try {
    agentTui = await c.waitFor((e) => e.type === 'output' && looksLikeTui(e.data), 20000);
  } catch (err) {
    errors.push('agent-tui: ' + err.message);
  }
  c.close();
  await new Promise((r) => setTimeout(r, 400));

  const recon = connectTerm(cookie, freshId, 'Verify Agent');
  await recon.opened;
  recon.send({ type: 'resize', cols: 120, rows: 36 });
  let reconReplay = null;
  try {
    reconReplay = await recon.waitFor((e) => e.type === 'output' && e.replay, 8000);
  } catch (err) {
    errors.push('agent-reconnect-replay: ' + err.message);
  }
  recon.close();

  try {
    await api(cookie, '/api/terminals/' + encodeURIComponent(freshId), 'DELETE');
  } catch {}

  return {
    termId: freshId,
    agentTuiSeen: !!agentTui,
    agentTuiLen: agentTui?.data?.length || 0,
    reconnectReplay: !!reconReplay,
    reconnectTui: looksLikeTui(reconReplay?.data),
    reconnectHasAlt: !!(reconReplay?.data?.includes('\x1b[?1049h')),
    clientWouldEnterAlt: !!(reconReplay?.data && ensureAltScreenFrame(reconReplay.data).includes('\x1b[?1049h')),
    errors,
  };
}

async function main() {
  const clientHelpers = runClientHelperTests();
  const dashHtml = await fetch(`http://${HOST}:${PORT}/dashboard.html`).then((r) => r.text());
  const servedClient = {
    prepareTuiReplay: dashHtml.includes('function prepareTuiReplay'),
    shouldSyncPty: dashHtml.includes('function shouldSyncPty'),
    skipStaleReplay: dashHtml.includes('_skipReplayUntil'),
    liveFallback: dashHtml.includes('function armLiveTuiFallback'),
    noForcePaintOnRefresh: dashHtml.includes("armLiveTuiFallback(t, 'refresh'")
      && !/function refreshActiveTerminal\(\) \{[\s\S]{0,400}forcePaint:\s*true/.test(dashHtml),
  };
  if (Object.values(servedClient).some((v) => !v)) {
    throw new Error('Served dashboard.html is missing client fixes: ' + JSON.stringify(servedClient));
  }

  const { cookie } = getCookie();
  const sessions = await api(cookie, '/api/terminals');
  if (!Array.isArray(sessions) || !sessions.length) {
    throw new Error('No terminal sessions from /api/terminals');
  }

  const picks = sessions.slice(0, Math.min(4, sessions.length));
  const connectResults = [];
  for (const s of picks) {
    connectResults.push(await probeConnectAndRefresh(cookie, s.id, s.label));
  }

  const tuiPick = connectResults.find((r) => r.connectTui || r.refreshTui) || connectResults[0];
  const tabResult = await probeTabSwitch(cookie, tuiPick.termId, tuiPick.label);
  const agentResult = await probeAgent(cookie);

  const refreshOk = connectResults.filter((r) => r.refreshReplay).length;
  const tuiConnects = connectResults.filter((r) => r.connectTui || r.refreshTui);
  const allErrors = [
    ...connectResults.flatMap((r) => (r.errors || []).map((e) => ({ termId: r.termId, error: e }))),
    ...(tabResult.errors || []).map((e) => ({ termId: tabResult.termId, error: e })),
    ...(agentResult.errors || []).map((e) => ({ termId: agentResult.termId, error: e })),
  ];

  const summary = {
    sessionCount: sessions.length,
    clientHelpers,
    servedClient,
    refreshReplayOk: refreshOk,
    tuiSessionsProbed: tuiConnects.length,
    tabSwitchReplay: tabResult.tabSwitchReplay,
    tabSwitchTui: tabResult.tabSwitchTui,
    tabSwitchNoInput: tabResult.sentInput === false,
    tabSwitchClientAlt: tabResult.clientWouldEnterAlt,
    agentTuiSeen: agentResult.agentTuiSeen,
    agentReconnectTui: agentResult.reconnectTui,
    agentReconnectClientAlt: agentResult.clientWouldEnterAlt,
    errors: allErrors,
    connectResults: connectResults.map((r) => ({
      termId: r.termId,
      label: r.label,
      connectReplay: r.connectReplay,
      connectTui: r.connectTui,
      refreshReplay: r.refreshReplay,
      refreshTui: r.refreshTui,
      clientWouldEnterAlt: r.clientWouldEnterAlt,
      errors: r.errors,
    })),
    tabResult,
    agentResult,
  };

  console.log(JSON.stringify(summary, null, 2));

  const ok =
    clientHelpers.singlePrompt &&
    clientHelpers.hardClear &&
    clientHelpers.lastSyncOnly &&
    clientHelpers.ptyMismatchResizes &&
    clientHelpers.ptyMatchSkips &&
    Object.values(servedClient).every(Boolean) &&
    refreshOk >= 1 &&
    tabResult.tabSwitchReplay &&
    tabResult.sentInput === false &&
    (tabResult.tabSwitchTui || tabResult.clientWouldEnterAlt || tuiConnects.length === 0) &&
    agentResult.agentTuiSeen &&
    agentResult.reconnectReplay &&
    connectResults.every((r) => r.refreshReplay || !(r.connectTui));

  if (!ok) {
    console.error('VERIFY_FAIL');
    process.exit(1);
  }
  console.error('VERIFY_OK');
}

main().catch((err) => {
  console.error('VERIFY_FAIL', err.message || err);
  process.exit(1);
});
