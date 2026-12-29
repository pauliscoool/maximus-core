// Server Desktop on Windows and macOS, through the VNC server of the computer itself.
//   Windows: TightVNC (GPL-2.0), installed once with the owner's permission as a service, so the lock screen and permission
//            questions can be seen too. It only answers this computer itself, wants a random password and opens no firewall.
//   macOS:   its own Screen Sharing. The owner switches it on and signs in with their Mac account in the browser.
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { execFile } from 'child_process';
import { createWebSocketStream, WebSocketServer } from 'ws';

export const WINDOWS = process.platform === 'win32';
export const MAC = process.platform === 'darwin';
export const TIGHTVNC = ['https://www.tightvnc.com/download/2.8.91/tightvnc-2.8.91-gpl-setup-64bit.msi', '1e62d0c6a61ea0cbe8427c1ed4a926e84c53b0da85bf97056bd2261a88ac8bf8'];
const PROGRAM = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'TightVNC', 'tvnserver.exe');
const plain = (message) => Object.assign(new Error(message), { plain: true });
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

const file = (home) => path.join(home, 'vnc.json');
const setup = (home) => path.join(home, 'tightvnc.msi');
function own(home) {
  if (MAC) return { port: 5900 };
  try { return JSON.parse(fs.readFileSync(file(home), 'utf8')); } catch { return null; }
}

/** Does a VNC server say hello on this port of this computer? */
const answers = (port) => new Promise((ok) => {
  const socket = net.connect(port, '127.0.0.1');
  const done = (is) => { socket.destroy(); ok(is); };
  socket.setTimeout(1500, () => done(false)).on('error', () => done(false)).on('data', (d) => done(d.toString('latin1').startsWith('RFB ')));
});
const isFree = (port) => new Promise((ok) => {
  const probe = net.createServer().on('error', () => ok(false)).listen(port, '127.0.0.1', () => probe.close(() => ok(true)));
});

export const installed = async (home) => (MAC ? answers(5900) : Boolean(own(home)) && fs.existsSync(PROGRAM));
/** TightVNC that somebody set up here before is theirs: it is not touched. */
export const taken = (home) => WINDOWS && !own(home) && fs.existsSync(path.dirname(PROGRAM));

/** Runs the Windows installer. Windows asks the person at the computer first. */
const msi = (args) => new Promise((ok) => {
  const script = "try { $p = Start-Process msiexec.exe -ArgumentList $env:SD_ARGS -Verb RunAs -PassThru -Wait } catch { exit 91 }; exit $p.ExitCode";
  execFile('powershell', ['-NoProfile', '-Command', script], { windowsHide: true, timeout: 15 * 60_000, env: { ...process.env, SD_ARGS: args } }, (err) => ok(err ? err.code ?? 1 : 0));
});

export function installerArguments(msiFile, port, password) {
  const set = {
    RFBPORT: port, LOOPBACKONLY: 1, ALLOWLOOPBACK: 1, ACCEPTHTTPCONNECTIONS: 0, USEVNCAUTHENTICATION: 1, PASSWORD: password,
    USECONTROLAUTHENTICATION: 1, CONTROLPASSWORD: password, // or any program here could switch the lines above off
    ENABLEFILETRANSFERS: 0, REMOVEWALLPAPER: 0, ALWAYSSHARED: 1, DISCONNECTACTION: 0,
  };
  return [`/i "${msiFile}" /qn /norestart ADDLOCAL=Server SERVER_REGISTER_AS_SERVICE=1 SERVER_ADD_FIREWALL_EXCEPTION=0 SERVER_ALLOW_SAS=0`,
    ...Object.entries(set).map(([k, v]) => `SET_${k}=1 VALUE_OF_${k}=${v}`)].join(' ');
}
/** `bytes`: the checked download. */
export async function installTightVnc(home, bytes) {
  let port = 5970;
  while (!await isFree(port)) port += 1;
  const password = crypto.randomBytes(6).toString('base64url'); // 8 characters is all VNC looks at
  await fs.promises.mkdir(home, { recursive: true });
  await fs.promises.writeFile(setup(home), bytes);
  await fs.promises.writeFile(file(home), JSON.stringify({ port, password }), { mode: 0o600 });
  const code = await msi(installerArguments(setup(home), port, password));
  for (let i = 0; !code && i < 40; i++) { if (await answers(port)) return; await wait(500); }
  if (!fs.existsSync(PROGRAM)) await fs.promises.rm(file(home), { force: true });
  if (code === 91) throw plain('Windows was not given permission, so nothing was installed. Press Try again and choose Yes on the screen of the computer.');
  console.error(`[server-desktop] the Windows installer ended with ${code}`);
  throw plain(code ? 'Windows could not install the desktop program. Restart the computer, then try again.' : 'The desktop program is installed but does not answer. Restart the computer once.');
}

