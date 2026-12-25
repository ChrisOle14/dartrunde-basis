"""Teil von camera.py: Erkennung (Detector).

Laeuft im Namensraum von camera.py (camera.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus camera.py und den Teilen davor sind da. Nicht einzeln importieren."""


class Detector:
    """Steuert alle Kameras und erzeugt Ereignisse: dart, takeout, status."""

    # Schwellwerte als Anteil der Bildflaeche
    DIFF_THRESHOLD = 23        # Grauwertunterschied, ab dem ein Pixel als veraendert gilt (28 bei Kontrast 40)
    MIN_DART = 0.00025         # kleinster Pfeil
    MAX_DART = 0.03            # groesser = Hand / Bewegung
    HAND_LERN_ABSTAND = 90     # Hand beim Ziehen als Lern-Gegenbeispiel: hoechstens alle 90 s ...
    HAND_LERN_PRO_TAG = 20     # ... und hoechstens 20 am Tag
    EMPTY_TOLERANCE = 0.0008   # so wenig Unterschied zum leeren Board = Pfeile gezogen
    STABLE_FRAMES = 3
    TAKEOUT_SETTLE = 1.5       # Sekunden Ruhe im Zieh-Modus, dann gilt das Ziehen als fertig
    TAKEOUT_STUCK = 5.0        # Sicherheitsnetz: so lange Ruhe im Zieh-Modus und es passt trotzdem nicht -> fertig (teilweise)
    SCHEIN_NACH_ZIEHEN = 8.0   # so lange nach "gezogen" kann ein "neuer Pfeil" noch der Rest vom Ziehen sein
    SCHEIBE_R_MM = 200         # "Board leer?" beim Ziehen nur innerhalb dieses Radius pruefen (ohne Auflagering)
    SCHEIBE_PX = 1.2           # so viele Pixel ist die Scheibe gegenueber dem leeren Board verrutscht -> Warnung
    SCHEIBE_R_MESS = 130       # hier (mm, zwischen Triple und Doppel) wird gemessen, 8 Stellen rundherum
    HAND_PEAK = 0.006          # so viel Bewegung zwischen zwei Bildern = Hand im Bild (ein fallender Pfeil ist kleiner)
    FALL_SCHNELL = 3.0         # so kurz nach einem Pfeil ist "Board leer" nie Ziehen (so schnell ist niemand an der Scheibe)

    def __init__(self, indices, tips=None):
        self.indices = list(indices)
        self.tips = tips or {}
        self.cams = []
        self.calib = load_calibration()
        self.events = []
        self.next_id = 1
        self.ev_lock = threading.Lock()
        self.ev_neu = threading.Condition(self.ev_lock)   # weckt wartende Abfragen (TV), sobald ein Ereignis kommt
        self.running = False
        self.thread = None
        self.ref = {}
        self.empty = {}
        self.prev = {}
        self.stable = 0
        self.busy = False          # gerade Bewegung im Bild
        self.darts_on_board = 0
        self.error = None
        self.paused = False
        self.taking_out = False    # Pfeile werden gerade gezogen: keine neuen Pfeile zaehlen
        self.last_motion = time.time()
        self.autofix = True
        self.moved = set()         # Kameras, die angestossen wurden (Bild verschoben)
        self.busy_peak = 0.0       # groesste Bewegung seit der letzten Ruhe
        self.clean = {}            # wirklich leeres Board (nach Zuruecksetzen / komplettem Ziehen)
        self.round_photo = False   # Ansicht "Kamera": nach jedem Ziehen ein frisches Foto der leeren Scheibe
        self.round_photo_t = int(os.path.getmtime(self.ROUND_PHOTO_PATH) * 1000) if os.path.exists(self.ROUND_PHOTO_PATH) else 0
        self._round_busy = False
        self.proofs = {}           # Beweisbild je Pfeil (Ereignis-Nummer -> (Kamera, JPEG, Zeit, Flight-Punkt)), die letzten 60

    # ---------- Ereignisse
    def emit(self, kind, **data):
        with self.ev_lock:
            ev = {"id": self.next_id, "t": time.time(), "type": kind, **data}
            self.next_id += 1
            self.events.append(ev)
            self.events = self.events[-200:]
            self.ev_neu.notify_all()
        if kind in self.MITSCHREIBEN:
            self._mitschreiben(ev)
        return ev

    # Fuer die Fehlersuche (Runde wechselt zu frueh, Scheinpfeile, Ziehen als "Licht"): jedes dieser Ereignisse mit
    # den Messwerten des Moments ins Testprotokoll, nur Zahlen, keine Bilder. Geht ueber die Sammelstelle mit hoch.
    MITSCHREIBEN = ("takeout", "pulling", "unsure", "bounceout", "paused", "resumed", "reset")

    def _mitschreiben(self, ev, **extra):
        try:
            o = {"t": ev["t"] if ev else time.time(), "type": "erkennung", "id": ev.get("id") if ev else None,
                 "art": ev.get("type") if ev else extra.pop("art", "?"), "grund": (ev or {}).get("reason"),
                 "weg": self.__dict__.pop("_weg", None), "pfeile": self.darts_on_board,
                 "ziehen": bool(self.taking_out), "bewegt": sorted(self.moved)}
            if ev and ev.get("type") == "takeout":
                o["teilweise"] = bool(ev.get("partial"))
            m = dict(self.__dict__.get("_mess") or {})
            tm = m.pop("t_mess", None)
            if tm:
                m["mess_vor_s"] = round(o["t"] - tm, 2)   # wie alt die Messwerte sind (0 = gerade gemessen)
            if "_pfeile_vorher" in self.__dict__:
                o["pfeile_vorher"] = self.__dict__.pop("_pfeile_vorher")
            o.update(m)
            o.update(extra)
            write_testlog_line(o)
        except Exception:
            pass   # Mitschreiben darf die Erkennung nie stoeren

    def events_since(self, since, warten=0.0):
        """Ereignisse nach since. warten > 0: bis dahin auf ein neues Ereignis warten (lange Abfrage), damit der TV
        einen Pfeil sofort bekommt statt erst bei der naechsten Abfrage."""
        with self.ev_lock:
            if warten > 0 and not any(e["id"] > since for e in self.events):
                self.ev_neu.wait_for(lambda: any(e["id"] > since for e in self.events), timeout=warten)
            return [e for e in self.events if e["id"] > since]

    # ---------- Steuerung
    def start(self):
        self.cams = [Cam(i) for i in self.indices]
        opened = [c.open() for c in self.cams]
        if not any(opened):
            self.error = "Keine Kamera gefunden. Laeuft noch Autodarts?"
            self.emit("status", **self.status())
            return False
        self.running = True
        self.thread = threading.Thread(target=self._loop, daemon=True)
        self.thread.start()
        return True

    def stop(self):
        self.running = False
        if self.thread:
            self.thread.join(timeout=2)
        for c in self.cams:
            c.close()

    def reset(self):
        """Board ist leer: aktuelle Bilder als Referenz nehmen. Verrutschte Kameras nachjustieren (refine_all) laeuft
        danach im Hintergrund: auf dem Linux-Mini-PC dauerte es beim Start 17 s, und so lange wurde kein Pfeil erkannt
        (03.12.2026). Die Referenzbilder haengen nicht von der Kalibrierung ab, die Reihenfolge ist also egal."""
        self.taking_out = False
        self._hist = {}
        for c in self.cams:
            if c.gray is not None:
                self.ref[c.index] = c.gray.copy()
                self.empty[c.index] = c.gray.copy()
                self.clean[c.index] = c.gray.copy()
        self.ref = dict(self.ref)  # Zuweisung, damit auch die Farb-Referenz neu gemerkt wird
        self.darts_on_board = 0
        self._fresh = True         # seit Start/Zuruecksetzen noch kein Pfeil gezaehlt (Board koennte noch Pfeile haben)
        self.busy = False
        self.stable = 0
        self.moved.clear()
        # Lage der Scheibe merken (nach dem Zuruecksetzen/Neu-Kalibrieren gilt sie als richtig)
        self._scheibe_ref = {c.index: c.gray.copy() for c in self.cams if c.gray is not None}
        self.scheibe = None
        self.emit("reset")
        if self.autofix:
            self._nachschaerfen_im_hintergrund()

    def _nachschaerfen_im_hintergrund(self):
        """refine_all in einem eigenen Thread, immer nur einmal gleichzeitig: mehrfaches Zuruecksetzen hintereinander
        startete frueher jedes Mal eine eigene Rechnung, die sich auf dem Linux-Mini-PC gegenseitig ausbremsten."""
        lock = self.__dict__.setdefault("_nachschaerfen_lock", threading.Lock())
        if not lock.acquire(blocking=False):
            return

        def run():
            t0 = time.time()
            try:
                self.refine_all()
            except Exception as e:
                print("Nachschaerfen:", e)
            finally:
                lock.release()
            try:
                write_testlog_line({"t": time.time(), "type": "kamera_start", "art": "nachschaerfen", "dauer_s": round(time.time() - t0, 2)}, lern=False)
            except Exception:
                pass

        threading.Thread(target=run, daemon=True, name="nachschaerfen").start()

    # ---------- Licht-Effekte (WLED): Erkennung kurz anhalten
    def pause_light(self):
        if not self.paused:
            # Merken, wie viel vor dem Effekt im Board steckte: daran wird danach erkannt, ob waehrenddessen gezogen wurde
            try:
                g0 = {c.index: c.gray for c in self.cams if c.gray is not None}
                self.pause_e = self._frac_vs(g0, self.empty) if (self.darts_on_board and g0 and self.empty) else 0.0
            except Exception:
                self.pause_e = 0.0
        self.paused = True
        self.pause_since = time.time()
        self.emit("paused")

    def resume_light(self, settle=0.8):
        t = threading.Timer(settle, self._rebase)
        t.daemon = True
        t.start()

    def _rebase(self):
        """Nach dem Effekt: Board neu merken. Wurde waehrenddessen gezogen, zaehlt das als Ziehen."""
        grays = {c.index: c.gray.copy() for c in self.cams if c.gray is not None}
        # Die gemerkten Bilder stammen von VOR der Pause (altes Licht). Ohne Leeren wuerde die Farb-Referenz
        # daraus gemittelt, und der erste Pfeil danach saehe den ganzen Lichtwechsel als "Pfeil".
        self._hist = {}
        if grays:
            e_now = self._frac_vs(grays, self.empty) if self.darts_on_board else 1.0
            e_before = getattr(self, "pause_e", 0.0)
            self._mess = {"t_mess": time.time(), "e_leer": round(e_now, 5), "e_vor_pause": round(e_before, 5)}
            if self.darts_on_board and e_now < self.EMPTY_TOLERANCE:
                self._finish_takeout(grays, weg="nach_lichteffekt")
            elif self.darts_on_board and e_before >= self.MIN_DART and e_now < e_before * 0.25 and e_now < self.MAX_DART:
                # Das Licht ist nach dem Effekt minimal anders (Spielerfarbe), aber die Pfeile sind klar weg:
                # als Ziehen werten und das leere Board im neuen Licht merken. Sonst bliebe der Zaehler haengen
                # und der erste Pfeil des naechsten Spielers ginge verloren.
                self._finish_takeout(grays, partial=True, weg="nach_lichteffekt_teilweise")
            else:
                self.ref = {i: g.copy() for i, g in grays.items()}
                if not self.darts_on_board:
                    # Leeres Board im neuen Licht (Ruhemodus, Spielerfarbe am Ring): auch "leer" neu merken,
                    # sonst scheitert beim naechsten Ziehen der Vergleich mit dem leeren Board im alten Licht
                    self.empty = {i: g.copy() for i, g in grays.items()}
                    self.clean = {i: g.copy() for i, g in grays.items()}
            self.prev = {i: g.copy() for i, g in grays.items()}
        self.busy = False
        self.stable = 0
        self.paused = False
        self.emit("resumed")

    def status(self):
        try:
            self.recheck_dark()
        except Exception:
            pass   # Status darf daran nie scheitern
        return {
            "running": self.running,
            "error": self.error,
            "darts_on_board": self.darts_on_board,
            "zeit": {"durchlauf_ms": round(getattr(self, "loop_ms", None) or 0), "pfeil_ms": getattr(self, "dart_ms", None), "ruhe_bis_ergebnis_ms": getattr(self, "settle_ms", None)},
            # Fuer die Fehlersuche: was die Erkennung gerade sieht (Bewegung zwischen zwei Bildern, Helligkeit,
            # Anteil veraenderter Pixel bei der letzten Auswertung, Zustand)
            "diag": dict(getattr(self, "_diag", {}), ruhe=self.stable, ruhemodus=bool(getattr(self, "idle", False)), unruhig=self.busy, ziehen=self.taking_out,
                         bild_ms={c.index: round(getattr(c, "frame_ms", 0) * 1000) for c in self.cams},
                         aufbereiten_ms={c.index: round(getattr(c, "prep_ms", 0) * 1000, 1) for c in self.cams},
                         schritt_ms=round(getattr(self, "step_ms", 0), 1)),
            "paused": self.paused,
            "netz": NETZ.status() if NETZ_AN else None,
            "wertung": wertung_status(),     # Wertungsgrenzen Triple/Doppel in mm (gelernt oder Start)
            "dark": bool(getattr(self, "dark", False)),
            "scheibe": getattr(self, "scheibe", None),   # Scheibe hat sich bewegt (Pixel je Kamera), bis neu kalibriert
            "round_photo_t": getattr(self, "round_photo_t", 0),
            "dartset_player": getattr(self, "dartset_player", None),   # wer gerade wirft (fuer Meine Pfeile)
            "cameras": [
                {"index": c.index, "ok": c.ok and not getattr(c, "lost_since", None), "calibrated": str(c.index) in self.calib,
                 "fit": self.calib.get(str(c.index), {}).get("fit")}
                for c in self.cams
            ],
        }

    # ---------- Kalibrierung
    def snapshot(self, index, overlay=True):
        cam = next((c for c in self.cams if c.index == index), None)
        if not cam or cam.frame is None:
            return None
        with cam.lock:
            img = cam.frame.copy()
        if overlay:
            draw_overlay(img, self.calib.get(str(index)))
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 80])
        return buf.tobytes() if ok else None

    BOARD_PHOTO_PATH = os.path.join(BASE, "board_foto.jpg")
    BOARD_INK_PATH = os.path.join(BASE, "board_schrift.png")   # Schrift/Zahlen der echten Scheibe, durchsichtig

    def take_board_photo(self):
        """Foto der eigenen Scheibe aus den aktuellen Kamerabildern erzeugen und speichern."""
        if self.darts_on_board:
            raise ValueError("Bitte erst die Pfeile ziehen, sonst sind sie mit auf dem Foto.")
        # mehrere Bilder je Kamera mitteln: weniger Rauschen, schaerferes Foto
        stack = {}
        for _ in range(8):
            for c in self.cams:
                if c.frame is not None and c.ok:
                    with c.lock:
                        f = c.frame
                    if not stack.get(c.index) or stack[c.index][-1] is not f:
                        stack.setdefault(c.index, []).append(f)
            time.sleep(0.07)
        frames = {i: (self._mean_u8(fs) if len(fs) > 1 else fs[0].copy()) for i, fs in stack.items()}
        img = board_photo(frames, self.calib)
        if img is None:
            raise ValueError("Keine kalibrierte Kamera mit Bild.")
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 90])
        if not ok:
            raise ValueError("Foto konnte nicht gespeichert werden.")
        with open(self.BOARD_PHOTO_PATH, "wb") as f:
            f.write(buf.tobytes())
        colors = {}
        try:
            colors = board_photo_colors(img)
            ink, nums = board_ink(img, colors)
            colors.update(nums)
            ok, png = cv2.imencode(".png", ink)
            if ok:
                with open(self.BOARD_INK_PATH, "wb") as f:
                    f.write(png.tobytes())
        except Exception as e:
            print("Farben/Schrift der Scheibe:", e)
        colors.pop("_fix", None)
        return {"ok": True, "cams": len(frames), "t": int(time.time()), "colors": colors}

    # ---------- Ansicht "Kamera": Foto je Runde, Beweisbild je Pfeil, kleine Live-Bilder
    ROUND_PHOTO_PATH = os.path.join(BASE, "board_runde.jpg")
    PROOF_PX = 360             # Kantenlaenge des Beweisbilds
    PROOF_KEEP = 60

    @staticmethod
    def _low_prio():
        """Diesen Hilfs-Thread hinter die Erkennung stellen (nur Linux kann das je Thread)."""
        try:
            os.setpriority(os.PRIO_PROCESS, threading.get_native_id(), 15)
        except Exception:
            pass

    def board_bild(self, max_w=720, quality=78):
        """Live-Bild fuers Online-Spiel: echtes Kamerabild der Scheibe (die Kamera mit dem besten Gitter), auf die
        Scheibe zugeschnitten, als JPEG (~40-70 KB). Keine Draufsicht: so sieht man die Pfeile wie im echten Board."""
        best = None
        for c in self.cams:
            cal = self.calib.get(str(c.index)) or {}
            if c.frame is None or not cal.get("H") or getattr(c, "lost_since", None):
                continue
            f = cal.get("fit") or 0
            if best is None or f > best[0]:
                best = (f, c, cal)
        if best is None:
            return None
        _, c, cal = best
        with c.lock:
            img = c.frame.copy()
        Hh, Ww = img.shape[:2]
        try:   # Scheibe samt Zahlenring (Radius 230 mm) ins Kamerabild umrechnen und den Ausschnitt darum nehmen
            Hi = np.linalg.inv(np.array(cal["H"], np.float64))
            ang = np.linspace(0, 2 * math.pi, 36, endpoint=False)
            ring = np.array([[[230 * math.cos(a), 230 * math.sin(a)] for a in ang]], np.float64)
            p = cv2.perspectiveTransform(ring, Hi)[0]
            # Drehen, so dass die 20 oben steht. Scheibe in mm: die 20 liegt bei (0, -y).
            m, z = cv2.perspectiveTransform(np.array([[[0, 0], [0, -170]]], np.float64), Hi)[0]
            dreh = 90 - math.degrees(math.atan2(-(z[1] - m[1]), z[0] - m[0]))   # Grad gegen den Uhrzeigersinn
            dreh = (dreh + 180) % 360 - 180
            if abs(dreh) > 2:
                M = cv2.getRotationMatrix2D((float(m[0]), float(m[1])), dreh, 1.0)
                img = cv2.warpAffine(img, M, (Ww, Hh), borderMode=cv2.BORDER_CONSTANT)
                p = cv2.transform(p[None], M)[0]
            x0, y0 = max(0, int(p[:, 0].min()) - 20), max(0, int(p[:, 1].min()) - 40)
            x1, y1 = min(Ww, int(p[:, 0].max()) + 20), min(Hh, int(p[:, 1].max()) + 20)
            if x1 - x0 > 100 and y1 - y0 > 100:
                img = img[y0:y1, x0:x1]
        except (np.linalg.LinAlgError, ValueError):
            pass
        if img.shape[1] > max_w:
            k = max_w / img.shape[1]
            img = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality])
        return buf.tobytes() if ok else None

    def take_round_photo(self, frames=None):
        """Draufsicht der leeren Scheibe im Hintergrund neu rechnen (nach dem Ziehen). Nimmt die gemittelten Bilder
        der neuen Referenz, braucht also keine eigenen Aufnahmen. Danach Ereignis "boardrunde"."""
        if self._round_busy:
            return False
        frames = frames or {i: f.copy() for i, f in (getattr(self, "_ref_bgr", None) or {}).items() if f is not None}
        if not frames:
            return False
        self._round_busy = True

        def run():
            self._low_prio()
            try:
                img = board_photo(frames, self.calib, size=600)
                if img is None:
                    return
                ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
                if not ok:
                    return
                tmp = self.ROUND_PHOTO_PATH + ".neu"
                with open(tmp, "wb") as f:
                    f.write(buf.tobytes())
                os.replace(tmp, self.ROUND_PHOTO_PATH)
                self.round_photo_t = int(time.time() * 1000)
                self.emit("boardrunde", photo_t=self.round_photo_t)
            except Exception as e:
                print("Foto der Runde:", e)
            finally:
                self._round_busy = False
        threading.Thread(target=run, daemon=True).start()
        return True

    PROOF_EINIG_MM = 10.0      # Beweisbild nur aus Kameras, deren Spitze so nah am Ergebnis liegt ...
    PROOF_FREI = 0.08          # ... und die bisherige Wahl bleibt, solange hoechstens so viel vom Pfeil verdeckt ist

    def _verdeckt(self, e, vorher):
        """Anteil des neuen Pfeils (Spitze bis Flight, dazu der Flight), an dem schon VOR dem Wurf etwas anderes als
        das leere Board zu sehen war, also ein anderer Pfeil davor oder darueber. 0 = frei, None = unbekannt."""
        leer = getattr(self, "clean", {}).get(e["cam"])
        if vorher is None or leer is None or not e.get("cen"):
            return None
        g = prep(vorher)
        if g.shape != leer.shape:
            return None
        m = np.zeros(g.shape, np.uint8)
        a = tuple(int(v) for v in (e.get("final") or e["tip"]))
        b = tuple(int(v) for v in e["cen"])
        cv2.line(m, a, b, 255, 9)
        cv2.circle(m, b, 28, 255, -1)
        n = cv2.countNonZero(m)
        return float(np.count_nonzero((cv2.absdiff(g, leer) > 30) & (m > 0))) / max(1, n)

    def _make_proof(self, ev, frames, refs=None):
        """Beweisbild: Ausschnitt um die Spitze aus der Kamera, die den Pfeil am besten zeigt. In Frage kommen nur
        Kameras, deren Spitze zum Ergebnis passt; davon die, in der kein anderer Pfeil davor steckt (Wurf 52 am
        01.12.2026 zeigte einen halb verdeckten Pfeil, der Spieler korrigierte den falschen). Bleibt bei der
        Kamera mit der naechsten Spitze, solange die frei sieht. Gemessen an 369 Wuerfen: bei 33 eine andere Kamera.
        Die Spitze ist gelb umkreist, der Ausschnitt ist etwas zum Schaft hin verschoben."""
        self._low_prio()
        try:
            best = None
            kand = []
            for e in ev.get("raw") or []:
                img = frames.get(e.get("cam"))
                if img is None or not e.get("tip") or not e.get("board"):
                    continue
                d = math.hypot(e["board"][0] - ev["x"], e["board"][1] - ev["y"])
                if best is None or d < best[0]:
                    best = (d, e, img)
                if e.get("ok") and d <= self.PROOF_EINIG_MM:
                    kand.append((e, img))
            if not best:
                return
            _, e, img = best
            if kand and refs:
                try:
                    v = {k["cam"]: self._verdeckt(k, (refs or {}).get(k["cam"])) for k, _ in kand}
                    if all(x is not None for x in v.values()) and not (any(k is e for k, _ in kand) and v[e["cam"]] <= self.PROOF_FREI):
                        e, img = min(kand, key=lambda ki: (round(v[ki[0]["cam"]], 2), -(ki[0].get("run") or 0)))
                except Exception as ex:
                    print("Beweisbild Kamerawahl:", ex)
            h, w = img.shape[:2]
            tx, ty = e.get("final") or e["tip"]   # "final" = Spitze nach Feinsuche
            side = int(max(160, min(h, w) * 0.34))
            cx, cy = tx, ty
            if e.get("cen"):
                vx, vy = e["cen"][0] - tx, e["cen"][1] - ty
                n = math.hypot(vx, vy)
                if n > 1:
                    cx, cy = tx + vx / n * side * 0.22, ty + vy / n * side * 0.22
            x0 = int(min(max(0, cx - side / 2), max(0, w - side)))
            y0 = int(min(max(0, cy - side / 2), max(0, h - side)))
            crop = img[y0:y0 + side, x0:x0 + side].copy()
            k = self.PROOF_PX / max(crop.shape[:2])
            crop = cv2.resize(crop, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC)
            p = (int(round((tx - x0) * k)), int(round((ty - y0) * k)))
            cv2.circle(crop, p, 13, (20, 20, 20), 5, cv2.LINE_AA)
            cv2.circle(crop, p, 13, (63, 210, 255), 3, cv2.LINE_AA)     # gelb (BGR)
            # Flight-Mitte im Ausschnitt: dort kommt im Korrigier-Fenster die Nummer des Pfeils hin (proof_mit_nummer)
            fl = (int(round((e["cen"][0] - x0) * k)), int(round((e["cen"][1] - y0) * k))) if e.get("cen") else None
            ok, buf = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 82])
            if ok:
                self.proofs[ev["id"]] = (e["cam"], buf.tobytes(), ev.get("t", 0), fl)
                for old in sorted(self.proofs)[:-self.PROOF_KEEP]:
                    self.proofs.pop(old, None)
        except Exception as ex:
            print("Beweisbild:", ex)

    def proof_mit_nummer(self, hit, nr):
        """Beweisbild mit der Nummer des Pfeils (1-3) in einem gelben Kreis neben dem Flight. Im Korrigier-Fenster
        stecken oft mehrere Pfeile im Ausschnitt; so sieht man, welcher gemeint ist (Wurf 52 am 01.12.2026: der
        Spieler hielt einen anderen Pfeil fuer den gemeinten). Ohne Flight-Punkt: das Bild wie es ist."""
        fl = hit[3] if len(hit) > 3 else None
        if not fl:
            return hit[1]
        img = cv2.imdecode(np.frombuffer(hit[1], np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return hit[1]
        h, w = img.shape[:2]
        r = max(12, int(round(0.05 * w)))
        x = int(min(max(r + 3, fl[0] - 2.6 * r), w - r - 3))     # links neben dem Flight, ganz im Bild
        y = int(min(max(r + 3, fl[1]), h - r - 3))
        cv2.circle(img, (x, y), r + 3, (20, 24, 32), -1, cv2.LINE_AA)
        cv2.circle(img, (x, y), r, (63, 210, 255), -1, cv2.LINE_AA)
        txt = str(int(nr))
        sc = r / 20.0
        (tw, th), _ = cv2.getTextSize(txt, cv2.FONT_HERSHEY_DUPLEX, sc, 2)
        cv2.putText(img, txt, (x - tw // 2, y + th // 2), cv2.FONT_HERSHEY_DUPLEX, sc, (20, 24, 32), 2, cv2.LINE_AA)
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if ok else hit[1]

    def _after_dart(self, ev, frames, refs):
        """Nach jedem Pfeil im Hintergrund: Beweisbild, dann den Pfeil fuer "Meine Pfeile" lernen."""
        self._make_proof(ev, frames, refs)
        try:
            self._learn_dart(ev, frames, refs)
        except Exception as ex:
            print("Pfeil lernen:", ex)

    # ---------- Meine Pfeile: Aussehen jedes Pfeil-Sets lernen
    # Bei jedem sicher erkannten Pfeil wird er aus jeder Kamera ausgeschnitten: gedreht, so dass die Spitze unten in
    # der Mitte sitzt, Groesse an den Abstand der Kamera angeglichen, Hintergrund weg (Unterschied zum Bild davor).
    # Je Set und Kamera werden die letzten Ausschnitte uebereinandergelegt (Median): Zufaelliges (Hand, Schatten,
    # andere Pfeile) faellt heraus, uebrig bleibt der Pfeil. Laeuft nur im Hintergrund, die Erkennung merkt nichts.
    PFEILE_DIR = os.path.join(BASE, "pfeile")
    PF_W, PF_H, PF_PAD = 120, 420, 14   # Ausschnitt: Spitze bei (PF_W/2, PF_H - PF_PAD)
    PF_PX_PER_MM = 2.0                  # 1 mm auf dem Board = 2 Pixel im Ausschnitt
    PF_KEEP = 60                        # so viele Ausschnitte je Set und Kamera
    PF_READY = 12                       # ab so vielen gilt ein Set als gelernt

    @staticmethod
    def _pf_key(name):
        return re.sub(r"[^a-z0-9_-]+", "_", str(name or "").strip().lower())[:40].strip("_")

    @staticmethod
    def _cam_sig(c):
        """Kennung, wohin eine Kamera schaut (Doppelring bei 20, 6, 3, 11 im Bild), wie beim Spitzen-Lernen."""
        ring = np.array([[board_point(R_DOUT, a) for a in (0.0, 90.0, 180.0, 270.0)]], np.float64)
        pts = cv2.perspectiveTransform(ring, np.linalg.inv(np.array(c["H"], np.float64)))[0]
        return [round(float(v), 1) for v in pts.reshape(-1)]

    def _dart_cutout(self, now, before, e, H):
        """Pfeil aus einem Kamerabild ausschneiden. Liefert BGRA (PF_H x PF_W) oder None."""
        tx, ty = e.get("final") or e["tip"]
        dx, dy = e["dir"]          # zeigt vom Pfeil zur Spitze
        n = math.hypot(dx, dy) or 1.0
        dx, dy = dx / n, dy / n
        # Bildpunkte je Board-mm an der Spitze (Abstand der Kamera)
        Hi = np.linalg.inv(np.array(H, np.float64))
        bx, by = e["board"][:2]
        p = cv2.perspectiveTransform(np.array([[[bx, by], [bx + 1, by], [bx, by + 1]]], np.float64), Hi)[0]
        u, w = p[1] - p[0], p[2] - p[0]
        s = math.sqrt(abs(u[0] * w[1] - u[1] * w[0])) or 1.0
        k = self.PF_PX_PER_MM / s                     # Ausschnitt-Pixel je Bildpixel
        # Ausschnitt (u, v) -> Bild: Spitze bei (W/2, H-PAD), nach oben laeuft der Pfeil (gegen dir)
        u0, v0 = self.PF_W / 2.0, self.PF_H - self.PF_PAD
        A = np.array([[dy / k, dx / k, 0.0], [-dx / k, dy / k, 0.0]])   # Drehung, nicht gespiegelt
        A[:, 2] = [tx - A[0, 0] * u0 - A[0, 1] * v0, ty - A[1, 0] * u0 - A[1, 1] * v0]
        size = (self.PF_W, self.PF_H)
        fl = cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP
        a = cv2.warpAffine(now, A, size, flags=fl, borderValue=(0, 0, 0))
        b = cv2.warpAffine(before, A, size, flags=fl, borderValue=(0, 0, 0))
        valid = cv2.warpAffine(np.full(now.shape[:2], 255, np.uint8), A, size, flags=fl, borderValue=0) > 250
        diff = cv2.absdiff(a, b).max(axis=2)
        diff = cv2.GaussianBlur(diff, (5, 5), 0)
        m = ((diff > 22) & valid).astype(np.uint8)
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        # nur Teile, die an der Pfeilachse (mittlerer Streifen) haengen
        cnt, lab = cv2.connectedComponents(m)
        band = lab[:, int(u0) - 8:int(u0) + 9]
        keep = [i for i in np.unique(band) if i]
        m = np.isin(lab, keep).astype(np.uint8) * 255 if keep else np.zeros_like(m)
        frac = (m > 0).mean()
        tipzone = (m[int(v0) - 40:int(v0) + 4, int(u0) - 10:int(u0) + 11] > 0).mean()
        if not (0.03 < frac < 0.55) or tipzone < 0.08:
            return None
        alpha = cv2.GaussianBlur(m, (3, 3), 0)
        return np.dstack([a, alpha])

    def _pf_meta(self, key, name=None):
        base = os.path.join(self.PFEILE_DIR, key)
        meta_p = os.path.join(base, "info.json")
        try:
            with open(meta_p, encoding="utf-8") as f:
                meta = json.load(f)
        except Exception:
            meta = {"name": str(name or key)[:40], "cams": {}}
        meta.setdefault("cams", {})
        meta.setdefault("players", [])
        return base, meta_p, meta

    def _pf_cuts(self, ev, frames, refs):
        """Den Pfeil aus jeder Kamera ausschneiden, die ihn dort sah, wo er gezaehlt wurde: [(Kamera, Ausschnitt)]."""
        cuts = []
        for e in ev.get("raw") or []:
            i = e.get("cam")
            c = self.calib.get(str(i))
            now, before = frames.get(i), refs.get(i)
            if c is None or now is None or before is None or not e.get("board") or not e.get("dir") or not e.get("tip"):
                continue
            if before.shape != now.shape or len(before.shape) != 3:
                continue
            if math.hypot(e["board"][0] - ev["x"], e["board"][1] - ev["y"]) > 6:   # diese Kamera lag daneben
                continue
            cut = self._dart_cutout(now, before, e, c["H"])
            if cut is not None:
                cuts.append((i, cut))
        return cuts

    def _sig_moved(self, cm, i):
        """Schaut an dieser Kamera-Nummer inzwischen eine andere Kamera (vertauscht oder umgebaut)?"""
        c = self.calib.get(str(i))
        if c is None or not cm.get("sig"):
            return False
        sig = self._cam_sig(c)
        return max(math.dist(cm["sig"][j:j + 2], sig[j:j + 2]) for j in range(0, 8, 2)) > self.TIP_SIG_PX

    def _pf_dist_set(self, key, cuts):
        """Mittlerer Farbabstand der Ausschnitte zu einem gelernten Set; None, wenn es noch nicht gelernt ist."""
        base, _, meta = self._pf_meta(key)
        scores = []
        for i, cut in cuts:
            cm = meta["cams"].get(str(i))
            if not cm or cm.get("n", 0) < self.PF_READY or self._sig_moved(cm, i):
                continue
            sc = self._pf_distance(base, i, cut)
            if sc is not None:
                scores.append(sc)
        return round(float(np.mean(scores)), 3) if scores else None

    def _pf_cut_dist(self, a, b):
        """Farbabstand zwischen zwei Wuerfen (gleiche Kameras verglichen)."""
        hb = {i: self._pf_hist(c) for i, c in b}
        sc = []
        for i, c in a:
            d = self._pf_hist_dist(self._pf_hist(c), hb.get(i))
            if d is not None:
                sc.append(d)
        return float(np.mean(sc)) if sc else 1.0

    def _pf_add(self, key, name, cuts, t, player=None):
        """Ausschnitte eines Wurfs zu einem Set hinzufuegen und bei Bedarf neu stapeln."""
        base, meta_p, meta = self._pf_meta(key, name)
        if player is not None and player not in meta["players"]:
            meta["players"].append(player)
        changed = []
        for i, cut in cuts:
            cm = meta["cams"].setdefault(str(i), {"n": 0, "sig": None, "stacked": 0})
            d = os.path.join(base, f"k{i}")
            if self._sig_moved(cm, i):
                # andere Kamera an dieser Nummer: fuer sie neu lernen
                for f in os.listdir(d) if os.path.isdir(d) else []:
                    os.remove(os.path.join(d, f))
                cm.update({"n": 0, "stacked": 0})
                try:
                    os.remove(os.path.join(base, f"k{i}.png"))
                except OSError:
                    pass
            c = self.calib.get(str(i))
            if c is not None:
                cm["sig"] = self._cam_sig(c)
            os.makedirs(d, exist_ok=True)
            cv2.imwrite(os.path.join(d, f"{int(t * 1000)}.png"), cut)
            for f in sorted(os.listdir(d))[:-self.PF_KEEP]:
                os.remove(os.path.join(d, f))
            cm["n"] = min(cm.get("n", 0) + 1, 100000)
            changed.append(str(i))
        # neu stapeln: am Anfang bei jedem Wurf, spaeter alle 5 Wuerfe
        for i in changed:
            cm = meta["cams"][i]
            if cm["n"] - cm.get("stacked", 0) >= (1 if cm["n"] <= self.PF_READY else 5):
                if self._stack_cam(base, i):
                    cm["stacked"] = cm["n"]
        self._save_meta(meta_p, meta)

    def _learn_dart(self, ev, frames, refs):
        """Meine Pfeile: Wurf dem passenden Set zuordnen und lernen.
        Wer wirft, sagt immer das Spiel, nie die Kamera. Die Farbe entscheidet nur, mit welchem Set er wirft.
        - passt zum gewaehlten Set (oder das ist noch nicht fertig gelernt) und kein anderes passt deutlich besser:
          dort lernen, nichts umstellen
        - mit Automatik: erst nach PF_NEW_AFTER gleichen Wuerfen hintereinander zu dem Set wechseln, das eindeutig am
          besten passt (auch das eines anderen: dann teilen sie sich das Set), oder ein neues anlegen, wenn keins passt
        - sehen zwei Sets fast gleich aus (kein eindeutiger Treffer): nichts tun, nicht lernen, nicht umstellen
        Meldungen im Spiel gibt es keine; "pfeil" mit fremd=True markiert nur den Pfeil (wird nicht mitgelernt)."""
        if ev.get("unsicher") or not refs:    # Notloesung bei der Erkennung: Ausschnitt waere unzuverlaessig
            return
        name = getattr(self, "dartset", None)
        player = getattr(self, "dartset_player", None)
        auto = bool(getattr(self, "pf_auto", False))
        key = self._pf_key(name)
        cur = key if key and key != "gemischt" else None
        if not cur and not (auto and player is not None):
            return
        self._low_prio()
        cuts = self._pf_cuts(ev, frames, refs)
        if not cuts:
            return
        unknown = self.__dict__.setdefault("_pf_unknown", {})
        dists = {}
        for k in sorted(os.listdir(self.PFEILE_DIR)) if os.path.isdir(self.PFEILE_DIR) else []:
            d = self._pf_dist_set(k, cuts)
            if d is not None:
                dists[k] = d
        d_cur = dists.get(cur) if cur else None
        # das beste andere Set; eindeutig nur, wenn es passt und alle uebrigen deutlich weiter weg sind
        andere = sorted((d, k) for k, d in dists.items() if k != cur)
        best = andere[0] if andere and andere[0][0] <= self.PF_FREMD else None
        best_eindeutig = best
        nah = [(d, k) for d, k in andere if best and d <= self.PF_FREMD and d - best[0] < self.PF_ABSTAND]
        if len(nah) > 1:
            # mehrere Sets sehen fast gleich aus: eindeutig nur, wenn genau eins davon diesem Spieler gehoert
            eigen = [x for x in nah if player is not None and player in (self._pf_meta(x[1])[2].get("players") or [])]
            best_eindeutig = eigen[0] if len(eigen) == 1 else None
        if cur:
            if d_cur is not None and best_eindeutig is not None and best[0] < d_cur - self.PF_ABSTAND:
                pass    # ein anderes Set passt deutlich besser als das gewaehlte: nicht hier lernen (unten weiter)
            elif d_cur is not None and d_cur <= self.PF_FREMD:
                unknown.pop(player, None)
                self._pf_add(cur, name, cuts, ev["t"], player)
                return
            elif d_cur is None:
                # gewaehltes Set lernt noch: dort lernen, auch wenn ein anderes aehnlich aussieht (wer wirft, sagt
                # das Spiel; umgestellt wird erst, wenn das Set fertig gelernt ist)
                unknown.pop(player, None)
                self._pf_add(cur, name, cuts, ev["t"], player)
                return
        base_ev = {"dart": ev["id"], "t": ev.get("t"), "player": player, "set": name if cur else None, "abstand": d_cur}
        if not (auto and player is not None):
            self.emit("pfeil", fremd=True, **base_ev)    # ohne Automatik: nur markieren, nichts umstellen
            return
        if best is not None and best_eindeutig is None:
            # zwei fremde Sets sehen fast gleich aus: lieber gar nichts tun als falsch umstellen
            unknown.pop(player, None)
            self.emit("pfeil", fremd=True, **base_ev)
            return
        if best is None and any(d <= self.PF_FREMD + self.PF_ABSTAND for d in dists.values()):
            # knapp an einem bekannten Set vorbei: kein neues Set anlegen (waere fast sicher ein Doppel)
            unknown.pop(player, None)
            self.emit("pfeil", fremd=True, **base_ev)
            return
        lab = best_eindeutig[1] if best_eindeutig else None
        bm = self._pf_meta(lab)[2] if lab else None
        # Automatik: erst nach PF_NEW_AFTER gleichen Wuerfen dieses Spielers hintereinander etwas umstellen
        buf = [b for b in unknown.get(player, []) if ev["t"] - b[0] < 900]
        if buf and (buf[-1][2] != lab or (lab is None and self._pf_cut_dist(buf[-1][1], cuts) > self.PF_FREMD)):
            buf = []      # anders als der letzte Wurf: von vorn zaehlen
        buf.append((ev["t"], cuts, lab))
        unknown[player] = buf
        if len(buf) < self.PF_NEW_AFTER:
            self.emit("pfeil", fremd=True, auto_n=len(buf), auto_of=self.PF_NEW_AFTER, **base_ev)
            return
        cb = getattr(self, "pf_callback", None)
        if lab:
            # bekanntes Set: eins seiner eigenen oder das eines anderen (gleiche Pfeile: sie teilen sich das Set)
            shared = player not in bm["players"]
            new = cb(player, bm["name"]) if cb else bm["name"]
            for t_, c_, _ in buf:
                self._pf_add(lab, bm["name"], c_, t_, player)
            info = {"neu": False, "geteilt": shared, "von": [p for p in bm["players"] if p != player]}
        else:
            new = cb(player, None) if cb else None    # None = neues Set anlegen, Name vergibt der Server
            if not new:
                return
            for t_, c_, _ in buf:
                self._pf_add(self._pf_key(new), new, c_, t_, player)
            info = {"neu": True}
        self.dartset = new
        unknown.pop(player, None)
        self.emit("pfeilset", player=player, set=new, dart=ev["id"], t=ev.get("t"), **info)

    PF_NEW_AFTER = 6   # so viele gleiche Wuerfe (zwei Runden) eines Spielers hintereinander, bis die Automatik umstellt

    PF_ABSTAND = 0.1   # so viel besser muss ein Set passen als jedes andere, damit es als eindeutig gilt

    PF_FREMD = 0.72  # Farbabstand, ab dem ein Pfeil nicht zum gelernten Set passt (Abschnitts-Vergleich, s. _pf_hist)

    @staticmethod
    def _save_meta(meta_p, meta):
        meta["t"] = int(time.time())
        os.makedirs(os.path.dirname(meta_p), exist_ok=True)
        tmp = meta_p + ".neu"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(meta, f)
        os.replace(tmp, meta_p)

    # Der Pfeil wird in drei Abschnitten verglichen (im Ausschnitt oben Flight, Mitte Schaft, unten Barrel/Spitze),
    # nicht als Ganzes: Zwei Sets mit gleichem Barrel und leicht anderem Flight sahen sonst fast gleich aus
    # (27.11.2026: Pferdemann und Max, Abstand 0.46, eigene Wuerfe 0.41). Je Abschnitt zaehlt der groesste Abstand.
    PF_ZONEN = ((0.0, 0.45), (0.45, 0.8), (0.8, 1.0))

    @classmethod
    def _pf_hist(cls, img):
        """Farbverteilung (Farbton x Saettigung) der Pfeil-Pixel, je Abschnitt (None, wo zu wenig vom Pfeil zu sehen ist)."""
        m = (img[..., 3] > 127).astype(np.uint8)
        if m.sum() < 300:
            return None
        hsv = cv2.cvtColor(np.ascontiguousarray(img[..., :3]), cv2.COLOR_BGR2HSV)
        H = m.shape[0]
        out = []
        for a, b in cls.PF_ZONEN:
            z = np.zeros_like(m)
            z[int(H * a):int(H * b)] = 1
            mz = m * z
            if mz.sum() < 150:
                out.append(None)
                continue
            h = cv2.calcHist([hsv], [0, 1], mz, [18, 8], [0, 180, 0, 256])
            out.append(cv2.normalize(h, h, 1, 0, cv2.NORM_L1))
        return out if any(h is not None for h in out) else None

    @staticmethod
    def _pf_hist_dist(a, b):
        """Abstand zweier Farbverteilungen aus _pf_hist (0 = gleich, 1 = ganz anders): der Abschnitt, der am wenigsten passt."""
        if a is None or b is None:
            return None
        sc = [float(cv2.compareHist(x, y, cv2.HISTCMP_BHATTACHARYYA)) for x, y in zip(a, b) if x is not None and y is not None]
        return max(sc) if sc else None

    def _pf_distance(self, base, i, cut):
        """Abstand eines neuen Ausschnitts zum gelernten Bild dieser Kamera (0 = gleich, 1 = ganz anders)."""
        p = os.path.join(base, f"k{i}.png")
        try:
            mt = os.path.getmtime(p)
        except OSError:
            return None
        cache = self.__dict__.setdefault("_pf_ref", {})
        hit = cache.get(p)
        if not hit or hit[0] != mt:
            ref = cv2.imread(p, cv2.IMREAD_UNCHANGED)
            hit = (mt, self._pf_hist(ref) if ref is not None and ref.ndim == 3 and ref.shape[2] == 4 else None)
            cache[p] = hit
        return self._pf_hist_dist(self._pf_hist(cut), hit[1])

    def _stack_cam(self, base, i):
        """Alle Ausschnitte einer Kamera uebereinanderlegen: je Pixel der Median der Farben dort, wo der Pfeil war;
        sichtbar ist ein Pixel, wenn er in mindestens 45 % der Ausschnitte zum Pfeil gehoerte."""
        d = os.path.join(base, f"k{i}")
        files = sorted(os.listdir(d))[-self.PF_KEEP:] if os.path.isdir(d) else []
        imgs = [cv2.imread(os.path.join(d, f), cv2.IMREAD_UNCHANGED) for f in files]
        imgs = [x for x in imgs if x is not None and x.shape == (self.PF_H, self.PF_W, 4)]
        if not imgs:
            return False
        st = np.stack(imgs).astype(np.float32)
        on = st[..., 3] > 127
        col = np.where(on[..., None], st[..., :3], np.nan)
        with np.errstate(all="ignore"):
            import warnings
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                med = np.nanmedian(col, axis=0)
        share = on.mean(axis=0)
        alpha = np.clip((share - 0.3) / 0.3, 0, 1) if len(imgs) >= 3 else share
        alpha = cv2.GaussianBlur((alpha * 255).astype(np.uint8), (3, 3), 0)
        out = np.dstack([np.nan_to_num(med, nan=0).astype(np.uint8), alpha])
        tmp = os.path.join(base, f"k{i}.neu.png")
        cv2.imwrite(tmp, out)
        os.replace(tmp, os.path.join(base, f"k{i}.png"))
        return True

    def pfeile_list(self):
        """Gelernte Sets: Name, Wuerfe je Kamera, beste Kamera, oberes Ende des Pfeils im Bild."""
        out = []
        if not os.path.isdir(self.PFEILE_DIR):
            return out
        for key in sorted(os.listdir(self.PFEILE_DIR)):
            try:
                with open(os.path.join(self.PFEILE_DIR, key, "info.json"), encoding="utf-8") as f:
                    meta = json.load(f)
            except Exception:
                continue
            cams = {}
            for i, cm in (meta.get("cams") or {}).items():
                p = os.path.join(self.PFEILE_DIR, key, f"k{i}.png")
                if not os.path.exists(p):
                    continue
                top, solid = None, 0
                img = cv2.imread(p, cv2.IMREAD_UNCHANGED)
                if img is not None and img.ndim == 3 and img.shape[2] == 4:
                    rows = np.where((img[..., 3] > 100).any(axis=1))[0]
                    top = int(rows[0]) if len(rows) else None
                    solid = int((img[..., 3] > 200).sum())   # kraeftig gelernte Flaeche: so gut ist das Bild
                cams[i] = {"n": cm.get("n", 0), "v": int(os.path.getmtime(p)), "top": top, "solid": solid}
            n = max([c["n"] for c in cams.values()] or [0])
            best = max(cams, key=lambda k: cams[k]["solid"]) if cams else None
            out.append({"key": key, "name": meta.get("name") or key, "n": n, "ready": n >= self.PF_READY, "players": meta.get("players") or [],
                        "need": self.PF_READY, "cams": cams, "best": best,
                        "tip": [self.PF_W / 2, self.PF_H - self.PF_PAD], "size": [self.PF_W, self.PF_H]})
        return out

    def pfeile_image(self, key, cam):
        key = self._pf_key(key)
        if not key or not str(cam).isdigit():
            return None
        p = os.path.join(self.PFEILE_DIR, key, f"k{int(cam)}.png")
        if not os.path.exists(p):
            return None
        with open(p, "rb") as f:
            return f.read()

    def pfeile_delete(self, key):
        import shutil
        key = self._pf_key(key)
        p = os.path.join(self.PFEILE_DIR, key)
        if key and os.path.isdir(p) and os.path.dirname(os.path.abspath(p)) == os.path.abspath(self.PFEILE_DIR):
            shutil.rmtree(p)
        return {"ok": True}

    def live_small(self, index, width=480):
        """Kleines Live-Bild ohne Gitter fuer die Ansicht "Kamera"."""
        cam = next((c for c in self.cams if c.index == index), None)
        if not cam or cam.frame is None:
            return None
        with cam.lock:
            img = cam.frame
        h, w = img.shape[:2]
        if w > width:
            img = cv2.resize(img, (width, int(h * width / w)), interpolation=cv2.INTER_AREA)
        else:
            img = img.copy()
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 72])
        return buf.tobytes() if ok else None

    def __setattr__(self, name, value):
        # Licht-Pruefung: bevor Referenz/leeres Board ersetzt werden, die letzte HELLE Fassung je Kamera merken.
        # Geht das Licht aus und wieder an, wird gegen sie verglichen (im dunklen Bild ist nichts zu sehen).
        if name in ("ref", "empty", "clean") and isinstance(value, dict):
            old = self.__dict__.get(name)
            if old:
                lit = self.__dict__.setdefault("_lit", {"ref": {}, "empty": {}, "clean": {}})
                for i, img in old.items():
                    if self._bright(img):
                        lit[name][i] = img
        # Fuer das Testprotokoll: bei jeder neuen Referenz (Graubild) auch die Farbbilder dieses Moments merken.
        # Gemittelt wird erst, wenn jemand sie braucht (oder 0,3 s spaeter im Hintergrund): vorher geschah das mitten
        # in der Auswertung eines Pfeils, ~16 ms je Kamera hintereinander.
        object.__setattr__(self, name, value)
        if name == "ref" and getattr(self, "cams", None):
            roh = {}
            for c in self.cams:
                if c.frame is not None:
                    dq = self._hist_full(c.index)
                    hit = getattr(self, "_avg_cache", {}).get(c.index)
                    fr = [f for _, f in dq] if dq is not None else None
                    if fr and hit is not None and len(hit[0]) == len(fr) and all(a is b for a, b in zip(hit[0], fr)):
                        roh[c.index] = hit[1]                           # schon gemittelt (Suche hat es gebraucht)
                    else:
                        with c.lock:
                            roh[c.index] = fr if fr else [c.frame]
            snap = _SpaeterGemittelt(roh, self._mean_u8)
            object.__setattr__(self, "_ref_bgr", snap)
            t_ = threading.Timer(0.3, snap.alle)
            t_.daemon = True
            t_.start()

    FRAME_AVG = 3              # so viele ruhige Bilder mitteln (Rauschen runter); 1 = aus

    def _hist_full(self, i):
        dq = getattr(self, "_hist", {}).get(i)
        return dq if dq is not None and self.FRAME_AVG > 1 and len(dq) >= self.FRAME_AVG else None

    @staticmethod
    def _mean_u8(imgs):
        """Mittel mehrerer 8-Bit-Bilder, gerundet. Gleiche Zahlen wie np.mean(...).round(), aber ueber
        OpenCV in 16 Bit statt ueber 64-Bit-Kommazahlen: auf schwachen Rechnern rund 15-mal schneller
        (das Mitteln war dort der groesste Posten zwischen Wurf und Ergebnis)."""
        s = cv2.add(imgs[0], imgs[1], dtype=cv2.CV_16U)
        for f in imgs[2:]:
            s = cv2.add(s, f, dtype=cv2.CV_16U)
        return cv2.convertScaleAbs(s, alpha=1.0 / len(imgs))

    def _avg_bgr(self, c):
        dq = self._hist_full(c.index)
        if dq is not None:
            try:
                fr = [f for _, f in dq]
                # Dieselben Bilder werden je Pfeil zweimal gebraucht (Suche und neue Referenz): nur einmal rechnen
                hit = getattr(self, "_avg_cache", {}).get(c.index)
                if hit is not None and len(hit[0]) == len(fr) and all(a is b for a, b in zip(hit[0], fr)):
                    return hit[1].copy()
                out = self._mean_u8(fr) if len(fr) > 1 else fr[0].copy()
                self.__dict__.setdefault("_avg_cache", {})[c.index] = (fr, out)
                return out.copy()
            except Exception:
                pass
        with c.lock:
            return c.frame.copy()

    def _avg_grays(self, grays):
        out = {}
        for i, g in grays.items():
            dq = self._hist_full(i)
            try:
                out[i] = self._mean_u8([x for x, _ in dq]) if dq is not None and len(dq) > 1 else g
            except Exception:
                out[i] = g
        return out

    def _light_event(self):
        """Licht hat sich geaendert (kein Pfeil). Fuers Lernen als Gegenbeispiel ins Testprotokoll (Bilder vorher/
        jetzt bleiben auf diesem PC; hochgeladen werden nur Ausschnitte von der Scheibe), hoechstens alle 2 Minuten."""
        ev = self.emit("unsure", reason="Licht hat sich geändert", quiet=True)
        if time.time() - getattr(self, "_light_logged", 0) > 120:
            self._light_logged = time.time()
            self._last_ref_bgr = getattr(self, "_ref_bgr", None)
            self.testlog(ev)
        return ev

    def _hand_event(self, ev, vorher_bgr):
        """Beim Ziehen ist eine Hand am Board: fuers Lernen als Gegenbeispiel ("kein neuer Pfeil") ins
        Testprotokoll. Das Netz hielt eine Hand am Board sonst fuer einen sicheren Pfeil (Wurf 28.11.2026 12:11).
        Hochgeladen werden davon nur Ausschnitte der Scheibe (lern_export_since, art "hand"). Selten genug, dass
        das Testprotokoll nicht volllaeuft: hoechstens alle HAND_LERN_ABSTAND s und HAND_LERN_PRO_TAG am Tag."""
        if not vorher_bgr or not LERN_HAENDE:
            return
        jetzt = time.time()
        tag = time.strftime("%Y%m%d")
        st = self.__dict__.setdefault("_hand_lern", {"tag": tag, "n": 0, "t": 0.0})
        if st["tag"] != tag:
            st.update(tag=tag, n=0)
        if st["n"] >= self.HAND_LERN_PRO_TAG or jetzt - st["t"] < self.HAND_LERN_ABSTAND:
            return
        st["n"] += 1
        st["t"] = jetzt
        frames = {}
        for cam in self.cams:
            if cam.frame is not None and cam.index in vorher_bgr:
                with cam.lock:
                    frames[cam.index] = cam.frame.copy()
        hev = {"t": ev["t"], "id": ev["id"], "type": "unsure", "reason": HAND_GRUND}
        threading.Thread(target=self._write_testlog, args=(hev, frames, dict(vorher_bgr)), daemon=True).start()

    # ---------- Testprotokoll: zu jedem Pfeil die Kamerabilder und was erkannt wurde
    def _bilder_jetzt(self):
        frames = {}
        for cam in self.cams:
            if cam.frame is not None:
                with cam.lock:
                    frames[cam.index] = cam.frame.copy()
        return frames

    def testlog(self, ev):
        """Hat das Netz schon vor der Anzeige gerechnet (1-cm-Regel, _netz_vorab), nimmt es dieselben Bilder und
        schreibt nur dessen Zeile, statt das Netz nochmal rechnen zu lassen."""
        vorab = self.__dict__.pop("_netz_vorab", None)
        if vorab and vorab[0] == ev.get("id"):
            frames, netz_zeile = vorab[1], vorab[2]
        else:
            frames, netz_zeile = self._bilder_jetzt(), None
        refs = dict(getattr(self, "_last_ref_bgr", None) or getattr(self, "_last_ref", None) or {})
        threading.Thread(target=self._write_testlog, args=(dict(ev), frames, refs), daemon=True).start()
        if ev.get("type") == "dart" and ev.get("raw"):
            threading.Thread(target=self._after_dart, args=(dict(ev), frames, refs), daemon=True).start()
            if netz_zeile is not None:
                write_testlog_line(dict(netz_zeile, id=ev.get("id"), dart_t=ev.get("t")))
            elif NETZ_AN and NETZ.laden():
                threading.Thread(target=self._netz_mitlaufen, args=(dict(ev), frames, refs), daemon=True).start()

    def _netz_mitlaufen(self, ev, frames, refs):
        """Neuronales Netz still mitrechnen lassen (wertet nichts, schreibt nur ins Testprotokoll).
        Auf dem Linux-Mini-PC rund 0,2 s je Kamera: niedrigste Prioritaet, damit die echte Erkennung immer vorgeht."""
        try:
            if hasattr(os, "setpriority") and hasattr(threading, "get_native_id"):
                os.setpriority(os.PRIO_PROCESS, threading.get_native_id(), 19)   # nur dieser Faden (Linux)
        except OSError:
            pass
        try:
            write_testlog_line(NETZ.wurf(ev, frames, refs, dict(self.calib)))
        except Exception as ex:
            NETZ.stand["fehler"] = ("Netz: " + str(ex))[:200]

    def _write_testlog(self, ev, frames, refs=None):
        try:
            os.makedirs(LOG_DIR, exist_ok=True)
            stamp = time.strftime("%Y%m%d-%H%M%S", time.localtime(ev.get("t", time.time())))
            # Rohbilder (ohne Gitter) fuer die Feinabstimmung: aktuelles Bild + Bild davor, die letzten 40 Pfeile
            roh = os.path.join(LOG_DIR, "roh")
            os.makedirs(roh, exist_ok=True)
            key = f"{stamp}-{ev['id']}"
            for idx, img in frames.items():
                cv2.imwrite(os.path.join(roh, f"{key}_k{idx}_jetzt.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, 93])
            for idx, g in (refs or {}).items():
                cv2.imwrite(os.path.join(roh, f"{key}_k{idx}_vorher.jpg"), g, [cv2.IMWRITE_JPEG_QUALITY, 95])
            _roh_aufraeumen(roh)
            name = f"{stamp}_{ev['id']}.jpg"
            raws = {r["cam"]: r for r in ev.get("raw") or [] if r.get("tip")}
            tips = {k: r["tip"] for k, r in raws.items()}
            tiles = []
            for idx in sorted(frames):
                img = frames[idx].copy()   # Kopie: Beweisbild und "Meine Pfeile" lesen dieselben Bilder gleichzeitig
                draw_overlay(img, self.calib.get(str(idx)))
                if idx in tips:
                    r = raws[idx]
                    tx, ty = int(tips[idx][0]), int(tips[idx][1])
                    if r.get("cen"):  # Pfeilachse: vom Flight-Schwerpunkt bis zur gefundenen Spitze
                        cx_, cy_ = int(r["cen"][0]), int(r["cen"][1])
                        cv2.circle(img, (cx_, cy_), 6, (255, 80, 255), 2, cv2.LINE_AA)
                        cv2.line(img, (cx_, cy_), (tx, ty), (255, 255, 0), 1, cv2.LINE_AA)
                    cv2.circle(img, (tx, ty), 14, (0, 255, 255), 2, cv2.LINE_AA)
                    cv2.circle(img, (tx, ty), 2, (0, 255, 255), -1)
                    if r.get("final"):  # Endergebnis aus allen Kameras (gruen)
                        fx, fy = int(r["final"][0]), int(r["final"][1])
                        cv2.drawMarker(img, (fx, fy), (60, 255, 60), cv2.MARKER_CROSS, 22, 2, cv2.LINE_AA)
                fit = self.calib.get(str(idx), {}).get("fit")
                txt = f"Kamera {idx}" + (f"  Gitter {round(fit * 100)}%" if fit is not None else "") + ("" if idx in tips else "  (nicht gezaehlt)")
                h, w = img.shape[:2]
                img = cv2.resize(img, (640, int(h * 640 / w)))
                cv2.putText(img, txt, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 0, 0), 4, cv2.LINE_AA)
                cv2.putText(img, txt, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 1, cv2.LINE_AA)
                tiles.append(img)
            if tiles:
                hmax = max(t.shape[0] for t in tiles)
                tiles = [cv2.copyMakeBorder(t, 0, hmax - t.shape[0], 0, 0, cv2.BORDER_CONSTANT) for t in tiles]
                out = cv2.hconcat(tiles)
                label = ev.get("reason") or f"{dart_label(ev.get('s'), ev.get('m'))}  ({ev.get('x')}, {ev.get('y')} mm)"
                cv2.putText(out, f"#{ev['id']}  {label}", (10, out.shape[0] - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 0), 4, cv2.LINE_AA)
                cv2.putText(out, f"#{ev['id']}  {label}", (10, out.shape[0] - 14), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (63, 220, 255), 2, cv2.LINE_AA)
                cv2.imwrite(os.path.join(LOG_DIR, name), out, [cv2.IMWRITE_JPEG_QUALITY, 80])
            fits = {k: v.get("fit") for k, v in self.calib.items()}
            line = {"t": ev.get("t"), "id": ev["id"], "type": ev.get("type"), "x": ev.get("x"), "y": ev.get("y"),
                    "s": ev.get("s"), "m": ev.get("m"), "reason": ev.get("reason"), "raw": ev.get("raw"),
                    "fits": fits, "bild": name if tiles else None,
                    # Helligkeit je Kamera (0-255), damit man spaeter Fehler bei wenig/viel Licht erkennt
                    "hell": {str(i): round(float(im[::8, ::8].mean()), 1) for i, im in frames.items()}}
            write_testlog_line(line)
            jpgs = sorted(f for f in os.listdir(LOG_DIR) if f.endswith(".jpg"))
            for f in jpgs[:-LOG_KEEP]:
                os.remove(os.path.join(LOG_DIR, f))
        except Exception as e:  # das Protokoll darf nie das Spiel stoeren
            print("Testprotokoll:", e)

    def highlight_photo(self):
        """Foto fuer die Ruhmeshalle: Board-Ausschnitt aus der Kamera mit der besten Sicht (frontalste)."""
        best = None
        for cam in self.cams:
            H = self.H(cam.index)
            if H is None or cam.frame is None:
                continue
            try:
                Hi = np.linalg.inv(H)
            except np.linalg.LinAlgError:
                continue
            ring = np.array([[[r * math.cos(a), r * math.sin(a)]] for a in np.linspace(0, 2 * math.pi, 36, endpoint=False) for r in (240,)], np.float32)
            pts = cv2.perspectiveTransform(ring, Hi).reshape(-1, 2)
            x0, y0 = pts.min(axis=0)
            x1, y1 = pts.max(axis=0)
            w, h = x1 - x0, y1 - y0
            if w <= 0 or h <= 0:
                continue
            roundness = min(w, h) / max(w, h)  # 1 = Kamera schaut gerade aufs Board
            if best is None or roundness > best[0]:
                best = (roundness, cam, (x0, y0, x1, y1))
        if not best:
            return None
        _, cam, (x0, y0, x1, y1) = best
        with cam.lock:
            img = cam.frame.copy()
        ih, iw = img.shape[:2]
        x0, y0 = max(0, int(x0)), max(0, int(y0))
        x1, y1 = min(iw, int(x1)), min(ih, int(y1))
        if x1 - x0 < 40 or y1 - y0 < 40:
            return None
        crop = img[y0:y1, x0:x1]
        scale = 720 / max(crop.shape[:2])
        if scale < 1:
            crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        ok, buf = cv2.imencode(".jpg", crop, [cv2.IMWRITE_JPEG_QUALITY, 85])
        return buf.tobytes() if ok else None

    def calibrate(self, index, points):
        if len(points) != 4:
            raise ValueError("Es braucht genau 4 Punkte.")
        src = np.array(points, dtype=np.float32)
        H = cv2.getPerspectiveTransform(src, CALIB_BOARD)
        fit = None
        cam = next((c for c in self.cams if c.index == index), None)
        if cam is not None and cam.frame is not None:
            with cam.lock:
                fit = round(calib_fit(cam.frame.copy(), H), 2)
        self.calib[str(index)] = {"points": points, "H": H.tolist(), "fit": fit}
        save_calibration(self.calib)
        return {"ok": True, "fit": fit}

    GOOD_FIT = 0.45  # so viel der Doppel-/Triple-Ringe muss das Gitter treffen

    def trusted(self, index):
        """Kamera mit schief liegendem Gitter zaehlt nicht mit (solange es andere gute gibt)."""
        f = self.calib.get(str(index), {}).get("fit")
        return f is None or f >= self.GOOD_FIT

    def check_fits(self):
        """Gitter aller Kameras gegen das aktuelle Bild pruefen (beim Start und Zuruecksetzen).
        Fallen ALLE Kameras gleichzeitig durch, ist eher das Licht aus als das Gitter verrutscht:
        dann die alten Werte behalten, damit die Kameras nicht aussortiert werden."""
        new = {}
        for c in self.cams:
            cal = self.calib.get(str(c.index))
            if not cal or c.frame is None:
                continue
            with c.lock:
                img = c.frame.copy()
            try:
                new[str(c.index)] = round(calib_fit(img, cal["H"]), 2)
            except Exception:
                pass
        all_bad = len(new) >= 2 and all(f < self.GOOD_FIT for f in new.values())
        were_good = any((self.calib[k].get("fit") or 0) >= self.GOOD_FIT for k in new)
        self.dark = bool(all_bad and were_good)
        if self.dark:
            print("Alle Kameras sehen das Board schlecht: Licht aus? Gitterwerte bleiben.")
            return
        for k, f in new.items():
            self.calib[k]["fit"] = f

    DARK_RECHECK_S = 60   # "dunkel" hoechstens einmal je Minute neu pruefen

    def recheck_dark(self, sofort=False):
        """'dunkel' wird beim Start festgestellt. Startete das Board bei ausgeschaltetem Licht, blieb der Wert
        haengen, obwohl das Licht laengst an ist. Sehen jetzt alle Kameras ein helles Bild, Gitter neu pruefen
        (setzt 'dunkel' zurueck und holt die beim Start uebersprungene Gitterpruefung nach)."""
        if not getattr(self, "dark", False) or (not sofort and time.time() - getattr(self, "_dark_check_t", 0) < self.DARK_RECHECK_S):
            return
        self._dark_check_t = time.time()
        hell = []
        for c in self.cams:
            if c.frame is None:
                continue
            with c.lock:
                hell.append(self._bright(c.frame))
        if hell and all(hell):
            self.check_fits()
            if not self.dark:
                print("Board wieder hell: 'dunkel' zurueckgesetzt, Gitter neu geprueft.")

    DIFF_LO = 10              # niedrigere Schwelle fuer den duennen, glaenzenden Schaft (12 bei Kontrast 40)
    AGREE_MM = 15              # so nah muessen sich zwei Kameras bei der Spitze sein
    TIP_ALONG = 3.0            # Spitze laengs der Pfeilachse 3-mal ungenauer als quer (1 = einfaches Mittel wie frueher)
    TIP_PERP_GAIN = 0.5        # gelernten seitlichen Versatz der Pfeilachse je Kamera zur Haelfte zuruecknehmen (0 = aus)
    TIP_NOISE_K = 3.0          # Lauf zur Spitze: Schwelle = max(DIFF_LO, 3 x Bildrauschen der Kamera). Mit festen 10
                               # lag sie bei einer unruhigeren Kamera im Rauschen (Spitzen bis 30 mm daneben)
    CONTACT_FILTER = True      # nur Aenderungen behalten, die das Board beruehren (Pfeil steckt immer im Board)
    CONTACT_R_MM = 235         # Board-Scheibe fuer den Kontakt-Test
    CONTACT_DILATE = 15        # px Spielraum um die Scheibe
    CONTACT_LOCATE = False     # Kontakt-Filter auch bei der Spitzensuche (sonst nur fuer 'ist da was?')
    FALLBACK = True            # verschluckte Pfeile: Kamera mit laengstem Run nehmen, als unsicher markieren

    def geo(self, index, shape):
        c = self.calib.get(str(index))
        if not c:
            return None
        key = (str(index), tuple(shape))
        cache = getattr(self, "_geo_cache", {})
        hit = cache.get(key)
        if hit is None or hit[0] is not c:
            hit = (c, cam_geometry(c["H"], (shape[1], shape[0])))
            cache[key] = hit
            self._geo_cache = cache
        return hit[1]

    def _dart_roi(self, index, geo, shape):
        key = (str(index), tuple(shape))
        cache = getattr(self, "_roi_cache", {})
        hit = cache.get(key)
        if hit is None or hit[0] is not geo:
            hit = (geo, dart_roi(geo, shape))
            cache[key] = hit
            self._roi_cache = cache
        return hit[1]

    def _changed_lo(self, a, b, idx=None):
        sa, sb = a[::8, ::8], b[::8, ::8]
        off = int(np.median(sa)) - int(np.median(sb))
        if abs(off) > 6:
            b = cv2.add(b, off) if off > 0 else cv2.subtract(b, -off)
        d = cv2.absdiff(a, b)
        _, m = cv2.threshold(d, self.DIFF_LO, 255, cv2.THRESH_BINARY)
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
        return self._contact(m, idx)

    def board_disc(self, index, shape):
        """Maske der Board-Scheibe (r <= CONTACT_R_MM) im Kamerabild, etwas vergroessert."""
        c = self.calib.get(str(index))
        if not c or "H" not in c:
            return None
        cache = getattr(self, "_disc_cache", {})
        key = (str(index), tuple(shape[:2]), self.CONTACT_R_MM, self.CONTACT_DILATE)
        hit = cache.get(key)
        if hit is not None and hit[0] is c:
            return hit[1]
        m = None
        try:
            Hinv = np.linalg.inv(np.array(c["H"], np.float64))
            circ = np.array([[board_point(self.CONTACT_R_MM, a) for a in range(0, 360, 3)]], np.float64)
            pts = cv2.perspectiveTransform(circ, Hinv)[0]
            if np.all(np.isfinite(pts)):
                m = np.zeros(shape[:2], np.uint8)
                cv2.fillPoly(m, [pts.astype(np.int32)], 255)
                k = 2 * int(self.CONTACT_DILATE) + 1
                m = cv2.dilate(m, np.ones((k, k), np.uint8))
                if cv2.countNonZero(m) < 0.02 * m.size:
                    m = None
        except Exception:
            m = None
        cache[key] = (c, m)
        self._disc_cache = cache
        return m

    def _contact(self, m, idx):
        """Nur zusammenhaengende Aenderungen behalten, die die Board-Scheibe beruehren.
        Licht oder Bewegung im Zimmer/Spalt hat keinen Kontakt zum Board, ein Pfeil schon."""
        if idx is None or not self.CONTACT_FILTER or not cv2.countNonZero(m):
            return m
        disc = self.board_disc(idx, m.shape)
        if disc is None:
            return m
        # Nur im Rechteck um die veraenderten Pixel rechnen (ein Pfeil belegt einen Bruchteil des Bildes)
        x, y, w, h = cv2.boundingRect(m)
        ms, ds = m[y:y + h, x:x + w], disc[y:y + h, x:x + w]
        n, lab = cv2.connectedComponents(ms, connectivity=8)
        if n <= 1:
            return m
        keep = np.unique(lab[cv2.bitwise_and(ds, ms) > 0])
        keep = keep[keep > 0]
        out = np.zeros_like(m)
        if not len(keep):
            return out
        lut = np.zeros(n, np.uint8)  # Nachschlagetabelle je Teil statt np.isin ueber das ganze Bild
        lut[keep] = 255
        out[y:y + h, x:x + w] = lut[lab]
        return out

    def locate(self, grays, masks, cams, ref=None):
        """Wo steckt der neue Pfeil? Jede Kamera liefert die Pfeilachse. Auf dem Board werden diese
        Achsen zu Linien, die sich in der Spitze schneiden. Zusaetzlich die Spitze direkt entlang der Achse."""
        ref = ref if ref is not None else self.ref
        raw, lines, tips = [], [], []
        # Die Pfeilachse jeder Kamera nebeneinander suchen (eigene Threads); zusammengefuehrt wird danach in
        # fester Reihenfolge, das Ergebnis ist dasselbe wie nacheinander
        axes = dict(zip(cams, _parallel([lambda i=i: self._cam_axis(i, grays, masks, ref) for i in cams])))
        for i in cams:
            H, ax = axes.get(i) or (None, None)
            if H is None or not ax:
                continue
            tip_b = to_board(H, ax["tip"])
            P1 = to_board(H, ax["cen"])
            P2 = to_board(H, (ax["cen"][0] + ax["dir"][0] * 80, ax["cen"][1] + ax["dir"][1] * 80))
            entry = {"cam": i, "tip": ax["tip"], "board": tip_b, "cen": ax["cen"], "dir": ax["dir"]}
            if P1 is not None and P2 is not None and math.dist(P1, P2) > 1e-3:
                lines.append((P1, (P2[0] - P1[0], P2[1] - P1[1])))
                entry["line"] = [P1, P2]
            raw.append(entry)
            tips.append(tip_b)
        return self._fuse(grays, raw, lines, tips)

    def _cam_axis(self, i, grays, masks, ref):
        """Pfeilachse in einer Kamera: (H, Achse) oder (None, None)."""
        if True:
            H = self.H(i)
            if H is None or i not in masks:
                return None, None
            g = grays[i]
            geo = self.geo(i, g.shape)
            fb = self.tip_dir(i)
            if isinstance(fb, str):
                fb = {"up": (0, -1), "left": (-1, 0), "right": (1, 0)}.get(fb, (0, 1))
            mask_i = masks[i]
            lo = self._lo_color[i] if getattr(self, "_lo_color", None) and i in self._lo_color else (self._changed_lo(g, ref[i], i if self.CONTACT_LOCATE else None) if i in ref else masks[i])
            if geo:  # nur dort suchen, wo ein Pfeil im Board liegen kann
                roi = self._dart_roi(i, geo, g.shape)
                if cv2.countNonZero(cv2.bitwise_and(mask_i, roi)) >= 12:
                    mask_i, lo = cv2.bitwise_and(mask_i, roi), cv2.bitwise_and(lo, roi)
            m = cv2.moments(mask_i, True)
            if m["m00"] <= 0:
                return None, None
            c0 = (m["m10"] / m["m00"], m["m01"] / m["m00"])
            d = dart_dir(geo, H, c0) if geo else None
            if d is None:
                d = np.array(fb, np.float64) / (np.linalg.norm(fb) or 1.0)
            return H, dart_axis(mask_i, lo, d)

    # ---------- Selbstlernen der Spitzen-Genauigkeit (ohne Korrekturen der Spieler)
    # Sehen drei Kameras denselben Pfeil, schneiden sich die Achsen von zweien in der Spitze. Daran laesst sich die
    # dritte messen: wie weit ihre Spitze LAENGS ihrer Achse daneben liegt (Ueberlauf in den Schatten, je Kamera und
    # Licht verschieden) und wie stark sie laengs und quer streut. Aus den letzten Wuerfen ergibt sich so fuer jedes
    # Setup von selbst, um wie viel jede Kamera zurueckgenommen wird und wie stark "laengs" gegenueber "quer" zaehlt.
    TIP_LEARN_PATH = os.path.join(BASE, "spitzen_lernen.json")
    TIP_LEARN_KEEP = 450       # so viele Messungen merken (3 je Wurf = die letzten ~150 Wuerfe)
    TIP_LEARN_MIN = 15         # ab so vielen Messungen je Kamera wird der Ueberlauf benutzt

    TIP_SIG_PX = 40            # wandert die Board-Mitte im Bild einer Kamera weiter, ist es eine andere Kamera/Position

    def _tip_learn_load(self):
        if getattr(self, "_tip_samples", None) is None:
            self._tip_sig = {}
            try:
                data = json_sicher_laden(self.TIP_LEARN_PATH, [])
                if isinstance(data, dict):   # neu: mit Kennung, welche Kamera wo hinschaute
                    self._tip_sig = {str(k): v for k, v in (data.get("sig") or {}).items()}
                    data = data.get("samples") or []
                self._tip_samples = [tuple(x) for x in data][-self.TIP_LEARN_KEEP:]
            except Exception:
                self._tip_samples = []
            self._tip_fit = None
        return self._tip_samples

    def _tip_check_cams(self):
        """Gelerntes gehoert zu einer Kamera an ihrem Platz. Unter Windows koennen sich die Kamera-Nummern nach einem
        Neustart vertauschen (gleiche Kameras, gleiche Seriennummer), und eine Kamera kann umgebaut werden. Dann
        passt der gelernte Ueberlauf nicht mehr: erkennbar daran, dass die Board-Mitte im Bild dieser Nummer ganz
        woanders liegt. Dann wird fuer diese Kamera neu gelernt (bis dahin gilt der feste Wert).
        Gemessen werden Punkte am Doppelring bei 20, 6, 3 und 11: die Mitte allein taugt nicht, weil alle Kameras
        auf die Mitte zielen und sie bei jeder ungefaehr an derselben Bildstelle sehen."""
        s = self._tip_learn_load()
        sig = self.__dict__.setdefault("_tip_sig", {})
        changed = False
        ring = np.array([[board_point(R_DOUT, a) for a in (0.0, 90.0, 180.0, 270.0)]], np.float64)
        for k, c in (self.calib or {}).items():
            try:
                pts = cv2.perspectiveTransform(ring, np.linalg.inv(np.array(c["H"], np.float64)))[0]
            except Exception:
                continue
            cen = [round(float(v), 1) for v in pts.reshape(-1)]
            old = sig.get(str(k))
            if old is not None and len(old) != len(cen):
                old = None   # alte Kennung (nur Mitte): neu merken, Gelerntes behalten
            dist = (lambda a, b: max(math.dist(a[j:j + 2], b[j:j + 2]) for j in range(0, len(a), 2)))
            if old is not None and dist(old, cen) > self.TIP_SIG_PX:
                s[:] = [x for x in s if str(x[0]) != str(k)]
                self._tip_fit = None
                self.__dict__.setdefault("_diag", {})["spitze_neu_gelernt"] = str(k)
            if old is None or dist(old, cen) > 2:
                sig[str(k)] = cen
                changed = True
        return changed

    def _tip_learn_save(self):
        try:
            json_sicher_speichern(self.TIP_LEARN_PATH, {"v": 2, "sig": getattr(self, "_tip_sig", {}), "samples": self._tip_samples})
        except Exception as e:
            print("Spitzen lernen speichern:", e)

    def _tip_learn_add(self, geo):
        """Messungen eines Wurfs merken (nur wenn genau drei Kameras ihn sauber gesehen haben)."""
        if len(geo) != 3 or getattr(self, "_tip_learn_off", False):
            return
        s = self._tip_learn_load()
        for i in range(3):
            (_, u1, n1, t1), (_, u2, n2, t2) = [geo[j] for j in range(3) if j != i]
            if abs(u1[0] * u2[1] - u1[1] * u2[0]) < 0.35:   # fast parallele Achsen: Schnittpunkt zu ungenau
                continue
            X = np.linalg.solve(np.array([n1, n2]), np.array([n1 @ t1, n2 @ t2]))
            cam, u, nrm, t = geo[i]
            al, ac = float((t - X) @ u), float((t - X) @ nrm)
            if abs(al) < 15 and abs(ac) < 15:
                s.append((int(cam), round(al, 2), round(ac, 2)))
        del s[:-self.TIP_LEARN_KEEP]
        self._tip_new = getattr(self, "_tip_new", 0) + 1
        if self._tip_new >= 20:        # alle 20 Wuerfe neu auswerten und sichern
            self._tip_new, self._tip_fit = 0, None
            self._tip_learn_save()

    def _tip_perp(self):
        """Seitlicher Versatz der Pfeilachse je Kamera (Median quer zur Achse aus den Lernmessungen, mm, mal TIP_PERP_GAIN).
        Bench 18.11. (Replay 915 + 200 Rohbild-Wuerfe): Gain 0.5 -> +4 netto, 1 kaputt; Gain 1.0 -> +4, 3 kaputt."""
        p = getattr(self, "_tip_perp_fit", None)
        if p is None or getattr(self, "_tip_fit", None) is None:
            s = self._tip_learn_load()
            p = {}
            for cam in {x[0] for x in s}:
                v = [x[2] for x in s if x[0] == cam]
                if len(v) >= self.TIP_LEARN_MIN and self.TIP_PERP_GAIN:
                    p[cam] = float(np.clip(np.median(v), -3.0, 3.0)) * self.TIP_PERP_GAIN
            self._tip_perp_fit = p
        return p

    def _tip_model(self):
        """(Ueberlauf je Kamera in mm, Verhaeltnis laengs/quer). Ohne genug Daten: kein Ueberlauf, TIP_ALONG."""
        try:
            if self._tip_check_cams():
                self._tip_learn_save()
        except Exception:
            pass
        fit = getattr(self, "_tip_fit", None)
        if fit is None:
            s = self._tip_learn_load()
            bias = {}
            for cam in {x[0] for x in s}:
                v = [x[1] for x in s if x[0] == cam]
                if len(v) >= self.TIP_LEARN_MIN:
                    bias[cam] = float(np.clip(np.median(v), -6.0, 6.0))
            along = self.TIP_ALONG
            if bias:
                res = np.array([x[1] - bias[x[0]] for x in s if x[0] in bias])
                ac = np.array([x[2] for x in s if x[0] in bias])
                # 75-%-Werte statt der Mitte: laengs gibt es mehr Ausreisser (verdeckte Spitze), die sollen mitzaehlen
                along = float(np.clip(np.percentile(np.abs(res), 75) / max(float(np.percentile(np.abs(ac), 75)), 1e-6), 1.0, 4.0))
            fit = self._tip_fit = (bias, along)
            self.__dict__.setdefault("_diag", {})["spitze_gelernt"] = {"ueberlauf_mm": {k: round(v, 2) for k, v in bias.items()}, "laengs_quer": round(along, 2), "messungen": len(s)}
        return fit

    def _fuse(self, grays, raw, lines, tips):
        """Spitzen und Achsen der Kameras zu einem Punkt auf dem Board zusammenfuehren."""
        # Kameras, bei denen die Suche schon am Flight stehen blieb (Schaft nicht gefunden), sind unzuverlaessig
        min_run = 0.047 * (grays[next(iter(grays))].shape[1] if grays else 1280)
        for e in raw:
            e["run"] = round(math.dist(e["tip"], e["cen"]), 1)
            e["ok"] = e["run"] >= min_run and e["board"] is not None and math.hypot(*e["board"]) < 240
        good = [e for e in raw if e["ok"]]
        p = None
        # 1) Mehrere gute Kameras finden dieselbe Spitze: deren Mittel
        gt = [e["board"] for e in good]
        best = []
        for a in gt:
            cl = [b for b in gt if math.dist(a, b) < self.AGREE_MM]
            if len(cl) > len(best):
                best = cl
        if p is None and len(best) >= 2:
            p = (sum(b[0] for b in best) / len(best), sum(b[1] for b in best) / len(best))
            # Genauer als das einfache Mittel: Jede Kamera kennt die Spitze QUER zu ihrer Pfeilachse sehr genau (die
            # Achse liegt durch viele Pixel), LAENGS aber nur grob: der Lauf endet oft ein paar Pixel hinter der
            # Spitze im Schatten. Deshalb zaehlt die Laengsrichtung nur mit 1/TIP_ALONG^2. Gemessen an 197 Wuerfen
            # mit den Korrekturen der Spieler: 186 statt 182 richtig, kein unkorrigierter Wurf aendert sich
            # (die Fehler lagen alle < 1 mm neben einem Draht, z. B. T20 als 20).
            try:
                A, bb = np.zeros((2, 2)), np.zeros(2)
                members = [e for e in good if e.get("line") and any(e["board"] is b for b in best)]
                geo = []
                for e in members:
                    P1, P2 = np.array(e["line"][0], np.float64), np.array(e["line"][1], np.float64)
                    u = (P2 - P1) / np.linalg.norm(P2 - P1)
                    geo.append((e["cam"], u, np.array([-u[1], u[0]]), np.array(e["board"], np.float64)))
                self._tip_learn_add(geo)
                bias, along = self._tip_model()
                for cam, u, nrm, t in geo:
                    t = t - u * bias.get(cam, 0.0)   # gelernten Ueberlauf dieser Kamera zuruecknehmen
                    t = t - nrm * self._tip_perp().get(cam, 0.0)   # seitlichen Versatz der Achse zuruecknehmen
                    A += np.outer(nrm, nrm) + np.outer(u, u) / along ** 2
                    bb += nrm * (nrm @ t) + u * (u @ t) / along ** 2
                if len(members) >= 2 and self.TIP_ALONG > 1:
                    q = np.linalg.solve(A, bb)
                    if math.dist(q, p) < self.AGREE_MM:  # nie weit vom einfachen Mittel weg
                        p = (float(q[0]), float(q[1]))
            except Exception:
                pass
        # 1b) Kein Konsens, aber alle guten Kameras sehen die Spitze ausserhalb des Doppelrings: Miss. Der Schnitt
        # weit auseinanderliegender Achsen (Schritt 2) zog solche Pfeile sonst ins Board (Fall 20.11., Miss als 1).
        # Bench 25.11.: 2542 Wuerfe 18.-20.11., +2 richtig, 0 kaputt.
        if p is None and len(best) < 2 and good and all(math.hypot(*e["board"]) > R_DOUT for e in good):
            q = min((e["board"] for e in good), key=lambda b: math.hypot(*b))
            p = (float(q[0]), float(q[1]))
        # 2) Sonst: Schnitt der Pfeilachsen der guten Kameras
        if p is None:
            x, _ = intersect_lines([(e["line"][0], (e["line"][1][0] - e["line"][0][0], e["line"][1][1] - e["line"][0][1])) for e in good if e.get("line")])
            if x is not None and math.hypot(*x) < 240:
                p = (float(x[0]), float(x[1]))
        # 3) Nur eine Kamera hat den Schaft sauber verfolgt: deren Spitze
        if p is None and len(good) == 1:
            p = good[0]["board"]
        # 4) Notfall: alle Kameras wie bisher
        if p is None:
            x, _ = intersect_lines(lines)
            if x is not None and math.hypot(*x) < 240:
                p = (float(x[0]), float(x[1]))
            else:
                p = combine_points(tips)
        # 5) Verschluckter Pfeil: keine Kamera ist sich sicher, aber mindestens eine hat den Schaft ein Stueck verfolgt
        if p is None and self.FALLBACK:
            cand = [e for e in raw if e["run"] >= min_run and e["board"] is not None]
            if cand:
                fb_e = max(cand, key=lambda e: e["run"])
                p = (float(fb_e["board"][0]), float(fb_e["board"][1]))
                fb_e["fallback"] = True
        for e in raw:  # fuer das Testprotokoll: Ergebnis in jedes Kamerabild zurueckrechnen
            if p is not None:
                Hinv = np.linalg.inv(np.array(self.H(e["cam"]), np.float64))
                q = cv2.perspectiveTransform(np.array([[p]], np.float64), Hinv)[0][0]
                e["final"] = (float(q[0]), float(q[1]))
        return p, raw

    COLOR_DIFF = True          # Pfeilsuche mit Farb-Differenz (bunte/gelbe Pfeile)
    COLOR_OPEN = 2             # Oeffnen der Farb-Hauptmaske (2 haelt duenne Schaefte besser als 3)

    def tip_dir(self, index):
        d = self.tips.get(str(index), "auto")
        if d != "auto":
            return d
        c = self.calib.get(str(index))
        if not c:
            return "down"
        if "tipv" not in c:
            v = tip_direction(c["H"])
            c["tipv"] = list(v) if v else "down"
        return c["tipv"] if isinstance(c["tipv"], str) else tuple(c["tipv"])

    def match_calibrations(self):
        """Windows vergibt die Kamera-Nummern manchmal neu (anderer USB-Port, Neustart).
        Dann gehoert eine gespeicherte Kalibrierung zu einer anderen Nummer: passend zuordnen."""
        try:
            imgs = {}
            for c in self.cams:
                if c.frame is not None:
                    with c.lock:
                        imgs[c.index] = c.frame.copy()
            if not imgs or not self.calib:
                return
            fits = {i: calib_fit(img, self.H(i)) for i, img in imgs.items()}
            bad = [i for i, f in fits.items() if f < 0.5]
            if not bad:
                return
            pool = dict(self.calib)
            new = {k: v for k, v in self.calib.items() if not (k.isdigit() and int(k) in bad)}
            moved = []
            for i in bad:
                best, best_f = None, 0.6
                for k, cal in pool.items():
                    f = calib_fit(imgs[i], cal["H"])
                    if f > best_f:
                        best, best_f = k, f
                if best is None and str(i) in pool:
                    new[str(i)] = pool[str(i)]  # nichts Besseres: alte behalten, Nachjustieren versucht es
                elif best is not None:
                    new[str(i)] = dict(pool[best])
                    if best != str(i):
                        moved.append({"from": best, "to": i})
            self.calib = new
            save_calibration(self.calib)
            if moved:
                self.emit("recalibrated", cams=[{"cam": m["to"], "shift_px": 0, "from": m["from"]} for m in moved])
        except Exception as e:
            print("Kalibrierung zuordnen fehlgeschlagen:", e)

    def stale_cams(self):
        return [c.index for c in self.cams if getattr(c, "lost_since", None)]

    def H(self, index):
        c = self.calib.get(str(index))
        return np.array(c["H"], dtype=np.float32) if c else None

    # ---------- Hauptschleife
    def _loop(self):
        first = True
        t_los = time.time()   # Startzeiten ins Testprotokoll (03.12.2026: nach Updates brauchte der Start 30 s oder hing)
        leer = 0
        while self.running:
            grays = {}
            now = time.time()
            t_it = time.perf_counter()
            for c in self.cams:
                # eine ausgefallene Kamera darf die anderen nicht aufhalten: auf sie nicht warten
                g = (c.read(0.0 if getattr(c, "lost_since", None) else 0.5) if GRAB_THREADS else c.read()) if c.cap else None
                if g is not None:
                    if getattr(c, "lost_since", None):
                        # Kamera ist wieder da: ihr aktuelles Bild als Stand merken
                        c.lost_since = None
                        self.ref[c.index] = g.copy()
                        self.prev[c.index] = g.copy()
                        if not self.darts_on_board or c.index not in self.empty:
                            self.empty[c.index] = g.copy()
                        self.emit("status", **self.status())
                    grays[c.index] = g
                    continue
                # Selbstheilung: Kamera haengt oder wurde kurz abgesteckt -> neu verbinden
                if not getattr(c, "lost_since", None):
                    c.lost_since = now
                    c.retry_at = now + 2
                    self.emit("status", **self.status())
                elif now >= c.retry_at:
                    c.close()
                    c.open()
                    c.retry_at = now + 3
            if self.stale_cams():
                # fehlende Kamera nicht in die Erkennung mischen, die anderen arbeiten weiter
                for i in self.stale_cams():
                    grays.pop(i, None)
            if not grays:
                leer += 1
                time.sleep(0.2)
                continue
            if first:
                t1 = time.time()
                time.sleep(0.5)  # Belichtung einpendeln lassen
                for c in self.cams:
                    c.read()
                t2 = time.time()
                self.match_calibrations()
                t3 = time.time()
                self.check_fits()
                t4 = time.time()
                self.reset()
                t5 = time.time()
                self.emit("status", **self.status())
                first = False
                try:
                    write_testlog_line({"t": time.time(), "type": "kamera_start", "art": "erster_durchlauf",
                                        "bis_bilder_s": round(t1 - t_los, 2), "leer": leer, "einpendeln_s": round(t2 - t1, 2),
                                        "abgleich_s": round(t3 - t2, 2), "pruefen_s": round(t4 - t3, 2), "zuruecksetzen_s": round(t5 - t4, 2)}, lern=False)
                except Exception:
                    pass
                continue
            if self.paused and time.time() - getattr(self, "pause_since", 0) > 20:
                self._rebase()  # Sicherheitsnetz, falls das Licht nie zurueckschaltet
            if not self.paused:
                t_st = time.perf_counter()
                try:
                    self._step(grays)
                    self.step_fail = 0
                except Exception as e:  # Erkennung darf nie den Server stoppen
                    self.error = str(e)
                    self._step_failed(e)
                self.step_ms = 0.9 * getattr(self, "step_ms", 0.0) + 0.1 * (time.perf_counter() - t_st) * 1000.0
            self.loop_t = time.time()   # fuer den Waechter: die Erkennung dreht sich noch
            dt = (time.perf_counter() - t_it) * 1000.0  # Dauer eines Durchlaufs (Bilder holen + auswerten), geglaettet
            self.loop_ms = dt if getattr(self, "loop_ms", None) is None or dt > 400 else 0.9 * self.loop_ms + 0.1 * dt
            time.sleep(0.01)

    STEP_FAIL_RESET = 50       # so viele Fehler hintereinander: Board neu merken (Zustand wie nach "Zuruecksetzen")

    def _step_failed(self, e):
        """Waechter: Ein Fehler in der Auswertung wiederholte sich frueher bei jedem Bild, ohne dass es jemand merkte
        (keine Pfeile mehr, bis zum Neustart). Jetzt: ins Testprotokoll (mit Stelle im Code) und nach
        STEP_FAIL_RESET Fehlern in Folge den Zustand neu aufsetzen. Haelt es danach an, startet der Server die Kameras neu."""
        import traceback
        n = self.step_fail = getattr(self, "step_fail", 0) + 1
        self.step_fail_total = getattr(self, "step_fail_total", 0) + 1
        if n == 1 or n % 500 == 0:
            try:
                write_testlog_line({"t": time.time(), "type": "waechter", "was": "fehler_in_erkennung", "folge": n,
                                    "fehler": str(e)[:300], "stelle": traceback.format_exc(limit=6)[-1500:]}, lern=False)
            except Exception:
                pass
        if n == self.STEP_FAIL_RESET:
            try:
                self.reset()
                write_testlog_line({"t": time.time(), "type": "waechter", "was": "zurueckgesetzt", "folge": n}, lern=False)
            except Exception as e2:
                try:
                    write_testlog_line({"t": time.time(), "type": "waechter", "was": "zuruecksetzen_fehlgeschlagen",
                                        "fehler": str(e2)[:300]}, lern=False)
                except Exception:
                    pass

    def _changed(self, a, b, idx=None):
        # Licht hat sich insgesamt geaendert (LED-Ring heller, Sonne, Deckenlicht)?
        # Dann das alte Bild erst auf die neue Helligkeit umrechnen, damit nicht das ganze Board "neu" ist.
        sa, sb = a[::8, ::8], b[::8, ::8]
        off = int(np.median(sa)) - int(np.median(sb))
        if abs(off) > 6:  # kleines Flackern ignorieren, das faengt die Schwelle ab
            b = cv2.add(b, off) if off > 0 else cv2.subtract(b, -off)
        d = cv2.absdiff(a, b)
        _, m = cv2.threshold(d, self.DIFF_THRESHOLD, 255, cv2.THRESH_BINARY)
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        m = self._contact(m, idx)
        return m, cv2.countNonZero(m) / m.size

    def _scheibe_maske(self, index, shape):
        """Maske der eigentlichen Scheibe (r <= SCHEIBE_R_MM), ohne den Auflagering drumherum."""
        c = self.calib.get(str(index))
        if not c or "H" not in c:
            return None
        cache = self.__dict__.setdefault("_scheibe_cache", {})
        key = (str(index), tuple(shape[:2]), self.SCHEIBE_R_MM)
        hit = cache.get(key)
        if hit is not None and hit[0] is c:
            return hit[1]
        m = None
        try:
            Hinv = np.linalg.inv(np.array(c["H"], np.float64))
            pts = cv2.perspectiveTransform(np.array([[board_point(self.SCHEIBE_R_MM, a) for a in range(0, 360, 3)]], np.float64), Hinv)[0]
            if np.all(np.isfinite(pts)):
                m = np.zeros(shape[:2], np.uint8)
                cv2.fillPoly(m, [np.round(pts).astype(np.int32)], 255)
        except Exception:
            m = None
        cache[key] = (c, m)
        return m

    def _frac_scheibe(self, grays, refs):
        """Wie _frac_vs, aber nur auf der Scheibe gezaehlt (Kameras ohne Kalibrierung: ganzes Bild)."""
        vals = []
        for i, g in grays.items():
            if i not in refs or i in self.moved:
                continue
            m, f = self._changed(g, refs[i], i)
            sm = self._scheibe_maske(i, g.shape)
            if sm is not None:
                f = cv2.countNonZero(cv2.bitwise_and(m, sm)) / m.size
            vals.append(f)
        vals.sort(reverse=True)
        if not vals:
            return 0.0
        return vals[1] if len(vals) >= 3 else vals[0]

    def scheibe_versatz(self, grays, refs):
        """Um wie viele Pixel hat sich die Scheibe gegenueber 'refs' verschoben/gedreht? Je Kamera der Median aus
        8 Stellen rundherum (r = SCHEIBE_R_MESS mm). Eine Drehung verschiebt jede Stelle quer, deshalb einzeln
        messen; das ganze Bild auf einmal saehe bei einer Drehung um die Mitte keine Verschiebung."""
        out = {}
        for i, g in grays.items():
            ref = refs.get(i)
            Hm = self.H(i)
            if ref is None or Hm is None or ref.shape != g.shape:
                continue
            try:
                Hinv = np.linalg.inv(Hm.astype(np.float64))
            except np.linalg.LinAlgError:
                continue
            pts = cv2.perspectiveTransform(np.array([[board_point(self.SCHEIBE_R_MESS, a) for a in range(0, 360, 45)]], np.float64), Hinv)[0]
            h, w = g.shape[:2]
            hw = 32
            win = cv2.createHanningWindow((2 * hw, 2 * hw), cv2.CV_32F)
            vals = []
            for x, y in pts:
                x, y = int(round(x)), int(round(y))
                if x - hw < 0 or y - hw < 0 or x + hw > w or y + hw > h:
                    continue
                a = ref[y - hw:y + hw, x - hw:x + hw].astype(np.float32)
                b = g[y - hw:y + hw, x - hw:x + hw].astype(np.float32)
                (dx, dy), _ = cv2.phaseCorrelate(a, b, win)
                vals.append(math.hypot(dx, dy))
            if len(vals) >= 4:
                out[i] = round(float(np.median(vals)), 2)
        return out

    def _scheibe_pruefen(self, grays):
        """Nach dem Ziehen (Board leer, ruhig): Scheibe mit der Lage beim letzten Zuruecksetzen vergleichen.
        Verrutscht in mindestens zwei Kameras -> Warnung (bleibt, bis neu kalibriert wird)."""
        ref = getattr(self, "_scheibe_ref", None)
        if not ref:
            self._scheibe_ref = {i: g.copy() for i, g in grays.items()}
            return
        v = self.scheibe_versatz(grays, ref)
        self.__dict__.setdefault("_diag", {})["scheibe_px"] = v
        bewegt = [i for i, px in v.items() if px >= self.SCHEIBE_PX]
        if len(bewegt) >= 2 and not getattr(self, "scheibe", None):
            self.scheibe = {"px": v, "t": time.time()}
            self.emit("scheibe", px=v)
            try:
                write_testlog_line({"t": time.time(), "type": "scheibe", "px": v})
            except Exception:
                pass

    def _frac_vs(self, grays, refs):
        """Wie stark weicht das Bild ab? Eine einzelne Kamera, die aus der Reihe tanzt
        (verrutscht, verschmutzt), darf das Ergebnis nicht kippen: bei 3 Kameras zaehlt die zweitgroesste."""
        vals = sorted((self._changed(g, refs[i], i)[1] for i, g in grays.items() if i in refs and i not in self.moved), reverse=True)
        if not vals:
            return 0.0
        return vals[1] if len(vals) >= 3 else vals[0]

    def _weggenommen(self, grays, masks, cams, leer=None, streng=False):
        """Wurde an den geaenderten Stellen etwas weggenommen (Pfeil gezogen) statt hinzugefuegt (neuer Pfeil)?
        Hinzugefuegt: dort sah das Board vorher aus wie leer und jetzt nicht mehr. Mehrheit der Kameras; im
        Zweifel weggenommen, damit Ziehen nie als Pfeil zaehlt.
        streng=True: nur "ja", wenn es dort jetzt klar wie das leere Board aussieht und vorher nicht (im Zweifel
        nein, damit kein echter Pfeil verloren geht). leer: Vergleichsbild statt self.empty."""
        leer = self.empty if leer is None else leer
        def abstand(a, b, sel):   # wie _changed: Helligkeit erst angleichen
            off = int(np.median(a[::8, ::8])) - int(np.median(b[::8, ::8]))
            if abs(off) > 6:
                b = cv2.add(b, off) if off > 0 else cv2.subtract(b, -off)
            return float(np.mean(cv2.absdiff(a, b)[sel]))
        ja = nein = 0
        for i in cams:
            m, e, r = masks.get(i), leer.get(i), self.ref.get(i)
            if m is None or e is None or r is None or i not in grays or e.shape != grays[i].shape:
                continue
            sel = m > 0
            if not sel.any():
                continue
            jetzt, vorher = abstand(grays[i], e, sel), abstand(r, e, sel)
            # Hinzugefuegt ist nur, was vorher klar wie das leere Board aussah und jetzt nicht mehr. Ueberlappen sich
            # Pfeile, ist es unklar, und unklar zaehlt als weggenommen (wie bisher: Ziehen).
            if streng:
                if jetzt < vorher * 0.5:
                    ja += 1
                else:
                    nein += 1
            elif vorher < jetzt * 0.7:
                nein += 1
            else:
                ja += 1
        return ja > nein if streng else ja >= nein

    def _heal_cam(self, index):
        """Eine Kamera wurde angestossen: Board in ihrem Bild neu suchen (im Hintergrund)."""
        def run():
            cam = next((c for c in self.cams if c.index == index), None)
            prev = self.H(index)
            if not cam or cam.frame is None or prev is None:
                return
            try:
                with cam.lock:
                    img = cam.frame.copy()
                pts, H, q = auto_calibrate(img, prev_H=prev)
                if q["inliers"] >= 17:
                    self.calib[str(index)] = {"points": pts, "H": H.tolist(), "auto": True, "quality": q}
                    save_calibration(self.calib)
                    self.emit("recalibrated", cams=[{"cam": index, "shift_px": -1}])
            except Exception as e:
                print("Nachjustieren fehlgeschlagen:", e)
        threading.Thread(target=run, daemon=True).start()

    def _finish_takeout(self, grays, partial=False, weg=None):
        if weg:
            self._weg = weg
        self._pfeile_vorher = self.darts_on_board   # fuers Mitschreiben: so viele waren es vor dem Ziehen
        self.ref = {i: g.copy() for i, g in grays.items()}
        for i in list(self.moved):  # angestossene Kamera: ab jetzt ist das ihr leeres Board
            if i in grays:
                self.empty[i] = grays[i].copy()
                self.clean[i] = grays[i].copy()
        self.moved.clear()
        if partial:  # ein Pfeil steckt noch oder Licht hat sich veraendert: neues "leer"
            self.empty = {i: g.copy() for i, g in grays.items()}
        else:
            # Das bisherige leere Board merken: Meldet "gezogen" zu frueh (Pfeile stecken noch, Hand haelt sie),
            # waere das neue "leer" ein Board mit Pfeilen. Siehe Schutz "Scheinpfeil nach dem Ziehen" in _step.
            object.__setattr__(self, "_clean_vor_ziehen", (time.time(), self.clean))
            self.clean = {i: g.copy() for i, g in grays.items()}
        self.darts_on_board = 0
        self._fresh = bool(partial)   # teilweise gezogen: es koennen noch Pfeile stecken (siehe Schutz bei "Hand")
        self.taking_out = False
        ev = self.emit("takeout", partial=partial)
        try:
            self._scheibe_pruefen(grays)
        except Exception:
            pass
        if not partial and self.round_photo:
            self.take_round_photo()
        try:
            write_testlog_line({"t": ev["t"], "id": ev["id"], "type": "takeout", "partial": partial})
        except Exception:
            pass

    def _dart_masks(self, grays, masks):
        """Masken fuer die Pfeilsuche: aus der Farb-Differenz, sonst aus den Graubildern."""
        loc = None
        self._lo_color = None
        refb = getattr(self, "_ref_bgr", None) or {}
        if self.COLOR_DIFF and refb:
            try:
                cur, box = {}, {}
                for c in self.cams:
                    if c.frame is not None and c.index in masks:
                        b = self._aenderung_box(masks[c.index]) if self.COLOR_CROP else None
                        dq = self._hist_full(c.index) if self.stable >= self.FRAME_AVG else None
                        if b is not None:      # nur der Ausschnitt um die Aenderung (Pfeil + Rand), nicht das ganze Bild
                            x0, y0, x1, y1 = b
                            if dq is not None:
                                fr = [f[y0:y1, x0:x1] for _, f in dq]
                                cur[c.index] = self._mean_u8(fr) if len(fr) > 1 else fr[0].copy()
                            else:
                                with c.lock:
                                    cur[c.index] = c.frame[y0:y1, x0:x1].copy()
                            box[c.index] = b
                        else:
                            cur[c.index] = self._avg_bgr(c) if self.stable >= self.FRAME_AVG else c.frame.copy()
                if all(i in cur and i in refb for i in masks):
                    weich = self.__dict__.setdefault("_weich_cache", {})

                    def one(i):  # je Kamera einmal die Differenz, fuer beide Masken; Kameras nebeneinander
                        if i in box:
                            x0, y0, x1, y1 = box[i]
                            r = refb[i]
                            if r.shape[:2] != masks[i].shape[:2]:
                                raise ValueError("Referenz passt nicht")
                            d = color_diff(cur[i], r[y0:y1, x0:x1])
                            # Rauschen wie bisher ueber das Bild messen, aber nur ausserhalb der Aenderung im Ausschnitt
                            ruhig = cv2.dilate(masks[i][y0:y1, x0:x1], np.ones((15, 15), np.uint8))[::4, ::4] == 0
                            werte = d[::4, ::4][ruhig]
                            thr = max(float(self.DIFF_LO), self.TIP_NOISE_K * float(np.percentile(werte, 90))) if werte.size > 200 else None
                            m1 = color_diff_mask(None, None, self.DIFF_THRESHOLD, self.COLOR_OPEN, d)
                            m2 = tip_diff_mask(None, None, self.DIFF_LO, self.TIP_NOISE_K, d, thr=thr)
                            full1, full2 = np.zeros(masks[i].shape[:2], np.uint8), np.zeros(masks[i].shape[:2], np.uint8)
                            full1[y0:y1, x0:x1], full2[y0:y1, x0:x1] = m1, m2
                            return full1, full2
                        if cur[i].shape != refb[i].shape:
                            raise ValueError("Referenz passt nicht")
                        # Das jetzige Bild ist meist die naechste Referenz: weichgezeichnet merken, dann muss es beim
                        # naechsten Pfeil nicht nochmal gerechnet werden (nur wenn es wirklich dasselbe Bild ist).
                        a_w = cv2.GaussianBlur(cur[i], (5, 5), 0)
                        hit = weich.get(i)
                        b_w = hit[1] if hit is not None and hit[0].shape == refb[i].shape and np.array_equal(hit[0], refb[i]) else None
                        weich[i] = (cur[i], a_w)
                        d = color_diff(cur[i], refb[i], a_w, b_w)
                        return (color_diff_mask(None, None, self.DIFF_THRESHOLD, self.COLOR_OPEN, d),
                                tip_diff_mask(None, None, self.DIFF_LO, self.TIP_NOISE_K, d))
                    ids = list(masks)
                    res = dict(zip(ids, _parallel([lambda i=i: one(i) for i in ids])))
                    loc = {i: res[i][0] for i in ids}
                    self._lo_color = {i: res[i][1] for i in ids}
            except Exception:
                loc = None
                self._lo_color = None
        if loc is None:  # Graubild-Masken nur rechnen, wenn die Farb-Differenz nicht geht (vorher immer, dann verworfen)
            loc = masks if self.CONTACT_LOCATE else {i: self._changed(grays[i], self.ref[i])[0] for i in masks}
        return loc

    COLOR_CROP = True          # Farbvergleich nur im Ausschnitt um die (grau gefundene) Aenderung statt im ganzen Bild
    CROP_RAND = 64             # so viele Pixel Rand um die Aenderung
    CROP_MAX = 0.45            # ist der Ausschnitt groesser als dieser Anteil des Bildes: ganzes Bild

    def _aenderung_box(self, mask):
        """(x0, y0, x1, y1) um die geaenderten Pixel plus Rand, oder None (nichts da / Ausschnitt zu gross)."""
        nz = cv2.findNonZero(mask)
        if nz is None or len(nz) < 30:
            return None
        x, y, w, h = cv2.boundingRect(nz)
        H, W = mask.shape[:2]
        r = self.CROP_RAND
        x0, y0, x1, y1 = max(0, x - r), max(0, y - r), min(W, x + w + r), min(H, y + h + r)
        if (x1 - x0) * (y1 - y0) > self.CROP_MAX * W * H:
            return None
        return x0, y0, x1, y1

    REF_LIGHT_TOL = 3          # weicht das gemerkte Board in der Helligkeit um mehr ab, gilt das Bild direkt vor dem Wurf
    DRIFT_EVERY = 15          # alle so viele ruhige Bilder pruefen, ob das Licht weggelaufen ist (0,5 s bei 30 Bildern/s)
    LIGHT_SHARE = 0.4         # liegt weniger als dieser Anteil der Aenderung entlang der Pfeilachse, ist es kein Pfeil
    LIGHT_HALF = 30            # halbe Breite (px) des Streifens um die Pfeilachse (Flight passt hinein)
    COLOR_LIGHT_SHARE = 0.1    # Farb-Aenderung so verstreut (echte Pfeile hier >= 0,17, gruenes Licht 0,01): im Graubild gegenpruefen; 0 = aus
    COLOR_LIGHT_GRAY = 0.7     # ... und so viel muss im Graubild entlang der Achse liegen, damit es doch ein Pfeil ist

    # Licht oder Hand? Zwei Pruefungen je Kamera, eine davon muss "Licht" sagen (gemessen mit dem echten LED-Ring
    # am Linux-Mini-PC, an/aus/gedimmt/kalt/gruen, gegen echte Bilder mit Hand am Board):
    # 1) Helligkeit gross-flaechig (weich, ~40 px) ausgleichen: bei Licht bleibt fast nichts uebrig
    #    (Licht 0-0,04; Hand 0,07-0,14). Versagt bei farbigem Licht (rote Felder werden unter Gruen dunkel).
    # 2) Neue Kanten: Draehte und Feldgrenzen bleiben bei jedem Licht an ihrem Platz, eine Hand bringt neue
    #    (Licht inkl. Gruen 0,0002-0,0014; Hand 0,004-0,008). Versagt im Dunkeln (Rauschen macht Kanten), dort
    #    greift aber 1).
    # War das alte Bild dunkel (Ring aus), wird gegen das letzte helle verglichen: im dunklen Bild ist nichts zu sehen.
    RELIGHT_RES = 0.05
    RELIGHT_EDGES = 0.003  # live gemessen: Licht bis 0,0022 (mit gezaehltem Pfeil), Hand 0,004-0,008
    RELIGHT_STEP, RELIGHT_SIG = 4, 10
    DARK_LEVEL = 35        # Median-Helligkeit, unter der ein Bild als dunkel gilt (Ring aus: ~10 % von hell)

    @staticmethod
    def _bright(img):
        return img is not None and float(np.median(img[::16, ::16])) >= Detector.DARK_LEVEL

    def _relight_res(self, now, base):
        s = self.RELIGHT_STEP
        a = cv2.resize(now, None, fx=1 / s, fy=1 / s, interpolation=cv2.INTER_AREA).astype(np.float32)
        b = cv2.resize(base, None, fx=1 / s, fy=1 / s, interpolation=cv2.INTER_AREA).astype(np.float32)
        gain = (cv2.GaussianBlur(a, (0, 0), self.RELIGHT_SIG) + 4) / (cv2.GaussianBlur(b, (0, 0), self.RELIGHT_SIG) + 4)
        return float((np.abs(a - np.clip(b * gain, 0, 255)) > self.DIFF_THRESHOLD).mean())

    def _licht_leer(self, grays):
        """Pfeile stecken, das Bild hat sich stark veraendert und sieht nach Licht aus. Sind die Pfeile aber weg?
        Nur dort pruefen, wo die Pfeile waren (gemerktes Board gegen leeres Board, beide im alten Licht): Sieht es
        dort nach dem Lichtausgleich klar aus wie das leere Board statt wie das Board mit Pfeilen, wurde gezogen
        (vielleicht dazu noch Licht). Mindestens zwei Kameras muessen das so sehen. Ueber das ganze Bild verglichen
        geht das nicht: die Pfeile sind nur rund 1 % davon, der Lichtwechsel ueberdeckt sie.
        Fall 24.11.2026 16:46:41: schnell gezogen, als "Licht" gewertet, danach hing die Erkennung im Zieh-Modus."""
        ja = nein = 0
        for i, g in grays.items():
            r, e = self.ref.get(i), self.empty.get(i)
            if r is None or e is None or r.shape != g.shape or e.shape != g.shape or i in self.moved:
                continue
            sel = self._changed(r, e, i)[0] > 0
            if sel.sum() < self.MIN_DART * sel.size:
                continue
            d_ref = float(np.mean(cv2.absdiff(g, self._relit(r, g))[sel]))
            d_leer = float(np.mean(cv2.absdiff(g, self._relit(e, g))[sel]))
            if d_leer < d_ref * 0.6:
                ja += 1
            else:
                nein += 1
        return ja >= 2 and ja > nein

    @staticmethod
    def _edges(g):
        a = cv2.resize(g, None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA).astype(np.float32)
        n = np.clip(a / (cv2.GaussianBlur(a, (0, 0), 12) + 6) * 110, 0, 255).astype(np.uint8)   # lokaler Kontrast
        return cv2.Canny(n, 60, 140)

    def _new_edges(self, now, base):
        near = cv2.dilate(self._edges(base), np.ones((7, 7), np.uint8)) > 0
        return float(((self._edges(now) > 0) & ~near).mean())

    def _relit(self, base, now):
        """Bild 'base' (altes Licht) auf das neue Licht umrechnen: gross-flaechige Helligkeit von 'now'."""
        s = self.RELIGHT_STEP
        a = cv2.resize(now, None, fx=1 / s, fy=1 / s, interpolation=cv2.INTER_AREA).astype(np.float32)
        b = cv2.resize(base, None, fx=1 / s, fy=1 / s, interpolation=cv2.INTER_AREA).astype(np.float32)
        gain = (cv2.GaussianBlur(a, (0, 0), self.RELIGHT_SIG) + 4) / (cv2.GaussianBlur(b, (0, 0), self.RELIGHT_SIG) + 4)
        gain = cv2.resize(gain, (base.shape[1], base.shape[0]), interpolation=cv2.INTER_LINEAR)
        return np.clip(base.astype(np.float32) * gain, 0, 255).astype(np.uint8)

    def _relight_all(self, grays):
        """Ist die grosse Aenderung nur Licht? Muss in JEDER Kamera (mindestens zwei) so aussehen."""
        lit = getattr(self, "_lit", None) or {}
        ok = 0
        dg = self.__dict__.setdefault("_diag", {})
        for i, g in grays.items():
            ref = self.ref.get(i)
            if ref is None or ref.shape != g.shape:
                continue
            # Vergleichsbilder: das letzte Bild, das letzte helle (falls es dunkel war) und das leere Board (nach
            # farbigem Licht wieder weiss: dem gruenen Bild fehlten Kanten, dem leeren Board nicht)
            bases = [ref, (lit.get("ref") or {}).get(i), self.empty.get(i)]
            bases = [b for b in bases if b is not None and b.shape == g.shape and self._bright(b)] or [ref]
            light = False
            for k, base in enumerate(bases):
                res = self._relight_res(g, base)
                dg[f"licht_rest_{i}_{k}"] = round(res, 4)
                if res <= self.RELIGHT_RES:
                    light = True
                    break
                e = self._new_edges(g, base)
                dg[f"licht_kanten_{i}_{k}"] = round(e, 4)
                if e <= self.RELIGHT_EDGES:
                    light = True
                    break
            if not light:
                return False
            ok += 1
        return ok >= 2


    def _looks_like_light(self, grays, masks, cams):
        """Sieht die Aenderung nach Licht statt nach Pfeil aus? Ein Pfeil ist EIN laenglicher Gegenstand: fast
        alle veraenderten Pixel liegen im Streifen um seine Achse (gemessen: im Mittel 96 %). Bei einem
        Lichtwechsel sind es verstreute Stellen (gemessen: 18 %). Es zaehlt die mittlere der Kameras."""
        try:
            loc = self._dart_masks(grays, masks)
            _, raw = self.locate(grays, loc, [k for k in cams if self.trusted(k)] or cams)
            shares = self._dart_shares(grays, loc, raw, cams)
            return bool(shares) and shares[len(shares) // 2] < self.LIGHT_SHARE
        except Exception:
            return False

    def _dart_shares(self, grays, loc, raw, cams):
        """Je Kamera: welcher Anteil der veraenderten Pixel liegt im Streifen um die gefundene Pfeilachse?
        Aufsteigend sortiert, Kameras ohne erkennbaren Pfeil zaehlen 0."""
        shares = []
        for e in raw:
            i = e["cam"]
            geo = self.geo(i, grays[i].shape)
            m = cv2.bitwise_and(loc[i], self._dart_roi(i, geo, grays[i].shape)) if geo else loc[i]
            nz = cv2.findNonZero(m)
            if nz is None:
                shares.append(0.0)
                continue
            rel = nz.reshape(-1, 2).astype(np.float64) - np.array(e["cen"])
            d = np.array(e["dir"])
            along, side = rel @ d, rel @ np.array([-d[1], d[0]])
            length = float((np.array(e["tip"]) - np.array(e["cen"])) @ d)
            shares.append(float(((np.abs(side) < self.LIGHT_HALF) & (along > -90) & (along < length + 12)).mean()))
        shares += [0.0] * (len(cams) - len(shares))  # Kamera ohne erkennbaren Pfeil
        shares.sort()
        self.__dict__.setdefault("_diag", {})["pfeil_anteil"] = [round(s, 2) for s in shares]
        return shares

    def _color_light_check(self, grays, masks, loc, p, raw, cams):
        """Farbiges Licht (LED-Ring, WLED-Effekt) aendert die Farben ueberall ein wenig, das Graubild kaum. Es
        faellt deshalb nicht als grosse Bewegung auf, und die Farb-Differenz meldet einen 'Pfeil'. Erkennbar daran,
        dass fast nichts von der Farbaenderung um die gefundene Achse liegt. Dann nicht wegwerfen, sondern im
        Graubild gegenpruefen: Ein echter Pfeil ist dort ein laenglicher Gegenstand, farbiges Licht nicht.
        Rueckgabe: (p, raw) zum Weiterverwenden oder None = war Licht."""
        sh = self._dart_shares(grays, loc, raw, cams)
        if not sh or sh[len(sh) // 2] >= self.COLOR_LIGHT_SHARE:
            return p, raw
        lo, self._lo_color = self._lo_color, None
        try:
            p2, raw2 = self.locate(grays, masks, [k for k in cams if self.trusted(k)] or cams)
        finally:
            self._lo_color = lo
        sh2 = self._dart_shares(grays, masks, raw2, cams) if p2 is not None else []
        dg = self.__dict__.setdefault("_diag", {})
        # strenger als beim normalen Licht-Check: die Farbe hat schon "verstreut" gesagt. Echte Pfeile liegen im
        # Graubild hier bei 0,9-1,0, gruenes Licht bei 0,2-0,5. Bei zwei Kameras zaehlt die schlechtere.
        if p2 is None or not sh2 or sh2[(len(sh2) - 1) // 2] < self.COLOR_LIGHT_GRAY:
            dg["farblicht"] = dg.get("farblicht", 0) + 1
            return None
        dg["farbe_verworfen_grau_benutzt"] = dg.get("farbe_verworfen_grau_benutzt", 0) + 1
        return p2, raw2

    def _step(self, grays):
        now = time.time()
        if self.FRAME_AVG > 1:  # letzte Bilder merken (nur Verweise, keine Kopien)
            h = self.__dict__.setdefault("_hist", {})
            for c in self.cams:
                if c.frame is not None and c.index in grays:
                    h.setdefault(c.index, collections.deque(maxlen=self.FRAME_AVG)).append((grays[c.index], c.frame))
        # 1) Bewegt sich gerade etwas? (Vergleich mit dem letzten Bild)
        moving = False
        for i, g in grays.items():
            p = self.prev.get(i)
            if p is None:
                continue
            f = self._changed(g, p, i)[1]
            dg = self.__dict__.setdefault("_diag", {"bewegung": {}, "bewegung_max": {}, "hell": {}, "anteile": {}})
            dg["bewegung"][i] = round(f, 5)
            dg["bewegung_max"][i] = round(max(f, dg["bewegung_max"].get(i, 0.0) * 0.98), 5)  # klingt in ~3 s ab
            dg["hell"][i] = int(np.median(g[::16, ::16]))
            if f > self.MIN_DART / 2:
                moving = True
                self.busy_peak = max(self.busy_peak, f)
                pk = self.__dict__.setdefault("_peaks", {})  # groesste Bewegung je Kamera seit der letzten Ruhe
                pk[i] = max(pk.get(i, 0.0), f)
        self.prev = {i: g.copy() for i, g in grays.items()}
        idle = IDLE_AFTER > 0 and not moving and not self.busy and not self.taking_out and now - self.last_motion > IDLE_AFTER
        if idle != getattr(self, "idle", False):
            self.idle = idle
            for c in self.cams:
                c.idle = idle
        if (idle and IDLE_REFINE_EVERY > 0 and self.autofix and not self.darts_on_board and not self.paused
                and now - self.last_motion > IDLE_REFINE_QUIET
                and now - getattr(self, "_idle_refine_at", 0.0) > IDLE_REFINE_EVERY):
            self.idle_refine()
            return
        if moving:
            if not self.busy:  # Bewegung beginnt: das letzte ruhige Bild ist das Board direkt vor dem Wurf
                self._quiet_pre = getattr(self, "_quiet_live", None)
            self.stable = 0
            self.busy = True
            self.last_motion = now
            return
        self.stable += 1
        if not self.busy:  # nur Verweise merken, keine Kopien
            self._quiet_live = {c.index: (grays[c.index], c.frame) for c in self.cams if c.index in grays and c.frame is not None}

        # Zieh-Modus: wer langsam zieht, bekommt Zeit. Erst wenn eine Weile Ruhe ist
        # und keine Hand mehr im Bild, ist das Ziehen fertig.
        if self.taking_out:
            # Nur auf der Scheibe vergleichen: ein beim Ziehen verrutschter Auflagering soll das Ziehen nicht blockieren
            e_scheibe = self._frac_scheibe(grays, self.empty)
            self._mess = {"t_mess": now, "e_scheibe": round(e_scheibe, 5), "ruhe": self.stable, "ruhe_s": round(now - self.last_motion, 2)}
            if self.stable >= self.STABLE_FRAMES and e_scheibe < self.EMPTY_TOLERANCE:
                self._finish_takeout(grays, weg="zieh_modus_leer")
            elif now - self.last_motion > self.TAKEOUT_SETTLE and e_scheibe < self.MAX_DART:
                self._finish_takeout(grays, partial=True, weg="zieh_modus_ruhe")
            elif now - self.last_motion > self.TAKEOUT_STUCK and self.stable >= self.STABLE_FRAMES:
                # Sicherheitsnetz: lange Ruhe, aber das Bild passt nicht mehr zum leeren Board (Scheibe verdreht,
                # gemerktes leeres Board verbogen). Nicht ewig warten: Ziehen beenden, jetziges Bild gilt als leer.
                dg = self.__dict__.setdefault("_diag", {})
                dg["zieh_netz"] = dg.get("zieh_netz", 0) + 1
                self._finish_takeout(grays, partial=True, weg="zieh_modus_sicherheitsnetz")
            return

        if self.stable < self.STABLE_FRAMES or not self.busy:
            # Licht aendert sich langsam (Dimmer, Daemmerung, Sonne wandert): zwischen zwei Bildern ist das keine
            # "Bewegung", aber gegenueber dem gemerkten Board laeuft es auseinander. Ein Pfeil kommt nie ohne
            # Bewegung ins Bild, also ist eine Abweichung in voelliger Ruhe immer Licht: Board neu merken.
            # Sonst saehe der naechste Pfeil den ganzen Lichtunterschied als "grosse Aenderung" und ginge verloren.
            if not self.busy and self.stable >= self.DRIFT_EVERY and self.stable % self.DRIFT_EVERY == 0 and self.ref:
                if max((self._changed(g, self.ref[i], i)[1] for i, g in grays.items() if i in self.ref), default=0.0) > self.MIN_DART / 2:
                    avg = self._avg_grays(grays) if self.FRAME_AVG > 1 else grays
                    self.ref = {i: g.copy() for i, g in avg.items()}
                    if not self.darts_on_board:
                        self.empty = {i: g.copy() for i, g in avg.items()}
                        self.clean = {i: g.copy() for i, g in avg.items()}
                    dg = self.__dict__.setdefault("_diag", {})
                    dg["licht_nachgefuehrt"] = dg.get("licht_nachgefuehrt", 0) + 1
                    if now - getattr(self, "_drift_geschrieben", 0.0) > 30:
                        self._drift_geschrieben = now
                        self._mitschreiben(None, art="licht_nachgefuehrt", leer_neu=not self.darts_on_board)
            return
        self.busy = False
        hand = self.busy_peak > self.HAND_PEAK
        self.busy_peak = 0.0
        pk = sorted(self.__dict__.pop("_peaks", {}).values(), reverse=True)
        wide = pk[1] if len(pk) >= 2 else 0.0  # so viel hat sich in mindestens zwei Kameras zwischen zwei Bildern bewegt
        if self.FRAME_AVG > 1 and self.stable >= self.FRAME_AVG:
            grays = self._avg_grays(grays)  # die letzten Bilder sind alle ruhig: mitteln

        # Licht hat sich zwischen dem gemerkten Board und dem Wurf geaendert (eingeschaltet, Kamera regelt die
        # Belichtung noch nach): das gemerkte Board taugt nicht als Vergleich, das halbe Bild waere "veraendert"
        # und die Spitze laege irgendwo. Dann das letzte ruhige Bild direkt vor dem Wurf als Vergleich nehmen.
        qp, self._quiet_pre = getattr(self, "_quiet_pre", None), None
        if qp and self.ref and all(i in qp for i in grays):
            dev = max((abs(int(np.median(self.ref[i][::16, ::16])) - int(np.median(qp[i][0][::16, ::16]))) for i in grays if i in self.ref), default=0)
            if dev > self.REF_LIGHT_TOL:
                object.__setattr__(self, "ref", {i: qp[i][0].copy() for i in grays})  # ohne Farb-Schnappschuss des jetzigen Bildes
                object.__setattr__(self, "_ref_bgr", {i: qp[i][1].copy() for i in grays})
                if not self.darts_on_board:
                    self.empty = {i: qp[i][0].copy() for i in grays}
                    self.clean = {i: qp[i][0].copy() for i in grays}
                dg = self.__dict__.setdefault("_diag", {})
                dg["vergleich_vor_wurf"] = dg.get("vergleich_vor_wurf", 0) + 1
                self._mitschreiben(None, art="vergleich_vor_wurf", hell_abw=int(dev), leer_neu=not self.darts_on_board)

        # 2) Ruhe: was hat sich gegenueber der Referenz geaendert?
        masks, fracs = {}, {}
        for i, g in grays.items():
            if i in self.ref:
                masks[i], fracs[i] = self._changed(g, self.ref[i], i)
        if not fracs:
            return
        self.__dict__.setdefault("_diag", {})["anteile"] = {i: round(f, 5) for i, f in fracs.items()}
        big = [i for i, f in fracs.items() if f > self.MAX_DART]
        small = [i for i, f in fracs.items() if self.MIN_DART <= f <= self.MAX_DART]
        if len(fracs) >= 2 and len(big) == 1 and not small:
            # Nur eine Kamera sieht eine grosse Aenderung, die anderen gar nichts:
            # die Kamera wurde angestossen. Nicht als Pfeil oder Ziehen werten, sondern selbst nachjustieren.
            i = big[0]
            self.ref[i] = grays[i].copy()
            if self.darts_on_board:
                self.moved.add(i)
            else:
                self.empty[i] = grays[i].copy()
                self.clean[i] = grays[i].copy()
            self.emit("unsure", reason=f"Kamera {i} wurde bewegt, justiere nach", quiet=True)
            self._heal_cam(i)
            return
        # Licht wurde veraendert (gedimmt, Lampe an/aus): In mindestens zwei Kameras hat sich zwischen zwei
        # Bildern mehr bewegt, als ein Pfeil gross sein kann, und was uebrig bleibt, sieht nicht aus wie ein
        # Pfeil (verstreute Stellen statt eines laenglichen Gegenstands). Dann ist es weder Pfeil noch Ziehen:
        # nur das Board im neuen Licht merken. Ein von Hand gesteckter Pfeil bewegt auch viel, hinterlaesst
        # aber einen Pfeil und zaehlt deshalb weiter.
        # Ausnahme Ziehen: Stecken Pfeile und ist das Board danach naeher am leeren Board als vorher, hat eine
        # Hand Pfeile herausgezogen. Das sieht fuer die Form-Pruefung auch "nicht wie ein Pfeil" aus (bis zu drei
        # verschwundene Pfeile), ist aber Ziehen und wird unten so behandelt. Licht macht das Board nie leerer.
        e_now = self._frac_vs(grays, self.empty)
        e_ref = self._frac_vs(self.ref, self.empty)
        e_sauber = self._frac_vs(grays, self.clean) if self.clean else None
        self._mess = {"t_mess": now, "anteile": {str(i): round(f, 5) for i, f in fracs.items()}, "e_leer": round(e_now, 5),
                      "e_ref_leer": round(e_ref, 5), "breit": round(wide, 5), "hand": bool(hand),
                      "e_sauber": round(e_sauber, 5) if e_sauber is not None else None}
        # Alles raus, auch was beim teilweisen Ziehen stecken blieb: Nach "teilweise gezogen" gilt das Board MIT den
        # steckenden Pfeilen als leer (self.empty). Zieht man danach alles, fehlen gegenueber diesem "leer" Pfeile, und
        # das sah aus wie ein neuer Pfeil. Fall 02.12.2026 18:41:57: Wurf geschluckt, "teilweise gezogen" mit 2 Pfeilen
        # im Board, dann alle 3 Pfeile gezogen, gezaehlt wurde eine 18. Sieht das ganze Board jetzt aus wie das wirklich
        # leere Board (self.clean, wird beim teilweisen Ziehen nicht ueberschrieben), steckt kein Pfeil mehr: gezogen.
        # Mindestens zwei Kameras muessen verglichen sein (ohne Vergleich waere der Unterschied 0).
        n_sauber = sum(1 for i in grays if i in self.clean and i not in self.moved)
        if (self.darts_on_board and e_sauber is not None and n_sauber >= min(2, len(grays))
                and e_sauber < self.EMPTY_TOLERANCE <= e_now):
            dg = self.__dict__.setdefault("_diag", {})
            dg["alles_raus_sauber"] = dg.get("alles_raus_sauber", 0) + 1
            self._finish_takeout(grays, weg="wie_sauber")
            self.empty = {i: g.copy() for i, g in grays.items()}   # das alte "leer" hatte noch Pfeile
            return
        emptier = self.darts_on_board and (e_now < self.EMPTY_TOLERANCE or e_now < e_ref * 0.8)
        if small and not big and not emptier and wide > self.MAX_DART and self._looks_like_light(grays, masks, small):
            if self.darts_on_board and self._licht_leer(grays):
                self._finish_takeout(grays, weg="licht_aber_leer")   # wie unten: die Pfeile sind weg
                self.empty = {i: g.copy() for i, g in grays.items()}
                return
            self._weg = "licht_form"
            self.ref = {i: g.copy() for i, g in grays.items()}
            if not self.darts_on_board:
                self.empty = {i: g.copy() for i, g in grays.items()}
                self.clean = {i: g.copy() for i, g in grays.items()}
            self._light_event()
            return
        # Licht an/aus/Farbe, waehrend Pfeile stecken (LED-Ring, Deckenlampe): In mehreren Kameras aendert sich viel,
        # das sah bisher aus wie eine Hand ("Ziehen"). Siehe _relight_all.
        # (ab EINER Kamera mit grosser Aenderung: beim Dimmen sieht oft nur eine Kamera viel, die anderen wenig)
        if self.darts_on_board and big and len(fracs) >= 2 and e_now >= self.EMPTY_TOLERANCE and self._relight_all(grays):
            if self._licht_leer(grays):
                # Kein reines Licht: die Pfeile sind weg. Als gezogen werten und das leere Board im jetzigen Licht merken.
                self._finish_takeout(grays, weg="licht_aber_leer")
                self.empty = {i: g.copy() for i, g in grays.items()}
                return
            lit = self.__dict__.setdefault("_lit", {"ref": {}, "empty": {}, "clean": {}})
            for name in ("ref", "empty", "clean"):            # helle Fassung merken, bevor es dunkel wird
                for i, img in getattr(self, name).items():
                    if self._bright(img):
                        lit[name][i] = img
            for name in ("empty", "clean"):                   # leeres Board auf das neue Licht umrechnen
                store = getattr(self, name)
                for i in list(store):
                    if i in grays:
                        base = store[i] if self._bright(store[i]) else lit[name].get(i, store[i])
                        store[i] = self._relit(base, grays[i])
            self.ref = {i: g.copy() for i, g in grays.items()}
            self._weg = "licht_umgerechnet"
            self._light_event()
            return

        if self.darts_on_board:
            # Herausgefallen statt gezogen: Ein schwach geworfener Pfeil steckt ein paar Sekunden, sackt ab und faellt
            # heraus. War er der einzige Pfeil, ist das Board danach leer, und das galt bisher als "gezogen": die Aufnahme
            # endete nach einem Pfeil. Leer ohne Hand im Bild (oder so kurz nach dem Wurf, dass niemand an der Scheibe sein kann, und
            # ohne grosse Bewegung in zwei Kameras) ist ein Abpraller: der Pfeil zaehlt 0, die Aufnahme geht weiter.
            schnell = now - getattr(self, "_t_letzter_pfeil", 0.0) < self.FALL_SCHNELL and wide <= self.MAX_DART
            if e_now < self.EMPTY_TOLERANCE and small and not big and (not hand or schnell):
                p, _ = self.locate(self.ref, masks, [k for k in small if self.trusted(k)] or small, ref=grays)
                self.ref = {i: g.copy() for i, g in grays.items()}
                self.darts_on_board = 0                  # Board ist leer
                dg = self.__dict__.setdefault("_diag", {})
                dg["rausgefallen"] = dg.get("rausgefallen", 0) + 1
                self._weg = "rausgefallen"
                self.emit("bounceout", **({"x": round(p[0], 1), "y": round(p[1], 1)} if p else {}))
                return
            if e_now < self.EMPTY_TOLERANCE:          # alles raus, auf einen Schlag
                self._finish_takeout(grays, weg="auf_einen_schlag")
                return
            # Ein Pfeil ist weg, obwohl das Board als Ganzes kaum leerer wirkt: Sieht es an den geaenderten Stellen
            # jetzt klar aus wie das wirklich leere Board und vorher nicht, wurde etwas weggenommen, kein Pfeil kam
            # dazu (streng: im Zweifel nein, damit kein echter Pfeil verloren geht). Fall 02.12.2026 22:25:42: zwei
            # Pfeile gezaehlt, einer gezogen, gezaehlt wurde eine 8 an seiner Stelle. Der Anteil gegenueber "leer"
            # fiel nur auf 86 % (Grenze 80 %), weil der Pfeil nur in einer Kamera gross zu sehen war.
            weg_streng = bool(small) and not big and self._weggenommen(grays, masks, small, leer=self.clean or None, streng=True)
            # Abpraller: ein Pfeil ist ohne Hand im Bild verschwunden (rausgefallen). Zaehlt 0.
            if not hand and not big and small and (e_now < e_ref * 0.85 or weg_streng):
                # Der Pfeil fehlt jetzt: gleiche Suche, nur ist er im alten Bild (Referenz) zu sehen
                p, _ = self.locate(self.ref, masks, [k for k in small if self.trusted(k)] or small, ref=grays)
                self.ref = {i: g.copy() for i, g in grays.items()}
                self.darts_on_board = max(0, self.darts_on_board - 1)
                ev = {"x": round(p[0], 1), "y": round(p[1], 1)} if p else {}
                self.emit("bounceout", **ev)
                return
            # Board wird leerer, Hand im Bild oder schon 3 Pfeile drin: es wird gezogen.
            # "Schon 3 Pfeile drin" allein reicht nicht: Der Zaehler kann zu hoch sein (Ziehen als Licht gewertet,
            # Runde von Hand weitergeschaltet). Kommt dann etwas dazu, statt dass etwas fehlt, und hat sich nicht in
            # mindestens zwei Kameras mehr bewegt als ein Pfeil gross sein kann (Hand), ist das der naechste Pfeil.
            # Bisher wurde daraus "Ziehen" und 1,5 s spaeter "gezogen", und die Runde wechselte mitten im Werfen
            # (27.11.2026 19:50:42). "hand" taugt hier nicht: ein Pfeil nah an der Kamera springt genauso stark ins Bild.
            if big or e_now < e_ref * 0.8 or weg_streng or self.darts_on_board >= 3 and small and (wide > self.MAX_DART or self._weggenommen(grays, masks, small)):
                self._weg = "gross" if big else ("leerer" if e_now < e_ref * 0.8 else ("weggenommen" if weg_streng else "drei_drin"))
                self.taking_out = True
                self.last_motion = now
                vorher_bgr = getattr(self, "_ref_bgr", None)    # Board mit Pfeilen, bevor die Hand kam
                self.ref = {i: g.copy() for i, g in grays.items()}
                ev = self.emit("pulling")
                try:
                    write_testlog_line({"t": ev["t"], "id": ev["id"], "type": "pulling"})
                except Exception:
                    pass
                try:
                    self._hand_event(ev, vorher_bgr)
                except Exception as e:      # Lernbeispiel darf das Ziehen nie stoeren
                    print("Hand-Beispiel:", e)
                return
        if len(big) >= max(1, len(fracs) // 2 + 1):
            # Grosse Aenderung ohne Pfeile (z. B. Licht, jemand laeuft vorbei): neue Referenz
            self.ref = {i: g.copy() for i, g in grays.items()}
            if not self.darts_on_board:
                self.empty = {i: g.copy() for i, g in grays.items()}
                # auch das "wirklich leere" Board neu merken: sonst vergleicht die Pruefung "Pfeil nachtraeglich
                # gezogen" spaeter mit einem Bild im alten Licht und schluckt den naechsten Pfeil
                self.clean = {i: g.copy() for i, g in grays.items()}
            self.emit("unsure", reason="Grosse Aenderung im Bild")
            return
        if not small:
            return
        # Ein steckengebliebener Pfeil wurde nachtraeglich gezogen: das ist kein neuer Pfeil.
        # Nur pruefen, wenn sich das gemerkte Board vom leeren hoechstens um einen Pfeil unterscheidet; weicht es
        # staerker ab (anderes Licht), sagt der Vergleich nichts ueber einen steckengebliebenen Pfeil.
        f_ref_clean = self._frac_vs(self.ref, self.clean) if self.clean else 0.0
        if not self.darts_on_board and self.clean and self.MIN_DART <= f_ref_clean <= self.MAX_DART and self._frac_vs(grays, self.clean) < f_ref_clean * 0.8:
            self.ref = {i: g.copy() for i, g in grays.items()}
            self.empty = {i: g.copy() for i, g in grays.items()}
            self.emit("unsure", reason="Pfeil nachträglich gezogen", quiet=True)
            return

        # Scheinpfeil nach dem Ziehen: "gezogen" kam, waehrend die Pfeile noch steckten (Hand haelt sie still).
        # Das gemerkte Board zeigt dann noch Pfeile, und wenn sie wirklich herauskommen, saehe das aus wie ein neuer
        # Pfeil an derselben Stelle. Am 27.11., 01.12. und 02.12. sechsmal, z. B. 02.12.2026 18:25:37 (20 gezaehlt,
        # Board leer). Erkennbar: Kurz nach dem Ziehen, und an den geaenderten Stellen sieht es jetzt klar aus wie das
        # leere Board von VOR dem Ziehen. Dann ist das kein Pfeil, sondern der Rest vom Ziehen: Board neu merken.
        cv = getattr(self, "_clean_vor_ziehen", None)
        if (not self.darts_on_board and cv and cv[1] and time.time() - cv[0] < self.SCHEIN_NACH_ZIEHEN
                and self._weggenommen(grays, masks, small, leer=cv[1], streng=True)):
            self.ref = {i: g.copy() for i, g in grays.items()}
            self.empty = {i: g.copy() for i, g in grays.items()}
            self.clean = {i: g.copy() for i, g in grays.items()}
            self._clean_vor_ziehen = None
            dg = self.__dict__.setdefault("_diag", {})
            dg["schein_nach_ziehen"] = dg.get("schein_nach_ziehen", 0) + 1
            self.emit("unsure", reason="Pfeile erst jetzt ganz gezogen", quiet=True)
            return

        # Gleich nach Start/Zuruecksetzen mit Hand im Bild: Steckten beim Start noch Pfeile (App neu gestartet,
        # Kameras waren weg), galten sie als "leeres Board". Zieht man sie, sieht die Aenderung aus wie ein neuer
        # Pfeil an derselben Stelle. Geworfene Pfeile kommen ohne Hand: also nicht zaehlen, Board gilt jetzt als leer.
        if getattr(self, "_fresh", False) and hand and wide > self.MAX_DART and not self.darts_on_board:
            self.ref = {i: g.copy() for i, g in grays.items()}
            self.empty = {i: g.copy() for i, g in grays.items()}
            self.clean = {i: g.copy() for i, g in grays.items()}
            self._fresh = False
            self.emit("unsure", reason="Steckende Pfeile gezogen, Board gilt jetzt als leer", quiet=True)
            return

        # 3) Neuer Pfeil: Spitze in jeder Kamera suchen und auf das Board umrechnen
        t_dart = time.perf_counter()
        loc = self._dart_masks(grays, masks)
        p, raw = self.locate(grays, loc, [k for k in small if self.trusted(k)] or small)
        # Zeitmessung: Auswertung des Pfeils, und wie lange nach der letzten Bewegung das Ergebnis da war
        if p is not None and self.COLOR_LIGHT_SHARE > 0 and small and getattr(self, "_lo_color", None):
            try:
                hit = self._color_light_check(grays, masks, loc, p, raw, small)
            except Exception:
                hit = (p, raw)
            if hit is None:
                self.ref = {i: g.copy() for i, g in grays.items()}
                if not self.darts_on_board:
                    self.empty = {i: g.copy() for i, g in grays.items()}
                    self.clean = {i: g.copy() for i, g in grays.items()}
                self._weg = "licht_farbe"
                self._light_event()
                return
            p, raw = hit
        self.dart_ms = round((time.perf_counter() - t_dart) * 1000.0)
        self.settle_ms = round((time.time() - self.last_motion) * 1000.0)
        self._last_ref = self.ref
        self._last_ref_bgr = getattr(self, "_ref_bgr", None)
        self.ref = {i: g.copy() for i, g in grays.items()}
        if p is None:
            self.testlog(self.emit("unsure", reason="Pfeil gesehen, Spitze nicht gefunden", raw=raw))
            return
        # Neuronales Netz vor der Anzeige (1-cm-Regel, kern/kamera_netz.py): liegt es weit weg, zaehlt das Netz
        frames = self._bilder_jetzt()
        netz_zeile = None
        if NETZ_AN and NETZ_ZAEHLT:
            try:
                p, netz_zeile = NETZ.entscheiden(p, raw, frames, dict(self._last_ref_bgr or {}), dict(self.calib))
            except Exception as ex:
                NETZ.stand["fehler"] = ("Netz: " + str(ex))[:200]
        self.darts_on_board += 1
        self._fresh = False
        self._t_letzter_pfeil = now
        sc = score_of(*p)
        extra = {"unsicher": True} if any(e.get("fallback") for e in raw) else {}
        try:
            extra.update(score_conf(p, raw))
        except Exception:
            pass
        if netz_zeile and netz_zeile.get("zaehlt"):
            extra["netz"] = True
        ev = self.emit("dart", x=round(p[0], 1), y=round(p[1], 1), raw=raw, **sc, **extra)
        self._netz_vorab = (ev["id"], frames, netz_zeile)   # testlog nimmt die schon kopierten Bilder und die Netz-Zeile
        self.testlog(ev)

    # ---------- Automatische Kalibrierung
    def auto_calibrate(self, index, hint=None):
        cam = next((c for c in self.cams if c.index == index), None)
        if not cam or cam.frame is None:
            raise ValueError("Kein Kamerabild.")
        with cam.lock:
            img = cam.frame.copy()
        prev = None if hint else self.H(index)  # mit D20-Tipp ganz frisch, ohne alte (evtl. falsche) Lage
        # Ohne D20-Tipp (Knopf "Kameras reparieren"): ein gutes Gitter nie durch ein schlechteres ersetzen
        old_fit = calib_fit(img, prev) if prev is not None else None
        try:
            pts, H, quality = auto_calibrate(img, hint=hint, prev_H=prev)
            fit = calib_fit(img, H)
        except Exception:
            if old_fit is not None and old_fit >= self.GOOD_FIT:
                return {"ok": True, "kept": True, "quality": {"fit": round(old_fit, 2)}}
            raise
        quality["fit"] = round(fit, 2)
        if old_fit is not None and old_fit >= self.GOOD_FIT and fit < old_fit + 0.02:
            return {"ok": True, "kept": True, "quality": {"fit": round(old_fit, 2)}}
        if fit < self.GOOD_FIT:
            raise ValueError(f"Das Gitter passt hier nicht richtig ({round(fit * 100)} %). Bitte noch mal und genau auf die Doppel-20 tippen, sonst „Von Hand“.")
        self.calib[str(index)] = {"points": pts, "H": H.tolist(), "auto": True, "quality": quality, "fit": round(fit, 2)}
        save_calibration(self.calib)
        return {"ok": True, "quality": quality}

    def idle_refine(self):
        """Ruhemodus, Board leer: verrutschte Kameras still nachjustieren (Gitter wie refine_all suchen).
        Je Kamera nur uebernehmen, wenn das Gitter sicher gefunden ist, sich wirklich verschoben hat und
        danach mindestens so gut passt wie vorher. Sonst bleibt die alte Kalibrierung."""
        self._idle_refine_at = time.time()
        snap, g0 = {}, {}
        for c in self.cams:
            if c.frame is None or c.gray is None:
                continue
            with c.lock:
                snap[c.index] = c.frame.copy()
            g0[c.index] = c.gray.copy()
        changed = []
        for i, img in snap.items():
            cal, prev = self.calib.get(str(i)), self.H(i)
            if not cal or prev is None or not cal.get("points"):
                continue
            try:
                fit0 = calib_fit(img, prev)
                pts, H, q = auto_calibrate(img, prev_H=prev)
                if q.get("inliers", 0) < 17:
                    continue
                fit1 = calib_fit(img, H)
                shift = float(np.mean(np.linalg.norm(np.array(pts) - np.array(cal["points"]), axis=1)))
                if shift <= 2.0 or fit1 < fit0:
                    continue
                self.calib[str(i)] = {"points": pts, "H": H.tolist(), "auto": True, "quality": q, "fit": round(fit1, 2)}
                changed.append({"cam": i, "shift_px": round(shift, 1), "fit_vorher": round(fit0, 2), "fit_nachher": round(fit1, 2)})
            except Exception:
                continue  # alte Kalibrierung behalten
        if not changed:
            return []
        save_calibration(self.calib)
        for ch in changed:
            try:
                write_testlog_line(dict(t=time.time(), type="nachjustiert", **ch))
            except Exception:
                pass
        # Referenzbilder neu wie nach reset(), aber nur wenn sich waehrenddessen nichts bewegt hat (kein Wurf)
        g1 = {c.index: c.gray.copy() for c in self.cams if c.gray is not None}
        if not self.darts_on_board and g0 and self._frac_vs(g1, g0) < self.MIN_DART / 2:
            self._hist = {}
            for i, g in g1.items():
                self.ref[i] = g.copy()
                self.empty[i] = g.copy()
                self.clean[i] = g.copy()
            self.ref = dict(self.ref)
            self.stable = 0
        self.emit("recalibrated", cams=[{"cam": ch["cam"], "shift_px": ch["shift_px"]} for ch in changed])
        return changed

    def refine_all(self):
        """Beim Zuruecksetzen: verrutschte Kameras automatisch nachjustieren."""
        changed = []
        for c in self.cams:
            prev = self.H(c.index)
            if prev is None or c.frame is None:
                continue
            try:
                with c.lock:
                    img = c.frame.copy()
                pts, H, q = auto_calibrate(img, prev_H=prev)
                if q["inliers"] < 17:
                    continue
                fit = calib_fit(img, H)
                if fit < max(self.GOOD_FIT, (self.calib[str(c.index)].get("fit") or 0) - 0.05):
                    continue  # nicht schlechter machen
                shift = float(np.mean(np.linalg.norm(np.array(pts) - np.array(self.calib[str(c.index)]["points"]), axis=1)))
                self.calib[str(c.index)] = {"points": pts, "H": H.tolist(), "auto": True, "quality": q, "fit": round(fit, 2)}
                if shift > 3:
                    changed.append({"cam": c.index, "shift_px": round(shift, 1)})
            except Exception:
                continue  # dann bleibt die alte Kalibrierung
        self.check_fits()
        save_calibration(self.calib)
        if changed:
            self.emit("recalibrated", cams=changed)

_log_lock = threading.Lock()


def dart_label(s, m):
    if s is None:
        return "?"
    if s == 0:
        return "Daneben"
    if s == 25:
        return "Bull" if m == 2 else "25"
    return ("", "", "D", "T")[m or 1] + str(s)


def _roh_aufraeumen(roh):
    """Alte Rohbilder nur loeschen, wenn ROH_KEEP gesetzt ist oder die Platte voll wird."""
    try:
        import shutil
        du = shutil.disk_usage(roh)
        frei = du.free / 1024 ** 3
        # Kleine Platten (Linux-Mini-PC: 28 GB, 5 GB frei) haetten 20 GB nie frei: dort hoechstens 10 % der Platte verlangen,
        # sonst wuerde jeder Wurf 10 % der Rohbilder loeschen
        grenze = min(ROH_MIN_FREI_GB, du.total / 1024 ** 3 * 0.10)
        if not ROH_KEEP and frei >= grenze:
            return
        files = sorted(os.listdir(roh))
        ids = sorted({f.split("_")[0] for f in files})
        weg = set(ids[:-ROH_KEEP]) if ROH_KEEP else set()
        if frei < grenze:  # Platte fast voll: die aeltesten 10 % zusaetzlich freigeben, die neuesten bleiben immer
            weg |= set(ids[:max(1, len(ids) // 10)][:max(0, len(ids) - ROH_MIN_BEHALTEN)])
        for f in files:
            if f.split("_")[0] in weg:
                os.remove(os.path.join(roh, f))
    except Exception as e:
        print("Rohbilder aufraeumen:", e)
