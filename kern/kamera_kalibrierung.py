"""Teil von camera.py: Board finden, Feinschliff, automatische Kalibrierung, Kameras waehlen.

Laeuft im Namensraum von camera.py (camera.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus camera.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------- Board ueber seine Struktur finden (unabhaengig von den Farben)
#
# Was nur ein Dartboard hat, egal wie Surround, Schrift oder Wand aussehen:
#   1. 20 Draehte, die alle durch einen Punkt laufen (10 Geraden durch das Bull).
#   2. Auf jedem Strahl vom Bull nach aussen zwei farbige Baender (Triple, Doppel) in einem festen
#      Abstandsverhaeltnis. "Farbig" heisst hier nur: kraeftiger als Schwarz und Weiss, welche Farbe
#      ist egal.
#   3. Die Aussenkanten dieser Baender liegen rundum auf je einer Ellipse.
# Schnittpunkte der Draehte mit den beiden Ellipsen = 40 genaue Punkte fuer das Gitter.

STRUCT_FIRST = True                        # False = nur die Farbmethode benutzen
STRUCT_R_TIN, STRUCT_R_DIN = R_TIN, R_DIN  # Innenkante der Farbbaender, nur zum Wiedererkennen der Ringe


def _wire_pencil(edges):
    """Den Punkt finden, durch den die meisten Geraden laufen (das Bull), und die 10 Drahtgeraden.
    Liefert (Mittelpunkt, [Winkel der Geraden in rad, 0..pi)) oder None."""
    for thr in (75,):  # HoughLines sortiert nach Staerke: ein Durchlauf, die staerksten Geraden zaehlen
        lines = cv2.HoughLines(edges, 1, np.pi / 720, thr)
        if lines is None or len(lines) < 10:
            continue
        L = lines[:300, 0, :].astype(np.float64)
        rho, th = L[:, 0], L[:, 1]
        cs, sn = np.cos(th), np.sin(th)
        m = min(len(L), 150)  # genug Paare, auch wenn kraeftige Surround-Kanten vorne in der Liste stehen
        ii, jj = np.triu_indices(m, 1)
        det = cs[ii] * sn[jj] - sn[ii] * cs[jj]
        ok = np.abs(det) > 0.17  # mindestens ~10 Grad zueinander
        ii, jj, det = ii[ok], jj[ok], det[ok]
        if len(ii) == 0:
            continue
        px = (rho[ii] * sn[jj] - rho[jj] * sn[ii]) / det
        py = (rho[jj] * cs[ii] - rho[ii] * cs[jj]) / det
        hh, ww = edges.shape
        inimg = (px > 0) & (px < ww) & (py > 0) & (py < hh)
        px, py = px[inimg], py[inimg]
        if len(px) == 0:
            continue
        d = np.abs(px[:, None] * cs[None, :] + py[:, None] * sn[None, :] - rho[None, :])
        near = d < 3.0
        bins = (th / (np.pi / 72)).astype(int)  # 2,5-Grad-Faecher: gleiche Gerade nicht doppelt zaehlen
        score = np.array([len(set(bins[r])) for r in near])
        best = int(np.argmax(score))
        if score[best] < 9:
            continue
        sel = near[best]
        for _ in range(3):  # Punkt mit allen Geraden verfeinern, die durch ihn laufen
            A = np.stack([cs[sel], sn[sel]], axis=1)
            c, *_ = np.linalg.lstsq(A, rho[sel], rcond=None)
            sel = np.abs(c[0] * cs + c[1] * sn - rho) < 2.5
            if sel.sum() < 9:
                break
        if sel.sum() < 9:
            continue
        ang = np.sort(th[sel] % np.pi)
        groups = [[ang[0]]]
        for a in ang[1:]:
            if a - groups[-1][-1] < np.radians(2.5):
                groups[-1].append(a)
            else:
                groups.append([a])
        if len(groups) > 1 and (groups[0][0] + np.pi) - groups[-1][-1] < np.radians(2.5):
            groups[0] = [a - np.pi for a in groups.pop()] + groups[0]
        if len(groups) < 10:
            continue  # mehr als 10 ist erlaubt: ein Surround kann eigene Linien zur Mitte haben, die fallen spaeter raus
        return np.array(c, np.float64), [float(np.mean(g)) % np.pi for g in groups]
    return None


def _colour_bands(img, c, n_rays=480):
    """Auf Strahlen vom Bull nach aussen die farbigen Baender suchen und je Strahl das Paar
    (Triple, Doppel) herausfinden, dessen Abstaende zu einem Dartboard passen.
    Liefert zwei Punktlisten: Aussenkante Triple, Aussenkante Doppel."""
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    col = cv2.GaussianBlur((hsv[..., 1].astype(np.float32) * hsv[..., 2].astype(np.float32)) / 255.0, (3, 3), 0)
    hh, ww = col.shape
    T = int(max(np.hypot(c[0], c[1]), np.hypot(ww - c[0], c[1]), np.hypot(c[0], hh - c[1]), np.hypot(ww - c[0], hh - c[1])))
    phis = np.arange(n_rays) * (2 * np.pi / n_rays)
    ts = np.arange(T, dtype=np.float32)
    mapx = (c[0] + np.cos(phis)[:, None] * ts[None, :]).astype(np.float32)
    mapy = (c[1] + np.sin(phis)[:, None] * ts[None, :]).astype(np.float32)
    prof = cv2.remap(col, mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    valid = (mapx >= 0) & (mapx < ww) & (mapy >= 0) & (mapy < hh)  # nur Messpunkte im Bild zaehlen
    thr, _ = cv2.threshold(np.clip(prof[valid], 0, 255).astype(np.uint8).reshape(-1, 1), 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # Schwelle fuer "farbig": etwas unter Otsu, damit blassere Ringfelder (ferne Seite) mitkommen, und
    # nie weit ueber dem Grundpegel von Schwarz/Weiss (ein knallbunter Surround zieht Otsu sonst hoch)
    thr = max(25.0, min(0.6 * float(thr), 3.0 * float(np.median(prof[valid]))))
    on = prof > thr
    kT, kD = 1.0 / R_TOUT, 1.0 / R_DOUT
    pts_t, pts_d, inner = [], [], []
    for k in range(n_rays):
        row = on[k].astype(np.int8)
        dif = np.diff(np.concatenate(([0], row, [0])))
        starts, ends = np.flatnonzero(dif == 1), np.flatnonzero(dif == -1)  # Band = [start, end)
        if len(starts) < 3:
            continue
        bands = []  # Luecken bis 2 px schliessen (Draht), Sprenkel unter 3 px weglassen
        for s, e in zip(starts, ends):
            if bands and s - bands[-1][1] <= 2:
                bands[-1][1] = e
            else:
                bands.append([s, e])
        bands = [b for b in bands if b[1] - b[0] >= 3]
        if len(bands) < 3 or bands[0][0] > 10:
            continue  # kein Bull am Anfang: Strahl laeuft auf einem Draht oder daneben
        row_p = prof[k]

        def edge(band, outer):
            """Kante eines Bandes auf halber Hoehe zwischen Bandmitte und Umgebung, auf Bruchteile
            eines Pixels genau. Haengt damit nicht an der Schwelle und kaum an der Unschaerfe."""
            s, e = band
            pk = s + int(np.argmax(row_p[s:e]))
            if outer:
                bg = float(np.median(row_p[e + 1:e + 7])) if e + 7 < T else thr / 2
                level = (float(row_p[pk]) + bg) / 2
                t = pk
                while t + 1 < T and row_p[t + 1] >= level:
                    t += 1
                va, vb = float(row_p[t]), float(row_p[min(t + 1, T - 1)])
                return t + ((va - level) / (va - vb) if va > vb else 0.0)
            bg = float(np.median(row_p[max(s - 7, 0):max(s - 1, 1)]))
            level = (float(row_p[pk]) + bg) / 2
            t = pk
            while t - 1 >= 0 and row_p[t - 1] >= level:
                t -= 1
            va, vb = float(row_p[t]), float(row_p[max(t - 1, 0)])
            return t - ((va - level) / (va - vb) if va > vb else 0.0)

        # Das Bull kann in zwei Baender zerfallen (rotes und gruenes Bull mit Draht dazwischen)
        bull_outs = [edge(b, True) for b in bands[:2]]
        best = None
        cand = bands[1:8]
        e_out = [edge(b, True) for b in cand]   # jede Kante nur einmal ausrechnen
        e_in = [edge(b, False) for b in cand]
        for i in range(len(cand) - 1):
            for j in range(i + 1, len(cand)):
                tT, tD = e_out[i], e_out[j]
                if tD <= tT:
                    continue
                # entlang eines Strahls durch die Mitte gilt bei jeder Perspektive: 1/t = alpha / r + beta
                alpha = (1.0 / tT - 1.0 / tD) / (kT - kD)
                beta = 1.0 / tT - alpha * kT
                if alpha <= 0 or alpha / 240.0 + beta <= 0:
                    continue
                pred = lambda r: 1.0 / (alpha / r + beta)
                wT, wD = cand[i][1] - cand[i][0], cand[j][1] - cand[j][0]
                tTi, tDi = e_in[i], e_in[j]
                eT = abs(pred(STRUCT_R_TIN) - tTi) / max(2.5, 0.3 * wT)
                eD = abs(pred(STRUCT_R_DIN) - tDi) / max(2.5, 0.3 * wD)
                pb = pred(R_OBULL)
                eB = min(abs(pb - bo) for bo in bull_outs) / max(3.0, 0.5 * pb)
                err = max(eT, eD, eB)
                if err <= 1.0 and (best is None or err < best[0]):
                    # gemessene Innenkanten in Board-mm (aus 1/t = alpha / r + beta), fuers Ausmessen des Boards
                    r_in = lambda t: alpha / (1.0 / t - beta) if 1.0 / t - beta > 0 else float("nan")
                    best = (err, tT, tD, r_in(tTi), r_in(tDi))
        if best:
            dx, dy = math.cos(phis[k]), math.sin(phis[k])
            pts_t.append((c[0] + dx * best[1], c[1] + dy * best[1]))
            pts_d.append((c[0] + dx * best[2], c[1] + dy * best[2]))
            inner.append((best[3], best[4]))
    globals()["_LAST_INNER"] = inner
    return np.array(pts_t, np.float64), np.array(pts_d, np.float64)


def _ellipse_norm(ell, pts):
    """Punkte ins Koordinatensystem der Ellipse umrechnen (Ellipse = Einheitskreis)."""
    (cx, cy), (w, h), ang = ell
    a = math.radians(ang)
    d = np.asarray(pts, np.float64) - np.array([cx, cy])
    x = (d[..., 0] * math.cos(a) + d[..., 1] * math.sin(a)) / (w / 2)
    y = (-d[..., 0] * math.sin(a) + d[..., 1] * math.cos(a)) / (h / 2)
    return x, y


def _ransac_ellipse(pts, tol=2.5, rounds=120):
    """Ellipse, auf der die meisten Punkte liegen (Ausreisser wie Schrift oder Surround fallen raus)."""
    if len(pts) < 40:
        return None
    rng = np.random.default_rng(7)
    p32 = pts.astype(np.float32)
    best = None
    for _ in range(rounds):
        try:
            ell = cv2.fitEllipse(p32[rng.choice(len(pts), 6, replace=False)])
        except cv2.error:
            continue
        if not (20 < ell[1][0] < 4000 and 20 < ell[1][1] < 4000):
            continue
        x, y = _ellipse_norm(ell, pts)
        inl = np.abs(np.hypot(x, y) - 1.0) * (min(ell[1]) / 2) < tol
        if best is None or inl.sum() > best[0]:
            best = (int(inl.sum()), inl)
    if best is None or best[0] < 40:
        return None
    inl = best[1]
    for _ in range(2):
        ell = cv2.fitEllipse(p32[inl])
        x, y = _ellipse_norm(ell, pts)
        inl = np.abs(np.hypot(x, y) - 1.0) * (min(ell[1]) / 2) < tol
        if inl.sum() < 40:
            return None
    return ell, int(inl.sum())


def _line_ellipse(p0, d, ell):
    """Beide Schnittpunkte der Geraden p0 + t * d mit der Ellipse."""
    x0, y0 = _ellipse_norm(ell, p0)
    x1, y1 = _ellipse_norm(ell, np.asarray(p0) + np.asarray(d))
    ux, uy = x1 - x0, y1 - y0
    A, B, C = ux * ux + uy * uy, 2 * (x0 * ux + y0 * uy), x0 * x0 + y0 * y0 - 1.0
    disc = B * B - 4 * A * C
    if A <= 0 or disc <= 0:
        return None
    r = math.sqrt(disc)
    return [np.asarray(p0) + np.asarray(d) * t for t in ((-B - r) / (2 * A), (-B + r) / (2 * A))]


def _structure_calibrate(img, hint=None, prev_H=None):
    """Board ueber Draehte und Ringgeometrie finden, ohne bestimmte Farben vorauszusetzen.
    Liefert wie _auto_calibrate (4 Punkte, Homographie, Qualitaet)."""
    gray = cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (3, 3), 0)
    edges = cv2.Canny(gray, 50, 150)
    pencil = _wire_pencil(edges)
    if pencil is None:
        raise ValueError("Draehte nicht gefunden.")
    c, angles = pencil
    pts_t, pts_d = _colour_bands(img, c)
    ell_d = _ransac_ellipse(pts_d)
    if ell_d is None:
        raise ValueError("Doppelring nicht gefunden.")
    ell_d, n_d = ell_d
    ell_t = _ransac_ellipse(pts_t)
    # Draehte genau legen: Kantenpunkte entlang jeder Geraden innerhalb des Doppelrings
    ys, xs = np.nonzero(edges)
    ep = np.stack([xs, ys], axis=1).astype(np.float64)
    ex, ey = _ellipse_norm(ell_d, ep)
    rr = np.hypot(ex, ey)
    ep = ep[(rr < 0.97) & (rr > 0.13)]
    # Die 10 Drahtgeraden nur aus Kanten INNERHALB des Doppelrings bestimmen (Linien im Surround, die
    # auch zur Mitte zeigen, stoeren dann nicht): in welche Richtungen von der Mitte liegen die meisten?
    d0 = ep - c
    hist = np.bincount(((np.arctan2(d0[:, 1], d0[:, 0]) % np.pi) / np.pi * 720).astype(int) % 720, minlength=720).astype(np.float64)
    hs = np.convolve(np.concatenate([hist[-2:], hist, hist[:2]]), np.array([1.0, 2.0, 3.0, 2.0, 1.0]), "valid")
    peaks = []
    for i in np.argsort(-hs):
        if all(min(abs(int(i) - p), 720 - abs(int(i) - p)) > 16 for p in peaks):  # mindestens 4 Grad Abstand
            peaks.append(int(i))
        if len(peaks) == 10:
            break
    dirs = [(p + 0.5) * np.pi / 720 for p in peaks]
    lines = []
    for width in (3.5, 2.5):  # zweiter Durchgang mit der verbesserten Mitte und engerem Band
        lines = []
        for phi in dirs:
            nrm = np.array([-math.sin(phi), math.cos(phi)])
            near = ep[np.abs((ep - c) @ nrm) < width]
            if len(near) < 40:
                raise ValueError("Draht zu schwach.")
            vx, vy, x0, y0 = cv2.fitLine(near.astype(np.float32), cv2.DIST_HUBER, 0, 0.01, 0.01).ravel()
            lines.append((np.array([x0, y0], np.float64), np.array([vx, vy], np.float64)))
        A = np.array([[-v[1], v[0]] for _, v in lines])
        b = np.array([-v[1] * p[0] + v[0] * p[1] for p, v in lines])
        c, *_ = np.linalg.lstsq(A, b, rcond=None)
        dirs = [math.atan2(v[1], v[0]) for _, v in lines]
    # 20 Strahlen im Uhrzeigersinn sortieren, je Strahl die Schnittpunkte mit Doppel- und Triple-Ellipse
    rays = []
    for p, v in lines:
        hits = _line_ellipse(p, v, ell_d)
        if hits is None:
            raise ValueError("Draht trifft den Doppelring nicht.")
        ht = _line_ellipse(p, v, ell_t[0]) if ell_t else None
        for s in (0, 1):
            q = hits[s]
            qt = None
            if ht is not None:
                qt = min(ht, key=lambda h: np.linalg.norm(h - q))
            rays.append((math.atan2(q[1] - c[1], q[0] - c[0]), q, qt))
    rays.sort(key=lambda r: r[0])
    # Wo ist oben? Der Tipp (oder die alte Kalibrierung) zeigt auf die Doppel-20: der naechste Draht
    # im Uhrzeigersinn ist die Grenze 20|1.
    if prev_H is not None:
        ref = cv2.perspectiveTransform(np.array([[board_point(166, 0)]], np.float64), np.linalg.inv(np.array(prev_H, np.float64)))[0][0]
    elif hint is not None:
        ref = np.array(hint, np.float64)
    else:
        raise ValueError("Bitte einmal auf die Doppel-20 tippen, damit klar ist, wo oben ist.")
    a_ref = math.atan2(ref[1] - c[1], ref[0] - c[0])
    j20 = next((k for k, r in enumerate(rays) if r[0] > a_ref), 0)
    src, dst = [tuple(c)], [(0.0, 0.0)]
    for n in range(20):
        _, q, qt = rays[(j20 + n) % 20]
        src.append(tuple(q)); dst.append(board_point(R_DOUT, 9 + 18 * n))
    for n in range(20):
        _, q, qt = rays[(j20 + n) % 20]
        if qt is not None:
            src.append(tuple(qt)); dst.append(board_point(R_TOUT, 9 + 18 * n))
    src, dst = np.array(src, np.float64), np.array(dst, np.float64)
    Hb, _ = cv2.findHomography(dst, src, cv2.RANSAC, 3.0)
    if Hb is None:
        raise ValueError("Kalibrierung fehlgeschlagen.")
    proj = cv2.perspectiveTransform(dst[:21].reshape(1, -1, 2), Hb)[0]
    inl = int((np.linalg.norm(proj - src[:21], axis=1) < 3.0).sum())
    quality = {"inliers": inl, "points": 21, "methode": "struktur", "strahlen": n_d}
    pts_out = cv2.perspectiveTransform(CALIB_BOARD.reshape(1, -1, 2).astype(np.float64), Hb)[0]
    pts_out = [[round(float(x), 1), round(float(y), 1)] for x, y in pts_out]
    H = cv2.getPerspectiveTransform(np.array(pts_out, np.float32), CALIB_BOARD)
    return pts_out, H, quality


def auto_calibrate(img, hint=None, prev_H=None):
    """Board suchen (grob, siehe _auto_calibrate_grob) und danach per Bildabgleich fein ausrichten (feinschliff)."""
    pts, H, q = _auto_calibrate_grob(img, hint, prev_H)
    if FEINSCHLIFF:
        try:
            H2, info = feinschliff(img, H)
            q = dict(q, feinschliff=info)
            if H2 is not None:
                H = H2
                pts = cv2.perspectiveTransform(CALIB_BOARD.reshape(1, -1, 2).astype(np.float64), np.linalg.inv(H))[0]
                pts = [[round(float(x), 1), round(float(y), 1)] for x, y in pts]
                H = cv2.getPerspectiveTransform(np.array(pts, np.float32), CALIB_BOARD)
        except Exception as e:
            q = dict(q, feinschliff={"fehler": str(e)[:120]})
    return pts, H, q


# ---- Feinschliff: Gitter per Bildabgleich nachschaerfen
# Die Grobsuche legt gerade Draehte und Ellipsen ueber die ganze Scheibe; das passt im Mittel, auf der der Kamera
# abgewandten Seite aber oft 2-3 mm daneben (gemessen 21.11.2026 an 3 Kameras: Gitter durchweg minimal zu gross).
# Hier wird eine ideale Scheibe so ins Kamerabild gezeichnet, wie das Gitter sie erwartet, und an ~150 Stellen
# (auch auf der abgewandten Seite) gemessen, um wie viel das echte Bild verschoben ist (Phasenkorrelation der
# Kantenbilder). Daran wird die Homographie neu angepasst - nur wenn das im Gegentest (Haelfte der Stellen
# angepasst, andere Haelfte geprueft) wirklich besser passt. Linsenverzeichnung lohnt nicht: gemessen kein Gewinn.
FEINSCHLIFF = True
_IDEAL = {}


def _ideal_board(px_mm=4.0, halb=175.0):
    key = (px_mm, halb)
    if key in _IDEAL:
        return _IDEAL[key]
    n = int(2 * halb * px_mm)
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32)
    x = (xx + 0.5) / px_mm - halb
    y = (yy + 0.5) / px_mm - halb
    r = np.hypot(x, y)
    a = (np.degrees(np.arctan2(x, -y)) + 9) % 360
    seg = (a // 18).astype(np.int32) % 2
    img = np.where(seg == 0, 40, 215).astype(np.float32)
    ring = ((r > R_TIN) & (r < R_TOUT)) | ((r > R_DIN) & (r < R_DOUT))
    img[ring] = np.where(seg[ring] == 0, 95, 135)
    img[r < R_OBULL] = 120
    img[r < R_BULL] = 80
    img[r > R_DOUT] = 25
    am = a % 18
    wire = np.minimum(am, 18 - am) * (np.pi / 180) * r < 0.6
    for R in (R_BULL, R_OBULL, R_TIN, R_TOUT, R_DIN, R_DOUT):
        wire |= np.abs(r - R) < 0.5
    img[wire & (r > R_OBULL - 0.5) & (r < R_DOUT + 0.6)] = 200
    _IDEAL[key] = img
    return img


def _kanten(g):
    g = cv2.GaussianBlur(g.astype(np.float32), (0, 0), 1.0)
    return cv2.magnitude(cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1))


def _abgleich(gray, H, win=48):
    """Verschiebung des echten Bildes gegen die ideale Scheibe an vielen Stellen -> (mm, px echt) Arrays."""
    px_mm, halb = 4.0, 175.0
    Hh, W = gray.shape
    S = np.array([[px_mm, 0, halb * px_mm], [0, px_mm, halb * px_mm], [0, 0, 1]], np.float64)
    soll = cv2.warpPerspective(_ideal_board(px_mm, halb), S @ H, (W, Hh), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    E1, E2 = _kanten(soll), _kanten(gray)
    Hi = np.linalg.inv(H)
    hw = win // 2
    han = (np.hanning(win)[:, None] * np.hanning(win)[None, :]).astype(np.float32)
    MM, P = [], []
    for R in (40, 75, 103, 125, 150, 166):
        for ang in np.arange(0, 360, 9):
            mm = board_point(R, ang)
            p = cv2.perspectiveTransform(np.array([[mm]], np.float64), Hi)[0][0]
            x0, y0 = int(round(p[0])) - hw, int(round(p[1])) - hw
            if x0 < 0 or y0 < 0 or x0 + win > W or y0 + win > Hh:
                continue
            a1, a2 = E1[y0:y0 + win, x0:x0 + win], E2[y0:y0 + win, x0:x0 + win]
            if a1.std() < 5 or a2.std() < 5:
                continue
            (dx, dy), resp = cv2.phaseCorrelate(a1 * han, a2 * han)
            if resp < 0.12 or math.hypot(dx, dy) > 6:
                continue
            MM.append(mm)
            P.append((p[0] + dx, p[1] + dy))
    return np.array(MM, np.float64), np.array(P, np.float64)


def _robuste_h(P, MM):
    """Homographie Pixel->mm, robust: kleinste Quadrate, dann Ausreisser (> 2,5-facher Median) weglassen, neu."""
    keep = np.ones(len(P), bool)
    Hx = None
    for _ in range(4):
        if keep.sum() < 12:
            break
        Hx, _ = cv2.findHomography(P[keep], MM[keep], 0)
        if Hx is None:
            return None
        r = np.linalg.norm(cv2.perspectiveTransform(P.reshape(1, -1, 2), Hx)[0] - MM, axis=1)
        keep = r < max(1.0, 2.5 * float(np.median(r)))
    return Hx


def feinschliff(img, H, runden=2):
    """-> (neue Homographie oder None, Info mit Fehler vorher/nachher in mm)."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    H0 = np.array(H, np.float64)
    Hc = H0
    info = {}
    for _ in range(runden):
        MM, P = _abgleich(gray, Hc)
        if len(P) < 40:
            info["grund"] = "zu wenige Stellen"
            break
        err = lambda Hx, idx: np.linalg.norm(cv2.perspectiveTransform(P[idx].reshape(1, -1, 2), Hx)[0] - MM[idx], axis=1)
        idx = np.arange(len(P))
        rng = np.random.default_rng(len(P))
        rng.shuffle(idx)
        A, B = idx[::2], idx[1::2]
        cv_new, cv_old = [], []
        for tr, te in ((A, B), (B, A)):      # Gegentest: auf einer Haelfte anpassen, an der anderen pruefen
            Hx = _robuste_h(P[tr], MM[tr])
            if Hx is None:
                break
            cv_new.append(np.median(err(Hx, te)))
            cv_old.append(np.median(err(Hc, te)))
        if len(cv_new) < 2:
            break
        Hn = _robuste_h(P, MM)
        if Hn is None:
            break
        info = {"stellen": int(len(P)), "vorher_mm": round(float(np.mean(cv_old)), 2), "nachher_mm": round(float(np.mean(cv_new)), 2)}
        # Verschiebung des Gitters im Bild begrenzen (Schutz vor Ausreissern, z. B. Hand im Bild)
        rand = np.array([board_point(R_DOUT, a_) for a_ in range(0, 360, 30)], np.float64).reshape(1, -1, 2)
        weg = np.linalg.norm(cv2.perspectiveTransform(rand, np.linalg.inv(Hn))[0] - cv2.perspectiveTransform(rand, np.linalg.inv(Hc))[0], axis=1).max()
        if np.mean(cv_new) > 0.95 * np.mean(cv_old) or weg > 8:
            info["grund"] = "kein Gewinn" if weg <= 8 else "zu weit"
            break
        Hc = Hn / Hn[2, 2]
    if Hc is H0:
        return None, info
    info["angepasst"] = True
    return Hc, info


