"""Teil von camera.py: Pfade, Board-Geometrie, Bildhilfen, Kamera (Cam).

Laeuft im Namensraum von camera.py (camera.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus camera.py und den Teilen davor sind da. Nicht einzeln importieren."""


CALIB_PATH = os.path.join(BASE, "kalibrierung.json")
LOG_DIR = os.path.join(BASE, "testprotokoll")
LOG_KEEP = 300
# Rohbilder je Pfeil (testprotokoll/roh, Grundlage fuers Nachrechnen und Lernen): 0 = unbegrenzt behalten.
# Geloescht wird dann nur, wenn auf der Platte weniger als ROH_MIN_FREI_GB frei sind (aelteste zuerst).
ROH_KEEP = 0
ROH_MIN_FREI_GB = 20      # auf kleinen Platten hoechstens 10 % der Platte (siehe _roh_aufraeumen)
ROH_MIN_BEHALTEN = 200    # die neuesten Wuerfe bleiben auch bei voller Platte (Spitze antippen, Lerndaten)

# Echte Masse eines Steeldart-Boards in mm (Radius)
R_BULL, R_OBULL, R_TIN, R_TOUT, R_DIN, R_DOUT = 6.35, 15.9, 99.0, 107.0, 162.0, 170.0
# Wertungsgrenzen (wo ein Feld fuer die Punkte anfaengt): Triple und Doppel sind im Kamerabild breiter, als die
# Masse oben sagen (Draehte und Farbkante). Gemessen 01.12.2026 an einem zweiten Board rundum in 3 Kameras: Triple innen
# 97-98 mm, Doppel innen 159-161 mm. Und an 7940 Wuerfen beider Boards mit den Korrekturen der Spieler:
# mit diesen Grenzen 80 korrigierte Wuerfe mehr richtig, 27 unkorrigierte anders (netto +53); nur aus Wuerfen bis
# 26.11. gewaehlt und an den spaeteren geprueft: netto +13. Die Masse oben bleiben fuer Kalibrierung und Zeichnen.
W_TIN, W_TOUT, W_DIN, W_DOUT = 97.5, 107.0, 161.5, 170.5
W_START = (W_TIN, W_TOUT, W_DIN, W_DOUT)   # Startwerte; jedes Board lernt seine eigenen (grenzen_lernen)
SEG_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
# Kalibrierpunkte auf dem aeusseren Doppeldraht: Grenze 20|1, 6|10, 3|19, 11|14
CALIB_ANGLES = [9.0, 99.0, 189.0, 279.0]
CALIB_LABELS = ["Grenze 20 | 1", "Grenze 6 | 10", "Grenze 3 | 19", "Grenze 11 | 14"]


def board_point(r, angle_deg):
    a = math.radians(angle_deg)
    return (r * math.sin(a), -r * math.cos(a))


CALIB_BOARD = np.array([board_point(R_DOUT, a) for a in CALIB_ANGLES], dtype=np.float32)


