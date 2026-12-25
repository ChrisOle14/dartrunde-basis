"""Teil von server.py: Startcheck, Feierabend, Dartsets, laufendes Spiel auf der Platte.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Startcheck, Feierabend, Update, Dartset
import hashlib
import shutil
import subprocess
import zipfile

SHUTDOWN = {"at": 0}
DARTSET = {"player": None, "set": None, "t": 0}


def _wled_post(ip, state, timeout=2):
    try:
        req = urllib.request.Request(f"http://{ip}/json/state", data=json.dumps(state).encode(),
                                     headers={"Content-Type": "application/json"}, method="POST")
        urllib.request.urlopen(req, timeout=timeout).read()
        return True
    except Exception as e:
        print("WLED nicht erreichbar:", e)
        return False


def _wled_ping(ip, timeout=1.5):
    try:
        return json.loads(urllib.request.urlopen(f"http://{ip}/json/info", timeout=timeout).read())
    except Exception:
        return None


def system_check():
    """Startcheck: Kameras, Board-Licht, LED-Ring, Daten. state: ok | warn | bad | wait | off"""
    s = get_settings()
    cs = camera_status()
    items = []
    cams = cs.get("cameras") or []
    if not cs.get("available"):
        items.append({"key": "kameras", "state": "off", "text": "Kameras nicht verfügbar, Eingabe per Hand"})
    elif not cs.get("enabled"):
        items.append({"key": "kameras", "state": "off", "text": "Kameras ausgeschaltet, Eingabe per Hand"})
    elif cs.get("searching") or not cs.get("running"):
        items.append({"key": "kameras", "state": "wait", "text": "Kameras starten …"})
    else:
        good = [c for c in cams if c.get("ok") and c.get("calibrated") and (c.get("fit") or 0) >= 0.45]
        n = len(cams) or 3
        if len(good) >= 3 or (cams and len(good) == len(cams)):
            items.append({"key": "kameras", "state": "ok", "text": f"{len(good)} Kameras bereit"})
        elif len(good) == 2:
            items.append({"key": "kameras", "state": "warn", "text": f"Nur 2 von {n} Kameras bereit · Kameras > Alles reparieren"})
        else:
            items.append({"key": "kameras", "state": "bad", "text": f"{len(good)} von {n} Kameras bereit · Kameras > Alles reparieren"})
        if cs.get("dark"):
            items.append({"key": "licht", "state": "bad", "text": "Board ist dunkel · Board-Licht an?"})
        else:
            items.append({"key": "licht", "state": "ok", "text": "Board-Licht an"})
    if s.get("wled_enabled") and s.get("wled_ip"):
        info = _wled_ping(s["wled_ip"])
        if info:
            items.append({"key": "led", "state": "ok", "text": "LED-Ring verbunden"})
        else:
            items.append({"key": "led", "state": "bad" if not WLED_STATE.get("searching") else "wait", "text": "LED-Ring antwortet nicht · Netzteil an?"})
    elif s.get("wiz_enabled") and s.get("wiz_ip"):
        if wiz_zustand(s["wiz_ip"]) is not None:
            items.append({"key": "led", "state": "ok", "text": "Lichtring (WiZ) verbunden"})
        else:
            items.append({"key": "led", "state": "bad", "text": "Lichtring (WiZ) antwortet nicht · Strom an?"})
    else:
        items.append({"key": "led", "state": "off", "text": "LED-Ring nicht eingerichtet"})
    try:
        with db() as con:
            con.execute("SELECT 1").fetchone()
        last = list_backups()
        free = shutil.disk_usage(BASE).free
        if free < 500 * 1024 * 1024:
            items.append({"key": "daten", "state": "warn", "text": f"Nur noch {free // (1024 * 1024)} MB frei auf der Festplatte"})
        else:
            age = (time.time() - last[0]["time"]) / 86400 if last else None
            items.append({"key": "daten", "state": "ok", "text": "Daten in Ordnung" + (f" · letzte Sicherung vor {int(age)} Tagen" if age and age >= 2 else "")})
    except Exception as e:
        items.append({"key": "daten", "state": "bad", "text": f"Datenbank-Problem: {e.__class__.__name__}"})
    states = [i["state"] for i in items]
    overall = "bad" if "bad" in states else "wait" if "wait" in states else "warn" if "warn" in states else "ok"
    return {"state": overall, "items": items, "shutdown_at": SHUTDOWN["at"]}


def _ha_webhook(url, timeout=3):
    """Home Assistant per Webhook Bescheid geben (Stecker aus nach Feierabend bzw. Abbruch)."""
    if not url:
        return False
    try:
        req = urllib.request.Request(url, data=b"{}", headers={"Content-Type": "application/json"}, method="POST")
        urllib.request.urlopen(req, timeout=timeout).read()
        return True
    except Exception as e:
        print("Home Assistant nicht erreichbar:", e)
        return False


def feierabend(shutdown=True, delay=60):
    """Sichern, LED-Ring (samt Board-Licht) aus, PC in `delay` Sekunden herunterfahren."""
    global _wled_timer
    out = {"backup": None, "led": False, "shutdown": False, "stecker": False}
    try:
        out["backup"] = make_backup("feierabend")["name"]
    except Exception as e:
        print("Feierabend-Sicherung:", repr(e))
    s = get_settings()
    if _wled_timer:
        _wled_timer.cancel()
        _wled_timer = None
    if s.get("wled_enabled") and s.get("wled_ip"):
        out["led"] = _wled_post(s["wled_ip"], {"on": False})
    if shutdown:
        delay = max(15, min(600, int(delay)))
        if os.name == "nt":
            try:
                subprocess.run(["shutdown", "/s", "/t", str(delay), "/c", "Dartrunde: Feierabend. Gute Nacht!"],
                               creationflags=0x08000000, timeout=10)
                out["shutdown"] = True
            except Exception as e:
                print("Herunterfahren:", repr(e))
        elif sys.platform.startswith("linux"):
            out["shutdown"] = _linux_shutdown_in(delay)
        SHUTDOWN["at"] = time.time() + delay
        if out["shutdown"]:  # nur wenn der PC wirklich herunterfaehrt: Stecker danach aus
            out["stecker"] = _ha_webhook(s.get("ha_webhook_feierabend"))
    return out


def _linux_shutdown_in(delay):
    """Linux: eigener Zeitgeber, danach systemctl poweroff (geht fuer den angemeldeten Benutzer ohne sudo)."""
    if not (shutil.which("systemctl") or shutil.which("loginctl")):
        return False
    if SHUTDOWN.get("timer"):
        SHUTDOWN["timer"].cancel()

    def off():
        for cmd in (["systemctl", "poweroff"], ["loginctl", "poweroff"]):
            try:
                if shutil.which(cmd[0]) and subprocess.run(cmd, timeout=20).returncode == 0:
                    return
            except Exception as e:
                print("Herunterfahren:", repr(e))

    t = threading.Timer(delay, off)
    t.daemon = True
    t.start()
    SHUTDOWN["timer"] = t
    return True


def feierabend_cancel():
    if os.name == "nt":
        try:
            subprocess.run(["shutdown", "/a"], creationflags=0x08000000, timeout=10)
        except Exception as e:
            print("Abbrechen:", repr(e))
    elif SHUTDOWN.get("timer"):
        SHUTDOWN["timer"].cancel()
        SHUTDOWN["timer"] = None
    SHUTDOWN["at"] = 0
    s = get_settings()
    _ha_webhook(s.get("ha_webhook_abbrechen"))
    if s.get("wled_enabled") and s.get("wled_ip") and s.get("wled_preset_idle"):
        _wled_send(s["wled_ip"], s["wled_preset_idle"])
    return {"ok": True}


def wled_boot_idle():
    """Beim Start: LED-Ring und Board-Licht wieder an (nach Feierabend sind sie aus)."""
    for _ in range(30):
        s = get_settings()
        if s.get("wled_enabled") and s.get("wled_ip") and s.get("wled_preset_idle"):
            if _wled_send(s["wled_ip"], s["wled_preset_idle"]):
                return
        time.sleep(2)


def set_dartset(player, name):
    DARTSET.update({"player": player, "set": name, "t": time.time()})
    if camlib and hasattr(camlib, "write_testlog_line"):
        try:
            camlib.write_testlog_line({"t": time.time(), "type": "dartset", "player": player, "set": name})
        except Exception:
            pass
    if _detector is not None:
        try:
            _detector.dartset = name  # camera.py darf es nutzen, muss aber nicht
            _detector.dartset_player = _pid(player)
        except Exception:
            pass
    return dict(DARTSET)


def _pid(p):
    try:
        return int(p)
    except (TypeError, ValueError):
        return None


_pf_lock = threading.Lock()


def pf_callback(player, name):
    """Meine Pfeile, Automatik (aus camera.py, im Hintergrund): Spieler wirft mit einem anderen seiner Sets (name)
    oder mit neuen Pfeilen (name None: neues Set anlegen, z. B. "Alex 2"). Merkt sich das wie die Auswahl von Hand
    auf der Spielerseite und liefert den Namen des Sets."""
    with _pf_lock:
        s = get_settings()
        sets = list(s.get("dartsets") or [])
        if name is None:
            pname = next((p["name"] for p in list_players(True) if p["id"] == player), None) or "Spieler"
            taken = {n.lower() for n in sets} | {"gemischt"}
            k = 1
            while True:
                name = pname if k == 1 else f"{pname} {k}"
                if name.lower() not in taken and not (camlib and os.path.isdir(os.path.join(camlib.Detector.PFEILE_DIR, camlib.Detector._pf_key(name)))):
                    break
                k += 1
            name = name[:40]
        m = dict(s.get("player_dartsets") or {})
        m[str(player)] = name
        patch = {"player_dartsets": m}
        if name not in sets:
            patch["dartsets"] = sets + [name]
        listen = dict(s.get("player_set_listen") or {})
        if str(player) in listen and name not in listen[str(player)]:   # ohne eigene Liste ermittelt die App sie selbst
            listen[str(player)] = list(listen[str(player)]) + [name]
            patch["player_set_listen"] = listen
        save_settings(patch)
    set_dartset(player, name)
    return name


ZIEL_T = {"t20": (20, 3), "t19": (19, 3), "t18": (18, 3), "d20": (20, 2), "d16": (16, 2), "bull": (25, 2), "s20": (20, 0)}   # wie ZIEL_T in der App
X_GID = 2 ** 40   # Spiele & Training beim Konten-Dienst: eigene Nummern, damit sie nie mit 301/501-Partien zusammenfallen


def _set_leer():
    return dict.fromkeys(("pts", "pd", "darts", "s180", "s140", "s100", "co", "da", "dh", "zd", "zh", "hs", "hf"), 0)


def x_set_summen(g, alle=False):
    """Summen je Spieler und Pfeil-Set aus einem Spiel von "Spiele & Training":
    {pid: {set: summen}}. Elimination und Highscore zaehlen Punkte (pts/pd, 180, 140+, 100+, Finish, Doppelversuche),
    Bob's 27 zaehlt Doppelversuche und -treffer (da/dh), Zielwurf Versuche und Treffer aufs Ziel (zd/zh), alle die Pfeile.
    Nur Pfeile, an denen das Set steht (ab 2026.12.03.12). alle=True: auch Pfeile ohne Set zaehlen (unter dem Schluessel "")."""
    pl, turns, kind, o = g.get("players") or [], g.get("turns") or [], g.get("kind"), g.get("opts") or {}
    n, wer = len(pl), g.get("wer")
    start, dbl = int(o.get("start") or 501), (o.get("out") or "double") == "double"
    rem, runden, out = [start] * n, [0] * n, {}
    for i, t in enumerate(turns):
        pi = wer[i] if isinstance(wer, list) and i < len(wer) else 0 if n == 1 else i % n if kind == "elim" else -1
        if not (0 <= pi < n) or not isinstance(t, list):
            continue
        pid, r = pl[pi].get("id"), runden[pi]
        runden[pi] += 1
        darts = [d for d in t[:3] if isinstance(d, dict)]
        ds = next((d.get("ds") for d in darts if d.get("ds")), None)
        z = out.setdefault(pid, {}).setdefault(ds or "", _set_leer()) if pid is not None and (ds or alle) else _set_leer()
        if kind == "elim":
            vor = rem[pi]; rr, bust, co, n_d = vor, False, False, 0
            for d in darts:
                n_d += 1
                if dbl and (rr == 50 or (rr <= 40 and rr % 2 == 0)):
                    z["da"] += 1
                nr = rr - d.get("s", 0) * d.get("m", 1)
                if nr == 0 and (not dbl or d.get("m") == 2):
                    rr, co = 0, True; break
                if nr < 0 or (dbl and nr < 2):
                    bust = True; break
                rr = nr
            sc = 0 if bust else vor - rr
            rem[pi] = vor if bust else rr
            z["pts"] += sc; z["pd"] += n_d; z["darts"] += n_d
            z["s180"] += sc == 180; z["s140"] += 140 <= sc < 180; z["s100"] += 100 <= sc < 140
            z["hs"] = max(z["hs"], sc)
            if co:
                z["co"] += 1; z["hf"] = max(z["hf"], vor); break
            if not bust and sc and len(darts) >= 3:
                rem = [start if j != pi and q == rem[pi] else q for j, q in enumerate(rem)]   # zurueck auf Start
            continue
        z["darts"] += len(darts)
        if kind == "highscore":
            sc = sum(d.get("s", 0) * d.get("m", 1) for d in darts)
            z["pts"] += sc; z["pd"] += len(darts)
            z["s180"] += sc == 180; z["s140"] += 140 <= sc < 180; z["s100"] += 100 <= sc < 140
            z["hs"] = max(z["hs"], sc)
        elif kind == "bob27":
            ziel = r + 1 if r < 20 else 25
            z["da"] += len(darts); z["dh"] += sum(1 for d in darts if d.get("s") == ziel and d.get("m") == 2)
        elif kind == "ziel":
            zs, zm = ZIEL_T.get(o.get("target"), ZIEL_T["t20"])
            z["zd"] += len(darts); z["zh"] += sum(1 for d in darts if d.get("s") == zs and (zm == 0 or d.get("m") == zm))
    return out


def set_statistik(pid):
    """Statistik je Pfeil-Set eines Spielers (nur Aufnahmen, bei denen das Set mitgespeichert wurde)."""
    out = {}
    with db() as con:
        rows = con.execute("SELECT dartset, game_id, leg, score, darts, checkout, double_attempts, remaining_before, bust "
                           "FROM turns WHERE player_id = ? AND dartset IS NOT NULL", (int(pid),)).fetchall()
    for ds, gid, leg, score, darts, co, da, rem, bust in rows:
        o = out.setdefault(ds, {"set": ds, "spiele": set(), "darts": 0, "punkte": 0, "s180": 0, "s140": 0, "s100": 0,
                                "checkouts": 0, "dbl_versuche": 0, "hoechste": 0, "bester_finish": 0, "pdarts": 0, "dh": 0, "zd": 0, "zh": 0})
        o["spiele"].add(gid)
        o["darts"] += darts
        o["punkte"] += score
        o["s180"] += score == 180
        o["s140"] += 140 <= score < 180
        o["s100"] += 100 <= score < 140
        o["checkouts"] += bool(co)
        o["dbl_versuche"] += da or 0
        o["hoechste"] = max(o["hoechste"], score)
        if co:
            o["bester_finish"] = max(o["bester_finish"], rem)
        o["pdarts"] += darts
    # Spiele & Training (auch Training allein): Pfeile mit Set
    with db() as con:
        xrows = con.execute("SELECT id, data FROM extra_games ORDER BY started").fetchall()
    for xr in xrows:
        try:
            summen = x_set_summen(json.loads(xr["data"])).get(int(pid)) or {}
        except (ValueError, TypeError, AttributeError):
            continue
        for ds, z in summen.items():
            o = out.setdefault(ds, {"set": ds, "spiele": set(), "darts": 0, "punkte": 0, "s180": 0, "s140": 0, "s100": 0,
                                    "checkouts": 0, "dbl_versuche": 0, "hoechste": 0, "bester_finish": 0, "pdarts": 0, "dh": 0, "zd": 0, "zh": 0})
            o["spiele"].add("x%d" % xr["id"])
            o["darts"] += z["darts"]; o["pdarts"] += z["pd"]; o["punkte"] += z["pts"]
            for a, b in (("s180", "s180"), ("s140", "s140"), ("s100", "s100"), ("checkouts", "co"), ("dbl_versuche", "da"), ("dh", "dh"), ("zd", "zd"), ("zh", "zh")):
                o[a] += z[b]
            o["hoechste"] = max(o["hoechste"], z["hs"]); o["bester_finish"] = max(o["bester_finish"], z["hf"])
    res = []
    for o in out.values():
        o["spiele"] = len(o["spiele"])
        o["average"] = round(o["punkte"] / o["pdarts"] * 3, 2) if o["pdarts"] else 0
        o["doppelquote"] = round((o["checkouts"] + o["dh"]) / o["dbl_versuche"] * 100, 1) if o["dbl_versuche"] else 0
        o["zielquote"] = round(o["zh"] / o["zd"] * 100, 1) if o["zd"] else None
        res.append(o)
    return sorted(res, key=lambda o: -o["darts"])


def _x_sets_umbenennen(con, alte, neu):
    """Set-Namen in den Spielen aus "Spiele & Training" umschreiben: dort steht das Set an jedem Pfeil ("ds").
    Gibt die Nummern der geaenderten Spiele zurueck (Durchsicht 18.12.2026: bisher blieb dort der alte Name stehen,
    die Statistik je Set zeigte danach altes und neues Set getrennt)."""
    alte, geaendert = set(alte), []
    if not alte:
        return geaendert
    for xr in con.execute("SELECT id, data FROM extra_games WHERE data LIKE '%\"ds\"%'").fetchall():
        try:
            g = json.loads(xr["data"])
            zuege = g.get("turns") or []
        except (ValueError, AttributeError):
            continue
        treffer = False
        for t in zuege if isinstance(zuege, list) else []:
            for d in t if isinstance(t, list) else []:
                if isinstance(d, dict) and d.get("ds") in alte:
                    d["ds"], treffer = neu, True
        if treffer:
            con.execute("UPDATE extra_games SET data = ? WHERE id = ?", (json.dumps(g, ensure_ascii=False), xr["id"]))
            geaendert.append(xr["id"])
    return geaendert


def pf_rename(key, new):
    """Gelerntes Set umbenennen: Ordner, Name im Set, in den Einstellungen (Liste und Spieler) und in allen gespeicherten
    Wuerfen (301/501 und Spiele & Training). Betroffene Partien gehen mit dem neuen Namen noch einmal ans Konto."""
    new = str(new or "").strip()[:30]
    if not new or new.lower() == "gemischt" or not camlib:
        raise ValueError("Bitte einen Namen eingeben.")
    D = camlib.Detector
    old_key, new_key = D._pf_key(key), D._pf_key(new)
    if not new_key:
        raise ValueError("Der Name braucht Buchstaben oder Ziffern.")
    with _pf_lock:
        s = get_settings()
        sets = list(s.get("dartsets") or [])
        old_names = [n for n in sets if D._pf_key(n) == old_key]
        if any(D._pf_key(n) == new_key for n in sets) and new_key != old_key:
            raise ValueError("Ein Set mit diesem Namen gibt es schon.")
        src, dst = os.path.join(D.PFEILE_DIR, old_key), os.path.join(D.PFEILE_DIR, new_key)
        if os.path.isdir(src):
            if new_key != old_key:
                if os.path.exists(dst):
                    raise ValueError("Ein Set mit diesem Namen gibt es schon.")
                os.rename(src, dst)
            p = os.path.join(dst, "info.json")
            try:
                with open(p, encoding="utf-8") as f:
                    meta = json.load(f)
                meta["name"] = new
                D._save_meta(p, meta)
            except Exception:
                pass
        sets = [new if D._pf_key(n) == old_key else n for n in sets] if old_names else sets + [new]
        m = {k: (new if D._pf_key(v) == old_key else v) for k, v in (s.get("player_dartsets") or {}).items()}
        li = {k: list(dict.fromkeys(new if D._pf_key(n) == old_key else n for n in (v or [])))
              for k, v in (s.get("player_set_listen") or {}).items()}
        daten = {p: {(new if D._pf_key(k) == old_key else k): v for k, v in (d or {}).items()}
                 for p, d in (s.get("player_set_daten") or {}).items()}
        save_settings({"dartsets": list(dict.fromkeys(sets)), "player_dartsets": m, "player_set_listen": li, "player_set_daten": daten})
    alte = [n for n in old_names if n != new]
    with _db_lock, db() as con:   # Statistik bleibt beim Set
        spiele = set()
        for n in alte:
            spiele.update(r[0] for r in con.execute("SELECT DISTINCT game_id FROM turns WHERE dartset = ?", (n,)))
            con.execute("UPDATE turns SET dartset = ? WHERE dartset = ?", (new, n))
        spiele.update(X_GID + i for i in _x_sets_umbenennen(con, alte, new))
        # Diese Partien stehen beim Konten-Dienst noch unter dem alten Namen: v = 1 heisst "noch einmal melden",
        # der Dienst ersetzt sie dann. Die Marke bleibt stehen, damit Loeschen weiter beim Dienst ankommt.
        con.executemany("UPDATE konto_hoch SET v = 1 WHERE game_id = ? AND kid != ?", [(g, ABEND_MARKE) for g in spiele])
    if D._pf_key(DARTSET.get("set")) == old_key:
        set_dartset(DARTSET.get("player"), new)
    return {"ok": True, "name": new}


# ---------- Laufendes Spiel auf der Platte: nach Absturz oder Stromausfall geht es weiter
CURRENT_GAME = os.path.join(BASE, "laufendes-spiel.json")
_cur_lock = threading.Lock()


def save_current_game(game):
    try:
        with _cur_lock:
            tmp = CURRENT_GAME + ".neu"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump({"t": time.time(), "game": game}, f)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, CURRENT_GAME)
    except Exception as e:
        print("Spielstand sichern:", repr(e))


def load_current_game():
    try:
        with open(CURRENT_GAME, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"t": 0, "game": None}


def set_ruhe(on):
    """Ruhemodus: LED-Band (Segment 0) gedimmt, das Board-Licht (Segment 1) bleibt an.
    Die Kameras pausieren kurz und merken sich danach das Board im neuen Licht, damit ein Wurf auch im Ruhemodus zaehlt."""
    s = get_settings()
    ok = False
    if s.get("wled_enabled") and s.get("wled_ip"):
        if _detector:
            _detector.pause_light()
        if on:
            ok = _wled_post(s["wled_ip"], {"on": True, "seg": [{"id": 0, "bri": max(1, int(s.get("ruhe_led_bri", 25)))}]})
        elif TURN_LIGHT["color"]:
            ok = _wled_post(s["wled_ip"], _turn_state(s))
        elif s.get("wled_preset_idle"):
            ok = _wled_send(s["wled_ip"], s["wled_preset_idle"])
        if _detector:
            _detector.resume_light(settle=2.0)
    return {"ok": ok, "ruhe": bool(on)}
