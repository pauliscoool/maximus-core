const { app, BrowserWindow, BrowserView, ipcMain, shell, Menu, dialog, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const extractZip = require('extract-zip');

const DEFAULT_SERVER_URL = 'https://YOUR_TAILSCALE_MAGICDNS:8443';
const ALT_SERVER_URL = 'http://YOUR_LAN_IP:47821';
const DEFAULT_UPDATE_BASE = 'https://YOUR_TAILSCALE_MAGICDNS:8443';
// Product rename (Maximus Dev Dashboard → Maximus Core): keep the profile folder
// stable so existing installs keep config.json / machine-id across the upgrade.
try {
  const appDataDir = app.getPath('appData');
  const currentUserData = app.getPath('userData');
  if (!fs.existsSync(currentUserData)) {
    const legacy = [
      path.join(appDataDir, 'Maximus Dev Dashboard'),
      path.join(appDataDir, 'maximus-dev-dashboard'),
    ].find((p) => p !== currentUserData && fs.existsSync(p));
    if (legacy) app.setPath('userData', legacy);
  }
} catch {}
const TOOLBAR_HEIGHT = 40;
/** Always-on auto-update: check + install every 5 hours (cannot be disabled). */
const AUTO_UPDATE_INTERVAL_MS = 5 * 60 * 60 * 1000;
const AUTO_UPDATE_STARTUP_DELAY_MS = 12_000;
let autoUpdateBusy = false;
let autoUpdateTimer = null;


let mainWindow = null;
let toolbarView = null;
let contentView = null;
let toolbarVisible = false;
let toolbarMenuOpen = false;
let systemsMenuWindow = null;
let tray = null;
let quitting = false;

function iconPath() {
  const ico = path.join(__dirname, 'assets', 'icon.ico');
  const png = path.join(__dirname, 'assets', 'icon-512.png');
  return fs.existsSync(ico) ? ico : png;
}

function showMainWindow() {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray && !tray.isDestroyed()) return;
  const image = nativeImage.createFromPath(iconPath());
  const trayImg = image.isEmpty()
    ? nativeImage.createEmpty()
    : (image.getSize().width > 32 ? image.resize({ width: 32, height: 32 }) : image);
  tray = new Tray(trayImg);
  tray.setToolTip('Maximus Core');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show Maximus', click: () => showMainWindow() },
    {
      label: 'Quit',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]));
  tray.on('double-click', () => showMainWindow());
}

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function normalizeUrl(input) {
  let url = String(input || '').trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  // Strip accidental page paths so the system root stays the origin only.
  try {
    const u = new URL(url);
    if (/^\/(dashboard\.html|index\.html)?$/i.test(u.pathname) || u.pathname === '/') {
      u.pathname = '/';
      u.search = '';
      u.hash = '';
      url = u.origin;
    }
  } catch {
    return url.replace(/\/$/, '');
  }
  return preferTailscaleHttps(url.replace(/\/$/, ''));
}

/** Dashboard is Tailscale Serve :8443. :443 may be another service — never rewrite to that. */
function preferTailscaleHttps(url) {
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith('.ts.net')) return url;
    const port = u.port || (u.protocol === 'https:' ? '443' : '80');
    if (port === '443') return url;
    if (u.protocol === 'http:' || port === '47821') {
      u.protocol = 'https:';
      u.port = '8443';
      return u.origin;
    }
    return url;
  } catch {
    return url;
  }
}

/** Always open the system Dashboard — never land on AI Chat or a leftover path. */
function dashboardHomeUrl(serverUrl) {
  const base = normalizeUrl(serverUrl);
  if (!base) return '';
  try {
    return new URL('/dashboard.html', base).href;
  } catch {
    return `${base}/dashboard.html`;
  }
}

function defaultConfig() {
  return {
    activeSystemId: null,
    systems: [],
  };
}

function migrateConfig(parsed) {
  if (!parsed || typeof parsed !== 'object') return defaultConfig();

  // New shape
  if (Array.isArray(parsed.systems)) {
    const systems = parsed.systems
      .filter((s) => s && s.id && s.serverUrl)
      .map((s) => ({
        id: String(s.id),
        name: String(s.name || s.serverUrl).trim() || s.serverUrl,
        serverUrl: normalizeUrl(s.serverUrl),
      }));
    let activeSystemId = parsed.activeSystemId || null;
    if (activeSystemId && !systems.some((s) => s.id === activeSystemId)) {
      activeSystemId = systems[0]?.id || null;
    }
    if (!activeSystemId && systems[0]) activeSystemId = systems[0].id;
    return { activeSystemId, systems };
  }

  // Legacy single serverUrl
  if (typeof parsed.serverUrl === 'string' && parsed.serverUrl.trim()) {
    const id = 'home';
    return {
      activeSystemId: id,
      systems: [
        {
          id,
          name: 'Home Server',
          serverUrl: normalizeUrl(parsed.serverUrl),
        },
      ],
    };
  }

  return defaultConfig();
}

function readConfig() {
  try {
    const raw = fs.readFileSync(configPath(), 'utf8');
    return migrateConfig(JSON.parse(raw));
  } catch {
    return defaultConfig();
  }
}

function writeConfig(cfg) {
  const dir = path.dirname(configPath());
  fs.mkdirSync(dir, { recursive: true });
  const normalized = migrateConfig(cfg);
  fs.writeFileSync(configPath(), JSON.stringify(normalized, null, 2), 'utf8');
  return normalized;
}

function getActiveSystem(cfg = readConfig()) {
  if (!cfg.systems.length) return null;
  return cfg.systems.find((s) => s.id === cfg.activeSystemId) || cfg.systems[0] || null;
}

function getActiveServerUrl(cfg = readConfig()) {
  return getActiveSystem(cfg)?.serverUrl || null;
}

function probeUrl(targetUrl, timeoutMs = 5000) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      resolve({ ok: false, error: 'Invalid URL' });
      return;
    }

    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: '/api/health',
        method: 'GET',
        timeout: timeoutMs,
        headers: { Accept: 'application/json' },
      },
      (res) => {
        const ok = res.statusCode >= 200 && res.statusCode < 500;
        res.resume();
        resolve({ ok, status: res.statusCode });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Timed out — is Tailscale/LAN connected?' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: err.message || 'Connection failed' });
    });
    req.end();
  });
}

function getUpdateBaseUrl() {
  const active = getActiveSystem();
  if (active?.serverUrl) return active.serverUrl.replace(/\/$/, '');
  return DEFAULT_UPDATE_BASE;
}

function fetchJson(url, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      resolve({ ok: false, error: 'Invalid URL' });
      return;
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        ...httpRequestOptions(parsed, { timeoutMs }),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
      (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            resolve({ ok: false, error: `HTTP ${res.statusCode}`, status: res.statusCode });
            return;
          }
          try {
            resolve({ ok: true, data: JSON.parse(body) });
          } catch (err) {
            resolve({ ok: false, error: 'Invalid JSON' });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'Timed out' });
    });
    req.on('error', (err) => resolve({ ok: false, error: err.message || 'Failed' }));
    req.end();
  });
}

