// Wir — serwer. Bez zewnętrznych bibliotek: node:http, node:sqlite, node:crypto.
// Dostaje link (TikTok, Instagram, YouTube, X, Facebook, Reddit… — wszystko, co obsługuje yt-dlp),
// pobiera film albo dźwięk, robi z niego plik zgodny z iPhone'em (MP4 H.264 + AAC / MP3) i oddaje aplikacji.
// Uruchomienie: PORT=18980 WIR_DANE=/var/lib/wir node wir.mjs
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

export const WERSJA = '1.0.1';
const PORT = Number(process.env.PORT || 18980);
const DANE = process.env.WIR_DANE || './dane';
const YTDLP = process.env.WIR_YTDLP || 'yt-dlp';
const FFMPEG = process.env.WIR_FFMPEG || 'ffmpeg';
const FFPROBE = process.env.WIR_FFPROBE || 'ffprobe';
const ORIGINS = (process.env.WIR_ORIGINS || 'https://lewym90.github.io,http://localhost:8766,http://127.0.0.1:8766').split(',');
const GB = 1024 ** 3;
const MAX_PLIK = Number(process.env.WIR_MAX_PLIK || 2 * GB);     // jeden film
const MIN_WOLNE = Number(process.env.WIR_MIN_WOLNE || 3 * GB);   // tyle zawsze zostaje wolnego na dysku serwera
const ZYCIE_PLIKU = Number(process.env.WIR_ZYCIE || 24 * 3600e3); // pliki znikają po dobie, wpis w historii zostaje
const ZYCIE_WPISU = 30 * 24 * 3600e3;
const NARAZ = Number(process.env.WIR_NARAZ || 2);               // ile pobrań jednocześnie (reszta czeka w kolejce)
const LIMIT_CZASU = 20 * 60e3;                                    // jedno pobranie najdłużej 20 min
const MAX_JSON = 64 * 1024;

const P_PLIKI = path.join(DANE, 'pliki');
const P_ROB = path.join(DANE, 'robocze');
const CIASTKA = path.join(DANE, 'ciasteczka.txt');
for (const d of [DANE, P_PLIKI, P_ROB]) fs.mkdirSync(d, { recursive: true });
// po restarcie robocze foldery są niepotrzebne
for (const f of fs.readdirSync(P_ROB)) fs.rmSync(path.join(P_ROB, f), { recursive: true, force: true });

