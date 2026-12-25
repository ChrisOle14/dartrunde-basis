"""Startet den Dartrunde-Server und haelt ihn am Leben.

Stuerzt der Server ab oder haengt er, wird er nach ein paar Sekunden neu gestartet.
Laeuft schon ein Server (z. B. zweimal auf die Verknuepfung geklickt), beendet sich
dieser Waechter einfach wieder.
"""
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("DARTRUNDE_PORT", "8420"))
URL = f"http://127.0.0.1:{PORT}/api/settings"
LOG = os.path.join(BASE, "waechter.log")


def alive(timeout=3):
    try:
        urllib.request.urlopen(URL, timeout=timeout).read()
        return True
    except Exception:
        return False


def log(msg):
    try:
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + msg + "\n")
        if os.path.getsize(LOG) > 200_000:  # Logdatei klein halten
            os.replace(LOG, LOG + ".alt")
    except Exception:
        pass


STATE = os.path.join(BASE, "update-status.json")


def rollback_if_update_broke():
    """Startet der Server direkt nach einem Update nicht mehr, kommt der alte Stand zurueck."""
    try:
        with open(STATE, encoding="utf-8") as f:
            st = json.load(f)
    except Exception:
        return False
    if st.get("confirmed") or time.time() - st.get("time", 0) > 3600:
        return False
    bdir = st.get("backup")
    if not bdir or not os.path.isdir(bdir):
        return False
    for root, _, fs in os.walk(bdir):
        for fn in fs:
            src = os.path.join(root, fn)
            shutil.copy2(src, os.path.join(BASE, os.path.relpath(src, bdir)))
    for rel in st.get("new") or []:
        try:
            os.remove(os.path.join(BASE, rel))
        except OSError:
            pass
    st.update({"rolled_back": True, "reason": "Server startete nach dem Update nicht", "confirmed": True})
    with open(STATE, "w", encoding="utf-8") as f:
        json.dump(st, f)
    log("Update zurueckgenommen: alter Stand wiederhergestellt")
    return True


def main():
    if alive():
        return  # es laeuft schon einer
    flags = 0x08000000 if os.name == "nt" else 0  # CREATE_NO_WINDOW
    restarts = []
    quick = 0
    while True:
        p = subprocess.Popen([sys.executable, os.path.join(BASE, "server.py")], cwd=BASE, creationflags=flags)
        started = time.time()
        log(f"Server gestartet (pid {p.pid})")
        for _ in range(40):  # bis zu 20 s hochfahren lassen
            if p.poll() is not None or alive(1):
                break
            time.sleep(0.5)
        misses = 0
        while p.poll() is None:
            time.sleep(5)
            misses = 0 if alive() else misses + 1
            if misses >= 3:  # 15 s keine Antwort: haengt
                log("Server antwortet nicht mehr, starte neu")
                p.kill()
                try:
                    p.wait(timeout=10)
                except Exception:
                    pass
                break
        if p.poll() is not None and alive(1):
            return  # ein anderer Server hat den Port, der laeuft also
        log(f"Server beendet (Code {p.poll()}), starte neu")
        if time.time() - started < 20:  # sofort wieder weg: kaputtes Update?
            quick += 1
            if quick >= 2 and rollback_if_update_broke():
                quick = 0
        else:
            quick = 0
        restarts = [t for t in restarts if time.time() - t < 60] + [time.time()]
        time.sleep(2 if len(restarts) < 5 else 15)  # nicht im Sekundentakt neu starten


if __name__ == "__main__":
    main()
