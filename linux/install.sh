#!/usr/bin/env bash
# Dartrunde Installer fuer Linux: kopiert die App, legt ein eigenes Python (venv) mit OpenCV an,
# richtet Server-Dienst (systemd, Benutzer), Startmenue-Eintrag und Autostart im Vollbild ein.
# Aufruf:  bash linux/install.sh      (nicht als root, sudo wird nur fuer einzelne Schritte gefragt)
set -u
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="${XDG_DATA_HOME:-$HOME/.local/share}/dartrunde"
PY="$TARGET/python/bin/python"
PORT=8420
ok()   { printf '  \033[32m[ok]\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m[!]\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m[x]\033[0m %s\n' "$*"; exit 1; }
frage_echt() { local a; read -r -p "  $1 [j/N] " a 2>/dev/null </dev/tty || return 1; [[ "$a" =~ ^[jJyY] ]]; }
# Reiner Dart-PC: alle weiteren Fragen mit "ja" beantworten (ohne Rueckfrage: DARTRUNDE_DART_PC=1 bash Installieren.sh)
DARTPC="${DARTRUNDE_DART_PC:-}"
frage() { if [ -n "$DARTPC" ]; then echo "  $1 [j/N] j"; return 0; fi; frage_echt "$1"; }

[ "$(id -u)" -eq 0 ] && fail "Bitte nicht als root starten, sondern als der Benutzer, der am Dart-PC angemeldet ist."
echo; printf '  \033[33mDartrunde wird installiert ...\033[0m\n\n'

# 0) Reiner Dart-PC? Dann ohne weitere Fragen: automatisch anmelden, Bildschirm bleibt an, Kameras, Firewall.
if [ -z "$DARTPC" ] && frage_echt "Ist das ein reiner Dart-PC (nur fuer die Dartrunde)? Dann wird alles ohne weitere Fragen eingerichtet."; then
  DARTPC=1
fi
if [ -n "$DARTPC" ]; then
  echo "  Dafuer fragt der Computer jetzt einmal nach deinem Passwort (beim Tippen sieht man nichts)."
  sudo -v || fail "Ohne Passwort geht es nicht. Bitte den Installer neu starten."
  ( while kill -0 $$ 2>/dev/null; do sudo -n true 2>/dev/null; sleep 50; done ) &   # Passwort gilt bis zum Ende
fi
NEUSTART=""

# 1) Python 3.10+ mit venv
command -v python3 >/dev/null || fail "python3 fehlt. Debian/Ubuntu: sudo apt install python3 python3-venv"
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' || fail "Python 3.10 oder neuer noetig ($(python3 -V))."
if ! python3 -c 'import venv, ensurepip' 2>/dev/null; then
  warn "python3-venv fehlt."
  if command -v apt-get >/dev/null; then
    echo "  Wird jetzt installiert, dafuer fragt der Computer einmal nach deinem Passwort."
    sudo apt-get install -y python3-venv || fail "python3-venv konnte nicht installiert werden."
  else
    fail "Bitte python3-venv installieren (Debian/Ubuntu: sudo apt install python3-venv) und den Installer neu starten."
  fi
fi

# 2) Laeuft schon eine alte Version? Erst beenden
[ -x "$TARGET/linux/stop.sh" ] && "$TARGET/linux/stop.sh" >/dev/null 2>&1 && sleep 1

