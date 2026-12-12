// Wir — aplikacja. Wklejasz link, serwer pobiera, Ty zapisujesz do Zdjęć.
'use strict';
const WERSJA = '1.0.0';
const API = (localStorage.getItem('wir.api') || 'https://188-68-247-201.sslip.io/wir-api').replace(/\/+$/, '');
const $ = (s) => document.querySelector(s);
const el = {
  app: $('#aplikacja'), dziura: $('#dziura'), srodek: $('#srodek'), pasekKolo: $('#postep-pasek'), podpis: $('#podpis'),
  segment: $('.segment'), jakosci: $('.jakosci'), reczny: $('#reczny'), pole: $('#pole-link'), karta: $('#karta'),
  historia: $('#historia'), lista: $('#lista'), pusto: $('#pusto'), histInfo: $('#historia-info'),
  logowanie: $('#logowanie'), formLog: $('#form-logowanie'), haslo: $('#pole-haslo'), bladLog: $('#blad-logowania'), btnPolacz: $('#btn-polacz'),
  btnUst: $('#btn-ustawienia'), ust: $('#ustawienia'), ustTlo: $('#arkusz-tlo'), ustInfo: $('#ust-info'), ustWersja: $('#ust-wersja'),
  podglad: $('#podglad'), wideo: $('#podglad-wideo'), audio: $('#podglad-audio'), toast: $('#toast'), lot: $('#lot'),
};

const UA = navigator.userAgent;
const IOS = /iP(hone|ad|od)/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const MOBILNY = IOS || /Android/i.test(UA);
const PLIKI_SHARE = (() => { try { return !!navigator.canShare?.({ files: [new File(['x'], 'a.mp4', { type: 'video/mp4' })] }); } catch { return false; } })();
const KOLORY = { TikTok: '#fe2c55', Instagram: '#e1306c', YouTube: '#ff3b30', X: '#e8e8e8', Facebook: '#1877f2', Reddit: '#ff4500', Vimeo: '#1ab7ea',
  Twitch: '#9146ff', Threads: '#e8e8e8', Pinterest: '#e60023', SoundCloud: '#ff5500', Snapchat: '#fffc00', Bluesky: '#1185fe' };
const AKTYWNE = ['kolejka', 'pobieranie', 'obrobka'];

let token = localStorage.getItem('wir.token');
let ustawienia = { tryb: localStorage.getItem('wir.tryb') || 'wideo', jakosc: localStorage.getItem('wir.jakosc') || 'najlepsza' };
let pobrania = [];
let biezace = null;          // id pobrania pokazanego na karcie
let pokazanoGotowe = new Set();
const pliki = new Map();     // id -> File (pobrane z wyprzedzeniem, żeby „Zapisz” działało od jednego dotknięcia)
let odpytywanie = null;

