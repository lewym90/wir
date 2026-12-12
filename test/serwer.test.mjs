// Testy serwera Wiru z atrapą yt-dlp (bez internetu). Uruchomienie: node test/serwer.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TU = path.dirname(fileURLToPath(import.meta.url));
const DANE = fs.mkdtempSync(path.join(os.tmpdir(), 'wir-test-'));
process.env.WIR_DANE = DANE;
process.env.WIR_YTDLP = path.join(TU, 'atrapa-yt-dlp.py');
process.env.WIR_BEZ_STARTU = '1';
process.env.WIR_MIN_WOLNE = '0';
const W = await import('../serwer/wir.mjs');
W.db.prepare("INSERT INTO ustawienia (klucz, wartosc) VALUES ('haslo', ?)").run(W.hashHasla('tajne'));
await new Promise((ok) => W.serwer.listen(0, '127.0.0.1', ok));
const BAZA = `http://127.0.0.1:${W.serwer.address().port}`;
let TOKEN;
const api = async (p, opt = {}) => {
  const r = await fetch(BAZA + p, { ...opt, headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: 'Bearer ' + TOKEN } : {}), ...(opt.headers || {}) } });
  return { kod: r.status, j: await r.json().catch(() => null), r };
};
const czekaj = async (id) => {
  for (let i = 0; i < 200; i++) {
    const { j } = await api('/pobrania/' + id);
    if (!['kolejka', 'pobieranie', 'obrobka'].includes(j.stan)) return j;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw new Error('za długo');
};

test('wyciąganie linku z tekstu udostępnienia', () => {
  assert.equal(W.wyciagnijLink('Zobacz to! https://vm.tiktok.com/ZMabc123/ #fyp'), 'https://vm.tiktok.com/ZMabc123/');
  assert.equal(W.wyciagnijLink('(https://youtu.be/xyz).'), 'https://youtu.be/xyz');
  assert.equal(W.wyciagnijLink('http://127.0.0.1:18910/zdrowie'), null);
  assert.equal(W.wyciagnijLink('http://localhost/x'), null);
  assert.equal(W.wyciagnijLink('http://192.168.1.1/'), null);
  assert.equal(W.wyciagnijLink('file:///etc/passwd'), null);
  assert.equal(W.wyciagnijLink('bez linku'), null);
});

test('rozwijanie przekierowań nie idzie na adresy prywatne', async () => {
  assert.equal(await W.rozwinLink('http://127.0.0.1:1/x'), null);
  assert.equal(await W.rozwinLink('http://10.0.0.1/x'), null);
});

test('nazwy serwisów i błędy po ludzku', () => {
  assert.equal(W.serwisZ('TikTok', ''), 'TikTok');
  assert.equal(W.serwisZ('Twitter', ''), 'X');
  assert.equal(W.serwisZ(null, 'https://youtu.be/x'), 'YouTube');
  assert.match(W.bladPoLudzku('ERROR: [youtube] x: Sign in to confirm you’re not a bot'), /ciasteczka/);
  assert.match(W.bladPoLudzku('ERROR: Unsupported URL: https://x'), /nie prowadzi/);
});

test('argumenty: link zawsze po „--”, H.264 na pierwszym miejscu', () => {
  const a = W.argumentyPobrania('wideo', '720', '/tmp/x');
  assert.ok(a.includes('--no-exec') && a.includes('--ignore-config'));
  assert.equal(a[a.indexOf('-S') + 1].split(',')[0], 'res:720');
  assert.equal(W.argumentyPobrania('wideo', 'najlepsza', '/tmp/x')[a.indexOf('-S') + 1].split(',')[0], 'vcodec:h264');
});

test('hasło i dostęp', async () => {
  assert.equal((await api('/zdrowie')).j.haslo, true);
  assert.equal((await api('/pobrania')).kod, 401);
  assert.equal((await api('/polacz', { method: 'POST', body: JSON.stringify({ haslo: 'zle' }) })).kod, 401);
  const r = await api('/polacz', { method: 'POST', body: JSON.stringify({ haslo: 'tajne', nazwa: 'iPhone' }) });
  assert.equal(r.kod, 200); TOKEN = r.j.token;
  assert.equal((await api('/ja')).j.nazwa, 'iPhone');
});

test('CORS tylko dla GitHub Pages', async () => {
  const a = await fetch(BAZA + '/zdrowie', { headers: { origin: 'https://lewym90.github.io' } });
  assert.equal(a.headers.get('access-control-allow-origin'), 'https://lewym90.github.io');
  const b = await fetch(BAZA + '/zdrowie', { headers: { origin: 'https://zlo.example' } });
  assert.equal(b.headers.get('access-control-allow-origin'), null);
});

test('podgląd linku', async () => {
  const r = await api('/podglad', { method: 'POST', body: JSON.stringify({ url: 'patrz https://www.tiktok.com/@kot/video/1' }) });
  assert.equal(r.kod, 200);
  assert.equal(r.j.serwis, 'TikTok');
  assert.deepEqual(r.j.wysokosci, [1080, 720]);
});

test('pobranie filmu H.264 → MP4 gotowy dla iPhone\'a, z miniaturą i podpisanym adresem', async () => {
  const r = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'https://www.tiktok.com/@kot/video/2', tryb: 'wideo' }) });
  assert.equal(r.kod, 200);
  const g = await czekaj(r.j.id);
  assert.equal(g.stan, 'gotowe', g.blad);
  assert.equal(g.mime, 'video/mp4');
  assert.equal(g.nazwa, 'Kot gra na pianinie.mp4');
  assert.equal(g.serwis, 'TikTok');
  const plik = await fetch(BAZA + g.plik_url);
  assert.equal(plik.status, 200);
  assert.ok((await plik.arrayBuffer()).byteLength > 1000);
  const zakres = await fetch(BAZA + g.plik_url, { headers: { range: 'bytes=0-99' } });
  assert.equal(zakres.status, 206);
  assert.equal((await fetch(BAZA + g.mini_url)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(BAZA + g.plik_url.replace(/k=.*/, 'k=' + 'x'.repeat(32)))).status, 403);
  // ten sam link drugi raz → to samo pobranie
  const r2 = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'https://www.tiktok.com/@kot/video/2', tryb: 'wideo' }) });
  assert.equal(r2.j.id, r.j.id);
});