function compareSemver(a, b) {
  const pa = String(a || '0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

async function checkForUpdates() {
  const current = app.getVersion();
  const base = getUpdateBaseUrl();
  // Prefer the API, then static latest.json, then heartbeat compare
  let result = await fetchJson(`${base}/api/desktop-updates/latest?product=client&current=${encodeURIComponent(current)}`);
  let latest = result.ok ? (result.data || {}) : null;
  if (!latest?.version && !latest?.latest) {
    result = await fetchJson(`${base}/desktop-updates/latest.json`);
    if (result.ok) latest = result.data || {};
  }
  let latestVersion = latest?.version || latest?.latest || null;
  let downloadUrl = null;
  let notes = latest?.notes || '';
  let artifact = latest?.artifact || 'maximus-client-update.zip';
  let sha256 = latest?.sha256 || null;
  let source = latest?.source || 'disk';
  let newer = latestVersion ? compareSemver(latestVersion, current) > 0 : false;

  // Heartbeat is authoritative for "is there an update for MY version"
  try {
    const hb = await fetchJson(`${base}/api/desktop-updates/check?product=client&version=${encodeURIComponent(current)}`);
    if (!hb.ok) {
      // older servers: POST heartbeat
      const hbPost = await new Promise((resolve) => {
        let parsed;
        try { parsed = new URL(`${base}/api/desktop-updates/heartbeat`); }
        catch { resolve({ ok: false }); return; }
        const lib = parsed.protocol === 'https:' ? https : http;
        const body = JSON.stringify({ product: 'client', version: current, machineId: machineId() });
        const req = lib.request({
          protocol: parsed.protocol,
          hostname: parsed.hostname,
          port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
          path: `${parsed.pathname}${parsed.search}`,
          method: 'POST',
          timeout: 8000,
          headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Accept: 'application/json' },
        }, (res) => {
          let raw = '';
          res.on('data', (c) => { raw += c; });
          res.on('end', () => {
            try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(raw) }); }
            catch { resolve({ ok: false }); }
          });
        });
        req.on('error', () => resolve({ ok: false }));
        req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
        req.write(body);
        req.end();
      });
      if (hbPost.ok && hbPost.data) {
        if (hbPost.data.updateAvailable && hbPost.data.offer?.version) {
          latestVersion = hbPost.data.offer.version;
          newer = true;
          notes = hbPost.data.offer.notes || notes;
          downloadUrl = hbPost.data.offer.downloadUrl || downloadUrl;
          artifact = hbPost.data.offer.artifact || artifact;
          source = hbPost.data.offer.source || source;
        } else if (hbPost.data.latest) {
          latestVersion = hbPost.data.latest;
          newer = compareSemver(latestVersion, current) > 0;
        }
      }
    } else if (hb.data) {
      if (hb.data.updateAvailable || hb.data.newer) {
        latestVersion = hb.data.latest || hb.data.offer?.version || latestVersion;
        newer = true;
        notes = hb.data.notes || hb.data.offer?.notes || notes;
        downloadUrl = hb.data.downloadUrl || hb.data.offer?.downloadUrl || downloadUrl;
      } else if (hb.data.latest) {
        latestVersion = hb.data.latest;
        newer = compareSemver(latestVersion, current) > 0;
      }
    }
  } catch {
    /* ignore heartbeat errors — fall through */
  }

  if (!latestVersion) {
    return { ok: false, error: result?.error || 'Could not reach update server', current };
  }
  if (!downloadUrl) {
    downloadUrl = latest?.downloadUrl
      ? resolveAbsoluteDownloadUrl(latest.downloadUrl)
      : `${base}/desktop-updates/${artifact}`;
  } else {
    downloadUrl = resolveAbsoluteDownloadUrl(downloadUrl);
  }
  if (!String(downloadUrl).startsWith('http')) {
    downloadUrl = resolveAbsoluteDownloadUrl(downloadUrl);
  }
  return {
    ok: true,
    current,
    latest: latestVersion,
    newer,
    notes,
    downloadUrl,
    artifact,
    sha256,
    source,
  };
}

function resolveAbsoluteDownloadUrl(downloadUrl) {
  const raw = String(downloadUrl || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const base = getUpdateBaseUrl().replace(/\/$/, '');
  try {
    return new URL(raw, `${base}/`).href;
  } catch {
    return `${base}${raw.startsWith('/') ? raw : `/${raw}`}`;
  }
}

function httpRequestOptions(parsed, { timeoutMs = 8000 } = {}) {
  const opts = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
    timeout: timeoutMs,
  };
  if (parsed.protocol === 'https:' && (
    parsed.hostname.endsWith('.ts.net')
    || parsed.hostname.endsWith('.tailscale.net')
  )) {
    opts.rejectUnauthorized = false;
  }
  return opts;
}

function updateLog(message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  try {
    console.log('[update]', message);
    fs.appendFileSync(path.join(app.getPath('temp'), 'maximus-client-update.log'), `${line}\r\n`, 'utf8');
  } catch {}
}

function windowsPowershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const p = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try { if (fs.existsSync(p)) return p; } catch {}
  return 'powershell.exe';
}

function runPowershellCommand(command, { timeoutMs = 180000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const psExe = windowsPowershellPath();
    const child = spawn(psExe, [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden',
      '-Command',
      command,
    ], { windowsHide: true, cwd: cwd || undefined });
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) reject(err);
      else resolve();
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(new Error(`PowerShell timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    child.on('exit', (code) => {
      if (code === 0) finish();
      else finish(new Error(`PowerShell exited ${code}`));
    });
    child.on('error', (err) => finish(err));
  });
}

async function extractUpdateZip(zipPath, extractDir) {
  const zipEsc = String(zipPath).replace(/'/g, "''");
  const dirEsc = String(extractDir).replace(/'/g, "''");
  if (process.platform === 'win32') {
    try {
      updateLog('extract via Expand-Archive');
      await runPowershellCommand(
        `Expand-Archive -LiteralPath '${zipEsc}' -DestinationPath '${dirEsc}' -Force`,
        { timeoutMs: 4 * 60 * 1000 }
      );
      return;
    } catch (err) {
      updateLog(`Expand-Archive failed: ${err.message || err}`);
    }
  }
  updateLog('extract via extract-zip');
  await Promise.race([
    extractZip(zipPath, { dir: extractDir }),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error('extract-zip timed out')), 4 * 60 * 1000);
    }),
  ]);
}

function stagePayload(packageDir, payloadRoot) {
  try { fs.rmSync(payloadRoot, { recursive: true, force: true }); } catch {}
  try {
    fs.renameSync(packageDir, payloadRoot);
    if (fs.existsSync(path.join(payloadRoot, 'MaximusDevDashboard'))) return;
  } catch (err) {
    updateLog(`payload rename skipped: ${err.message || err}`);
  }
  fs.mkdirSync(payloadRoot, { recursive: true });
  copyDirContents(packageDir, payloadRoot);
}

function spawnDetachedUpdater(psExe, runnerPath, cwd) {
  return new Promise((resolve, reject) => {
    const psEsc = String(psExe).replace(/'/g, "''");
    const fileEsc = String(runnerPath).replace(/'/g, "''");
    const cwdEsc = String(cwd).replace(/'/g, "''");
    // Start-Process so the installer is not a child of Electron (Job Object
    // would kill a normal spawn() child as soon as we app.exit).
    const command = [
      'try {',
      `Start-Process -FilePath '${psEsc}' -WorkingDirectory '${cwdEsc}' -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','${fileEsc}')`,
      '} catch { exit 1 }; exit 0',
    ].join(' ');
    const child = spawn(psExe, [
      '-NoProfile',
      '-ExecutionPolicy', 'Bypass',
      '-WindowStyle', 'Hidden',
      '-Command',
      command,
    ], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      cwd,
    });
    const done = (err) => {
      if (child._updateSettled) return;
      child._updateSettled = true;
      clearTimeout(timer);
      try { child.unref(); } catch {}
      if (err) reject(err);
      else resolve(child);
    };
    const timer = setTimeout(() => done(), 4000);
    child.once('exit', (code) => {
      if (code && code !== 0) done(new Error(`Updater launcher exited ${code}`));
      else done();
    });
    child.once('error', (err) => done(err));
  });
}

function quitForUpdate() {
  quitting = true;
  try { tray?.destroy(); tray = null; } catch {}
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.removeAllListeners('close');
      try { mainWindow.hide(); } catch {}
      mainWindow.destroy();
    }
  } catch {}
  try { app.exit(0); } catch {
    try { process.exit(0); } catch {}
  }
}