def score_of(x, y):
    """Feld fuer einen Punkt auf dem Board (mm). Liefert dict(s, m)."""
    r = math.hypot(x, y)
    if r <= R_BULL:
        return {"s": 25, "m": 2}
    if r <= R_OBULL:
        return {"s": 25, "m": 1}
    if r > W_DOUT:
        return {"s": 0, "m": 1}
    ang = (math.degrees(math.atan2(x, -y)) + 360) % 360
    num = SEG_ORDER[int(((ang + 9) % 360) // 18)]
    if W_TIN < r <= W_TOUT:
        return {"s": num, "m": 3}
    if W_DIN < r <= W_DOUT:
        return {"s": num, "m": 2}
    return {"s": num, "m": 1}


def wire_info(x, y):
    """Abstand (mm) zum naechsten Draht und das Feld auf dessen anderer Seite."""
    r = math.hypot(x, y)
    best = None
    for R in (R_BULL, R_OBULL, W_TIN, W_TOUT, W_DIN, W_DOUT):
        d = abs(r - R)
        if best is None or d < best[0]:
            k = (R + (1.5 if r <= R else -1.5)) / (r or 1e-6)
            best = (d, (x * k, y * k) if r > 1e-6 else (0.0, R + 1.5))
    if R_OBULL < r <= W_DOUT:
        ang = (math.degrees(math.atan2(x, -y)) + 360) % 360
        off = ((ang + 9) % 18)                      # 0..18 innerhalb des Segments
        da = off if off < 9 else off - 18           # Winkel zum naechsten Segmentdraht (mit Vorzeichen)
        d = abs(r * math.sin(math.radians(da)))
        if d < best[0]:
            a2 = math.radians(ang - da - math.copysign(max(1.0, math.degrees(1.5 / r)), da))
            best = (d, (r * math.sin(a2), -r * math.cos(a2)))
    return best[0], score_of(*best[1])


CONF_DRAHT_MM = 2.0     # Warnung bei Draht naeher als das (vorher zusaetzlich 0.7 bis 4 mm)
CONF_UNEINIG_MM = 5.0   # eine gute Kamera mit anderem Feld warnt nur, wenn ihr Punkt so weit weg liegt


def score_conf(p, raw):
    """Wie sicher ist der Wert? Liefert dict(conf 0..1, alt = zweitwahrscheinlichstes Feld oder None)."""
    sc = score_of(*p)
    key = lambda q: (q["s"], q["m"])
    conf, alt = 1.0, None
    good = [e for e in raw if e.get("ok") and e.get("board") is not None]
    votes = {}
    for e in good:
        q = score_of(*e["board"])
        # nur Kameras zaehlen, deren Punkt deutlich vom Ergebnis abweicht (Bench 14.11.: weniger Fehlwarnungen, keine Fehler verloren)
        if key(q) != key(sc) and math.dist(e["board"], p) > CONF_UNEINIG_MM:
            votes[key(q)] = votes.get(key(q), 0) + 1
    if votes:
        k = max(votes, key=votes.get)
        alt = {"s": k[0], "m": k[1]}
        conf = min(conf, 0.5)
    d, nb = wire_info(*p)
    if d < CONF_DRAHT_MM:
        conf = min(conf, 0.4)
    if alt is None and d < 4.0 and key(nb) != key(sc):
        alt = nb
    if len(good) < 2:
        conf = min(conf, 0.6)
    if any(e.get("fallback") for e in raw):
        conf = min(conf, 0.2)
    return {"conf": round(conf, 2), "alt": alt, "draht": round(d, 1)}


def combine_points(pts, max_spread=14.0):
    """Mehrere Kamera-Schaetzungen zu einem Punkt zusammenfassen."""
    pts = [p for p in pts if p is not None and math.hypot(*p) < 240]
    if not pts:
        return None
    if len(pts) >= 3:
        # Ausreisser entfernen: Punkt mit groesstem Abstand zu den anderen
        def spread(i):
            return sum(math.dist(pts[i], pts[j]) for j in range(len(pts)) if j != i)
        worst = max(range(len(pts)), key=spread)
        others = [p for k, p in enumerate(pts) if k != worst]
        if math.dist(*others[:2]) < max_spread and spread(worst) / (len(pts) - 1) > max_spread:
            pts = others
    xs = sorted(p[0] for p in pts)
    ys = sorted(p[1] for p in pts)
    mid = len(pts) // 2
    if len(pts) % 2:
        return (xs[mid], ys[mid])
    return ((xs[mid - 1] + xs[mid]) / 2, (ys[mid - 1] + ys[mid]) / 2)


TIP_BACK = 0.2  # Anteil der Maskenbreite, um den die Spitze zurueckgesetzt wird


def find_tip(mask, direction="down"):
    """Spitze eines Pfeils im Differenzbild.

    direction: "down"/"up"/"left"/"right" oder ein Vektor (dx, dy), der im Bild
    zur Spitze zeigt (wird bei "auto" aus der Kalibrierung berechnet).
    """
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    c = max(contours, key=cv2.contourArea)
    if cv2.contourArea(c) < 12:
        return None
    pts = c.reshape(-1, 2).astype(np.float64)
    if isinstance(direction, (tuple, list)):
        v = np.array(direction, dtype=np.float64)
    else:
        v = np.array({"up": (0, -1), "left": (-1, 0), "right": (1, 0)}.get(direction, (0, 1)), dtype=np.float64)
    v /= (np.linalg.norm(v) or 1.0)
    proj = pts @ v
    near = pts[proj >= proj.max() - 2]  # Mittel der Konturpunkte ganz an der Spitze
    tip = near.mean(axis=0)
    # Die Differenz-Maske ist ein paar Pixel breiter als der echte Pfeil (Unschaerfe, Rundung).
    # Um die halbe Breite kurz hinter der Spitze zuruecksetzen, sonst liegt der Punkt zu weit vorn.
    back = pts[(proj >= proj.max() - 10) & (proj <= proj.max() - 6)]
    if len(back) >= 2:
        perp = np.array([-v[1], v[0]])
        w = float((back @ perp).max() - (back @ perp).min())
        tip = tip - v * min(w * TIP_BACK, 3.0)
    return (float(tip[0]), float(tip[1]))


def cam_geometry(H, size=(1280, 720)):
    """Kameralage aus der Kalibrierung schaetzen (Brennweite, Drehung, Abstand).
    Damit weiss man, wie ein senkrecht im Board steckender Pfeil im Bild verlaeuft:
    alle Pfeile zeigen auf einen gemeinsamen Fluchtpunkt."""
    if H is None:
        return None
    try:
        G = np.linalg.inv(np.array(H, dtype=np.float64))
    except np.linalg.LinAlgError:
        return None
    cx, cy = size[0] / 2.0, size[1] / 2.0
    g1, g2, g3 = G[:, 0], G[:, 1], G[:, 2]
    def uvw(g):
        return g[0] - cx * g[2], g[1] - cy * g[2], g[2]
    u1, v1, w1 = uvw(g1)
    u2, v2, w2 = uvw(g2)
    cands = []
    if abs(w1 * w2) > 1e-14:
        f2 = -(u1 * u2 + v1 * v2) / (w1 * w2)
        if f2 > 0:
            cands.append(f2)
    den = w1 * w1 - w2 * w2
    if abs(den) > 1e-14:
        f2 = (u2 * u2 + v2 * v2 - u1 * u1 - v1 * v1) / den
        if f2 > 0:
            cands.append(f2)
    if not cands:
        return None
    f = math.sqrt(float(np.median(cands)))
    if not (0.12 * size[0] < f < 3.0 * size[0]):
        return None
    K = np.array([[f, 0, cx], [0, f, cy], [0, 0, 1.0]])
    Ki = np.linalg.inv(K)
    a1, a2 = Ki @ g1, Ki @ g2
    lam = 2.0 / (np.linalg.norm(a1) + np.linalg.norm(a2))
    r1, r2, t = a1 * lam, a2 * lam, (Ki @ g3) * lam
    if t[2] < 0:
        r1, r2, t = -r1, -r2, -t
    r3 = np.cross(r1, r2)
    r3 /= np.linalg.norm(r3)
    n = r3 if r3 @ (-t) > 0 else -r3   # zeigt vom Board zur Kamera (da ragen die Pfeile hin)
    return {"K": K, "r1": r1, "r2": r2, "t": t, "n": n, "f": f}


def _project(geo, X):
    v = geo["K"] @ X
    return np.array([v[0] / v[2], v[1] / v[2]])


def dart_dir(geo, H, p):
    """Bildrichtung, in der vom Bildpunkt p aus die Spitze liegt (vom Flight ins Board)."""
    xy = to_board(H, p)
    if xy is None:
        return None
    X = geo["r1"] * xy[0] + geo["r2"] * xy[1] + geo["t"]
    a, b = _project(geo, X), _project(geo, X - geo["n"] * 30.0)
    d = b - a
    nd = np.linalg.norm(d)
    return d / nd if nd > 1e-6 else None


WALK_MAX = 600


def dart_roi(geo, shape, r=240.0, height=250.0):
    """Bildbereich, in dem ein im Board steckender Pfeil ueberhaupt liegen kann: das Board und der
    Raum davor bis zur Pfeillaenge. Was sich ausserhalb aendert (jemand laeuft hinten durchs Bild,
    Schatten an der Wand), ist kein Pfeil. 250 mm reichen auch fuer lange Pfeile (Steeldarts mit
    langem Schaft ragen bis etwa 190 mm heraus; gemessen hier: fast alle unter 150 mm)."""
    pts = []
    for a in range(0, 360, 10):
        x, y = board_point(r, a)
        X = geo["r1"] * x + geo["r2"] * y + geo["t"]
        for h in (0.0, height):
            pts.append(_project(geo, X + geo["n"] * h))
    hull = cv2.convexHull(np.array(pts, np.float32)).astype(np.int32)
    m = np.zeros(shape[:2], np.uint8)
    cv2.fillConvexPoly(m, hull, 255)
    return m


def color_diff(a, b, a_weich=None, b_weich=None):
    """Groesster Unterschied ueber die drei Farbkanaele zweier (weichgezeichneter) Farbbilder.
    Wird je Pfeil und Kamera nur einmal gerechnet und fuer beide Masken benutzt. a_weich/b_weich: schon
    weichgezeichnete Bilder (spart das Rechnen, Ergebnis gleich)."""
    a = a_weich if a_weich is not None else cv2.GaussianBlur(a, (5, 5), 0)
    b = b_weich if b_weich is not None else cv2.GaussianBlur(b, (5, 5), 0)
    # Helligkeit nur an jedem 8. Pixel (wie bisher gemessen), aber auch nur dort umrechnen statt im ganzen Bild
    gray8 = lambda x: cv2.cvtColor(np.ascontiguousarray(x[::8, ::8]), cv2.COLOR_BGR2GRAY)
    off = int(np.median(gray8(a))) - int(np.median(gray8(b)))
    if abs(off) > 6:  # Licht hat sich insgesamt geaendert: altes Bild auf die neue Helligkeit umrechnen
        return np.abs(a.astype(np.int16) - (b.astype(np.int16) + off)).max(axis=2).astype(np.uint8)
    c = cv2.split(cv2.absdiff(a, b))  # gleiche Zahlen wie oben, aber ohne Umweg ueber 16-Bit-Bilder
    return cv2.max(cv2.max(c[0], c[1]), c[2])


def color_diff_mask(a, b, thr, k_open, d=None):
    """Differenzmaske aus Farbbildern: groesster Unterschied ueber die drei Farbkanaele (findet gelbe,
    pinke, bunte Flights und Schaefte, die im Graubild kaum vom Board abweichen)."""
    if d is None:
        d = color_diff(a, b)
    _, m = cv2.threshold(d, thr, 255, cv2.THRESH_BINARY)
    return cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((k_open, k_open), np.uint8))


def tip_diff_mask(a, b, thr_min, k, d=None, thr=None):
    """Empfindliche Differenzmaske fuer den Lauf zur Pfeilspitze. Die Schwelle richtet sich nach dem
    Bildrauschen DIESER Kamera in DIESEM Licht (90 % aller Pixel aendern sich zwischen zwei Bildern
    hoechstens um diesen Wert), statt eine feste Zahl anzunehmen: bei ruhigem Bild bleibt es bei
    thr_min, bei unruhigem Bild (anderes Licht, andere Kamera) steigt sie mit. Eine Schwelle im
    Rauschen laesst die Suche ueber die Spitze hinaus in Schatten und Flimmern laufen."""
    if d is None:
        d = color_diff(a, b)
    if thr is None:
        thr = max(float(thr_min), k * float(np.percentile(d[::4, ::4], 90)))
    _, m = cv2.threshold(d, int(round(thr)), 255, cv2.THRESH_BINARY)
    return cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))


