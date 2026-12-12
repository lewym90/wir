# Wir

Wklejasz link z TikToka, Instagrama, YouTube, X, Facebooka, Reddita (i ok. 1800 innych serwisów), a Wir pobiera film
albo sam dźwięk. Bez reklam, na Twoim serwerze.

- Aplikacja: https://lewym90.github.io/wir/ (PWA – iPhone: Safari → Udostępnij → „Do ekranu początkowego”)
- Serwer: `serwer/` (Node 24 bez bibliotek + yt-dlp + ffmpeg + deno), na VPS pod `https://188-68-247-201.sslip.io/wir-api`

## Jak się używa
1. W TikToku/Instagramie: Udostępnij → Kopiuj link.
2. Otwórz Wir i dotknij czarnej dziury (iPhone pokaże „Wklej” – dotknij). Można też wkleić link w pole pod spodem.
3. Gdy będzie gotowe: **Zapisz w Zdjęciach** (iPhone) / **Zapisz** (Android, komputer).

Na Androidzie i Windowsie Wir pojawia się też w menu „Udostępnij” – link trafia do niego od razu.

## Instalacja i aktualizacja serwera (Termius, jako root)
```
curl -fsSL https://raw.githubusercontent.com/lewym90/wir/main/serwer/install.sh | bash
```
Przy pierwszej instalacji skrypt zapyta o hasło. Instalator dotyka tylko swoich rzeczy (`/opt/wir`, `/var/lib/wir`,
`/etc/wir.env`, usługa `wir`, zegar `wir-narzedzia`, polecenie `wir`, trasa `/etc/caddy/conf.d/wir.caddy`). Caddyfile
i inne aplikacje zostają bez zmian; jeśli Caddy nie przyjmie trasy, instalator ją wycofuje. Na końcu pokazuje, czy
Łącznik, Goniec, Sygnał i reszta dalej odpowiadają.

## Polecenia na serwerze
| Polecenie | Co robi |
|---|---|
| `wir stan` | czy działa, wersje, miejsce na dysku |
| `wir haslo` | zmiana hasła |
| `wir ciasteczka` | wklejasz cookies.txt – gdy Instagram/YouTube każą się zalogować |
| `wir ciasteczka usun` | usuwa ciasteczka |
| `wir narzedzia` | aktualizacja yt-dlp od razu (normalnie robi się sama co noc) |
| `wir aktualizuj` | nowa wersja Wiru z GitHuba |
| `wir dziennik` | ostatnie wpisy dziennika |

### Ciasteczka (tylko gdy trzeba)
Instagram i YouTube czasem blokują pobieranie z serwerów. Wtedy na komputerze w Chrome zainstaluj rozszerzenie
„Get cookies.txt LOCALLY”, wejdź na instagram.com (albo youtube.com) zalogowany, wyeksportuj plik, otwórz go w Notatniku,
skopiuj całość i na serwerze: `wir ciasteczka` → wklej → Enter → Ctrl+D. Najlepiej z zapasowego konta.

## Zasady
- Wideo zawsze jako MP4 H.264 + AAC (iPhone zapisuje je do Zdjęć). Gdy serwis ma tylko VP9/AV1, serwer przerabia plik.
- Jakość: Najlepsza (zwykle 1080p), 720p, 480p. Audio: MP3.
- Pliki leżą na serwerze 24 godziny, potem znikają (wpis w historii zostaje 30 dni). Limit 2 GB na film, zawsze min. 3 GB wolnego na dysku.
- Najwyżej 2 pobrania naraz (reszta czeka). Usługa ma niski priorytet procesora, więc nie spowalnia innych aplikacji.

## Testy
```
node test/serwer.test.mjs
```
(z atrapą yt-dlp, bez internetu)
