"""Teil von server.py: Musik (Home Assistant), Musik leiser, Bluetooth-Box.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Musik (Home Assistant)
# Das Tablet zeigt, was auf dem Lautsprecher laeuft (Cover, Titel, Interpret, Restzeit) und steuert ihn: weiter, zurueck,
# Pause, lauter, leiser, Radiosender. Alles geht ueber Home Assistant; der Dart-PC reicht nur weiter.
HA_KEY_FILE = os.path.join(BASE, "ha-schluessel.txt")   # nur auf dem Dart-PC, nie im Chat oder auf GitHub
MUSIK = {"bild": None, "bild_url": "", "lock": threading.Lock()}


def ha_key():
    try:
        with open(HA_KEY_FILE, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def ha_url():
    s = get_settings()
    u = str(s.get("musik_ha_url") or "").strip()
    if not u:   # die Feierabend-Webhooks kennen die Adresse schon
        m = re.match(r"(https?://[^/]+)", str(s.get("ha_webhook_feierabend") or ""))
        u = m.group(1) if m else ""
    return u.rstrip("/")


def _ha(method, path, body=None, timeout=4, roh=False):
    u, k = ha_url(), ha_key()
    if not u or not k:
        raise ValueError("Home Assistant ist noch nicht eingerichtet.")
    req = urllib.request.Request(u + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + k, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            data = r.read()
            return (data, r.headers.get("Content-Type", "")) if roh else (json.loads(data or b"null"))
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise ValueError("Home Assistant kennt den Schlüssel nicht. Bitte neu eintragen.")
        raise ValueError(f"Home Assistant antwortet mit Fehler {e.code}.")
    except (urllib.error.URLError, OSError):
        raise ValueError("Home Assistant ist nicht erreichbar.")


def musik_einrichten(url=None, key=None, player=None):
    s = {}
    if url is not None:
        url = str(url).strip().rstrip("/")
        if url and not re.match(r"^https?://[A-Za-z0-9.\-\[\]:]+$", url):
            return {"ok": False, "error": "Adresse wie http://192.168.1.20:8123 eingeben."}
        s["musik_ha_url"] = url
    if player is not None:
        player = str(player).strip()
        if player and not re.match(r"^media_player\.[a-z0-9_]+$", player):
            return {"ok": False, "error": "Unbekannter Lautsprecher."}
        s["musik_player"] = player
    if s:
        save_settings(s)
    if key is not None:
        key = str(key).strip()
        if key and (len(key) > 400 or not re.match(r"^[A-Za-z0-9._-]+$", key)):
            return {"ok": False, "error": "Das sieht nicht wie ein Home-Assistant-Schlüssel aus."}
        if key:
            with open(HA_KEY_FILE, "w", encoding="utf-8") as f:
                f.write(key)
        elif os.path.exists(HA_KEY_FILE):
            os.remove(HA_KEY_FILE)
    return {"ok": True, **musik_info()}


def musik_info():
    """Fuer die Einrichtung: Adresse, Schluessel da?, Lautsprecherliste."""
    out = {"url": ha_url(), "hat_key": bool(ha_key()), "player": get_settings().get("musik_player") or "", "players": []}
    if out["url"] and out["hat_key"]:
        try:
            out["players"] = sorted(({"id": x["entity_id"], "name": (x.get("attributes") or {}).get("friendly_name") or x["entity_id"],
                                      "state": x.get("state")} for x in _ha("GET", "/api/states")
                                     if str(x.get("entity_id", "")).startswith("media_player.")), key=lambda x: x["name"].lower())
            out["ok"] = True
        except ValueError as e:
            out["error"] = str(e)
    return out


def musik_status():
    pl = get_settings().get("musik_player") or ""
    if not (ha_url() and ha_key() and pl):
        return {"eingerichtet": False}
    try:
        x = _ha("GET", "/api/states/" + pl, timeout=3)
    except ValueError as e:
        return {"eingerichtet": True, "fehler": str(e)}
    a = x.get("attributes") or {}
    bild = a.get("entity_picture") or ""
    if bild != MUSIK["bild_url"]:
        MUSIK["bild_url"], MUSIK["bild"] = bild, None
    return {"eingerichtet": True, "zustand": x.get("state"), "name": a.get("friendly_name") or pl,
            "titel": a.get("media_title") or "", "interpret": a.get("media_artist") or a.get("media_album_artist") or "",
            "album": a.get("media_album_name") or "", "app": a.get("app_name") or "",
            "dauer": a.get("media_duration"), "pos": a.get("media_position"), "pos_zeit": a.get("media_position_updated_at"),
            "laut": a.get("volume_level"), "stumm": bool(a.get("is_volume_muted")),
            "bild": ("/api/musik/bild?v=" + hashlib.md5(bild.encode()).hexdigest()[:10]) if bild else "",
            "sender": get_settings().get("musik_sender") or [], "jetzt": time.time()}


def _ma_eintrag():
    """Config-Entry von Music Assistant in Home Assistant (None: nicht eingerichtet)."""
    try:
        for e in _ha("GET", "/api/config/config_entries/entry", timeout=5) or []:
            if e.get("domain") == "music_assistant" and e.get("state") == "loaded":
                return e.get("entry_id")
    except ValueError:
        pass
    return None


def _ma_player(pl):
    """Music Assistant legt fuer jeden Lautsprecher einen eigenen Player an. Den passenden zum gewaehlten finden
    (gleicher Name), sonst den gewaehlten selbst nehmen."""
    try:
        alle = _ha("GET", "/api/states", timeout=5)
    except ValueError:
        return pl
    name = next(((x.get("attributes") or {}).get("friendly_name") for x in alle if x.get("entity_id") == pl), None)
    for x in alle:
        a = x.get("attributes") or {}
        if str(x.get("entity_id", "")).startswith("media_player.") and "mass_player_type" in a and a.get("friendly_name") == name:
            return x["entity_id"]
    return pl


def musik_playlists():
    """Playlists aus Music Assistant (z. B. die eigenen von YouTube Music). Leer mit Hinweis, wenn MA fehlt."""
    eid = _ma_eintrag()
    if not eid:
        return {"ok": True, "ma": False, "playlists": []}
    r = _ha("POST", "/api/services/music_assistant/get_library?return_response",
            {"config_entry_id": eid, "media_type": "playlist", "limit": 200, "order_by": "name"}, timeout=20)
    items = ((r or {}).get("service_response") or {}).get("items") or []
    out = []
    for i in items:
        bild = i.get("image") or ""
        out.append({"name": i.get("name") or "?", "uri": i.get("uri") or "", "bild": bild if str(bild).startswith("http") else "",
                    "quelle": ", ".join(sorted({str(m.get("provider_domain") or m.get("provider_instance") or "")
                                               for m in (i.get("provider_mappings") or []) if isinstance(m, dict)} - {""}))})
    return {"ok": True, "ma": True, "playlists": [x for x in out if x["uri"]]}


def musik_bild():
    """Cover vom Home Assistant holen (das Tablet kommt selbst nicht an Home Assistant heran)."""
    with MUSIK["lock"]:
        if MUSIK["bild"]:
            return MUSIK["bild"]
        u = MUSIK["bild_url"]
        if not u:
            return None
        if u.startswith("/"):
            data, ct = _ha("GET", u, timeout=5, roh=True)
        else:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Dartrunde"}), timeout=5) as r:
                data, ct = r.read(2_000_000), r.headers.get("Content-Type", "image/jpeg")
        if not str(ct).startswith("image/"):
            return None
        MUSIK["bild"] = (data, ct)
        return MUSIK["bild"]


def musik_befehl(b):
    pl = get_settings().get("musik_player") or ""
    if not pl:
        raise ValueError("Noch kein Lautsprecher gewählt.")
    was = str(b.get("was") or "")
    einfach = {"pause": "media_play_pause", "weiter": "media_next_track", "zurueck": "media_previous_track",
               "play": "media_play", "stopp": "media_pause", "aus": "turn_off"}
    if was in einfach:
        _ha("POST", "/api/services/media_player/" + einfach[was], {"entity_id": pl})
    elif was in ("lauter", "leiser", "laut"):
        if was == "laut":
            v = float(b.get("wert"))
        else:
            cur = (_ha("GET", "/api/states/" + pl).get("attributes") or {}).get("volume_level") or 0
            v = float(cur) + (0.05 if was == "lauter" else -0.05)
        _ha("POST", "/api/services/media_player/volume_set", {"entity_id": pl, "volume_level": round(max(0.0, min(1.0, v)), 2)})
    elif was == "stumm":
        _ha("POST", "/api/services/media_player/volume_mute", {"entity_id": pl, "is_volume_muted": bool(b.get("wert"))})
    elif was == "playlist":
        # Music Assistant (YouTube Music, Spotify ...): ueber den eigenen MA-Player desselben Lautsprechers abspielen
        uri = str(b.get("uri") or "")
        if not re.match(r"^[a-z0-9_\-]+://\S{1,300}$", uri):
            raise ValueError("Ungültige Playlist.")
        _ha("POST", "/api/services/music_assistant/play_media",
            {"entity_id": _ma_player(pl), "media_id": uri, "media_type": "playlist", "enqueue": "replace"}, timeout=15)
    elif was == "sender":
        url = str(b.get("url") or "")
        if not re.match(r"^https?://\S{4,400}$", url):
            raise ValueError("Ungültige Senderadresse.")
        _ha("POST", "/api/services/media_player/play_media", {"entity_id": pl, "media_content_id": url, "media_content_type": "music"}, timeout=8)
    else:
        raise ValueError("Unbekannter Befehl.")
    return {"ok": True}



# ---------------------------------------------------------------- Musik leiser waehrend der Ansagen (Linux)
# Die Dartrunde spielt die Ansagen im Browser, die Musik kommt von der Spotify-App am Dart-PC (Spotify Connect) ueber dieselbe Box.
# Waehrend eine Ansage laeuft, senkt der Server die Lautstaerke der Musik-Streams und hebt sie danach sanft wieder an.
DUCK = {"lock": threading.Lock(), "orig": {}, "an": False, "timer": None, "gen": 0}
DUCK_APPS = re.compile(r"spotify|librespot", re.I)


def _ton_tool():
    """Lautstaerke-Werkzeug: "pactl" (PulseAudio/PipeWire) oder "wpctl" (PipeWire, bei Ubuntu schon dabei). None: keins."""
    if shutil.which("pactl"):
        return "pactl"
    if shutil.which("wpctl") and shutil.which("pw-dump"):
        return "wpctl"
    return None


def _pw_objekte():
    """Alle PipeWire-Objekte (pw-dump, JSON)."""
    out = subprocess.run(["pw-dump"], capture_output=True, text=True, timeout=5)
    return json.loads(out.stdout or "[]")


def _pw_props(o):
    return (o.get("info") or {}).get("props") or {}


def _pactl_streams():
    """Musik-Streams (Spotify) als {Index: Lautstaerke in Prozent}. Leer, wenn kein Werkzeug da ist."""
    res = {}
    tool = _ton_tool()
    if tool == "wpctl":
        for o in _pw_objekte():
            pr = _pw_props(o)
            if pr.get("media.class") != "Stream/Output/Audio" or not DUCK_APPS.search(" ".join(
                    str(pr.get(k, "")) for k in ("application.name", "application.process.binary", "media.name", "node.name"))):
                continue
            out = subprocess.run(["wpctl", "get-volume", str(o["id"])], capture_output=True, text=True, timeout=3)
            m = re.search(r"Volume:\s*([0-9.]+)", out.stdout or "")
            if m:
                res[o["id"]] = int(round(float(m.group(1)) * 100))
        return res
    if tool != "pactl":
        return res
    out = subprocess.run(["pactl", "-f", "json", "list", "sink-inputs"], capture_output=True, text=True, timeout=3)
    for si in json.loads(out.stdout or "[]"):
        pr = si.get("properties") or {}
        if not DUCK_APPS.search(" ".join(str(pr.get(k, "")) for k in ("application.name", "application.process.binary", "media.name"))):
            continue
        vols = [v.get("value_percent", "100%") for v in (si.get("volume") or {}).values()]
        try:
            res[si["index"]] = int(str(vols[0]).rstrip("%")) if vols else 100
        except (ValueError, KeyError):
            continue
    return res


def _pactl_vol(idx, prozent):
    if _ton_tool() == "wpctl":
        subprocess.run(["wpctl", "set-volume", str(idx), f"{max(0, int(prozent)) / 100:.2f}"], capture_output=True, timeout=3)
    else:
        subprocess.run(["pactl", "set-sink-input-volume", str(idx), f"{int(prozent)}%"], capture_output=True, timeout=3)


def musik_ducken(an):
    """True: Musik absenken. False: sanft wieder auf die vorherige Lautstaerke."""
    if os.name == "nt" or not _ton_tool() or not get_settings().get("box_ducken"):
        return {"ok": True, "aktiv": False}
    pegel = max(5, min(100, int(get_settings().get("box_ducken_pegel") or 70)))
    with DUCK["lock"]:
        DUCK["gen"] += 1
        gen = DUCK["gen"]
        if DUCK["timer"]:
            DUCK["timer"].cancel()
            DUCK["timer"] = None
        try:
            if an:
                for idx, v in _pactl_streams().items():
                    DUCK["orig"].setdefault(idx, v)   # Ausgangslautstaerke nur beim ersten Mal merken
                    _pactl_vol(idx, DUCK["orig"][idx] * pegel // 100)
                # Sicherung: kommt "aus" nie an (Browser zu), geht die Musik nach 40 s trotzdem wieder hoch
                DUCK["timer"] = threading.Timer(40, lambda: musik_ducken(False))
                DUCK["timer"].daemon = True
                DUCK["timer"].start()
            else:
                threading.Thread(target=_duck_hoch, args=(dict(DUCK["orig"]), pegel, gen), daemon=True).start()
        except (OSError, ValueError, subprocess.SubprocessError):
            return {"ok": False, "aktiv": False}
    return {"ok": True, "aktiv": True}


def _duck_hoch(orig, pegel, gen):
    """Lautstaerke in 6 Schritten (~0,8 s) von 'abgesenkt' auf 'vorher' heben. Kommt eine neue Ansage, brechen wir ab."""
    try:
        vorhandene = _pactl_streams()
        for schritt in range(1, 7):
            if DUCK["gen"] != gen:
                return
            for idx, v in orig.items():
                if idx in vorhandene:
                    tief = v * pegel // 100
                    _pactl_vol(idx, tief + (v - tief) * schritt // 6)
            time.sleep(0.13)
        with DUCK["lock"]:
            if DUCK["gen"] == gen:
                DUCK["orig"] = {}
    except (OSError, ValueError, subprocess.SubprocessError):
        pass



# ---------------------------------------------------------------- Bluetooth-Box einrichten (Linux, nur am Dart-PC selbst)
BOX = {"lock": threading.Lock()}


def _box_cmd(args, timeout=10):
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.SubprocessError):
        raise ValueError("Ein Systembefehl ist nicht gelaufen (" + os.path.basename(args[0]) + "). Bitte noch einmal versuchen.")
    return (r.stdout or "") + (r.stderr or ""), r.returncode


def _box_senke():
    """Name der Bluetooth-Ausgabe (bluez...), sonst leer."""
    if _ton_tool() == "wpctl":
        for o in _pw_objekte():
            pr = _pw_props(o)
            if pr.get("media.class") == "Audio/Sink" and str(pr.get("node.name", "")).startswith("bluez"):
                return pr["node.name"]
        return ""
    out, _ = _box_cmd(["pactl", "list", "short", "sinks"], 5)
    for z in out.splitlines():
        t = z.split("\t")
        if len(t) > 1 and t[1].startswith("bluez"):
            return t[1]
    return ""


def _box_standard():
    """Name der Standard-Ausgabe."""
    if _ton_tool() == "wpctl":
        for o in _pw_objekte():
            if o.get("type") == "PipeWire:Interface:Metadata":
                for m in o.get("metadata") or []:
                    if m.get("key") == "default.audio.sink":
                        v = m.get("value")
                        return str(v.get("name", "") if isinstance(v, dict) else v or "")
        return ""
    return _box_cmd(["pactl", "get-default-sink"], 5)[0].strip()


def _box_als_ausgabe(senke):
    """Box auf gute Tonqualitaet (A2DP) stellen und zur Standard-Ausgabe machen."""
    if _ton_tool() == "wpctl":
        objs = _pw_objekte()
        for o in objs:
            pr = _pw_props(o)
            if pr.get("media.class") == "Audio/Device" and str(pr.get("device.name", "")).startswith("bluez"):
                for prof in ((o.get("info") or {}).get("params") or {}).get("EnumProfile") or []:
                    if str(prof.get("name", "")).startswith("a2dp"):
                        _box_cmd(["wpctl", "set-profile", str(o["id"]), str(prof.get("index"))], 5)
                        break
        for o in objs:
            if _pw_props(o).get("node.name") == senke:
                _box_cmd(["wpctl", "set-default", str(o["id"])], 5)
        return
    karte = ""
    for z in _box_cmd(["pactl", "list", "short", "cards"], 5)[0].splitlines():
        t = z.split("\t")
        if len(t) > 1 and t[1].startswith("bluez"):
            karte = t[1]
    if karte:
        for prof in ("a2dp-sink", "a2dp_sink"):
            if _box_cmd(["pactl", "set-card-profile", karte, prof], 5)[1] == 0:
                break
    _box_cmd(["pactl", "set-default-sink", senke], 5)


def box_status():
    if os.name == "nt":
        return {"moeglich": False}
    fehlt = [] if shutil.which("bluetoothctl") else ["bluez"]
    if not _ton_tool():
        fehlt.append("pulseaudio-utils")
    st = {"moeglich": True, "fehlt": fehlt, "adapter": False, "box": "", "ausgabe": False, "spotify": False,
          "ducken": bool(get_settings().get("box_ducken"))}
    if "bluez" not in fehlt:
        try:
            out, _ = _box_cmd(["bluetoothctl", "show"], 5)
            st["adapter"] = "Powered" in out
            for z in _box_cmd(["bluetoothctl", "devices", "Connected"], 5)[0].splitlines():
                m = re.match(r"Device ([0-9A-F:]{17}) (.+)", z)
                if m:
                    st["box"] = m.group(2)
        except (OSError, subprocess.SubprocessError):
            pass
    if "pulseaudio-utils" not in fehlt:
        try:
            st["ausgabe"] = _box_standard().startswith("bluez")
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
    st["spotify"], st["spotify_laeuft"] = _spotify_app()
    st["ducken"] = bool(get_settings().get("box_ducken"))
    return st


def box_suchen():
    """Bluetooth-Geraete in der Naehe (12 s), nur solche mit Namen."""
    if os.name == "nt" or not shutil.which("bluetoothctl"):
        raise ValueError("Bluetooth-Werkzeug fehlt (bluez).")
    with BOX["lock"]:
        _box_cmd(["bluetoothctl", "power", "on"], 5)
        _box_cmd(["bluetoothctl", "--timeout", "12", "scan", "on"], 20)
        out, _ = _box_cmd(["bluetoothctl", "devices"], 5)
    res = []
    for z in out.splitlines():
        m = re.match(r"Device ([0-9A-F:]{17}) (.+)", z)
        if m and m.group(2).replace("-", ":") != m.group(1):
            res.append({"mac": m.group(1), "name": m.group(2)[:60]})
    return {"geraete": res}


def box_verbinden():
    """Knopf "Licht an": die schon gekoppelte Box verbinden und als Ausgabe nehmen. Ist schon eine verbunden, bleibt
    alles, wie es ist. Ohne Bluetooth (z. B. Windows) oder ohne gekoppelte Box: still nichts tun ("still")."""
    if os.name == "nt" or not shutil.which("bluetoothctl") or not _ton_tool():
        return {"ok": False, "still": True}
    geraete = lambda art: re.findall(r"Device ([0-9A-F:]{17})", _box_cmd(["bluetoothctl", "devices", art], 5)[0])
    with BOX["lock"]:
        if not geraete("Connected"):
            gekoppelt = geraete("Paired")
            if not gekoppelt:
                return {"ok": False, "still": True}
            _box_cmd(["bluetoothctl", "power", "on"], 5)
            for mac in gekoppelt:
                out, rc = _box_cmd(["bluetoothctl", "connect", mac], 15)
                if rc == 0 or "successful" in out.lower():
                    break
            else:
                return {"ok": False, "fehler": "Musikbox nicht gefunden. Ist sie an?"}
        senke = ""
        for _ in range(10):
            senke = _box_senke()
            if senke:
                break
            time.sleep(1)
        if not senke:
            return {"ok": False, "fehler": "Musikbox verbunden, aber noch nicht als Lautsprecher da. Gleich nochmal versuchen."}
        if not _box_standard().startswith("bluez"):
            _box_als_ausgabe(senke)
    return {"ok": True}


def box_koppeln(mac):
    if os.name == "nt" or not shutil.which("bluetoothctl") or not _ton_tool():
        raise ValueError("Es fehlen Programme (bluez, pulseaudio-utils).")
    mac = str(mac or "").upper()
    if not re.match(r"^[0-9A-F]{2}(:[0-9A-F]{2}){5}$", mac):
        raise ValueError("Ungültige Adresse.")
    with BOX["lock"]:
        _box_cmd(["bluetoothctl", "pair", mac], 25)    # schon gekoppelte Boxen melden einen Fehler: egal
        _box_cmd(["bluetoothctl", "trust", mac], 5)
        out, rc = _box_cmd(["bluetoothctl", "connect", mac], 25)
        if rc != 0 and "successful" not in out.lower():
            raise ValueError("Verbindung fehlgeschlagen. Ist die Box im Kopplungsmodus (Bluetooth-Taste halten, bis sie blinkt)?")
        senke = ""
        for _ in range(20):
            senke = _box_senke()
            if senke:
                break
            time.sleep(1)
        if not senke:
            raise ValueError("Die Box verbindet, taucht aber nicht als Ausgabe auf. Fehlt das Bluetooth-Audio-Paket (pulseaudio-module-bluetooth oder libspa-0.2-bluetooth)?")
        _box_als_ausgabe(senke)
    return {"ok": True}


def _spotify_app():
    """Offizielle Spotify-App am Dart-PC: (installiert, laeuft). Ist sie da, startet sie ab jetzt mit dem PC
    (Autostart-Eintrag) und die Musik wird bei Ansagen leiser. Nachgebaute Empfaenger wie spotifyd/librespot
    sperrt Spotify seit 2025 fuer neuere Konten ("audio key error"), darum nur noch die offizielle App."""
    exe = shutil.which("spotify") or ("/snap/bin/spotify" if os.path.exists("/snap/bin/spotify") else "")
    if not exe:
        return False, False
    auto = os.path.expanduser("~/.config/autostart/spotify-dartrunde.desktop")
    try:
        if not os.path.exists(auto):
            os.makedirs(os.path.dirname(auto), exist_ok=True)
            with open(auto, "w", encoding="utf-8") as f:
                f.write(f"[Desktop Entry]\nType=Application\nName=Spotify (fuer Dartrunde)\nExec={exe}\nTerminal=false\n"
                        "X-GNOME-Autostart-enabled=true\n")
        if not get_settings().get("box_ducken"):
            save_settings({"box_ducken": True})
    except OSError:
        pass
    try:
        laeuft = subprocess.run(["pgrep", "-x", "spotify"], capture_output=True, timeout=3).returncode == 0
    except (OSError, subprocess.SubprocessError):
        laeuft = False
    return True, laeuft


def musik_sender_suchen(q):
    """Radiosender suchen (radio-browser.info, frei und ohne Anmeldung). Beliebteste zuerst."""
    q = str(q or "").strip()[:60]
    if len(q) < 2:
        return []
    from urllib.parse import quote
    for host in ("de1.api.radio-browser.info", "de2.api.radio-browser.info", "all.api.radio-browser.info"):
        try:
            u = f"https://{host}/json/stations/search?name={quote(q)}&limit=24&hidebroken=true&order=clickcount&reverse=true"
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Dartrunde/1.0"}), timeout=6) as r:
                rows = json.loads(r.read())
            return [{"name": str(x.get("name") or "").strip()[:60], "url": x.get("url_resolved") or x.get("url"),
                     "bild": x.get("favicon") or "", "land": x.get("countrycode") or "", "info": (x.get("tags") or "")[:60]}
                    for x in rows if (x.get("url_resolved") or x.get("url"))]
        except Exception:
            continue
    raise ValueError("Die Sendersuche ist gerade nicht erreichbar.")


def musik_sender_merken(b):
    """Lieblingssender: hinzufuegen (name, url, bild) oder entfernen (weg: url)."""
    liste = [x for x in (get_settings().get("musik_sender") or []) if isinstance(x, dict)]
    if b.get("weg"):
        liste = [x for x in liste if x.get("url") != b.get("weg")]
    else:
        url = str(b.get("url") or "")
        if not re.match(r"^https?://\S{4,400}$", url):
            raise ValueError("Ungültige Senderadresse.")
        bild = str(b.get("bild") or "")
        liste = [x for x in liste if x.get("url") != url] + [{"name": str(b.get("name") or "Sender")[:60], "url": url,
                                                                 "bild": bild if re.match(r"^https?://\S{4,400}$", bild) else ""}]
    save_settings({"musik_sender": liste[-12:]})
    return {"ok": True, "sender": liste[-12:]}


def heim_zert():
    """(cert, key) fuer https im Heimnetz, bei Bedarf neu (neue Adresse, bald abgelaufen). None ohne 'cryptography'."""
    if not _pip_import("cryptography", "cryptography"):
        return None
    try:
        import datetime
        from cryptography import x509
        from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        now = datetime.datetime.now(datetime.timezone.utc)
        pem = lambda k: k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        if os.path.exists(HEIM_CA) and os.path.exists(HEIM_CA_KEY):
            with open(HEIM_CA, "rb") as f:
                ca = x509.load_pem_x509_certificate(f.read())
            with open(HEIM_CA_KEY, "rb") as f:
                ca_key = serialization.load_pem_private_key(f.read(), None)
        else:
            ca_key = ec.generate_private_key(ec.SECP256R1())
            name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"Dartrunde Heimnetz {socket.gethostname()[:20]}"),
                              x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Dartrunde")])
            ca = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(ca_key.public_key())
                  .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
                  .not_valid_after(now + datetime.timedelta(days=3650))
                  .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
                  .add_extension(x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True, content_commitment=False,
                                               key_encipherment=False, data_encipherment=False, key_agreement=False,
                                               encipher_only=False, decipher_only=False), critical=True)
                  .add_extension(x509.SubjectKeyIdentifier.from_public_key(ca_key.public_key()), critical=False)
                  .sign(ca_key, hashes.SHA256()))
            with open(HEIM_CA_KEY, "wb") as f:
                f.write(pem(ca_key))
            with open(HEIM_CA, "wb") as f:
                f.write(ca.public_bytes(serialization.Encoding.PEM))
            for alt in (HEIM_CERT, HEIM_KEY):
                if os.path.exists(alt):
                    os.remove(alt)
        ips = sorted(set(local_ips()) | {"127.0.0.1"})
        host = socket.gethostname()
        if os.path.exists(HEIM_CERT) and os.path.exists(HEIM_KEY):
            with open(HEIM_CERT, "rb") as f:
                c = x509.load_pem_x509_certificate(f.read())
            try:
                da = {str(a) for a in c.extensions.get_extension_for_class(x509.SubjectAlternativeName).value.get_values_for_type(x509.IPAddress)}
            except Exception:
                da = set()
            ende = getattr(c, "not_valid_after_utc", None) or c.not_valid_after.replace(tzinfo=datetime.timezone.utc)
            if set(ips) <= da and ende - now > datetime.timedelta(days=30):
                return HEIM_CERT, HEIM_KEY
        k = ec.generate_private_key(ec.SECP256R1())
        sans = [x509.IPAddress(ipaddress.ip_address(i)) for i in ips] + [x509.DNSName("localhost")]
        if re.fullmatch(r"[A-Za-z0-9-]{1,63}", host or ""):
            sans += [x509.DNSName(host), x509.DNSName(host + ".local"), x509.DNSName(host + ".fritz.box")]
        c = (x509.CertificateBuilder().subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Dartrunde")]))
             .issuer_name(ca.subject).public_key(k.public_key()).serial_number(x509.random_serial_number())
             .not_valid_before(now - datetime.timedelta(days=1)).not_valid_after(now + datetime.timedelta(days=800))   # Apple: hoechstens 825 Tage
             .add_extension(x509.SubjectAlternativeName(sans), critical=False)
             .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
             .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
             .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
             .sign(ca_key, hashes.SHA256()))
        with open(HEIM_KEY, "wb") as f:
            f.write(pem(k))
        with open(HEIM_CERT, "wb") as f:
            f.write(c.public_bytes(serialization.Encoding.PEM) + ca.public_bytes(serialization.Encoding.PEM))
        return HEIM_CERT, HEIM_KEY
    except Exception as e:
        print("https im Heimnetz geht nicht:", e)
        return None


def heim_https_start():
    """Zweiter Eingang mit https (gleiche App, gleiche Rechte). Nur wenn die Handy-Steuerung im Heimnetz an ist."""
    z = heim_zert()
    if not z:
        return
    try:
        ctx = _ssl.SSLContext(_ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(*z)

        class TlsHandler(Handler):
            timeout = 60   # haengender Handschlag blockiert nur seinen eigenen Faden

        srv = ThreadingHTTPServer(("0.0.0.0", TLS_PORT), TlsHandler)
        # Handschlag erst im Faden der Anfrage, nicht beim Annehmen (sonst haelt ein langsames Geraet alle auf)
        srv.socket = ctx.wrap_socket(srv.socket, server_side=True, do_handshake_on_connect=False)
        HEIM["an"] = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    except Exception as e:
        print("https im Heimnetz geht nicht:", e)


def linie_anmelden():
    tok = secrets.token_urlsafe(18)
    t = linie_tokens()
    t[tok] = {"t": time.time()}
    save_settings({"linie_tokens": dict(sorted(t.items(), key=lambda kv: kv[1]["t"])[-LINIE_MAX:])})
    remote_cmd({"type": "paired", "linie": True})
    return tok


def remote_cmd(cmd):
    with REMOTE["lock"]:
        c = {"id": REMOTE["next"], "t": time.time(), **cmd}
        REMOTE["next"] += 1
        REMOTE["cmds"] = (REMOTE["cmds"] + [c])[-100:]
        REMOTE_BEFEHL_NEU.notify_all()
    return c


def remote_cmds_since(since):
    with REMOTE["lock"]:
        if since > REMOTE["next"] - 1:
            since = 0  # Server wurde neu gestartet
        # Befehle, die aelter als 30 s sind, nicht mehr ausfuehren (z. B. TV war aus)
        return [c for c in REMOTE["cmds"] if c["id"] > since and time.time() - c["t"] < 30], REMOTE["next"] - 1


def local_ips():
    out = []
    for n in _local_networks():
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("10.255.255.255", 1))
            out.append(s.getsockname()[0])
            s.close()
        except Exception:
            pass
    ips = set(out)
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            a = ipaddress.ip_address(info[4][0])
            if a.is_private and not a.is_loopback and not info[4][0].startswith("169.254."):
                ips.add(info[4][0])
    except Exception:
        pass
    return sorted(ips)