CAMERA_CONTRAST = 24   # None = Kamera nicht anfassen; Werkswert der Kameras ist 40


AXIS_CORR = 14   # halbe Korridorbreite (px) beim Lauf entlang des Pfeils; 6 verlor schraeg stehende Pfeile (v. a. linke Kamera)


def dart_axis(mask, mask_lo, d):
    """Pfeil im Differenzbild: Schwerpunkt des groessten Teils (meist der Flight) und von dort
    entlang der Pfeilrichtung d bis zum letzten veraenderten Pixel (Spitze im Board) laufen."""
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not contours:
        return None
    contours = sorted(contours, key=cv2.contourArea, reverse=True)
    top = cv2.contourArea(contours[0])
    if top < 12:
        return None
    # Der groesste Teil ist meist der Flight, aber nicht immer: hinter dem Board kann sich etwas
    # Groesseres bewegt haben, oder der Flight ist von anderen Pfeilen verdeckt und zerfaellt. Deshalb
    # von den groessten Teilen aus laufen und den nehmen, von dem aus der Pfeil am weitesten reicht.
    best = None
    nz = cv2.findNonZero(mask)  # einmal fuer alle Startpunkte (x, y), zeilenweise wie np.nonzero
    allp = nz.reshape(-1, 2).astype(np.float64)
    for c in contours[:3]:
        if cv2.contourArea(c) < max(12.0, 0.08 * top):
            break
        res = _dart_axis_from(c, mask, mask_lo, d, allp)
        if res and (best is None or res["run"] > best["run"]):
            best = res
    return best


