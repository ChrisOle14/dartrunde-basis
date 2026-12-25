"""Teil von server.py: Kameras, Handy-Fernbedienung, Mitspieler-Handy, Tablet, https im Heimnetz.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Kameras
try:
    import camera as camlib  # braucht OpenCV
    CAMERA_ERROR = None
except Exception as e:  # OpenCV fehlt: App laeuft ohne Kameras weiter
    camlib = None
    CAMERA_ERROR = f"OpenCV fehlt ({e.__class__.__name__})"

_detector = None
SERVER_START = time.time()   # fuer die Startzeiten im Testprotokoll
_cam_lock = threading.Lock()


CAM_STATE = {"found": [], "searching": False, "last_try": 0}


def camera_start():
    global _detector
    with _cam_lock:
        if _detector:
            _detector.stop()
            _detector = None
        s = get_settings()
        CAM_STATE["last_try"] = t0 = time.time()
        if not camlib or not s.get("camera_enabled"):
            return camera_status()
        zeiten = {}
        indices = s.get("camera_indices") or [0, 1, 2]
        if s.get("camera_auto"):
            CAM_STATE["searching"] = True
            try:
                found = camlib.discover()
            finally:
                CAM_STATE["searching"] = False
            CAM_STATE["found"] = found
            zeiten["suchen_s"] = round(time.time() - t0, 2)
            if not found:
                return camera_status()  # der Waechter versucht es gleich wieder
            pick = camlib.pick_cameras(found)
            if pick != indices:
                save_settings({"camera_indices": pick})
                print("Kameras gefunden:", pick)
            indices = pick
        try:   # Kalibrierung folgt der Kamera in ihrer USB-Buchse, auch wenn sich die Nummer geaendert hat (Linux)
            moved = camlib.follow_ports(indices)
            if moved and s.get("camera_tips"):
                tips = s["camera_tips"]
                save_settings({"camera_tips": {moved.get(str(k), str(k)): v for k, v in tips.items()
                                               if str(k) in moved or str(k) not in moved.values()}})
                s = get_settings()
        except Exception as e:
            print("USB-Buchsen:", e)
        zeiten["bis_buchsen_s"] = round(time.time() - t0, 2)
        _detector = camlib.Detector(indices, s.get("camera_tips") or {})
        _detector.round_photo = s.get("board_style") == "kamera"
        _detector.dartset = DARTSET.get("set")   # nach Neustart der Kameras weiter wissen, welches Set fliegt
        _detector.dartset_player = _pid(DARTSET.get("player"))
        _detector.pf_auto = bool(s.get("pfeile_auto"))
        _detector.pf_callback = pf_callback
        _detector.start()
        try:   # Startzeiten ins Testprotokoll (03.12.2026: nach Updates brauchte der Start 30 s oder hing)
            camlib.write_testlog_line(dict({"t": time.time(), "type": "kamera_start", "art": "kameras_offen", "kameras": indices,
                                            "gesamt_s": round(time.time() - t0, 2), "seit_serverstart_s": round(time.time() - SERVER_START, 1)},
                                           **zeiten), lern=False)
        except Exception:
            pass
    return camera_status()


def _thread_fehler(a, _vorher=threading.excepthook):
    """Stirbt ein Thread an einem Fehler (z. B. die Schleife der Erkennung), steht das jetzt im Testprotokoll.
    Die normale Fehlerausgabe des Servers geht auf dem Linux-Mini-PC nach /dev/null, dort sah es niemand."""
    try:
        import traceback
        if camlib and hasattr(camlib, "write_testlog_line"):
            camlib.write_testlog_line({"t": time.time(), "type": "waechter", "was": "thread_fehler",
                                       "thread": getattr(a.thread, "name", ""), "fehler": repr(a.exc_value)[:300],
                                       "stelle": "".join(traceback.format_tb(a.exc_traceback, limit=8))[-1500:]}, lern=False)
    except Exception:
        pass
    _vorher(a)


threading.excepthook = _thread_fehler


def camera_watchdog():
    """Haelt die Kameras am Laufen: beim Hochfahren sind USB-Kameras oft erst spaeter da,
    Autodarts kann sie noch belegen, ein Kabel kann wackeln. Dann einfach neu versuchen."""
    while True:
        time.sleep(10)
        try:
            s = get_settings()
            if not camlib or not s.get("camera_enabled") or CAM_STATE["searching"]:
                continue
            d = _detector
            dead = d is None or not d.running or (d.cams and all(getattr(c, "lost_since", None) and time.time() - c.lost_since > 20 for c in d.cams))
            # nicht alle gefundenen Kameras laufen? (z. B. eine war beim Start noch nicht da)
            missing = d is not None and d.running and s.get("camera_auto") and len(d.cams) < 3
            # Erkennung haengt (Schleife dreht sich nicht mehr) oder scheitert dauerhaft trotz Zuruecksetzen:
            # Stelle im Code ins Testprotokoll, dann Kameras neu starten. Vorher blieb das bis zum Neustart unbemerkt.
            if d is not None and d.running and time.time() - CAM_STATE.get("zustand_t", 0) > 900:
                # alle 15 Minuten ein kurzer Zustand ins Testprotokoll: damit sieht man spaeter, ab wann etwas klemmte
                CAM_STATE["zustand_t"] = time.time()
                try:
                    camlib.write_testlog_line({"t": time.time(), "type": "zustand", "schleife_s": round(time.time() - (getattr(d, "loop_t", 0) or time.time()), 1),
                                               "pause": d.paused, "unruhig": d.busy, "ziehen": d.taking_out, "pfeile": d.darts_on_board,
                                               "ruhemodus": bool(getattr(d, "idle", False)), "fehler_gesamt": getattr(d, "step_fail_total", 0),
                                               "fehler": str(d.error or "")[:200],
                                               "kameras": {c.index: [bool(c.ok), round(getattr(c, "frame_ms", 0) * 1000)] for c in d.cams}}, lern=False)
                except Exception as e:
                    print("Zustand-Protokoll:", e)
            stuck = d is not None and d.running and getattr(d, "loop_t", 0) and time.time() - d.loop_t > 30
            # Schleife nie angelaufen (03.12.2026 nach dem Update: Kameras liefen, ausgewertet wurde nichts, ohne
            # Meldung) oder ihr Thread ist gestorben: auch das ist "haengt". 120 s, weil der erste Durchlauf
            # (Kalibrierungen abgleichen) auf dem Linux-Mini-PC etwas dauern kann.
            nie = d is not None and d.running and not getattr(d, "loop_t", 0) and time.time() - CAM_STATE["last_try"] > 120
            tot = d is not None and d.running and getattr(d, "thread", None) is not None and not d.thread.is_alive()
            stuck = stuck or nie or tot
            failing = d is not None and d.running and getattr(d, "step_fail", 0) > 3 * d.STEP_FAIL_RESET
            if (stuck or failing) and time.time() - CAM_STATE["last_try"] > 15:
                try:
                    import traceback
                    fr = sys._current_frames().get(getattr(d.thread, "ident", None))
                    camlib.write_testlog_line({"t": time.time(), "type": "waechter",
                                               "was": ("erkennung_tot" if tot else "erkennung_laeuft_nicht_an" if nie else "erkennung_haengt") if stuck else "erkennung_scheitert",
                                               "seit_s": round(time.time() - (getattr(d, "loop_t", 0) or time.time())),
                                               "fehler": str(d.error or "")[:300], "pause": d.paused, "unruhig": d.busy,
                                               "stelle": "".join(traceback.format_stack(fr, limit=8))[-1500:] if fr else ""}, lern=False)
                except Exception as e:
                    print("Waechter-Protokoll:", e)
                camera_start()
                continue
            if dead and time.time() - CAM_STATE["last_try"] > 15:
                camera_start()
            elif missing and time.time() - CAM_STATE["last_try"] > 120 and not d.darts_on_board:
                camera_start()
        except Exception as e:
            print("Kamera-Waechter:", e)


def camera_status():
    s = get_settings()
    base = {"available": camlib is not None, "error": CAMERA_ERROR, "enabled": bool(s.get("camera_enabled")),
            "auto": bool(s.get("camera_auto")), "searching": CAM_STATE["searching"], "found": CAM_STATE["found"],
            "wled": {"ip": s.get("wled_ip"), "enabled": bool(s.get("wled_enabled")), "searching": WLED_STATE["searching"]}}
    if _detector:
        st = _detector.status()
        st["error"] = st.get("error") or base["error"]
        base.update(st)
    else:
        base.update({"running": False, "cameras": []})
        if camlib and base["enabled"] and not CAM_STATE["searching"] and CAM_STATE["last_try"] and not CAM_STATE["found"]:
            base["error"] = base["error"] or "Keine Kamera gefunden. Läuft Autodarts noch? Ich suche alle 10 Sekunden weiter."
    if camlib:
        base["labels"] = camlib.CALIB_LABELS
    return base


# ---------------------------------------------------------------- Handy-Fernbedienung
# Der TV ist der Chef: Er fuehrt das Spiel und spielt Effekte. Das Handy schickt nur Befehle
# (Dart, Rueckgaengig, Runde beenden, korrigieren, Spiel starten) und zeigt den Spielstand,
# den der TV nach jeder Aenderung hier ablegt.
REMOTE = {"cmds": [], "next": 1, "lock": threading.Lock(), "state": None, "state_ver": 0,
          "tokens": set(), "fails": [], "tv_seen": 0,
          "handy_seen": {}, "besitzer_seen": 0, "linie_seen": 0}   # welche Handys gerade offen sind (fuer die Stichprobe)
REMOTE_NEU = threading.Condition()   # weckt Handy und Tablet, sobald der TV einen neuen Spielstand ablegt
REMOTE_WARTE_MAX = 2.5   # so lange haelt der Dart-PC eine Abfrage hoechstens offen (unter den 5 s fuer "Handy offen")
REMOTE_BEFEHL_NEU = threading.Condition(REMOTE["lock"])   # weckt den TV, sobald ein Befehl vom Handy kommt


def remote_pin():
    s = get_settings()
    pin = s.get("remote_pin")
    if not pin:
        pin = f"{secrets.randbelow(10000):04d}"
        save_settings({"remote_pin": pin})
    return pin


def remote_pair_code():
    s = get_settings()
    code = s.get("remote_pair")
    if not code:
        code = secrets.token_urlsafe(9)
        save_settings({"remote_pair": code})
    return code


def remote_add_token():
    """Neues Handy anmelden. Die Liste behaelt die 50 zuletzt verbundenen Handys."""
    tok = secrets.token_urlsafe(18)
    old = [t for t in (get_settings().get("remote_tokens") or []) if t != tok]
    keep = (old + [tok])[-50:]
    REMOTE["tokens"] = set(keep)
    save_settings({"remote_tokens": keep})
    remote_cmd({"type": "paired"})  # TV zeigt kurz "Handy verbunden"
    return tok


def token_cookie(tok):
    return f"dr_token={tok}; Path=/; Max-Age=315360000; SameSite=Lax"


# ---------------------------------------------------------------- Mitspieler-Handy (ohne Konto)
# QR-Code auf der Startseite. Wer ihn scannt, waehlt seinen Namen und darf 12 Stunden mitspielen:
# Pfeile eintragen und korrigieren, eigenes Profilbild. Keine Einstellungen, Kameras, Spielerverwaltung.
MITSPIELER_H = 12


def mitspieler_code():
    s = get_settings()
    code = s.get("mitspieler_code")
    if not code:
        code = secrets.token_urlsafe(9)
        save_settings({"mitspieler_code": code})
    return code


def mitspieler_tokens():
    """Gueltige Mitspieler-Handys (abgelaufene fallen raus)."""
    now = time.time()
    return {k: v for k, v in dict(get_settings().get("mitspieler_tokens") or {}).items() if now - v.get("t", 0) < MITSPIELER_H * 3600}


def mitspieler_spieler():
    """Spieler ohne Konto zum Auswaehlen (wer ein Konto hat, meldet sich damit an)."""
    with db() as con:
        return [dict(r) for r in con.execute("SELECT id, name FROM players WHERE archived = 0 AND konto IS NULL ORDER BY name COLLATE NOCASE")]


def mitspieler_anmelden(code, pid=None, name=None):
    if not secrets.compare_digest(str(code or ""), mitspieler_code()):
        raise PermissionError("Der Code ist nicht mehr gültig. Bitte den QR-Code am TV neu scannen.")
    if name:
        pid = create_player(name)["id"]
    ok = {p["id"] for p in mitspieler_spieler()}
    if int(pid or 0) not in ok:
        raise ValueError("Diesen Spieler gibt es hier nicht (oder er hat ein Konto, dann bitte damit anmelden).")
    tok = secrets.token_urlsafe(18)
    t = mitspieler_tokens()
    t[tok] = {"pid": int(pid), "t": time.time()}
    save_settings({"mitspieler_tokens": dict(sorted(t.items(), key=lambda kv: kv[1]["t"])[-50:])})
    remote_cmd({"type": "paired"})
    return tok


def _mid(tok):
    return hashlib.sha256(tok.encode()).hexdigest()[:10]


def mitspieler_liste():
    """Fuer "Gerade dabei": wer ist per Mitspieler-Code verbunden (ohne die Schluessel)."""
    with db() as con:
        namen = {r["id"]: r["name"] for r in con.execute("SELECT id, name FROM players")}
    return [{"id": _mid(k), "pid": v["pid"], "name": namen.get(v["pid"], "?"), "t": v["t"]} for k, v in mitspieler_tokens().items()]


def mitspieler_abmelden(mid):
    save_settings({"mitspieler_tokens": {k: v for k, v in mitspieler_tokens().items() if _mid(k) != str(mid)}})
    return {"ok": True}


# ---------------------------------------------------------------- Tablet an der Wurflinie
# Fest an der Wand, immer an. Einmal per QR-Code koppeln (Optionen > Handy). Es darf alles wie das Besitzer-Handy
#: Spiele starten, Spieler und Einstellungen. Es zeigt nur eine eigene, grosse Ansicht.
LINIE_MAX = 5


def linie_code():
    s = get_settings()
    code = s.get("linie_code")
    if not code:
        code = secrets.token_urlsafe(9)
        save_settings({"linie_code": code})
    return code


def linie_tokens():
    return dict(get_settings().get("linie_tokens") or {})


# ---------------------------------------------------------------- https im Heimnetz (fuers iPad an der Linie)
# Safari laesst den Bildschirm nur auf sicheren Seiten (https) wach halten. Der Dart-PC macht dafuer einmal eine eigene
# kleine Zertifizierungsstelle ("Dartrunde Heimnetz") und damit ein Zertifikat fuer seine Adressen im Heimnetz.
# Das iPad installiert einmal die Zertifizierungsstelle (http://<pc>:8420/zertifikat), danach ist https://<pc>:8421 sicher.
# Nur der oeffentliche Teil geht raus; die Schluessel bleiben auf dem Dart-PC (nie ins Repository).
TLS_PORT = int(os.environ.get("DARTRUNDE_TLS_PORT", str(PORT + 1)))
HEIM = {"an": False}
HEIM_CA, HEIM_CA_KEY = os.path.join(BASE, "heim-ca.pem"), os.path.join(BASE, "heim-ca-schluessel.pem")
HEIM_CERT, HEIM_KEY = os.path.join(BASE, "heim-zertifikat.pem"), os.path.join(BASE, "heim-schluessel.pem")