// ---------- pomocnicze ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ikona = (n) => `<svg><use href="#i-${n}"/></svg>`;
const wibruj = (ms = 10) => { try { navigator.vibrate?.(ms); } catch { /* */ } };
function czasFilmu(s) { if (!s && s !== 0) return ''; s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; }
function rozmiar(b) { if (!b) return ''; if (b < 1e6) return `${Math.max(1, Math.round(b / 1e3))} kB`; if (b < 1e9) return `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0).replace('.', ',')} MB`; return `${(b / 1e9).toFixed(2).replace('.', ',')} GB`; }
function predkosc(b) { return b ? `${rozmiar(b)}/s` : ''; }
function zaIle(t) { const m = Math.round((t - Date.now()) / 60e3); if (m <= 0) return 'zaraz zniknie'; if (m < 60) return `zniknie za ${m} min`; return `zniknie za ${Math.round(m / 60)} godz.`; }
function ileTemu(t) {
  const s = (Date.now() - t) / 1e3;
  if (s < 60) return 'przed chwilą'; if (s < 3600) return `${Math.round(s / 60)} min temu`; if (s < 86400) return `${Math.round(s / 3600)} godz. temu`;
  const d = Math.round(s / 86400); return d === 1 ? 'wczoraj' : `${d} dni temu`;
}
function wyciagnijLink(t) { const m = String(t || '').match(/https?:\/\/[^\s<>"'`]+/i); return m ? m[0].replace(/[),.;!?\]]+$/, '') : null; }
function tytulZ(p) { const t = (p.tytul || '').replace(/\s#\S+/g, '').trim(); return t || (p.tryb === 'audio' ? 'Dźwięk bez tytułu' : 'Film bez tytułu'); }

let toastT;
function toast(t, ms = 2600) { el.toast.textContent = t; el.toast.classList.add('widoczny'); clearTimeout(toastT); toastT = setTimeout(() => el.toast.classList.remove('widoczny'), ms); }

async function api(sciezka, opt = {}) {
  const r = await fetch(API + sciezka, { ...opt, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) } });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token && sciezka !== '/polacz') { wyloguj(true); throw new Error('Połącz urządzenie ponownie.'); }
  if (!r.ok) throw new Error(j.blad || `Błąd serwera (${r.status})`);
  return j;
}

// ---------- gwiazdy (rysowane raz) ----------
function gwiazdy() {
  const c = $('#gwiazdy'), dpr = Math.min(devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight;
  c.width = w * dpr; c.height = h * dpr;
  const x = c.getContext('2d'); x.scale(dpr, dpr);
  let s = 7; const los = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const n = Math.round((w * h) / 2600);
  for (let i = 0; i < n; i++) {
    const r = los() ** 3 * 1.2 + .25, a = los() * .55 + .08;
    x.fillStyle = los() < .12 ? `rgba(255,214,170,${a})` : `rgba(235,235,245,${a})`;
    x.beginPath(); x.arc(los() * w, los() * h, r, 0, 6.283); x.fill();
  }
}

// ---------- czarna dziura ----------
function ustawDziure(stan, { postep = 0, tresc = 'wklej' } = {}) {
  el.dziura.dataset.stan = stan;
  el.pasekKolo.style.strokeDashoffset = String(100 - Math.max(0, Math.min(100, postep)));
  let h;
  if (tresc === 'wklej') h = `<svg class="srodek-ikona"><use href="#i-wklej"/></svg>`;
  else if (tresc === 'kropki') h = '<span class="kropki"><i></i><i></i><i></i></span>';
  else if (tresc === 'ok') h = '<svg class="srodek-ok"><use href="#i-ok"/></svg>';
  else if (tresc === 'blad') h = `<svg class="srodek-ikona"><use href="#i-x"/></svg>`;
  else h = `<span class="srodek-proc">${Math.round(postep)}<small>%</small></span>`;
  if (el.srodek.dataset.h !== h) { el.srodek.innerHTML = h; el.srodek.dataset.h = h; }
}

function lotDoDziury(tekst, zrodlo) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const d = el.dziura.getBoundingClientRect();
  const z = (zrodlo || el.dziura).getBoundingClientRect();
  el.lot.textContent = tekst.replace(/^https?:\/\/(www\.)?/, '');
  const lw = Math.min(el.lot.scrollWidth + 28, innerWidth * .7), lh = 32;
  const sx = z.left + z.width / 2 - lw / 2, sy = zrodlo && zrodlo !== el.dziura ? z.top + z.height / 2 - lh / 2 : d.bottom + 30;
  const cx = d.left + d.width / 2 - lw / 2, cy = d.top + d.height / 2 - lh / 2;
  el.lot.animate([
    { transform: `translate(${sx}px, ${sy}px) scale(1)`, opacity: 0 },
    { transform: `translate(${sx}px, ${sy - 12}px) scale(1)`, opacity: 1, offset: .18 },
    { transform: `translate(${cx + d.width * .28}px, ${cy + d.height * .05}px) scale(.55) rotate(-80deg)`, opacity: .9, offset: .62 },
    { transform: `translate(${cx}px, ${cy}px) scale(.04) rotate(-260deg)`, opacity: 0 },
  ], { duration: 900, easing: 'cubic-bezier(.5,0,.75,0)', fill: 'forwards' });
}

// ---------- tryby ----------
function pokazTryby() {
  el.segment.dataset.tryb = ustawienia.tryb;
  el.segment.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.tryb === ustawienia.tryb)));
  el.jakosci.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.jakosc === ustawienia.jakosc)));
  el.jakosci.classList.toggle('wylaczone', ustawienia.tryb === 'audio');
}
el.segment.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  ustawienia.tryb = b.dataset.tryb; localStorage.setItem('wir.tryb', ustawienia.tryb); pokazTryby(); wibruj(5);
});
el.jakosci.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  ustawienia.jakosc = b.dataset.jakosc; localStorage.setItem('wir.jakosc', ustawienia.jakosc); pokazTryby(); wibruj(5);
});

