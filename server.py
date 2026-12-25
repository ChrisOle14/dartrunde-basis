"""Dartrunde - lokaler Server fuer die Dart-App.

Nur Python-Standardbibliothek, keine Installation noetig.
Start:  python server.py   (danach http://localhost:8420 im Browser)
"""
import base64
import hashlib
import ipaddress
import json
import os
import secrets
import socket
import sqlite3
import threading
import time
import re
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

# Version dieses Stands (Datum, am selben Tag ein zweites Mal .2). Bei jeder Aenderung hochsetzen und in CHANGELOG.md eintragen.
VERSION = "2026.12.22.14"

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)  # eingebettetes Python sucht sonst nicht im App-Ordner

from kern.speichern import json_sicher_speichern  # noqa: E402


# Das Programm steht in kern/ (Punkt 12, 03.12.2026: frueher alles in dieser Datei). Die Teile laufen der Reihe nach
# in diesem Namensraum, genau so, als stuenden sie hier: gleiche Namen, gleiche globalen Variablen, gleiche Reihenfolge.
SERVER_TEILE = ("grundlagen.py", "daten.py", "licht.py", "geraete.py", "musik.py", "abend.py", "update.py", "ansager.py", "online.py", "konten.py", "online_konto.py", "routen.py")
for _teil in SERVER_TEILE:
    _teil = os.path.join(BASE, "kern", _teil)
    with open(_teil, encoding="utf-8") as _f:
        exec(compile(_f.read(), _teil, "exec"))
del _teil, _f


def main():
    init_db()
    try:
        pfeile_auf_gemischt()
        pfeile_automatik_neu()
    except Exception as e:  # nie den Start verhindern
        print("Pfeile auf gemischt:", e)
    if os.environ.get("DARTRUNDE_SELFTEST"):  # Probelauf beim Update: keine Kameras, kein Licht
        srv = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        srv.serve_forever()
        return
    threading.Thread(target=camera_start, daemon=True).start()
    threading.Thread(target=camera_watchdog, daemon=True).start()
    # Netz schneller rechnen (onnxruntime, Version aus requirements.txt): fehlt es nach einem Update, im Hintergrund
    # nachinstallieren. Ohne Internet oder bei Fehlern rechnet das Netz wie bisher mit OpenCV.
    threading.Thread(target=lambda: _pip_import("onnxruntime", "onnxruntime"), daemon=True).start()
    threading.Thread(target=backup_loop, daemon=True).start()
    threading.Thread(target=_voice_worker, daemon=True).start()
    if get_settings().get("wled_auto"):
        threading.Thread(target=wled_discover, daemon=True).start()
    threading.Thread(target=wled_boot_idle, daemon=True).start()
    threading.Thread(target=licht_auto_beim_start, daemon=True).start()
    remote_pin()  # PIN beim ersten Start anlegen
    remote_pair_code()
    threading.Thread(target=online_resume, daemon=True).start()
    threading.Thread(target=lern_upload_loop, daemon=True).start()
    threading.Thread(target=konten_loop, daemon=True).start()
    # Mit Handy-Fernbedienung im ganzen Heimnetz erreichbar (PIN-geschuetzt), sonst nur auf diesem PC
    host = os.environ.get("DARTRUNDE_HOST") or ("0.0.0.0" if get_settings().get("remote_enabled") else "127.0.0.1")
    if host != "127.0.0.1":
        threading.Thread(target=heim_https_start, daemon=True).start()
    srv = ThreadingHTTPServer((host, PORT), Handler)
    print(f"Dartrunde laeuft: http://localhost:{PORT}  (Beenden mit Strg+C)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