function schedulePostUpdateExit(delayMs = 1800) {
  quitting = true;
  setTimeout(() => quitForUpdate(), delayMs);
}

function downloadFile(url, destPath, { timeoutMs = 10 * 60 * 1000, onProgress = null, redirectCount = 0 } = {}) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 8) {
      reject(new Error('Too many redirects'));
      return;
    }
    const absUrl = resolveAbsoluteDownloadUrl(url);
    let parsed;
    try {
      parsed = new URL(absUrl);
    } catch (e) {
      reject(new Error(e.message || 'Invalid download URL'));
      return;
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const file = fs.createWriteStream(destPath);
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      try { file.destroy(); } catch {}
      try { file.close(); } catch {}
      fs.unlink(destPath, () => {});
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const req = lib.get({
      ...httpRequestOptions(parsed, { timeoutMs }),
      path: `${parsed.pathname}${parsed.search}`,
      method: 'GET',
      headers: { Accept: '*/*' },
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        settled = true;
        try { file.destroy(); } catch {}
        try { file.close(); } catch {}
        fs.unlink(destPath, () => {});
        let nextUrl = res.headers.location;
        try {
          nextUrl = new URL(res.headers.location, absUrl).href;
        } catch {}
        downloadFile(nextUrl, destPath, { timeoutMs, onProgress, redirectCount: redirectCount + 1 })
          .then(resolve)
          .catch(reject);
        return;
      }
      if (res.statusCode !== 200) {
        fail(new Error(`Download failed HTTP ${res.statusCode}`));
        return;
      }
      const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
      let received = 0;
      let lastPct = -1;
      res.on('data', (chunk) => {
        received += chunk.length;
        if (!onProgress || !total) return;
        const pct = Math.min(99, Math.floor((received / total) * 100));
        if (pct !== lastPct && (pct === 0 || pct === 99 || pct - lastPct >= 5)) {
          lastPct = pct;
          try { onProgress(pct, received, total); } catch {}
        }
      });
      res.on('error', fail);
      file.on('error', fail);
      file.on('finish', () => {
        file.close((closeErr) => {
          if (closeErr) {
            fail(closeErr);
            return;
          }
          if (settled) return;
          settled = true;
          if (onProgress) {
            try { onProgress(100, received || total, total || received); } catch {}
          }
          resolve(destPath);
        });
      });
      res.pipe(file);
    });
    req.on('timeout', () => {
      req.destroy();
      fail(new Error('Download timed out'));
    });
    req.on('error', fail);
  });
}

function sha256FileSync(filePath) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let pos = 0;
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex');
}

function machineId() {
  try {
    const p = path.join(app.getPath('userData'), 'machine-id.txt');
    if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim();
    const id = crypto.randomBytes(16).toString('hex');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, id, 'utf8');
    return id;
  } catch {
    return 'unknown';
  }
}

async function sendUpdateHeartbeat() {
  try {
    const base = getUpdateBaseUrl();
    if (!base || base.includes('YOUR_TAILSCALE')) return;
    const body = JSON.stringify({
      product: 'client',
      version: app.getVersion(),
      machineId: machineId(),
    });
    await new Promise((resolve) => {
      let parsed;
      try { parsed = new URL(`${base}/api/desktop-updates/heartbeat`); }
      catch { resolve(); return; }
      const lib = parsed.protocol === 'https:' ? https : http;
      const req = lib.request({
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'POST',
        timeout: 6000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      }, (res) => { res.resume(); resolve(); });
      req.on('timeout', () => { req.destroy(); resolve(); });
      req.on('error', () => resolve());
      req.write(body);
      req.end();
    });
  } catch {}
}

/** Silent auto-update (always enabled). Manual checks still use dialogs. */
async function runScheduledAutoUpdate() {
  if (autoUpdateBusy || process.platform !== 'win32') return;
  autoUpdateBusy = true;
  try {
    await sendUpdateHeartbeat();
    const info = await checkForUpdates();
    if (!info?.ok || !info.newer || !info.downloadUrl) return;
    // Offer only — toolbar shows "Update"; user confirms download then apply
    notifyToolbarUpdateAvailable({ ...info, stage: preparedUpdate ? 'ready' : 'available' });
  } catch (err) {
    console.error('[auto-update]', err?.message || err);
  } finally {
    autoUpdateBusy = false;
  }
}


let updatePushReq = null;
function connectServerUpdatePush() {
  try {
    if (updatePushReq) {
      try { updatePushReq.destroy(); } catch {}
      updatePushReq = null;
    }
    const base = getUpdateBaseUrl();
    if (!base || base.includes('YOUR_TAILSCALE') || process.platform !== 'win32') return;
    const url = new URL(
      `${base}/api/desktop-updates/events?product=client&version=${encodeURIComponent(app.getVersion())}&machineId=${encodeURIComponent(machineId())}`
    );
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.get(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        headers: { Accept: 'text/event-stream' },
        timeout: 0,
      },
      (res) => {
        let buf = '';
        res.on('data', (chunk) => {
          buf += chunk.toString();
          for (;;) {
            const idx = buf.indexOf('\n\n');
            if (idx < 0) break;
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
            if (!dataLine) continue;
            try {
              const payload = JSON.parse(dataLine.slice(6));
              if (payload?.type !== 'update-available') continue;
              const dl = String(payload.downloadUrl || '').startsWith('http')
                ? payload.downloadUrl
                : `${base}${payload.downloadUrl || '/desktop-updates/maximus-client-update.zip'}`;
              if (!autoUpdateBusy) {
                (async () => {
                  try {
                    const current = app.getVersion();
                    if (payload.version && compareSemver(payload.version, current) <= 0) return;
                    notifyToolbarUpdateAvailable({
                      ok: true,
                      newer: true,
                      latest: payload.version,
                      downloadUrl: dl,
                      notes: payload.notes || '',
                      stage: preparedUpdate ? 'ready' : 'available',
                    });
                    // Do not background-extract — wait for user to press Update
                  } catch (err) {
                    console.error('[auto-update-push]', err?.message || err);
                  }
                })();
              }
            } catch {}
          }
        });
        res.on('end', () => {
          updatePushReq = null;
          setTimeout(() => connectServerUpdatePush(), 15000);
        });
      }
    );
    req.on('error', () => {
      updatePushReq = null;
      setTimeout(() => connectServerUpdatePush(), 30000);
    });
    updatePushReq = req;
  } catch {
    setTimeout(() => connectServerUpdatePush(), 30000);
  }
}

function startAlwaysOnAutoUpdate() {
  if (autoUpdateTimer) clearInterval(autoUpdateTimer);
  // Always enabled: launch check + every 5 hours
  setTimeout(() => { runScheduledAutoUpdate(); }, AUTO_UPDATE_STARTUP_DELAY_MS);
  autoUpdateTimer = setInterval(() => { runScheduledAutoUpdate(); }, AUTO_UPDATE_INTERVAL_MS);
  // Heartbeat hourly so the home server can see outdated installs and push on its 5h cycle
  setInterval(() => { sendUpdateHeartbeat(); }, 60 * 60 * 1000);
  setTimeout(() => { sendUpdateHeartbeat(); }, 5000);
  setTimeout(() => { connectServerUpdatePush(); }, 8000);
}

let preparedUpdate = null; // { version, downloadUrl, stageRoot, payloadRoot, installScript }
/** Last newer-version offer — replayed if toolbar loads/reloads after the push. */
let lastUpdateOffer = null;