// ---------- start pobrania ----------
let zajete = false;
async function zacznij(tekst, zrodlo) {
  const url = wyciagnijLink(tekst);
  if (!url) { ustawDziure('blad', { tresc: 'blad' }); el.podpis.textContent = 'To nie wygląda na link'; wibruj([20, 40, 20]); setTimeout(odswiezDziure, 1600); return; }
  if (zajete) return; zajete = true;
  wibruj(12);
  lotDoDziury(url, zrodlo);
  ustawDziure('ssanie', { tresc: 'kropki' });
  el.podpis.textContent = 'Sprawdzam link…';
  el.pole.value = ''; el.pole.blur();
  try {
    const p = await api('/pobrania', { method: 'POST', body: JSON.stringify({ url, tryb: ustawienia.tryb, jakosc: ustawienia.jakosc }) });
    biezace = p.id;
    if (p.stan === 'gotowe') pokazanoGotowe.add(p.id), toast('Ten film już jest pobrany');
    scal(p); rysuj(); odpytuj();
  } catch (e) {
    ustawDziure('blad', { tresc: 'blad' }); el.podpis.textContent = e.message; wibruj([20, 40, 20]);
    setTimeout(odswiezDziure, 3500);
  } finally { zajete = false; }
}

async function wklejZeSchowka() {
  if (!token) return;
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch { /* brak zgody albo nieobsługiwane */ }
  if (wyciagnijLink(t)) return zacznij(t, el.dziura);
  el.podpis.textContent = t ? 'W schowku nie ma linku' : 'Wklej link w pole poniżej';
  el.pole.focus();
  setTimeout(() => { if (!AKTYWNE.includes(znajdz(biezace)?.stan)) odswiezDziure(); }, 2500);
}
el.dziura.addEventListener('click', wklejZeSchowka);
el.reczny.addEventListener('submit', (e) => { e.preventDefault(); if (el.pole.value.trim()) zacznij(el.pole.value, el.reczny); });
el.pole.addEventListener('paste', (e) => {
  const t = e.clipboardData?.getData('text');
  if (wyciagnijLink(t)) { e.preventDefault(); zacznij(t, el.reczny); }
});
document.addEventListener('paste', (e) => {
  if (e.target === el.pole || e.target === el.haslo || !token) return;
  const t = e.clipboardData?.getData('text'); if (wyciagnijLink(t)) { e.preventDefault(); zacznij(t, el.dziura); }
});
document.addEventListener('dragover', (e) => { if (token) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (!token) return; e.preventDefault();
  const t = e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain'); if (t) zacznij(t, el.dziura);
});

// ---------- stan z serwera ----------
const znajdz = (id) => pobrania.find((p) => p.id === id);
function scal(p) { const i = pobrania.findIndex((x) => x.id === p.id); if (i >= 0) pobrania[i] = p; else pobrania.unshift(p); }

async function wczytaj() {
  try {
    const j = await api('/pobrania');
    pobrania = j.pobrania;
    for (const p of pobrania) if (p.stan === 'gotowe' && !AKTYWNE.includes(p.stan)) pokazanoGotowe.add(p.id);
    rysuj();
    if (pobrania.some((p) => AKTYWNE.includes(p.stan))) odpytuj();
  } catch (e) { if (token) el.podpis.textContent = 'Serwer nie odpowiada'; }
}

function odpytuj() {
  if (odpytywanie) return;
  const krok = async () => {
    const aktywne = pobrania.filter((p) => AKTYWNE.includes(p.stan));
    if (!aktywne.length || !token) { odpytywanie = null; return; }
    try {
      const j = await api('/pobrania');
      const przed = new Map(pobrania.map((p) => [p.id, p.stan]));
      pobrania = j.pobrania;
      for (const p of pobrania) {
        if (p.stan === 'gotowe' && przed.get(p.id) && przed.get(p.id) !== 'gotowe' && !pokazanoGotowe.has(p.id)) gotowe(p);
        if (p.stan === 'blad' && AKTYWNE.includes(przed.get(p.id)) && p.id === biezace) wibruj([20, 40, 20]);
      }
      rysuj();
    } catch { /* spróbuj za chwilę */ }
    odpytywanie = setTimeout(krok, document.hidden ? 4000 : 700);
  };
  odpytywanie = setTimeout(krok, 400);
}