def _dart_axis_from(c, mask, mask_lo, d, allp=None):
    m = cv2.moments(c)
    if m["m00"] <= 0:
        return None
    cen = np.array([m["m10"] / m["m00"], m["m01"] / m["m00"]])
    d = np.array(d, dtype=np.float64)
    d /= (np.linalg.norm(d) or 1.0)
    perp = np.array([-d[1], d[0]])
    hh, ww = mask_lo.shape
    # Richtung leicht nachfuehren: Hauptachse des Teils, wenn laenglich und fast gleich gerichtet
    pts = c.reshape(-1, 2).astype(np.float64)
    if len(pts) >= 8:
        cov = np.cov((pts - cen).T)
        ev, evec = np.linalg.eigh(cov)
        if ev[1] > 6 * max(ev[0], 1e-6):
            a = evec[:, 1] * (1 if evec[:, 1] @ d > 0 else -1)
            if a @ d > math.cos(math.radians(12)):
                d = a / np.linalg.norm(a)
                perp = np.array([-d[1], d[0]])
    # Schraeg steckender Pfeil: der Schaft verlaesst den Korridor, wenn man vom Flight nur in die
    # erwartete Richtung laeuft. Deshalb die Achse durch die veraenderten Pixel legen, die vom Flight
    # aus in einem breiten Streifen Richtung Board liegen (Flight, Schaft und Barrel liegen auf einer
    # Linie), und den Start auf diese Linie schieben.
    if allp is None:
        ys_a, xs_a = np.nonzero(mask)
        allp = np.stack([xs_a, ys_a], axis=1).astype(np.float64)
    for half in (60.0, 35.0):
        rel = allp - cen
        along, side = rel @ d, rel @ perp
        sel = allp[(np.abs(side) < half) & (along > -50) & (along < 420)]
        if len(sel) < 80:
            break
        mu = sel.mean(axis=0)
        ev, evec = np.linalg.eigh(np.cov((sel - mu).T))
        if ev[1] < 8 * max(ev[0], 1e-6):
            break
        a = evec[:, 1] * (1 if evec[:, 1] @ d > 0 else -1)
        if a @ d < math.cos(math.radians(45)):
            break
        cen = mu + a * ((cen - mu) @ a)
        d = a / np.linalg.norm(a)
        perp = np.array([-d[1], d[0]])
    # Hoechstens so weit (px) vom Flight bis zur Spitze laufen. Gemessen hier: meist ~175, laengster 359; mit Luft
    # fuer laengere Pfeile oder Kameras naeher am Board (frueher 420). Der Lauf endet sonst an der Luecke hinter der Spitze.
    steps = np.arange(WALK_MAX, dtype=np.float64)
    offsets = np.arange(-AXIS_CORR, AXIS_CORR + 1, dtype=np.float64)
    def walk(d, perp):
        # Alle Messpunkte des Korridors auf einmal abfragen (numpy statt 12000 einzelner Abfragen in
        # Python, das war auf schwachen Rechnern der groesste Zeitfresser je Pfeil)
        q = cen[None, :] + steps[:, None] * d[None, :]
        xi = np.rint(q[:, 0:1] + perp[0] * offsets[None, :]).astype(np.int64)
        yi = np.rint(q[:, 1:2] + perp[1] * offsets[None, :]).astype(np.int64)
        inside = (xi >= 0) & (xi < ww) & (yi >= 0) & (yi < hh)
        xc, yc = np.clip(xi, 0, ww - 1), np.clip(yi, 0, hh - 1)
        hit = (mask_lo[yc, xc] > 0) & inside
        n = hit.sum(axis=1)
        mean_off = (hit * offsets[None, :]).sum(axis=1) / np.maximum(n, 1)
        solid = ((mask[yc, xc] > 0) & hit).any(axis=1)
        okrow = (n > 0) & ((np.abs(mean_off) <= 4.0 * AXIS_CORR / 6.0) | (n >= 3))
        last, gap, hits = 0.0, 0, []
        for st in range(WALK_MAX):
            # Nach einer laengeren Luecke (schwarzer Schaft vor schwarzem Feld) nur weiterlaufen, wenn
            # dahinter wieder ein deutlicher Teil des Pfeils kommt, nicht bei blossem Rauschen
            if okrow[st] and (gap <= 30 or solid[st]):
                last, gap = float(st), 0
                hits.append(q[st] + perp * float(mean_off[st]))
            else:
                gap += 1
                if gap > 70:
                    break
        return last, hits
    # Achse an die tatsaechlich sichtbaren Pfeil-Pixel anpassen (Pfeile stecken oft schraeg)
    for _ in range(3):
        last, hits = walk(d, perp)
        if len(hits) < 15:
            break
        hp = np.array(hits)
        if np.linalg.norm(hp[-1] - hp[0]) < 30:
            break
        allp = np.vstack([hp, cen[None, :]])
        mu = allp.mean(axis=0)
        _, evec = np.linalg.eigh(np.cov((allp - mu).T))
        a = evec[:, 1] * (1 if evec[:, 1] @ d > 0 else -1)
        if a @ d < math.cos(math.radians(20)):
            break
        # Linie durch den Schwerpunkt der Pfeil-Pixel; Startpunkt cen auf diese Linie schieben
        cen = mu + a * ((cen - mu) @ a)
        d = a / np.linalg.norm(a)
        perp = np.array([-d[1], d[0]])
    last, hits = walk(d, perp)
    tip = cen + d * max(0.0, last - 1.0)
    return {"cen": (float(cen[0]), float(cen[1])), "dir": (float(d[0]), float(d[1])), "tip": (float(tip[0]), float(tip[1])), "run": float(last)}