function notifyToolbarUpdateAvailable(info = {}) {
  const latest = info.latest || info.version || null;
  const downloadUrl = info.downloadUrl || null;
  if (!latest && info.stage !== 'ready') return;
  const stage = info.stage || (preparedUpdate ? 'ready' : 'available');
  lastUpdateOffer = {
    ok: true,
    newer: true,
    latest,
    downloadUrl,
    notes: info.notes || '',
    stage,
  };
  if (toolbarView && !toolbarView.webContents.isDestroyed()) {
    toolbarView.webContents.send('updates:available', lastUpdateOffer);
  }
  sendUpdateState({
    stage,
    version: latest,
    downloadUrl,
  });
}

function replayToolbarUpdateOffer() {
  if (preparedUpdate?.version) {
    notifyToolbarUpdateAvailable({
      newer: true,
      latest: preparedUpdate.version,
      downloadUrl: preparedUpdate.downloadUrl,
      stage: 'ready',
    });
    return;
  }
  if (lastUpdateOffer?.latest) {
    notifyToolbarUpdateAvailable(lastUpdateOffer);
  }
}

function updateStageRoot() {
  return path.join(app.getPath('temp'), 'MaximusClientUpdate');
}

function bundledInstallScriptPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'Install-MaximusDevDashboard.ps1'),
    path.join(__dirname, 'packaging', 'Install-MaximusDevDashboard.ps1'),
    path.join(__dirname, 'Install-MaximusDevDashboard.ps1'),
  ];
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c; } catch {}
  }
  return null;
}

/** Prefer nested MaximusClientUpdate package over zip-root compat script. */
function findInstallScript(dir, depth = 0) {
  const known = [
    path.join(dir, 'MaximusClientUpdate', 'Install-MaximusDevDashboard.ps1'),
    path.join(dir, 'Install-MaximusDevDashboard.ps1'),
  ];
  for (const c of known) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  if (depth > 3) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (!e.isFile()) continue;
    if (e.name === 'Install-MaximusDevDashboard.ps1') return path.join(dir, e.name);
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    if (/^(locales|node_modules|\.git)$/i.test(e.name)) continue;
    const nested = findInstallScript(path.join(dir, e.name), depth + 1);
    if (nested) return nested;
  }
  return null;
}

/** Resolve the folder that contains Install-*.ps1 + MaximusDevDashboard/ (never bare zip root with only a compat PS1). */
function resolvePackageDir(extractDir, scriptPath) {
  const candidates = [];
  if (scriptPath) candidates.push(path.dirname(scriptPath));
  candidates.push(
    path.join(extractDir, 'MaximusClientUpdate'),
    extractDir,
  );
  for (const dir of candidates) {
    try {
      const appDir = path.join(dir, 'MaximusDevDashboard');
      if (fs.existsSync(appDir) && fs.statSync(appDir).isDirectory()) return dir;
    } catch {}
  }
  // Walk parents of the script until MaximusDevDashboard sibling appears
  let cur = scriptPath ? path.dirname(scriptPath) : null;
  for (let i = 0; cur && i < 5; i++) {
    const appDir = path.join(cur, 'MaximusDevDashboard');
    try {
      if (fs.existsSync(appDir) && fs.statSync(appDir).isDirectory()) return cur;
    } catch {}
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return null;
}

function copyDirContents(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    const from = path.join(srcDir, name);
    const to = path.join(destDir, name);
    fs.cpSync(from, to, { recursive: true, force: true });
  }
}

function sendUpdateStatus(msg) {
  if (toolbarView && !toolbarView.webContents.isDestroyed()) {
    toolbarView.webContents.send('updates:status', msg);
  }
}

function sendUpdateState(state) {
  if (toolbarView && !toolbarView.webContents.isDestroyed()) {
    toolbarView.webContents.send('updates:state', state);
  }
}

/** Step 1: download + extract full setup package (app stays open). */
async function prepareUpdateFromUrl(downloadUrl, version = '', { announceReady = true } = {}) {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Updates only apply on Windows installs' };
  }
  if (!downloadUrl) return { ok: false, error: 'Missing download URL' };

  try {
  downloadUrl = resolveAbsoluteDownloadUrl(downloadUrl);
  updateLog(`prepare start v=${version || '?'} url=${downloadUrl}`);

  const current = app.getVersion();
  let expectedSha = null;
  // Never extract when the offered version is not newer than what's installed
  if (version && compareSemver(String(version), current) <= 0) {
    preparedUpdate = null;
    sendUpdateStatus('Up to date');
    sendUpdateState({ stage: 'idle' });
    return { ok: true, upToDate: true, newer: false, current, latest: String(version), stage: 'idle' };
  }
  try {
    const info = await checkForUpdates();
    if (info?.ok && info.sha256) expectedSha = info.sha256;
    if (info?.ok && !info.newer) {
      preparedUpdate = null;
      sendUpdateStatus('Up to date');
      sendUpdateState({ stage: 'idle' });
      return {
        ok: true,
        upToDate: true,
        newer: false,
        current: info.current || current,
        latest: info.latest || current,
        stage: 'idle',
      };
    }
    if (info?.ok && info.newer && info.downloadUrl) {
      downloadUrl = resolveAbsoluteDownloadUrl(info.downloadUrl);
      version = info.latest || version;
    }
  } catch (err) {
    updateLog(`prepare checkForUpdates warn: ${err?.message || err}`);
  }

  const stageRoot = updateStageRoot();
  try { fs.rmSync(stageRoot, { recursive: true, force: true }); } catch {}
  fs.mkdirSync(stageRoot, { recursive: true });

  sendUpdateStatus('Downloading update…');
  sendUpdateState({ stage: 'downloading', version });
  const zipPath = path.join(stageRoot, 'update.zip');
  await downloadFile(downloadUrl, zipPath, {
    onProgress: (pct) => {
      sendUpdateStatus(`Downloading… ${pct}%`);
      sendUpdateState({ stage: 'downloading', version, progress: pct });
    },
  });
  updateLog(`download complete bytes=${fs.statSync(zipPath).size}`);

  // Guard: must be a real zip, not an HTML/login error page
  try {
    const fd = fs.openSync(zipPath, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
      return { ok: false, error: 'Download was not a zip (check server URL / login)' };
    }
  } catch (e) {
    return { ok: false, error: e.message || 'Download unreadable' };
  }

  if (expectedSha) {
    sendUpdateStatus('Verifying download…');
    try {
      const got = sha256FileSync(zipPath);
      if (got.toLowerCase() !== String(expectedSha).toLowerCase()) {
        return { ok: false, error: 'Download checksum mismatch — try again' };
      }
    } catch (e) {
      return { ok: false, error: e.message || 'Checksum failed' };
    }
  }

  sendUpdateStatus('Extracting…');
  sendUpdateState({ stage: 'extracting', version });
  const extractDir = path.join(stageRoot, 'extract');
  fs.mkdirSync(extractDir, { recursive: true });
  try {
    await extractUpdateZip(zipPath, extractDir);
  } catch (e) {
    updateLog(`extract FAILED: ${e.message || e}`);
    return { ok: false, error: e.message || 'Could not extract update' };
  }
  updateLog('extract complete');

  let foundScript = findInstallScript(extractDir);
  let packageDir = resolvePackageDir(extractDir, foundScript);

  if (!packageDir) {
    return { ok: false, error: 'Update package missing installer script' };
  }

  const payloadRoot = path.join(stageRoot, 'payload');
  sendUpdateStatus('Preparing install files…');
  try {
    stagePayload(packageDir, payloadRoot);
  } catch (e) {
    return { ok: false, error: `Stage copy failed: ${e.message || e}` };
  }

  const installScript = path.join(payloadRoot, 'Install-MaximusDevDashboard.ps1');
  const bundled = bundledInstallScriptPath();
  if (bundled) {
    try { fs.copyFileSync(bundled, installScript); } catch {}
  }
  if (!fs.existsSync(installScript) && foundScript && fs.existsSync(foundScript)) {
    try { fs.copyFileSync(foundScript, installScript); } catch {}
  }
  if (!fs.existsSync(installScript)) {
    return { ok: false, error: 'Staged installer script missing' };
  }
  if (!fs.existsSync(path.join(payloadRoot, 'MaximusDevDashboard'))) {
    return { ok: false, error: 'Update package missing MaximusDevDashboard app folder' };
  }

  // Persist reconnect hint so post-update launch restores the private server
  try {
    const cfg = readConfig();
    const active = getActiveSystem(cfg);
    const hint = {
      reconnect: true,
      activeSystemId: cfg.activeSystemId || active?.id || null,
      serverUrl: active?.serverUrl || null,
      preparedVersion: version || null,
      preparedAt: Date.now(),
    };
    fs.writeFileSync(path.join(app.getPath('userData'), 'post-update-reconnect.json'), JSON.stringify(hint, null, 2), 'utf8');
  } catch {}

  preparedUpdate = {
    version: version || '',
    downloadUrl,
    stageRoot,
    payloadRoot,
    installScript,
    readyAt: Date.now(),
  };

  if (announceReady) {
    sendUpdateStatus('Ready — press Install & restart');
    notifyToolbarUpdateAvailable({
      newer: true,
      latest: preparedUpdate.version,
      downloadUrl,
      stage: 'ready',
    });
  } else {
    sendUpdateStatus('Installing…');
    sendUpdateState({ stage: 'applying', version: preparedUpdate.version });
  }
  updateLog(`prepare ready v=${preparedUpdate.version}`);
  return { ok: true, ready: true, version: preparedUpdate.version, stage: 'ready' };
  } catch (err) {
    updateLog(`prepare FAILED: ${err?.stack || err}`);
    sendUpdateState({ stage: 'available', version, error: err?.message || String(err) });
    return { ok: false, error: err?.message || String(err) || 'Update prepare failed' };
  }
}

