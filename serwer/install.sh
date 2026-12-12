#!/usr/bin/env bash
# Instaluje (albo aktualizuje) serwer Wiru obok istniejących aplikacji.
# Dodaje tylko: /opt/wir (własny Node, yt-dlp, deno i kod), /var/lib/wir (historia i pliki), /etc/wir.env,
# użytkownika systemowego wir, usługę wir, zegar wir-narzedzia (nocna aktualizacja yt-dlp), polecenie wir
# i własną trasę /etc/caddy/conf.d/wir.caddy. Niczego innego nie zmienia. Przy błędzie trasy Caddy wycofuje ją.
# Uruchomienie (jako root): curl -fsSL https://raw.githubusercontent.com/lewym90/wir/main/serwer/install.sh | bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1
DIR=/opt/wir
DANE=/var/lib/wir
ENVF=/etc/wir.env

pytaj_o_haslo() {
  local H1 H2 O W=""
  if ! ( : </dev/tty ) 2>/dev/null; then
    echo "Nie mogę zapytać o hasło (brak terminala). Ustaw je poleceniem: wir haslo"; return 0
  fi
  exec 3</dev/tty
  while :; do
    read -rsp "Wymyśl hasło do Wiru (min. 4 znaki): " H1 <&3; echo
    [ "${#H1}" -ge 4 ] || { echo "Za krótkie, spróbuj jeszcze raz."; continue; }
    read -rsp "Wpisz je jeszcze raz: " H2 <&3; echo
    [ "$H1" = "$H2" ] && break
    echo "Hasła się różnią, spróbuj jeszcze raz."
  done
  if [ "${1:-}" = "zmiana" ]; then
    read -rp "Odłączyć wszystkie połączone urządzenia? Każde będzie musiało wpisać nowe hasło. (t/N): " O <&3
    [[ "$O" =~ ^[tT] ]] && W=--wyloguj-wszystkie
  fi
  exec 3<&-
  printf '%s' "$H1" | runuser -u wir -- env WIR_DANE="$DANE" "$DIR/node/bin/node" --no-warnings "$DIR/app/ustaw-haslo.mjs" $W
}

# pobiera plik z GitHuba i sprawdza sumę kontrolną; $1 adres, $2 adres sum (albo pusty), $3 nazwa w sumach, $4 cel
pobierz_sprawdz() {
  local URL=$1 SUMY=$2 NAZWA=$3 CEL=$4 T
  T=$(mktemp -d)
  curl -fsSL --retry 3 "$URL" -o "$T/plik"
  if [ -n "$SUMY" ]; then
    curl -fsSL --retry 3 "$SUMY" -o "$T/sumy"
    local OCZ; OCZ=$(grep -E "[ *]$NAZWA\$" "$T/sumy" | head -1 | cut -d' ' -f1)
    [ -z "$OCZ" ] && OCZ=$(head -1 "$T/sumy" | cut -d' ' -f1)
    [ "$(sha256sum "$T/plik" | cut -d' ' -f1)" = "$OCZ" ] || { rm -rf "$T"; echo "STOP: suma kontrolna $NAZWA się nie zgadza."; return 1; }
  fi
  mv "$T/plik" "$CEL"; rm -rf "$T"
}

main() {
[ "$(id -u)" -eq 0 ] || { echo "Uruchom jako root (sudo)."; exit 1; }
command -v caddy >/dev/null || { echo "STOP: ten skrypt wymaga działającego Caddy."; exit 2; }
CF=/etc/caddy/Caddyfile
grep -q 'conf.d' "$CF" || { echo "STOP: Caddyfile nie wczytuje conf.d. Nic nie zmieniam."; exit 2; }
IP=$(curl -4fsS https://api.ipify.org)
HOST="${IP//./-}.sslip.io"
WOLNE=$(df --output=avail -B1 / | tail -1)
[ "$WOLNE" -gt $((4 * 1024 * 1024 * 1024)) ] || { echo "STOP: na dysku jest mniej niż 4 GB wolnego. Nic nie zmieniam."; exit 2; }
mkdir -p "$DIR/bin" "$DANE"

# --- port: raz wybrany zostaje w /etc/wir.env ---
if [ -f "$ENVF" ] && grep -q '^PORT=' "$ENVF"; then PORT=$(grep '^PORT=' "$ENVF" | cut -d= -f2)
else
  PORT=18980
  while ss -ltnH "( sport = :$PORT )" | grep -q .; do PORT=$((PORT+1)); done
fi

case "$(uname -m)" in x86_64) ARCH=x64; YT=yt-dlp_linux; DENO=deno-x86_64-unknown-linux-gnu.zip ;;
  aarch64|arm64) ARCH=arm64; YT=yt-dlp_linux_aarch64; DENO=deno-aarch64-unknown-linux-gnu.zip ;;
  *) echo "STOP: nieznany procesor $(uname -m)"; exit 2 ;; esac