def intersect_lines(lines):
    """Punkt, der allen Linien (Punkt, Richtung) am naechsten liegt. Ausreisser-Linie wird verworfen.
    Liefert (Punkt, groesster Abstand) oder (None, None), wenn die Linien zu parallel sind."""
    def solve(ls):
        A = np.zeros((2, 2))
        b = np.zeros(2)
        for P, u in ls:
            M = np.eye(2) - np.outer(u, u)
            A += M
            b += M @ P
        if np.linalg.cond(A) > 25:
            return None, None
        x = np.linalg.solve(A, b)
        res = max(float(np.linalg.norm((np.eye(2) - np.outer(u, u)) @ (x - P))) for P, u in ls)
        return x, res
    lines = [(np.array(P, np.float64), np.array(u, np.float64) / np.linalg.norm(u)) for P, u in lines]
    if len(lines) < 2:
        return None, None
    x, res = solve(lines)
    if len(lines) >= 3 and (x is None or res > 8.0):
        best = None
        for k in range(len(lines)):
            sub = lines[:k] + lines[k + 1:]
            xs, rs = solve(sub)
            if xs is not None and (best is None or rs < best[1]):
                best = (xs, rs)
        if best is not None and (x is None or best[1] < res):
            x, res = best
    return x, res


def tip_direction(H):
    """In welche Bildrichtung zeigt die Pfeilspitze? Aus der Perspektive der Kalibrierung.

    Ein Pfeil steht senkrecht aus dem Board heraus, Richtung Kamera. Im Bild laeuft er
    von der Spitze zur fernen Seite des Boards. Die ferne Seite erkennt man daran, dass
    das Bild der Board-Mitte (Bull) gegenueber der Mitte der Board-Ellipse dorthin
    verschoben ist. Die Spitze liegt also in Richtung Ellipsenmitte minus Bull.
    """
    if H is None:
        return None
    Hinv = np.linalg.inv(np.array(H, dtype=np.float64))
    circle = np.array([[board_point(R_DOUT, a) for a in range(0, 360, 3)]], dtype=np.float64)
    pts = cv2.perspectiveTransform(circle, Hinv)[0].astype(np.float32)
    (ex, ey), _, _ = cv2.fitEllipse(pts)
    bx, by = cv2.perspectiveTransform(np.array([[[0.0, 0.0]]]), Hinv)[0][0]
    v = (ex - bx, ey - by)
    if np.hypot(*v) < 0.5:  # kaum Perspektive: dann Standard
        return None
    return (float(v[0]), float(v[1]))