/** Step 2: close app, wipe/replace files+icon, relaunch, reconnect to saved server. */
async function applyPreparedUpdate() {
  if (process.platform !== 'win32') {
    return { ok: false, error: 'Updates only apply on Windows installs' };
  }
  if (!preparedUpdate?.installScript || !fs.existsSync(preparedUpdate.installScript)) {
    return { ok: false, error: 'No extracted update ready — press Update first' };
  }

  sendUpdateStatus('Installing & restarting…');
  sendUpdateState({ stage: 'applying', version: preparedUpdate.version });

  // Refresh reconnect hint right before quit
  try {
    const cfg = readConfig();
    const active = getActiveSystem(cfg);
    fs.writeFileSync(
      path.join(app.getPath('userData'), 'post-update-reconnect.json'),
      JSON.stringify({
        reconnect: true,
        activeSystemId: cfg.activeSystemId || active?.id || null,
        serverUrl: active?.serverUrl || null,
        preparedVersion: preparedUpdate.version || null,
        preparedAt: Date.now(),
      }, null, 2),
      'utf8'
    );
  } catch {}

  // Persist apply marker so we can diagnose failed relaunches
  try {
    fs.writeFileSync(
      path.join(app.getPath('userData'), 'update-apply-pending.json'),
      JSON.stringify({
        version: preparedUpdate.version,
        payloadRoot: preparedUpdate.payloadRoot,
        installScript: preparedUpdate.installScript,
        at: Date.now(),
      }, null, 2),
      'utf8'
    );
  } catch {}

  const stageRoot = preparedUpdate.stageRoot || updateStageRoot();
  const payloadRoot = preparedUpdate.payloadRoot;
  const parentPid = process.pid;
  fs.mkdirSync(stageRoot, { recursive: true });
  const runnerPath = path.join(stageRoot, 'run-update.ps1');
  const payloadEsc = String(payloadRoot).replace(/'/g, "''");
  const runner = [
    "$ErrorActionPreference = 'Stop'",
    "$log = Join-Path $env:TEMP 'maximus-client-update.log'",
    "function L($m){ Add-Content -LiteralPath $log -Value ('[{0}] runner: {1}' -f (Get-Date -Format o), $m) -ErrorAction SilentlyContinue }",
    "L 'runner started (apply)'",
    "L ('payload=' + '" + payloadEsc + "')",
    `$install = Join-Path '${payloadEsc}' 'Install-MaximusDevDashboard.ps1'`,
    'if (-not (Test-Path -LiteralPath $install)) { L ("missing installer: " + $install); exit 2 }',
    'try {',
    `  & $install -UpdateOnly -WaitForPid ${parentPid}`,
    "  L ('installer exit=' + $LASTEXITCODE)",
    '  exit $LASTEXITCODE',
    '} catch {',
    "  L ('runner FATAL: ' + $_.Exception.Message)",
    '  exit 1',
    '}',
  ].join('\r\n');
  fs.writeFileSync(runnerPath, runner, 'utf8');

  const psExe = windowsPowershellPath();

  quitting = true;
  try { mainWindow?.hide(); } catch {}

  let child;
  try {
    child = await spawnDetachedUpdater(psExe, runnerPath, stageRoot);
  } catch (err) {
    quitting = false;
    sendUpdateState({ stage: 'ready', version: preparedUpdate.version, error: err.message });
    return { ok: false, error: err.message || 'Could not start updater' };
  }

  if (!child) {
    quitting = false;
    sendUpdateState({ stage: 'ready', version: preparedUpdate.version });
    return { ok: false, error: 'Updater process failed to start' };
  }

  try {
    fs.writeFileSync(
      path.join(app.getPath('temp'), 'maximus-update-runner.pid'),
      String(child.pid || 'start-process'),
      'utf8'
    );
  } catch {}

  updateLog(`apply spawned updater via Start-Process pid=${child.pid || '?'} v=${preparedUpdate.version}`);
  schedulePostUpdateExit(1800);
  return { ok: true, updating: true, stage: 'applying', runnerPid: child.pid };
}

/** One-shot: download + extract + apply (what the toolbar Update button should do). */
async function downloadAndApplyUpdate(downloadUrl, version = '') {
  updateLog(`download-and-apply start v=${version || '?'} url=${downloadUrl || '(auto)'}`);
  const prep = await prepareUpdateFromUrl(downloadUrl, version, { announceReady: false });
  if (!prep?.ok) return prep;
  if (prep.upToDate || prep.newer === false) return prep;
  if (!prep.ready && !preparedUpdate) {
    return { ok: false, error: prep.error || 'Prepare did not produce an install package' };
  }
  const applied = await applyPreparedUpdate();
  updateLog(`download-and-apply done updating=${!!applied?.updating} ok=${!!applied?.ok}`);
  return applied;
}

/** Back-compat alias. */
async function installUpdateFromUrl(downloadUrl, version = '') {
  return downloadAndApplyUpdate(downloadUrl, version);
}

function consumePostUpdateReconnect() {
  try {
    const p = path.join(app.getPath('userData'), 'post-update-reconnect.json');
    if (!fs.existsSync(p)) return null;
    const hint = JSON.parse(fs.readFileSync(p, 'utf8'));
    fs.unlinkSync(p);
    return hint;
  } catch {
    return null;
  }
}


function getNavState() {
  const wc = contentView?.webContents;
  if (!wc || wc.isDestroyed()) {
    return { canGoBack: false, canGoForward: false };
  }
  return {
    canGoBack: wc.canGoBack(),
    canGoForward: wc.canGoForward(),
  };
}

function pushNavState() {
  if (!toolbarView || toolbarView.webContents.isDestroyed()) return;
  toolbarView.webContents.send('nav:state', getNavState());
}

function pushSystemsChanged() {
  const cfg = readConfig();
  const payload = {
    ...cfg,
    active: getActiveSystem(cfg),
  };
  if (toolbarView && !toolbarView.webContents.isDestroyed()) {
    toolbarView.webContents.send('systems:changed', payload);
  }
  if (contentView && !contentView.webContents.isDestroyed()) {
    contentView.webContents.send('systems:changed', payload);
  }
  if (systemsMenuWindow && !systemsMenuWindow.isDestroyed()) {
    systemsMenuWindow.webContents.send('systems:changed', payload);
  }
}

function layoutViews() {
  if (!mainWindow) return;
  const [width, height] = mainWindow.getContentSize();
  const top = toolbarVisible ? TOOLBAR_HEIGHT : 0;
  // Systems menu is a separate BrowserWindow — never expand the toolbar view
  // (old expand painted a blank black band over the top of the dashboard).
  const toolbarPaintH = toolbarVisible ? TOOLBAR_HEIGHT : 0;

  if (toolbarView) {
    if (toolbarVisible) {
      toolbarView.setBounds({ x: 0, y: 0, width, height: toolbarPaintH });
      toolbarView.setAutoResize({ width: true, height: false });
    } else {
      toolbarView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }

  if (contentView) {
    contentView.setBounds({
      x: 0,
      y: top,
      width,
      height: Math.max(0, height - top),
    });
    contentView.setAutoResize({ width: true, height: true });
    try {
      mainWindow.setTopBrowserView(contentView);
    } catch {
      // ignore
    }
  }
}

function setToolbarMenuOpen(open) {
  // Legacy no-op: systems menu is a separate BrowserWindow now.
  toolbarMenuOpen = !!open;
  return { ok: true, open: toolbarMenuOpen };
}

function closeSystemsMenuWindow() {
  toolbarMenuOpen = false;
  if (systemsMenuWindow && !systemsMenuWindow.isDestroyed()) {
    try { systemsMenuWindow.close(); } catch {}
  }
  systemsMenuWindow = null;
  return { ok: true };
}

/** Native popup so the Home Server list never paints under the dashboard BrowserView. */
function openSystemsMenuWindow(anchor = {}) {
  if (!mainWindow) return { ok: false, error: 'No window' };
  closeSystemsMenuWindow();

  const parentBounds = mainWindow.getContentBounds();
  const width = Math.min(320, Math.max(240, Number(anchor.width) || 280));
  const height = Math.min(320, Math.max(180, Number(anchor.height) || 280));
  const xOff = Number.isFinite(Number(anchor.x)) ? Number(anchor.x) : 48;
  const yOff = Number.isFinite(Number(anchor.y)) ? Number(anchor.y) : TOOLBAR_HEIGHT;
  const x = Math.round(parentBounds.x + Math.max(8, xOff));
  const y = Math.round(parentBounds.y + Math.max(TOOLBAR_HEIGHT - 4, yOff));

  systemsMenuWindow = new BrowserWindow({
    parent: mainWindow,
    modal: false,
    frame: false,
    show: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    width,
    height,
    x,
    y,
    backgroundColor: '#1a1a1a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  systemsMenuWindow.setAlwaysOnTop(true, 'pop-up-menu');
  systemsMenuWindow.loadFile(path.join(__dirname, 'systems-menu.html'));
  systemsMenuWindow.once('ready-to-show', () => {
    if (systemsMenuWindow && !systemsMenuWindow.isDestroyed()) systemsMenuWindow.show();
  });
  systemsMenuWindow.on('blur', () => {
    setTimeout(() => closeSystemsMenuWindow(), 120);
  });
  systemsMenuWindow.on('closed', () => {
    systemsMenuWindow = null;
    toolbarMenuOpen = false;
  });

  toolbarMenuOpen = true;
  return { ok: true };
}

function setToolbarVisible(visible) {
  toolbarVisible = !!visible;
  layoutViews();
  pushNavState();
  pushSystemsChanged();
}

/** Services that must leave the Maximus shell (system browser). */
function isForcedExternalUrl(url) {
  try {
    const dest = new URL(url);
    if (dest.protocol !== 'http:' && dest.protocol !== 'https:') return false;
    // Another service on Tailscale Serve :443 — never keep inside the app webview
    if (dest.searchParams.has('gatewayUrl')) return true;
    const port = dest.port || (dest.protocol === 'https:' ? '443' : '80');
    if (dest.hostname.endsWith('.ts.net') && port === '443') return true;
    return false;
  } catch {
    return false;
  }
}

function openUrlExternal(url) {
  if (!url) return;
  shell.openExternal(url).catch(() => {});
}

function isDashboardOrigin(dest, base) {
  if (dest.origin === base.origin) return true;
  if (dest.hostname !== base.hostname) return false;
  if (!dest.hostname.endsWith('.ts.net')) return false;
  const dp = dest.port || (dest.protocol === 'https:' ? '443' : '80');
  const bp = base.port || (base.protocol === 'https:' ? '443' : '80');
  if (dp === '443' || bp === '443') return false;
  return true;
}

function grantDashboardMedia(wc) {
  const session = wc.session;
  if (!session || session._maximusMediaHooked) return;
  session._maximusMediaHooked = true;
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const media = permission === 'media' || permission === 'audioCapture' || permission === 'microphone';
    if (!media) { callback(false); return; }
    try {
      const host = new URL(details?.requestingUrl || wc.getURL() || '').hostname;
      const allowed = getActiveServerUrl();
      const baseHost = allowed ? new URL(allowed).hostname : '';
      callback(host === baseHost || host.endsWith('.ts.net'));
    } catch {
      callback(false);
    }
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    if (permission !== 'media' && permission !== 'audioCapture' && permission !== 'microphone') return false;
    try {
      const host = new URL(requestingOrigin || '').hostname;
      const allowed = getActiveServerUrl();
      const baseHost = allowed ? new URL(allowed).hostname : '';
      return host === baseHost || host.endsWith('.ts.net');
    } catch {
      return false;
    }
  });
}

function attachContentHandlers(wc) {
  grantDashboardMedia(wc);
  wc.setWindowOpenHandler(({ url }) => {
    openUrlExternal(url);
    return { action: 'deny' };
  });

  wc.on('will-navigate', (event, url) => {
    // Dropping a .zip onto the BrowserView must not navigate to file://...
    if (/^file:/i.test(url)) {
      event.preventDefault();
      return;
    }
    const allowed = getActiveServerUrl() || DEFAULT_SERVER_URL;
    try {
      const dest = new URL(url);
      const base = new URL(allowed);
      if (isForcedExternalUrl(url) || !isDashboardOrigin(dest, base)) {
        event.preventDefault();
        openUrlExternal(url);
      }
    } catch {
      // allow
    }
  });

  // Extra safety: never open dropped local files as a page
  wc.on('will-redirect', (event, url) => {
    if (/^file:/i.test(url)) event.preventDefault();
  });

  const refresh = () => pushNavState();
  wc.on('did-navigate', refresh);
  wc.on('did-navigate-in-page', refresh);
  wc.on('did-frame-navigate', refresh);
  wc.on('dom-ready', refresh);
}

function recreateContentView() {
  if (!mainWindow) return;
  if (contentView) {
    try {
      mainWindow.removeBrowserView(contentView);
      contentView.webContents.destroy();
    } catch {
      // ignore
    }
  }
  contentView = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: 'persist:maximus-dashboard',
    },
  });
  mainWindow.addBrowserView(contentView);
  attachContentHandlers(contentView.webContents);

  const onNavKeys = (event, input) => {
    if (input.type !== 'keyDown') return;
    if (!(input.alt || input.meta)) return;
    if (input.key === 'ArrowLeft') {
      if (contentView?.webContents.canGoBack()) contentView.webContents.goBack();
      event.preventDefault();
    } else if (input.key === 'ArrowRight') {
      if (contentView?.webContents.canGoForward()) contentView.webContents.goForward();
      event.preventDefault();
    }
  };
  contentView.webContents.on('before-input-event', onNavKeys);
  layoutViews();
}