test('film w niezgodnym kodeku jest przerabiany na H.264', async () => {
  const r = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=vp9', tryb: 'wideo', jakosc: '720' }) });
  const g = await czekaj(r.j.id);
  assert.equal(g.stan, 'gotowe', g.blad);
  const { spawnSync } = await import('node:child_process');
  const plik = path.join(DANE, 'pliki', `${g.id}.mp4`);
  const v = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', plik], { encoding: 'utf8' }).stdout.trim();
  assert.equal(v, 'h264');
});

test('audio MP3', async () => {
  const r = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'https://soundcloud.com/a/b', tryb: 'audio' }) });
  const g = await czekaj(r.j.id);
  assert.equal(g.stan, 'gotowe', g.blad);
  assert.equal(g.mime, 'audio/mpeg');
  assert.match(g.nazwa, /\.mp3$/);
});

test('błąd serwisu pokazany po ludzku', async () => {
  const r = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'https://www.instagram.com/p/blad/' }) });
  const g = await czekaj(r.j.id);
  assert.equal(g.stan, 'blad');
  assert.match(g.blad, /zalogowania/);
  assert.equal((await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'nie link' }) })).kod, 400);
});

test('anulowanie trwającego pobrania', async () => {
  const r = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url: 'https://x.com/a/status/wolno' }) });
  await new Promise((ok) => setTimeout(ok, 600));
  assert.equal((await api('/pobrania/' + r.j.id, { method: 'DELETE' })).kod, 200);
  await new Promise((ok) => setTimeout(ok, 400));
  assert.equal((await api('/pobrania/' + r.j.id)).kod, 404);
  const lista = (await api('/pobrania')).j.pobrania;
  assert.ok(!lista.some((p) => p.id === r.j.id));
});

test('wylogowanie', async () => {
  assert.equal((await api('/wyloguj', { method: 'POST' })).kod, 200);
  assert.equal((await api('/ja')).kod, 401);
  W.serwer.close();
  setTimeout(() => process.exit(0), 300).unref();
});
