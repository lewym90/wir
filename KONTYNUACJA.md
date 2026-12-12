# Wir — notatki do kontynuacji

## Decyzje właściciela
- Własny zamiennik aplikacji „Black Hole Splitter” (za dużo reklam): wklejasz link, pobiera z każdej platformy. Do śmiesznych filmików z sieci.
- Ma być elegancko i „zajebiście”, a instalacja nie może wywalić żadnej innej aplikacji na serwerze.
- Serwer: ten sam VPS co Goniec, Łącznik, Sygnał (Caddy + conf.d, https://188-68-247-201.sslip.io).

## Technika
- Strona: GitHub Pages (main, root). `index.html`, `css/app.css`, `js/app.js`, `sw.js`, `manifest.webmanifest`, `ikony/`.
  Wersja w 4 miejscach: `js/app.js` (WERSJA), `sw.js` (WERSJA), `index.html` (?v=), `serwer/wir.mjs` (WERSJA).
- Serwer: `serwer/wir.mjs`, Node 24 bez bibliotek (node:http, node:sqlite). Port od 18980 (pierwszy wolny, zapisany w /etc/wir.env),
  usługa `wir` (użytkownik wir, ProtectSystem=strict, MemoryMax=1500M, Nice=10, CPUWeight=40), kod /opt/wir/app,
  narzędzia /opt/wir/bin (yt-dlp samodzielny plik, deno), Node /opt/wir/node, dane /var/lib/wir (wir.db, pliki/, robocze/, ciasteczka.txt).
- Trasa Caddy /etc/caddy/conf.d/wir.caddy → /wir-api. Zegar `wir-narzedzia.timer` co noc `yt-dlp -U`.
- Logowanie jak w Łączniku: jedno hasło (scrypt), urządzenie dostaje token na stałe. Pliki pod podpisanym adresem `/plik/ID?u=&k=` (HMAC), z Range.
- Pobieranie: yt-dlp `-f bv*+ba/b -S vcodec:h264,res,...` (H.264 przed rozdzielczością), potem ffmpeg: kopiowanie albo przerobienie na H.264/AAC
  + faststart. Postęp z `--progress-template`, info z `--print before_dl`, plik z `--print after_move`. Link zawsze po `--`, `--ignore-config --no-exec`.
  Odrzucane adresy prywatne/localhost. Kolejka: 2 naraz.
- iPhone: plik pobierany z wyprzedzeniem jako Blob, „Zapisz w Zdjęciach” = navigator.share({files}) (musi być w geście użytkownika).
  Android/Windows: share_target (GET ?url=&text=). Komputer: zwykłe pobranie (Content-Disposition attachment, `&pobierz=1`).
- Testy: `node test/serwer.test.mjs` z `test/atrapa-yt-dlp.py`.

## Stan
- 1.0.0: pierwsza wersja.
- 1.0.1: linki udostępniania (np. facebook.com/share/…) – gdy yt-dlp zwraca „Unsupported URL”, serwer idzie za przekierowaniami (UA przeglądarki, bez adresów prywatnych) i próbuje jeszcze raz z adresem docelowym; przekierowanie na logowanie = komunikat o ciasteczkach. Błędy yt-dlp trafiają do dziennika (`wir dziennik`). Pole linku ma 16 px (iPhone nie powiększa strony po dotknięciu).
