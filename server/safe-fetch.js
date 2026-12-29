// Reads a public web page for the AI chat. The AI picks the address, sometimes after reading a page that wants to trick it,
// so nothing on this computer, the home network or Tailscale can be reached: every address is checked when the connection
// is made, redirects included.
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import { spawn } from 'child_process';

const closed = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]]) closed.addSubnet(ip, bits);
for (const [ip, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) closed.addSubnet(ip, bits, 'ipv6');
export const isPublic = (ip) => net.isIP(ip) > 0 && !closed.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');

const REFUSED = 'That address is not on the public internet.';
function lookup(host, options, done) {
  dns.lookup(host, { ...options, all: true }, (err, list) => {
    if (err) return done(err);
    if (!list.length || !list.every((a) => isPublic(a.address))) return done(new Error(REFUSED));
    if (options.all) done(null, list); else done(null, list[0].address, list[0].family);
  });
}

const MAX_BYTES = 3 * 1024 * 1024;
function getOnce(url, signal) {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!/^https?:$/.test(url.protocol) || (net.isIP(host) && !isPublic(host))) return reject(new Error(REFUSED));
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      lookup, signal, agent: false,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MaximusCore)', Accept: 'text/html,text/plain,application/json,application/pdf;q=0.9,*/*;q=0.5', 'Accept-Encoding': 'identity' },
    }, (res) => {
      const chunks = [];
      let size = 0;
      const end = () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      res.on('data', (c) => { chunks.push(c); size += c.length; if (size > MAX_BYTES) { end(); res.destroy(); } });
      res.on('end', end);
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/** Text of a PDF with `pdftotext`, or a plain reason why not. */
export function pdfText(buffer) {
  return new Promise((resolve, reject) => {
    const child = spawn('pdftotext', ['-layout', '-', '-'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 20_000, windowsHide: true });
    let out = '';
    child.on('error', () => reject(new Error('Reading PDF files needs the program "pdftotext" (package poppler-utils, or "brew install poppler").')));
    child.stdout.on('data', (d) => { if (out.length < 400_000) out += d; });
    child.on('close', () => (out.trim() ? resolve(out) : reject(new Error('This PDF has no text in it. It may be a scan.'))));
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', middot: '·', bull: '•' };
export const decode = (s) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
  const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
});

/** Readable text of a page, its title, and the addresses it links to. */
export function htmlToText(html, base) {
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
  const links = new Set();
  let body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|template|iframe|head|title|nav|footer|form)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1>/i.exec(body);
  if (main && main[2].length > 800) body = main[2];
  body = body
    .replace(/<a\b[^>]*?href\s*=\s*["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a>/gi, (all, href, text) => {
      try { const u = new URL(decode(href), base); if (/^https?:$/.test(u.protocol)) { u.hash = ''; links.add(u.href); } } catch {}
      return text;
    })
    .replace(/<h([1-6])\b[^>]*>/gi, (all, n) => `\n\n${'#'.repeat(n)} `)
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/section|\/ul|\/ol|\/pre|\/table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  const text = decode(body).replace(/[ \t\r\f\v\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { title, text, links: [...links] };
}

export async function readPublicPage(address, signal) {
  let url = new URL(address);
  const stop = AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]);
  let res;
  for (let hop = 0; ; hop++) {
    res = await getOnce(url, stop);
    if (res.status < 300 || res.status > 399 || !res.headers.location) break;
    if (hop === 5) throw new Error('Too many redirects.');
    url = new URL(res.headers.location, url);
  }
  if (res.status >= 400) throw new Error(`The site answered with error ${res.status}.`);
  const type = String(res.headers['content-type'] || '').toLowerCase();
  if (type.includes('pdf')) return { url: url.href, title: url.pathname.split('/').pop(), text: await pdfText(res.body), links: [] };
  if (type && !/text|json|xml|javascript/.test(type)) throw new Error('That is not a page with text.');
  let raw;
  try { raw = new TextDecoder((/charset=["']?([\w-]+)/.exec(type) || [])[1] || 'utf-8').decode(res.body); } catch { raw = res.body.toString('utf8'); }
  if (!/html|xml/.test(type) && !/^\s*<(!doctype|html)/i.test(raw)) return { url: url.href, title: url.host, text: raw, links: [] };
  return { url: url.href, ...htmlToText(raw, url) };
}