# --- ffmpeg (Łącznik zwykle już go zainstalował) i unzip; doinstalowywane tylko, jeśli ich brak ---
BRAK=()
command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null || BRAK+=(ffmpeg)
command -v unzip >/dev/null || BRAK+=(unzip)
if [ ${#BRAK[@]} -gt 0 ]; then
  echo "Doinstalowuję: ${BRAK[*]} (inne aplikacje nic nie tracą)..."
  apt-get update -qq >/dev/null 2>&1 || true
  timeout 900 apt-get install -y -qq --no-install-recommends "${BRAK[@]}" >/dev/null 2>&1 || { echo "STOP: nie udało się zainstalować: ${BRAK[*]}"; exit 2; }
fi

# --- własny Node 24 (nie dotyka systemowego ani innych aplikacji) ---
NODE="$DIR/node/bin/node"
if [ ! -x "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  echo "Pobieram Node.js 24 (tylko dla Wiru)..."
  TMPN=$(mktemp -d)
  curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt -o "$TMPN/SUMS"
  FILE=$(grep -o "node-v[0-9.]*-linux-$ARCH.tar.xz" "$TMPN/SUMS" | head -1)
  curl -fsSL "https://nodejs.org/dist/latest-v24.x/$FILE" -o "$TMPN/$FILE"
  (cd "$TMPN" && grep " $FILE\$" SUMS | sha256sum -c - >/dev/null) || { echo "STOP: suma kontrolna Node się nie zgadza."; exit 2; }
  rm -rf "$DIR/node"; mkdir -p "$DIR/node"
  tar -xJf "$TMPN/$FILE" -C "$DIR/node" --strip-components=1
  rm -rf "$TMPN"
fi
echo "Node: $("$NODE" -v)"

# --- yt-dlp (samodzielny plik, bez Pythona) ---
echo "Pobieram najnowszy yt-dlp..."
pobierz_sprawdz "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YT" \
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS" "$YT" "$DIR/bin/yt-dlp.nowy"
chmod 755 "$DIR/bin/yt-dlp.nowy"
if "$DIR/bin/yt-dlp.nowy" --version >/dev/null 2>&1; then mv -f "$DIR/bin/yt-dlp.nowy" "$DIR/bin/yt-dlp"
else rm -f "$DIR/bin/yt-dlp.nowy"; [ -x "$DIR/bin/yt-dlp" ] || { echo "STOP: yt-dlp nie uruchamia się na tym serwerze."; exit 2; }; fi
echo "yt-dlp: $("$DIR/bin/yt-dlp" --version)"

# --- deno (YouTube wymaga go do odszyfrowania filmów) ---
if [ ! -x "$DIR/bin/deno" ] || [ "${WIR_NOWE_DENO:-0}" = 1 ]; then
  echo "Pobieram deno (potrzebny do YouTube)..."
  TMPD=$(mktemp -d)
  if pobierz_sprawdz "https://github.com/denoland/deno/releases/latest/download/$DENO" \
      "https://github.com/denoland/deno/releases/latest/download/$DENO.sha256sum" "$DENO" "$TMPD/deno.zip" \
     && unzip -oq "$TMPD/deno.zip" -d "$TMPD" && "$TMPD/deno" --version >/dev/null 2>&1; then
    install -m 755 "$TMPD/deno" "$DIR/bin/deno"
  else echo "UWAGA: deno się nie zainstalował – TikTok/Instagram działają, YouTube może nie."; fi
  rm -rf "$TMPD"
fi

# --- kod serwera z GitHuba ---
echo "Pobieram najnowszą wersję Wiru z GitHuba..."
TMP=$(mktemp -d)
curl -fsSL https://codeload.github.com/lewym90/wir/tar.gz/main | tar -xz -C "$TMP"
rm -rf "$DIR/app"; mkdir -p "$DIR/app"
cp -r "$TMP"/wir-main/serwer/. "$DIR/app/"
rm -rf "$TMP"

# --- konto systemowe i dane ---
id wir >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$DANE" --shell /usr/sbin/nologin wir
mkdir -p "$DANE/cache" "$DANE/deno"
chown -R wir:wir "$DANE"; chmod 750 "$DANE"
( umask 077; printf 'PORT=%s\nWIR_DANE=%s\nWIR_YTDLP=%s\n' "$PORT" "$DANE" "$DIR/bin/yt-dlp" > "$ENVF" )

cat > /etc/systemd/system/wir.service <<EOF
[Unit]
Description=Wir — pobieranie filmów z każdej platformy
After=network-online.target
[Service]
User=wir
Group=wir
EnvironmentFile=$ENVF
Environment=PATH=$DIR/bin:/usr/local/bin:/usr/bin:/bin
Environment=HOME=$DANE
Environment=XDG_CACHE_HOME=$DANE/cache
Environment=DENO_DIR=$DANE/deno
WorkingDirectory=$DIR/app
ExecStart=$NODE --no-warnings $DIR/app/wir.mjs
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$DANE
ProtectHome=true
PrivateTmp=true
MemoryMax=1500M
Nice=10
CPUWeight=40
IOWeight=40
[Install]
WantedBy=multi-user.target
EOF

# --- nocna aktualizacja yt-dlp (serwisy ciągle coś zmieniają) ---
cat > /etc/systemd/system/wir-narzedzia.service <<EOF
[Unit]
Description=Wir — aktualizacja yt-dlp
After=network-online.target
[Service]
Type=oneshot
Nice=15
ExecStart=$DIR/bin/yt-dlp --ignore-config -U
EOF
cat > /etc/systemd/system/wir-narzedzia.timer <<'EOF'
[Unit]
Description=Wir — codzienna aktualizacja yt-dlp
[Timer]
OnCalendar=*-*-* 04:17
RandomizedDelaySec=30min
Persistent=true
[Install]
WantedBy=timers.target
EOF

# --- polecenie wir ---
cat > /usr/local/bin/wir <<EOF
#!/usr/bin/env bash
# Wir — polecenia serwera. Uruchamiaj jako root.
set -euo pipefail
DIR=$DIR; DANE=$DANE
$(declare -f pytaj_o_haslo)
[ "\$(id -u)" -eq 0 ] || { echo "Uruchom jako root (sudo)."; exit 1; }
. $ENVF
case "\${1:-pomoc}" in
  stan)
    systemctl is-active --quiet wir && echo "Usługa: działa" || echo "Usługa: NIE działa (wir dziennik)"
    curl -fsS --max-time 10 "http://127.0.0.1:\$PORT/zdrowie"; echo
    echo "yt-dlp: \$(\$DIR/bin/yt-dlp --version 2>/dev/null || echo brak)   deno: \$(\$DIR/bin/deno --version 2>/dev/null | head -1 || echo brak)"
    echo "Pliki: \$(du -sh \$DANE/pliki 2>/dev/null | cut -f1)   wolne na dysku: \$(df -h --output=avail / | tail -1 | tr -d ' ')"
    [ -f \$DANE/ciasteczka.txt ] && echo "Ciasteczka: są" || echo "Ciasteczka: brak" ;;
  haslo) pytaj_o_haslo zmiana ;;
  ciasteczka)
    if [ "\${2:-}" = "usun" ]; then rm -f \$DANE/ciasteczka.txt; echo "Ciasteczka usunięte."; exit 0; fi
    echo "Wklej zawartość pliku cookies.txt (format Netscape), potem Enter i Ctrl+D:"
    T=\$(mktemp); cat > "\$T"
    grep -qE '^(# Netscape|[^#].*\s(TRUE|FALSE)\s)' "\$T" || { rm -f "\$T"; echo "To nie wygląda na plik cookies.txt. Nic nie zmieniam."; exit 1; }
    install -o wir -g wir -m 600 "\$T" \$DANE/ciasteczka.txt; rm -f "\$T"
    echo "Ciasteczka zapisane. Będą używane przy każdym pobieraniu." ;;
  narzedzia) systemctl start wir-narzedzia.service; \$DIR/bin/yt-dlp --version ;;
  aktualizuj) curl -fsSL https://raw.githubusercontent.com/lewym90/wir/main/serwer/install.sh | bash ;;
  dziennik) journalctl -u wir -n "\${2:-40}" --no-pager ;;
  *) cat <<'POMOC'