function loadActiveSystem() {
  const cfg = readConfig();
  const active = getActiveSystem(cfg);
  if (!active?.serverUrl) {
    setToolbarVisible(false);
    if (!contentView) recreateContentView();
    contentView.webContents.loadFile(path.join(__dirname, 'first-run.html'));
    pushSystemsChanged();
    return { ok: false, error: 'No system configured' };
  }
  if (!contentView || contentView.webContents.isDestroyed()) {
    recreateContentView();
  }
  setToolbarVisible(true);
  contentView.webContents.loadURL(dashboardHomeUrl(active.serverUrl));
  pushNavState();
  pushSystemsChanged();
  return { ok: true, system: active };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 600,
    title: 'Maximus Core',
    icon: path.join(__dirname, 'assets', 'icon-512.png'),
    backgroundColor: '#0f1115',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.loadURL('about:blank');

  toolbarView = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  try {
    toolbarView.setBackgroundColor('#00000000');
  } catch {
    // older electron
  }
  mainWindow.addBrowserView(toolbarView);
  toolbarView.webContents.loadFile(path.join(__dirname, 'toolbar.html'));
  toolbarView.webContents.on('did-finish-load', () => {
    try { replayToolbarUpdateOffer(); } catch {}
  });

  recreateContentView();
  mainWindow.on('resize', layoutViews);

  mainWindow.on('close', async (event) => {
    if (quitting) return;
    event.preventDefault();
    createTray();

    const result = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: ['Keep open in background', 'Fully quit', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      title: 'Close Maximus?',
      message: 'Keep Maximus open in the background, or fully quit?',
      detail:
        'Keep open in background — hides to the system tray so notifications keep showing as Windows toasts.\n\n' +
        'Fully quit — exits the app. Notifications will not be displayed while Maximus is fully quit.\n\n' +
        'Tip: Turn on Enable push notifications in the dashboard (terminal panel > more menu) to get toasts here.',
    });

    if (result.response === 0) {
      mainWindow.hide();
      if (tray && !tray.isDestroyed()) {
        try {
          tray.displayBalloon?.({
            title: 'Maximus still running',
            content: 'In the tray. Push notifications can still show. Fully quit from the tray menu if needed.',
          });
        } catch {}
      }
    } else if (result.response === 1) {
      quitting = true;
      app.quit();
    }
  });

  const cfg = readConfig();
  if (getActiveSystem(cfg)) {
    setToolbarVisible(true);
    contentView.webContents.loadURL(dashboardHomeUrl(getActiveSystem(cfg).serverUrl));
  } else {
    setToolbarVisible(false);
    contentView.webContents.loadFile(path.join(__dirname, 'first-run.html'));
  }
  layoutViews();
  pushSystemsChanged();
}

