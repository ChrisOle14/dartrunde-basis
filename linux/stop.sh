#!/usr/bin/env bash
# Beendet den Dartrunde-Server (erst den Waechter, sonst startet er den Server gleich wieder)
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
systemctl --user stop dartrunde.service >/dev/null 2>&1
pkill -u "$(id -u)" -f "$DIR/waechter.py" >/dev/null 2>&1
pkill -u "$(id -u)" -f "$DIR/server.py" >/dev/null 2>&1
echo "Dartrunde beendet."