export const db = new DatabaseSync(path.join(DANE, 'wir.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 4000;
  CREATE TABLE IF NOT EXISTS ustawienia (klucz TEXT PRIMARY KEY, wartosc TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS urzadzenia (
    id INTEGER PRIMARY KEY, token TEXT NOT NULL UNIQUE, nazwa TEXT NOT NULL, utworzone INTEGER NOT NULL, ostatnio INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS pobrania (
    id TEXT PRIMARY KEY, url TEXT NOT NULL, tryb TEXT NOT NULL, jakosc TEXT NOT NULL,
    stan TEXT NOT NULL, blad TEXT, tytul TEXT, autor TEXT, serwis TEXT, czas INTEGER,
    plik TEXT, nazwa TEXT, mime TEXT, rozmiar INTEGER, szer INTEGER, wys INTEGER, mini INTEGER NOT NULL DEFAULT 0,
    od INTEGER, utworzone INTEGER NOT NULL, gotowe INTEGER, wygasa INTEGER);
  CREATE INDEX IF NOT EXISTS pobrania_czas ON pobrania(utworzone);
`);
// zadania przerwane restartem
db.prepare("UPDATE pobrania SET stan = 'blad', blad = 'Przerwane (serwer był restartowany). Spróbuj jeszcze raz.' WHERE stan IN ('kolejka','pobieranie','obrobka')").run();

const teraz = () => Date.now();
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const losowe = (n = 12) => crypto.randomBytes(n).toString('base64url');
const ust = (k) => db.prepare('SELECT wartosc FROM ustawienia WHERE klucz = ?').get(k)?.wartosc ?? null;
const ustaw = (k, v) => db.prepare('INSERT INTO ustawienia (klucz, wartosc) VALUES (?, ?) ON CONFLICT(klucz) DO UPDATE SET wartosc = excluded.wartosc').run(k, v);

// ---------- hasło (scrypt) ----------
export function hashHasla(haslo) {
  const sol = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(haslo), sol, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${sol.toString('base64')}$${h.toString('base64')}`;
}
function sprawdzHaslo(haslo, zapis) {
  const [alg, s, h] = String(zapis || '').split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const oczek = Buffer.from(h, 'base64');
  const got = crypto.scryptSync(String(haslo ?? ''), Buffer.from(s, 'base64'), oczek.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(oczek, got);
}
if (!ust('sekret')) ustaw('sekret', losowe(32));
const SEKRET = ust('sekret');
const podpis = (id, dev) => crypto.createHmac('sha256', SEKRET).update(`${id}|${dev}`).digest('base64url').slice(0, 32);

function ipKlienta(req) {
  const xf = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return xf.length ? xf[xf.length - 1] : req.socket.remoteAddress || '?';
}
const proby = new Map();
const OKNO = 15 * 60e3, MAX_PROB = 8;
function zablokowany(ip) {
  const p = proby.get(ip); if (!p) return 0;
  if (teraz() - p.t > OKNO) { proby.delete(ip); return 0; }
  return p.n >= MAX_PROB ? Math.ceil((OKNO - (teraz() - p.t)) / 60e3) : 0;
}
function nieudana(ip) { const p = proby.get(ip); if (!p || teraz() - p.t > OKNO) proby.set(ip, { n: 1, t: teraz() }); else p.n++; }
function urzadzenieZTokenu(t) {
  if (!t) return null;
  const d = db.prepare('SELECT * FROM urzadzenia WHERE token = ?').get(sha(String(t)));
  if (d && teraz() - d.ostatnio > 60e3) { db.prepare('UPDATE urzadzenia SET ostatnio = ? WHERE id = ?').run(teraz(), d.id); d.ostatnio = teraz(); }
  return d || null;
}

// ---------- narzędzia ----------
function wersjaNarzedzia(cmd, args) {
  try { const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 15000 }); return r.status === 0 ? String(r.stdout).trim().split('\n')[0] : null; } catch { return null; }
}
let NARZ = {};
function sprawdzNarzedzia() {
  NARZ = {
    ytdlp: wersjaNarzedzia(YTDLP, ['--version']),
    ffmpeg: !!wersjaNarzedzia(FFMPEG, ['-version']),
    deno: wersjaNarzedzia('deno', ['--version'])?.replace(/^deno\s*/, '') || null,
  };
}
sprawdzNarzedzia();
setInterval(sprawdzNarzedzia, 6 * 3600e3).unref(); // po nocnej aktualizacji yt-dlp pokaże nową wersję

function wolneMiejsce() {
  try { const s = fs.statfsSync(DANE); return s.bavail * s.bsize; } catch { return Infinity; }
}

// ---------- link ----------
const PRYWATNE = /^(localhost|.*\.local|.*\.internal|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|\[?::1?\]?|\[?f[cd][0-9a-f]*:.*|\[?fe80:.*)$/i;
export function wyciagnijLink(tekst) {
  const m = String(tekst || '').match(/https?:\/\/[^\s<>"'`]+/i);
  if (!m) return null;
  let s = m[0].replace(/[),.;!?\]]+$/, '');
  let u; try { u = new URL(s); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.') || PRYWATNE.test(u.hostname)) return null;
  if (u.username || u.password) return null;
  return u.href;
}

// Linki udostępniania (facebook.com/share/…, fb.watch, vm.tiktok.com…) to przekierowania.
// Gdy yt-dlp ich nie rozpozna, idziemy za przekierowaniem jak przeglądarka i próbujemy z adresem docelowym.
const UA_PRZEGLADARKI = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
export async function rozwinLink(url, { czas = 12000 } = {}) {
  let biezacy = url;
  for (let i = 0; i < 8; i++) {
    let u; try { u = new URL(biezacy); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || PRYWATNE.test(u.hostname)) return null;
    let r;
    try {
      r = await fetch(biezacy, { redirect: 'manual', signal: AbortSignal.timeout(czas),
        headers: { 'user-agent': UA_PRZEGLADARKI, accept: 'text/html,*/*', 'accept-language': 'pl,en;q=0.8' } });
    } catch { return biezacy === url ? null : biezacy; }
    try { r.body?.cancel(); } catch { /* */ }
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { biezacy = new URL(loc, biezacy).href; continue; }
    return biezacy;
  }
  return biezacy;
}
const doLogowania = (u) => /\/login|\/checkpoint|accounts\/login|\/signin/i.test(u || '');

// ---------- serwisy (ładna nazwa z klucza ekstraktora yt-dlp) ----------
const SERWISY = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook', twitter: 'X', reddit: 'Reddit',
  vimeo: 'Vimeo', twitch: 'Twitch', dailymotion: 'Dailymotion', pinterest: 'Pinterest', threads: 'Threads', soundcloud: 'SoundCloud',
  snapchat: 'Snapchat', linkedin: 'LinkedIn', bilibili: 'Bilibili', streamable: 'Streamable', kick: 'Kick', bluesky: 'Bluesky', imgur: 'Imgur', cda: 'CDA' };
export function serwisZ(extractor, url) {
  const k = String(extractor || '').toLowerCase();
  for (const [p, n] of Object.entries(SERWISY)) if (k.startsWith(p)) return n;
  try {
    const h = new URL(url).hostname.replace(/^www\.|^m\./, '');
    if (/youtu\.?be/.test(h)) return 'YouTube';
    if (/(^|\.)x\.com$/.test(h)) return 'X';
    for (const [p, n] of Object.entries(SERWISY)) if (h.includes(p)) return n;
    return h;
  } catch { return extractor || 'Internet'; }
}

// ---------- błędy yt-dlp po ludzku ----------
const ostatniBlad = (t) => (String(t || '').split('\n').reverse().find((x) => x.startsWith('ERROR:')) || String(t || '').trim().split('\n').pop() || '').slice(0, 400);
export function bladPoLudzku(stderr) {
  const t = String(stderr || '');
  const l = t.toLowerCase();
  if (/unsupported url/.test(l)) return 'Ten link nie prowadzi do filmu, który da się pobrać.';
  if (/sign in to confirm|not a bot/.test(l)) return 'YouTube chwilowo blokuje serwer. Dodaj ciasteczka poleceniem „wir ciasteczka” (instrukcja w README).';
  if (/age|inappropriate|confirm your age/.test(l) && /sign in|login|log in/.test(l)) return 'Film z ograniczeniem wieku – potrzebne ciasteczka zalogowanego konta („wir ciasteczka”).';
  if (/private|login required|log in|rate-limit reached|requested content is not available|cookies/.test(l)) return 'Serwis wymaga zalogowania (film prywatny albo serwis blokuje anonimowe pobieranie). Pomoże „wir ciasteczka”.';
  if (/no video formats|no video could be found|there is no video in this post/.test(l)) return 'W tym poście nie ma filmu (może to same zdjęcia).';
  if (/file is larger than max-filesize|max-filesize/.test(l)) return 'Film jest za duży (limit 2 GB). Wybierz niższą jakość.';
  if (/is live|live event|premieres in/.test(l)) return 'To transmisja na żywo albo premiera – pobierzesz ją, gdy się skończy.';
  if (/geo|not available in your country|in your country/.test(l)) return 'Film jest niedostępny w kraju serwera.';
  if (/video unavailable|404|not found|has been removed|does not exist|deleted/.test(l)) return 'Film jest niedostępny albo został usunięty.';
  if (/timed out|timeout|connection reset|temporary failure|name resolution/.test(l)) return 'Serwis nie odpowiada. Spróbuj za chwilę.';
  const e = t.split('\n').reverse().find((x) => x.startsWith('ERROR:'));
  return e ? e.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]+:\s*)?/, '').slice(0, 220) : 'Nie udało się pobrać. Spróbuj jeszcze raz.';
}

// ---------- uruchamianie programów ----------
function uruchom(cmd, args, { czas = LIMIT_CZASU, naLinie, zadanie } = {}) {
  return new Promise((ok) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    if (zadanie) zadanie.proces = p;
    let out = '', err = '', bufO = '', bufE = '';
    const linie = (buf, kawalek, cb) => {
      buf += kawalek; const czesci = buf.split(/\r?\n|\r/); buf = czesci.pop();
      for (const c of czesci) cb(c); return buf;
    };
    p.stdout.on('data', (c) => { const s = c.toString(); if (out.length < 4e6) out += s; if (naLinie) bufO = linie(bufO, s, naLinie); });
    p.stderr.on('data', (c) => { const s = c.toString(); err = (err + s).slice(-20000); if (naLinie) bufE = linie(bufE, s, naLinie); });
    const t = setTimeout(() => { p.kill('SIGKILL'); err += '\nERROR: timeout'; }, czas);
    p.on('error', (e) => { clearTimeout(t); ok({ kod: -1, out, err: err + '\nERROR: ' + e.message }); });
    p.on('close', (kod, sygnal) => { clearTimeout(t); if (zadanie) zadanie.proces = null; ok({ kod: sygnal ? -1 : kod, out, err }); });
  });
}
function argumentyWspolne() {
  const a = ['--ignore-config', '--no-playlist', '--no-warnings', '--no-colors', '--socket-timeout', '20', '--retries', '3',
    '--no-exec', '--no-cache-dir', '--max-filesize', String(MAX_PLIK)];
  if (fs.existsSync(CIASTKA)) a.push('--cookies', CIASTKA);
  return a;
}

