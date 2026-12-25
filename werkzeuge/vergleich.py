# -*- coding: utf-8 -*-
"""Alte gegen neue Erkennung mit den EIGENEN gespeicherten Wuerfen vergleichen, ohne Kameras und ohne
etwas an der laufenden App zu aendern (es wird nur gelesen).

Was geprueft wird:
  1. Wuerfe:      jeder Wurf aus testprotokoll/roh (Bild vorher + nachher je Kamera) laeuft durch den
                  kompletten Ablauf (Detector._step) der alten und der neuen camera.py. Wahrheit ist, was
                  im Spiel stehen blieb, also inklusive deiner Korrekturen.
  2. Licht/WLED:  dieselben leeren Bilder, aber mit Farbstich/Helligkeitssprung wie bei einem LED-Effekt,
                  ohne neuen Pfeil. Jeder "Pfeil", der dabei erkannt wird, ist ein Fehlalarm.
  3. Kalibrierung: die neue automatische Kalibrierung auf einem Board-Bild jeder Kamera, verglichen mit der
                  gespeicherten (von Hand gepruefte) kalibrierung.json. Bilder mit Gitter landen in --aus.

Aufruf (mit dem Python der App, im Repo-Ordner):
  python werkzeuge/vergleich.py                 alte Fassung = camera.py aus dem Zweig main (per git)
  python werkzeuge/vergleich.py --alt PFAD      alte Fassung aus einer Datei, z. B. sicherungen/.../camera.py (neben der Datei muss ihr kern/ liegen)
  Weitere: --neu PFAD, --daten ORDNER (dort liegen testprotokoll/ und kalibrierung.json), --anzahl N, --aus ORDNER

Lerndaten einer anderen Dartrunde (andere Pfeile, anderes Board) nachrechnen, nur Teil 1:
  python werkzeuge/vergleich.py --fremd dartrunde-lerndaten.zip      (ZIP aus "Lerndaten speichern" mit Bildern)
  python werkzeuge/vergleich.py --fremd <Datenordner>/lerndaten/fremd/<kennung>   (schon eingelesen)
"""
import argparse, glob, importlib.util, json, os, subprocess, sys, tempfile, threading, time

import cv2
import numpy as np

HIER = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HIER)


def daten_ordner():
    kand = [os.path.join(os.environ.get("LOCALAPPDATA", ""), "Dartrunde"), os.path.expanduser("~/.local/share/dartrunde"), REPO]
    for k in kand:
        if os.path.isdir(os.path.join(k, "testprotokoll", "roh")):
            return k
    return None


def lade(pfad, name):
    spec = importlib.util.spec_from_file_location(name, pfad)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    m.write_testlog_line = lambda o: None   # nie ins echte Protokoll schreiben
    return m


def feld(s, m):
    return "Miss" if not s else {1: "", 2: "D", 3: "T"}.get(m, "") + ("Bull" if s == 25 and m == 2 else str(s))


def lies_jsonl(*pfade):
    zeilen = []
    for f in pfade:
        if os.path.exists(f):
            for l in open(f, encoding="utf-8"):
                try:
                    zeilen.append(json.loads(l))
                except Exception:
                    pass
    return zeilen


