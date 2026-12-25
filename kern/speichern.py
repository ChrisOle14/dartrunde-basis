"""Wichtige JSON-Dateien sicher schreiben und laden (aus server.py, Punkt 12)."""
import json
import os
import time


# ---------------------------------------------------------------- sicher speichern
# Wichtige JSON-Dateien so schreiben, dass bei Absturz oder Stromausfall nie eine leere oder halbe Datei bleibt:
# erst <datei>.neu schreiben, flush + fsync, die bisherige gute Datei als <datei>.bak behalten, dann os.replace.
# server.py und camera.py nehmen beide diese Funktionen (frueher stand je eine Kopie in beiden Dateien).
def json_sicher_speichern(pfad, daten, **dump_args):
    tmp = pfad + ".neu"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(daten, f, **dump_args)
        f.flush()
        os.fsync(f.fileno())
    try:   # letzte gute Kopie behalten (eine kaputte alte Datei ueberschreibt die .bak nicht)
        with open(pfad, "rb") as f:
            alt = f.read()
        json.loads(alt.decode("utf-8"))
        with open(pfad + ".bak", "wb") as f:
            f.write(alt)
    except (OSError, ValueError):
        pass
    for i in range(5):   # Windows: kurz gesperrt (Virenscanner, gerade gelesen) -> nochmal versuchen
        try:
            os.replace(tmp, pfad)
            return
        except PermissionError:
            if i == 4:
                raise
            time.sleep(0.1)


def json_sicher_laden(pfad, ersatz=None):
    """JSON laden. Ist die Datei kaputt (leer, halb geschrieben), Meldung ins Log und die .bak nehmen."""
    try:
        with open(pfad, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return ersatz
    except (OSError, ValueError) as e:
        print(f"WARNUNG: {os.path.basename(pfad)} ist kaputt ({e}).")
    try:
        with open(pfad + ".bak", encoding="utf-8") as f:
            d = json.load(f)
        print(f"WARNUNG: {os.path.basename(pfad)}: nehme die letzte gute Kopie (.bak).")
        return d
    except (OSError, ValueError):
        print(f"WARNUNG: {os.path.basename(pfad)}: keine gute Kopie da, mache ohne weiter.")
        return ersatz