function gotowe(p) {
  pokazanoGotowe.add(p.id);
  wibruj([12, 60, 18]);
  if (p.id === biezace) {
    ustawDziure('gotowe', { tresc: 'ok' });
    setTimeout(() => { if (el.dziura.dataset.stan === 'gotowe') odswiezDziure(); }, 4200);
  }
  przygotujPlik(p);
}

// iPhone: pobierz plik z wyprzedzeniem → „Zapisz” otwiera menu udostępniania od jednego dotknięcia
async function przygotujPlik(p) {
  if (!PLIKI_SHARE || !MOBILNY || pliki.has(p.id) || !p.plik_url || (p.rozmiar || 0) > 450e6) return pliki.get(p.id);
  try {
    const r = await fetch(API + p.plik_url);
    if (!r.ok) throw new Error();
    const b = await r.blob();
    const f = new File([b], p.nazwa || (p.tryb === 'audio' ? 'dzwiek.mp3' : 'film.mp4'), { type: p.mime || b.type });
    pliki.set(p.id, f);
    if (pliki.size > 4) pliki.delete(pliki.keys().next().value);
    rysuj();
    return f;
  } catch { return null; }
}

async function zapisz(p, przycisk) {
  wibruj(8);
  if (PLIKI_SHARE && MOBILNY && (p.rozmiar || 0) <= 450e6) {
    let f = pliki.get(p.id);
    if (!f) {
      if (przycisk) { przycisk.disabled = true; przycisk.innerHTML = `<span class="kropki"><i></i><i></i><i></i></span>`; }
      f = await przygotujPlik(p);
      rysuj();
      if (!f) return toast('Nie udało się pobrać pliku. Spróbuj jeszcze raz.');
    }
    try { await navigator.share({ files: [f] }); return; }
    catch (e) {
      if (e.name === 'AbortError') return;
      if (e.name === 'NotAllowedError') return toast('Plik gotowy – dotknij „Zapisz” jeszcze raz');
    }
  }
  const a = document.createElement('a');
  a.href = API + p.plik_url + '&pobierz=1'; a.download = p.nazwa || ''; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  toast('Pobieranie rozpoczęte');
}

async function udostepnij(p) {
  const f = pliki.get(p.id) || await przygotujPlik(p);
  try { if (f && navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f] }); else await navigator.share({ title: tytulZ(p), url: p.url }); }
  catch (e) { if (e.name !== 'AbortError') toast('Nie udało się udostępnić'); }
}

function podglad(p) {
  if (!p.plik_url) return;
  const src = API + p.plik_url;
  const audio = p.tryb === 'audio';
  el.wideo.hidden = audio; el.audio.hidden = !audio;
  const m = audio ? el.audio : el.wideo;
  m.src = src; el.podglad.hidden = false; m.play().catch(() => {});
}
function zamknijPodglad() { el.wideo.pause(); el.audio.pause(); el.wideo.removeAttribute('src'); el.audio.removeAttribute('src'); el.wideo.load(); el.podglad.hidden = true; }
$('#podglad-zamknij').addEventListener('click', zamknijPodglad);
el.podglad.addEventListener('click', (e) => { if (e.target === el.podglad) zamknijPodglad(); });

async function usun(p) {
  wibruj(8);
  pobrania = pobrania.filter((x) => x.id !== p.id); pliki.delete(p.id);
  if (biezace === p.id) biezace = null;
  rysuj();
  try { await api('/pobrania/' + p.id, { method: 'DELETE' }); } catch (e) { toast(e.message); wczytaj(); }
}
async function ponow(p) {
  await usun(p);
  zacznij(p.url, el.dziura);
}