// ---------- podgląd (szybka informacja o linku) ----------
const podgladyCache = new Map();
async function podglad(url) {
  const c = podgladyCache.get(url);
  if (c && teraz() - c.t < 10 * 60e3) return c.v;
  let r = await uruchom(YTDLP, [...argumentyWspolne(), '-J', '--', url], { czas: 60e3 });
  if (r.kod !== 0 && /unsupported url/i.test(r.err)) {
    const cel = await rozwinLink(url);
    if (cel && cel !== url && !doLogowania(cel)) r = await uruchom(YTDLP, [...argumentyWspolne(), '-J', '--', cel], { czas: 60e3 });
    else if (doLogowania(cel)) r.err = 'ERROR: login required';
  }
  if (r.kod !== 0) { console.error(`[podglad] ${url}: ${ostatniBlad(r.err)}`); throw Object.assign(new Error(bladPoLudzku(r.err)), { kod: 422 }); }
  let j; try { j = JSON.parse(r.out); } catch { throw Object.assign(new Error('Serwis zwrócił coś, czego nie rozumiem.'), { kod: 422 }); }
  if (j._type === 'playlist' && Array.isArray(j.entries)) j = j.entries.find(Boolean) || j;
  const wys = [...new Set((j.formats || []).map((f) => f.height).filter((h) => h && h >= 144))].sort((a, b) => b - a);
  const v = {
    tytul: (j.title || j.description || '').slice(0, 300), autor: j.uploader || j.channel || j.creator || null,
    serwis: serwisZ(j.extractor_key || j.extractor, url), czas: j.duration ? Math.round(j.duration) : null,
    miniatura: j.thumbnail || null, wysokosci: wys.slice(0, 8), na_zywo: !!j.is_live,
  };
  podgladyCache.set(url, { t: teraz(), v });
  if (podgladyCache.size > 200) podgladyCache.delete(podgladyCache.keys().next().value);
  return v;
}