def calib_fit(img, H):
    """Passt eine Kalibrierung zu diesem Bild? Anteil der Doppel-/Triple-Punkte, die farbig sind."""
    if H is None:
        return 0.0
    red, green = ring_masks(img)
    ring = cv2.dilate(red | green, np.ones((5, 5), np.uint8))
    Hinv = np.linalg.inv(np.array(H, dtype=np.float64))
    pts = [board_point(r, a + 0.5) for r in ((R_DIN + R_DOUT) / 2, (R_TIN + R_TOUT) / 2) for a in range(0, 360, 6)]
    img_pts = cv2.perspectiveTransform(np.array([pts], dtype=np.float64), Hinv)[0]
    hits = _classify(ring, ring, img_pts)
    return sum(1 for h in hits if h) / len(hits)


def board_score(img):
    """Wie sehr sieht dieses Kamerabild nach Dartboard aus? (Anteil roter + gruener Ringe)"""
    red, green = ring_masks(img)
    fr = cv2.countNonZero(red) / red.size
    fg = cv2.countNonZero(green) / green.size
    if fr < 0.002 or fg < 0.002:
        return 0.0
    blobs = 0
    for m in (red, green):  # getrennt zaehlen, rote und gruene Felder beruehren sich
        n, _, stats, _ = cv2.connectedComponentsWithStats(m, 8)
        blobs += int(np.sum(stats[1:, cv2.CC_STAT_AREA] > 30)) if n > 1 else 0
    if blobs < 12:  # ein Board hat viele einzelne rote/gruene Felder
        return 0.0
    return round(min(fr, fg) * 2 + min(blobs, 80) / 4000, 4)


