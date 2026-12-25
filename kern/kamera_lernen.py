"""Teil von camera.py: Lerndaten teilen, Wertungsgrenzen selbst lernen.

Laeuft im Namensraum von camera.py (camera.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus camera.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Lerndaten teilen
# Wuerfe und Korrekturen als Datei weitergeben (ohne Namen, Profilfotos, Netzwerkadressen) und fremde einlesen.
LERN_DIR = os.path.join(BASE, "lerndaten")
LERN_FORMAT = 1
LERN_MAX_UNPACKED = 700 * 1024 * 1024
_LERN_BILD = re.compile(r"^roh/\d{8}-\d{6}-\d+_k\d_(jetzt|vorher)\.jpg$")
_LERN_KENNUNG = re.compile(r"^[0-9a-f]{8}$")


def _lern_seed():
    """Beim ersten Mal das bisherige Testprotokoll als Grundstock uebernehmen."""
    eigen = os.path.join(LERN_DIR, "eigen.jsonl")
    if os.path.exists(eigen):
        return
    os.makedirs(LERN_DIR, exist_ok=True)
    src = os.path.join(LOG_DIR, "log.jsonl")
    with open(eigen, "w", encoding="utf-8") as out:
        if os.path.exists(src):
            with open(src, encoding="utf-8") as f:
                for ln in f:
                    try:
                        o = json.loads(ln)
                    except ValueError:
                        continue
                    o.pop("bild", None)
                    out.write(json.dumps(o, ensure_ascii=False) + "\n")


def _lern_read(path):
    out = []
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            for ln in f:
                try:
                    o = json.loads(ln)
                except ValueError:
                    continue
                if isinstance(o, dict):
                    out.append(o)
    return out


def _lern_count(lines):
    return {"wuerfe": sum(1 for o in lines if o.get("type") == "dart"),
            "korrekturen": sum(1 for o in lines if o.get("type") == "korrektur")}


# ---------------------------------------------------------------- Wertungsgrenzen selbst lernen
# Jedes Board ist etwas anders (Drahtdicke, Hersteller): Wo Triple und Doppel fuer die Punkte anfangen, lernt das
# Board aus den Korrekturen der Spieler. Die vier Grenzen liegen in getrennten Bereichen (Triple innen ~97, aussen
# ~107, Doppel innen ~161, aussen ~170), deshalb wird jede fuer sich gesucht: Startwert +-1,5 mm in 0,5-mm-Schritten,
# Wertung = korrigierte Wuerfe, die dadurch richtig werden, minus unkorrigierte Wuerfe, die dadurch anders zaehlen.
# Gewaehlt wird an den aelteren 70 % der Wuerfe; uebernommen nur, wenn es an den neuesten 30 % nicht schlechter ist
# und insgesamt mindestens GRENZEN_MIN_GEWINN bringt. Sonst bleibt der Startwert.
GRENZEN_PATH = os.path.join(BASE, "wertung_lernen.json")
GRENZEN_MIN_KORR = 30          # erst ab so vielen Korrekturen lernen
GRENZEN_MAX_VERSATZ = 1.5      # mm, hoechstens so weit vom Startwert
GRENZEN_MIN_GEWINN = 2         # netto so viele Wuerfe besser, sonst lohnt es nicht
_grenzen_lock = threading.Lock()


def _feld_mit(x, y, g):
    """Feld (s, m) mit den Grenzen g = (Triple innen, aussen, Doppel innen, aussen)."""
    r = math.hypot(x, y)
    if r <= R_BULL:
        return (25, 2)
    if r <= R_OBULL:
        return (25, 1)
    if r > g[3]:
        return (0, 1)
    num = SEG_ORDER[int((((math.degrees(math.atan2(x, -y)) + 360) % 360 + 9) % 360) // 18)]
    if g[0] < r <= g[1]:
        return (num, 3)
    if g[2] < r <= g[3]:
        return (num, 2)
    return (num, 1)


def _korr_feld(nach):
    """Korrektur-Text ("T20", "D5", "Miss", "Daneben", "Bull", "25", "20") -> (s, m) oder None."""
    n = str(nach or "").strip()
    if n in ("Miss", "Daneben", "0"):
        return (0, 1)
    if n in ("Bull", "50", "D25"):
        return (25, 2)
    if n == "25":
        return (25, 1)
    m = {"T": 3, "D": 2}.get(n[:1], 1)
    try:
        s = int(n[1:] if m > 1 else n)
    except ValueError:
        return None
    return (s, m) if 1 <= s <= 20 else None


def grenzen_lernen(zeilen=None, speichern=True):
    """Wertungsgrenzen aus den eigenen Wuerfen und Korrekturen lernen und uebernehmen. -> Ergebnis (dict)."""
    global W_TIN, W_TOUT, W_DIN, W_DOUT
    with _grenzen_lock:
        if zeilen is None:
            zeilen = _lern_read(os.path.join(LERN_DIR, "eigen.jsonl"))
        darts = [o for o in zeilen if o.get("type") == "dart" and isinstance(o.get("x"), (int, float))
                 and isinstance(o.get("y"), (int, float)) and isinstance(o.get("t"), (int, float))]
        darts.sort(key=lambda d: d["t"])
        korr = {}
        for k in zeilen:      # Korrektur gehoert zum Wurf mit gleicher Nummer kurz davor (Nummern beginnen nach Neustart neu)
            if k.get("type") != "korrektur" or not isinstance(k.get("t"), (int, float)):
                continue
            ziel = _korr_feld(k.get("nach"))
            c = [d for d in darts if d.get("id") == k.get("id") and 0 <= k["t"] - d["t"] < 4 * 3600]
            if ziel and c:
                korr[id(max(c, key=lambda d: d["t"]))] = ziel
        erg = {"grenzen": list(W_START), "korrekturen": len(korr), "wuerfe": len(darts), "t": time.time(), "detail": {}}
        if len(korr) >= GRENZEN_MIN_KORR:
            rang = {id(d): i for i, d in enumerate(darts)}
            cut = int(len(darts) * 0.7)
            n_schritte = int(round(GRENZEN_MAX_VERSATZ / 0.5))
            for k, name in enumerate(("triple_innen", "triple_aussen", "doppel_innen", "doppel_aussen")):
                kand = [round(W_START[k] + 0.5 * i, 2) for i in range(-n_schritte, n_schritte + 1)]
                lo, hi = min(kand) - 0.01, max(kand) + 0.01
                nah = [d for d in darts if lo <= math.hypot(d["x"], d["y"]) <= hi]
                alt = [d for d in nah if rang[id(d)] < cut]
                neu = [d for d in nah if rang[id(d)] >= cut]

                def netto(v, teil, k=k):
                    g = list(W_START)
                    g[k] = v
                    n = 0
                    for d in teil:
                        f0, f1 = _feld_mit(d["x"], d["y"], W_START), _feld_mit(d["x"], d["y"], g)
                        if f0 == f1:
                            continue
                        z = korr.get(id(d))
                        n += ((f1 == z) - (f0 == z)) if z else -1
                    return n
                best = max(kand, key=lambda v: (netto(v, alt), -abs(v - W_START[k])))
                n_alt, n_neu, n_alle = netto(best, alt), netto(best, neu), netto(best, nah)
                ok = best != W_START[k] and n_neu >= 0 and n_alle >= GRENZEN_MIN_GEWINN
                if ok:
                    erg["grenzen"][k] = best
                erg["detail"][name] = {"wert": best, "netto_alt": n_alt, "netto_neu": n_neu, "uebernommen": ok}
        W_TIN, W_TOUT, W_DIN, W_DOUT = erg["grenzen"]
        if speichern:
            try:
                json_sicher_speichern(GRENZEN_PATH, erg, ensure_ascii=False, indent=1)
            except OSError as e:
                print("Grenzen speichern:", e)
        return erg


def _grenzen_laden():
    """Gelernte Grenzen beim Start uebernehmen (nur wenn sie im erlaubten Bereich liegen)."""
    global W_TIN, W_TOUT, W_DIN, W_DOUT
    try:
        g = json_sicher_laden(GRENZEN_PATH, {}).get("grenzen")
        if (isinstance(g, list) and len(g) == 4
                and all(isinstance(v, (int, float)) and abs(v - s) <= GRENZEN_MAX_VERSATZ + 1e-6 for v, s in zip(g, W_START))):
            W_TIN, W_TOUT, W_DIN, W_DOUT = (float(v) for v in g)
    except (OSError, ValueError, AttributeError):
        pass


def _grenzen_nachlernen():
    try:
        grenzen_lernen()
    except Exception as e:   # Lernen darf nie das Spiel stoeren
        print("Grenzen lernen:", e)


def wertung_status():
    return [W_TIN, W_TOUT, W_DIN, W_DOUT]


_grenzen_laden()


def lern_kennung():
    """Zufaellige Kennung dieser Installation, sagt nichts ueber Person oder Ort."""
    os.makedirs(LERN_DIR, exist_ok=True)
    p = os.path.join(LERN_DIR, "kennung.txt")
    try:
        with open(p, encoding="utf-8") as f:
            k = f.read().strip()
        if _LERN_KENNUNG.match(k):
            return k
    except OSError:
        pass
    k = os.urandom(4).hex()
    with open(p, "w", encoding="utf-8") as f:
        f.write(k)
    return k


def lern_status():
    with _log_lock:
        _lern_seed()
        eigen = _lern_count(_lern_read(os.path.join(LERN_DIR, "eigen.jsonl")))
    fremd = []
    fd = os.path.join(LERN_DIR, "fremd")
    if os.path.isdir(fd):
        for k in sorted(os.listdir(fd)):
            d = os.path.join(fd, k)
            if not (_LERN_KENNUNG.match(k) and os.path.isdir(d)):
                continue
            c = _lern_count(_lern_read(os.path.join(d, "wuerfe.jsonl")))
            roh = os.path.join(d, "roh")
            c.update(kennung=k, bilder=len({f.split("_")[0] for f in os.listdir(roh)}) if os.path.isdir(roh) else 0,
                     stand=os.path.getmtime(os.path.join(d, "wuerfe.jsonl")) if os.path.exists(os.path.join(d, "wuerfe.jsonl")) else None)
            fremd.append(c)
    return {"kennung": lern_kennung(), "eigen": eigen, "fremd": fremd}


def lern_export(bilder=False, version=None):
    """ZIP mit lerndaten.json (Wuerfe, Korrekturen, Kalibrierung) und auf Wunsch den Kamerabildern der letzten Wuerfe."""
    import io, zipfile
    with _log_lock:
        _lern_seed()
        lines = _lern_read(os.path.join(LERN_DIR, "eigen.jsonl"))
    lines = [dict(o, set=_anon_set(o.get("set"))) if "set" in o else o for o in lines]   # Set-Namen nie weitergeben
    calib = None
    try:
        with open(CALIB_PATH, encoding="utf-8") as f:
            calib = json.load(f)
    except (OSError, ValueError):
        pass
    meta = {"format": LERN_FORMAT, "kennung": lern_kennung(), "erstellt": time.time(), "version": version or {},
            "kalibrierung": calib, "zeilen": lines}
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("lerndaten.json", json.dumps(meta, ensure_ascii=False))
        roh = os.path.join(LOG_DIR, "roh")
        if bilder and os.path.isdir(roh):
            names = [f for f in sorted(os.listdir(roh)) if _LERN_BILD.match("roh/" + f)]
            if bilder == "voll":
                for f in names:
                    z.write(os.path.join(roh, f), "roh/" + f, zipfile.ZIP_STORED)
            else:  # klein: nur der Ausschnitt um den neuen Pfeil, damit die Datei per WhatsApp oder Mail passt
                boxes = {}
                for f in names:
                    if not f.endswith("_jetzt.jpg"):
                        continue
                    g = f[:-len("_jetzt.jpg")] + "_vorher.jpg"
                    a = cv2.imread(os.path.join(roh, f))
                    b = cv2.imread(os.path.join(roh, g)) if g in names else None
                    if a is None:
                        continue
                    box, scale = _lern_box(a, b), 1.0
                    if not box:   # ohne klaren Ausschnitt lieber gar kein Bild (nie das ganze Kamerabild)
                        continue
                    for name, img in ((f, a), (g, b)):
                        if img is None or img.shape != a.shape:
                            continue
                        if box:
                            x, y, w, h = box
                            out = img[y:y + h, x:x + w]
                        else:  # kein klarer Pfeil gefunden: ganzes Bild, aber verkleinert
                            scale = 480.0 / img.shape[1]
                            out = cv2.resize(img, (480, int(img.shape[0] * scale)), interpolation=cv2.INTER_AREA)
                        ok, enc = cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 85 if box else 70])
                        if ok:
                            z.writestr(zipfile.ZipInfo("roh/" + name, time.localtime()[:6]), enc.tobytes())
                            boxes[name] = {"box": box, "scale": round(scale, 4), "size": [img.shape[1], img.shape[0]]}
                z.writestr("ausschnitte.json", json.dumps(boxes))
    return buf.getvalue()


def _tip_box(raw, cam, shape, half=120):
    """Quadrat um die gefundene Spitze dieser Kamera (x, y, w, h) oder None."""
    for r in raw or []:
        if r.get("cam") == cam and r.get("tip"):
            H, W = shape[:2]
            x, y = int(r["tip"][0]), int(r["tip"][1])
            x0, y0 = max(0, x - half), max(0, y - half - half // 2)    # nach oben mehr: dort steckt der Pfeil
            x1, y1 = min(W, x + half), min(H, y + half // 2)
            if x1 - x0 > 20 and y1 - y0 > 20:
                return [x0, y0, x1 - x0, y1 - y0]
    return None


LERN_HAENDE = True         # False = beim Ziehen keine Hand-Ausschnitte fuers Lernen merken
HAND_GRUND = "Hand im Bild (Ziehen)"


def _hand_box(calib, cam, jetzt, vorher, half=120):
    """Fuer Hand-Gegenbeispiele: Quadrat um die Mitte der Aenderung, aber nur AUF der Scheibe (Radius bis zum
    Doppel), damit nie Raum oder Personen im Ausschnitt sind. None, wenn auf der Scheibe nichts zu sehen ist."""
    c = (calib or {}).get(str(cam)) or {}
    if not c.get("H") or vorher is None or vorher.shape != jetzt.shape:
        return None
    d = cv2.absdiff(jetzt, vorher).max(axis=2)
    ys, xs = np.nonzero(d[::4, ::4] > 30)
    if len(xs) < 20:
        return None
    pts = np.stack([xs * 4.0, ys * 4.0], axis=1).reshape(-1, 1, 2)
    mm = cv2.perspectiveTransform(pts, np.array(c["H"], np.float64)).reshape(-1, 2)
    auf = np.hypot(mm[:, 0], mm[:, 1]) <= R_DOUT
    if auf.sum() < 20:
        return None
    x, y = (int(v) for v in np.median(pts.reshape(-1, 2)[auf], axis=0))
    H, W = jetzt.shape[:2]
    x0, y0, x1, y1 = max(0, x - half), max(0, y - half), min(W, x + half), min(H, y + half)
    if x1 - x0 < 60 or y1 - y0 < 60:
        return None
    ecken = cv2.perspectiveTransform(np.array([[[x0, y0]], [[x1, y0]], [[x0, y1]], [[x1, y1]]], np.float64),
                                     np.array(c["H"], np.float64)).reshape(-1, 2)
    if (np.hypot(ecken[:, 0], ecken[:, 1]) > 230).sum() > 1:      # mehr als eine Ecke weit neben der Scheibe
        return None
    return [x0, y0, x1 - x0, y1 - y0]


def _board_box(calib, cam, shape, seed, half=120):
    """Fuer Licht-Gegenbeispiele: Quadrat um einen zufaelligen Punkt AUF der Scheibe (nie Raum oder Personen).
    Zufall mit festem Startwert, damit derselbe Wurf immer denselben Ausschnitt bekommt."""
    import random
    c = (calib or {}).get(str(cam)) or {}
    if not c.get("H"):
        return None
    try:
        Hi = np.linalg.inv(np.array(c["H"], dtype=np.float64))
    except np.linalg.LinAlgError:
        return None
    rnd = random.Random(seed)
    r, a = 150 * math.sqrt(rnd.random()), rnd.random() * 2 * math.pi
    p = cv2.perspectiveTransform(np.array([[[r * math.cos(a), r * math.sin(a)]]], np.float64), Hi)[0][0]
    H, W = shape[:2]
    x, y = int(p[0]), int(p[1])
    x0, y0, x1, y1 = max(0, x - half), max(0, y - half), min(W, x + half), min(H, y + half)
    if x1 - x0 < 60 or y1 - y0 < 60:
        return None
    return [x0, y0, x1 - x0, y1 - y0]


def _anon_set(name):
    """Set-Namen nie hochladen (automatische Sets heissen z. B. wie der Spieler): nur eine Nummer, die fuer
    dasselbe Set auf diesem Board gleich bleibt."""
    import hashlib
    return hashlib.sha256(f"{lern_kennung()}|{name}".encode()).hexdigest()[:8] if name else None


def lern_export_since(t0, version=None, max_darts=60):
    """Fuer die Sammelstelle: nur was seit t0 dazugekommen ist (Zeilen aus eigen.jsonl) plus Bildausschnitte.
    Datensparsam: nur kleine Ausschnitte um den Pfeil (nie ganze Kamerabilder, auf denen Raum oder Personen sein
    koennten), Set-Namen nur als Nummer. Dazu Ausschnitte von Fehlalarmen ("unsure" mit Spitze), damit ein Modell
    auch lernt, was KEIN Pfeil ist. Liefert (ZIP-Bytes, neuer Stand t, Anzahl Pfeile) oder (None, t0, 0).
    Hoechstens max_darts Pfeile je Paket, der Rest kommt beim naechsten Mal."""
    import io, zipfile
    with _log_lock:
        _lern_seed()
        lines = [o for o in _lern_read(os.path.join(LERN_DIR, "eigen.jsonl")) if isinstance(o.get("t"), (int, float)) and o["t"] > t0]
    lines.sort(key=lambda o: o["t"])
    darts = [o for o in lines if o.get("type") == "dart"]
    if len(darts) > max_darts:            # Paket begrenzen: nur bis zum max_darts-ten Pfeil
        cut = darts[max_darts - 1]["t"]
        lines = [o for o in lines if o["t"] <= cut]
        darts = darts[:max_darts]
    if not lines:
        return None, t0, 0
    out_lines = []
    for o in lines:
        o = dict(o)
        if "set" in o:
            o["set"] = _anon_set(o.get("set"))
        o.pop("player_name", None)
        out_lines.append(o)
    calib = None
    try:
        with open(CALIB_PATH, encoding="utf-8") as f:
            calib = json.load(f)
    except (OSError, ValueError):
        pass
    meta = {"format": LERN_FORMAT, "kennung": lern_kennung(), "erstellt": time.time(), "version": version or {},
            "kalibrierung": calib, "zeilen": out_lines, "seit": t0}
    roh = os.path.join(LOG_DIR, "roh")
    names = set(os.listdir(roh)) if os.path.isdir(roh) else set()
    licht = lambda o: o.get("type") == "unsure" and o.get("reason") == "Licht hat sich geändert"
    hand = lambda o: o.get("type") == "unsure" and o.get("reason") == HAND_GRUND
    bilder = darts + [o for o in lines if o.get("type") == "unsure" and (licht(o) or hand(o) or any(r.get("tip") for r in o.get("raw") or []))]
    for o in out_lines:     # Bildname dazuschreiben, damit das Training Bild und Wurf sicher zusammenbringt
        if o.get("type") in ("dart", "unsure") and o.get("id") is not None:
            o["roh"] = time.strftime("%Y%m%d-%H%M%S", time.localtime(o["t"])) + f"-{o.get('id')}"
    buf = io.BytesIO()
    boxes = {}
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for o in bilder:
            key = time.strftime("%Y%m%d-%H%M%S", time.localtime(o["t"])) + f"-{o.get('id')}"
            # Art fuers Training: "dart" = Pfeil, "unsicher" = Pfeil, den eine unkalibrierte Kamera sah,
            # "licht" = Gegenbeispiel (nur Licht geaendert, kein Pfeil), "hand" = Gegenbeispiel (Hand beim Ziehen)
            art = "dart" if o.get("type") == "dart" else ("licht" if licht(o) else ("hand" if hand(o) else "unsicher"))
            for f in sorted(n for n in names if n.startswith(key + "_k") and n.endswith("_jetzt.jpg")):
                g = f[:-len("_jetzt.jpg")] + "_vorher.jpg"
                a = cv2.imread(os.path.join(roh, f))
                b = cv2.imread(os.path.join(roh, g)) if g in names else None
                if a is None:
                    continue
                try:
                    cam = int(f[len(key) + 2:].split("_")[0])
                except ValueError:
                    continue
                H, W = a.shape[:2]
                box = _lern_box(a, b) if o.get("type") == "dart" else None
                if box and box[2] * box[3] > 0.15 * W * H:     # zu gross: koennte mehr als das Board zeigen
                    box = None
                box = box or _tip_box(o.get("raw"), cam, a.shape)
                if art == "licht":
                    box = _board_box(calib, cam, a.shape, seed=f"{key}-{cam}")
                elif art == "hand":
                    box = _hand_box(calib, cam, a, b)
                if not box:
                    continue        # ohne klaren Ausschnitt lieber gar kein Bild
                x, y, w, h = box
                for name, img in ((f, a), (g, b)):
                    if img is None or img.shape != a.shape:
                        continue
                    ok, enc = cv2.imencode(".jpg", img[y:y + h, x:x + w], [cv2.IMWRITE_JPEG_QUALITY, 88])
                    if ok:
                        z.writestr(zipfile.ZipInfo("roh/" + name, time.localtime()[:6]), enc.tobytes())
                        boxes[name] = {"box": box, "scale": 1.0, "size": [W, H], "art": art}
        z.writestr("lerndaten.json", json.dumps(meta, ensure_ascii=False))
        z.writestr("ausschnitte.json", json.dumps(boxes))
    return buf.getvalue(), lines[-1]["t"], len(darts)