class Quelle:
    """Woher Bilder, Kalibrierung und Wuerfe kommen: der eigene Datenordner oder Lerndaten einer anderen Dartrunde
    (ZIP aus "Lerndaten speichern" mit Bildern, oder der eingelesene Ordner lerndaten/fremd/<kennung>).
    Lerndaten enthalten nur den Ausschnitt um den Pfeil; das ganze Bild wird daraus wieder zusammengesetzt
    (ausserhalb des Ausschnitts gleichmaessig grau, vorher und nachher gleich, also keine Aenderung)."""

    def __init__(self, daten=None, fremd=None):
        self.boxes = {}
        if fremd:
            if fremd.lower().endswith(".zip"):
                import zipfile
                ziel = os.path.join(tempfile.gettempdir(), "dartrunde-fremd-" + os.path.basename(fremd)[:-4])
                with zipfile.ZipFile(fremd) as z:
                    for n in z.namelist():
                        if n == "lerndaten.json" or n == "ausschnitte.json" or (n.startswith("roh/") and n.endswith(".jpg") and ".." not in n):
                            z.extract(n, ziel)
                fremd = ziel
            meta = {}
            for f in ("lerndaten.json", "daten.json"):
                if os.path.exists(os.path.join(fremd, f)):
                    meta = json.load(open(os.path.join(fremd, f), encoding="utf-8"))
            self.calib = meta.get("kalibrierung") or {}
            self.zeilen = list(meta.get("zeilen") or []) + lies_jsonl(os.path.join(fremd, "wuerfe.jsonl"))
            if os.path.exists(os.path.join(fremd, "ausschnitte.json")):
                self.boxes = json.load(open(os.path.join(fremd, "ausschnitte.json"), encoding="utf-8"))
            self.roh, self.ordner, self.ausschnitte = os.path.join(fremd, "roh"), fremd, True
        else:
            self.calib = json.load(open(os.path.join(daten, "kalibrierung.json"), encoding="utf-8"))
            self.zeilen = lies_jsonl(os.path.join(daten, "lerndaten", "eigen.jsonl"), os.path.join(daten, "testprotokoll", "log.jsonl"))
            self.roh, self.ordner, self.ausschnitte = os.path.join(daten, "testprotokoll", "roh"), daten, False

    def bild(self, st, i, art):
        name = f"{st}_k{i}_{art}.jpg"
        img = cv2.imread(os.path.join(self.roh, name))
        b = self.boxes.get(name)
        if img is None or not b:
            return img
        W, H = b["size"]
        if b.get("box"):
            x, y, w, h = b["box"]
            vor = img if art == "vorher" else cv2.imread(os.path.join(self.roh, f"{st}_k{i}_vorher.jpg"))
            fill = np.median((vor if vor is not None else img).reshape(-1, 3), axis=0).astype(np.uint8)  # vorher und nachher gleich
            out = np.empty((H, W, 3), np.uint8)
            out[:] = fill
            out[y:y + h, x:x + w] = img[:h, :w]
            return out
        return cv2.resize(img, (W, H), interpolation=cv2.INTER_LINEAR)

    def stamps(self):
        return sorted({os.path.basename(f).split("_k")[0] for f in glob.glob(os.path.join(self.roh, "*_jetzt.jpg"))})

    def cams(self, st, art="jetzt"):
        return sorted(int(os.path.basename(f).split("_k")[1].split("_")[0]) for f in glob.glob(os.path.join(self.roh, f"{st}_k*_{art}.jpg")))


def wahrheit(zeilen):
    """id + Zeit -> Feld, wie es nach allen Korrekturen im Spiel stand."""
    zeilen = sorted(zeilen, key=lambda o: o.get("t", 0))
    wuerfe, letzter, gesehen = [], {}, set()
    for o in zeilen:
        key = (o.get("type"), o.get("id"), round(o.get("t", 0), 2))
        if key in gesehen:          # eigen.jsonl und log.jsonl enthalten dieselben Zeilen
            continue
        gesehen.add(key)
        if o.get("type") == "dart":
            w = {"id": o["id"], "t": o["t"], "soll": feld(o.get("s"), o.get("m")), "korrigiert": False}
            wuerfe.append(w)
            letzter[o["id"]] = w
        elif o.get("type") == "korrektur" and o.get("id") in letzter:
            n = o.get("nach", "")
            letzter[o["id"]]["soll"] = "Miss" if n in ("Miss", "0", "") else n
            letzter[o["id"]]["korrigiert"] = True
    return wuerfe


class FakeCam:
    def __init__(self, i, C):
        self.index, self.frame, self.gray, self.ok, self.cap, self.lock, self.C = i, None, None, True, None, threading.Lock(), C

    def set(self, img):
        self.frame = img
        self.gray = self.C.prep(img)


def neuer_detector(C, cams, calib, lern):
    D = C.Detector(cams)
    D.calib = json.loads(json.dumps(calib))
    D.autofix = False
    D.testlog = lambda ev: None
    D.cams = [FakeCam(i, C) for i in cams]
    if hasattr(D, "_tip_model"):     # neue Fassung: lernt waehrend des Durchlaufs, wie sie es live auch taete
        D._tip_samples, D._tip_fit = lern, None
    return D