// ---------- rysowanie ----------
function odswiezDziure() {
  const p = znajdz(biezace);
  if (!p || !AKTYWNE.includes(p.stan)) {
    const inne = pobrania.find((x) => AKTYWNE.includes(x.stan));
    if (inne && !p) { biezace = inne.id; return odswiezDziure(); }
  }
  if (p && AKTYWNE.includes(p.stan)) {
    const s = p.serwis ? `<b>${esc(p.serwis)}</b> · ` : '';
    if (p.stan === 'kolejka' || p.etap === 'kolejka') { ustawDziure('ssanie', { tresc: 'kropki' }); el.podpis.innerHTML = p.w_kolejce > 0 ? `${s}czeka w kolejce` : `${s}sprawdzam link…`; }
    else if (p.etap === 'konwersja') { ustawDziure('ssanie', { postep: p.postep, tresc: 'proc' }); el.podpis.innerHTML = `${s}przerabiam na format iPhone'a`; }
    else if (p.etap === 'obrobka' || p.stan === 'obrobka') { ustawDziure('ssanie', { postep: 100, tresc: 'kropki' }); el.podpis.innerHTML = `${s}składam plik…`; }
    else if (!p.postep) { ustawDziure('ssanie', { tresc: 'kropki' }); el.podpis.innerHTML = `${s}łączę…`; }
    else { ustawDziure('ssanie', { postep: p.postep, tresc: 'proc' }); el.podpis.innerHTML = `${s}pobieram${p.predkosc ? ' · ' + predkosc(p.predkosc) : ''}`; }
    return;
  }
  if (el.dziura.dataset.stan === 'gotowe') { el.podpis.textContent = 'Gotowe'; return; }
  if (el.dziura.dataset.stan === 'blad' && p?.stan === 'blad') return;
  ustawDziure('spoczynek');
  el.podpis.textContent = 'Dotknij, aby wkleić link';
}

function miniatura(p) {
  const czas = p.czas ? `<span class="czas">${czasFilmu(p.czas)}</span>` : '';
  if (p.mini_url) return `<div class="miniatura" data-akcja="podglad" style="background-image:url('${esc(API + p.mini_url)}')">${czas}</div>`;
  return `<div class="miniatura">${ikona(p.tryb === 'audio' ? 'nuta' : AKTYWNE.includes(p.stan) ? 'zapisz' : 'graj')}</div>`;
}
function meta(p, pelna) {
  const czesci = [`<span class="serwis" style="--kolor:${KOLORY[p.serwis] || 'var(--zloto)'}">${esc(p.serwis || 'Internet')}</span>`];
  if (p.stan === 'gotowe') {
    if (p.rozmiar) czesci.push(rozmiar(p.rozmiar));
    if (pelna && p.wys && p.tryb !== 'audio') czesci.push(`${Math.min(p.wys, p.szer || p.wys)}p`);
    if (p.tryb === 'audio') czesci.push('MP3');
    if (!pelna) czesci.push(ileTemu(p.gotowe || p.utworzone));
  } else if (p.stan === 'wygaslo') czesci.push('plik wygasł');
  else if (AKTYWNE.includes(p.stan)) czesci.push(`<span class="stan-mini">${p.etap === 'konwersja' ? 'przerabiam ' + (p.postep || 0) + '%' : p.postep ? p.postep + '%' : 'w toku'}</span>`);
  else if (p.stan === 'blad') czesci.push('<span class="stan-mini zly">nie udało się</span>');
  return `<div class="meta">${czesci.join('<span aria-hidden="true">·</span>')}</div>`;
}

function rysujKarte() {
  const p = znajdz(biezace);
  if (!p) { el.karta.hidden = true; el.karta.dataset.id = ''; return; }
  let akcje = '', dodatek = '';
  if (AKTYWNE.includes(p.stan)) {
    const nieokr = !p.postep || p.etap === 'obrobka' || p.stan === 'kolejka';
    const proc = p.etap === 'konwersja' || !nieokr ? p.postep : 0;
    dodatek = `<div class="pasek ${nieokr && p.etap !== 'konwersja' ? 'nieokreslony' : ''}"><i style="width:${proc}%"></i></div>`;
    akcje = `<button class="btn-szklo" data-akcja="usun" aria-label="Anuluj">${ikona('x')}</button>`;
    akcje = `<div class="karta-akcje"><button class="btn-zloty" disabled>${p.eta ? 'jeszcze ' + czasFilmu(p.eta) : 'Pobieram…'}</button>${akcje}</div>`;
  } else if (p.stan === 'gotowe') {
    const gotowy = !PLIKI_SHARE || !MOBILNY || pliki.has(p.id) || (p.rozmiar || 0) > 450e6;
    const etykieta = IOS && p.tryb !== 'audio' ? 'Zapisz w Zdjęciach' : 'Zapisz';
    akcje = `<div class="karta-akcje">
      <button class="btn-zloty" data-akcja="zapisz">${gotowy ? ikona('zapisz') + etykieta : '<span class="kropki"><i></i><i></i><i></i></span>'}</button>
      <button class="btn-szklo" data-akcja="podglad" aria-label="Odtwórz">${ikona(p.tryb === 'audio' ? 'nuta' : 'graj')}</button>
      ${navigator.share && !IOS ? `<button class="btn-szklo" data-akcja="udostepnij" aria-label="Udostępnij">${ikona('udostepnij')}</button>` : ''}
    </div>`;
  } else if (p.stan === 'blad') {
    dodatek = `<p class="karta-blad">${esc(p.blad || 'Nie udało się pobrać.')}</p>`;
    akcje = `<div class="karta-akcje"><button class="btn-zloty" data-akcja="ponow">${ikona('ponow')}Spróbuj ponownie</button><button class="btn-szklo" data-akcja="usun" aria-label="Usuń">${ikona('kosz')}</button></div>`;
  } else { el.karta.hidden = true; el.karta.dataset.id = ''; return; }
  const h = `<div class="karta-gora">${miniatura(p)}<div class="karta-tekst"><p class="karta-tytul">${esc(tytulZ(p))}</p>${meta(p, true)}</div></div>${dodatek}${akcje}`;
  if (el.karta.dataset.h !== h) {
    const nowa = el.karta.dataset.id !== p.id;
    el.karta.innerHTML = h; el.karta.dataset.h = h; el.karta.dataset.id = p.id;
    if (nowa) { el.karta.hidden = true; void el.karta.offsetWidth; }
  }
  el.karta.hidden = false;
}

