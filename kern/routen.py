"""Teil von server.py: HTTP-Routen (Handler).

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# Was in den Einstellungen steht, aber nie an eine Oberflaeche geht und nie ueber /api/settings gesetzt wird: Anmeldungen,
# Rechte, Codes und Schluessel. Eine Liste fuers Lesen und Schreiben, damit ein neuer Eintrag nicht an einer Stelle fehlt
# (Durchsicht 18.12.2026: /api/wled/discover gab online_key heraus, linie_tokens liess sich ueber die Einstellungen setzen).
EINSTELLUNGEN_ZUGANG = ("remote_tokens", "konto_tokens", "konto_rechte", "mitspieler_tokens", "mitspieler_code", "linie_tokens", "linie_code")
EINSTELLUNGEN_GEHEIM = EINSTELLUNGEN_ZUGANG + ("online_key", "online_invite", "online_map", "online_konto")
# Adressen von Home Assistant im Heimnetz: wer einen Webhook kennt, kann ihn ausloesen (Licht, Steckdosen). Die braucht nur,
# wer die Einstellungen aendern darf, nicht jeder Gast mit dem Handy.
EINSTELLUNGEN_HAUS = ("ha_webhook_feierabend", "ha_webhook_abbrechen", "ha_webhook_spielabend", "musik_ha_url")


def einstellungen_fuer_ausgabe(st, lokal, darf_einstellen=True):
    """Einstellungen so, wie sie eine Oberflaeche sehen darf: ohne Anmeldungen, Rechte, Codes und Schluessel.
    PIN und Kopplungs-Code stehen nur am Dart-PC selbst (lokal). Die Adressen von Home Assistant bekommt nur, wer die
    Einstellungen aendern darf (darf_einstellen)."""
    for k in EINSTELLUNGEN_GEHEIM + (() if lokal else ("remote_pin", "remote_pair")) + (() if darf_einstellen else EINSTELLUNGEN_HAUS):
        st.pop(k, None)
    return st


class Handler(SimpleHTTPRequestHandler):
    # app.css und app-*.js immer mit richtigem Typ (unter Windows kann die Registry sonst etwas anderes liefern)
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8"})

    def __init__(self, *a, **kw):
        super().__init__(*a, directory=STATIC, **kw)

    def log_message(self, fmt, *args):
        pass  # ruhige Konsole

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _jpeg(self, data, cache="no-cache"):
        self.send_response(200)
        self.send_header("Content-Type", "image/jpeg")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(data)

    def _bytes(self, data, ctype):
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        if "svg" in ctype:  # Bilder nie als Seite mit Skripten ausfuehren
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _raw(self, limit):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise ValueError("Datei ist zu groß.")
        return self.rfile.read(n)

    def _body(self):
        if hasattr(self, "_cached_body"):
            return self._cached_body
        n = int(self.headers.get("Content-Length") or 0)
        self._cached_body = json.loads(self.rfile.read(n) or b"{}")
        return self._cached_body

    def _is_local(self):
        return self.client_address[0] in ("127.0.0.1", "::1", "localhost")

    def _token(self):
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "dr_token":
                return v
        return self.headers.get("X-Dart-Token") or ""

    def _rolle(self):
        """tv (am Dart-PC), besitzer (gekoppeltes Handy oder fest eingetragenes Konto), gast (Konto als Gast),
        mitspieler (Mitspieler-Code) oder None. Das Tablet an der Linie zaehlt als besitzer."""
        if self._is_local():
            return "tv"
        if not get_settings().get("remote_enabled"):
            return None
        if not REMOTE["tokens"]:
            REMOTE["tokens"] = set(get_settings().get("remote_tokens") or [])
        tok = self._token()
        if tok in REMOTE["tokens"]:
            return "besitzer"
        if tok and tok in linie_tokens():
            return "besitzer"   # Tablet an der Linie: darf alles wie das Besitzer-Handy
        e = konto_tokens().get(tok) if tok else None
        if not e:
            m = mitspieler_tokens().get(tok) if tok else None
            if m:
                with db() as con:
                    r = con.execute("SELECT 1 FROM players WHERE id = ? AND archived = 0", (m["pid"],)).fetchone()
                return "mitspieler" if r else None
            return None
        rolle = konto_rolle(e["kid"])     # immer der aktuelle Stand am Board (getrennt/abgelaufen = raus)
        if rolle == "fest" and konto_rechte(e["kid"])["besitzer"]:
            return "besitzer"
        return rolle if rolle in ("fest", "gast") else None

    def _authorized(self):
        return self._rolle() is not None

    def _rechte(self):
        """Was darf dieses Geraet? TV und gekoppelte Handys alles, fest eingetragene Konten ihre Rechte, Gaeste nichts extra."""
        rolle = self._rolle()
        if rolle in ("tv", "besitzer"):
            return {"besitzer": True, **{k: True for k in RECHTE}}
        if rolle == "fest":
            return konto_rechte((konto_tokens().get(self._token()) or {}).get("kid"))
        return {"besitzer": False, **{k: False for k in RECHTE}}

    def _verboten(self, method, parts):
        """None, wenn erlaubt, sonst die Fehlermeldung."""
        rolle = self._rolle()
        if rolle in ("tv", "besitzer"):
            return None
        # den Inhalt nur beim Handy-Befehl lesen: Update und Lerndaten kommen als Rohdaten, kein JSON
        noetig = recht_noetig(method, parts, self._body() if parts == ["remote", "cmd"] and method == "POST" else None)
        if noetig is None:
            return None
        if noetig == "spieler" and len(parts) == 3 and parts[0] == "players" and parts[2] == "photo":
            e = konto_tokens().get(self._token()) or {}   # das eigene Profilbild darf jeder mit Konto
            with db() as con:
                r = con.execute("SELECT konto FROM players WHERE id = ?", (int(parts[1]),)).fetchone()
            if r and r["konto"] and r["konto"] == e.get("kid"):
                return None
            m = mitspieler_tokens().get(self._token()) or {}
            if m and m.get("pid") == int(parts[1]):
                return None
        if rolle == "fest" and self._rechte().get(noetig):
            return None
        if rolle in ("gast", "mitspieler"):
            return "Als Mitspieler nicht erlaubt. Das darf nur der Besitzer des Boards."
        return "Dafür hat dir der Besitzer des Boards keine Rechte gegeben."

    def _mitspieler_route(self, was):
        """Mitspieler-Code: Spielerliste holen oder anmelden (ohne PIN, der Code aus dem QR reicht)."""
        if not get_settings().get("remote_enabled"):
            return self._json({"error": "Handy-Fernbedienung ist am TV ausgeschaltet."}, 403)
        now = time.time()
        REMOTE["fails"] = [t for t in REMOTE["fails"] if now - t < 60]
        if len(REMOTE["fails"]) >= 5:
            return self._json({"error": "Zu viele Versuche. Bitte eine Minute warten."}, 429)
        b = self._body()
        if not secrets.compare_digest(str(b.get("code") or ""), mitspieler_code()):
            REMOTE["fails"].append(now)
            return self._json({"error": "Der Code ist nicht mehr gültig. Bitte den QR-Code am TV neu scannen."}, 403)
        if was == "mitspieler-liste":
            return self._json({"spieler": mitspieler_spieler(), "stunden": MITSPIELER_H})
        tok = mitspieler_anmelden(b.get("code"), b.get("pid"), (str(b.get("name") or "").strip() or None))
        body = json.dumps({"ok": True, "token": tok}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Set-Cookie", token_cookie(tok))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _remote_route(self, method, parts):
        """/api/remote/...  -> (handled, response)"""
        if parts == ["remote", "login"] and method == "POST":
            now = time.time()
            REMOTE["fails"] = [t for t in REMOTE["fails"] if now - t < 60]
            if len(REMOTE["fails"]) >= 5:
                return self._json({"error": "Zu viele Versuche. Bitte eine Minute warten."}, 429)
            if str(self._body().get("pin", "")).strip() != remote_pin():
                REMOTE["fails"].append(now)
                return self._json({"error": "PIN stimmt nicht. Sie steht auf dem TV unter Optionen."}, 403)
            tok = remote_add_token()
            body = json.dumps({"ok": True, "token": tok}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Set-Cookie", token_cookie(tok))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return True
        if parts == ["remote", "whoami"]:
            rolle = self._rolle()
            e = konto_tokens().get(self._token()) or {}
            name = None
            if e.get("kid"):
                with db() as con:
                    r = con.execute("SELECT id, name FROM players WHERE konto = ?", (e["kid"],)).fetchone()
                name = dict(r) if r else None
            elif rolle == "mitspieler":
                m = mitspieler_tokens().get(self._token()) or {}
                with db() as con:
                    r = con.execute("SELECT id, name FROM players WHERE id = ?", (m.get("pid"),)).fetchone()
                name = dict(r) if r else None
            self._json({"local": self._is_local(), "authorized": rolle is not None, "rolle": rolle, "spieler": name,
                        "rechte": self._rechte() if rolle else {},
                        "remote": bool(get_settings().get("remote_enabled"))})
            return True
        # Mit Dartrunde-Konto anmelden (statt PIN): Bestaetigung am Handy beim Dartrunde-Server, siehe konto_login_*
        if parts == ["remote", "konto-start"] and method == "POST":
            if not get_settings().get("remote_enabled"):
                return self._json({"error": "Handy-Fernbedienung ist am TV ausgeschaltet."}, 403) or True
            mc = str(self._body().get("code") or "")
            self._json(konto_login_start(self.headers.get("Host") or "", bool(mc) and secrets.compare_digest(mc, mitspieler_code())))
            return True
        if parts == ["remote", "konto-stand"] and method == "POST":
            r = konto_login_stand(str(self._body().get("code") or "")[:12])
            body = json.dumps(r).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            if r.get("token"):
                self.send_header("Set-Cookie", token_cookie(r["token"]))
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return True
        if parts in (["remote", "mitspieler-liste"], ["remote", "mitspieler"]) and method == "POST":
            self._mitspieler_route(parts[1])
            return True
        if not self._authorized():
            self._json({"error": "Bitte PIN eingeben", "login": True}, 401)
            return True
        verbot = self._verboten(method, parts)
        if verbot:
            self._json({"error": verbot}, 403)
            return True
        if parts == ["remote", "info"]:
            port = PORT
            self._json({"pin": remote_pin() if self._is_local() else None,
                        "urls": [f"http://{ip}:{port}/#handy" for ip in local_ips()],
                        "pair_urls": [f"http://{ip}:{port}/p/{remote_pair_code()}" for ip in local_ips()] if self._is_local() else [],
                        "mit_urls": [f"http://{ip}:{port}/m/{mitspieler_code()}" for ip in local_ips()] if self._is_local() else [],
                        "linie_urls": [f"http://{ip}:{port}/t/{linie_code()}" for ip in local_ips()] if self._is_local() else [],
                        "linie_https": [f"https://{ip}:{TLS_PORT}/t/{linie_code()}" for ip in local_ips()] if self._is_local() and HEIM["an"] else [],
                        "zert_urls": [f"http://{ip}:{port}/zertifikat" for ip in local_ips()] if self._is_local() and HEIM["an"] else [],
                        "linie": {"n": len(linie_tokens()), "online": time.time() - REMOTE["linie_seen"] < 5},
                        "enabled": bool(get_settings().get("remote_enabled")),
                        "tv_online": time.time() - REMOTE["tv_seen"] < 5})
            return True
        if parts == ["remote", "cmd"] and method == "POST":
            c = self._body()
            if not isinstance(c, dict) or not c.get("type"):
                raise ValueError("Befehl fehlt.")
            self._json({"ok": True, "id": remote_cmd(c)["id"], "tv_online": time.time() - REMOTE["tv_seen"] < 5})
            return True
        if parts == ["remote", "poll"]:  # nur der TV fragt hier
            q = dict(p.split("=", 1) for p in (urlparse(self.path).query or "").split("&") if "=" in p)
            REMOTE["tv_seen"] = time.time()
            since = int(q.get("since", 0))
            if q.get("warte") == "1":   # lange Abfrage: erst antworten, wenn ein neuer Befehl kommt (hoechstens REMOTE_WARTE_MAX)
                with REMOTE_BEFEHL_NEU:
                    REMOTE_BEFEHL_NEU.wait_for(lambda: REMOTE["next"] - 1 != since, timeout=REMOTE_WARTE_MAX)
                REMOTE["tv_seen"] = time.time()
            cmds, last = remote_cmds_since(since)
            self._json({"cmds": cmds, "last": last})
            return True
        if parts == ["remote", "state"]:
            if method == "PUT":  # TV legt den aktuellen Spielstand ab
                with REMOTE_NEU:
                    REMOTE["state"] = self._body()
                    REMOTE["state_ver"] += 1
                    REMOTE_NEU.notify_all()
                if self._is_local():
                    save_current_game((REMOTE["state"] or {}).get("game"))
                self._json({"ver": REMOTE["state_ver"]})
            else:
                if not self._is_local():   # Handy ist offen: merken, fuer wen (Stichprobe geht dann aufs Handy)
                    rolle = self._rolle()
                    pid = None
                    m = mitspieler_tokens().get(self._token()) if rolle == "mitspieler" else None
                    if m:
                        pid = m["pid"]
                    else:
                        try:
                            pid = int((parse_qs(urlparse(self.path).query).get("ich") or ["0"])[0]) or None
                        except ValueError:
                            pid = None
                    if pid:
                        REMOTE["handy_seen"][pid] = time.time()
                    if rolle == "besitzer" and self._token() in linie_tokens():
                        REMOTE["linie_seen"] = time.time()   # Tablet: keine Stichproben dorthin, es zeigt sie nicht
                    elif rolle == "besitzer":
                        REMOTE["besitzer_seen"] = time.time()
                # ?warte=<ver>: Handy/Tablet kennen Stand <ver> schon. Dann erst antworten, wenn der TV einen neuen ablegt
                # (hoechstens REMOTE_WARTE_MAX). So kommt jeder Pfeil sofort an, nicht erst beim naechsten Abfragen.
                try:
                    warte = int((parse_qs(urlparse(self.path).query).get("warte") or ["-1"])[0])
                except ValueError:
                    warte = -1
                if warte >= 0:
                    with REMOTE_NEU:
                        REMOTE_NEU.wait_for(lambda: REMOTE["state_ver"] != warte, timeout=REMOTE_WARTE_MAX)
                scheibe = getattr(_detector, "scheibe", None) if _detector else None   # Scheibe verdreht (Warnung auch am Handy)
                self._json({"ver": REMOTE["state_ver"], "state": REMOTE["state"], "tv_online": time.time() - REMOTE["tv_seen"] < 5,
                            "scheibe": bool(scheibe)})
            return True
        if parts == ["remote", "handy-aktiv"]:   # TV: hat der Werfer gerade sein Handy offen?
            try:
                pid = int((parse_qs(urlparse(self.path).query).get("pid") or ["0"])[0])
            except ValueError:
                pid = 0
            now = time.time()
            return self._json({"werfer": now - REMOTE["handy_seen"].get(pid, 0) < 5, "besitzer": now - REMOTE["besitzer_seen"] < 5}) or True
        if parts == ["remote", "newpin"] and method == "POST" and self._is_local():
            save_settings({"remote_pin": f"{secrets.randbelow(10000):04d}", "remote_pair": secrets.token_urlsafe(9),
                           "mitspieler_code": secrets.token_urlsafe(9), "mitspieler_tokens": {},
                           "linie_code": secrets.token_urlsafe(9), "linie_tokens": {}})
            REMOTE["tokens"] = set()  # alle Handys muessen sich neu anmelden
            save_settings({"remote_tokens": []})
            self._json({"pin": remote_pin()})
            return True
        if parts == ["remote", "linie-weg"] and method == "POST" and self._is_local():   # Tablet abmelden (neuer Code)
            save_settings({"linie_code": secrets.token_urlsafe(9), "linie_tokens": {}})
            self._json({"ok": True})
            return True
        return False

    def _route(self, method):
        path = urlparse(self.path).path.rstrip("/")
        parts = path.split("/")[2:]  # nach /api
        try:
            if parts[:1] == ["remote"]:
                if self._remote_route(method, parts):
                    return
            if not self._authorized():
                return self._json({"error": "Bitte PIN eingeben", "login": True}, 401)
            verbot = self._verboten(method, parts)
            if verbot:
                return self._json({"error": verbot}, 403)
            if not self._is_local() and parts == ["settings"] and method == "POST":
                body = self._body()
                if any(k.startswith(("remote_", "online_")) for k in body):
                    return self._json({"error": "Nur am Dart-PC änderbar."}, 403)
            if parts == ["settings"] and method == "POST":
                # Rechte, Anmeldungen und Codes nie ueber die Einstellungen (sonst gibt sich jemand mit "Einstellungen" selbst
                # alles, z. B. als Tablet an der Linie ueber linie_tokens)
                body = self._body()
                for k in EINSTELLUNGEN_ZUGANG:
                    body.pop(k, None)
                self._cached_body = body
            if parts == ["voice"] and method == "GET":
                q = parse_qs(urlparse(self.path).query)
                x = _voice_item([(q.get("t") or [""])[0], (q.get("r") or ["1"])[0], (q.get("l") or ["de"])[0]])
                v = (q.get("v") or [""])[0]
                st_ = get_settings()  # andere Stimme je Spieler: nur eine der ausgewaehlten ElevenLabs-Stimmen
                if not (v and st_.get("voice_engine") == "elevenlabs" and v in ([st_.get("eleven_voice_id")] + list(st_.get("eleven_voice_ids") or []))):
                    v = None
                p = voice_make(*x, vid=v) if x else None
                if not p:
                    return self._json({"error": "Ansage nicht verfügbar"}, 404)
                with open(p, "rb") as f:
                    return self._bytes(f.read(), "audio/mpeg")
            if parts == ["finish", "videos"] and method == "GET":
                return self._json({"videos": finish_videos()})
            if parts == ["finish", "video"] and method == "GET":
                n = (parse_qs(urlparse(self.path).query).get("n") or [""])[0]
                if n not in finish_videos():
                    return self._json({"error": "Video nicht gefunden"}, 404)
                with open(os.path.join(FINISH_DIR, n), "rb") as f:
                    return self._bytes(f.read(), FINISH_TYPES[os.path.splitext(n)[1].lower()])
            if parts == ["sfx"] and method == "GET":
                p = sfx_file((parse_qs(urlparse(self.path).query).get("k") or [""])[0])
                if not p:
                    return self._json({"error": "Effekt nicht verfügbar"}, 404)
                with open(p, "rb") as f:
                    return self._bytes(f.read(), "audio/mpeg")
            if parts == ["voice", "prewarm"] and method == "POST":
                return self._json(voice_prewarm(self._body().get("items")))
            if parts == ["voice", "status"]:
                return self._json(voice_status())
            if parts == ["voice", "paket"] and method == "GET":
                return self._json({"paket": voice_paket()})
            if parts[:2] == ["voice", "eleven"]:  # Schluessel nur im Heimnetz (Dart-PC oder gekoppeltes Handy), nie zurueckgegeben
                try:
                    _ip = ipaddress.ip_address(self.client_address[0].split("%")[0])
                    _lan = _ip.is_private or _ip.is_loopback
                except ValueError:
                    _lan = False
                if not (self._is_local() or _lan):
                    return self._json({"error": "Nur im Heimnetz änderbar."}, 403)
                if method == "POST":
                    return self._json(eleven_set_key(self._body().get("key")))
                return self._json(eleven_voices())
            if parts == ["current"] and method == "GET":
                return self._json(load_current_game())
            if parts == ["ruhe"] and method == "POST":
                return self._json(set_ruhe(bool(self._body().get("on"))))
            if parts == ["check"]:
                if "neu=1" in (urlparse(self.path).query or "") and _detector:   # "Nochmal prüfen": dunkel sofort neu prüfen
                    try:
                        _detector.recheck_dark(sofort=True)
                    except Exception:
                        pass
                return self._json(system_check())
            if parts == ["version"]:
                return self._json(app_version())
            if parts == ["update"] and method == "POST":
                # Unsigniert nur, wenn am TV ausdruecklich bestaetigt (nie vom Handy aus)
                unsigned = "unsigniert=1" in (urlparse(self.path).query or "") and self._is_local()
                return self._json(install_update(self._raw(UPDATE_MAX), unsigned_ok=unsigned))
            if parts == ["update"] and method == "GET":
                return self._json(update_status())
            if parts == ["update", "confirm"] and method == "POST":
                update_confirm()
                return self._json({"ok": True})
            if parts == ["update", "github"] and method == "GET":
                # wer bis hier kommt, hat das Recht "Updates" (TV, Besitzer-Handy oder freigeschaltetes Konto, siehe _verboten)
                return self._json(dict(github_pruefen(neu="neu=1" in (urlparse(self.path).query or "")), installieren=True))
            if parts == ["update", "github", "status"] and method == "GET":
                return self._json(_gh["job"] or {})
            if parts == ["update", "github"] and method == "POST":
                # Auch vom Handy (Recht "Updates", geprueft in _verboten): Das Handy loest nur aus. Was installiert wird, holt
                # der Dart-PC selbst als angemeldetes Board vom Dartrunde-Server, mit Probelauf, Sicherung und Ruecknahme.
                return self._json(github_installieren())
            if parts == ["feierabend"] and method == "POST":
                b = self._body()
                return self._json(feierabend(bool(b.get("shutdown", True)), b.get("delay", 60)))
            if parts == ["feierabend", "abbrechen"] and method == "POST":
                return self._json(feierabend_cancel())
            if parts == ["window", "minimize"] and method == "POST":
                if not self._is_local():
                    return self._json({"error": "Nur am Dart-PC."}, 403)
                return self._json(minimize_window())
            if parts == ["players"]:
                if method == "GET":
                    return self._json(list_players())
                if method == "POST":
                    return self._json(create_player(self._body().get("name")))
            if len(parts) == 3 and parts[0] == "players" and parts[2] == "photo":
                pid = int(parts[1])
                if method == "PUT":
                    return self._json(set_photo(pid, self._body().get("data")))
                if method == "DELETE":
                    return self._json(set_photo(pid, None))
                img = get_photo(pid)
                if not img:
                    return self._json({"error": "Kein Bild"}, 404)
                return self._bytes(img, "image/jpeg")
            if len(parts) == 2 and parts[0] == "players":
                pid = int(parts[1])
                if method == "PUT":
                    return self._json(rename_player(pid, self._body().get("name")))
                if method == "DELETE":
                    archive_player(pid)
                    return self._json({"ok": True})
            if len(parts) == 3 and parts[0] == "players" and parts[2] == "sets" and method == "GET" and parts[1].isdigit():
                return self._json(set_statistik(int(parts[1])))
            if parts == ["stats"] and method == "GET":
                return self._json(player_stats())
            if len(parts) in (2, 3) and parts[0] == "online-profil" and parts[1].isdigit():   # Online-Spieler mit Konto
                e = konto_tokens().get(self._token()) or {}
                fuer = e.get("kid") or (_besitzer_konto() if self._rolle() in ("tv", "besitzer") else None)
                try:
                    if len(parts) == 2 and method == "GET":
                        return self._json(online_profil(int(parts[1]), fuer))
                    if parts[2:] == ["anfrage"] and method == "POST":
                        return self._json(online_anfrage(int(parts[1]), fuer))
                except RuntimeError as x:   # Konten-Dienst nicht erreichbar oder lehnt ab
                    return self._json({"error": str(x)}, 502)
            if parts == ["history"] and method == "GET":
                return self._json(game_history())
            if parts == ["highlights"]:
                if method == "POST":
                    return self._json(add_highlight(self._body()))
                q = dict(x.split("=", 1) for x in urlparse(self.path).query.split("&") if "=" in x)
                return self._json(list_highlights(int(q["player"]) if q.get("player") else None))
            if len(parts) == 2 and parts[0] == "highlights":
                hid = int(parts[1])
                if method == "DELETE":
                    delete_highlight(hid)
                    return self._json({"ok": True})
                img, ctype = get_highlight(hid)
                if not img:
                    return self._json({"error": "Kein Bild"}, 404)
                return self._bytes(img, ctype)
            if parts == ["platz"] and method == "GET":
                return self._json(platz_info())
            if parts == ["backups"]:
                if method == "POST":
                    make_backup("hand")
                return self._json(list_backups())
            if len(parts) == 2 and parts[0] == "backups" and method == "GET":
                name = os.path.basename(parts[1])
                fp = os.path.join(BACKUP_DIR, name)
                if not name.endswith(".db") or not os.path.isfile(fp):
                    return self._json({"error": "Nicht gefunden"}, 404)
                with open(fp, "rb") as f:
                    data = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Disposition", f'attachment; filename="{name}"')
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if parts == ["games"]:
                if method == "GET":
                    return self._json(recent_games())
                if method == "POST":
                    return self._json(save_game(self._body()))
            if parts == ["extras"]:
                if method == "GET":
                    return self._json(list_extras())
                if method == "POST":
                    return self._json(save_extra(self._body()))
            if len(parts) == 2 and parts[0] == "extras" and method == "DELETE":
                delete_extra(int(parts[1]))
                return self._json({"ok": True})
            if len(parts) == 2 and parts[0] == "games" and method == "DELETE":
                delete_game(int(parts[1]))
                return self._json({"ok": True})
            if parts and parts[0] == "camera":
                return self._camera(method, parts[1:])
            if parts and parts[0] == "online":
                return self._online(method, parts[1:])
            if parts and parts[0] == "musik":
                return self._musik(method, parts[1:])
            if parts and parts[0] == "konten":
                if parts == ["konten"]:
                    return self._json(konten_status())
                if len(parts) == 3 and parts[1] == "gesamt" and method == "GET":
                    return self._json(konto_gesamt(int(parts[2])))
                if len(parts) == 3 and parts[1] == "qr" and method == "GET":
                    return self._json(konten_qr_stand(parts[2]))
                if method != "POST":
                    return self._json({"error": "Nicht gefunden"}, 404)
                b = self._body()
                # Feste Konten verbinden/trennen nur direkt am TV. Gaeste dazuholen, zulassen, abmelden: TV oder Besitzer-Handy.
                if not self._is_local() and (parts[1] == "trennen" or (parts[1] == "qr" and b.get("art") != "gast")):
                    return self._json({"error": "Nur direkt am TV."}, 403)
                if parts == ["konten", "qr"]:
                    return self._json(konten_qr(b.get("art"), b.get("pid")))
                if parts == ["konten", "trennen"]:
                    return self._json(konten_trennen(b.get("pid")))
                if parts == ["konten", "rechte"]:
                    if self._rolle() not in ("tv", "besitzer"):
                        return self._json({"error": "Rechte vergibt nur der Besitzer des Boards."}, 403)
                    return self._json(konto_rechte_setzen(b.get("pid"), b.get("rechte")))
                if parts == ["konten", "zulassen"]:
                    return self._json(konten_zulassen(b.get("id"), bool(b.get("ja"))))
                if parts == ["konten", "mitspieler-weg"]:
                    return self._json(mitspieler_abmelden(b.get("id")))
                if parts == ["konten", "entfernen"]:
                    return self._json(konten_entfernen(b.get("pid")))
                if parts == ["konten", "beitreten"]:
                    return self._json(konten_beitreten(b))
                if parts == ["konten", "einladen"]:
                    return self._json(konten_einladen(b.get("board")))
                if parts == ["konten", "abzeichen"]:
                    return self._json(konto_abzeichen_setzen(b.get("zaehlung"), b.get("defs")))
                if parts == ["konten", "melden"]:
                    konten_melden()
                    return self._json(konten_status())
                return self._json({"error": "Nicht gefunden"}, 404)
            if parts == ["settings"]:
                if method == "GET":
                    st = einstellungen_fuer_ausgabe(get_settings(), self._is_local(), bool(self._rechte().get("einstellungen")))
                    # Kann dieses Geraet das App-Fenster minimieren? (Windows immer, Linux nur mit xdotool)
                    st["kann_minimieren"] = os.name == "nt" or bool(shutil.which("xdotool"))
                    st["ist_windows"] = os.name == "nt"
                    st["box_moeglich"] = os.name != "nt" and self._is_local()
                    return self._json(st)
                if method == "POST":
                    body = self._body()
                    out = save_settings(body)
                    if "board_style" in body and _detector:
                        _detector.round_photo = out.get("board_style") == "kamera"
                    if "pfeile_auto" in body and _detector:
                        _detector.pf_auto = bool(out.get("pfeile_auto"))
                    if any(k.startswith("camera_") for k in body):
                        threading.Thread(target=camera_start, daemon=True).start()
                    return self._json(einstellungen_fuer_ausgabe(out, self._is_local()))
            if parts == ["licht", "suchen"]:
                r = licht_suchen()
                st = get_settings()
                return self._json({"wled": r["wled"], "wiz": r["wiz"], "wiz_ip": st.get("wiz_ip"), "wiz_enabled": st.get("wiz_enabled"),
                                   "wled_ip": st.get("wled_ip"), "wled_enabled": st.get("wled_enabled")})
            if parts == ["licht", "hell"]:   # Knopf "Licht an" auf der Startseite
                if method == "POST":
                    return self._json(licht_hell(bool(self._body().get("an", True))))
                return self._json(licht_hell_zustand())
            if parts == ["licht", "wiztest"] and method == "POST":
                ip = str(self._body().get("ip") or get_settings().get("wiz_ip") or "")
                if not re.match(r"^\d{1,3}(\.\d{1,3}){3}$", ip):
                    return self._json({"ok": False, "error": "Keine gültige IP-Adresse."}, 400)
                return self._json(wiz_testen(ip))
            if parts == ["wled", "turn"] and method == "POST":
                return self._json(set_turn_light(self._body().get("color")))
            if parts == ["wled", "ziel"] and method == "POST":
                b = self._body()
                return self._json(ziel_light(b.get("ziel"), bool(b.get("live"))))
            if parts == ["testlog", "leg"] and method == "POST":
                return self._json(leg_ende_log(self._body()))
            if parts == ["wled", "zielprobe"] and method == "POST":
                b = self._body()
                return self._json(ziel_probe(b.get("led")))
            if parts == ["wled", "zieltest"] and method == "POST":
                return self._json(ziel_test(self._body().get("ziel")))
            if parts == ["wled", "matchdart"] and method == "POST":
                return self._json(matchdart_light(self._body().get("s", 3.5)))
            if len(parts) == 2 and parts[0] == "wled" and method == "POST":
                b = self._body()
                return self._json(wled_event(parts[1], b.get("s"), bool(b.get("nur_wiz"))))
            return self._json({"error": "Nicht gefunden"}, 404)
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        except Exception as e:
            print("Fehler:", repr(e))
            return self._json({"error": "Serverfehler"}, 500)

    def _camera(self, method, rest):
        q = dict(p.split("=", 1) for p in urlparse(self.path).query.split("&") if "=" in p)
        if rest == ["status"]:
            return self._json(camera_status())
        if rest == ["events"]:
            since = int(q.get("since", 0))
            try:      # lange Abfrage: hoechstens 0,5 s auf ein neues Ereignis warten (Status bleibt so hoechstens 0,5 s alt)
                warten = max(0.0, min(0.5, float(q.get("warten", 0))))
            except ValueError:
                warten = 0.0
            evs = _detector.events_since(since, warten) if _detector else []
            last = _detector.next_id - 1 if _detector else 0
            return self._json({"events": evs, "last": last, "status": camera_status()})
        if rest == ["dartset"]:
            if method == "POST":
                b = self._body()
                name = b.get("set") or (get_settings().get("player_dartsets") or {}).get(str(b.get("player"))) or "gemischt"
                return self._json(set_dartset(b.get("player"), str(name)[:40]))
            return self._json(dict(DARTSET))
        if rest == ["correction"] and method == "POST":
            b = self._body()
            if camlib:
                camlib.write_testlog_line({"t": time.time(), "type": "korrektur", "id": b.get("ev"),
                                           "von": b.get("from"), "nach": b.get("to")})
            return self._json({"ok": True})
        if rest and rest[0] == "eingang" and camlib:   # Lerndaten von anderen Boards: annehmen oder ablehnen
            if rest == ["eingang"] and method == "GET":
                return self._json(lern_eingang_list())
            if len(rest) == 2 and method == "POST":
                if not self._is_local():
                    raise ValueError("Annehmen geht nur direkt am TV.")
                return self._json(lern_eingang_decide(rest[1], bool(self._body().get("annehmen"))))
        if rest and rest[0] == "sammelstelle" and camlib:   # Lerndaten automatisch teilen (Sammelstelle)
            try:
                if rest == ["sammelstelle"] and method == "GET":
                    return self._json(lern_upload_status())
                if rest == ["sammelstelle"] and method == "POST":
                    save_settings({"lern_upload": bool(self._body().get("an"))})
                    if get_settings().get("lern_upload"):
                        threading.Thread(target=lern_upload_now, daemon=True).start()
                    return self._json(lern_upload_status())
                if rest == ["sammelstelle", "jetzt"] and method == "POST":
                    return self._json(lern_upload_now(force=True))
                if rest == ["sammelstelle", "netz"] and method == "POST":   # Netz jetzt holen
                    try:
                        neu = netz_holen()
                    except Exception as e:
                        _netz_state({"zuletzt": time.time(), "fehler": str(e)[:200]})
                        raise ValueError(str(e)[:200])
                    return self._json(dict(lern_upload_status(), neu_netz=neu))
                if rest == ["sammelstelle", "empfangen"] and method == "POST":
                    try:
                        neu = lern_empfang_now()
                    except Exception as e:
                        _lern_empfang_state({"zuletzt": time.time(), "fehler": str(e)[:200]})
                        raise ValueError(str(e)[:200])
                    return self._json(dict(lern_upload_status(), neu=neu))
                if rest == ["sammelstelle", "stand"] and method == "POST":
                    return self._json(_sammel_post("s1/stand"))
                if rest == ["sammelstelle", "loeschen"] and method == "POST":
                    r = _sammel_post("s1/loeschen")
                    save_settings({"lern_upload": False})
                    _lern_cursor({"t": 0, "pakete": 0, "wuerfe": 0, "zuletzt": 0})
                    return self._json(dict(lern_upload_status(), geloescht=bool(r.get("geloescht"))))
            except (RuntimeError, OSError) as e:
                raise ValueError(str(e))
        if rest and rest[0] in ("lerndaten", "lerndaten.zip") and camlib:  # Lerndaten teilen
            try:
                if rest == ["lerndaten"] and method == "GET":
                    return self._json(camlib.lern_status())
                if rest == ["lerndaten.zip"] and method == "GET":
                    data = camlib.lern_export({"1": "klein", "voll": "voll"}.get(q.get("bilder")), app_version())
                    self.send_response(200)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Disposition", 'attachment; filename="dartrunde-lerndaten.zip"')
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                if rest == ["lerndaten", "import"] and method == "POST":
                    return self._json(camlib.lern_import(self._raw(LERN_MAX)))
                if len(rest) == 2 and method == "DELETE":
                    return self._json(camlib.lern_delete(rest[1]))
            except ValueError as e:
                return self._json({"error": str(e)}, 400)
        if rest == ["testprotokoll.zip"] and camlib:
            import io, zipfile
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
                if os.path.isdir(camlib.LOG_DIR):
                    for f in sorted(os.listdir(camlib.LOG_DIR)):
                        z.write(os.path.join(camlib.LOG_DIR, f), f)
                if os.path.exists(camlib.CALIB_PATH):
                    z.write(camlib.CALIB_PATH, "kalibrierung.json")
            data = buf.getvalue()
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", 'attachment; filename="testprotokoll.zip"')
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if rest == ["start"] and method == "POST":
            return self._json(camera_start())
        if rest == ["reset"] and method == "POST":
            if _detector:
                _detector.reset()
            return self._json(camera_status())
        if rest == ["scan"] and method == "POST":   # haelt die Kameras an und startet sie neu: braucht das Recht "Kameras"
            if not camlib:
                return self._json({"found": [], "error": CAMERA_ERROR})
            if get_settings().get("camera_auto"):
                camera_start()  # sucht selbst und nimmt die Kameras mit Board im Bild
                return self._json({"found": [d["index"] for d in CAM_STATE["found"]], "details": CAM_STATE["found"], "picked": get_settings().get("camera_indices")})
            with _cam_lock:
                if _detector:
                    _detector.stop()
                found = camlib.scan()
            camera_start()
            return self._json({"found": found})
        if rest == ["boardink"]:
            # Zahlen, Logos und Schrift der eigenen Scheibe als durchsichtiges PNG (fuer die gezeichnete Fassung)
            path = os.path.join(camlib.BASE, "board_schrift.png") if camlib else ""
            if not path or not os.path.exists(path):
                return self._json({"error": "Noch keine Schrift"}, 404)
            with open(path, "rb") as f:
                img = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(img)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(img)
            return
        if rest == ["boardphoto"]:
            # Foto der eigenen Scheibe (Draufsicht aus den drei Kameras): POST = neu aufnehmen, GET = abrufen
            path = os.path.join(camlib.BASE, "board_foto.jpg") if camlib else ""
            if method == "POST":
                if not _detector:
                    raise ValueError("Kameras sind aus.")
                return self._json(_detector.take_board_photo())
            if not path or not os.path.exists(path):
                return self._json({"error": "Noch kein Foto"}, 404)
            with open(path, "rb") as f:
                img = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(img)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(img)
            return
        if rest == ["boardrunde"]:
            # Ansicht "Kamera": Foto der leeren Scheibe, nach jedem Ziehen neu. POST = jetzt aufnehmen (Board leer)
            if method == "POST":
                if not _detector:
                    raise ValueError("Kameras sind aus.")
                if _detector.darts_on_board:
                    return self._json({"ok": False, "reason": "Pfeile stecken noch"})
                return self._json({"ok": _detector.take_round_photo()})
            path = camlib.Detector.ROUND_PHOTO_PATH if camlib else ""
            if not path or not os.path.exists(path):
                return self._json({"error": "Noch kein Foto"}, 404)
            with open(path, "rb") as f:
                img = f.read()
            return self._jpeg(img, "max-age=86400")   # Adresse enthaelt den Zeitstempel
        if rest and rest[0] == "pfeile":
            # Meine Pfeile: gelerntes Aussehen je Pfeil-Set (GET Liste, GET Bild, DELETE = neu lernen)
            if not _detector:
                return self._json([] if len(rest) == 1 else {"error": "Kameras sind aus"}, 200 if len(rest) == 1 else 404)
            if len(rest) == 1:
                return self._json(_detector.pfeile_list())
            if len(rest) == 2 and method == "DELETE":
                return self._json(_detector.pfeile_delete(unquote(rest[1])))
            if len(rest) == 3 and rest[2] == "umbenennen" and method == "POST":
                return self._json(pf_rename(unquote(rest[1]), self._body().get("name")))
            if len(rest) == 3 and rest[2].endswith(".png"):
                img = _detector.pfeile_image(unquote(rest[1]), rest[2][:-4])
                if not img:
                    return self._json({"error": "Noch nicht gelernt"}, 404)
                self.send_response(200)
                self.send_header("Content-Type", "image/png")
                self.send_header("Content-Length", str(len(img)))
                self.send_header("Cache-Control", "max-age=86400")   # Adresse enthaelt den Stand (?v=)
                self.end_headers()
                self.wfile.write(img)
                return
        # Spitze antippen: Kamerabilder eines Wurfs, Feld zur angetippten Stelle, als Lernbeispiel speichern
        if len(rest) == 2 and rest[0] == "spitze" and camlib and rest[1].isdigit():
            try:
                if method == "GET":
                    return self._json(camlib.spitze_info(int(rest[1]), float(q.get("t", 0) or 0)))
                b = self._body()
                ev, t, cam, x, y = int(rest[1]), float(b.get("t") or 0), int(b.get("cam")), float(b.get("x")), float(b.get("y"))
                if b.get("speichern"):
                    return self._json(camlib.spitze_speichern(ev, t, cam, x, y, b.get("quelle"), str(b.get("feld") or "") or None))
                return self._json(camlib.spitze_feld(cam, x, y))
            except (TypeError, ValueError, OSError) as e:
                return self._json({"error": str(e) or "Geht nicht"}, 400)
        if len(rest) == 3 and rest[0] == "spitzebild" and camlib and rest[1].isdigit() and rest[2].isdigit():
            try:
                img = camlib.spitze_bild(int(rest[1]), float(q.get("t", 0) or 0), int(rest[2]), float(q.get("x", 0)), float(q.get("y", 0)),
                                         float(q.get("w", 640)), float(q.get("h", 400)), max(160, min(1280, int(float(q.get("o", 640))))),
                                         vorher=q.get("v") == "1")
            except (TypeError, ValueError):
                img = None
            if not img:
                return self._json({"error": "Kein Bild"}, 404)
            return self._jpeg(img, "max-age=3600")
        if len(rest) == 2 and rest[0] in ("beweis", "live"):
            img = None
            if _detector and rest[1].isdigit():
                if rest[0] == "beweis":
                    hit = _detector.proofs.get(int(rest[1]))
                    # Nummern beginnen nach jedem Neustart bei 1: nur ausliefern, wenn auch die Wurfzeit passt
                    if hit and abs(hit[2] - float(q.get("t", 0) or 0)) <= 2:
                        img = hit[1]
                        nr = q.get("n", "")
                        if nr.isdigit() and 1 <= int(nr) <= 9:      # Nummer des Pfeils dazu (Korrigier-Fenster)
                            img = _detector.proof_mit_nummer(hit, int(nr))
                else:
                    img = _detector.live_small(int(rest[1]), max(160, min(1280, int(q.get("w", 480)))))
            if not img:
                return self._json({"error": "Kein Bild"}, 404)
            return self._jpeg(img, "max-age=3600" if rest[0] == "beweis" else "no-store")
        if len(rest) == 2 and rest[0] == "snapshot":
            img = _detector.snapshot(int(rest[1]), overlay=q.get("overlay", "1") == "1") if _detector else None
            if not img:
                return self._json({"error": "Kein Bild"}, 404)
            self.send_response(200)
            self.send_header("Content-Type", "image/jpeg")
            self.send_header("Content-Length", str(len(img)))
            self.end_headers()
            self.wfile.write(img)
            return
        if len(rest) == 2 and rest[0] == "autocalibrate" and method == "POST":
            if not _detector:
                raise ValueError("Kameras sind aus.")
            return self._json(_detector.auto_calibrate(int(rest[1]), self._body().get("hint")))
        if len(rest) == 2 and rest[0] == "calibrate" and method == "POST":
            if not _detector:
                raise ValueError("Kameras sind aus.")
            return self._json(_detector.calibrate(int(rest[1]), self._body().get("points")))
        return self._json({"error": "Nicht gefunden"}, 404)

    def _online(self, method, rest):
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        if rest == ["status"]:
            return self._json(online_status())
        if rest == ["log"] and method == "GET":   # Online-Protokoll ansehen (letzte Zeilen)
            return self._json({"datei": ONLINE_LOG, "zeilen": [l.rstrip("\n") for l in online_log_tail(int(q.get("n", 400)))]})
        if rest == ["log"] and method == "POST":  # Ereignis vom TV-Browser (z. B. fremden Stand uebernommen)
            b = self._body()
            _olog("tv_" + re.sub(r"[^a-z_]", "", str(b.get("ev") or ""))[:30],
                  **{k: (v if isinstance(v, (int, float, bool)) or v is None else str(v)[:200]) for k, v in (b.get("f") or {}).items()
                     if isinstance(k, str) and k.isidentifier() and k not in ("ev", "t", "rolle")})
            return self._json({"ok": True})
        if rest == ["state"] and method == "GET":
            return self._json(online_local_state(int(q.get("since", -1)), min(15.0, float(q.get("wait", 10)))))
        if rest == ["state"] and method == "POST":
            b = self._body()
            return self._json(online_local_put(int(b.get("base", -1)), b.get("game")))
        if rest == ["bild"] and method == "GET":    # Live-Bild eines anderen Boards
            return self._json(online_bild_holen(str(q.get("site") or "")[:20], int(q.get("since", -1))))
        if rest == ["bild"] and method == "POST":   # eigenes Board fotografieren und schicken
            threading.Thread(target=lambda: _quiet(online_bild_senden), daemon=True).start()
            return self._json({"ok": True})
        if method != "POST":
            return self._json({"error": "Nicht gefunden"}, 404)
        b = self._body()
        if rest == ["host"]:
            upd = {}
            if "addr" in b:
                a = str(b.get("addr") or "").strip().lower()
                a = a.replace("https://", "").replace("http://", "").split("/")[0].split(":")[0]
                upd["online_addr"] = a[:100]
            if "name" in b:
                upd["online_name"] = str(b.get("name") or "").strip()[:30]
            if upd:
                save_settings(upd)
            if b.get("open", True):
                online_host_start()
            return self._json(online_status())
        if rest == ["join"]:
            if "name" in b:
                save_settings({"online_name": str(b.get("name") or "").strip()[:30]})
            online_join(str(b.get("code") or ""))
            return self._json(online_status())
        if rest == ["stop"]:
            online_stop()
            return self._json(online_status())
        if rest == ["players"]:
            return self._json(online_set_players(b.get("ids") or []))
        if rest in (["lern", "send"], ["lern", "fetch"]):
            return self._json(online_lern(rest[1], bool(b.get("bilder"))))
        if rest == ["newkey"]:  # alte Einladungen ungueltig machen
            save_settings({"online_key": secrets.token_urlsafe(18)})
            return self._json(online_status())
        return self._json({"error": "Nicht gefunden"}, 404)

    def _pair(self, code):
        """QR-Code vom TV: Handy anmelden und direkt zur Fernbedienung weiterleiten."""
        now = time.time()
        REMOTE["fails"] = [t for t in REMOTE["fails"] if now - t < 60]
        ok = (get_settings().get("remote_enabled") and len(REMOTE["fails"]) < 5
              and secrets.compare_digest(code, remote_pair_code()))
        self.send_response(302)
        if ok:
            self.send_header("Set-Cookie", token_cookie(remote_add_token()))
            self.send_header("Location", "/#handy")
        else:
            REMOTE["fails"].append(now)
            self.send_header("Location", "/#pin")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _musik(self, method, rest):
        q = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
        try:
            if rest == ["status"] and method == "GET":
                return self._json(musik_status())
            if rest == ["bild"] and method == "GET":
                b = musik_bild()
                if not b:
                    return self._json({"error": "Kein Bild"}, 404)
                self.send_response(200)
                self.send_header("Content-Type", b[1])
                self.send_header("Cache-Control", "max-age=3600")
                self.send_header("Content-Length", str(len(b[0])))
                self.end_headers()
                self.wfile.write(b[0])
                return
            if rest == ["einrichtung"] and method == "GET":
                return self._json(musik_info())
            if rest and rest[0] == "box":   # Bluetooth-Box einrichten: nur am Dart-PC selbst
                if not self._is_local():
                    return self._json({"error": "Nur am Dart-PC möglich."}, 403)
                if rest == ["box"] and method == "GET":
                    return self._json(box_status())
                if method == "POST" and rest == ["box", "suchen"]:
                    return self._json(box_suchen())
                if method == "POST" and rest == ["box", "verbinden"]:
                    return self._json(box_verbinden())
                if method == "POST" and rest == ["box", "koppeln"]:
                    return self._json(box_koppeln(self._body().get("mac")))
            if rest == ["suche"] and method == "GET":
                return self._json({"sender": musik_sender_suchen(q.get("q"))})
            if rest == ["playlists"] and method == "GET":
                return self._json(musik_playlists())
            if method != "POST":
                return self._json({"error": "Nicht gefunden"}, 404)
            b = self._body()
            if rest == ["einrichtung"]:
                return self._json(musik_einrichten(b.get("url"), b.get("key"), b.get("player")))
            if rest == ["cmd"]:
                return self._json(musik_befehl(b))
            if rest == ["ducken"]:
                return self._json(musik_ducken(bool(b.get("an"))))
            if rest == ["sender"]:
                return self._json(musik_sender_merken(b))
        except (ValueError, TypeError) as e:
            return self._json({"error": str(e)}, 400)
        return self._json({"error": "Nicht gefunden"}, 404)

    def _linie_pair(self, code):
        """QR-Code fuers Tablet an der Linie: koppeln und direkt zur Tablet-Ansicht."""
        now = time.time()
        REMOTE["fails"] = [t for t in REMOTE["fails"] if now - t < 60]
        ok = (get_settings().get("remote_enabled") and len(REMOTE["fails"]) < 5
              and secrets.compare_digest(code, linie_code()))
        self.send_response(302)
        if ok:
            tok = linie_anmelden()
            self.send_header("Set-Cookie", token_cookie(tok))
            # Die Kopplung steckt in der Adresse: so nimmt sie "Zum Home-Bildschirm" am iPad mit (eigene Cookies dort)
            self.send_header("Location", f"/l/{tok}#linie")
        else:
            REMOTE["fails"].append(now)   # die Tablet-Ansicht sagt dann, dass der Code nicht mehr gilt
            self.send_header("Location", "/#linie")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        if self.path.startswith("/api/"):
            return self._route("GET")
        if self.path.startswith("/t/"):
            return self._linie_pair(re.sub(r"[^A-Za-z0-9_-]", "", urlparse(self.path).path[3:])[:20])
        if self.path.startswith("/p/"):
            return self._pair(urlparse(self.path).path[3:].strip("/"))
        if self.path.startswith("/m/"):   # Mitspieler-Code: Auswahl am Handy (Konto oder Name)
            code = re.sub(r"[^A-Za-z0-9_-]", "", urlparse(self.path).path[3:])[:20]
            self.send_response(302)
            self.send_header("Location", "/#mitspielen=" + code)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if urlparse(self.path).path == "/zertifikat":   # oeffentlicher Teil der Heimnetz-Zertifizierungsstelle (fuers iPad)
            if not os.path.exists(HEIM_CA):
                return self.send_error(404, "Kein Zertifikat")
            with open(HEIM_CA, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/x-x509-ca-cert")
            self.send_header("Content-Disposition", 'attachment; filename="Dartrunde-Heimnetz.crt"')
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        m = re.fullmatch(r"/l/([A-Za-z0-9_-]{8,80})(/app\.webmanifest)?", urlparse(self.path).path)
        if m:   # Tablet an der Linie: Start-Adresse mit Kopplung, als App auf dem Home-Bildschirm
            tok = m.group(1)
            if m.group(2):
                body = json.dumps({"name": "Dartrunde", "short_name": "Dartrunde", "start_url": f"/l/{tok}#linie", "scope": "/",
                                   "display": "standalone", "orientation": "any", "background_color": "#0d0812", "theme_color": "#0d0812",
                                   "icons": [{"src": "/apple-touch-icon.png", "sizes": "180x180", "type": "image/png"}]}).encode()
                ctype = "application/manifest+json"
            else:
                with open(os.path.join(STATIC, "app.html"), "rb") as f:
                    body = PAGE_HEAD.replace(b"</head>", (
                        b'<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">'
                        b'<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
                        b'<meta name="apple-mobile-web-app-title" content="Dartrunde"><meta name="theme-color" content="#0d0812">'
                        b'<link rel="apple-touch-icon" href="/apple-touch-icon.png">'
                        b'<link rel="manifest" href="/l/' + tok.encode() + b'/app.webmanifest"></head>'), 1) + f.read()
                ctype = "text/html; charset=utf-8"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if urlparse(self.path).path in ("/", "/index.html"):
            with open(os.path.join(STATIC, "app.html"), "rb") as f:
                body = PAGE_HEAD + f.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def do_POST(self):
        return self._route("POST")

    def do_PUT(self):
        return self._route("PUT")

    def do_DELETE(self):
        return self._route("DELETE")


def pfeile_auf_gemischt():
    """Einmal nach dem Update: alle Spieler auf "gemischt" stellen und die Automatik aus. Ob ein Set von Hand gewaehlt
    oder von der Automatik gesetzt wurde, laesst sich nicht unterscheiden, also alle. Die Sets selbst (Meine Pfeile,
    Gelerntes, Statistik) bleiben; wer will, waehlt seins wieder aus."""
    with _pf_lock:
        s = get_settings()
        if s.get("pfeile_gemischt_2026"):
            return
        alle = s.get("dartsets") or []
        listen = dict(s.get("player_set_listen") or {})
        for pid, name in (s.get("player_dartsets") or {}).items():
            # ohne eigene Liste leitet "Meine Pfeile" sie aus dem aktuellen Set ab: das Set dort behalten
            if name and name != "gemischt" and name in alle and not isinstance(listen.get(pid), list):
                listen[pid] = [name]
        save_settings({"player_dartsets": {}, "player_set_listen": listen, "pfeile_auto": False, "pfeile_gemischt_2026": True})


def pfeile_automatik_neu():
    """Einmal nach dem Update: Automatik wieder an, jetzt mit den vorsichtigen Regeln."""
    s = get_settings()
    if not s.get("pfeile_auto_neu_2026"):
        save_settings({"pfeile_auto": True, "pfeile_auto_neu_2026": True})
