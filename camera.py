"""Dartrunde - Kameraerkennung fuer bis zu 3 USB-Kameras.

Ablauf:
  * Jede Kamera wird einmal kalibriert: 4 Punkte auf dem aeusseren Doppeldraht
    anklicken (Grenzen 20|1, 6|10, 3|19, 11|14). Daraus entsteht eine Homographie
    vom Kamerabild auf die Board-Ebene (Millimeter, Mitte = 0,0, 20 oben).
  * Im Betrieb wird jedes Bild mit einem Referenzbild verglichen.
      - kleine, stabile Aenderung  -> ein neuer Pfeil. Die Spitze ist der Punkt
        des Pfeils, der am naechsten am Board liegt (einstellbar je Kamera).
      - grosse Aenderung (Hand)    -> warten bis wieder Ruhe ist. Sieht das Board
        dann wieder aus wie leer, wurden die Pfeile gezogen ("takeout").
  * Ergebnisse landen als Ereignisse in einer Liste, die die App abfragt.
"""
import json
import math
import os
import re
import sys
import threading
import collections
import collections.abc
import time

import cv2
import numpy as np

# OpenCV verteilt einzelne Rechenschritte selbst auf alle Kerne. Bei 3 Kameras, die ohnehin nebeneinander laufen,
# kostet das Verteilen mehr als es bringt (Threads warten aktiv aufeinander). DARTRUNDE_CV_THREADS=0 = OpenCV entscheidet.
try:
    _cvt = int(os.environ.get("DARTRUNDE_CV_THREADS", "1"))
    if _cvt > 0:
        cv2.setNumThreads(_cvt)
except Exception:
    pass

BASE = os.path.dirname(os.path.abspath(__file__))

if BASE not in sys.path:   # fuer kern/ (die App setzt das schon, Werkzeuge wie werkzeuge/vergleich.py nicht immer)
    sys.path.insert(0, BASE)
from kern.speichern import json_sicher_speichern, json_sicher_laden  # noqa: E402  (stand frueher auch hier)

# Die Erkennung steht in kern/kamera_*.py (Punkt 12, 03.12.2026: frueher alles in dieser Datei). Die Teile laufen der
# Reihe nach in diesem Namensraum, genau so, als stuenden sie hier: gleiche Namen, gleiche globalen Variablen.
KAMERA_TEILE = ("kamera_grundlagen.py", "kamera_erkennung.py", "kamera_netz.py", "kamera_lernen.py", "kamera_spitze.py", "kamera_kalibrierung.py")
for _teil in KAMERA_TEILE:
    _teil = os.path.join(BASE, "kern", _teil)
    with open(_teil, encoding="utf-8") as _f:
        exec(compile(_f.read(), _teil, "exec"))
del _teil, _f