wir stan                 – czy działa, wersje, miejsce na dysku
wir haslo                – zmiana hasła
wir ciasteczka           – wklej cookies.txt (gdy Instagram/YouTube każą się zalogować)
wir ciasteczka usun      – usuwa ciasteczka
wir narzedzia            – aktualizacja yt-dlp teraz (normalnie robi się sama co noc)
wir aktualizuj           – nowa wersja Wiru z GitHuba
wir dziennik [n]         – ostatnie wpisy dziennika
POMOC
  ;;
esac
EOF
chmod 755 /usr/local/bin/wir

# --- trasa w Caddy: tylko własny plik w conf.d ---
WC=/etc/caddy/conf.d/wir.caddy
printf 'handle_path /wir-api/* {\n\treverse_proxy 127.0.0.1:%s\n}\n' "$PORT" > "$WC"
chown --reference="$CF" "$WC"; chmod 644 "$WC"
if ! caddy validate --config "$CF" --adapter caddyfile >/dev/null 2>&1; then rm -f "$WC"; echo "STOP: Caddy nie przyjął trasy. Wycofałem ją, nic się nie zmieniło."; exit 2; fi

systemctl daemon-reload
systemctl enable wir >/dev/null 2>&1
systemctl enable --now wir-narzedzia.timer >/dev/null 2>&1
systemctl restart wir
if ! systemctl reload caddy; then
  rm -f "$WC"; systemctl reload caddy 2>/dev/null || true
  echo "STOP: Caddy nie przeładował konfiguracji. Wycofałem trasę Wiru, Twoje aplikacje działają jak wcześniej."
  journalctl -u caddy -n 3 --no-pager | cut -c1-200; exit 2