def _auto_calibrate_grob(img, hint=None, prev_H=None):
    """Sucht das Board zuerst ueber seine Struktur (Draehte und Ringgeometrie, egal welche Farben
    Surround, Schrift und Wand haben). Klappt das nicht, ueber die roten und gruenen Ringe:
    mehrere Farbeinstellungen, und es gewinnt das Gitter, das am besten aufs Board passt."""
    if STRUCT_FIRST and (hint is not None or prev_H is not None):
        try:
            pts, H, q = _structure_calibrate(img, hint, prev_H)
            if q["inliers"] >= 19:
                return pts, H, q
        except Exception:
            pass  # dann wie bisher ueber die Farben
    best, err = None, None
    # Zuerst nur die Board-Flaeche (um die gruenen Felder) ansehen, damit rote/pinke Surrounds
    # und Schriftzuege nicht als Doppelring zaehlen. Klappt das nicht: wie bisher das ganze Bild.
    regions = [None]
    ref = hint
    if ref is None and prev_H is not None:  # Nachjustieren: die alte Board-Mitte muss auf der Flaeche liegen
        try:
            ref = cv2.perspectiveTransform(np.array([[(0.0, 0.0)]], np.float64), np.linalg.inv(np.array(prev_H, np.float64)))[0][0]
        except Exception:
            ref = None
    if ref is not None:
        region = _board_region(ring_masks(img, 0)[1], ref, hsv=cv2.cvtColor(img, cv2.COLOR_BGR2HSV))
        if region is not None:
            regions = [region, None]
    for region in regions:
        for v in range(len(RING_VARIANTS)):
            for clean in (False, True):
                try:
                    pts, H, q = _auto_calibrate(img, hint, prev_H, v, clean, region)
                except ValueError as e:
                    err = err or e
                    continue
                fit = calib_fit(img, H)
                if best is None or fit > best[0]:
                    best = (fit, pts, H, q, region is not None)
                if fit >= 0.85:
                    break
            if best and best[0] >= 0.85:
                break
        if best and best[0] >= 0.85:
            break
    if best is None:
        raise err or ValueError("Board nicht gefunden.")
    if best[4] and best[0] >= 0.85:
        best = _refine_outer_edge(img, best)
    return best[1], best[2], best[3]