# 3) App-Dateien kopieren (Datenbank mit Spielern und Statistik bleibt unangetastet)
mkdir -p "$TARGET"
cp -f "$SRC/server.py" "$SRC/camera.py" "$SRC/waechter.py" "$SRC/requirements.txt" "$TARGET/"
[ -f "$SRC/LIESMICH.txt" ] && cp -f "$SRC/LIESMICH.txt" "$TARGET/"
[ -f "$SRC/lokal.json" ] && cp -f "$SRC/lokal.json" "$TARGET/"
rm -rf "$TARGET/static.neu" && cp -r "$SRC/static" "$TARGET/static.neu" && rm -rf "$TARGET/static" && mv "$TARGET/static.neu" "$TARGET/static"
# Programm-Module (kern/): wie static ganz ersetzen, damit keine alten Module liegen bleiben
[ -d "$SRC/kern" ] && rm -rf "$TARGET/kern.neu" && cp -r "$SRC/kern" "$TARGET/kern.neu" && rm -rf "$TARGET/kern" && mv "$TARGET/kern.neu" "$TARGET/kern"
mkdir -p "$TARGET/linux" && cp -f "$SRC"/linux/*.sh "$SRC"/linux/*.py "$TARGET/linux/" && chmod +x "$TARGET"/linux/*.sh
# Fertige Ansagen (stimme) und Finish-Videos: dazukopieren, eigene Dateien dort bleiben
for d in stimme finish-videos; do
  [ -d "$SRC/$d" ] && mkdir -p "$TARGET/$d" && cp -rf "$SRC/$d/." "$TARGET/$d/"
done
ok "App-Dateien kopiert nach $TARGET"

# 4) Eigenes Python (venv) mit OpenCV, Florian-Stimme und Verschluesselung fuers Online-Spiel
if [ ! -x "$PY" ]; then
  python3 -m venv "$TARGET/python" || fail "Python-Umgebung konnte nicht angelegt werden."
fi
ok "Python bereit ($("$PY" -V 2>&1))"
"$PY" -m pip install -q --upgrade pip >/dev/null 2>&1
# Alle Pakete in festen Versionen aus requirements.txt (dieselbe Liste wie unter Windows).
# Passt schon alles, ist das in Sekunden durch und braucht kein Internet.
echo "  ... Python-Pakete (OpenCV, Stimme, Unterschrift-Pruefung), beim ersten Mal ein paar Minuten"
PIPLOG="$TARGET/pip-installation.log"
if ! "$PY" -m pip install -q -r "$SRC/requirements.txt" >"$PIPLOG" 2>&1; then
  # Grund zeigen statt verschlucken (z. B. ein Paket, das es fuer dieses Python nicht gibt)
  warn "Python-Pakete nicht vollstaendig installiert. Grund: $(grep -i 'error' "$PIPLOG" | tail -n 1)"
  warn "Ganze Ausgabe: $PIPLOG"
fi
"$PY" -c 'import cv2' 2>/dev/null && ok "OpenCV bereit" || warn "OpenCV konnte nicht installiert werden. Die App laeuft trotzdem, nur ohne Kameras."
"$PY" -c 'import edge_tts' 2>/dev/null && ok "Florian-Stimme bereit" || warn "edge-tts fehlt noch, der Server laedt es spaeter selbst nach."
"$PY" -c 'import cryptography' 2>/dev/null && ok "Unterschrift-Pruefung bereit" || warn "cryptography fehlt: Updates koennen nicht geprueft werden. Bitte mit Internet den Installer nochmal starten."

# 5) Kameras: Benutzer muss in der Gruppe "video" sein
if getent group video >/dev/null && ! id -nG "$USER" | tr ' ' '\n' | grep -qx video; then
  warn "Du bist nicht in der Gruppe 'video', dann sieht die App keine Kameras."
  if frage "Mit sudo hinzufuegen (wirkt nach dem naechsten Anmelden)?"; then
    sudo usermod -aG video "$USER" && ok "Zur Gruppe 'video' hinzugefuegt (bitte einmal ab- und wieder anmelden)" && NEUSTART=1
  fi
else
  ok "Kamera-Zugriff passt"
fi

# 6) Autodarts belegt sonst die Kameras
if command -v systemctl >/dev/null && systemctl list-unit-files 2>/dev/null | grep -qi '^autodarts'; then
  warn "Autodarts ist als Dienst installiert und belegt die Kameras."
  if frage "Autodarts-Dienst abschalten (sudo, mit deinstallieren.sh umkehrbar)?"; then
    for u in $(systemctl list-unit-files 2>/dev/null | awk 'tolower($1) ~ /^autodarts/ {print $1}'); do
      sudo systemctl disable --now "$u" && echo "$u" >> "$TARGET/autodarts-dienste.txt"
    done
    ok "Autodarts startet nicht mehr automatisch"
  fi
fi

# 7) Handy-Fernbedienung (8420) und Online-Spiel (8423) in der Firewall freigeben
if command -v ufw >/dev/null; then
  if frage "Firewall (ufw): Ports 8420 (Handy) und 8423 (Online-Spiel) freigeben (sudo)?"; then
    sudo ufw allow 8420/tcp >/dev/null && sudo ufw allow 8423/tcp >/dev/null && ok "Firewall (ufw) freigegeben"
  fi
elif command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then
  if frage "firewalld ist aktiv. Ports 8420 und 8423 freigeben (sudo)?"; then
    sudo firewall-cmd -q --permanent --add-port=8420/tcp --add-port=8423/tcp && sudo firewall-cmd -q --reload && ok "Firewall (firewalld) freigegeben"
  fi
fi

# 8) Ohne Bildschirm (reiner Server): Benutzerdienst. Mit Bildschirm startet der Autostart den Server
#    in der Anmeldesitzung, nur dort darf "Feierabend" den PC ohne Passwort herunterfahren.
systemctl --user disable dartrunde.service >/dev/null 2>&1; rm -f "$HOME/.config/systemd/user/dartrunde.service"
if [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] && command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/dartrunde.service" <<UNIT
[Unit]
Description=Dartrunde Server
After=network-online.target

[Service]
WorkingDirectory=$TARGET
ExecStart=$PY $TARGET/waechter.py
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
UNIT
  systemctl --user daemon-reload
  systemctl --user enable dartrunde.service >/dev/null 2>&1
  ok "Server-Dienst eingerichtet (systemctl --user status dartrunde)"
  warn "Damit er auch ohne Anmeldung laeuft: sudo loginctl enable-linger $USER"
else
  systemctl --user daemon-reload >/dev/null 2>&1
  ok "Server startet beim Anmelden mit dem Autostart"
fi

# 8b) Eigenes TV-Fenster (linux/tv-fenster.py): braucht WebKit fuer Python und fuer die Finish-Videos (MP4) einen
#     H.264-Decoder. Fehlt etwas, wird es mit dem Paketmanager des Systems gleich mitinstalliert (sudo fragt nach dem Passwort).
#     Ohne bleibt es beim Browser im Kiosk (Firefox/Chrome), die App laeuft trotzdem.
tv_kann() { /usr/bin/python3 -c 'import gi; gi.require_version("Gtk", "3.0"); gi.require_version("WebKit2", "4.1"); from gi.repository import Gtk, WebKit2' >/dev/null 2>&1; }
tv_video() { command -v gst-inspect-1.0 >/dev/null && { gst-inspect-1.0 avdec_h264 || gst-inspect-1.0 openh264dec || gst-inspect-1.0 vah264dec; } >/dev/null 2>&1; }
if ! tv_kann || ! tv_video; then
  PAKETE=""; PM=""
  if command -v apt-get >/dev/null; then PM="sudo apt-get install -y"; PAKETE="python3-gi gir1.2-webkit2-4.1 gstreamer1.0-plugins-good gstreamer1.0-libav"
  elif command -v dnf >/dev/null; then PM="sudo dnf install -y"; PAKETE="python3-gobject webkit2gtk4.1 gstreamer1-plugins-good gstreamer1-plugin-libav"
  elif command -v pacman >/dev/null; then PM="sudo pacman -S --needed --noconfirm"; PAKETE="python-gobject webkit2gtk-4.1 gst-plugins-good gst-libav"
  elif command -v zypper >/dev/null; then PM="sudo zypper install -y"; PAKETE="python3-gobject typelib-1_0-WebKit2-4_1 gstreamer-plugins-good gstreamer-plugins-libav"
  fi
  if [ -n "$PM" ]; then
    echo "  Fuer das TV-Fenster und die Finish-Videos werden Pakete installiert ($PAKETE)."
    echo "  Dafuer fragt der Computer gleich einmal nach deinem Passwort."
    $PM $PAKETE || warn "Installation hat nicht ganz geklappt."
  fi
fi
if tv_kann; then
  ok "Eigenes TV-Fenster bereit"
  tv_video || warn "Finish-Videos (MP4) laufen im TV-Fenster erst mit einem H.264-Decoder (z. B. gstreamer1.0-libav)."
else
  warn "Kein eigenes TV-Fenster: Die TV-Ansicht laeuft im Browser (Firefox/Chrome) im Vollbild."
fi

# 8c) Reiner Dart-PC: beim Einschalten automatisch anmelden, Bildschirm nie abschalten oder sperren. Sonst steht nach
#     dem Einschalten der Anmeldebildschirm am TV, und nach 5 Minuten wird er schwarz und gesperrt.
#     Was geaendert wurde, steht in dart-pc.txt; deinstallieren.sh stellt es wieder her.
if [ -n "$DARTPC" ]; then
  MERK="$TARGET/dart-pc.txt"
  GDM=""; for f in /etc/gdm3/custom.conf /etc/gdm/custom.conf; do [ -f "$f" ] && { GDM="$f"; break; }; done
  if [ -n "$GDM" ]; then
    if ! grep -qE "^[[:space:]]*AutomaticLogin[[:space:]]*=[[:space:]]*$USER[[:space:]]*$" "$GDM" \
       || ! grep -qiE "^[[:space:]]*AutomaticLoginEnable[[:space:]]*=[[:space:]]*true" "$GDM"; then
      [ -f "$GDM.vor-dartrunde" ] || { sudo cp -p "$GDM" "$GDM.vor-dartrunde" && echo "gdm $GDM" >> "$MERK"; }
      sudo sed -i -E '/^[[:space:]]*AutomaticLogin(Enable)?[[:space:]]*=/d' "$GDM"
      if grep -q '^\[daemon\]' "$GDM"; then
        sudo sed -i "/^\[daemon\]/a AutomaticLoginEnable=true\nAutomaticLogin=$USER" "$GDM"
      else
        printf '\n[daemon]\nAutomaticLoginEnable=true\nAutomaticLogin=%s\n' "$USER" | sudo tee -a "$GDM" >/dev/null
      fi
      NEUSTART=1
    fi
    ok "Meldet sich beim Einschalten automatisch an"
  elif [ -d /etc/lightdm ]; then
    f=/etc/lightdm/lightdm.conf.d/50-dartrunde.conf
    if [ ! -f "$f" ]; then
      sudo mkdir -p /etc/lightdm/lightdm.conf.d \
        && printf '[Seat:*]\nautologin-user=%s\nautologin-user-timeout=0\n' "$USER" | sudo tee "$f" >/dev/null \
        && echo "datei $f" >> "$MERK" && NEUSTART=1
    fi
    ok "Meldet sich beim Einschalten automatisch an"
  else
    warn "Automatische Anmeldung bitte selbst einschalten (Einstellungen > Benutzer), sonst wartet der TV aufs Passwort."
  fi
  # Bildschirm (GNOME, z. B. Ubuntu): nie abschalten, nicht sperren, keine Bereitschaft. Unter X macht start.sh das mit xset.
  [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && [ -S "/run/user/$(id -u)/bus" ] && export DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u)/bus"
  if command -v gsettings >/dev/null && gsettings list-schemas 2>/dev/null | grep -qx org.gnome.desktop.session; then
    gs() {   # Schema Schluessel Wert; den alten Wert einmal merken
      gsettings list-keys "$1" 2>/dev/null | grep -qx "$2" || return 0
      grep -q "^gs $1 $2 " "$MERK" 2>/dev/null || echo "gs $1 $2 $(gsettings get "$1" "$2")" >> "$MERK"
      gsettings set "$1" "$2" "$3"
    }
    gs org.gnome.desktop.session idle-delay 0
    gs org.gnome.desktop.screensaver lock-enabled false
    gs org.gnome.desktop.screensaver ubuntu-lock-on-suspend false
    gs org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type nothing
    gs org.gnome.settings-daemon.plugins.power idle-dim false
    ok "Bildschirm bleibt an und wird nicht gesperrt"
  else
    warn "Bildschirm-Abschaltung und Sperre bitte selbst in den Einstellungen ausschalten."
  fi
fi

# 9) Startmenue, Desktop und Autostart (Vollbild-Browser)
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
AUTO="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
mkdir -p "$APPS" "$AUTO"
ENTRY="[Desktop Entry]
Type=Application
Name=Dartrunde
Comment=Dartrunde starten
Exec=$TARGET/linux/start.sh
Icon=applications-games
Terminal=false
Categories=Game;"
printf '%s\n' "$ENTRY" > "$APPS/dartrunde.desktop"
printf '%s\nX-GNOME-Autostart-enabled=true\n' "$ENTRY" > "$AUTO/dartrunde.desktop"
DESK="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
if [ -d "$DESK" ]; then
  printf '%s\n' "$ENTRY" > "$DESK/Dartrunde.desktop" && chmod +x "$DESK/Dartrunde.desktop"
  command -v gio >/dev/null && gio set "$DESK/Dartrunde.desktop" metadata::trusted true 2>/dev/null
fi
ok "Startmenue, Desktop-Verknuepfung und Autostart angelegt"

echo
printf '  \033[32mFertig! Dartrunde startet jetzt und ab sofort bei jedem Anmelden im Vollbild.\033[0m\n'
echo "  Zum Desktop: vom oberen Bildschirmrand nach unten wischen. Zurueck: Dartrunde-Symbol antippen."
echo "  Beenden: $TARGET/linux/stop.sh"
echo
if [ -n "$DARTPC" ] && [ -n "$NEUSTART" ]; then
  # Automatische Anmeldung und Kamera-Zugriff wirken erst nach einem Neustart
  printf '  \033[33mDer PC startet in 15 Sekunden neu, danach laeuft die Dartrunde von selbst (Strg+C bricht ab).\033[0m\n'
  sleep 15 && { sudo -n systemctl reboot 2>/dev/null || systemctl reboot; }
elif [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  nohup "$TARGET/linux/start.sh" >/dev/null 2>&1 &
else
  "$TARGET/linux/start.sh" --ohne-browser
  echo "  Kein Bildschirm in dieser Sitzung: Server laeuft, Oberflaeche unter http://localhost:$PORT/"
fi