// ---------- pobieranie ----------
const JAKOSCI = { najlepsza: null, '1080': 1080, '720': 720, '480': 480 };
const zadania = new Map(); // id -> { postep, etap, predkosc, eta, proces, anulowane }
const kolejka = [];
let trwa = 0;

export function argumentyPobrania(tryb, jakosc, katalog) {
  const a = [...argumentyWspolne(), '--newline', '--progress', '--no-simulate', '--no-part', '--no-mtime',
    '-o', path.join(katalog, 'plik.%(ext)s'),
    '--write-thumbnail', '--convert-thumbnails', 'jpg', '-o', 'thumbnail:' + path.join(katalog, 'mini.%(ext)s'),
    '--progress-template', 'download:WIRPOSTEP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s',
    '--print', 'before_dl:WIRINFO %(.{title,description,uploader,channel,creator,extractor_key,duration,width,height})j',
    '--print', 'after_move:WIRPLIK %(filepath)s'];
  if (tryb === 'audio') {
    a.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0', '--embed-metadata');
  } else {
    const h = JAKOSCI[jakosc] ?? null;
    // Najpierw H.264 (iPhone zapisuje go do Zdjęć bez kombinowania), potem rozdzielczość.
    const sort = h ? `res:${h},vcodec:h264,acodec:aac,ext:mp4:m4a` : 'vcodec:h264,res,acodec:aac,ext:mp4:m4a';
    a.push('-f', 'bv*+ba/b', '-S', sort, '--merge-output-format', 'mp4');
  }
  return a;
}

