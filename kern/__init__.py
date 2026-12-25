"""Programm-Module von Dartrunde.

Hierher wandern nach und nach Teile aus server.py und camera.py (Punkt 12 der Projekt-Durchsicht, 03.12.2026).
Der Ordner kommt wie server.py mit jedem Update aufs Board und wird mitgeprueft (UPDATE_DIRS in server.py).

- speichern.py: echtes Modul (JSON-Dateien sicher schreiben und laden).
- kamera_*.py sind Teile von camera.py: camera.py laedt sie der Reihe nach in seinen eigenen Namensraum
  (Liste KAMERA_TEILE).
- Alle anderen Dateien sind Teile von server.py: server.py laedt sie der Reihe nach in seinen eigenen Namensraum
  (Liste SERVER_TEILE).
- Diese Teile haben deshalb keine eigenen Imports und lassen sich nicht einzeln importieren.
"""