function rysujListe() {
  const lista = pobrania.filter((p) => p.id !== biezace || !el.karta.dataset.id);
  el.historia.hidden = !token;
  el.pusto.hidden = pobrania.length > 0;
  const n = pobrania.filter((p) => p.stan === 'gotowe').length;
  el.histInfo.textContent = n ? `${n} ${n === 1 ? 'plik' : n < 5 ? 'pliki' : 'plików'} na serwerze` : '';
  const h = lista.map((p) => `<li class="wiersz ${p.stan === 'wygaslo' ? 'wygasle' : ''}" data-id="${p.id}">
    ${miniatura(p)}
    <div class="karta-tekst"><p class="karta-tytul">${esc(tytulZ(p))}</p>${meta(p)}</div>
    <div class="wiersz-akcje">
      ${p.stan === 'gotowe' ? `<button class="ikona-btn zapisz" data-akcja="zapisz" aria-label="Zapisz">${ikona('zapisz')}</button>` : ''}
      ${p.stan === 'blad' || p.stan === 'wygaslo' ? `<button class="ikona-btn" data-akcja="ponow" aria-label="Pobierz ponownie">${ikona('ponow')}</button>` : ''}
      <button class="ikona-btn" data-akcja="usun" aria-label="${AKTYWNE.includes(p.stan) ? 'Anuluj' : 'Usuń'}">${ikona(AKTYWNE.includes(p.stan) ? 'x' : 'kosz')}</button>
    </div></li>`).join('');
  if (el.lista.dataset.h !== h) { el.lista.innerHTML = h; el.lista.dataset.h = h; }
}

function rysuj() { odswiezDziure(); rysujKarte(); rysujListe(); }

function akcja(e) {
  const b = e.target.closest('[data-akcja]'); if (!b) return;
  const id = b.closest('[data-id]')?.dataset.id || el.karta.dataset.id;
  const p = znajdz(id); if (!p) return;
  const a = b.dataset.akcja;
  if (a === 'zapisz') zapisz(p, b.classList.contains('btn-zloty') ? b : null);
  else if (a === 'podglad') podglad(p);
  else if (a === 'udostepnij') udostepnij(p);
  else if (a === 'usun') usun(p);
  else if (a === 'ponow') ponow(p);
}
el.karta.addEventListener('click', akcja);
el.lista.addEventListener('click', (e) => {
  const w = e.target.closest('.wiersz');
  if (w && !e.target.closest('[data-akcja]') && !matchMedia('(min-width: 980px)').matches) {
    biezace = w.dataset.id; rysuj(); el.karta.scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
  }
  akcja(e);
});

