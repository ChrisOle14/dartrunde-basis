#!/usr/bin/env bash
# Entfernt Dienst, Autostart und Verknuepfungen. Spieler und Statistik bleiben erhalten.
TARGET="${XDG_DATA_HOME:-$HOME/.local/share}/dartrunde"
[ -x "$TARGET/linux/stop.sh" ] && "$TARGET/linux/stop.sh" >/dev/null
systemctl --user disable dartrunde.service >/dev/null 2>&1
rm -f "$HOME/.config/systemd/user/dartrunde.service"
systemctl --user daemon-reload >/dev/null 2>&1
rm -f "${XDG_DATA_HOME:-$HOME/.local/share}/applications/dartrunde.desktop" \
      "${XDG_CONFIG_HOME:-$HOME/.config}/autostart/dartrunde.desktop" \
      "$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")/Dartrunde.desktop"
# Autodarts-Dienst wieder einschalten, falls der Installer ihn abgeschaltet hat
if [ -f "$TARGET/autodarts-dienste.txt" ]; then
  while read -r u; do [ -n "$u" ] && sudo systemctl enable --now "$u"; done < "$TARGET/autodarts-dienste.txt"
  rm -f "$TARGET/autodarts-dienste.txt"
fi
# Reiner Dart-PC: automatische Anmeldung und Bildschirm-Einstellungen wie vor der Installation
if [ -f "$TARGET/dart-pc.txt" ]; then
  [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] && [ -S "/run/user/$(id -u)/bus" ] && export DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u)/bus"
  while read -r art a b c; do
    case "$art" in
      gdm)   [ -f "$a.vor-dartrunde" ] && sudo mv -f "$a.vor-dartrunde" "$a" ;;
      datei) sudo rm -f "$a" ;;
      gs)    gsettings set "$a" "$b" "$c" 2>/dev/null ;;
    esac
  done < "$TARGET/dart-pc.txt"
  rm -f "$TARGET/dart-pc.txt"
  echo "Automatische Anmeldung und Bildschirm-Einstellungen zurueckgesetzt."
fi
command -v ufw >/dev/null && sudo -n true 2>/dev/null && { sudo ufw delete allow 8420/tcp; sudo ufw delete allow 8423/tcp; } >/dev/null 2>&1
echo "Autostart, Dienst und Verknuepfungen entfernt."
echo "Deine Daten liegen weiter unter $TARGET (dartrunde.db)."