def to_board(H, pt):
    if H is None or pt is None:
        return None
    p = cv2.perspectiveTransform(np.array([[pt]], dtype=np.float32), H)[0][0]
    return (float(p[0]), float(p[1]))


def prep(frame):
    g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    return cv2.GaussianBlur(g, (5, 5), 0)


# Jede Kamera in einem eigenen Thread einlesen, mit 4 statt 1 Bildpuffer. Mit nur einem Puffer hat die Kamera
# keinen freien Platz, solange das Programm das letzte Bild noch entpackt: jedes zweite Bild geht verloren
# (gemessen unter Linux mit OV9732-Kameras: 15 statt 30 Bilder/s). Mehrere Puffer ohne eigenen Thread wuerden
# dagegen veraltete Bilder liefern; der Thread holt laufend ab, das Programm bekommt immer das neueste.
# Nur unter Linux gemessen; unter Windows (DirectShow) bleibt es beim bisherigen Weg, bis es dort getestet ist.
GRAB_THREADS = sys.platform.startswith("linux")
if os.environ.get("DARTRUNDE_GRAB_THREADS") in ("0", "1"):   # zum Ausprobieren ohne Code-Aenderung (z. B. unter Windows)
    GRAB_THREADS = os.environ["DARTRUNDE_GRAB_THREADS"] == "1"

# Ruhemodus: so lange (s) ohne jede Bewegung, dann nur noch jedes IDLE_EVERY-te Bild auswerten (30 -> 10 Bilder/s).
# Die erste Bewegung schaltet sofort zurueck; der erste Pfeil wird dadurch hoechstens ~70 ms spaeter bemerkt.
IDLE_AFTER = 60   # 0 = Ruhemodus aus
IDLE_EVERY = 3
IDLE_REFINE_EVERY = 600   # Ruhemodus: hoechstens so oft (s) pruefen, ob eine Kamera verrutscht ist (0 = aus)
IDLE_REFINE_QUIET = 180   # erst so lange (s) nach der letzten Bewegung (Wurf, Ziehen)

# Auswertung je Kamera nebeneinander (OpenCV und grosse numpy-Rechnungen geben dabei den Python-Lock frei).
# Auf dem Linux-Mini-PC gemessen ohne Gewinn (448 vs. 465 ms), weil die Kamera-Threads die Kerne schon belegen: aus.
PARALLEL_CAMS = False
_POOL = None


