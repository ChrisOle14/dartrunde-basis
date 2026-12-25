"""Teil von camera.py: Neuronales Netz.

Laeuft im Namensraum von camera.py (camera.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus camera.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Neuronales Netz
# Das Netz (vom Dartrunde-Server trainiert, vermittler/trainieren.py) sucht die Spitze in denselben Ausschnitten,
# aus denen es gelernt hat. Jede Zeile kommt ins Testprotokoll ("type": "netz"). Zaehlen darf es nur, wenn es
# weiter als NETZ_ENTSCHEIDET_MM von der normalen Erkennung entfernt liegt (1-cm-Regel, siehe dort).
NETZ_DIR = os.path.join(BASE, "modell")
NETZ_AN = True             # False = Netz nie laden (auch wenn modell/netz.onnx da ist)
NETZ_SICHER = 0.5          # ab dieser Wahrscheinlichkeit gilt "Pfeil gesehen" fuer eine Kamera
NETZ_AUSREISSER_MM = 20.0  # eine Kamera so weit weg von den anderen (Median) zaehlt nicht mit
# 1-cm-Regel: Liegt das Netz mehr als so weit von der normalen Erkennung weg, zaehlt das Netz. Darunter (Drahttreffer)
# bleibt die normale Erkennung. Gemessen 03.12.2026 (Netz ohne Gegenbeispiele, alle Kameras p>=0,5):
#   korrigierte Wuerfe 99: 14 repariert, 2 kaputt; nicht korrigierte Wuerfe 1610: 5 geaendert, davon 3 Scheinpfeile
#   (beide falsch) und 2 Miss, die als D5/D20 gezaehlt waren. Unter 1 cm stand es ~50:50 (40 Streitwuerfe angesehen).
NETZ_ZAEHLT = True
NETZ_ENTSCHEIDET_MM = 10.0


def netz_mitte(pts):
    """Spitzen der sicheren Kameras (mm) -> ein Punkt: Mittelwert, aber eine Kamera, die weiter als
    NETZ_AUSREISSER_MM vom Median liegt, zaehlt nicht mit. Pfeiltest 01.12.2026, Wurf 20: Kamera 2 sah die Spitze
    faelschlich im Bull (sicher 99,7 %) und zog den Mittelwert von D5 auf 5."""
    a = np.array(pts, np.float64)
    if len(a) < 3:
        return a.mean(axis=0)
    m = np.median(a, axis=0)
    nah = np.linalg.norm(a - m, axis=1) <= NETZ_AUSREISSER_MM
    return a[nah].mean(axis=0) if nah.sum() >= 2 else m


def _feld(sc):
    """{"s", "m"} -> "T20", "D5", "Bull", "25", "Miss" (wie in der Korrektur)."""
    s, m = int(sc.get("s") or 0), int(sc.get("m") or 1)
    if s == 0:
        return "Miss"
    if s == 25:
        return "Bull" if m == 2 else "25"
    return ("", "", "D", "T")[m] + str(s)


class _SpaeterGemittelt(collections.abc.Mapping):
    """Farbbilder je Kamera, die erst beim ersten Zugriff aus den letzten ruhigen Bildern gemittelt werden.
    Verhaelt sich wie ein dict (dict(x), x[i], i in x, x.items())."""

    def __init__(self, roh, mitteln):
        self._roh, self._mitteln, self._fertig, self._lock = dict(roh), mitteln, {}, threading.Lock()

    def __getitem__(self, i):
        with self._lock:
            if i not in self._fertig:
                v = self._roh[i]
                self._fertig[i] = v if isinstance(v, np.ndarray) else (self._mitteln(v) if len(v) > 1 else v[0].copy())
            return self._fertig[i]

    def __iter__(self):
        return iter(self._roh)

    def __len__(self):
        return len(self._roh)

    def alle(self):
        try:
            Detector._low_prio()
            for i in list(self._roh):
                self[i]
        except Exception:
            pass


def _onnxruntime():
    """onnxruntime, wenn installiert (sonst None). Es rechnet das Netz rund doppelt so schnell wie OpenCV (Linux-Mini-PC,
    07.12.2026: 0,06 statt 0,12 s je Kamera) und waehlt selbst die schnellste Rechenart des Prozessors (Intel wie AMD)."""
    try:
        import onnxruntime
        return onnxruntime
    except Exception:
        return None


class Lupe:
    """Die Lupe (vom Server gelernt, vermittler/lupe_trainieren.py, kommt als lupe.onnx mit dem Netz): Sie sieht nur
    64 x 64 Pixel um die Spitze des Netzes, in voller Aufloesung, und setzt die Spitze genau. Test 11.12.2026 an 848
    angetippten Kamerabildern: im Mittel 1,1 Pixel neben der angetippten Spitze (Netz 2,7, normale Erkennung 2,0).
    Laeuft vorerst nur MIT: ihr Feld steht im Testprotokoll ("lupe_feld"), gezaehlt wird es nicht."""

    S = 64

    def __init__(self):
        self.lock = threading.Lock()
        self.ort, self.pfad, self.mtime, self.name = None, None, None, None
        self._lokal = threading.local()

    def laden(self):
        p = os.path.join(NETZ_DIR, "lupe.onnx")
        try:
            mt = os.path.getmtime(p)
        except OSError:
            self.pfad = self.ort = None
            return False
        if self.pfad and mt == self.mtime:
            return True
        ort, sitzung = _onnxruntime(), None
        if ort is not None:
            try:
                o = ort.SessionOptions()
                o.intra_op_num_threads = 1
                o.inter_op_num_threads = 1
                sitzung = ort.InferenceSession(p, o, providers=["CPUExecutionProvider"])
            except Exception as e:
                print("Lupe mit onnxruntime:", e)
                sitzung = None
        try:
            if sitzung is None:
                cv2.dnn.readNetFromONNX(p)          # laesst sie sich laden? (je Faden wird spaeter eine eigene gelesen)
        except Exception as e:
            NETZ.stand["fehler"] = ("Lupe laden: " + str(e))[:200]
            self.pfad = None
            return False
        with self.lock:
            self.ort, self.pfad, self.mtime = sitzung, p, mt
            self._lokal = threading.local()
            try:
                with open(os.path.join(NETZ_DIR, "netz.json"), encoding="utf-8") as f:
                    self.name = (json.load(f).get("lupe") or {}).get("modell") or "lupe.onnx"
            except (OSError, ValueError):
                self.name = "lupe.onnx"
        return True

    def _stueck(self, img, cx, cy):
        """64 x 64 um (cx, cy), am Bildrand mit wiederholten Randpixeln aufgefuellt (wie beim Lernen)."""
        H, W = img.shape[:2]
        x0, y0 = cx - self.S // 2, cy - self.S // 2
        a, b = max(0, x0), max(0, y0)
        st = img[b:min(H, y0 + self.S), a:min(W, x0 + self.S)]
        return cv2.copyMakeBorder(st, b - y0, self.S - (b - y0) - st.shape[0], a - x0, self.S - (a - x0) - st.shape[1], cv2.BORDER_REPLICATE)

    def verfeinern(self, img, ref, px, py):
        """Spitze (px, py) im ganzen Kamerabild -> genauere Spitze (x, y)."""
        cx, cy = int(round(px)), int(round(py))
        x = np.concatenate([self._stueck(img, cx, cy), self._stueck(ref, cx, cy)], axis=2).astype(np.float32) / 255.0
        blob = np.transpose(x, (2, 0, 1))[None].copy()
        if self.ort is not None:
            heat = self.ort.run(["heat"], {"eingang": blob})[0]
        else:
            net = getattr(self._lokal, "net", None)
            if net is None or getattr(self._lokal, "mt", None) != self.mtime:
                net = self._lokal.net = cv2.dnn.readNetFromONNX(self.pfad)
                self._lokal.mt = self.mtime
            net.setInput(blob, "eingang")
            heat = net.forward("heat")
        h = np.asarray(heat, np.float64).reshape(-1)
        n = int(round(math.sqrt(h.size)))
        w = np.exp(h - h.max())
        w = (w / w.sum()).reshape(n, n)
        g = (np.arange(n) + 0.5) * (self.S / n)
        return cx - self.S // 2 + float((w.sum(0) * g).sum()), cy - self.S // 2 + float((w.sum(1) * g).sum())


LUPE_AN = True             # False = Lupe nie laden (auch wenn modell/lupe.onnx da ist)
LUPE = Lupe()


def lupe_zeile(kams):
    """Feld aus den Lupen-Spitzen der sicheren Kameras (wie netz_mitte) -> dict fuers Protokoll oder {}."""
    pts = [k["lupe_mm"] for k in kams if "lupe_mm" in k and k["p"] >= NETZ_SICHER]
    if not pts:
        return {}
    m = netz_mitte(pts)
    return {"lupe_feld": _feld(score_of(float(m[0]), float(m[1]))), "lupe_xy": [round(float(m[0]), 1), round(float(m[1]), 1)],
            "lupe_modell": LUPE.name}


class Netz:
    def __init__(self):
        self.lock = threading.Lock()
        self.net, self.name, self.mtime, self.meta = None, None, None, {}
        self.ort, self.pfad, self.motor, self._ort_versuch = None, None, None, 0.0
        self._lokal = threading.local()    # OpenCV: je Faden ein eigenes Netz (ein cv2-Netz darf nur einer gleichzeitig)
        self.stand = {"wuerfe": 0, "gleich": 0, "anders": 0, "kein_feld": 0, "ms": None, "fehler": "", "entschieden": 0}

    def laden(self):
        """Modell aus modell/netz.onnx (+ netz.json) laden, neu laden wenn die Datei sich aendert. False = keins da.
        Rechnet mit onnxruntime, wenn da, sonst mit OpenCV. Kommt onnxruntime spaeter dazu (Update installiert es im
        Hintergrund), wechselt es von selbst (alle 10 Minuten nachsehen)."""
        p = os.path.join(NETZ_DIR, "netz.onnx")
        try:
            mt = os.path.getmtime(p)
        except OSError:
            self.net = self.ort = None
            return False
        bereit = self.net is not None or self.ort is not None
        neu_versuchen = self.ort is None and time.time() - self._ort_versuch > 600
        if bereit and mt == self.mtime and not neu_versuchen:
            return True
        try:
            meta = {}
            try:
                with open(os.path.join(NETZ_DIR, "netz.json"), encoding="utf-8") as f:
                    meta = json.load(f)
            except (OSError, ValueError):
                pass
            self._ort_versuch = time.time()
            ort, sitzung, net = _onnxruntime(), None, None
            if ort is not None:
                try:
                    o = ort.SessionOptions()
                    o.intra_op_num_threads = 1      # die Kameras rechnen nebeneinander, je eine auf einem Kern
                    o.inter_op_num_threads = 1
                    sitzung = ort.InferenceSession(p, o, providers=["CPUExecutionProvider"])
                except Exception as e:
                    print("Netz mit onnxruntime:", e)
                    sitzung = None
            if sitzung is None:
                net = cv2.dnn.readNetFromONNX(p)
            with self.lock:
                self.ort, self.net, self.pfad = sitzung, net, p
                self._lokal = threading.local()
                self.motor = "onnxruntime" if sitzung is not None else "opencv"
                self.mtime, self.meta = mt, meta
                self.name = meta.get("modell") or "netz.onnx"
            self.stand["fehler"] = ""
            return True
        except Exception as e:
            self.net, self.ort, self.stand["fehler"] = None, None, ("Netz laden: " + str(e))[:200]
            return False

    def _rechnen(self, blob):
        """Ein Ausschnitt durchs Netz -> (heatmap, pfeil). Darf aus mehreren Faeden gleichzeitig laufen."""
        if self.ort is not None:
            hm, pr = self.ort.run(["heatmap", "pfeil"], {"eingang": blob})
            return hm, pr
        net = getattr(self._lokal, "net", None)
        if net is None or getattr(self._lokal, "pfad_mt", None) != self.mtime:
            net = self._lokal.net = cv2.dnn.readNetFromONNX(self.pfad)
            self._lokal.pfad_mt = self.mtime
        net.setInput(blob, "eingang")
        hm, pr = net.forward(["heatmap", "pfeil"])
        return hm, pr

    def spitze(self, jetzt, vorher):
        """Ausschnitt jetzt/vorher (BGR) -> (x, y im Ausschnitt, Wahrscheinlichkeit Pfeil). Wie im Training:
        Letterbox auf 160, jetzt+vorher als 6 Kanaele /255, Heatmap 40x40, Feinlage aus 3x3 um das Maximum."""
        S = int((self.meta.get("eingang") or {}).get("groesse") or 160)
        G = int(self.meta.get("raster") or 40)
        h, w = jetzt.shape[:2]
        s = S / max(h, w)
        nw, nh = max(1, round(w * s)), max(1, round(h * s))
        ox, oy = (S - nw) // 2, (S - nh) // 2

        def lb(img):
            c = np.zeros((S, S, 3), np.uint8)
            c[oy:oy + nh, ox:ox + nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
            return c
        x = np.concatenate([lb(jetzt), lb(vorher)], axis=2).astype(np.float32) / 255.0
        blob = np.transpose(x, (2, 0, 1))[None].copy()
        hm, pr = self._rechnen(blob)
        hm = np.asarray(hm).reshape(G, G)
        prob = float(1.0 / (1.0 + math.exp(-float(np.ravel(pr)[0]))))
        iy, ix = np.unravel_index(int(np.argmax(hm)), hm.shape)
        y0, y1, x0, x1 = max(0, iy - 1), min(G, iy + 2), max(0, ix - 1), min(G, ix + 2)
        wgt = np.exp(hm[y0:y1, x0:x1] - hm[iy, ix])
        yy, xx = np.mgrid[y0:y1, x0:x1]
        gx, gy = (wgt * xx).sum() / wgt.sum(), (wgt * yy).sum() / wgt.sum()
        px, py = (gx + 0.5) * S / G, (gy + 0.5) * S / G
        return (px - ox) / s, (py - oy) / s, prob

    def punkt(self, ev, frames, refs, calib):
        """Spitze je Kamera (alle Kameras gleichzeitig) -> (Punkt in mm oder None, Kamera-Liste fuers Protokoll).
        Ausschnitt wie beim Lernen; Punkt = Mittel der sicheren Kameras ohne Ausreisser (netz_mitte)."""
        auftraege = []
        for idx, img in sorted(frames.items()):
            ref = (refs or {}).get(idx)
            c = (calib or {}).get(str(idx)) or {}
            if ref is None or ref.shape != img.shape or not c.get("H") or (c.get("fit") is not None and c["fit"] < 0.5):
                continue
            H, W = img.shape[:2]
            box = _lern_box(img, ref)
            if box and box[2] * box[3] > 0.15 * W * H:
                box = None
            box = box or _tip_box(ev.get("raw"), idx, img.shape)
            if box:
                auftraege.append((idx, img, ref, c, box))
        erg, lupe = {}, {}
        mit_lupe = LUPE_AN and LUPE.laden()

        def eine(idx, img, ref, c, box):
            try:
                bx, by, bw, bh = box
                cx, cy, prob = self.spitze(img[by:by + bh, bx:bx + bw], ref[by:by + bh, bx:bx + bw])
                px, py = cx + bx, cy + by
                mm = cv2.perspectiveTransform(np.array([[[px, py]]], np.float64), np.array(c["H"], np.float64))[0][0]
                erg[idx] = (px, py, mm, prob)
            except Exception as e:
                self.stand["fehler"] = ("Netz: " + str(e))[:200]
                return
            if mit_lupe:                 # Lupe: nur mitlaufen, ein Fehler darf das Netz nie stoeren
                try:
                    t0 = time.perf_counter()
                    lx, ly = LUPE.verfeinern(img, ref, px, py)
                    lm = cv2.perspectiveTransform(np.array([[[lx, ly]]], np.float64), np.array(c["H"], np.float64))[0][0]
                    lupe[idx] = (lx, ly, lm, (time.perf_counter() - t0) * 1000)
                except Exception as e:
                    self.stand["fehler"] = ("Lupe: " + str(e))[:200]
        faeden = [threading.Thread(target=eine, args=a, daemon=True) for a in auftraege[1:]]
        for f in faeden:
            f.start()
        if auftraege:
            eine(*auftraege[0])
        for f in faeden:
            f.join(2.0)
        kams, pts = [], []
        for idx in sorted(erg):
            px, py, mm, prob = erg[idx]
            kams.append({"cam": idx, "px": [round(px, 1), round(py, 1)], "mm": [round(float(mm[0]), 1), round(float(mm[1]), 1)],
                         "p": round(prob, 3)})
            if idx in lupe:
                lx, ly, lm, lms = lupe[idx]
                kams[-1].update({"lupe_px": [round(lx, 2), round(ly, 2)], "lupe_mm": [round(float(lm[0]), 2), round(float(lm[1]), 2)],
                                 "lupe_ms": round(lms, 1)})
            if prob >= NETZ_SICHER:
                pts.append(mm)
        # Mittelwert statt Median: Mit 3 Kameras nahm der Median je Achse nur einen Wert und warf den Rest weg.
        # Gemessen 29.11.2026 (Netz 27.11.): korrigierte Wuerfe 87 -> 91 von 157 richtig, Wuerfe 28.11. 512 -> 513
        # von 533. Ausreisser-Kamera weglassen oder nach Blickwinkel gewichten war schlechter.
        return (netz_mitte(pts) if pts else None), kams

    def entscheiden(self, p, raw, frames, refs, calib):
        """1-cm-Regel, VOR der Anzeige: Liegt das Netz mehr als NETZ_ENTSCHEIDET_MM von der normalen Erkennung (p, mm)
        weg, gilt der Punkt des Netzes. Sonst (oder ohne Netz / ohne sichere Kamera) bleibt p.
        -> (Punkt, Protokollzeile fuers Testprotokoll oder None). Dauert auf dem Linux-Mini-PC ~0,08 s (onnxruntime)."""
        if not (NETZ_AN and NETZ_ZAEHLT) or not self.laden():
            return p, None
        t0 = time.perf_counter()
        ev = {"raw": raw, "x": p[0], "y": p[1], **score_of(*p)}
        m, kams = self.punkt(ev, frames, refs, calib)
        ms = round((time.perf_counter() - t0) * 1000)
        abstand = float(math.hypot(m[0] - p[0], m[1] - p[1])) if m is not None else None
        neu = m is not None and abstand > NETZ_ENTSCHEIDET_MM
        feld = _feld(score_of(float(m[0]), float(m[1]))) if m is not None else None
        klass = _feld(ev)
        st = self.stand
        st["wuerfe"] += 1
        st["ms"] = ms
        if feld is None:
            st["kein_feld"] += 1
        elif feld == klass:
            st["gleich"] += 1
        else:
            st["anders"] += 1
        if neu:
            st["entschieden"] += 1
        zeile = {"t": time.time(), "type": "netz", "modell": self.name, "motor": self.motor, "feld": feld,
                 "klassisch": klass, "kameras": kams, "ms": ms,
                 "abstand_mm": None if abstand is None else round(abstand, 1), "zaehlt": bool(neu), **lupe_zeile(kams)}
        if neu:
            zeile["klassisch_xy"] = [round(p[0], 1), round(p[1], 1)]
            return (float(m[0]), float(m[1])), zeile
        return p, zeile

    def wurf(self, ev, frames, refs, calib):
        """Ein erkannter Pfeil: je Kamera Ausschnitt wie beim Lernen, Spitze suchen, auf die Scheibe umrechnen,
        Mittel der sicheren Kameras -> Feld. Liefert die Zeile fuers Testprotokoll."""
        t0 = time.perf_counter()
        m, kams = self.punkt(ev, frames, refs, calib)
        ms = round((time.perf_counter() - t0) * 1000)
        feld = _feld(score_of(float(m[0]), float(m[1]))) if m is not None else None
        klass = _feld(ev if ev.get("s") is not None else score_of(ev["x"], ev["y"]))
        st = self.stand
        st["wuerfe"] += 1
        st["ms"] = ms
        if feld is None:
            st["kein_feld"] += 1
        elif feld == klass:
            st["gleich"] += 1
        else:
            st["anders"] += 1
        return {"t": time.time(), "type": "netz", "id": ev.get("id"), "dart_t": ev.get("t"), "modell": self.name,
                "feld": feld, "klassisch": klass, "kameras": kams, "ms": ms, **lupe_zeile(kams)}

    def status(self):
        bereit = self.net is not None or self.ort is not None
        return dict(self.stand, modell=self.name if bereit else None, motor=self.motor if bereit else None)


NETZ = Netz()


def write_testlog_line(obj, lern=True):
    """Eine Zeile ins Testprotokoll (log.jsonl), Datei bleibt klein. lern=False: nur hier, nicht in die Lerndaten
    (z. B. Waechter- und Zustandszeilen: technisch, gehoeren nicht zum Teilen)."""
    os.makedirs(LOG_DIR, exist_ok=True)
    path = os.path.join(LOG_DIR, "log.jsonl")
    with _log_lock:
        _lern_seed()
        with open(path, "a", encoding="utf-8") as f:
            f.write(json.dumps(obj, ensure_ascii=False) + "\n")
        try:  # dauerhafte Lerndaten: jede Zeile bleibt erhalten, auch wenn log.jsonl gekuerzt wird
            if not lern:
                raise OSError
            with open(os.path.join(LERN_DIR, "eigen.jsonl"), "a", encoding="utf-8") as f:
                f.write(json.dumps({k: v for k, v in obj.items() if k != "bild"}, ensure_ascii=False) + "\n")
            if obj.get("type") == "korrektur":     # neue Korrektur: Wertungsgrenzen im Hintergrund nachlernen
                threading.Thread(target=_grenzen_nachlernen, daemon=True).start()
        except OSError:
            pass
        if os.path.getsize(path) > 3_000_000:
            with open(path, encoding="utf-8") as f:
                lines = f.readlines()
            with open(path, "w", encoding="utf-8") as f:
                f.writelines(lines[len(lines) // 2:])