// Required on Windows so HTML5 notifications from the dashboard show as native toasts.
app.setAppUserModelId('dev.maximus.core');

// Tailscale Serve uses *.ts.net certs — trust them in the embedded webview.
app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
  try {
    const host = new URL(url).hostname;
    if (host.endsWith('.ts.net') || host.endsWith('.tailscale.net')) {
      event.preventDefault();
      callback(true);
      return;
    }
  } catch {}
  callback(false);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createTray();
    createWindow();

    // After an applied update, force reconnect to the saved private server
    const hint = consumePostUpdateReconnect();
    if (hint?.reconnect) {
      try {
        const cfg = readConfig();
        if (hint.activeSystemId && cfg.systems.some((s) => s.id === hint.activeSystemId)) {
          writeConfig({ ...cfg, activeSystemId: hint.activeSystemId });
        } else if (hint.serverUrl) {
          const match = cfg.systems.find((s) => s.serverUrl === normalizeUrl(hint.serverUrl));
          if (match) writeConfig({ ...cfg, activeSystemId: match.id });
        }
        setTimeout(() => loadActiveSystem(), 400);
      } catch (err) {
        console.error('[reconnect]', err?.message || err);
      }
    }

    // Always-on auto-update: check on launch + every 5 hours (toolbar shows Update)
    startAlwaysOnAutoUpdate();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });
}