fi

sleep 3
echo
if curl -fsS --max-time 20 "https://$HOST/wir-api/zdrowie" -o /tmp/wir-zdrowie.json; then
  echo "Status: OK  $(cat /tmp/wir-zdrowie.json)"
  if grep -q '"haslo":false' /tmp/wir-zdrowie.json; then
    echo
    echo "=============================================="
    echo "  Teraz ustaw hasło do Wiru."
    echo "  Litery nie będą widoczne przy wpisywaniu, to normalne."
    echo "=============================================="
    pytaj_o_haslo
  else
    echo "Hasło jest już ustawione. Zmienisz je poleceniem: wir haslo"
  fi
else
  echo "Status: BŁĄD, https://$HOST/wir-api/zdrowie nie odpowiada."
  journalctl -u wir -n 15 --no-pager
fi
echo; echo "Twoje pozostałe aplikacje:"
for u in "https://$HOST/lacznik-api/zdrowie" "https://$HOST/goniec-api/zdrowie" "https://$HOST/sygnal-api/zdrowie" "https://$HOST/midgard-api/zdrowie" \
         "https://$HOST/smart-home-push/health" "https://planer.$HOST/" "https://dom.$HOST/" "https://$HOST/nav-tts/" "https://$HOST/trendo-api/zdrowie"; do
  echo "  $(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$u")  $u"
done
echo; echo "Wolne miejsce na dysku: $(df -h --output=avail / | tail -1 | tr -d ' ')"
echo "Aplikacja: https://lewym90.github.io/wir/"
echo; echo "WIR GOTOWY"
}
main </dev/null
