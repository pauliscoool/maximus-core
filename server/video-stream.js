// Video on the Files page: when the original file can't be played, or a connection can't carry it, it is turned into
// small pieces while it is watched (HLS), in several sizes.
//   1. It needs ffmpeg: the one on this computer, or a private copy the owner installs with one press.
//   2. Every size is cut at the same moments, and the sound is its own stream, so changing size never touches the sound.
//   3. An encoder makes a few pieces and stops. It never runs far ahead, and nothing is left working for a closed player.
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { findCli } from './cli-path.js';
import { dataDir } from './platform.js';
import { load } from './settings.js';

const run = promisify(execFile);
const gunzip = promisify(zlib.gunzip);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const plain = (message) => Object.assign(new Error(message), { plain: true });
const EXE = process.platform === 'win32' ? '.exe' : '';

// ── The helper program ───────────────────────────────────────────────────────
// Static GPL builds, at a fixed release that does not change. SHA-256 of each downloaded file.
const VERSION = '6.1.1';
const FROM = `https://github.com/eugeneware/ffmpeg-static/releases/download/b${VERSION}/`;
const DOWNLOADS = {
  'linux-x64': { ffmpeg: 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa', ffprobe: '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067' },
  'linux-arm64': { ffmpeg: '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0', ffprobe: '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8' },
  'win32-x64': { ffmpeg: '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77', ffprobe: 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d' },
  'darwin-x64': { ffmpeg: '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106', ffprobe: 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186' },
  'darwin-arm64': { ffmpeg: '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa', ffprobe: 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be' },
};
const SUMS = DOWNLOADS[`${process.platform}-${process.arch}`];
const HOME = path.join(dataDir(), 'video-helper'); // everything the owner installed for this
const APP = path.join(HOME, VERSION);

let found = null, looking = null, installing = null; // installing: { percent } while it runs, { message } when it failed
/** ffmpeg and ffprobe that can make H.264, or null. The computer's own first, then the private copy. */
function tools() {
  if (found) return Promise.resolve(found);
  return (looking ||= (async () => {
    // A Mac starts background programs with a short PATH, without the Homebrew folders.
    const dirs = [...String(process.env.PATH || '').split(path.delimiter).filter(Boolean), ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])];
    const own = { ffmpeg: path.join(APP, `ffmpeg${EXE}`), ffprobe: path.join(APP, `ffprobe${EXE}`), own: true };
    for (const t of [{ ffmpeg: findCli('ffmpeg', dirs), ffprobe: findCli('ffprobe', dirs) }, own]) {
      if (!t.ffmpeg || !t.ffprobe || !fs.existsSync(t.ffmpeg) || !fs.existsSync(t.ffprobe)) continue;
      const out = await run(t.ffmpeg, ['-hide_banner', '-encoders'], { timeout: 20_000 }).then((r) => r.stdout, () => '');
      if (/\blibx264\b/.test(out)) return (found = t);
    }
    return null;
  })().finally(() => { looking = null; }));
}

async function download(tool, share) {
  const res = await fetch(`${FROM}${tool}-${process.platform}-${process.arch}.gz`, { signal: AbortSignal.timeout(20 * 60_000) }).catch(() => null);
  if (!res?.ok) throw plain('The download did not start. Check the internet connection of this computer, then try again.');
  const total = Number(res.headers.get('content-length')) || 30e6;
  const parts = [];
  let got = 0;
  try {
    for await (const part of res.body) {
      parts.push(part);
      got += part.length;
      share(Math.min(1, got / total));
    }
  } catch { throw plain('The download stopped halfway. Try again.'); }
  const bytes = Buffer.concat(parts);
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== SUMS[tool]) throw plain('The download was damaged or changed on the way, so nothing was installed. Try again.');
  return bytes;
}
async function install() {
  const fresh = path.join(HOME, 'new');
  installing = { percent: 0 };
  try {
    await fs.promises.rm(fresh, { recursive: true, force: true });
    await fs.promises.mkdir(fresh, { recursive: true });
    for (const [i, tool] of ['ffmpeg', 'ffprobe'].entries()) {
      const bytes = await download(tool, (share) => { installing.percent = Math.round((i + share) * 47); });
      await fs.promises.writeFile(path.join(fresh, tool + EXE), await gunzip(bytes), { mode: 0o755 });
    }
    await run(path.join(fresh, `ffmpeg${EXE}`), ['-version'], { timeout: 30_000 }) // it has to run here before it is kept
      .catch(() => { throw plain('The program was downloaded but does not run on this computer.'); });
    await fs.promises.rm(APP, { recursive: true, force: true });
    await fs.promises.rename(fresh, APP);
    installing = null;
  } catch (err) {
    console.error('[video]', err);
    await fs.promises.rm(fresh, { recursive: true, force: true }).catch(() => {});
    installing = { message: err.plain ? err.message : err.code === 'ENOSPC' ? 'The disk is full. Make some room, then try again.' : 'Installing did not work. Try again.' };
  }
}
const helperState = (t) => ({
  ready: Boolean(t), canInstall: Boolean(SUMS),
  installing: installing && !installing.message ? { percent: installing.percent } : null,
  message: installing?.message || null,
});

// ── The owner's choices ──────────────────────────────────────────────────────
const SIZES = [1080, 720, 480, 360];
/** `start`: what a video opens with. `max`: the most Auto may use ('native' is the original file). */
export function videoPrefs(raw = load().video) {
  const size = (v, other) => (v === 'native' || (other && v === other) ? v : SIZES.includes(Number(v)) ? Number(v) : null);
  return { start: size(raw?.start, 'auto') ?? 'auto', max: size(raw?.max) ?? 'native', dataSaver: raw?.dataSaver === true, hardware: raw?.hardware !== false };
}

// ── Looking at a file ────────────────────────────────────────────────────────
// Only real video containers: a "video" that is really a playlist could make ffmpeg read other files.
const FORMATS = 'mov,matroska,webm,avi,flv,asf,wtv,mpeg,mpegts,mpegvideo,ogg,rm,dv,mxf,nut,h264,hevc';
const source = (file) => ['-format_whitelist', FORMATS, '-i', `file:${file}`]; // "file:" so a name is never a protocol

export async function inspect(file, t) {
  const { stdout } = await run(t.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', ...source(file)], { timeout: 20_000, maxBuffer: 16e6 });
  const info = JSON.parse(stdout);
  const v = info.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = info.streams?.find((s) => s.codec_type === 'audio');
  const duration = Number(info.format?.duration);
  if (!v?.width || !v.height || !(duration > 0)) return null;
  const [sarW, sarH] = String(v.sample_aspect_ratio || '').split(':').map(Number);
  let width = Math.round(v.width * (sarW > 0 && sarH > 0 ? sarW / sarH : 1)), height = v.height;
  const turn = Number(v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v.tags?.rotate) || 0;
  if (Math.abs(turn % 180) === 90) [width, height] = [height, width]; // ffmpeg turns the picture upright itself
  // A fixed frame rate, also for phone videos that have none: then every size is cut at the same frames.
  let [num, den] = String(v.avg_frame_rate || '').split('/').map(Number);
  let fps = num / den;
  if (!(fps >= 5 && fps <= 240)) [num, den, fps] = [30, 1, 30];
  while (fps > 60.5) { den *= 2; fps /= 2; }
  return { duration, width, height, video: v.index, audio: a ? a.index : null, fps: [num, den], bitrate: Number(info.format.bit_rate) || null };
}

const MOST = { 1080: 5000, 720: 2800, 480: 1400, 360: 800 }; // kbit/s of picture
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
/** The sizes offered for a file, largest first. `h` is the short side, as in "720p"; never above the source. */
export function levels(media) {
  const short = Math.min(media.width, media.height);
  const top = even(Math.min(short, 1080));
  return [top, ...SIZES.filter((h) => h < top * 0.95)].map((h) => {
    const by = Math.min(1, h / short);
    const most = MOST[[...SIZES].reverse().find((s) => s >= h) || 1080];
    // A small source does not need much. Other formats pack tighter than H.264, hence twice its rate.
    const rate = Math.min(most, Math.max(300, Math.round((media.bitrate || Infinity) / 500)));
    return { h, width: even(media.width * by), height: even(media.height * by), rate };
  });
}

// ── Graphics card ────────────────────────────────────────────────────────────
const CARDS = { linux: ['h264_nvenc', 'h264_qsv', 'h264_vaapi'], win32: ['h264_nvenc', 'h264_qsv'], darwin: ['h264_videotoolbox'] };
const VAAPI = '/dev/dri/renderD128';
function encoderArgs(name, rate) {
  const k = `${rate}k`;
  if (name === 'libx264') return ['-c:v', name, '-preset', 'veryfast', '-profile:v', 'high', '-crf', '23', '-maxrate', k, '-bufsize', k, '-sc_threshold', '0'];
  const own = { h264_nvenc: ['-rc', 'vbr', '-forced-idr', '1', '-no-scenecut', '1'], h264_qsv: ['-forced_idr', '1'] }[name] || [];
  return ['-c:v', name, ...own, '-b:v', `${Math.round(rate * 0.8)}k`, '-maxrate', k, '-bufsize', k];
}
const hwGlobal = (name) => (name === 'h264_vaapi' ? ['-vaapi_device', VAAPI] : []);
const pixels = (name) => (name === 'h264_vaapi' ? 'format=nv12,hwupload' : 'format=yuv420p');

let card = null; // a promise: the encoder that passed a real test, or null
function hardware(t) {
  return (card ||= (async () => {
    for (const name of CARDS[process.platform] || []) {
      if (name === 'h264_vaapi' && !fs.existsSync(VAAPI)) continue;
      const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'maximus-video-test-'));
      try {
        // Two pieces, cut where asked: the same thing a real video needs from it.
        await run(t.ffmpeg, ['-v', 'error', '-nostdin', ...hwGlobal(name), '-f', 'lavfi', '-i', 'color=size=640x360:rate=25:duration=2', '-vf', pixels(name), ...encoderArgs(name, 1000),
          '-g', '1000', '-force_key_frames', 'expr:gte(t,n_forced)', '-f', 'hls', '-hls_time', '0.5', '-hls_list_size', '0', '-hls_segment_filename', '%d.ts', 'list.m3u8'], { cwd: dir, timeout: 15_000 });
        if (fs.existsSync(path.join(dir, '1.ts'))) return name;
      } catch {} finally { await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {}); }
    }
    return null;
  })());
}