def einschwingen(D, bilder):
    for _ in range(4):
        for c in D.cams:
            c.set(bilder[c.index])
        g = {c.index: c.gray for c in D.cams}
        if D.ref:
            D._step(g)
        else:
            D.reset()
    for _ in range(3):
        for c in D.cams:
            c.set(bilder[c.index])
        D._step({c.index: c.gray for c in D.cams})


def zeige_bilder(D, bilder, n=10):
    n0 = D.next_id
    for _ in range(n):
        for c in D.cams:
            c.set(bilder[c.index])
        D._step({c.index: c.gray for c in D.cams})
        ev = [e for e in D.events if e["id"] >= n0 and e["type"] in ("dart", "unsure", "takeout")]
        if ev:
            return ev[0]
    return None


def ergebnis(ev):
    if not ev:
        return "nichts"
    if ev["type"] == "dart":
        return feld(ev.get("s"), ev.get("m"))
    return ev["type"] + (":" + str(ev.get("reason")) if ev.get("reason") else "")


def tint(img, f, plus, verlauf=False):
    """Farbstich (Faktoren in BGR-Reihenfolge). verlauf=True: von links ohne bis rechts voller Stich, wie ein
    LED-Ring, der nur auf einer Seite in der neuen Farbe leuchtet."""
    a = img.astype(np.float32)
    b = a * np.array(f, np.float32) + plus
    if verlauf:
        w = np.linspace(0.0, 1.0, img.shape[1], dtype=np.float32)[None, :, None]
        b = a * (1 - w) + b * w
    return cv2.convertScaleAbs(b)