export const openMacSettings = () => new Promise((ok, no) => {
  execFile('open', ['x-apple.systempreferences:com.apple.preferences.sharing?Services_ScreenSharing'], (err) => (err ? no(plain('The settings did not open. Open System Settings on the Mac, then General, then Sharing.')) : ok()));
});

/** What the page needs to connect. On a Mac the owner types their own name and password, and nothing of that is kept. */
export async function start(home) {
  const mine = own(home);
  if (!mine || !await answers(mine.port)) throw plain(MAC ? 'Screen Sharing is switched off on the Mac.' : 'The desktop program does not answer. Restart the computer once.');
  return { password: mine.password };
}

export async function remove(home) {
  if (!WINDOWS || !own(home) || !fs.existsSync(PROGRAM)) return;
  // TightVNC leaves its own settings in the registry (HKLM\SOFTWARE\TightVNC). Without the program they do nothing, and a new install replaces them.
  const code = await msi(`/x "${setup(home)}" /qn /norestart`);
  if (code === 91) throw plain('Windows was not given permission, so it is still installed. Press Remove again and choose Yes on the screen of the computer.');
  if (code && code !== 3010) throw plain('Windows could not remove it. Restart the computer, then try again.');
}

/** The clipboard of this computer. VNC turns every letter outside Western Europe into "?", so such text goes this way. */
export const clipboard = (text) => new Promise((ok, no) => {
  const writes = typeof text === 'string';
  const [program, ...args] = MAC ? [writes ? 'pbcopy' : 'pbpaste'] : ['powershell', '-NoProfile', '-Command', writes
    // it tries again for a while: TightVNC looks at the clipboard at the same moment, and then Windows refuses
    ? 'Add-Type -AssemblyName System.Windows.Forms; [Console]::InputEncoding = New-Object Text.UTF8Encoding $false; $text = [Console]::In.ReadToEnd(); for ($i = 0; ; $i++) { try { [Windows.Forms.Clipboard]::SetDataObject($text, $true, 1, 0); break } catch { if ($i -gt 60) { throw }; Start-Sleep -Milliseconds 25 } }'
    : '[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false; [Console]::Out.Write((Get-Clipboard -Raw))'];
  const child = execFile(program, args, { windowsHide: true, timeout: 10_000, maxBuffer: 5e6, env: { ...process.env, LC_CTYPE: 'UTF-8' } }, (err, out) => (err ? no(err) : ok({ text: writes ? text : out.replace(/\r\n/g, '\n') })));
  child.stdin.on('error', () => {}).end(writes ? text : '');
});

const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false });
/** Joins a checked live connection to the VNC server. */
export function join(home, req, socket, head) {
  const mine = own(home);
  if (!mine) return socket.destroy();
  sockets.handleUpgrade(req, socket, head, (ws) => {
    const vnc = net.connect(mine.port, '127.0.0.1');
    const page = createWebSocketStream(ws);
    page.on('error', () => vnc.destroy()).on('close', () => vnc.destroy());
    vnc.on('error', () => page.destroy()).on('close', () => page.destroy());
    page.pipe(vnc).pipe(page);
  });
}
