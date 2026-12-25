"""Teil von server.py: WLED, WiZ-Lampe, Spielerfarbe am Ring, Finish-Licht.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- WLED
_wled_timer = None


def _wled_send(ip, preset):
    if ZIEL.get("frz"):   # Finish-Licht hat den Ring eingefroren: erst freigeben, sonst bleibt ein Effekt stehen
        ZIEL["shown"], ZIEL["frz"] = {}, False
        _wled_post(ip, {"seg": [{"id": 0, "frz": False}]})
    try:
        req = urllib.request.Request(
            f"http://{ip}/json/state",
            data=json.dumps({"on": True, "ps": int(preset)}).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        urllib.request.urlopen(req, timeout=2).read()
        return True
    except Exception as e:  # WLED offline darf das Spiel nie stoeren
        print("WLED nicht erreichbar:", e)
        return False


# ---------- WLED automatisch finden
WLED_STATE = {"searching": False, "found": None, "last_search": 0, "presets": {}}

PRESET_WORDS = {  # Preset-Namen in WLED -> Ereignis in der App
    "180": ["180"],
    "checkout": ["checkout", "check out", "finish", "check"],
    "bust": ["bust", "ueberworfen", "überworfen", "fail"],  # passt auch auf "Busted"
    "idle": ["idle", "ruhe", "standard", "normal", "default", "grund", "warm", "weiss", "weiß"],
    "ton40": ["140"],
    "ton": ["100", "ton"],
    "bull": ["bull"],
    "highfinish": ["high finish", "highfinish"],
    "matchwin": ["match", "sieg", "gewonnen", "win"],
    "start": ["start", "los", "anwurf"],
}


def _http_json(url, timeout=1.0):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _is_wled(ip, timeout=0.6):
    try:
        info = _http_json(f"http://{ip}/json/info", timeout)
        return info if info.get("brand") == "WLED" or ("leds" in info and "ver" in info) else None
    except Exception:
        return None


def _local_networks():
    """Die eigenen IPv4-Netze (/24), ohne Pakete ins Internet zu schicken."""
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))  # UDP connect sendet nichts, liefert aber die Absender-IP
        ips.add(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.add(info[4][0])
    except Exception:
        pass
    nets = []
    for ip in ips:
        a = ipaddress.ip_address(ip)
        if a.is_private and not a.is_loopback and not ip.startswith("169.254."):
            nets.append(ipaddress.ip_network(ip + "/24", strict=False))
    return list(dict.fromkeys(nets))


def wled_discover():
    """Sucht den ESP32 mit WLED: erst unter dem Namen wled.local, dann im ganzen Heimnetz."""
    if WLED_STATE["searching"]:
        return WLED_STATE["found"]
    WLED_STATE["searching"] = True
    WLED_STATE["last_search"] = time.time()
    try:
        s = get_settings()
        cands = [c for c in (s.get("wled_ip"), "wled.local", "wled") if c]
        for c in cands:
            if _is_wled(c, 1.0):
                return _wled_found(c)
        hosts = [str(h) for n in _local_networks() for h in n.hosts()]
        hit = []
        lock = threading.Lock()
        it = iter(hosts)

        def worker():
            while not hit:
                with lock:
                    ip = next(it, None)
                if ip is None:
                    return
                if _is_wled(ip, 0.5):
                    hit.append(ip)

        ts = [threading.Thread(target=worker, daemon=True) for _ in range(64)]
        for t in ts:
            t.start()
        for t in ts:
            t.join(timeout=15)
        return _wled_found(hit[0]) if hit else None
    finally:
        WLED_STATE["searching"] = False


def _wled_found(ip):
    s = get_settings()
    upd = {"wled_ip": ip}
    first_time = not s.get("wled_mapped")
    if first_time:
        upd["wled_enabled"] = True
        upd["wled_mapped"] = True
    # Presets nach Namen zuordnen (nur beim ersten Fund, damit eigene Einstellungen bleiben)
    try:
        presets = _http_json(f"http://{ip}/presets.json", 2.0)
        names = {int(k): (v.get("n") or "").strip() for k, v in presets.items() if k != "0" and isinstance(v, dict)}
        WLED_STATE["presets"] = {str(k): n for k, n in names.items()}
        if first_time:
            used = set()
            for ev, words in PRESET_WORDS.items():
                for pid, n in sorted(names.items()):
                    low = n.lower()
                    if pid not in used and any(w in low for w in words):
                        upd[f"wled_preset_{ev}"] = pid
                        used.add(pid)
                        break
    except Exception:
        pass
    if upd.get("wled_ip") != s.get("wled_ip") or len(upd) > 1:
        save_settings(upd)
        print("WLED gefunden:", ip)
    WLED_STATE["found"] = ip
    return ip


def wled_maybe_rediscover():
    """WLED nicht erreichbar (z. B. neue IP vom Router): im Hintergrund neu suchen."""
    s = get_settings()
    if s.get("wled_auto") and time.time() - WLED_STATE["last_search"] > 60:
        threading.Thread(target=wled_discover, daemon=True).start()



# ---------------------------------------------------------------- WiZ-Lampe als Ring
# Neben WLED (ESP32) kann der Ring auch eine WiZ-Lampe sein. WiZ spricht UDP auf Port 38899 mit JSON, ohne
# Passwort. Die Lampe ist oft zugleich das Board-Licht fuer die Kameras: vor jedem Effekt merken wir uns ihren Zustand,
# pausieren die Erkennung und stellen danach exakt den alten Zustand wieder her (auch "aus").
WIZ_PORT = 38899
WIZ = {"lauf": 0, "gefunden": [], "suche": False, "lock": threading.Lock()}
PINK, CYAN, GRUEN, ROT = (255, 0, 150), (0, 190, 255), (0, 255, 60), (255, 0, 0)


def _farbe(rgb, dimming=100):
    return {"r": rgb[0], "g": rgb[1], "b": rgb[2], "dimming": dimming}


# WiZ-Szene "Party": bunt wechselnd wie Konfetti. Beim Finish so lange wie die Show am TV (Dauer None = von der App).
PARTY = {"sceneId": 4, "speed": 200, "dimming": 100}
# Je Ereignis eine kurze Folge (Zustand, Sekunden). Am Ende kommt immer der alte Zustand zurueck.
WIZ_EFFEKTE = {
    "start": [({"temp": 4500, "dimming": 100}, 0.8)],
    "180": [(_farbe(PINK), 0.35), (_farbe(CYAN), 0.35)] * 4,
    "ton40": [(_farbe(PINK), 0.45), (_farbe(CYAN), 0.45)],
    "ton": [(_farbe(PINK), 0.7)],
    "bull": [(_farbe(ROT), 0.4), (_farbe(GRUEN), 0.4)] * 2,
    "checkout": [(PARTY, None)],
    "highfinish": [(PARTY, None)],
    "matchwin": [(PARTY, None)],
    "bust": [(_farbe(ROT), 0.3), (_farbe(ROT, 15), 0.2)] * 3,
}


def _wiz(ip, method, params=None, timeout=1.0):
    """Eine Anfrage an die Lampe, Antwort als dict (oder None)."""
    so = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    so.settimeout(timeout)
    try:
        so.sendto(json.dumps({"method": method, "params": params or {}}).encode(), (ip, WIZ_PORT))
        return json.loads(so.recvfrom(4096)[0])
    except (OSError, ValueError):
        return None
    finally:
        so.close()


def wiz_zustand(ip):
    for _ in range(4):   # UDP: Antworten gehen ab und zu verloren, gerade waehrend eines Effekts
        r = _wiz(ip, "getPilot", None, 0.6)
        if r and r.get("result"):
            return r["result"]
    return None


def _wiz_setzen(ip, p):
    # mehrmals versuchen: UDP kann verloren gehen
    for _ in range(3):
        r = _wiz(ip, "setPilot", p, 0.6)
        if r and (r.get("result") or {}).get("success"):
            return True
    return False


def _wiz_zurueck(ip, alt):
    """Alten Zustand wiederherstellen und nachpruefen (bis zu 5 Versuche): Szene, Farbe oder Weisston, Helligkeit, an/aus."""
    for _ in range(5):
        _wiz_zurueck_einmal(ip, alt)
        time.sleep(0.3)
        z = wiz_zustand(ip)
        if z is not None and bool(z.get("state")) == bool((alt or {"state": True}).get("state")) and (
                not (alt or {}).get("state") or z.get("dimming") == alt.get("dimming", z.get("dimming"))):
            return True
    return False


def _wiz_zurueck_einmal(ip, alt):
    if not alt:
        return _wiz_setzen(ip, {"temp": 2700, "dimming": 100})
    if not alt.get("state"):
        # erst die alte Farbe/Helligkeit setzen, damit sie beim naechsten Einschalten wieder stimmt, dann aus
        if alt.get("temp"):
            _wiz_setzen(ip, {"temp": alt["temp"], "dimming": alt.get("dimming", 100)})
        return _wiz_setzen(ip, {"state": False})
    p = {"dimming": alt.get("dimming", 100)}
    if alt.get("sceneId"):
        p["sceneId"] = alt["sceneId"]
    elif alt.get("temp"):
        p["temp"] = alt["temp"]
    elif "r" in alt:
        p.update({k: alt[k] for k in ("r", "g", "b", "c", "w") if k in alt})
    return _wiz_setzen(ip, p)


def wiz_event(event, secs=None):
    """Effekt fuer ein Spielereignis auf der WiZ-Lampe (im Hintergrund). Ein neuer Effekt bricht den laufenden ab.
    secs: Laenge der Show am TV (fuer die Party beim Finish)."""
    try:
        party_s = max(1.0, min(45.0, float(secs)))
    except (TypeError, ValueError):
        party_s = 7.0
    s = get_settings()
    ip = s.get("wiz_ip")
    if not s.get("wiz_enabled") or not ip:
        return {"sent": False, "reason": "WiZ ist aus"}
    folge = WIZ_EFFEKTE.get(event)
    if not folge or not s.get(f"wiz_ev_{event}", True):
        return {"sent": False, "reason": "Fuer dieses Ereignis kein Effekt"}
    with WIZ["lock"]:
        WIZ["lauf"] += 1
        nr = WIZ["lauf"]
        if "alt" not in WIZ or WIZ.get("alt_nr") is None:
            WIZ["alt"] = wiz_zustand(ip)       # nur vor dem ersten Effekt einer Folge merken
            WIZ["alt_nr"] = nr
        if WIZ["alt"] is None:
            WIZ.pop("alt_nr", None)
            return {"sent": False, "reason": "WiZ-Lampe antwortet nicht"}

    def lauf():
        if _detector:
            _detector.pause_light()
        try:
            for p, dauer in folge:
                if WIZ["lauf"] != nr:
                    return                     # ein neuerer Effekt hat uebernommen
                _wiz_setzen(ip, p)
                time.sleep(party_s if dauer is None else dauer)
            if WIZ["lauf"] == nr:
                _wiz_zurueck(ip, WIZ.get("alt"))
                with WIZ["lock"]:
                    WIZ.pop("alt", None)
                    WIZ.pop("alt_nr", None)
        finally:
            if _detector and WIZ["lauf"] == nr:
                _detector.resume_light()

    threading.Thread(target=lauf, daemon=True).start()
    return {"sent": True}


def wiz_suchen(warten=2.5):
    """Alle WiZ-Lampen im Heimnetz per Rundruf finden: [{ip, modul, mac}]."""
    so = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    so.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    so.settimeout(0.3)
    msg = json.dumps({"method": "getSystemConfig", "params": {}}).encode()
    ziele = {"255.255.255.255"} | {str(n.broadcast_address) for n in _local_networks()}
    gef = {}
    try:
        for _ in range(3):
            for z in ziele:
                try:
                    so.sendto(msg, (z, WIZ_PORT))
                except OSError:
                    pass
            time.sleep(0.1)
        ende = time.time() + warten
        while time.time() < ende:
            try:
                d, a = so.recvfrom(4096)
                r = json.loads(d).get("result") or {}
                gef[a[0]] = {"ip": a[0], "modul": str(r.get("moduleName") or ""), "mac": str(r.get("mac") or "")}
            except socket.timeout:
                pass
            except (OSError, ValueError):
                pass
    finally:
        so.close()
    WIZ["gefunden"] = sorted(gef.values(), key=lambda x: x["ip"])
    return WIZ["gefunden"]


def licht_suchen():
    """Beide Arten suchen. Eine einzelne WiZ-Lampe wird nur dann selbst eingerichtet, wenn kein WLED da ist."""
    if WIZ["suche"]:
        return {"wled": WLED_STATE.get("found"), "wiz": WIZ["gefunden"]}
    WIZ["suche"] = True
    try:
        wled = wled_discover()
        wiz = wiz_suchen()
        s = get_settings()
        if not wled and not s.get("wled_enabled") and len(wiz) == 1 and not s.get("wiz_ip"):
            save_settings({"wiz_ip": wiz[0]["ip"], "wiz_enabled": True})
            print("WiZ-Lampe gefunden und eingerichtet:", wiz[0]["ip"])
        return {"wled": wled, "wiz": wiz}
    finally:
        WIZ["suche"] = False


def licht_auto_beim_start():
    """Beim Start einmal suchen, wenn noch kein Licht eingerichtet ist (verschiedene Setups: WLED oder WiZ)."""
    time.sleep(25)
    s = get_settings()
    if s.get("wled_auto") and not (s.get("wled_enabled") and s.get("wled_ip")) and not s.get("wiz_ip"):
        try:
            licht_suchen()
        except Exception as e:
            print("Lichtsuche:", repr(e))


def wiz_testen(ip):
    """Die Lampe kurz pink blinken lassen, damit man sieht, welche es ist. Danach wie vorher."""
    alt = wiz_zustand(ip)
    if alt is None:
        return {"ok": False, "error": "Die Lampe antwortet nicht."}
    for p in ({"r": 255, "g": 0, "b": 150, "dimming": 100}, {"r": 255, "g": 0, "b": 150, "dimming": 20}) * 2:
        _wiz_setzen(ip, p)
        time.sleep(0.35)
    _wiz_zurueck(ip, alt)
    return {"ok": True}


# ---------------------------------------------------------------- Knopf "Licht an" (Startseite)
# Gemessen am 07.12.2026 auf dem Linux-Mini-PC: Ring aus = die Kameras liefern abends nur 10 Bilder/s (lange Belichtung),
# Ring hell (WiZ 4200 K, 100 %) = volle 30 Bilder/s. Die Erkennung wartet auf 3 ruhige Bilder, das spart je Pfeil ~0,2 s.
HELL_WIZ = {"state": True, "temp": 4200, "dimming": 100}


def licht_hell_zustand():
    """Ist das Licht gerade hell an? Fuer die Beschriftung des Knopfs (Licht an / Licht aus)."""
    s = get_settings()
    if s.get("wiz_enabled") and s.get("wiz_ip"):
        z = wiz_zustand(s["wiz_ip"])
        return {"geraet": "wiz", "erreichbar": z is not None,
                "hell": bool(z and z.get("state") and int(z.get("dimming") or 0) >= 90)}
    if s.get("wled_enabled") and s.get("wled_ip"):
        try:
            z = _http_json(f"http://{s['wled_ip']}/json/state", 1.0)
            return {"geraet": "wled", "erreichbar": True, "hell": bool(z.get("on") and int(z.get("bri") or 0) >= 230)}
        except Exception:
            return {"geraet": "wled", "erreichbar": False, "hell": False}
    return {"geraet": None, "erreichbar": False, "hell": False}


def licht_hell(an=True):
    """Licht hell an (bzw. aus). Beim Einschalten bekommt Home Assistant Bescheid, wenn ein Webhook eingetragen ist
    (dort legt man fest, was zum Spielabend sonst noch angeht). Die Musikbox verbindet die App getrennt (box_verbinden),
    weil das bis zu 15 s dauern kann."""
    s = get_settings()
    out = {"licht": False, "home_assistant": None}
    if _detector:
        _detector.pause_light()      # Lichtwechsel ist kein Pfeil: danach merkt sich die Erkennung das Board neu
    try:
        if s.get("wiz_enabled") and s.get("wiz_ip"):
            with WIZ["lock"]:        # laufenden Effekt abbrechen, damit er nicht den alten Zustand zurueckholt
                WIZ["lauf"] += 1
                WIZ.pop("alt", None)
                WIZ.pop("alt_nr", None)
            out["licht"] = _wiz_setzen(s["wiz_ip"], dict(HELL_WIZ) if an else {"state": False})
        elif s.get("wled_enabled") and s.get("wled_ip"):
            out["licht"] = _wled_post(s["wled_ip"], {"on": True, "bri": 255} if an else {"on": False})
    finally:
        if _detector:
            _detector.resume_light(settle=2.0)
    if an and s.get("ha_webhook_spielabend"):
        out["home_assistant"] = _ha_webhook(s["ha_webhook_spielabend"])
    out["hell"] = bool(an and out["licht"])
    return out


def wled_event(event, secs=None, nur_wiz=False):
    """nur_wiz: nur die WiZ-Party auf die echte Showlaenge bringen (WLED laeuft schon)."""
    global _wled_timer
    wz = wiz_event(event, secs) if event != "idle" else {"sent": False}
    if nur_wiz:
        return wz
    s = get_settings()
    if not s.get("wled_enabled") or not s.get("wled_ip"):
        if s.get("wiz_enabled") and s.get("wiz_ip"):
            return wz
        return {"sent": False, "reason": "Kein Licht eingerichtet"}
    key = f"wled_preset_{event}"
    if key not in s:
        return {"sent": False, "reason": "Unbekanntes Ereignis"}
    preset = s[key]
    if not preset:
        return {"sent": False, "reason": "Kein Preset"}
    # Licht-Effekte stoeren die Kameras: Erkennung so lange pausieren
    if event != "idle" and _detector:
        _detector.pause_light()
    _ziel_frei(s)   # Finish-Licht weg, sonst bleibt der eingefrorene Ring stehen
    ok = _wled_send(s["wled_ip"], preset)
    if not ok:
        wled_maybe_rediscover()
    if _wled_timer:
        _wled_timer.cancel()
    if event != "idle":
        try:  # die App schickt die Laenge des Effekts mit (passend zum Preset), sonst Einstellung
            secs = max(0.5, min(30.0, float(secs)))
        except (TypeError, ValueError):
            secs = float(s.get("wled_revert_seconds") or 6)
        _wled_timer = threading.Timer(secs, _wled_back_to_idle)
        _wled_timer.daemon = True
        _wled_timer.start()
    return {"sent": ok}


def _wled_back_to_idle():
    s = get_settings()
    if s.get("wled_preset_idle") and s.get("wled_ip"):
        _ziel_frei(s)
        _wled_send(s["wled_ip"], s["wled_preset_idle"])
    if TURN_LIGHT["color"] and s.get("wled_ip"):
        # zurueck ins Spielerlicht: kurz warten, bis die Playlist selbst im Ruhe-Preset angekommen ist
        time.sleep(0.35)
        _wled_post(s["wled_ip"], _turn_state(s))
    if ZIEL["targets"] and s.get("wled_ip") and s.get("ziel_licht"):
        time.sleep(0.35)   # Finish-Licht wieder drauf (nur die Ziel-LEDs, der Ring ist schon im Ruhe-Licht)
        _ziel_delta(s, _ziel_leds(s, ZIEL["targets"]))
    if _detector:
        _detector.resume_light()


# ---------- Spielerfarbe am Ring: leichter Farbton im LED-Band (nur Segment 0, das Board-Licht bleibt wie es ist)
TURN_LIGHT = {"color": None}


def _tint(rgb, s):
    """Farbe + Warmweiss: k = Staerke. Weiss wird etwas zurueckgenommen, damit der Strom gleich bleibt."""
    k = max(0, min(60, int(s.get("ring_strength", 30) or 0))) / 100
    if not rgb:
        return [0, 0, 0, 255]
    return [round(c * k) for c in rgb] + [round(255 * (1 - 0.4 * k))]


def _turn_state(s):
    return {"on": True, "transition": 4, "seg": [{"id": 0, "on": True, "bri": 255, "fx": 0,
                                                  "col": [_tint(TURN_LIGHT["color"], s), [0, 0, 0, 0], [0, 0, 0, 0]]}]}


def _effect_running():
    return bool(_wled_timer and _wled_timer.is_alive())


def set_turn_light(color):
    """Die App ruft das nur bei leerem Board (nach dem Ziehen). Laeuft gerade ein Effekt, kommt die Farbe danach."""
    s = get_settings()
    rgb = None  # Spielerfarbe am Ring ist entfernt (12.11.): kein Farbwechsel, keine Kamera-Pause beim Spielerwechsel
    if rgb == TURN_LIGHT["color"]:
        return {"sent": False, "same": True}
    TURN_LIGHT["color"] = rgb
    if not s.get("wled_enabled") or not s.get("wled_ip"):
        return {"sent": False, "reason": "WLED ist aus"}
    if _effect_running():
        return {"sent": False, "later": True}
    if _detector:
        _detector.pause_light()
    if rgb:
        ok = _wled_post(s["wled_ip"], _turn_state(s))
    elif s.get("wled_preset_idle"):
        ok = _wled_send(s["wled_ip"], s["wled_preset_idle"])
    else:
        ok = False
    if _detector:
        _detector.resume_light(settle=1.0)
    return {"sent": ok}


def matchdart_light(secs=3.5):
    """Herzschlag am Ring (WLED-Effekt Heartbeat), solange noch die alten Pfeile stecken. Danach zurueck ins Spielerlicht."""
    global _wled_timer
    s = get_settings()
    if s.get("matchdart_mode", "matchdart") == "aus" or not s.get("wled_enabled") or not s.get("wled_ip"):
        return {"sent": False}
    if _effect_running():
        return {"sent": False, "busy": True}
    base = _tint(TURN_LIGHT["color"], s)
    _ziel_frei(s)
    state = {"on": True, "transition": 3, "seg": [{"id": 0, "on": True, "bri": 255, "fx": 100, "sx": 150, "ix": 128, "pal": 0,
                                                   "col": [[255, 16, 48, 0], base, [0, 0, 0, 0]]}]}
    if _detector:
        _detector.pause_light()
    ok = _wled_post(s["wled_ip"], state)
    try:
        secs = max(1.0, min(8.0, float(secs)))
    except (TypeError, ValueError):
        secs = 3.5
    _wled_timer = threading.Timer(secs, _wled_back_to_idle)
    _wled_timer.daemon = True
    _wled_timer.start()
    return {"sent": ok}


# ---------- Finish-Licht: Zielfelder des Checkout-Wegs am Ring (Double gruen, Triple pink, Single cyan, Bull gold)
# Gesetzt wird nur bei leerem Board zu Beginn einer Runde und bleibt die ganze Runde gleich (stoert die Kameras nicht
# mitten im Wurf). Nur Segment 0 (Ring), das Board-Licht bleibt. Kein Strom-Problem: farbige LEDs ersetzen dort Weiss.
SEG_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
ZIEL_COL = {1: (0, 200, 255), 2: (0, 255, 40), 3: (255, 20, 150), 25: (255, 170, 0)}
ZIEL = {"targets": [], "probe": None, "shown": {}, "base": [0, 0, 0, 255]}


def _ziel_map_led(m, ang):
    """Winkel (Grad ab Mitte der 20, im Uhrzeigersinn) -> LED-Nummer, zwischen den eingemessenen Punkten verteilt."""
    n, d = int(m["n"]), (1 if m.get("dir", 1) >= 0 else -1)
    pts = sorted(((float(a) % 360, int(l)) for a, l in m["pts"]), key=lambda x: x[0])
    ang = ang % 360
    for i in range(len(pts)):
        a0, l0 = pts[i]
        a1, l1 = pts[(i + 1) % len(pts)]
        span = (a1 - a0) % 360 or 360
        if (ang - a0) % 360 <= span:
            leds = ((l1 - l0) * d) % n or n   # LEDs zwischen den beiden Punkten in Laufrichtung
            return int(round(l0 + d * leds * ((ang - a0) % 360) / span)) % n
    return int(pts[0][1]) % n


def _ziel_leds(s, targets):
    m = s.get("ziel_led_map") or {}
    if not m.get("pts") or not m.get("n"):
        return []
    k = max(10, min(100, int(s.get("ziel_hell", 60) or 60))) / 100
    col = lambda c: [round(v * k) for v in c] + [0]
    out = {}
    groups = {}
    for t in targets:
        try:
            sc, mu = int(t.get("s")), int(t.get("m"))
        except (TypeError, ValueError, AttributeError):
            continue
        if sc == 25:
            for a in (0, 90, 180, 270):   # Bull: vier kleine goldene Punkte oben, rechts, unten, links
                for da in (-2.5, 0, 2.5):
                    out[_ziel_map_led(m, a + da)] = col(ZIEL_COL[25])
        elif sc in SEG_ORDER and mu in (1, 2, 3):
            groups.setdefault(sc, [])
            if mu not in groups[sc]:
                groups[sc].append(mu)
    for sc, mus in groups.items():
        c = SEG_ORDER.index(sc) * 18
        a0, a1 = c - 6.5, c + 6.5          # nur die Mitte des Feldes, die Nachbarn bleiben weiss
        k_ = len(mus)
        for j, mu in enumerate(mus):        # zwei Ziele im selben Feld (T20 und D20): Feld geteilt
            lo, hi = a0 + (a1 - a0) * j / k_, a0 + (a1 - a0) * (j + 1) / k_
            steps = max(2, int((hi - lo) / 0.5))
            for i in range(steps + 1):
                out[_ziel_map_led(m, lo + (hi - lo) * i / steps)] = col(ZIEL_COL[mu])
    return sorted(out.items())


def _ziel_post(s, leds):
    """Nur fuer Einrichtung und Test: erst Ruhe-Licht (setzt den Ring zurueck), dann die LEDs darauf.
    Im Spiel nie (das Neuladen schaltet den Ring kurz um und stoert die Kameras), dort _ziel_delta."""
    ip = s.get("wled_ip")
    if s.get("wled_preset_idle"):
        _wled_send(ip, s["wled_preset_idle"])
    ZIEL["shown"] = {}
    if not leds:
        return True
    time.sleep(0.3)
    try:   # Grundfarbe des Rings merken (fuer das spaetere Zuruecksetzen einzelner LEDs)
        c0 = (_http_json(f"http://{ip}/json/state", 1.5).get("seg") or [{}])[0].get("col", [[0, 0, 0, 255]])[0]
        if isinstance(c0, list) and len(c0) >= 3:
            ZIEL["base"] = (list(c0) + [0])[:4]
    except Exception:
        pass
    arr = []
    for i, c in leds:
        arr += [i, c]
    ZIEL["shown"], ZIEL["frz"] = dict(leds), True
    return _wled_post(ip, {"seg": [{"id": 0, "i": arr}]})


def _ziel_base(s):
    """Grundfarbe des Rings (Warmweiss aus dem Ruhe-Preset) einmal lesen, damit eine LED genau so zurueckgeht."""
    if ZIEL.get("base_ok"):
        return
    try:
        c0 = (_http_json(f"http://{s.get('wled_ip')}/json/state", 1.5).get("seg") or [{}])[0].get("col", [[0, 0, 0, 255]])[0]
        if isinstance(c0, list) and len(c0) >= 3:
            ZIEL["base"] = (list(c0) + [0])[:4]
            ZIEL["base_ok"] = True
    except Exception:
        pass


def _ziel_delta(s, leds):
    """Im Spiel immer so (seit 25.11.): der Ring bleibt warmweiss auf gleicher Helligkeit, nur die Ziel-LEDs sind farbig.
    WLED friert den Ring ein, sobald einzelne LEDs gesetzt werden, und macht dabei alle anderen schwarz. Darum geht
    immer das ganze Bild raus: Warmweiss in wenigen Bereichen, dazwischen die Ziel-LEDs. Ohne Ziel wird der Ring
    wieder freigegeben und leuchtet weiter im selben Warmweiss. Kein Neuladen, kein Aus und An, keine Kamera-Pause."""
    new = dict(leds)
    ip = s.get("wled_ip")
    if not new:
        if not ZIEL["shown"] and not ZIEL.get("frz"):
            return True
        ZIEL["shown"], ZIEL["frz"] = {}, False
        return _wled_post(ip, {"seg": [{"id": 0, "frz": False}]})
    if new == ZIEL["shown"] and ZIEL.get("frz"):
        return True
    if not ZIEL.get("frz"):
        ZIEL["base_ok"] = False   # Ring laeuft frei: Grundfarbe frisch lesen (Ruhe-Preset koennte geaendert sein)
    _ziel_base(s)
    n = int((s.get("ziel_led_map") or {}).get("n") or 268)
    arr, i = [], 0
    while i < n:
        c = new.get(i, ZIEL["base"])
        j = i + 1
        while j < n and new.get(j, ZIEL["base"]) == c:
            j += 1
        arr += [i, c] if j == i + 1 else [i, j, c]   # [Start, Ende (ohne), Farbe]
        i = j
    ZIEL["shown"], ZIEL["frz"] = new, True
    return _wled_post(ip, {"seg": [{"id": 0, "i": arr}]})


def _ziel_frei(s):
    """Vor einem Effekt-Preset: eingefrorenen Ring freigeben, sonst bleibt der Effekt stehen."""
    if ZIEL.get("frz") and s.get("wled_ip"):
        _wled_post(s["wled_ip"], {"seg": [{"id": 0, "frz": False}]})
    ZIEL["shown"], ZIEL["frz"] = {}, False


def _ziel_apply(s):
    """Zu Beginn einer Runde (Board leer): nur die Ziel-LEDs umfaerben. Die Erkennung schaut kurz weg und nimmt danach
    das neue Bild als leeres Board (wie bisher), damit die neue Farbe nie als Pfeil zaehlt."""
    leds = _ziel_leds(s, ZIEL["targets"]) if s.get("ziel_licht") else []
    if dict(leds) == ZIEL["shown"] and (leds or not ZIEL.get("frz")):
        return True
    if _detector:
        _detector.pause_light()
    ok = _ziel_delta(s, leds)
    if _detector:
        _detector.resume_light(settle=1.0)
    return ok


def ziel_light(targets, live=False):
    """Die App schickt zu Beginn jeder Runde (Board leer) den Checkout-Weg, [] = kein Finish moeglich.
    live=True: mitten in der Runde nach einem erkannten Pfeil, dann nur die geaenderten LEDs, ohne Kamera-Pause."""
    s = get_settings()
    t = [{"s": int(x.get("s", 0)), "m": int(x.get("m", 1))} for x in (targets or []) if isinstance(x, dict)][:3]
    if not s.get("ziel_licht") or not (s.get("ziel_led_map") or {}).get("pts"):
        t = []
    if t == ZIEL["targets"] and not (not t and ZIEL.get("frz")):   # leer, aber Ring noch eingefroren (z. B. nach dem Test): freigeben
        return {"sent": False, "same": True}
    ZIEL["targets"] = t
    if not s.get("wled_enabled") or not s.get("wled_ip"):
        return {"sent": False, "reason": "WLED ist aus"}
    if _effect_running():
        return {"sent": False, "later": True}   # kommt nach dem Effekt (_wled_back_to_idle)
    if live and s.get("ziel_licht"):
        return {"sent": _ziel_delta(s, _ziel_leds(s, t)), "live": True}
    return {"sent": _ziel_apply(s)}


def leg_ende_log(b):
    """Fuer die Auswertung Licht gegen Erkennung: Leg-Ende mit Zeit ins Testprotokoll."""
    if not camlib or not hasattr(camlib, "write_testlog_line"):
        return {"ok": False}
    s = get_settings()
    camlib.write_testlog_line({"t": time.time(), "type": "leg_ende", "game_id": str(b.get("game_id") or "")[:40],
                               "leg": int(b.get("leg") or 0), "gewinner": str(b.get("gewinner") or "")[:60],
                               "finish": int(b.get("finish") or 0),
                               "ziel_licht": bool(s.get("ziel_licht") and (s.get("ziel_led_map") or {}).get("pts")),
                               "ziel_dyn": bool(s.get("ziel_dyn")), "ziel_hell": s.get("ziel_hell")})
    return {"ok": True}


def ziel_probe(led):
    """Einrichtung: drei LEDs rot um 'led' (None = zurueck). Liefert die Zahl der LEDs im Ring."""
    s = get_settings()
    if not s.get("wled_ip"):
        raise ValueError("Kein LED-Ring gefunden (WLED-IP fehlt).")
    n = 0
    try:
        st = _http_json(f"http://{s['wled_ip']}/json/state", 2)
        n = int((st.get("seg") or [{}])[0].get("len") or 0)
    except Exception:
        pass
    n = n or int((s.get("ziel_led_map") or {}).get("n") or 268)
    if led is None:
        ZIEL["probe"] = None
        ZIEL["targets"] = []
        _ziel_post(s, [])
        return {"n": n}
    led = int(led) % n
    ZIEL["probe"] = led
    _ziel_post(s, [((led + d) % n, [255, 0, 0, 0]) for d in (-1, 0, 1)])
    return {"n": n, "led": led}


def ziel_test(targets):
    """Einrichtung: einen Beispielweg zeigen, ohne Spiel."""
    s = get_settings()
    t = [{"s": int(x.get("s", 0)), "m": int(x.get("m", 1))} for x in (targets or []) if isinstance(x, dict)][:3]
    return {"sent": _ziel_delta(s, _ziel_leds(dict(s, ziel_licht=True), t))}   # genau wie im Spiel