def passt_zeit(t, t0):
    """Bildname (Ortszeit des Dart-PCs) gegen Zeitstempel im Protokoll; Zeitzonen-Versatz in ganzen Stunden erlaubt."""
    return min(abs(t - t0 - k * 3600) for k in range(-14, 15)) < 3


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--alt")
    ap.add_argument("--neu", default=os.path.join(REPO, "camera.py"))
    ap.add_argument("--daten", help="Datenordner der App (dort liegen testprotokoll/ und kalibrierung.json)")
    ap.add_argument("--fremd", help="Lerndaten einer anderen Dartrunde: ZIP mit Bildern oder Ordner lerndaten/fremd/<kennung>")
    ap.add_argument("--anzahl", type=int, default=200)
    ap.add_argument("--aus", default=os.path.join(tempfile.gettempdir(), "dartrunde-vergleich"))
    a = ap.parse_args()

    daten = a.daten or (None if a.fremd else daten_ordner())
    if not daten and not a.fremd:
        sys.exit("Keine gespeicherten Wuerfe gefunden (Ordner testprotokoll/roh). Bitte --daten ORDNER angeben.")
    Q = Quelle(daten, a.fremd)
    alt = a.alt
    if not alt:
        # camera.py laedt seine Teile aus kern/ neben sich (Punkt 12): kern/ aus main mit auspacken
        alt_dir = os.path.join(tempfile.gettempdir(), "dartrunde_camera_main")
        alt = os.path.join(alt_dir, "camera.py")
        try:
            namen = ["camera.py"] + subprocess.check_output(["git", "-C", REPO, "ls-tree", "-r", "--name-only", "main", "kern"]).decode().split()
            for n in namen:
                ziel = os.path.join(alt_dir, *n.split("/"))
                os.makedirs(os.path.dirname(ziel), exist_ok=True)
                open(ziel, "wb").write(subprocess.check_output(["git", "-C", REPO, "show", "main:" + n]))
        except Exception:
            sys.exit("Konnte camera.py aus 'main' nicht holen. Bitte --alt PFAD angeben.")
    os.makedirs(a.aus, exist_ok=True)
    print(f"Daten: {Q.ordner}{' (Lerndaten, nur Ausschnitte um den Pfeil)' if Q.ausschnitte else ''}\nAlt:   {alt}\nNeu:   {a.neu}\n")

    A, N = lade(alt, "cam_alt"), lade(a.neu, "cam_neu")
    N.Detector.TIP_LEARN_PATH = os.path.join(a.aus, "spitzen_lernen_test.json")   # echte Lerndatei nicht anfassen
    calib = Q.calib
    stamps = Q.stamps()[-a.anzahl:]
    wuerfe = wahrheit(Q.zeilen)

    # ---------------- 1. Wuerfe
    print("1) Wuerfe nachrechnen (Wahrheit = was nach den Korrekturen im Spiel stand)")
    tab, lern, beispiel = [], [], None
    for st in stamps:
        cams = Q.cams(st)
        if not cams or any(str(i) not in calib for i in cams):
            continue
        vor = {i: Q.bild(st, i, "vorher") for i in cams}
        nach = {i: Q.bild(st, i, "jetzt") for i in cams}
        if any(v is None or v.ndim != 3 for v in list(vor.values()) + list(nach.values())):
            continue
        if not Q.ausschnitte:
            beispiel = beispiel or vor
        tid = int(st.split("-")[-1])
        t0 = time.mktime(time.strptime(st[:15], "%Y%m%d-%H%M%S"))
        w = min((w for w in wuerfe if w["id"] == tid and passt_zeit(w["t"], t0)), key=lambda w: abs(w["t"] - t0), default=None)
        zeile = {"st": st, "soll": w["soll"] if w else None, "korr": bool(w and w["korrigiert"])}
        for name, C, l in (("alt", A, None), ("neu", N, lern)):
            try:
                D = neuer_detector(C, cams, calib, l)
                einschwingen(D, vor)
                zeile[name] = ergebnis(zeige_bilder(D, nach))
            except Exception as e:
                zeile[name] = "FEHLER " + type(e).__name__ + ": " + str(e)[:60]
        tab.append(zeile)
        mark = "" if zeile["alt"] == zeile["neu"] else "   <-- anders"
        print(f"  {st}  im Spiel {str(zeile['soll']):>5}{' (korrigiert)' if zeile['korr'] else '             '}  alt {zeile['alt']:>6}  neu {zeile['neu']:>6}{mark}", flush=True)
    mit = [z for z in tab if z["soll"]]
    ra, rn = sum(z["alt"] == z["soll"] for z in mit), sum(z["neu"] == z["soll"] for z in mit)
    ka = [z for z in mit if z["korr"]]
    verl = {k: sum(1 for z in tab if z[k].startswith("unsure") or z[k] == "nichts") for k in ("alt", "neu")}
    print(f"\n  {len(tab)} Wuerfe, davon {len(mit)} mit bekanntem Ergebnis ({len(ka)} korrigiert)")
    print(f"  richtig: alt {ra}/{len(mit)}, neu {rn}/{len(mit)}")
    print(f"  nur korrigierte Wuerfe: alt {sum(z['alt'] == z['soll'] for z in ka)}/{len(ka)}, neu {sum(z['neu'] == z['soll'] for z in ka)}/{len(ka)}")
    print(f"  kein Pfeil gezaehlt (verloren): alt {verl['alt']}, neu {verl['neu']}")
    print("  Hinweis: Bei nicht korrigierten Wuerfen ist 'im Spiel' das, was die Fassung von damals erkannt hat.\n"
          "  Dort kann die neue nur gleich oder anders sein; anders heisst nicht automatisch falsch. Bilder ansehen.\n")
    if Q.ausschnitte:
        print("Licht- und Kalibriertest brauchen ganze Bilder und laufen nur mit dem eigenen Datenordner.")
        return

    # ---------------- 2. Licht / WLED
    print("2) Licht- und LED-Wechsel ohne Pfeil (jeder erkannte Pfeil = Fehlalarm)")
    effekte = {"rot": ((0.8, 0.85, 1.35), 10), "blau": ((1.35, 0.9, 0.8), 10), "gruen": ((0.85, 1.3, 0.85), 5),
               "gelb": ((0.8, 1.2, 1.25), 5), "lila": ((1.3, 0.8, 1.2), 5), "tuerkis": ((1.25, 1.2, 0.8), 5),
               "gruen-verlauf": ((0.8, 1.35, 0.8), 5, True), "lila-verlauf": ((1.35, 0.75, 1.25), 5, True),
               "heller": ((1.25, 1.25, 1.25), 15), "dunkler": ((0.6, 0.6, 0.6), 0)}
    proben = stamps[::max(1, len(stamps) // 16)][:16]   # ueber den ganzen Zeitraum verteilt (anderes Licht, andere Tage)
    fa = {"alt": 0, "neu": 0}
    n = 0
    for st in proben:
        cams = Q.cams(st, "vorher")
        vor = {i: Q.bild(st, i, "vorher") for i in cams}
        if not cams or any(v is None or v.ndim != 3 for v in vor.values()) or any(str(i) not in calib for i in cams):
            continue
        for en, eff in effekte.items():
            neu = {i: tint(v, *eff) for i, v in vor.items()}
            n += 1
            for name, C in (("alt", A), ("neu", N)):
                try:
                    D = neuer_detector(C, cams, calib, [])
                    einschwingen(D, vor)
                    if hasattr(D, "_peaks"):   # so tun, als haette sich vorher viel bewegt (Effekt springt um)
                        D._peaks = {i: 0.1 for i in cams}
                    r = ergebnis(zeige_bilder(D, neu, 12))
                except Exception as e:
                    r = "FEHLER " + str(e)[:40]
                if r not in ("nichts",) and not r.startswith("unsure") and not r.startswith("takeout"):
                    fa[name] += 1
                    print(f"  {st} {en:>7}: {name} erkennt {r}")
    print(f"  {n} Licht-Wechsel: Fehlalarme alt {fa['alt']}, neu {fa['neu']}\n")

    # ---------------- 3. Kalibrierung
    print("3) Neue automatische Kalibrierung gegen die gespeicherte")
    if not beispiel:
        print("  kein Board-Bild gefunden")
    for i, img in sorted((beispiel or {}).items()):
        H0 = np.array(calib[str(i)]["H"], np.float64)
        Hi0 = np.linalg.inv(H0)
        pts = np.array([[N.board_point(r, w) for r in (N.R_DOUT, N.R_DIN, N.R_TOUT, N.R_TIN, N.R_OBULL) for w in range(0, 360, 6)]], np.float64)
        p0 = cv2.perspectiveTransform(pts, Hi0)[0]
        hint = tuple(cv2.perspectiveTransform(np.array([[N.board_point((N.R_DIN + N.R_DOUT) / 2, 0)]], np.float64), Hi0)[0][0])
        try:
            # a) Nachjustieren (laeuft in der App von selbst, z. B. beim Zuruecksetzen), b) Neu kalibrieren per Tipp auf D20
            for art, kw in (("nachjustieren", {"prev_H": H0}), ("neu kalibrieren", {"hint": hint})):
                t = time.time()
                _, H, q = N.auto_calibrate(img, **kw)
                dt = time.time() - t
                p1 = cv2.perspectiveTransform(pts, np.linalg.inv(np.array(H, np.float64)))[0]
                d = np.linalg.norm(p1 - p0, axis=1)
                weg = "Struktur (neu)" if "inliers" in q else "Farben (wie bisher)"
                print(f"  Kamera {i}, {art}: {weg}, {dt:.1f} s, Abstand zur gespeicherten: im Mittel {d.mean():.1f} px, hoechstens {d.max():.1f} px")
            out = img.copy()
            for r in (N.R_DOUT, N.R_DIN, N.R_TOUT, N.R_TIN, N.R_OBULL, N.R_BULL):
                for HH, col in ((Hi0, (0, 255, 255)), (np.linalg.inv(np.array(H, np.float64)), (255, 0, 255))):
                    ring = np.array([[N.board_point(r, w) for w in range(0, 361, 2)]], np.float64)
                    cv2.polylines(out, [cv2.perspectiveTransform(ring, HH)[0].astype(np.int32)], False, col, 1, cv2.LINE_AA)
            cv2.imwrite(os.path.join(a.aus, f"kalibrierung_k{i}.jpg"), out)
        except Exception as e:
            print(f"  Kamera {i}: neue Kalibrierung FEHLGESCHLAGEN ({e}); die App wuerde dann die gespeicherte behalten")
    print(f"  Bilder (gelb = gespeichert, pink = neu): {a.aus}")
    print("  Faustregel: im Mittel bis ~3 px ist dieselbe Kalibrierung. Deutlich mehr: Bild ansehen. Liegt Pink neben\n"
          "  den Draehten, im Zweig STRUCT_FIRST = False setzen (dann wird wie bisher nur ueber die Farben gesucht).")


if __name__ == "__main__":
    main()
