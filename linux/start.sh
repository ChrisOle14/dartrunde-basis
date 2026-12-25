#!/usr/bin/env bash
# Startet Dartrunde: Server (mit Waechter) und Browser im Vollbild-Kioskmodus.
# --ohne-browser: nur den Server starten.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${DARTRUNDE_PORT:-8420}"
URL="http://127.0.0.1:$PORT/"
PY="$DIR/python/bin/python"; [ -x "$PY" ] || PY="$(command -v python3)"

laeuft() { "$PY" -c "import urllib.request as u; u.build_opener(u.ProxyHandler({})).open('${URL}api/settings', timeout=2)" >/dev/null 2>&1; }

# 1) Server mit Waechter starten, falls er noch nicht laeuft
if ! laeuft; then
  if systemctl --user cat dartrunde.service >/dev/null 2>&1; then
    systemctl --user start dartrunde.service
  else
    (cd "$DIR" && nohup "$PY" "$DIR/waechter.py" >/dev/null 2>&1 &)
  fi
fi
for _ in $(seq 60); do laeuft && break; sleep 1; done
[ "${1:-}" = "--ohne-browser" ] && exit 0

# 2) Bildschirm nicht abschalten (TV), soweit das unter X geht
command -v xset >/dev/null && [ -n "${DISPLAY:-}" ] && xset s off -dpms s noblank 2>/dev/null

# 3) TV-Ansicht im Vollbild. Am liebsten im eigenen TV-Fenster (linux/tv-fenster.py, WebKit aus dem System):
#    startet immer im Vollbild, Wischen vom oberen Rand minimiert, das Dartrunde-Symbol holt es zurueck.
#    Fehlt dafuer etwas (install.sh bietet es an), wie bisher ein Browser im Kiosk. DARTRUNDE_BROWSER=1 erzwingt den Browser.
#    Nach dem Einschalten scheitert der erste Start manchmal: bis zu 5-mal neu versuchen.
TVPY=""
if [ -z "${DARTRUNDE_BROWSER:-}" ]; then
  for p in /usr/bin/python3 python3; do
    command -v "$p" >/dev/null || continue
    "$p" -c 'import gi; gi.require_version("Gtk", "3.0"); gi.require_version("WebKit2", "4.1"); from gi.repository import Gtk, WebKit2'       >/dev/null 2>&1 && { TVPY="$p"; break; }
  done