app.on('window-all-closed', () => {
  // Stay alive in tray when the last window is hidden/closed without quitting
  if (quitting && process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  quitting = true;
});

ipcMain.handle('config:defaults', () => ({
  serverUrl: DEFAULT_SERVER_URL,
  altServerUrl: ALT_SERVER_URL,
  presets: [
    { name: 'Home Server (HTTPS / Tailscale)', serverUrl: DEFAULT_SERVER_URL },
    { name: 'Home Server (LAN HTTP)', serverUrl: ALT_SERVER_URL },
  ],
}));

ipcMain.handle('config:get', () => {
  const cfg = readConfig();
  const active = getActiveSystem(cfg);
  return {
    ...cfg,
    serverUrl: active?.serverUrl || null,
    active,
  };
});

ipcMain.handle('config:save', (_event, partial) => {
  // Legacy: save a single URL as Home Server / first system
  const serverUrl = normalizeUrl(partial?.serverUrl);
  if (!serverUrl) return { ok: false, error: 'Server URL is required' };
  const name = String(partial?.name || 'Home Server').trim() || 'Home Server';
  const cfg = readConfig();
  if (!cfg.systems.length) {
    const id = 'home';
    const next = writeConfig({
      activeSystemId: id,
      systems: [{ id, name, serverUrl }],
    });
    return { ok: true, config: next };
  }
  const active = getActiveSystem(cfg);
  const systems = cfg.systems.map((s) =>
    s.id === active.id ? { ...s, name: partial?.name ? name : s.name, serverUrl } : s
  );
  const next = writeConfig({ ...cfg, systems });
  return { ok: true, config: next };
});

ipcMain.handle('config:test', async (_event, url) => {
  const serverUrl = normalizeUrl(url);
  if (!serverUrl) return { ok: false, error: 'Enter a server URL first' };
  const health = await probeUrl(`${serverUrl}/api/health`);
  if (health.ok) return { ok: true, status: health.status, serverUrl };
  const root = await probeUrl(serverUrl);
  if (root.ok) return { ok: true, status: root.status, serverUrl };
  return { ok: false, error: health.error || root.error || 'Unreachable', serverUrl };
});

ipcMain.handle('systems:list', () => readConfig());

ipcMain.handle('systems:active', () => getActiveSystem());

ipcMain.handle('systems:add', (_event, system) => {
  const serverUrl = normalizeUrl(system?.serverUrl);
  const name = String(system?.name || '').trim();
  if (!serverUrl) return { ok: false, error: 'Server URL is required' };
  if (!name) return { ok: false, error: 'Name is required' };
  const cfg = readConfig();
  const id = String(system?.id || crypto.randomBytes(6).toString('hex'));
  if (cfg.systems.some((s) => s.id === id)) return { ok: false, error: 'System id already exists' };
  if (cfg.systems.some((s) => s.serverUrl === serverUrl)) {
    return { ok: false, error: 'A system with that URL already exists' };
  }
  const next = writeConfig({
    activeSystemId: cfg.activeSystemId || id,
    systems: [...cfg.systems, { id, name, serverUrl }],
  });
  pushSystemsChanged();
  return { ok: true, config: next };
});

ipcMain.handle('systems:update', (_event, system) => {
  const id = String(system?.id || '');
  const cfg = readConfig();
  const idx = cfg.systems.findIndex((s) => s.id === id);
  if (idx < 0) return { ok: false, error: 'System not found' };
  const serverUrl = normalizeUrl(system.serverUrl ?? cfg.systems[idx].serverUrl);
  const name = String(system.name ?? cfg.systems[idx].name).trim();
  if (!serverUrl) return { ok: false, error: 'Server URL is required' };
  if (!name) return { ok: false, error: 'Name is required' };
  const systems = cfg.systems.slice();
  systems[idx] = { id, name, serverUrl };
  const next = writeConfig({ ...cfg, systems });
  pushSystemsChanged();
  if (cfg.activeSystemId === id) loadActiveSystem();
  return { ok: true, config: next };
});

ipcMain.handle('systems:remove', (_event, id) => {
  const cfg = readConfig();
  const systems = cfg.systems.filter((s) => s.id !== id);
  let activeSystemId = cfg.activeSystemId;
  if (activeSystemId === id) activeSystemId = systems[0]?.id || null;
  const next = writeConfig({ activeSystemId, systems });
  pushSystemsChanged();
  if (!systems.length) {
    setToolbarVisible(false);
    recreateContentView();
    contentView.webContents.loadFile(path.join(__dirname, 'first-run.html'));
  } else if (cfg.activeSystemId === id) {
    loadActiveSystem();
  }
  return { ok: true, config: next };
});

ipcMain.handle('systems:switch', (_event, id) => {
  const cfg = readConfig();
  const target = cfg.systems.find((s) => s.id === id);
  if (!target) return { ok: false, error: 'System not found' };
  writeConfig({ ...cfg, activeSystemId: id });
  return loadActiveSystem();
});

ipcMain.handle('systems:manage', () => {
  if (!contentView) return { ok: false };
  setToolbarVisible(true);
  contentView.webContents.loadFile(path.join(__dirname, 'manage-systems.html'));
  pushNavState();
  pushSystemsChanged();
  return { ok: true };
});

ipcMain.handle('app:open-dashboard', () => loadActiveSystem());

ipcMain.handle('shell:openExternal', async (_event, url) => {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) return { ok: false, error: 'invalid_url' };
  try {
    await shell.openExternal(target);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('nav:back', () => {
  if (contentView?.webContents.canGoBack()) contentView.webContents.goBack();
  pushNavState();
  return getNavState();
});

ipcMain.handle('nav:forward', () => {
  if (contentView?.webContents.canGoForward()) contentView.webContents.goForward();
  pushNavState();
  return getNavState();
});

ipcMain.handle('nav:reload', () => {
  if (contentView?.webContents) contentView.webContents.reload();
  pushNavState();
  return getNavState();
});

ipcMain.handle('nav:state', () => getNavState());
ipcMain.handle('toolbar:menu-open', (_e, open) => {
  if (open) return openSystemsMenuWindow();
  return closeSystemsMenuWindow();
});

ipcMain.handle('systems:menu-open', (_e, anchor) => openSystemsMenuWindow(anchor || {}));
ipcMain.handle('systems:menu-close', () => closeSystemsMenuWindow());
ipcMain.handle('systems:menu-action', async (_e, action, id) => {
  const act = String(action || '');
  if (act === 'close') return closeSystemsMenuWindow();
  if (act === 'manage') {
    closeSystemsMenuWindow();
    setToolbarVisible(true);
    if (contentView && !contentView.webContents.isDestroyed()) {
      contentView.webContents.loadFile(path.join(__dirname, 'manage-systems.html'));
    }
    pushSystemsChanged();
    return { ok: true };
  }
  if (act === 'updates') {
    closeSystemsMenuWindow();
    return runInteractiveUpdateCheck();
  }
  if (act === 'switch' && id) {
    closeSystemsMenuWindow();
    const cfg = readConfig();
    const target = cfg.systems.find((s) => s.id === id);
    if (!target) return { ok: false, error: 'Unknown system' };
    writeConfig({ ...cfg, activeSystemId: id });
    return loadActiveSystem();
  }
  return { ok: false, error: 'Unknown action' };
});

async function runInteractiveUpdateCheck() {
  const info = await checkForUpdates();
  if (!info.ok) {
    await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'Update Check',
      message: 'Could not check for updates',
      detail: info.error || 'Connection failed',
    });
    return info;
  }
  if (info.newer) {
    sendUpdateState({ stage: preparedUpdate ? 'ready' : 'available', version: info.latest, downloadUrl: info.downloadUrl });
    notifyToolbarUpdateAvailable({ ...info, stage: preparedUpdate ? 'ready' : 'available' });
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Update Available',
      message: `Update v${info.latest} is available`,
      detail: (info.notes ? `${info.notes}\n\n` : '') +
        'Press Update in the top-right toolbar once — it will download, install, and restart automatically.\n' +
        'Your private server connection will be restored after relaunch.',
    });
  } else {
    preparedUpdate = null;
    lastUpdateOffer = null;
    sendUpdateState({ stage: 'idle' });
    await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Up to Date',
      message: 'Everything is up to date',
      detail: `You are on the latest version (v${info.current}).`,
    });
  }
  return { ...info, prepared: !!preparedUpdate, stage: preparedUpdate ? 'ready' : (info.newer ? 'available' : 'idle') };
}

ipcMain.handle('app:version', () => app.getVersion());


ipcMain.handle('updates:check', async () => {
  const info = await checkForUpdates();
  if (info?.ok && info.newer) {
    notifyToolbarUpdateAvailable({ ...info, stage: preparedUpdate ? 'ready' : 'available' });
  }
  return { ...info, prepared: !!preparedUpdate, stage: preparedUpdate ? 'ready' : (info?.newer ? 'available' : 'idle') };
});

ipcMain.handle('updates:check-interactive', async () => runInteractiveUpdateCheck());

ipcMain.handle('updates:prepare', async (_event, downloadUrl, version) => {
  try {
    const info = await checkForUpdates();
    if (!info.ok) return { ok: false, error: info.error || 'Could not check for updates', ...info };
    if (!info.newer) {
      preparedUpdate = null;
      sendUpdateState({ stage: 'idle' });
      return {
        ok: true,
        upToDate: true,
        newer: false,
        current: info.current,
        latest: info.latest,
        stage: 'idle',
      };
    }
    downloadUrl = downloadUrl || info.downloadUrl;
    version = version || info.latest;
    return await prepareUpdateFromUrl(downloadUrl, version || '');
  } catch (err) {
    sendUpdateState({ stage: 'available', error: err.message || String(err) });
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('updates:apply', async () => {
  try {
    return await applyPreparedUpdate();
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('updates:download-and-apply', async (_event, downloadUrl, version) => {
  try {
    updateLog('ipc updates:download-and-apply');
    const info = await checkForUpdates();
    if (!info.ok) return { ok: false, error: info.error || 'Could not check for updates', ...info };
    if (!info.newer) {
      preparedUpdate = null;
      sendUpdateState({ stage: 'idle' });
      return {
        ok: true,
        upToDate: true,
        newer: false,
        current: info.current,
        latest: info.latest,
        stage: 'idle',
      };
    }
    const result = await downloadAndApplyUpdate(
      downloadUrl || info.downloadUrl,
      version || info.latest || ''
    );
    if (!result?.ok && !result?.updating) {
      updateLog(`ipc download-and-apply failed: ${result?.error || 'unknown'}`);
    }
    return result;
  } catch (err) {
    updateLog(`ipc download-and-apply ERROR: ${err?.stack || err}`);
    sendUpdateState({ stage: 'available', error: err.message || String(err) });
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('updates:install', async (_event, downloadUrl) => {
  // Full install path (download + apply) — matches what users expect from "Update"
  try {
    if (!downloadUrl) {
      const info = await checkForUpdates();
      if (!info.ok || !info.newer) return info;
      downloadUrl = info.downloadUrl;
      return await downloadAndApplyUpdate(downloadUrl, info.latest);
    }
    return await downloadAndApplyUpdate(downloadUrl, '');
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('updates:prepared', () => ({
  ready: !!(preparedUpdate && fs.existsSync(preparedUpdate.installScript || '')),
  version: preparedUpdate?.version || null,
}));

