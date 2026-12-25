"""Teil von camera.py: Spitze antippen (Lernbilder).

Laeuft im Namensraum von camera.py (camera.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus camera.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Spitze antippen (echte Lernbeispiele)
# Beim Korrigieren (oder in einer Stichprobe) tippt der Spieler im Kamerabild genau auf die Spitze. Das ist die
# "echte Wahrheit" fuers Training: genauer als alles, was die Erkennung selbst ausrechnen kann. Die Bilder dazu sind
# die Rohbilder im Testprotokoll (die letzten 200 Wuerfe).
def _spitze_key(ev, t):
    """Rohbild-Kennung eines Wurfs: Zeit (Sekunde, +-2 wegen Rundung) + Nummer. -> (key, {cam: dateiname})"""
    roh = os.path.join(LOG_DIR, "roh")
    names = set(os.listdir(roh)) if os.path.isdir(roh) else set()
    for dt in (0, -1, 1, -2, 2):
        key = time.strftime("%Y%m%d-%H%M%S", time.localtime(float(t) + dt)) + f"-{int(ev)}"
        cams = {}
        for n in names:
            if n.startswith(key + "_k") and n.endswith("_jetzt.jpg"):
                try:
                    cams[int(n[len(key) + 2:].split("_")[0])] = n
                except ValueError:
                    pass
        if cams:
            return key, cams
    return None, {}


def _spitze_raw(ev, t):
    """Die erkannten Spitzen je Kamera aus dem Lernprotokoll (ueberlebt Neustarts)."""
    for o in reversed(_lern_read(os.path.join(LERN_DIR, "eigen.jsonl"))[-3000:]):
        if o.get("type") == "dart" and o.get("id") == int(ev) and abs((o.get("t") or 0) - float(t)) <= 3:
            return o
    return None


def _schaerfe(H, x, y):
    """Wie viele Kamerapixel hat 1 mm an der Stelle (x, y mm) in der unguenstigsten Richtung? None ohne Stelle."""
    if x is None or y is None:
        return None
    try:
        Hi = np.linalg.inv(np.array(H, np.float64))
        q = cv2.perspectiveTransform(np.array([[[x, y], [x + 1.0, y], [x, y + 1.0]]], np.float64), Hi)[0]
        J = np.stack([q[1] - q[0], q[2] - q[0]], axis=1)       # Pixel je mm in x- und y-Richtung
        return round(float(np.linalg.svd(J, compute_uv=False).min()), 2)
    except (np.linalg.LinAlgError, ValueError, TypeError):
        return None


def spitze_info(ev, t):
    key, cams = _spitze_key(ev, t)
    if not key:
        raise ValueError("Für diesen Wurf gibt es keine Kamerabilder mehr (nur die letzten 200 Würfe).")
    o = _spitze_raw(ev, t) or {}
    raws = {r.get("cam"): r for r in o.get("raw") or [] if isinstance(r, dict)}
    try:
        with open(CALIB_PATH, encoding="utf-8") as f:
            calib = json.load(f)
    except (OSError, ValueError):
        calib = {}
    out = []
    for c in sorted(cams):
        img = cv2.imread(os.path.join(LOG_DIR, "roh", cams[c]))
        cc = calib.get(str(c)) or {}
        if img is None or not cc.get("H") or (cc.get("fit") is not None and cc["fit"] < 0.5):   # schlecht kalibriert: Feld waere falsch
            continue
        r = raws.get(c) or {}
        tip = r.get("final") or r.get("tip")
        b, x, y = r.get("board"), o.get("x"), o.get("y")
        einig = bool(b and x is not None and y is not None and math.hypot(b[0] - x, b[1] - y) <= 15)
        out.append({"cam": c, "w": img.shape[1], "h": img.shape[0], "tip": [round(tip[0], 1), round(tip[1], 1)] if tip else None,
                    "einig": einig,
                    "ok": bool(r.get("ok")), "fit": (calib.get(str(c)) or {}).get("fit"),
                    "schaerfe": _schaerfe(cc["H"], o.get("x"), o.get("y")),
                    "H": [[round(float(v), 9) for v in row] for row in cc["H"]]})   # fuers Gitter und das Feld live am Handy
    if not out:
        raise ValueError("Keine kalibrierte Kamera mit Bild zu diesem Wurf.")
    # Zuerst die Kamera, die die Stelle am schaerfsten sieht: jede Kamera sieht die ihr abgewandte Seite der Scheibe nur
    # halb so gross (Triple-Ring 6 statt 12 px), dort reicht ein Pixel Tippfehler fuer den falschen Ring. Vorher kam
    # einfach die erste Kamera mit Spitze, an einem Board fuer die T20 genau die unschaerfste.
    # Davor: Kameras, deren eigene Spitze zum Ergebnis passt (bei Wurf 52 am 01.12.2026 hatte die schaerfste Kamera
    # einen anderen Pfeil erwischt und zeigte den zuerst).
    out.sort(key=lambda c: (c["tip"] is None, not c["einig"], -(c["schaerfe"] or 0), not c["ok"], -(c["fit"] or 0)))
    return {"key": key, "kameras": out}


def spitze_bild(ev, t, cam, x, y, w, h, out_w=640, vorher=False):
    """Ausschnitt eines Rohbilds. Vergroessert mit Lanczos und leicht nachgeschaerft (feine Kanten wie die Spitze
    bleiben erkennbar statt Pixelbrei). vorher=True: dasselbe Bild ohne den neuen Pfeil (zum Vergleichen)."""
    key, cams = _spitze_key(ev, t)
    if int(cam) not in cams:
        return None
    name = cams[int(cam)]
    if vorher:
        name = name[:-len("_jetzt.jpg")] + "_vorher.jpg"
    img = cv2.imread(os.path.join(LOG_DIR, "roh", name))
    if img is None:
        return None
    H, W = img.shape[:2]
    w, h = max(16, min(W, int(w))), max(16, min(H, int(h)))
    x0, y0 = int(min(max(0, x), W - w)), int(min(max(0, y), H - h))
    crop = img[y0:y0 + h, x0:x0 + w]
    k = max(0.1, min(8.0, out_w / w))
    if k > 1:
        crop = cv2.resize(crop, None, fx=k, fy=k, interpolation=cv2.INTER_LANCZOS4)
        blur = cv2.GaussianBlur(crop, (0, 0), max(1.0, k * 0.6))
        crop = cv2.addWeighted(crop, 1.6, blur, -0.6, 0)        # sanft nachschaerfen
    else:
        crop = cv2.resize(crop, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 90])
    return buf.tobytes() if ok else None


def spitze_feld(cam, x, y):
    """Angetippte Stelle (Kamerapixel) -> Punkt auf der Scheibe (mm) und Feld."""
    with open(CALIB_PATH, encoding="utf-8") as f:
        c = json.load(f).get(str(int(cam))) or {}
    if not c.get("H"):
        raise ValueError("Diese Kamera ist nicht kalibriert.")
    p = cv2.perspectiveTransform(np.array([[[float(x), float(y)]]], np.float64), np.array(c["H"], np.float64))[0][0]
    sc = score_of(float(p[0]), float(p[1]))
    out = {"mm": [round(float(p[0]), 1), round(float(p[1]), 1)], **sc, "feld": dart_label(sc["s"], sc["m"])}
    # Knapp am Draht: ein Kamerapixel entscheidet dort ueber das Feld (z. B. T5 gegen 5 auf 1,5 px).
    # Dann bietet das Handy das Feld auf der anderen Seite des Drahts mit an.
    d, nb = wire_info(float(p[0]), float(p[1]))
    if d < CONF_DRAHT_MM and (nb["s"], nb["m"]) != (sc["s"], sc["m"]):
        out["nachbar"] = {**nb, "feld": dart_label(nb["s"], nb["m"])}
    return out


def spitze_speichern(ev, t, cam, x, y, quelle, feld=None):
    """feld: vom Spieler gewaehltes Feld, wenn er am Draht das Nachbarfeld genommen hat (sonst das errechnete)."""
    key, cams = _spitze_key(ev, t)
    if not key or int(cam) not in cams:
        raise ValueError("Für diesen Wurf gibt es keine Kamerabilder mehr.")
    f = spitze_feld(cam, x, y)
    zeile = {"t": time.time(), "type": "spitze", "id": int(ev), "roh": key, "cam": int(cam),
             "px": [round(float(x), 1), round(float(y), 1)], "mm": f["mm"], "feld": f["feld"],
             "quelle": "stichprobe" if quelle == "stichprobe" else "korrektur"}
    if feld and feld != f["feld"] and feld == (f.get("nachbar") or {}).get("feld"):
        zeile["feld"], zeile["feld_tipp"] = feld, f["feld"]
    write_testlog_line(zeile)
    return f
def _lern_box(now, before, margin=45):
    """Rechteck um den neu dazugekommenen Pfeil (x, y, w, h) oder None, wenn nichts Klares zu sehen ist."""
    if before is None or before.shape != now.shape:
        return None
    d = cv2.absdiff(now, before).max(axis=2)
    m = cv2.morphologyEx((d > 25).astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    big = [stats[i] for i in range(1, n) if stats[i][cv2.CC_STAT_AREA] >= 120]
    if not big:
        return None
    H, W = m.shape
    x0 = max(0, min(int(b[0]) for b in big) - margin)
    y0 = max(0, min(int(b[1]) for b in big) - margin)
    x1 = min(W, max(int(b[0] + b[2]) for b in big) + margin)
    y1 = min(H, max(int(b[1] + b[3]) for b in big) + margin + 45)  # unten mehr Rand: die duenne Spitze fehlt oft in der Differenz
    if (x1 - x0) * (y1 - y0) > 0.4 * W * H:
        return None
    return [x0, y0, x1 - x0, y1 - y0]


def lern_import(data):
    """Lerndaten-ZIP einer anderen Dartrunde einlesen. Liegt danach unter lerndaten/fremd/<kennung>/."""
    import io, zipfile
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
        meta = json.loads(z.read("lerndaten.json").decode("utf-8"))
    except (zipfile.BadZipFile, KeyError, ValueError, UnicodeDecodeError):
        raise ValueError("Das ist keine Lerndaten-Datei aus der Dartrunde.")
    if not isinstance(meta, dict) or meta.get("format") != LERN_FORMAT or not isinstance(meta.get("zeilen"), list):
        raise ValueError("Die Lerndaten-Datei passt nicht zu dieser Version.")
    k = str(meta.get("kennung") or "")
    if not _LERN_KENNUNG.match(k):
        raise ValueError("Die Lerndaten-Datei ist beschädigt.")
    if k == lern_kennung():
        raise ValueError("Das sind die Lerndaten von diesem Gerät. Die sind schon da.")
    if sum(i.file_size for i in z.infolist()) > LERN_MAX_UNPACKED:
        raise ValueError("Die Lerndaten-Datei ist zu groß.")
    dest = os.path.join(LERN_DIR, "fremd", k)
    os.makedirs(dest, exist_ok=True)
    key = lambda o: (o.get("type"), o.get("id"), o.get("t"))
    path = os.path.join(dest, "wuerfe.jsonl")
    old = _lern_read(path)
    seen = {key(o) for o in old}
    neu = [o for o in meta["zeilen"] if isinstance(o, dict) and key(o) not in seen]
    with open(path, "a", encoding="utf-8") as f:
        for o in neu:
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
    with open(os.path.join(dest, "daten.json"), "w", encoding="utf-8") as f:
        json.dump({"format": LERN_FORMAT, "kennung": k, "erstellt": meta.get("erstellt"), "eingelesen": time.time(),
                   "version": meta.get("version"), "kalibrierung": meta.get("kalibrierung")}, f)
    nb = 0
    if "ausschnitte.json" in z.namelist() and z.getinfo("ausschnitte.json").file_size <= 2 * 1024 * 1024:
        try:
            neu_b = json.loads(z.read("ausschnitte.json").decode("utf-8"))
            ap = os.path.join(dest, "ausschnitte.json")
            alt_b = {}
            if os.path.exists(ap):
                with open(ap, encoding="utf-8") as f:
                    alt_b = json.load(f)
            if isinstance(neu_b, dict):
                alt_b.update({k: v for k, v in neu_b.items() if _LERN_BILD.match("roh/" + str(k))})
                with open(ap, "w", encoding="utf-8") as f:
                    json.dump(alt_b, f)
        except (ValueError, UnicodeDecodeError, OSError):
            pass
    for i in z.infolist():
        if _LERN_BILD.match(i.filename) and i.file_size <= 4 * 1024 * 1024:
            os.makedirs(os.path.join(dest, "roh"), exist_ok=True)
            with open(os.path.join(dest, "roh", os.path.basename(i.filename)), "wb") as f:
                f.write(z.read(i))
            nb += 1
    c = _lern_count(neu)
    c.update(kennung=k, bilder=nb, gesamt=_lern_count(old + neu))
    return c


def lern_delete(kennung):
    import shutil
    if not _LERN_KENNUNG.match(str(kennung)):
        raise ValueError("Unbekannte Kennung.")
    d = os.path.join(LERN_DIR, "fremd", kennung)
    if os.path.isdir(d):
        shutil.rmtree(d)
    return {"ok": True}


BOARD_PHOTO_MM = 232.0   # Ausschnitt +-232 mm, genau wie die Scheibe in der App (SVG viewBox -232..232)


def board_photo(frames, calib, size=800):
    """Draufsicht der echten Scheibe aus allen kalibrierten Kameras. Jedes Bild wird ueber die Kalibrierung auf die
    Board-Ebene entzerrt; an jeder Stelle zaehlt die Kamera am meisten, die dort die meisten Pixel hat (sieht die
    Stelle am frontalsten), mit weichen Uebergaengen. Liefert ein BGR-Bild size x size oder None."""
    s = size / (2 * BOARD_PHOTO_MM)
    M = np.array([[1 / s, 0, -BOARD_PHOTO_MM], [0, 1 / s, -BOARD_PHOTO_MM], [0, 0, 1]])  # Ausgabe-Pixel -> mm
    acc = np.zeros((size, size, 3), np.float32)
    wsum = np.zeros((size, size), np.float32)
    uu, vv = np.meshgrid(np.arange(size, dtype=np.float32), np.arange(size, dtype=np.float32))
    used = 0
    # Ausserhalb des Doppelrings (Zahlenring, Surround) passen die Kameras nicht mehr genau aufeinander (steht vor
    # der Scheibe, Linsenverzeichnung). Dort bekommt jedes Zahlenfeld genau EINE Kamera; die Naehte liegen auf den
    # Feldgrenzen zwischen zwei Zahlen, so wird keine Ziffer aus zwei Kameras zusammengesetzt.
    xm, ym = uu / s - BOARD_PHOTO_MM, vv / s - BOARD_PHOTO_MM
    rr = np.hypot(xm, ym)
    sector = (np.floor((np.degrees(np.arctan2(xm, -ym)) + 9.0) / 18.0).astype(np.int32)) % 20
    outer = (rr > R_DOUT + 3) & (rr < 226)   # nur der Zahlenring; der Surround dahinter wird weich gemischt
    layers = []
    for idx, img in frames.items():
        c = calib.get(str(idx))
        if img is None or not c or "H" not in c:
            continue
        A = np.linalg.inv(np.array(c["H"], np.float64)) @ M  # Ausgabe-Pixel -> Kamerabild
        warped = cv2.warpPerspective(img, A, (size, size), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
        w = (A[2, 0] * uu + A[2, 1] * vv + A[2, 2]).astype(np.float32)
        xs = (A[0, 0] * uu + A[0, 1] * vv + A[0, 2]) / w
        ys = (A[1, 0] * uu + A[1, 1] * vv + A[1, 2]) / w
        inside = (w > 0) & (xs >= 2) & (xs < img.shape[1] - 2) & (ys >= 2) & (ys < img.shape[0] - 2)
        det = np.abs(np.float32(np.linalg.det(A)) / (w ** 3))
        # Zahlenring und Surround stehen etwas vor der Scheibe: zwei Kameras sehen sie leicht versetzt. Mischt man
        # sie, werden die Ziffern doppelt. Deshalb gewinnt an jeder Stelle klar die beste Kamera (hohe Potenz),
        # gemischt wird nur in schmalen Uebergaengen.
        wt = np.where(inside, det ** 12, 0).astype(np.float32)
        # Guete der Kamera je Zahlenfeld im Aussenbereich: mittlere Aufloesung, 0 wenn sie das Feld nicht ganz sieht
        score = np.zeros(20, np.float32)
        for k in range(20):
            m = outer & (sector == k) & (rr < 225)
            if m.any() and inside[m].mean() > 0.97:
                score[k] = float(det[m].mean())
        layers.append((warped, wt, inside, score))
        used += 1
    if not used:
        return None
    # Zwei Ebenen getrennt mischen:
    # - Helligkeit und Farbe (grobe Ebene) weich aus allen Kameras, die sie sehen. Die Kameras belichten
    #   unterschiedlich; weich gemischt gibt es keine Kanten (vorher z. B. zwischen 6 und 10 und bei 12/5).
    # - Feine Details (Ziffern, Draehte, Schrift) praktisch nur aus der Kamera, die die Stelle am besten sieht.
    #   Die stehenden Teile (Zahlenring, Surround) sieht jede Kamera leicht versetzt; gemischt wuerden sie doppelt.
    # Details tragen kaum Helligkeit, ihr Wechsel zwischen zwei Kameras faellt daher nicht auf.
    # Umsetzung ohne Geister: Jede Kamera wird zuerst grossflaechig (Unschaerfe 20 px, ~12 mm, groesser als eine
    # Ziffer) in Helligkeit und Farbe an die weiche Mischung aller Kameras angeglichen. Danach kommt jede Stelle
    # praktisch nur aus EINER Kamera (der schaerfsten). So stammt eine Ziffer komplett aus einer Kamera (kein
    # Geist daneben), und weil alle Kameras vorher angeglichen sind, gibt es an den Wechseln keine Kanten.
    SIG = 20
    big = []
    accR = np.zeros_like(acc); wR = np.zeros_like(wsum)
    for warped, wt, inside, score in layers:
        f = warped.astype(np.float32)
        m = inside.astype(np.float32)
        # nur Pixel im Sichtfeld mitteln (sonst zieht der schwarze Rand ausserhalb die Helligkeit runter)
        V = cv2.GaussianBlur(f * m[..., None], (0, 0), SIG) / np.maximum(cv2.GaussianBlur(m, (0, 0), SIG), 1e-6)[..., None]
        ws = np.where(inside, np.cbrt(np.maximum(wt, 1e-38)), 0).astype(np.float32)   # det^4: weich
        ws = cv2.GaussianBlur(ws, (0, 0), 12) * inside
        accR += V * ws[..., None]; wR += ws
        big.append((f, V, wt, inside))
    R = accR / np.maximum(wR, 1e-30)[..., None]       # weiche Helligkeits-Referenz aus allen Kameras
    # Hinweis: Den Kamerawechsel im Zahlenring auf die Grenzen zwischen den Zahlen zu legen, beseitigte zwar den
    # leichten Geist an der 6, ergab aber trotz Angleichen sichtbare Schnittkanten. Der Nutzer fand den leichten
    # Geist weniger stoerend, deshalb bleibt es beim weichen Wechsel.
    accH = np.zeros_like(acc); wH = np.zeros_like(wsum)
    for f, V, wt, inside in big:
        gain = np.clip((R + 2.0) / (V + 2.0), 0.6, 1.7)
        wh = cv2.GaussianBlur(wt, (0, 0), 2) * inside                                  # det^12: klar
        accH += f * gain * wh[..., None]; wH += wh
    # sehr kleine Gewichte (Ecken, die nur eine weit entfernte Kamera sieht) nicht abschneiden, sonst werden sie schwarz
    res = accH / np.maximum(wH, 1e-30)[..., None]
    res[wH <= 0] = 0
    return np.clip(res, 0, 255).astype(np.uint8)


def board_photo_colors(img):
    """Farben der echten Scheibe aus der Draufsicht ablesen, fuer eine gezeichnete Scheibe in diesen Farben.
    Gleiche Aufteilung wie die App: Felder mit geradem Index (20, 18, 13, ...) = "dark"/"red", ungerade = "light"/"green".
    Je Gruppe der Median ueber viele Messpunkte (Draehte und Ziffern fallen so heraus)."""
    n = img.shape[0]
    s = n / (2 * BOARD_PHOTO_MM)

    # Kameras geben Farben blass und mit Farbstich wieder: Weissabgleich ueber die hellen Felder (die sind in
    # Wirklichkeit fast neutral), danach Kontrast und Saettigung leicht anheben.
    def collect(r_list, idxs):
        px = []
        for i in idxs:
            for r in r_list:
                for da in (-5, -2.5, 0, 2.5, 5):
                    x, y = board_point(r, i * 18 + da)
                    u, v = int(round((x + BOARD_PHOTO_MM) * s)), int(round((y + BOARD_PHOTO_MM) * s))
                    if 0 <= u < n and 0 <= v < n:
                        px.append(img[v, u])
        return np.array(px, np.float32)
    even, odd = range(0, 20, 2), range(1, 20, 2)
    single = [40, 60, 80, 125, 140]
    a = np.median(collect(single, even), axis=0)
    b = np.median(collect(single, odd), axis=0)
    bright = a if a.sum() > b.sum() else b
    wb = bright.mean() / np.maximum(bright, 1.0)          # Farbstich der hellen Felder herausrechnen
    lo, hi = min(a.sum(), b.sum()) / 3.0, max(a.sum(), b.sum()) / 3.0

    def fix(bgr):
        c = np.clip(bgr * wb, 0, 255)
        c = np.clip((c - lo) / max(hi - lo, 1.0) * 215 + 22, 0, 255)  # dunkle Felder ~22, helle ~237
        hsv = cv2.cvtColor(np.uint8([[c]]), cv2.COLOR_BGR2HSV).astype(np.float32)[0, 0]
        # sehr dunkle Toene zeigen in der Kamera einen Blaustich, der in echt nicht da ist: dort Farbe zuruecknehmen
        hsv[1] = min(255, hsv[1] * (0.25 if hsv[2] < 70 else 1.25))
        return cv2.cvtColor(np.uint8([[hsv]]), cv2.COLOR_HSV2BGR)[0, 0].astype(np.float32)

    def sample(r_list, idxs):
        px = collect(r_list, idxs)
        if not len(px):
            return None
        b_, g_, r_ = fix(np.median(px, axis=0))
        return "#%02x%02x%02x" % (int(r_), int(g_), int(b_))
    out = {"dark": sample(single, even), "light": sample(single, odd),
           "red": sample([(R_TIN + R_TOUT) / 2, (R_DIN + R_DOUT) / 2], even),
           "green": sample([(R_TIN + R_TOUT) / 2, (R_DIN + R_DOUT) / 2], odd),
           "face": sample([R_DOUT + 8, R_DOUT + 14, R_DOUT + 40], range(20)), "stars": False}
    out = {k: v for k, v in out.items() if v is not None}

    def fix_img(im):  # dieselbe Korrektur fuer ein ganzes Bild
        c = np.clip(im.astype(np.float32) * wb, 0, 255)
        c = np.clip((c - lo) / max(hi - lo, 1.0) * 215 + 22, 0, 255).astype(np.uint8)
        hsv = cv2.cvtColor(c, cv2.COLOR_BGR2HSV).astype(np.float32)
        hsv[..., 1] = np.minimum(255, hsv[..., 1] * np.where(hsv[..., 2] < 70, 0.25, 1.25))
        return cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
    out["_fix"] = fix_img
    return out


def board_ink(img, colors):
    """Schrift, Logos und Zahlen der echten Scheibe als durchsichtiges Bild (PNG mit Alpha), zum Drueberlegen auf
    die gezeichnete Scheibe: alles, was sich deutlich von der gezeichneten Farbe an dieser Stelle unterscheidet.
    Die Draehte zeichnet die App selbst, deren Linien werden hier ausgespart."""
    fix_img = colors.get("_fix")
    n = img.shape[0]
    s = n / (2 * BOARD_PHOTO_MM)
    hexbgr = lambda h: (int(h[5:7], 16), int(h[3:5], 16), int(h[1:3], 16))
    exp = np.zeros_like(img)
    c0 = (n / 2.0, n / 2.0)

    def poly(ro, ri, a0, a1):
        p = [(c0[0] + ro * s * math.sin(math.radians(a)), c0[1] - ro * s * math.cos(math.radians(a))) for a in np.linspace(a0, a1, 14)]
        p += [(c0[0] + ri * s * math.sin(math.radians(a)), c0[1] - ri * s * math.cos(math.radians(a))) for a in np.linspace(a1, a0, 14)]
        return np.array(p, np.int32)
    cv2.circle(exp, (n // 2, n // 2), int(214 * s), hexbgr(colors["face"]), -1)
    for ro, ri, ce, co in ((R_DOUT, R_DIN, "red", "green"), (R_DIN, R_TOUT, "dark", "light"), (R_TOUT, R_TIN, "red", "green"), (R_TIN, R_OBULL, "dark", "light")):
        for i in range(20):
            cv2.fillPoly(exp, [poly(ro, ri, i * 18 - 9, i * 18 + 9)], hexbgr(colors[ce if i % 2 == 0 else co]))
    cv2.circle(exp, (n // 2, n // 2), int(R_OBULL * s), hexbgr(colors["green"]), -1)
    cv2.circle(exp, (n // 2, n // 2), int(R_BULL * s), hexbgr(colors["red"]), -1)
    real = fix_img(img)
    d = cv2.absdiff(cv2.GaussianBlur(real, (3, 3), 0), exp).max(axis=2)
    # Im Zahlenring ist der Untergrund gleichmaessig dunkel und die Zahlen sind nur grauer Draht: dort reicht ein
    # kleinerer Unterschied. Auf den Feldern braucht es mehr, sonst zaehlt die Sisal-Struktur mit.
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    rr = np.hypot(xx - c0[0], yy - c0[1]) / s
    ink = (d > np.where(rr > R_DOUT + 2, 38, 70)).astype(np.uint8)
    # Draehte aussparen (die zeichnet die App), ebenso alles ausserhalb der Scheibe
    keep = np.zeros((n, n), np.uint8)
    cv2.circle(keep, (n // 2, n // 2), int(224 * s), 1, -1)
    wires = np.zeros((n, n), np.uint8)
    for r in (R_BULL, R_OBULL, R_TIN, R_TOUT, R_DIN, R_DOUT):
        cv2.circle(wires, (n // 2, n // 2), int(round(r * s)), 1, max(2, int(3.2 * s)))
    for i in range(20):
        x0, y0 = board_point(R_OBULL, i * 18 - 9); x1, y1 = board_point(R_DOUT, i * 18 - 9)
        cv2.line(wires, (int(c0[0] + x0 * s), int(c0[1] + y0 * s)), (int(c0[0] + x1 * s), int(c0[1] + y1 * s)), 1, max(2, int(3.0 * s)))
    ink = ink * keep * (1 - wires)
    # Ringe aus Draht, die die Zahlen halten (und der Rand der Scheibe), weglassen: das sind Kreise, die fast rundum
    # gehen. Ziffern und Logos belegen dagegen nur einzelne Winkel. Je Radius zaehlen, welcher Anteil der Winkel
    # "Schrift" ist; wo es fast rundum geht, ist es ein Ring und wird geloescht.
    ang = (np.degrees(np.arctan2(xx - c0[0], -(yy - c0[1]))) % 360).astype(np.int32)
    rbin = np.round(rr * 2).astype(np.int32)               # halbe Millimeter
    outer = (rr > R_DOUT + 1) & (ink > 0)
    if outer.any():
        cov = np.zeros((int(rbin.max()) + 2, 360), np.uint8)
        cov[rbin[outer], ang[outer]] = 1
        share = cov.sum(axis=1) / 360.0
        # Ein Ring geht fast ganz herum (> 60 % der Winkel) und ist duenn. Die Zahlen und Logos liegen auf einem
        # breiten Band und erreichen je Radius deutlich weniger. Nur die Ring-Radien selbst +-1 mm loeschen und
        # dabei nur die Pixel, die zu langen Bogen gehoeren (Ziffern, die den Ring kreuzen, bleiben).
        ringbins = np.where(share > 0.60)[0]
        if len(ringbins):
            band = np.isin(rbin, np.concatenate([ringbins + k for k in (-2, -1, 0, 1, 2)])) & (rr > R_DOUT + 1) & (ink > 0)
            # Pixel im Band, deren Nachbarwinkel (+-4 Grad) ebenfalls im Band Schrift sind: Bogen -> loeschen
            arc = np.zeros((cov.shape[0], 360), np.uint8)
            arc[rbin[band], ang[band]] = 1
            k = np.ones((1, 9), np.uint8)
            longarc = cv2.erode(cv2.copyMakeBorder(arc, 0, 0, 4, 4, cv2.BORDER_WRAP), k)[:, 4:-4]
            longarc = cv2.dilate(cv2.copyMakeBorder(longarc, 0, 0, 4, 4, cv2.BORDER_WRAP), k)[:, 4:-4]
            ink[band & (longarc[rbin, ang] > 0)] = 0
    ink = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    nlab, lab, st, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    big = np.zeros(nlab, np.uint8); big[1:] = (st[1:, cv2.CC_STAT_AREA] >= 12).astype(np.uint8)
    ink = big[lab]
    # Zahlen vermessen und aus der Schrift-Ebene nehmen: die App zeichnet sie selbst, sauber, in Farbe, Groesse,
    # Strichstaerke und Breite wie auf der echten Scheibe. Zahlen sind die aeussersten Teile je Zahlenfeld.
    nums, digits = measure_numbers(ink, real, rr, ang, s, c0)
    ink = ink * (1 - digits)
    alpha = cv2.GaussianBlur(cv2.dilate(ink, np.ones((2, 2), np.uint8)).astype(np.float32), (0, 0), 0.8)
    a8 = np.clip(alpha * 255, 0, 255).astype(np.uint8)
    real = real.copy()
    real[a8 == 0] = 0          # unsichtbare Pixel leeren: die Datei wird so ein Vielfaches kleiner
    return np.dstack([real, a8]), nums


NUM_LEN = {20: 2, 1: 1, 18: 2, 4: 1, 13: 2, 6: 1, 10: 2, 15: 2, 2: 1, 17: 2, 3: 1, 19: 2, 7: 1, 16: 2, 8: 1, 11: 2, 14: 2, 9: 1, 12: 2, 5: 1}
SEGS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]


def measure_numbers(ink, real, rr, ang, s, c0):
    """Zahlen im Zahlenring finden und vermessen. Liefert (Werte fuer die App, Maske der Zahlen-Pixel).
    Je Zahlenfeld: Teile der Schrift-Ebene, die innerhalb +-8 Grad um die Feldmitte liegen und weit aussen sitzen
    (Logos wie der Herstellername liegen weiter innen). Gemessen werden Abstand zur Mitte, Hoehe, Breite je Ziffer,
    Strichstaerke und Farbe; gemittelt ueber alle Zahlen."""
    n = ink.shape[0]
    digits = np.zeros_like(ink)
    nl, lab, st, cen = cv2.connectedComponentsWithStats(ink, connectivity=8)
    if nl <= 1:
        return {}, digits
    cr = np.hypot(cen[:, 0] - c0[0], cen[:, 1] - c0[1]) / s
    ca = np.degrees(np.arctan2(cen[:, 0] - c0[0], -(cen[:, 1] - c0[1]))) % 360
    outer_r = np.percentile(cr[1:][cr[1:] > R_DOUT + 5], 90) if (cr[1:] > R_DOUT + 5).any() else 205
    rad, hts, wds, strokes, cols = [], [], [], [], []
    dist = cv2.distanceTransform(ink, cv2.DIST_L2, 3)
    for k, num in enumerate(SEGS):
        da = (ca - k * 18 + 180) % 360 - 180
        ids = [i for i in range(1, nl) if abs(da[i]) < 8 and cr[i] > outer_r - 14 and st[i, cv2.CC_STAT_AREA] >= 15]
        if not ids:
            continue
        m = np.isin(lab, ids)
        # in Feld-Koordinaten drehen: radial (Hoehe der Ziffer) und tangential (Breite)
        ys, xs = np.nonzero(m)
        x = (xs - c0[0]) / s; y = (ys - c0[1]) / s
        a = math.radians(k * 18)
        tang = x * math.cos(a) + y * math.sin(a)
        radial = x * math.sin(a) - y * math.cos(a)
        h = np.percentile(radial, 98) - np.percentile(radial, 2)
        w = np.percentile(tang, 98) - np.percentile(tang, 2)
        if h < 6 or h > 30:
            continue
        digits[m] = 1
        rad.append(float(np.median(radial))); hts.append(float(h)); wds.append(float(w) / NUM_LEN[num])
        strokes.append(float(np.percentile(dist[m], 90)) * 2 / s)
        cols.append(np.median(real[m], axis=0))
    if len(hts) < 6:
        return {}, digits
    b, g, r = np.median(np.array(cols), axis=0)
    h = float(np.median(hts)); w = float(np.median(wds)); sw = float(np.median(strokes))
    # Alles im aeusseren Band der Zahlen gilt als Zahl (auch Ziffern, die einzeln nicht sauber vermessen wurden,
    # und Reste vom Rand): das zeichnet die App selbst. Logos liegen weiter innen und bleiben.
    digits[(rr > float(np.median(rad)) - 0.65 * h) & (ink > 0)] = 1
    digits = cv2.dilate(digits, np.ones((3, 3), np.uint8))
    # Draht-Zahlen sind silbern: einen Farbstich aus dem Kamerabild weitgehend herausnehmen
    hsv = cv2.cvtColor(np.uint8([[[b, g, r]]]), cv2.COLOR_BGR2HSV)
    hsv[0, 0, 1] = int(hsv[0, 0, 1] * 0.3)
    hsv[0, 0, 2] = max(int(hsv[0, 0, 2]), 150)
    b, g, r = cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR)[0, 0]
    return {"num_r": round(float(np.median(rad)), 1), "num_h": round(h, 1),
            "num_wratio": round(w / h, 2), "num_stroke": round(sw / h, 3),
            "num_color": "#%02x%02x%02x" % (int(r), int(g), int(b)), "num_n": len(hts)}, digits


def draw_overlay(img, calib):
    """Zeichnet die Board-Ringe laut Kalibrierung ins Kamerabild."""
    if not calib:
        return
    Hinv = np.linalg.inv(np.array(calib["H"], dtype=np.float64))
    col = (192, 79, 255)
    for r in (R_BULL, R_OBULL, R_TIN, R_TOUT, R_DIN, R_DOUT):
        circle = np.array([[board_point(r, a) for a in range(0, 361, 4)]], dtype=np.float64)
        pts = cv2.perspectiveTransform(circle, Hinv)[0].astype(np.int32)
        cv2.polylines(img, [pts], True, col, 1, cv2.LINE_AA)
    for k in range(20):
        a = k * 18 - 9
        seg = np.array([[board_point(R_OBULL, a), board_point(R_DOUT, a)]], dtype=np.float64)
        p = cv2.perspectiveTransform(seg, Hinv)[0].astype(np.int32)
        cv2.line(img, tuple(p[0]), tuple(p[1]), col, 1, cv2.LINE_AA)
    for pt in calib.get("points", []):
        cv2.circle(img, (int(pt[0]), int(pt[1])), 6, (255, 220, 63), 2, cv2.LINE_AA)


RING_VARIANTS = [  # (Saettigung min, Rot bis Farbton, Rot ab Farbton): von locker bis streng
    (90, 10, 165), (130, 7, 170), (160, 5, 172), (110, 4, 174),
]


def ring_masks(img, variant=0):
    """Rote und gruene Felder (Doppel, Triple, Bull) als Masken.
    Strengere Varianten schliessen orange/warm beleuchtete Waende und Holz aus."""
    smin, rhi, rlo = RING_VARIANTS[variant]
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    red = cv2.inRange(hsv, (0, smin, 60), (rhi, 255, 255)) | cv2.inRange(hsv, (rlo, smin, 60), (180, 255, 255))
    green = cv2.inRange(hsv, (38, max(70, smin - 30), 45), (92, 255, 255))
    k = np.ones((3, 3), np.uint8)
    return cv2.morphologyEx(red, cv2.MORPH_OPEN, k), cv2.morphologyEx(green, cv2.MORPH_OPEN, k)


def _board_blobs(red, green, hint=None):
    """Nur die farbigen Felder, die zum Board gehoeren: grosse Flaechen (Wand, Teppich) weg,
    dann die Felder behalten, die eng um die gemeinsame Mitte liegen."""
    hh, ww = red.shape
    keep = []
    for m in (red, green):
        cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        for c in cnts:
            a = cv2.contourArea(c)
            if a < 30 or a > 0.015 * ww * hh:
                continue
            x, y, w, h = cv2.boundingRect(c)
            if w > ww * 0.35 or h > hh * 0.35:
                continue
            mo = cv2.moments(c)
            if mo["m00"] <= 0:
                continue
            keep.append((c, np.array([mo["m10"] / mo["m00"], mo["m01"] / mo["m00"]]), a))
    if len(keep) < 12:
        return []
    cen = np.array([p for _, p, _ in keep])
    center = np.median(cen, axis=0)
    if hint is not None:  # die Doppel-20 liegt auf dem Board: Mitte zwischen Hint und Feldern starten
        center = (center + np.array(hint, np.float64)) / 2
    for _ in range(6):
        d = np.linalg.norm(cen - center, axis=1)
        lim = 2.2 * np.median(d) + 5
        sel = d <= lim
        if sel.sum() < 12:
            break
        center = np.median(cen[sel], axis=0)
    d = np.linalg.norm(cen - center, axis=1)
    lim = 2.2 * np.median(d) + 5
    return [c for (c, _, _), dd in zip(keep, d) if dd <= lim]


def _board_region(green, hint=None, margin=1.05, hsv=None):
    """Flaeche des Boards aus den gruenen Feldern schaetzen (gruen gibt es nur auf dem Board).
    Damit fallen rote/pinke Umrandungen (Surround), Schriftzuege und Waende aus der Rot-Maske.
    Liefert eine Maske oder None, wenn die gruenen Felder nicht reichen."""
    hh, ww = green.shape
    strength = None
    if hsv is not None:  # mittlere Saettigung x Helligkeit je gruener Flaeche
        n, lab = cv2.connectedComponents(green, connectivity=8)
        sv = hsv[..., 1].astype(np.float64) * hsv[..., 2]
        strength = np.bincount(lab.ravel(), weights=sv.ravel(), minlength=n) / np.maximum(np.bincount(lab.ravel(), minlength=n), 1)
    cnts, _ = cv2.findContours(green, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    blobs = []
    for c in cnts:
        a = cv2.contourArea(c)
        if a < 15 or a > 0.015 * ww * hh:
            continue
        x, y, w, h = cv2.boundingRect(c)
        if w > ww * 0.35 or h > hh * 0.35:
            continue
        mo = cv2.moments(c)
        if mo["m00"] <= 0:
            continue
        s = float(strength[lab[c[0][0][1], c[0][0][0]]]) if strength is not None else 1.0
        blobs.append((c, np.array([mo["m10"] / mo["m00"], mo["m01"] / mo["m00"]]), a, s))
    if len(blobs) < 8:
        return None
    if strength is not None:
        # Board-Felder sind kraeftig und hell gruen, Reflexe im dunklen Hintergrund blass und dunkel
        # (und koennen dabei gross sein): alles deutlich Blassere als die kraeftigsten Felder weglassen
        top = float(np.median(sorted((b[3] for b in blobs if b[2] >= 100), reverse=True)[:5] or [0]))
        blobs = [b[:3] for b in blobs if b[3] >= 0.4 * top]
        if len(blobs) < 8:
            return None
    # Ein Board hat 21 gruene Felder (10 Doppel, 10 Triple, Bull) und die sind gross; gruenes
    # Rauschen (Hintergrund, Reflexe) ist klein: nur die 21 groessten Flaechen ansehen
    blobs = [(b[0], b[1]) for b in sorted(blobs, key=lambda b: -b[2])[:21]]
    cen = np.array([p for _, p in blobs])
    center = np.median(cen, axis=0)
    for _ in range(4):  # Ausreisser (gruene Deko neben dem Board) weglassen
        d = np.linalg.norm(cen - center, axis=1)
        sel = d <= 1.9 * np.median(d) + 5
        if sel.sum() < 8:
            return None
        center = np.median(cen[sel], axis=0)
    pts = np.vstack([c.reshape(-1, 2) for (c, _), s in zip(blobs, sel) if s])
    hull = cv2.convexHull(pts)
    if len(hull) < 5:
        return None
    (cx, cy), (w, h), ang = cv2.fitEllipse(hull)
    if w < 60 or h < 20:
        return None
    if hint is not None:  # der Tipp auf die Doppel-20 muss (grob) auf dieser Flaeche liegen
        near = np.zeros(green.shape, np.uint8)
        cv2.ellipse(near, ((cx, cy), (w * 1.3, h * 1.3), ang), 255, -1)
        hx, hy = int(round(hint[0])), int(round(hint[1]))
        if not (0 <= hx < ww and 0 <= hy < hh and near[hy, hx]):
            return None  # sonst ist das nicht das Board: lieber nichts wegschneiden
    mask = np.zeros(green.shape, np.uint8)
    cv2.ellipse(mask, ((cx, cy), (w * margin, h * margin), ang), 255, -1)
    return mask


def _drop_short_runs(cls, pos, min_len=8):
    """Farbsprenkel entfernen: ein Feld ist 18 Grad breit, ein Farbwechsel, der nur ein paar
    Strahlen lang haelt (Reflex, Draht, Rand der Umrandung), ist keine Segmentgrenze."""
    n = len(cls)
    for _ in range(40):
        idx = [k for k in range(n) if cls[k]]
        if len(idx) < 2:
            return
        runs, start = [], 0  # Laeufe gleicher Farbe ueber die farbigen Strahlen (Luecken zaehlen nicht)
        for j in range(1, len(idx) + 1):
            if j == len(idx) or cls[idx[j]] != cls[idx[start]]:
                runs.append(idx[start:j])
                start = j
        if len(runs) > 2 and cls[runs[0][0]] == cls[runs[-1][0]]:  # Kreis: erster und letzter Lauf gehoeren zusammen
            runs[0] = runs.pop() + runs[0]
        short = min(runs, key=len)
        if len(runs) < 3 or len(short) >= min_len:
            return
        for k in short:
            cls[k], pos[k] = 0, None


def _classify(red, green, pts):
    h, w = red.shape
    out = []
    for x, y in pts:
        xi, yi = int(round(x)), int(round(y))
        if 0 <= xi < w and 0 <= yi < h:
            out.append(1 if red[yi, xi] else 2 if green[yi, xi] else 0)
        else:
            out.append(0)
    return out


def _outer_edge(ring, center, p, max_r_factor=1.18):
    """Vom Punkt p aus nach aussen bis zum Ende des farbigen Doppelrings laufen."""
    cx, cy = center
    dx, dy = p[0] - cx, p[1] - cy
    last = None
    for f in np.linspace(0.92, max_r_factor, 60):
        x, y = cx + dx * f, cy + dy * f
        xi, yi = int(round(x)), int(round(y))
        if 0 <= yi < ring.shape[0] and 0 <= xi < ring.shape[1] and ring[yi, xi]:
            last = (x, y)
    return last