// ── Sessions and encoders ────────────────────────────────────────────────────
export const SEGMENT = 4.096; // exactly 192 frames of sound at 48 kHz, so pieces of sound join without a gap
const CHUNK = 8; // pieces one encoder makes before it stops
// Added to every time stamp. A run from the very start has stamps below zero, which ffmpeg would push up
// by itself, so its pieces would not meet those of a later run.
const SHIFT = 10;
const CORES = os.availableParallelism?.() || os.cpus().length;
const THREADS = String(Number(process.env.VIDEO_THREADS) || Math.max(1, Math.floor(CORES * 0.75))); // leaves room for the rest
const AT_ONCE = Math.max(1, Math.min(3, Math.floor(CORES / 4))); // picture encoders
const CACHE = path.join(dataDir(), 'video-cache');
const CACHE_MOST = 1024 ** 3;
const sessions = new Map();

const running = () => [...sessions.values()].flatMap((s) => Object.values(s.running)).filter((j) => j && !j.done && !j.killed);
function stop(job) {
  if (!job || job.done) return;
  job.killed = true;
  try { job.child.kill('SIGKILL'); } catch {}
}
function forget(s, job) {
  stop(job);
  s.made.delete(job);
  for (const kind of Object.keys(s.running)) if (s.running[kind] === job) delete s.running[kind];
  fs.promises.rm(job.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}
function close(s) {
  sessions.delete(s.id);
  for (const job of s.made) stop(job);
  fs.promises.rm(s.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}

function start(s, name, n) {
  const audio = name === 'audio';
  const first = audio && n > 0 ? n - 1 : n; // sound begins one piece early: an encoder's first moment is not clean
  const end = Math.min(s.count, n + CHUNK);
  const [num, den] = s.media.fps;
  // Where this run begins on the video's own clock: for the picture, on a frame every run agrees on.
  const at = audio ? first * SEGMENT : Math.ceil(first * SEGMENT * num / den - 1e-6) * den / num;
  const seek = audio ? at : Math.max(0, at - 0.25 * den / num);
  const level = s.levels.find((l) => String(l.h) === name);
  const encoder = audio ? 'aac' : s.encoder;
  const out = audio
    ? ['-map', `0:${s.media.audio}`, '-af', 'aresample=async=1:first_pts=0,apad', '-ac', '2', '-ar', '48000', '-c:a', 'aac', '-b:a', '128k']
    : ['-map', `0:${s.media.video}`, '-vf', `fps=${num}/${den}:start_time=0,scale=${level.width}:${level.height},setsar=1,tpad=stop=-1:stop_mode=clone,${pixels(encoder)}`,
      ...encoderArgs(encoder, level.rate), '-g', '100000', '-force_key_frames', `expr:gte(t,(n_forced+${first + 1})*${SEGMENT}-${(at + 1e-4).toFixed(6)})`];
  const dir = fs.mkdtempSync(path.join(s.dir, `${name}-`));
  const child = spawn(s.tools.ffmpeg, ['-hide_banner', '-v', 'error', '-nostdin', ...(audio ? [] : hwGlobal(encoder)), '-filter_threads', THREADS, '-threads', THREADS,
    ...(seek > 0 ? ['-ss', seek.toFixed(6)] : []), ...source(s.path), ...out, '-sn', '-dn', '-threads', THREADS,
    '-t', (Math.min(s.media.duration, end * SEGMENT) - at).toFixed(6), '-output_ts_offset', (at + SHIFT).toFixed(6), '-avoid_negative_ts', 'disabled',
    // Picture is cut at every key frame, and there are only those asked for above.
    '-f', 'hls', '-hls_time', audio ? String(SEGMENT) : '1', '-hls_list_size', '0', '-hls_flags', 'temp_file', '-start_number', String(first), '-hls_segment_filename', '%d.ts', 'list.m3u8',
  ], { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  try { os.setPriority(child.pid, 10); } catch {} // the rest of the computer comes first
  const job = { name, encoder, dir, child, from: n, end, next: first, done: false, killed: false, bytes: 0 };
  let said = '';
  child.stderr.on('data', (d) => { said = (said + d).slice(-2000); });
  const ended = (code) => {
    job.done = true;
    try { job.bytes = fs.readdirSync(dir).reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0); } catch {}
    if (code !== 0 && !job.killed) console.error('[video] ffmpeg stopped:', said.trim().split('\n').slice(-3).join(' | '));
    trim();
  };
  child.on('error', (err) => { said += err.message; ended(1); });
  child.on('exit', ended);
  s.made.add(job);
  s.running[audio ? 'audio' : 'video'] = job;
}

/** Keeps the pieces on disk under the limit, oldest first. */
function trim() {
  const all = [...sessions.values()].flatMap((s) => [...s.made].map((job) => ({ s, job })));
  let total = all.reduce((sum, { job }) => sum + job.bytes, 0);
  for (const { s, job } of all) {
    if (total <= CACHE_MOST) break;
    if (!job.done) continue;
    total -= job.bytes;
    forget(s, job);
  }
}

/** Room for one more picture encoder; one whose viewer stopped asking gives way. */
function room() {
  const busy = running().filter((j) => j.name !== 'audio');
  if (busy.length < AT_ONCE) return true;
  for (const s of sessions.values()) if (!s.waiting && Date.now() - s.seen > 6000 && busy.includes(s.running.video)) { stop(s.running.video); return true; }
  return false;
}

function piece(s, name, n) {
  for (const job of [...s.made].reverse()) {
    if (job.name !== name || n < job.from || n >= job.end) continue;
    const file = path.join(job.dir, `${n}.ts`);
    if (fs.existsSync(file)) return { file, job };
  }
  return null;
}
function coming(job, name, n) {
  if (!job || job.done || job.killed || job.name !== name || n < job.from || n >= job.end) return false;
  while (fs.existsSync(path.join(job.dir, `${job.next}.ts`))) job.next += 1;
  return n <= job.next + 3;
}

/** The file of one piece, made if it is not there yet. Null when the player asked for something else meanwhile. */
async function segment(s, res, name, n) {
  const kind = name === 'audio' ? 'audio' : 'video';
  const ticket = (s.ticket[kind] = (s.ticket[kind] || 0) + 1);
  const until = Date.now() + 45_000;
  s.waiting += 1;
  try {
    while (!res.destroyed && Date.now() < until && sessions.has(s.id)) {
      const job = s.running[kind];
      const hit = piece(s, name, n);
      if (hit) { // near the end of what this encoder made: start the next one before it is asked for
        const { end } = hit.job;
        if (n >= end - 3 && job === hit.job && job.done && end < s.count && !piece(s, name, end) && (kind === 'audio' || room())) start(s, name, end);
        return hit.file;
      }
      if (coming(job, name, n)) { await wait(60); continue; }
      if (s.ticket[kind] !== ticket) return null;
      if (job?.done && !job.killed && job.name === name && n >= job.from && n < job.end) { // it stopped without making this piece
        if (job.encoder === 'libx264' || job.encoder === 'aac') throw plain('This video could not be converted.');
        card = Promise.resolve(null); // the graphics card refused: the processor does it from now on
        s.encoder = 'libx264';
        forget(s, job);
      }
      stop(s.running[kind]);
      if (kind === 'video' && !room()) { await wait(150); continue; }
      start(s, name, n);
    }
    return null;
  } finally {
    s.waiting -= 1;
    s.seen = Date.now();
  }
}

function sweep() {
  for (const s of sessions.values()) {
    const quiet = s.waiting ? 0 : Date.now() - s.seen;
    if (quiet > 6 * 3600e3) close(s);
    else if (quiet > 10 * 60e3) for (const job of s.made) forget(s, job);
    else if (quiet > 20e3) for (const job of Object.values(s.running)) stop(job); // closed tab, lost connection, long pause
  }
}
const stopAll = () => { for (const s of sessions.values()) for (const job of s.made) stop(job); };

// ── Playlists ────────────────────────────────────────────────────────────────
function master(s, { only, max }) {
  let list = s.levels.filter((l) => !only || l.h === Number(only));
  if (max) list = list.filter((l) => l.h <= Number(max));
  if (!list.length) list = [s.levels.at(-1)];
  const sound = s.media.audio !== null;
  const [num, den] = s.media.fps;
  return ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS',
    ...(sound ? ['#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="Sound",DEFAULT=YES,AUTOSELECT=YES,URI="audio/index.m3u8"'] : []),
    // The most it may ever take: the picture's limit with one second of slack, the sound, and the packaging.
    ...list.flatMap((l) => [`#EXT-X-STREAM-INF:BANDWIDTH=${Math.round((l.rate * 1.25 + (sound ? 128 : 0)) * 1080)},RESOLUTION=${l.width}x${l.height},FRAME-RATE=${(num / den).toFixed(3)},CODECS="avc1.64002a${sound ? ',mp4a.40.2' : ''}"${sound ? ',AUDIO="a"' : ''}`, `${l.h}/index.m3u8`]),
    ''].join('\n');
}
function playlist(s) {
  const pieces = Array.from({ length: s.count }, (_, n) => `#EXTINF:${Math.min(SEGMENT, s.media.duration - n * SEGMENT).toFixed(6)},\n${n}.ts`);
  return ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.ceil(SEGMENT)}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', ...pieces, '#EXT-X-ENDLIST', ''].join('\n');
}

// ── Routes ───────────────────────────────────────────────────────────────────
/**
 * What differs between dashboards comes from index.js:
 * `safePath(req, path)` throws unless this person may see the file (asked on every request),
 * `sameOrigin(req.headers)` is false for a request another site made, `userOf(req)` is `{ id, owner }`.
 */
export function attachVideo(app, { safePath, sameOrigin, userOf }) {
  fs.rmSync(CACHE, { recursive: true, force: true }); // pieces from before a restart
  setInterval(sweep, 5000).unref();
  process.on('exit', stopAll);
  // Only the encoders are stopped here. It runs before the other handlers, and ends the process only if there are none.
  for (const signal of ['SIGTERM', 'SIGINT']) process.prependOnceListener(signal, () => {
    stopAll();
    if (!process.listenerCount(signal)) process.kill(process.pid, signal);
  });

  const answer = (work) => async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      const out = await work(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (err) {
      const denied = err.message?.startsWith('Access denied');
      if (!err.plain && !denied && !err.status) console.error('[video]', err.message);
      if (!res.headersSent) res.status(denied ? 403 : err.status || (err.plain ? 400 : 500)).json({ error: denied || err.plain || err.status ? err.message : 'That did not work.' });
    }
  };
  const missing = () => Object.assign(new Error('That is not here anymore.'), { status: 404 });
  const readable = async (req, p) => {
    const file = safePath(req, p);
    if (!(await fs.promises.stat(file)).isFile()) throw plain('That is not a file.');
    return file;
  };

  app.get('/api/files/probe', answer(async (req) => {
    const file = await readable(req, req.query.path);
    const t = await tools();
    const media = t && await inspect(file, t).catch(() => null);
    const short = media ? Math.min(media.width, media.height) : null;
    return {
      duration: media?.duration || null, height: short, bitrate: media?.bitrate || null,
      qualities: media ? levels(media).map((l) => l.h).filter((h) => h < short) : [],
      prefs: videoPrefs(), owner: userOf(req).owner, helper: helperState(t),
    };
  }));

  app.post('/api/video/session', answer(async (req) => {
    const file = await readable(req, req.body?.path);
    const t = await tools();
    if (!t) throw plain('Quality needs a free helper program.');
    const media = await inspect(file, t).catch(() => null);
    if (!media) throw plain('This video could not be converted.');
    const user = userOf(req).id;
    const mine = [...sessions.values()].filter((s) => s.user === user);
    for (const s of [...mine.slice(0, -3), ...[...sessions.values()].slice(0, -15)]) close(s);
    const id = crypto.randomBytes(16).toString('hex');
    const s = {
      id, user, path: file, media, tools: t, levels: levels(media), count: Math.max(1, Math.ceil((media.duration - 0.05) / SEGMENT)),
      encoder: (videoPrefs().hardware && await hardware(t)) || 'libx264',
      dir: path.join(CACHE, id), made: new Set(), running: {}, ticket: {}, waiting: 0, seen: Date.now(),
    };
    fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    sessions.set(id, s);
    return { id, levels: s.levels.map(({ h, width, height }) => ({ h, width, height })) };
  }));

  /** The session of this address, only for who made it and only while they may still see the file. */
  const session = (req) => {
    const s = sessions.get(req.params.sid);
    if (!s || s.user !== userOf(req).id) throw missing();
    safePath(req, s.path);
    s.seen = Date.now();
    return s;
  };
  const m3u8 = (res, text) => { res.type('application/vnd.apple.mpegurl').send(text); };

  app.delete('/api/video/:sid', answer((req) => { close(session(req)); return { ok: true }; }));
  app.get('/api/video/:sid/master.m3u8', answer((req, res) => m3u8(res, master(session(req), req.query))));
  app.get('/api/video/:sid/:level/:file', answer(async (req, res) => {
    const s = session(req);
    const { level, file } = req.params;
    if (!(level === 'audio' ? s.media.audio !== null : s.levels.some((l) => String(l.h) === level))) throw missing();
    if (file === 'index.m3u8') return m3u8(res, playlist(s));
    const n = Number(/^(\d{1,6})\.ts$/.exec(file)?.[1] ?? NaN);
    if (!(n < s.count)) throw missing();
    const made = await segment(s, res, level, n);
    if (res.destroyed) return undefined;
    if (!made) throw Object.assign(new Error('Busy. Try again.'), { status: 503 });
    session(req); // access may have been taken away while it was being made
    res.sendFile(made, { dotfiles: 'allow', headers: { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-store' } });
    return undefined;
  }));

  // ── The owner's: not in users.js RULES, so nobody else gets here ──
  const state = async () => {
    const t = await tools();
    return { ...helperState(t), own: Boolean(t?.own), hardware: Boolean(t && await hardware(t)), prefs: videoPrefs() };
  };
  const here = (req) => { if (!sameOrigin(req.headers)) throw plain('Open the dashboard and try again.'); };
  app.get('/api/video/helper', answer(state));
  app.post('/api/video/helper/install', answer(async (req) => {
    here(req);
    if (!SUMS) throw plain('There is no ready-made helper program for this computer. Install ffmpeg yourself.');
    if (!(await tools()) && (!installing || installing.message)) install(); // goes on by itself; the page asks how far it is
    return state();
  }));
  app.post('/api/video/helper/remove', answer(async (req) => {
    here(req);
    if (installing && !installing.message) throw plain('It is still installing. Wait until that is done.');
    for (const s of [...sessions.values()]) close(s);
    found = null;
    card = null;
    installing = null;
    await fs.promises.rm(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return state();
  }));
}