def _refine_outer_edge(img, best):
    """Die geschaetzte Board-Flaeche ist nur eine Ellipse und schneidet nah an der Kamera die
    Aussenkante der Doppelfelder an. Mit dem ersten Gitter laesst sich die Flaeche genau legen
    (Kreis knapp ausserhalb des Doppelrings, perspektivisch richtig): damit noch einmal messen."""
    for _ in range(2):
        H0 = np.array(best[2], np.float64)
        try:
            poly = cv2.perspectiveTransform(np.array([[board_point(R_DOUT * 1.10, a) for a in range(0, 360, 3)]], np.float64), np.linalg.inv(H0))[0]
        except Exception:
            break
        region = np.zeros(img.shape[:2], np.uint8)
        cv2.fillPoly(region, [poly.astype(np.int32)], 255)
        better = None
        for v in range(len(RING_VARIANTS)):
            for clean in (False, True):
                try:
                    pts, H, q = _auto_calibrate(img, None, H0, v, clean, region)
                except ValueError:
                    continue
                fit = calib_fit(img, H)
                if fit >= 0.85 and q["inliers"] >= best[3]["inliers"] - 2:
                    better = (fit, pts, H, q, True)
                    break
            if better:
                break
        if not better:
            break
        best = better
    return best


def _auto_calibrate(img, hint, prev_H, variant, clean, region=None):
    """Findet das Board selbst ueber die roten und gruenen Ringe.

    Idee: Der Doppelring ist der aeusserste farbige Ring. Auf jedem Strahl von der
    Mitte nach aussen wird der letzte farbige Punkt gesucht. Wo die Farbe zwischen
    Rot und Gruen wechselt, liegt eine Segmentgrenze. Die 20 Grenzen kommen der
    Reihe nach, im Uhrzeigersinn. Offen ist nur, welche davon die Grenze 20|1 ist:
    das sagt eine fruehere Kalibrierung (prev_H) oder ein Klick auf die Doppel-20 (hint).
    Liefert (4 Punkte, Homographie, Qualitaet).
    """
    red, green = ring_masks(img, variant)
    if prev_H is not None:  # nur das Board ansehen (orange Wand, Deko usw. ausblenden)
        try:
            _pts = cv2.perspectiveTransform(np.array([[board_point(200, _a) for _a in range(0, 360, 3)]], np.float64), np.linalg.inv(np.array(prev_H, np.float64)))[0]
            _m = np.zeros(red.shape, np.uint8)
            cv2.fillPoly(_m, [_pts.astype(np.int32)], 255)
            red, green = cv2.bitwise_and(red, _m), cv2.bitwise_and(green, _m)
        except Exception:
            pass
    if region is not None:  # nur die Flaeche um die gruenen Felder ansehen (Surround, Schriftzuege weg)
        red, green = cv2.bitwise_and(red, region), cv2.bitwise_and(green, region)
    ring = red | green
    cnts, _ = cv2.findContours(ring, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if clean:
        # Nur die Board-Felder behalten, alles andere (Wand, Teppich) aus den Masken loeschen
        cnts = _board_blobs(red, green, hint)
        keep = np.zeros_like(red)
        cv2.drawContours(keep, cnts, -1, 255, -1)
        red, green = red & keep, green & keep
    ring = red | green
    cnts, _ = cv2.findContours(ring, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    cnts = [c for c in cnts if cv2.contourArea(c) > 30]
    if not cnts:
        raise ValueError("Keine roten oder gruenen Felder gefunden. Ist das Licht an?")
    hull = cv2.convexHull(np.vstack(cnts))
    if len(hull) < 5:
        raise ValueError("Board nicht gefunden.")
    (cx, cy), (w, h), ang = cv2.fitEllipse(hull)
    if w < 60 or h < 20:
        raise ValueError("Board zu klein im Bild.")
    a = math.radians(ang)
    R = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
    M = R @ np.diag([w / 2 / R_DOUT, h / 2 / R_DOUT])

    # Bull-Mitte: roter Fleck nahe der Ellipsenmitte
    center = np.array([cx, cy])
    rc, _ = cv2.findContours(red, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    best = None
    for c in rc:
        m = cv2.moments(c)
        if m["m00"] < 4:
            continue
        p = np.array([m["m10"] / m["m00"], m["m01"] / m["m00"]])
        d = np.linalg.norm(p - center)
        if d < 0.25 * max(w, h) / 2 and (best is None or d < best[0]):
            best = (d, p)
    bull = best[1] if best else center

    # Strahlen: letzter farbiger Punkt und seine Farbe
    hh, ww = ring.shape
    thetas = np.arange(0, 360, 0.25)
    # alle Strahlen auf einmal (numpy statt Python-Schleife, auf schwachen CPUs viel schneller)
    rad = np.radians(thetas)
    bps = np.stack([R_DOUT * np.sin(rad), -R_DOUT * np.cos(rad)], axis=1)
    ends = bps @ M.T + np.array([cx, cy])
    fs = np.linspace(0.6, 1.2, 90)
    xs = bull[0] + (ends[:, 0:1] - bull[0]) * fs
    ys = bull[1] + (ends[:, 1:2] - bull[1]) * fs
    xi, yi = np.rint(xs).astype(int), np.rint(ys).astype(int)
    inside = (xi >= 0) & (xi < ww) & (yi >= 0) & (yi < hh)
    xc, yc = np.clip(xi, 0, ww - 1), np.clip(yi, 0, hh - 1)
    is_red = (red[yc, xc] > 0) & inside
    is_grn = (green[yc, xc] > 0) & inside & ~is_red
    is_col = is_red | is_grn
    has = is_col.any(axis=1)
    last = is_col.shape[1] - 1 - np.argmax(is_col[:, ::-1], axis=1)
    last_red = is_red[np.arange(len(thetas)), last]
    if region is not None:
        # Board-Flaeche bekannt, die Ellipse ist also der Doppelring: im Band um den Ring zaehlt die
        # Farbe mit den meisten Treffern. Ein duenner roter Reflex am Draht oder Boardrand direkt
        # hinter einem gruenen Feld kippt den Strahl dann nicht mehr auf Rot.
        band = fs >= 0.8
        n_red, n_grn = (is_red & band).sum(axis=1), (is_grn & band).sum(axis=1)
        has = (n_red + n_grn) > 0
        last_red = np.where(n_red == n_grn, last_red, n_red > n_grn)
        win = np.where(last_red[:, None], is_red, is_grn) & band
        # Aussenkante = Ende des dicksten zusammenhaengenden Stuecks dieser Farbe (das Doppelfeld),
        # nicht ein duenner Reflex weiter aussen. Die Flaeche ist dafuer grosszuegig geschnitten,
        # damit die Aussenkante der Felder nicht abgeschnitten wird.
        z = win.astype(np.int32)
        cs = z.cumsum(axis=1)
        runlen = cs - np.maximum.accumulate(np.where(z == 0, cs, 0), axis=1)
        last = np.argmax(runlen, axis=1)
        has &= win.any(axis=1)
    cls, pos = [], []
    for k in range(len(thetas)):
        if has[k]:
            j = last[k]
            cls.append(1 if last_red[k] else 2)
            pos.append((float(xs[k, j]), float(ys[k, j])))
        else:
            cls.append(0)
            pos.append(None)
    if region is not None:
        _drop_short_runs(cls, pos)
    def edge_between(pk, kk):
        """Aussenkante an der Grenze zwischen zwei Feldern. Direkt am Draht verdeckt der hochstehende
        Draht die Feldecke (flacher Kamerawinkel), der letzte Strahl eines Feldes liegt dort zu weit
        innen. Deshalb den Abstand der Kante 2 bis 7 Grad weiter in beiden Feldern nehmen."""
        n = len(cls)
        fa = [fs[last[(pk - d) % n]] for d in range(8, 29) if cls[(pk - d) % n] == cls[pk]]
        fb = [fs[last[(kk + d) % n]] for d in range(8, 29) if cls[(kk + d) % n] == cls[kk]]
        if len(fa) < 5 or len(fb) < 5:
            return None
        f = (float(np.median(fa)) + float(np.median(fb))) / 2
        mid = math.radians(thetas[pk] + ((thetas[kk] - thetas[pk]) % 360) / 2)
        end = M @ np.array([R_DOUT * math.sin(mid), -R_DOUT * math.cos(mid)]) + np.array([cx, cy])
        p = bull + (end - bull) * f
        return (float(p[0]), float(p[1]))

    # Wechsel Rot <-> Gruen = Segmentgrenze (kurze Aussetzer ueberspringen)
    trans = []
    prev_c, prev_k = 0, None
    for k, c in enumerate(cls + cls[:40]):
        if c == 0:
            continue
        if prev_c and c != prev_c:
            kk = k % len(cls)
            pk = prev_k % len(cls)
            pa, pb = pos[pk], pos[kk]
            if pa is not None and pb is not None:
                mid_t = thetas[pk] + ((thetas[kk] - thetas[pk]) % 360) / 2
                edge = edge_between(pk, kk) if region is not None else None
                trans.append(((mid_t % 360), edge or ((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2), c))
        prev_c, prev_k = c, k
    # doppelte (durch den Ueberlauf) entfernen und sortieren
    uniq = []
    for t in sorted(trans, key=lambda x: x[0]):
        if not uniq or (t[0] - uniq[-1][0]) % 360 > 3:
            uniq.append(t)
    if len(uniq) > 1 and (uniq[0][0] - uniq[-1][0]) % 360 <= 3:
        uniq.pop()
    if len(uniq) != 20:
        raise ValueError(f"{len(uniq)} statt 20 Segmentgrenzen erkannt. Board ganz im Bild und gut beleuchtet?")

    # Welche Grenze ist 20|1? Das Segment der 20 liegt zwischen Grenze j-1 und j.
    if prev_H is not None:
        ref_pt = cv2.perspectiveTransform(np.array([[board_point(166, 0)]], np.float64), np.linalg.inv(prev_H))[0][0]
    elif hint is not None:
        ref_pt = np.array(hint, np.float64)
    else:
        raise ValueError("Bitte einmal auf die Doppel-20 tippen, damit klar ist, wo oben ist.")
    def seg_mid(j):
        p1, p2 = np.array(uniq[j - 1][1]), np.array(uniq[j][1])
        return (p1 + p2) / 2
    j20 = min(range(20), key=lambda j: np.linalg.norm(seg_mid(j) - ref_pt))
    # Grenze j20 (im Uhrzeigersinn nach dem 20er-Segment) ist 20|1 bei 9 Grad
    src, dst = [tuple(bull)], [(0.0, 0.0)]
    for n in range(20):
        t = uniq[(j20 + n) % 20]
        src.append(t[1])
        dst.append(board_point(R_DOUT, 9 + 18 * n))
    Hb, inl = cv2.findHomography(np.array(dst, np.float64), np.array(src, np.float64), cv2.RANSAC, 5.0)
    if Hb is None:
        raise ValueError("Kalibrierung fehlgeschlagen.")
    quality = {"inliers": int(inl.sum()), "points": len(src)}
    pts_out = cv2.perspectiveTransform(CALIB_BOARD.reshape(1, -1, 2).astype(np.float64), Hb)[0]
    pts_out = [[round(float(x), 1), round(float(y), 1)] for x, y in pts_out]
    H = cv2.getPerspectiveTransform(np.array(pts_out, np.float32), CALIB_BOARD)
    return pts_out, H, quality


def load_calibration():
    c = json_sicher_laden(CALIB_PATH, {})
    return c if isinstance(c, dict) else {}


def save_calibration(c):
    # Neu kalibrierte Kamera (Eintrag ohne USB-Buchse): Buchse vom bisherigen Eintrag derselben Nummer behalten.
    # Die Nummern stimmen zu diesem Zeitpunkt, weil follow_ports() beim Start schon zugeordnet hat.
    old = load_calibration()
    for k, v in (c or {}).items():
        if isinstance(v, dict) and not v.get("port") and isinstance(old.get(k), dict) and old[k].get("port"):
            v["port"] = old[k]["port"]
    json_sicher_speichern(CALIB_PATH, c)


def port_of(index):
    """USB-Buchse einer Kamera-Nummer (Linux), z. B. "1-6.2". Bleibt gleich, solange die Kamera in derselben Buchse
    steckt, auch wenn Linux ihr nach einem Wackler eine andere /dev/videoN-Nummer gibt. Sonst None (z. B. Windows)."""
    if not sys.platform.startswith("linux"):
        return None
    try:
        d = os.path.realpath(f"/sys/class/video4linux/video{int(index)}/device")   # .../1-6/1-6.2/1-6.2:1.0
        p = os.path.basename(os.path.dirname(d))
        return p if re.match(r"^\d+-[\d.]+$", p) else None
    except (OSError, ValueError):
        return None


def follow_ports(indices):
    """Nach dem Finden der Kameras: Kalibrierung und Gelerntes (Spitzen-Ueberlauf) gehoeren zur Kamera in ihrer
    USB-Buchse, nicht zur Nummer. Hat eine Kamera eine neue Nummer bekommen, wandern ihre Daten mit. Eine Nummer,
    deren alte Kalibrierung zu einer anderen Buchse gehoert, wird nicht falsch benutzt (die Kamera kalibriert sich
    dann neu). Liefert {alte Nummer: neue Nummer} der verschobenen Kameras."""
    ports = {str(i): port_of(i) for i in indices}
    if not any(ports.values()):
        return {}
    calib = load_calibration()
    before = json.dumps(calib, sort_keys=True)
    by_port = {v.get("port"): k for k, v in calib.items() if isinstance(v, dict) and v.get("port")}
    move = {}
    for k, p in ports.items():
        if p and p in by_port and by_port[p] != k:
            move[by_port[p]] = k
    new = {}
    for k, v in calib.items():          # nicht betroffene Eintraege behalten (z. B. gerade nicht angesteckte Kamera)
        if k not in move and k not in move.values():
            new[k] = v
    for old, k in move.items():
        new[k] = calib[old]
    for k, p in ports.items():
        v = new.get(k)
        if isinstance(v, dict) and p:
            if v.get("port") and v["port"] != p:
                new.pop(k)               # gehoert zu einer anderen Buchse: nicht fuer diese Kamera benutzen
            else:
                v["port"] = p
    if json.dumps(new, sort_keys=True) != before:
        save_calibration(new)
    if move:
        try:   # Gelernter Spitzen-Ueberlauf je Kamera mitnehmen
            p = os.path.join(BASE, "spitzen_lernen.json")
            data = json_sicher_laden(p)
            if isinstance(data, dict):
                data["sig"] = {move.get(str(k), str(k)): v for k, v in (data.get("sig") or {}).items()
                               if str(k) not in move.values() or str(k) in move}
                ren = lambda c: (int(move[str(c)]) if isinstance(c, int) else move[str(c)]) if str(c) in move else c
                data["samples"] = [[ren(x[0])] + list(x[1:]) for x in data.get("samples") or []
                                   if str(x[0]) in move or str(x[0]) not in move.values()]
                json_sicher_speichern(p, data)
        except (OSError, ValueError, TypeError):
            pass
        print("Kameras haben neue Nummern, Kalibrierung folgt der USB-Buchse:", move)
    return move


def capture_backend():
    """Windows: DirectShow (wie bisher). Linux: V4L2 direkt, damit MJPG und Aufloesung sicher greifen."""
    if os.name == "nt":
        return cv2.CAP_DSHOW
    if sys.platform.startswith("linux"):
        return getattr(cv2, "CAP_V4L2", cv2.CAP_ANY)
    return cv2.CAP_ANY


def scan(max_index=6):
    """Welche Kamera-Nummern lassen sich oeffnen?"""
    return [d["index"] for d in discover(max_index)]


def discover(max_index=8):
    """Alle Kameras ausprobieren und schauen, welche ein Dartboard sehen."""
    found = []
    backend = capture_backend()
    if sys.platform.startswith("linux"):  # jede USB-Kamera belegt meist zwei /dev/videoN (Bild + Metadaten)
        max_index = max(max_index * 2, 12)
    misses = 0
    for i in range(max_index):
        cap = cv2.VideoCapture(i, backend)
        try:
            if not cap.isOpened():
                misses += 1
                if misses >= 3 and found:
                    break  # Nummern sind lueckenlos, danach kommt nichts mehr
                continue
            cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
            img = None
            for _ in range(8):  # erste Bilder sind oft schwarz (Belichtung)
                ok, f = cap.read()
                if ok and f is not None:
                    img = f
            if img is None:
                misses += 1
                continue
            misses = 0
            found.append({"index": i, "board": board_score(img), "w": int(img.shape[1]), "h": int(img.shape[0])})
        finally:
            cap.release()
    return found


def pick_cameras(found, want=3):
    """Kalibrierte Kameras immer nehmen, wenn sie da sind; dann die mit Board im Bild, sonst die ersten.
    Kalibrierung folgt der USB-Buchse, falls sich die Nummer geaendert hat."""
    da = [d["index"] for d in found]
    cal = load_calibration()
    kalibriert = []
    for k, v in cal.items():
        if not (isinstance(v, dict) and v.get("H")):
            continue
        i = int(k) if str(k).isdigit() else None
        if v.get("port"):   # gleiche Buchse, evtl. neue Nummer
            i = next((x for x in da if port_of(x) == v["port"]), i if i in da and not port_of(i) else None)
        if i in da and i not in kalibriert:
            kalibriert.append(i)
    with_board = [d["index"] for d in sorted(found, key=lambda d: -d["board"]) if d["board"] > 0 and d["index"] not in kalibriert]
    pick = (kalibriert + with_board)[:want]
    return sorted(pick) or [d["index"] for d in found[:want]]