// ---------- logowanie ----------
function nazwaUrzadzenia() {
  if (/iPhone/.test(UA)) return 'iPhone'; if (IOS) return 'iPad'; if (/Android/.test(UA)) return /Mobile/.test(UA) ? 'Telefon z Androidem' : 'Tablet z Androidem';
  if (/Windows/.test(UA)) return 'Komputer z Windows'; if (/Mac/.test(UA)) return 'Mac'; return 'Urządzenie';
}
el.formLog.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.bladLog.textContent = ''; el.btnPolacz.disabled = true; el.btnPolacz.textContent = 'Łączę…';
  try {
    const j = await api('/polacz', { method: 'POST', body: JSON.stringify({ haslo: el.haslo.value, nazwa: nazwaUrzadzenia() }) });
    token = j.token; localStorage.setItem('wir.token', token); el.haslo.value = '';
    wibruj([10, 50, 14]);
    ekranGlowny();
  } catch (err) { el.bladLog.textContent = err.message === 'Failed to fetch' ? 'Serwer nie odpowiada.' : err.message; ustawDziure('blad', { tresc: 'blad' }); setTimeout(() => ustawDziure('spoczynek'), 1500); }
  finally { el.btnPolacz.disabled = false; el.btnPolacz.textContent = 'Połącz'; }
});
function wyloguj(cicho) {
  token = null; localStorage.removeItem('wir.token'); pobrania = []; pliki.clear(); biezace = null;
  zamknijUstawienia(); el.app.dataset.ekran = 'logowanie'; el.logowanie.hidden = false; el.btnUst.hidden = true; rysuj();
  if (!cicho) toast('Urządzenie odłączone');
}

// ---------- ustawienia ----------
async function otworzUstawienia() {
  el.ust.hidden = false; el.ustTlo.hidden = false; wibruj(5);
  el.ustWersja.textContent = `Wir ${WERSJA}`;
  el.ustInfo.innerHTML = '<dt>Serwer</dt><dd>sprawdzam…</dd>';
  try {
    const j = await api('/ja');
    const n = j.narzedzia || {};
    el.ustInfo.innerHTML = `
      <dt>Serwer</dt><dd class="ok">działa · ${esc(j.wersja)}</dd>
      <dt>yt-dlp</dt><dd class="${n.ytdlp ? '' : 'zle'}">${esc(n.ytdlp || 'brak')}</dd>
      <dt>YouTube (deno)</dt><dd class="${n.deno ? '' : 'zle'}">${n.deno ? 'gotowe' : 'brak'}</dd>
      <dt>Ciasteczka</dt><dd>${j.ciasteczka ? 'dodane' : 'brak'}</dd>
      <dt>Wolne miejsce</dt><dd>${rozmiar(j.wolne)}</dd>
      <dt>To urządzenie</dt><dd>${esc(j.nazwa)}</dd>`;
  } catch (e) { el.ustInfo.innerHTML = `<dt>Serwer</dt><dd class="zle">${esc(e.message === 'Failed to fetch' ? 'nie odpowiada' : e.message)}</dd>`; }
}
function zamknijUstawienia() { el.ust.hidden = true; el.ustTlo.hidden = true; }
el.btnUst.addEventListener('click', otworzUstawienia);
el.ustTlo.addEventListener('click', zamknijUstawienia);
$('#btn-wyloguj').addEventListener('click', async () => { try { await api('/wyloguj', { method: 'POST' }); } catch { /* */ } wyloguj(); });
$('#btn-wyczysc').addEventListener('click', async () => {
  try { await api('/pobrania-wyczysc', { method: 'POST' }); pobrania = pobrania.filter((p) => AKTYWNE.includes(p.stan)); pliki.clear(); if (!znajdz(biezace)) biezace = null; rysuj(); zamknijUstawienia(); toast('Historia wyczyszczona'); }
  catch (e) { toast(e.message); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { zamknijUstawienia(); if (!el.podglad.hidden) zamknijPodglad(); } });

// ---------- ekrany ----------
function ekranGlowny() {
  el.app.dataset.ekran = 'start'; el.logowanie.hidden = true; el.btnUst.hidden = false; el.historia.hidden = false;
  pokazTryby(); rysuj(); wczytaj().then(linkZAdresu);
}
function linkZAdresu() {
  const q = new URLSearchParams(location.search);
  const t = [q.get('url'), q.get('text'), q.get('title')].find((x) => wyciagnijLink(x));
  if (q.toString()) history.replaceState(null, '', location.pathname);
  if (t) setTimeout(() => zacznij(t, el.dziura), 350);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && token) wczytaj(); });
setInterval(() => { if (token && !document.hidden) rysujListe(); }, 60e3); // „x min temu”

gwiazdy();
let rT; addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(gwiazdy, 200); });
if (token) ekranGlowny(); else { el.app.dataset.ekran = 'logowanie'; el.logowanie.hidden = false; setTimeout(() => el.haslo.focus(), 400); }

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
