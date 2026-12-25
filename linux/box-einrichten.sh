#!/usr/bin/env bash
# Dartrunde: Bluetooth-Box am Dart-PC einrichten (Ansager + Spotify).
#   1) Box per Bluetooth koppeln und als Standard-Ausgabe setzen (der Ansager spricht dann dort)
#   2) Dartrunde schaltet "Musik leiser bei Ansagen" ein
# Musik: die offizielle Spotify-App am Dart-PC (sudo snap install spotify, einmal anmelden).
# spotifyd/librespot gehen nicht mehr: Spotify sperrt sie seit 2025 fuer neuere Konten ("audio key error").
# Aufruf:  bash linux/box-einrichten.sh     (nicht als root; sudo wird nur fuer die Pakete gefragt)
# Mehrfach ausfuehrbar. Rueckgaengig: bash linux/box-einrichten.sh --entfernen
set -euo pipefail

PORT="${DARTRUNDE_PORT:-8420}"
ok()   { printf '  \033[32m[ok]\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m[!]\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m[x]\033[0m %s\n' "$*"; exit 1; }
einstellung() {   # Dartrunde-Einstellung setzen (laeuft der Server nicht, nur Hinweis)
  curl -fsS -m 5 -X POST -H 'Content-Type: application/json' -d "$1" "http://127.0.0.1:$PORT/api/settings" >/dev/null 2>&1 \
    && ok "Dartrunde-Einstellung gesetzt" \
    || warn "Dartrunde laeuft gerade nicht. Starte es und fuehre dieses Skript danach noch einmal aus."
}

[ "$(id -u)" -eq 0 ] && fail "Bitte nicht als root starten, sondern als der Benutzer, der am Dart-PC angemeldet ist."

if [ "${1:-}" = "--entfernen" ]; then
  einstellung '{"box_ducken": false}'
  ok "Musik-Absenkung aus. Die Box bleibt gekoppelt (bluetoothctl remove <Adresse> loest sie)."
  exit 0
fi

echo; printf '  \033[33mBluetooth-Box fuer Dartrunde einrichten ...\033[0m\n\n'
command -v apt-get >/dev/null || fail "Dieses Skript ist fuer Debian/Ubuntu (apt). Auf anderen Systemen bitte melden."

# 1) Pakete: Bluetooth und Audio-Werkzeuge (pactl)
if pactl info 2>/dev/null | grep -qi pipewire; then BTPAKET="libspa-0.2-bluetooth"; else BTPAKET="pulseaudio-module-bluetooth"; fi
PAKETE="bluez pulseaudio-utils curl $BTPAKET"
echo "  Pakete: $PAKETE"
sudo apt-get update -qq && sudo apt-get install -y -qq $PAKETE >/dev/null || fail "Pakete konnten nicht installiert werden."
sudo systemctl enable --now bluetooth >/dev/null 2>&1 || true
ok "Pakete da"
# Neu gestartete Audio-Dienste, damit das Bluetooth-Modul geladen wird
systemctl --user restart wireplumber pipewire-pulse >/dev/null 2>&1 || true
sleep 2

# 2) Box koppeln
bluetoothctl show 2>/dev/null | grep -q "Powered" || fail "Kein Bluetooth-Adapter gefunden. Bitte einen USB-Bluetooth-Stick einstecken und neu starten."
bluetoothctl power on >/dev/null
bluetoothctl agent on >/dev/null 2>&1 || true
bluetoothctl default-agent >/dev/null 2>&1 || true
echo
echo "  Schalte jetzt die Box ein und halte die Bluetooth-Taste, bis sie blinkt (Kopplungsmodus)."
read -r -p "  Weiter mit Enter, sobald sie blinkt ... " _ </dev/tty
echo "  Suche 15 Sekunden ..."
bluetoothctl --timeout 15 scan on >/dev/null 2>&1 || true
mapfile -t GERAETE < <(bluetoothctl devices | sed -n 's/^Device \([0-9A-F:]\{17\}\) \(.*\)$/\1 \2/p')
[ "${#GERAETE[@]}" -gt 0 ] || fail "Keine Bluetooth-Geraete gefunden. Box im Kopplungsmodus? Skript noch einmal starten."
echo
i=1; for g in "${GERAETE[@]}"; do printf '   %d) %s\n' "$i" "${g#* }  (${g%% *})"; i=$((i+1)); done
read -r -p "  Nummer deiner Box: " NR </dev/tty
[[ "$NR" =~ ^[0-9]+$ ]] && [ "$NR" -ge 1 ] && [ "$NR" -le "${#GERAETE[@]}" ] || fail "Ungueltige Nummer."
MAC="${GERAETE[$((NR-1))]%% *}"
bluetoothctl pair "$MAC" >/dev/null 2>&1 || true      # manche Boxen sind schon gekoppelt
bluetoothctl trust "$MAC" >/dev/null
bluetoothctl connect "$MAC" >/dev/null || fail "Verbindung zur Box fehlgeschlagen. Kopplungsmodus noch an? Skript noch einmal starten."
ok "Box verbunden ($MAC)"

# 3) Box als Standard-Ausgabe, Hochqualitaets-Profil (A2DP), nicht das Telefonie-Profil
SINK=""
for _ in $(seq 20); do
  SINK="$(pactl list short sinks | awk '$2 ~ /^bluez/ {print $2; exit}')"
  [ -n "$SINK" ] && break; sleep 1
done
[ -n "$SINK" ] || fail "Die Box taucht nicht als Audio-Ausgabe auf. Bitte melden (pactl list short sinks)."
KARTE="$(pactl list short cards | awk '$2 ~ /^bluez/ {print $2; exit}')"
[ -n "$KARTE" ] && { pactl set-card-profile "$KARTE" a2dp-sink 2>/dev/null || pactl set-card-profile "$KARTE" a2dp_sink 2>/dev/null || true; }
pactl set-default-sink "$SINK"
ok "Ausgabe steht auf der Box"

# 4) Dartrunde: Musik bei Ansagen leiser
einstellung '{"box_ducken": true}'

echo
printf '  \033[32mFertig!\033[0m\n'
echo "  Musik: Am Dart-PC die Spotify-App installieren (sudo snap install spotify) und einmal anmelden."
echo "  Dann am Handy oder iPad in Spotify diesen PC als Lautsprecher waehlen. Bei Ansagen wird die Musik leiser."
echo