fi
BROWSER=""
if [ -z "$TVPY" ]; then
  for b in microsoft-edge microsoft-edge-stable google-chrome google-chrome-stable chromium chromium-browser brave-browser firefox; do
    command -v "$b" >/dev/null && { BROWSER="$b"; break; }
  done
  [ -z "$BROWSER" ] && { command -v xdg-open >/dev/null && xdg-open "$URL"; exit 0; }
  PROFIL="$DIR/browser-profil"
  case "$(readlink -f "$(command -v "$BROWSER")")" in
    /snap/*) PROFIL="$HOME/snap/${BROWSER%%-*}/common/dartrunde-profil" ;;  # Snap darf nicht in versteckte Ordner
  esac
  # Ubuntu: /usr/bin/firefox bzw. chromium-browser sind nur Startskripte fuer die Snap-Version
  [ -x "/snap/bin/${BROWSER%%-*}" ] && PROFIL="$HOME/snap/${BROWSER%%-*}/common/dartrunde-profil"
  mkdir -p "$PROFIL"
fi

TVMUSTER="--kiosk.*$PORT|tv-fenster\.py.*$PORT"
kiosk_laeuft() { pgrep -u "$(id -u)" -f -- "$TVMUSTER" >/dev/null 2>&1; }

firefox_einstellungen() {
  # Autoplay erlauben. (Getestet 01.12.2026: weniger Hilfsprozesse/kleinerer Zwischenspeicher sparten nichts,
  # 1181 gegen 1189 MB nach 5 Minuten. Was hilft, ist der naechtliche Neustart unten.)
  printf 'user_pref("media.autoplay.default", 0);
user_pref("browser.shell.checkDefaultBrowser", false);
' > "$PROFIL/user.js"
  # Firefox merkt sich die Fenstergroesse. Wurde die TV-Ansicht einmal verkleinert (Linux-Mini-PC 02.12.2026: 500 x 120),
  # oeffnet sie danach immer so klein, auch im Kiosk. Darum die gemerkte Groesse vor jedem Start wegwerfen.
  rm -f "$PROFIL/xulstore.json"
}

browser_starten() {
  for _ in 1 2 3 4 5; do
    kiosk_laeuft && return 0
    if [ -n "$TVPY" ]; then
      nohup "$TVPY" "$DIR/linux/tv-fenster.py" "$URL" >/dev/null 2>&1 8>&- &
    elif [ "$BROWSER" = firefox ]; then
      firefox_einstellungen
      nohup firefox --kiosk --profile "$PROFIL" --no-remote "$URL" >/dev/null 2>&1 8>&- &
    else
      nohup "$BROWSER" --kiosk "$URL" --no-first-run --noerrdialogs --disable-session-crashed-bubble \
        --disable-infobars --password-store=basic --user-data-dir="$PROFIL" \
        --autoplay-policy=no-user-gesture-required >/dev/null 2>&1 8>&- &
    fi
    sleep 15
  done
}

# 4) Nachts frisch starten: Ein Browser, der tagelang dieselbe Seite zeigt, wird immer dicker (Speicher fehlt dann
#    der Erkennung; Linux-Mini-PC 01.12.2026: 2033 MB nach 3,7 Tagen, frisch ~1180 MB). Zwischen 4 und 5 Uhr, wenn seit mindestens 30 Minuten nichts mehr vor den Kameras passiert
#    ist, wird die TV-Ansicht einmal neu gestartet. Laeuft nur einmal (Sperrdatei), auch wenn start.sh oefter laeuft.
nachts_auffrischen() {
  local ruhig=0 heute=""
  while sleep 300; do
    local h; h="$(date +%H)"
    [ "$h" = "04" ] || { ruhig=0; continue; }
    [ "$heute" = "$(date +%F)" ] && continue
    if "$PY" -c "import json, urllib.request as u; d = json.load(u.build_opener(u.ProxyHandler({})).open('${URL}api/camera/status', timeout=3)); raise SystemExit(0 if (d.get('diag') or {}).get('ruhemodus') and not d.get('darts_on_board') else 1)" >/dev/null 2>&1; then
      ruhig=$((ruhig + 1))
    else
      ruhig=0
    fi
    if [ "$ruhig" -ge 6 ]; then
      heute="$(date +%F)"; ruhig=0
      pkill -u "$(id -u)" -f -- "$TVMUSTER" 2>/dev/null
      sleep 5
      browser_starten
    fi
  done
}

# 5) Dartrunde-Symbol angetippt, obwohl die TV-Ansicht schon offen ist: Meist ist sie dann minimiert oder kein
#    Vollbild mehr. Ein laufendes Fenster darf sich unter GNOME nicht selbst nach vorne holen (es kaeme nur
#    "Dartrunde ist bereit", Linux-Mini-PC 02.12.2026), ein frisch gestartetes schon. Darum (eigenes TV-Fenster und Browser):
#    die TV-Ansicht schliessen und frisch im Vollbild oeffnen. Der Server und das laufende Spiel bleiben.
#    Firefox braucht in diesem Zustand manchmal lange zum Beenden (Linux-Mini-PC 02.12.2026: nach 10 s noch offen), darum
#    nach 5 s hart beenden.
#    Mehrfaches Tippen: nur ein Aufruf darf gleichzeitig schliessen und starten, die anderen hoeren auf.
#    (Gestartete Fenster bekommen die Sperre nicht mit: 8>&-, sonst hielte der Browser sie fest.)
exec 8>"${XDG_RUNTIME_DIR:-/tmp}/dartrunde-start.lock"
command -v flock >/dev/null && ! flock -n 8 && exit 0
if kiosk_laeuft; then
  pkill -u "$(id -u)" -f -- "$TVMUSTER" 2>/dev/null
  for _ in $(seq 10); do kiosk_laeuft || break; sleep 0.5; done
  kiosk_laeuft && pkill -KILL -u "$(id -u)" -f -- "$TVMUSTER" 2>/dev/null
  for _ in $(seq 10); do kiosk_laeuft || break; sleep 0.5; done
fi
browser_starten
exec 8>&-
if command -v flock >/dev/null; then
  ( flock -n 9 || exit 0; nachts_auffrischen ) 9>"${XDG_RUNTIME_DIR:-/tmp}/dartrunde-auffrischen.lock" >/dev/null 2>&1 &
fi