def _parallel(jobs):
    """Fuehrt die Aufgaben aus und liefert die Ergebnisse in derselben Reihenfolge."""
    global _POOL
    if not PARALLEL_CAMS or len(jobs) < 2:
        return [j() for j in jobs]
    if _POOL is None:
        import concurrent.futures
        _POOL = concurrent.futures.ThreadPoolExecutor(max_workers=3, thread_name_prefix="kamera")
    return [f.result() for f in [_POOL.submit(j) for j in jobs]]


class Cam:
    def __init__(self, index, width=1280, height=720):
        self.index = index
        self.cap = None
        self.ok = False
        self.frame = None
        self.gray = None
        self.lock = threading.Lock()
        self.width, self.height = width, height

    def open(self):
        backend = capture_backend()
        cap = cv2.VideoCapture(self.index, backend)
        if not cap.isOpened():
            self.ok = False
            return False
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))  # spart USB-Bandbreite
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.height)
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 4 if GRAB_THREADS else 1)
        if CAMERA_CONTRAST is not None:  # Werkswert 40 brennt die weissen Felder unter dem LED-Ring aus
            cap.set(cv2.CAP_PROP_CONTRAST, CAMERA_CONTRAST)
        self.cap = cap
        self.ok = True
        if GRAB_THREADS:
            self._cv = threading.Condition()
            self._new, self._seq, self._seen, self._fail, self._run = None, 0, 0, 0, True
            self._th = threading.Thread(target=self._grab, args=(cap,), daemon=True)
            self._th.start()
        return True

    def _grab(self, cap):
        """Liest diese Kamera fortlaufend ein (eigener Thread). Holen, Entpacken und Aufbereiten der drei
        Kamerabilder laufen so nebeneinander statt nacheinander: auf einem schwachen Rechner dauerte ein
        Durchlauf sonst laenger als ein Kamerabild (56 ms statt 33 ms), jedes zweite Bild ging verloren."""
        t_last = time.perf_counter()
        n = 0
        while self._run:
            n += 1
            if getattr(self, "idle", False) and n % IDLE_EVERY:
                # Ruhemodus: Bild abholen (sonst staut es sich), aber nicht entpacken. Spart den groessten Teil
                # der Rechenzeit, solange niemand spielt.
                if not cap.grab():
                    time.sleep(0.02)
                continue
            ok, f = cap.read()
            if not ok or f is None:
                with self._cv:
                    self._fail += 1
                    self._cv.notify_all()
                time.sleep(0.02)
                continue
            t_read = time.perf_counter()
            g = prep(f)
            t_now = time.perf_counter()
            # Messwerte: Abstand zwischen zwei Bildern dieser Kamera und Zeit fuers Aufbereiten (geglaettet)
            self.frame_ms = 0.9 * getattr(self, "frame_ms", t_now - t_last) + 0.1 * (t_now - t_last) * 1.0
            self.prep_ms = 0.9 * getattr(self, "prep_ms", t_now - t_read) + 0.1 * (t_now - t_read)
            t_last = t_now
            with self._cv:
                self._new, self._fail = (f, g), 0
                self._seq += 1
                self._cv.notify_all()

    def read(self, wait=0.5):
        if not self.cap:
            return None
        if getattr(self, "_th", None) is not None:
            # auf das naechste neue Bild warten; Bild und Graubild wechseln nur hier, zusammen
            with self._cv:
                if self._seq == self._seen and not self._fail and wait > 0:
                    self._cv.wait(wait)
                if self._seq == self._seen:
                    self.ok = False
                    return None
                self._seen = self._seq
                f, g = self._new
            self.ok = True
            with self.lock:
                self.frame, self.gray = f, g
            return g
        ok, f = self.cap.read()
        if not ok or f is None:
            self.ok = False
            return None
        self.ok = True
        with self.lock:
            self.frame = f
            self.gray = prep(f)
        return self.gray

    def close(self):
        th = getattr(self, "_th", None)
        if th is not None:
            self._run = False
            th.join(timeout=1.5)
            self._th = None
        if self.cap:
            self.cap.release()
        self.cap = None
        self.ok = False