function nazwaPliku(tytul, serwis, ext) {
  const baza = String(tytul || serwis || 'film').replace(/#\S+/g, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60).trim() || 'film';
  return `${baza}.${ext}`;
}

async function ffprobe(plik) {
  const r = await uruchom(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', plik], { czas: 60e3 });
  try { return JSON.parse(r.out); } catch { return null; }
}

// Gwarancja zgodności z iPhone'em: wideo H.264/HEVC, dźwięk AAC/MP3, „faststart” (odtwarzanie od razu).
async function przygotujWideo(wej, wyj, z) {
  const info = await ffprobe(wej);
  const v = info?.streams?.find((s) => s.codec_type === 'video');
  const a = info?.streams?.find((s) => s.codec_type === 'audio');
  const vOk = v && ['h264', 'hevc'].includes(v.codec_name) && (v.codec_name !== 'h264' || !v.pix_fmt || v.pix_fmt === 'yuv420p' || v.pix_fmt === 'yuvj420p');
  const aOk = !a || ['aac', 'mp3'].includes(a.codec_name);
  const args = ['-hide_banner', '-nostdin', '-y', '-i', wej, '-map', '0:v:0?', '-map', '0:a:0?', '-dn', '-sn'];
  if (vOk) args.push('-c:v', 'copy'); else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2');
  if (vOk && v.codec_name === 'hevc') args.push('-tag:v', 'hvc1');
  if (aOk) args.push('-c:a', 'copy'); else args.push('-c:a', 'aac', '-b:a', '160k');
  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', wyj);
  if (!vOk) { z.etap = 'konwersja'; z.postep = 0; } else z.etap = 'obrobka';
  const dl = Number(info?.format?.duration) || 0;
  const r = await uruchom('nice', ['-n', '15', FFMPEG, ...args], {
    zadanie: z, naLinie: (l) => {
      const m = /^out_time_us=(\d+)/.exec(l);
      if (m && dl && !vOk) z.postep = Math.min(99, Math.round(Number(m[1]) / 1e4 / dl));
    },
  });
  if (r.kod !== 0) throw new Error('Nie udało się przygotować pliku dla iPhone\'a.');
  return { szer: v?.width || null, wys: v?.height || null, czas: dl ? Math.round(dl) : null };
}

function zaplanuj(id) { kolejka.push(id); nastepne(); }
function nastepne() {
  while (trwa < NARAZ && kolejka.length) {
    const id = kolejka.shift();
    const z = zadania.get(id);
    if (!z || z.anulowane) continue;
    trwa++;
    wykonaj(id).catch(() => {}).finally(() => { trwa--; nastepne(); });
  }
}

async function wykonaj(id) {
  const p = db.prepare('SELECT * FROM pobrania WHERE id = ?').get(id);
  const z = zadania.get(id);
  if (!p || !z) return;
  const kat = path.join(P_ROB, id);
  fs.mkdirSync(kat, { recursive: true });
  const koniec = (stan, pola = {}) => {
    const kol = Object.keys(pola);
    db.prepare(`UPDATE pobrania SET stan = ?${kol.map((k) => `, ${k} = ?`).join('')} WHERE id = ?`).run(stan, ...kol.map((k) => pola[k]), id);
  };
  try {
    if (wolneMiejsce() < MIN_WOLNE) throw new Error('Na serwerze kończy się miejsce. Usuń stare pobrania.');
    db.prepare("UPDATE pobrania SET stan = 'pobieranie' WHERE id = ?").run(id);
    z.etap = 'pobieranie'; z.postep = 0;
    let czesc = 0, ostatni = -1, info = null, plik = null;
    const sciagnij = (adres) => uruchom(YTDLP, [...argumentyPobrania(p.tryb, p.jakosc, kat), '--', adres], {
      zadanie: z,
      naLinie: (l) => {
        if (l.startsWith('WIRINFO ')) {
          try {
            info = JSON.parse(l.slice(8));
            const tytul = (info.title || info.description || '').slice(0, 300);
            db.prepare('UPDATE pobrania SET tytul = ?, autor = ?, serwis = ?, czas = ? WHERE id = ?')
              .run(tytul || null, info.uploader || info.channel || info.creator || null, serwisZ(info.extractor_key, p.url), info.duration ? Math.round(info.duration) : null, id);
          } catch { /* pomiń */ }
        } else if (l.startsWith('WIRPLIK ')) plik = l.slice(8).trim();
        else if (l.startsWith('WIRPOSTEP ')) {
          const [pob, cal, szac, pred, eta] = l.slice(10).split(' ').map((x) => (x === 'NA' || x === 'None' ? null : Number(x)));
          // osobna ścieżka dźwięku zaczyna liczenie od zera → kolejna część
          if (czesc === 0 || (pob != null && ostatni > 0 && pob < ostatni * 0.5)) czesc++;
          if (pob != null) ostatni = pob;
          const tot = cal || szac;
          const proc = tot ? Math.min(100, (pob / tot) * 100) : 0;
          // film + osobna ścieżka dźwięku: film to ~90% paska
          z.postep = Math.round(czesc <= 1 ? proc * (p.tryb === 'audio' ? 0.97 : 0.9) : 90 + proc * 0.08);
          z.predkosc = pred || null; z.eta = eta ?? null; z.etap = 'pobieranie';
        } else if (/^\[(Merger|ExtractAudio|FixupM3u8|FixupM4a|VideoConvertor|Metadata)\]/.test(l)) {
          z.etap = 'obrobka';
        }
      },
    });
    let r = await sciagnij(p.url);
    if (r.kod !== 0 && !z.anulowane && /unsupported url/i.test(r.err)) {
      const cel = await rozwinLink(p.url);
      if (cel && cel !== p.url && !doLogowania(cel)) { console.log(`[pobieranie] ${p.url} → ${cel}`); r = await sciagnij(cel); }
      else if (doLogowania(cel)) r.err = 'ERROR: login required';
    }
    if (r.kod !== 0 && !z.anulowane) console.error(`[pobieranie] ${p.url}: ${ostatniBlad(r.err)}`);
    if (z.anulowane) throw Object.assign(new Error('Anulowano.'), { anulowane: true });
    if (r.kod !== 0) throw new Error(bladPoLudzku(r.err));
    if (!plik || !fs.existsSync(plik)) {
      plik = fs.readdirSync(kat).filter((f) => f.startsWith('plik.')).map((f) => path.join(kat, f))[0] || null;
      if (!plik) throw new Error(bladPoLudzku(r.err));
    }
    const tytul = (info?.title || info?.description || '').slice(0, 300);
    const serwis = serwisZ(info?.extractor_key, p.url);
    let ext, mime, wynik, wym = {};
    if (p.tryb === 'audio') {
      ext = path.extname(plik).slice(1) || 'mp3'; mime = ext === 'mp3' ? 'audio/mpeg' : ext === 'm4a' ? 'audio/mp4' : 'application/octet-stream';
      wynik = plik;
    } else {
      wynik = path.join(kat, 'gotowy.mp4');
      wym = await przygotujWideo(plik, wynik, z);
      if (z.anulowane) throw Object.assign(new Error('Anulowano.'), { anulowane: true });
      ext = 'mp4'; mime = 'video/mp4';
    }
    const docel = path.join(P_PLIKI, `${id}.${ext}`);
    fs.renameSync(wynik, docel);
    let mini = 0;
    const m = fs.readdirSync(kat).find((f) => /^mini\.(jpg|jpeg)$/i.test(f));
    if (m) { fs.renameSync(path.join(kat, m), path.join(P_PLIKI, `${id}.jpg`)); mini = 1; }
    const st = fs.statSync(docel);
    koniec('gotowe', {
      plik: path.basename(docel), nazwa: nazwaPliku(tytul, serwis, ext), mime, rozmiar: st.size, mini,
      szer: wym.szer ?? info?.width ?? null, wys: wym.wys ?? info?.height ?? null,
      czas: wym.czas ?? (info?.duration ? Math.round(info.duration) : null), gotowe: teraz(), wygasa: teraz() + ZYCIE_PLIKU,
    });
  } catch (e) {
    koniec(e.anulowane ? 'anulowane' : 'blad', { blad: e.message });
  } finally {
    zadania.delete(id);
    fs.rm(kat, { recursive: true, force: true }, () => {});
  }
}

function usunPliki(id) {
  for (const f of fs.readdirSync(P_PLIKI)) if (f.startsWith(id + '.')) fs.rmSync(path.join(P_PLIKI, f), { force: true });
}

function sprzataj() {
  const t = teraz();
  for (const p of db.prepare("SELECT id FROM pobrania WHERE stan = 'gotowe' AND wygasa < ?").all(t)) {
    usunPliki(p.id); db.prepare("UPDATE pobrania SET stan = 'wygaslo' WHERE id = ?").run(p.id);
  }
  db.prepare("DELETE FROM pobrania WHERE utworzone < ? AND stan NOT IN ('kolejka','pobieranie','obrobka')").run(t - ZYCIE_WPISU);
  const znane = new Set(db.prepare("SELECT id FROM pobrania WHERE stan = 'gotowe'").all().map((p) => p.id));
  for (const f of fs.readdirSync(P_PLIKI)) if (!znane.has(f.split('.')[0])) fs.rmSync(path.join(P_PLIKI, f), { force: true });
}
sprzataj();
setInterval(sprzataj, 10 * 60e3).unref();

function doKlienta(p, dev) {
  const z = zadania.get(p.id);
  const o = {
    id: p.id, url: p.url, tryb: p.tryb, jakosc: p.jakosc, stan: p.stan, blad: p.blad, tytul: p.tytul, autor: p.autor,
    serwis: p.serwis || serwisZ(null, p.url), czas: p.czas, nazwa: p.nazwa, mime: p.mime, rozmiar: p.rozmiar, szer: p.szer, wys: p.wys,
    utworzone: p.utworzone, gotowe: p.gotowe, wygasa: p.wygasa,
  };
  if (z) Object.assign(o, { etap: z.etap, postep: z.postep, predkosc: z.predkosc, eta: z.eta, w_kolejce: kolejka.indexOf(p.id) + 1 || 0 });
  if (p.stan === 'gotowe') {
    const k = podpis(p.id, dev.id);
    o.plik_url = `/plik/${p.id}?u=${dev.id}&k=${k}`;
    if (p.mini) o.mini_url = `/mini/${p.id}?u=${dev.id}&k=${k}`;
  }
  return o;
}

// ---------- HTTP ----------
function cors(req) {
  const o = req.headers.origin;
  const h = { 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Max-Age': '86400', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Content-Disposition', Vary: 'Origin' };
  if (o && ORIGINS.includes(o)) h['Access-Control-Allow-Origin'] = o;
  return h;
}
function czytajJSON(req) {
  return new Promise((ok, zle) => {
    const k = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_JSON) { zle(Object.assign(new Error('Za duże'), { kod: 413 })); req.destroy(); } else k.push(c); });
    req.on('end', () => { try { ok(n ? JSON.parse(Buffer.concat(k).toString('utf8')) : {}); } catch { zle(Object.assign(new Error('Zły JSON'), { kod: 400 })); } });
    req.on('error', zle);
  });
}
function wyslijPlik(req, res, plik, mime, nazwa, pobierz, naglowki) {
  let st; try { st = fs.statSync(plik); } catch { res.writeHead(404, naglowki); return res.end(); }
  const rozm = st.size;
  const h = { ...naglowki, 'Content-Type': mime || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };
  if (nazwa) h['Content-Disposition'] = `${pobierz ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(nazwa)}`;
  const zakres = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (zakres && (zakres[1] || zakres[2])) {
    let a = zakres[1] ? Number(zakres[1]) : rozm - Number(zakres[2]);
    let b = zakres[1] && zakres[2] ? Number(zakres[2]) : rozm - 1;
    a = Math.max(0, a); b = Math.min(b, rozm - 1);
    if (a > b) { res.writeHead(416, { ...h, 'Content-Range': `bytes */${rozm}` }); return res.end(); }
    res.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${b}/${rozm}`, 'Content-Length': b - a + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(plik, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { ...h, 'Content-Length': rozm });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(plik).pipe(res);
}

async function obsluz(req, res) {
  const nag = cors(req);
  const send = (kod, obj) => { res.writeHead(kod, { ...nag, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, nag); return res.end(); }
  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/\/+$/, '') || '/';
  const ip = ipKlienta(req);

  if (p === '/zdrowie' || p === '/') return send(200, { ok: true, wersja: WERSJA, haslo: !!ust('haslo'), narzedzia: NARZ });

  if (p === '/polacz' && req.method === 'POST') {
    const blok = zablokowany(ip);
    if (blok) return send(429, { blad: `Za dużo błędnych prób. Spróbuj za ${blok} min.` });
    const b = await czytajJSON(req);
    const zapis = ust('haslo');
    if (!zapis) return send(503, { blad: 'Hasło nie jest jeszcze ustawione na serwerze (polecenie: wir haslo).' });
    if (!sprawdzHaslo(b.haslo, zapis)) { nieudana(ip); return send(401, { blad: 'Nieprawidłowe hasło.' }); }
    proby.delete(ip);
    const token = losowe(32);
    const nazwa = String(b.nazwa || 'Urządzenie').replace(/[\u0000-\u001f]/g, '').slice(0, 40) || 'Urządzenie';
    db.prepare('INSERT INTO urzadzenia (token, nazwa, utworzone, ostatnio) VALUES (?, ?, ?, ?)').run(sha(token), nazwa, teraz(), teraz());
    return send(200, { token });
  }

  // pliki: podpisany adres (działa w <a download>, <video> i fetch bez nagłówka)
  const mP = /^\/(plik|mini)\/([\w-]{6,40})$/.exec(p);
  if (mP && (req.method === 'GET' || req.method === 'HEAD')) {
    const dev = Number(u.searchParams.get('u')), k = u.searchParams.get('k') || '';
    const ok = dev && k.length === 32 && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(podpis(mP[2], dev).padEnd(32).slice(0, 32)))
      && db.prepare('SELECT 1 FROM urzadzenia WHERE id = ?').get(dev);
    if (!ok) return send(403, { blad: 'Brak dostępu.' });
    const r = db.prepare("SELECT * FROM pobrania WHERE id = ? AND stan = 'gotowe'").get(mP[2]);
    if (!r) return send(404, { blad: 'Plik już wygasł.' });
    if (mP[1] === 'mini') return wyslijPlik(req, res, path.join(P_PLIKI, `${r.id}.jpg`), 'image/jpeg', null, false, nag);
    return wyslijPlik(req, res, path.join(P_PLIKI, r.plik), r.mime, r.nazwa, u.searchParams.get('pobierz') === '1', nag);
  }

  const auth = String(req.headers.authorization || '');
  const dev = urzadzenieZTokenu(auth.startsWith('Bearer ') ? auth.slice(7) : null);
  if (!dev) return send(401, { blad: 'Połącz urządzenie hasłem.' });

  if (p === '/ja') return send(200, { id: dev.id, nazwa: dev.nazwa, wersja: WERSJA, narzedzia: NARZ, ciasteczka: fs.existsSync(CIASTKA), wolne: wolneMiejsce() });

  if (p === '/wyloguj' && req.method === 'POST') { db.prepare('DELETE FROM urzadzenia WHERE id = ?').run(dev.id); return send(200, { ok: true }); }

  if (p === '/podglad' && req.method === 'POST') {
    const b = await czytajJSON(req);
    const url = wyciagnijLink(b.url);
    if (!url) return send(400, { blad: 'To nie wygląda na link.' });
    return send(200, { url, ...(await podglad(url)) });
  }

  if (p === '/pobrania' && req.method === 'POST') {
    if (!NARZ.ytdlp) return send(503, { blad: 'Na serwerze brakuje yt-dlp. Uruchom: wir aktualizuj' });
    const b = await czytajJSON(req);
    const url = wyciagnijLink(b.url);
    if (!url) return send(400, { blad: 'To nie wygląda na link.' });
    const tryb = b.tryb === 'audio' ? 'audio' : 'wideo';
    const jakosc = Object.hasOwn(JAKOSCI, String(b.jakosc)) ? String(b.jakosc) : 'najlepsza';
    if (zadania.size >= 20) return send(429, { blad: 'Za dużo pobrań naraz. Poczekaj chwilę.' });
    // ten sam link w tym samym trybie już się pobiera albo jest gotowy → nie rób drugi raz
    const jest = db.prepare("SELECT * FROM pobrania WHERE url = ? AND tryb = ? AND jakosc = ? AND stan IN ('kolejka','pobieranie','obrobka','gotowe') ORDER BY utworzone DESC LIMIT 1").get(url, tryb, jakosc);
    if (jest) return send(200, doKlienta(jest, dev));
    const id = losowe(9);
    const c = podgladyCache.get(url)?.v;
    db.prepare('INSERT INTO pobrania (id, url, tryb, jakosc, stan, tytul, autor, serwis, czas, od, utworzone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, url, tryb, jakosc, 'kolejka', c?.tytul || null, c?.autor || null, c?.serwis || serwisZ(null, url), c?.czas || null, dev.id, teraz());
    zadania.set(id, { etap: 'kolejka', postep: 0, predkosc: null, eta: null, proces: null, anulowane: false });
    zaplanuj(id);
    return send(200, doKlienta(db.prepare('SELECT * FROM pobrania WHERE id = ?').get(id), dev));
  }

  if (p === '/pobrania' && req.method === 'GET') {
    const lista = db.prepare("SELECT * FROM pobrania WHERE stan != 'anulowane' ORDER BY utworzone DESC LIMIT 80").all();
    return send(200, { pobrania: lista.map((x) => doKlienta(x, dev)), wolne: wolneMiejsce() });
  }

  const mPob = /^\/pobrania\/([\w-]{6,40})$/.exec(p);
  if (mPob) {
    const r = db.prepare('SELECT * FROM pobrania WHERE id = ?').get(mPob[1]);
    if (!r) return send(404, { blad: 'Nie ma takiego pobrania.' });
    if (req.method === 'GET') return send(200, doKlienta(r, dev));
    if (req.method === 'DELETE') {
      const z = zadania.get(r.id);
      if (z) { z.anulowane = true; z.proces?.kill('SIGKILL'); const i = kolejka.indexOf(r.id); if (i >= 0) kolejka.splice(i, 1); }
      usunPliki(r.id);
      db.prepare('DELETE FROM pobrania WHERE id = ?').run(r.id);
      if (z && !z.proces) zadania.delete(r.id);
      return send(200, { ok: true });
    }
  }

  if (p === '/pobrania-wyczysc' && req.method === 'POST') {
    for (const r of db.prepare("SELECT id FROM pobrania WHERE stan NOT IN ('kolejka','pobieranie','obrobka')").all()) { usunPliki(r.id); db.prepare('DELETE FROM pobrania WHERE id = ?').run(r.id); }
    return send(200, { ok: true });
  }

  return send(404, { blad: 'Nie ma takiego adresu.' });
}

export const serwer = http.createServer((req, res) => {
  obsluz(req, res).catch((e) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(e.kod || 500, { ...cors(req), 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ blad: e.kod ? e.message : 'Błąd serwera.' }));
    if (!e.kod) console.error(e);
  });
});
serwer.requestTimeout = 0; // duże pliki
if (process.env.WIR_BEZ_STARTU !== '1') {
  serwer.listen(PORT, '127.0.0.1', () => console.log(`Wir ${WERSJA} na 127.0.0.1:${PORT}, yt-dlp ${NARZ.ytdlp || 'BRAK'}, ffmpeg ${NARZ.ffmpeg ? 'jest' : 'BRAK'}, deno ${NARZ.deno || 'brak'}`));
}
