"""Teil von server.py: Online-Spiel, Vermittler, Sammelstelle, Netz, Lerndaten.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Online-Spiel
# Dartrunde gegen Dartrunde uebers Internet, ohne fremden Dienst dazwischen.
# Ein Dart-PC ist Gastgeber: Er oeffnet einen eigenen Port (nur fuers Online-Spiel, nicht die App),
# die FritzBox leitet ihn weiter. Die anderen verbinden sich mit einem Einladungscode, der Adresse,
# geheimen Schluessel und den Fingerabdruck des Zertifikats enthaelt (verschluesselt, nur mit Code).
# Der Gastgeber haelt den gemeinsamen Spielstand mit Versionsnummer (gegen gleichzeitiges Schreiben).
# Jeder TV spielt Caller, Effekte und Licht selbst ab. Spieler vom anderen Board bekommen hier ein
# eigenes Konto, damit Statistik, Rekorde und Duelle ganz normal weiterlaufen.
import hmac as _hmac
import http.client as _httpc
import ssl as _ssl

ONLINE = {"cond": threading.Condition(), "role": None, "epoch": secrets.token_hex(4), "rev": 0, "ver": 0,
          "lver": 0, "game": None, "sites": {}, "photos": {}, "srv": None, "peer": None, "connected": False,
          "error": "", "last_ok": 0, "tls": False, "upnp": "", "ext_ip": "", "gen": 0, "fails": [],
          "hello": False, "map_lock": threading.Lock()}
ONLINE_PORT_DEFAULT = 8423


def _online_bump():
    """Lokale Zuschauer (TV-Browser) wecken. Aufrufer haelt ONLINE['cond']."""
    ONLINE["lver"] += 1
    ONLINE["cond"].notify_all()


# ---- Online-Protokoll: jede Verbindung, jede Anfrage und jeder Sync-Fehler landet dauerhaft in online.log
# (eine JSON-Zeile je Ereignis, bleibt nach Neustart erhalten). Ab 5 MB wird die alte Datei zu online-alt.log.
# Keine Schluessel, Einladungscodes oder Signaturen, nur Pfad ohne Abfrage-Teil, Zeiten und Groessen.
ONLINE_LOG = os.path.join(BASE, "online.log")
ONLINE_LOG_MAX = 5_000_000
_olog_lock = threading.Lock()


def _olog(ev, **f):
    try:
        now = time.time()
        rec = {"t": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(now)) + ("%.3f" % (now % 1))[1:],
               "ev": ev, "rolle": ONLINE.get("role")}
        rec.update({k: v for k, v in f.items() if v is not None})
        line = json.dumps(rec, ensure_ascii=False, default=str) + "\n"
        with _olog_lock:
            try:
                if os.path.getsize(ONLINE_LOG) > ONLINE_LOG_MAX:
                    os.replace(ONLINE_LOG, os.path.join(BASE, "online-alt.log"))
            except OSError:
                pass
            with open(ONLINE_LOG, "a", encoding="utf-8") as fh:
                fh.write(line)
    except Exception:
        pass   # Protokoll darf das Spiel nie stoeren


def _gsum(game):
    """Kurzer Fingerabdruck eines Spielstands fuers Protokoll (Spiel-Id, Wuerfe, Pruefsumme)."""
    if not game:
        return None
    try:
        raw = json.dumps(game, sort_keys=True, default=str).encode()
        o = game.get("online") or {}
        n = sum(len(leg.get("turns") or []) for leg in (game.get("legs") or []) if isinstance(leg, dict))
        return {"id": o.get("id"), "ab": bool(o.get("aborted")) or None, "legs": len(game.get("legs") or []) or None, "runden": n or None,
                "h": hashlib.md5(raw).hexdigest()[:8], "kb": round(len(raw) / 1024, 1)}
    except Exception:
        return None


def online_log_tail(n=400):
    """Die letzten Zeilen des Online-Protokolls (fuer Handy/TV und zum Auswerten)."""
    out = []
    for f in (os.path.join(BASE, "online-alt.log"), ONLINE_LOG):
        try:
            with open(f, encoding="utf-8", errors="replace") as fh:
                out += fh.readlines()
        except OSError:
            pass
    return out[-n:]


def online_site():
    uid = get_settings().get("online_site")
    if not uid:
        uid = secrets.token_hex(6)
        save_settings({"online_site": uid})
    return uid


def online_name():
    return (get_settings().get("online_name") or "").strip()[:30] or "Dartrunde"


def _pip_import(mod, pkg):
    try:
        return __import__(mod)
    except ImportError:
        pass
    py = os.path.join(os.path.dirname(sys.executable), "python.exe")
    if not os.path.exists(py):
        py = sys.executable
    req = os.path.join(BASE, "requirements.txt")      # feste Versionen wie beim Installieren
    fest = ["-c", req] if os.path.exists(req) else []
    try:
        subprocess.run([py, "-m", "pip", "install", "--no-warn-script-location", *fest, pkg], capture_output=True,
                       timeout=600, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        import importlib
        importlib.invalidate_caches()
        return __import__(mod)
    except Exception:
        return None


def _online_cert():
    """Eigenes Zertifikat (einmal erzeugt). Ohne 'cryptography' geht es auch, dann nur signiert statt verschluesselt."""
    cert, key = os.path.join(BASE, "online-zertifikat.pem"), os.path.join(BASE, "online-schluessel.pem")
    if os.path.exists(cert) and os.path.exists(key):
        return cert, key
    if not _pip_import("cryptography", "cryptography"):
        return None
    try:
        import datetime
        from cryptography import x509
        from cryptography.x509.oid import NameOID
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        k = ec.generate_private_key(ec.SECP256R1())
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Dartrunde")])
        now = datetime.datetime.now(datetime.timezone.utc)
        c = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(k.public_key())
             .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
             .not_valid_after(now + datetime.timedelta(days=3650)).sign(k, hashes.SHA256()))
        with open(key, "wb") as f:
            f.write(k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        with open(cert, "wb") as f:
            f.write(c.public_bytes(serialization.Encoding.PEM))
        return cert, key
    except Exception:
        return None


def _cert_fp_pem(path):
    with open(path) as f:
        der = _ssl.PEM_cert_to_DER_cert(f.read())
    return hashlib.sha256(der).hexdigest()[:40]


def _sign(key, method, path, ts, body):
    return _hmac.new(key.encode(), f"{method}\n{path}\n{ts}\n".encode() + (body or b""), hashlib.sha256).hexdigest()


def online_invite():
    s = get_settings()
    if ONLINE["role"] != "host":
        return ""
    relay = _relay_url()
    if relay:   # ueber den Vermittler: keine Adresse des Dart-PCs noetig
        inv = {"r": relay, "k": s.get("online_key"), "n": online_name()}
        return "DR1." + base64.urlsafe_b64encode(json.dumps(inv, separators=(",", ":")).encode()).decode().rstrip("=")
    addr = (s.get("online_addr") or "").strip() or ONLINE["ext_ip"]
    if not addr:
        return ""
    inv = {"a": addr, "p": int(s.get("online_port") or ONLINE_PORT_DEFAULT), "k": s.get("online_key"), "n": online_name()}
    cert = os.path.join(BASE, "online-zertifikat.pem")
    if ONLINE["tls"] and os.path.exists(cert):
        inv["f"] = _cert_fp_pem(cert)
    return "DR1." + base64.urlsafe_b64encode(json.dumps(inv, separators=(",", ":")).encode()).decode().rstrip("=")


def parse_invite(code):
    code = "".join((code or "").split())
    i = code.find("DR1.")
    if i < 0:
        raise ValueError("Das ist kein Dartrunde-Einladungscode. Er beginnt mit DR1.")
    raw = code[i + 4:]
    raw = raw[:len(raw) - len(raw) % 4 if len(raw) % 4 == 1 else len(raw)]
    try:
        inv = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
        assert inv["k"] and (inv.get("r") or (inv["a"] and int(inv["p"])))
    except Exception:
        raise ValueError("Der Einladungscode ist unvollständig. Bitte komplett kopieren.")
    return inv


# ---- Router (UPnP): Port selbst freigeben und die Internet-Adresse erfahren
def _upnp_services():
    msg = ("M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\n"
           "ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1\r\n\r\n").encode()
    locs = set()
    # Die Suche ueber jede eigene Heimnetz-Adresse schicken: Mit mehreren Netzwerkadaptern (WLAN, LAN,
    # Bluetooth, virtuelle) nimmt Windows sonst gern einen toten Adapter und niemand antwortet.
    try:
        mine = local_ips()
    except Exception:
        mine = []
    socks = []
    for ip in mine or [""]:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.bind((ip, 0))
            if ip:
                s.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, socket.inet_aton(ip))
            s.sendto(msg, ("239.255.255.250", 1900))
            socks.append(s)
        except OSError:
            pass
    end = time.time() + 2.5
    for s in socks:
        try:
            while True:
                left = end - time.time()
                if left <= 0:
                    break
                s.settimeout(left)
                data, _ = s.recvfrom(4096)
                for line in data.decode(errors="ignore").split("\r\n"):
                    if line.lower().startswith("location:"):
                        locs.add(line.split(":", 1)[1].strip())
        except OSError:
            pass
        finally:
            s.close()
    if not locs:  # Notloesung: FritzBox direkt fragen (Standardadresse ihrer UPnP-Beschreibung)
        for ip in mine:
            locs.add("http://" + ".".join(ip.split(".")[:3] + ["1"]) + ":49000/igddesc.xml")
        locs.add("http://fritz.box:49000/igddesc.xml")
    import xml.etree.ElementTree as ET
    from urllib.parse import urljoin
    out = []
    for loc in locs:
        try:
            root = ET.fromstring(urllib.request.urlopen(loc, timeout=3).read())
        except Exception:
            continue
        for svc in root.iter():
            if not svc.tag.endswith("service"):
                continue
            st = ctl = None
            for ch in svc:
                if ch.tag.endswith("serviceType"):
                    st = ch.text
                elif ch.tag.endswith("controlURL"):
                    ctl = ch.text
            if st and ctl and ("WANIPConnection" in st or "WANPPPConnection" in st):
                out.append((urljoin(loc, ctl), st, urlparse(loc).hostname))
    return out


def _soap(url, st, action, args):
    body = "".join(f"<{k}>{v}</{k}>" for k, v in args.items())
    env = (f'<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" '
           f's:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:{action} xmlns:u="{st}">{body}'
           f'</u:{action}></s:Body></s:Envelope>').encode()
    req = urllib.request.Request(url, data=env, headers={"Content-Type": 'text/xml; charset="utf-8"',
                                                         "SOAPAction": f'"{st}#{action}"'})
    try:
        return urllib.request.urlopen(req, timeout=4).read().decode(errors="ignore")
    except urllib.error.HTTPError as e:
        txt = e.read().decode(errors="ignore")
        import re
        m = re.search(r"<errorCode>(\d+)</errorCode>", txt)
        raise RuntimeError(m.group(1) if m else str(e.code))


def online_upnp(port):
    """Freigabe in der FritzBox anlegen. Klappt nur, wenn dort fuer den Dart-PC
    'Selbststaendige Portfreigaben erlauben' an ist. Sonst: Freigabe einmal von Hand."""
    import re
    try:
        svcs = _upnp_services()
    except Exception:
        svcs = []
    if not svcs:
        ONLINE["upnp"] = "kein-upnp"
        return
    for url, st, router in svcs:
        try:
            x = _soap(url, st, "GetExternalIPAddress", {})
            m = re.search(r"<NewExternalIPAddress>([^<]+)<", x)
            if m and m.group(1) not in ("0.0.0.0", ""):
                ONLINE["ext_ip"] = m.group(1)
        except Exception:
            pass
        try:
            u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            u.connect((router, 1900))
            me = u.getsockname()[0]
            u.close()
        except OSError:
            continue
        for lease in (0, 604800):
            try:
                _soap(url, st, "AddPortMapping", {
                    "NewRemoteHost": "", "NewExternalPort": port, "NewProtocol": "TCP", "NewInternalPort": port,
                    "NewInternalClient": me, "NewEnabled": 1, "NewPortMappingDescription": "Dartrunde Online",
                    "NewLeaseDuration": lease})
                ONLINE["upnp"] = "ok"
                return
            except RuntimeError as e:
                ONLINE["upnp"] = "verboten" if str(e) in ("606", "401", "403") else "belegt" if str(e) == "718" else "fehler-" + str(e)
                if str(e) != "725":  # 725 = nur feste Freigaben: dann mit Lease nochmal
                    break
    return


# ---- Gastgeber: gemeinsamer Spielstand
def _public_sites():
    now = time.time()
    return {k: {"name": v["name"], "players": v["players"], "host": v.get("host", False),
                "online": v.get("host", False) or now - v.get("seen", 0) < 45} for k, v in ONLINE["sites"].items()}


def _snapshot():
    return {"epoch": ONLINE["epoch"], "rev": ONLINE["rev"], "ver": ONLINE["ver"], "game": ONLINE["game"],
            "sites": _public_sites()}


def host_state(since, epoch, site, wait):
    with ONLINE["cond"]:
        if site in ONLINE["sites"]:
            ONLINE["sites"][site]["seen"] = time.time()
        end = time.time() + wait
        while epoch == ONLINE["epoch"] and ONLINE["ver"] <= since and ONLINE["role"] == "host":
            left = end - time.time()
            if left <= 0:
                break
            ONLINE["cond"].wait(left)
        return _snapshot()


def host_put(base, epoch, game, site):
    with ONLINE["cond"]:
        if epoch != ONLINE["epoch"] or base != ONLINE["rev"]:
            _olog("sync_konflikt", site=site, base=base, rev=ONLINE["rev"],
                  epoch_falsch=(epoch != ONLINE["epoch"]) or None, neu=_gsum(game), stand=_gsum(ONLINE["game"]))
            return dict(_snapshot(), ok=False)
        ONLINE["game"] = game
        ONLINE["rev"] += 1
        ONLINE["ver"] += 1
        _online_bump()
        _olog("stand_neu", site=site, rev=ONLINE["rev"], spiel=_gsum(game))
        return dict(_snapshot(), ok=True)


def host_hello(site, name, players, host=False):
    ps = [{"rid": int(p["rid"]), "name": str(p["name"])[:30], "photo": bool(p.get("photo")),
           **({"pr": p["pr"]} if isinstance(p.get("pr"), dict) else {}),
           **({"aus": str(p["aus"])[:64]} if p.get("aus") else {})} for p in (players or [])][:16]
    with ONLINE["cond"]:
        old = ONLINE["sites"].get(site)
        ONLINE["sites"][site] = {"name": str(name or "Gast")[:30], "players": ps, "seen": time.time(), "host": host}
        if not old or old["players"] != ps or old["name"] != name:
            ONLINE["ver"] += 1
            _online_bump()
            _olog("board_da" if not old else "board_geaendert", site=site, name=str(name or "")[:30],
                  spieler=[p["name"] for p in ps])
        return _snapshot()


def _online_auth(method, path, headers, body, ip):
    now = time.time()
    ONLINE["fails"] = [f for f in ONLINE["fails"] if now - f[1] < 600]
    if sum(1 for f in ONLINE["fails"] if f[0] == ip) >= 20:
        return False
    key = get_settings().get("online_key") or ""
    ts = headers.get("X-Ts") or "0"
    sig = headers.get("X-Sig") or ""
    try:
        fresh = abs(now - int(ts)) < 600
    except ValueError:
        fresh = False
    ok = bool(key) and fresh and _hmac.compare_digest(sig, _sign(key, method, path, ts, body))
    if not ok:
        ONLINE["fails"].append((ip, now))
        _olog("anmeldung_falsch", ip=ip, pfad=urlparse(path).path, zeit_ok=fresh, ts_diff=(round(now - int(ts)) if ts.isdigit() else None))
    return ok


# ---- Eingang: Lerndaten von anderen Boards warten hier, bis jemand am TV sie annimmt
def _eingang_dir():
    d = os.path.join(camlib.LERN_DIR, "eingang")
    os.makedirs(d, exist_ok=True)
    return d


def lern_eingang_put(raw, who):
    if not camlib:
        raise ValueError("Am Gastgeber-PC gibt es keine Kamera-Lerndaten.")
    d = _eingang_dir()
    old = sorted(f for f in os.listdir(d) if f.endswith(".zip"))
    for f in old[:-4]:          # hoechstens 5 warten, aeltere fliegen raus
        os.remove(os.path.join(d, f))
    fid = time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)
    with open(os.path.join(d, fid + ".zip"), "wb") as f:
        f.write(raw)
    with open(os.path.join(d, fid + ".json"), "w", encoding="utf-8") as f:
        json.dump({"von": who, "t": time.time(), "bytes": len(raw)}, f)
    return fid


def lern_eingang_list():
    if not camlib:
        return []
    d, out = _eingang_dir(), []
    for f in sorted(os.listdir(d)):
        if f.endswith(".json"):
            try:
                with open(os.path.join(d, f), encoding="utf-8") as fh:
                    out.append(dict(json.load(fh), id=f[:-5]))
            except (OSError, ValueError):
                pass
    return out


def lern_eingang_decide(fid, accept):
    if not re.match(r"^\d{8}-\d{6}-[0-9a-f]{6}$", fid or ""):
        raise ValueError("Unbekannt")
    d = _eingang_dir()
    z, j = os.path.join(d, fid + ".zip"), os.path.join(d, fid + ".json")
    if not os.path.exists(z):
        raise ValueError("Schon erledigt")
    try:
        if accept:
            with open(z, "rb") as f:
                return dict(camlib.lern_import(f.read()), angenommen=True)
        return {"ok": True, "angenommen": False}
    finally:
        for p in (z, j):
            try:
                os.remove(p)
            except OSError:
                pass


# ---- Live-Bilder im Online-Spiel: nach jedem erkannten Pfeil schickt das Board ein echtes Kamerabild der Scheibe
# (Detector.board_bild) zum Gastgeber; die anderen holen es dort ab, solange ein Spieler dieses Boards dran ist.
# Wie der Spielstand Ende-zu-Ende verschluesselt (Vermittler) bzw. signiert (direkt). Nur das jeweils neueste Bild
# je Board wird gehalten, im Speicher, nichts auf der Platte.
ONLINE_BILD_MAX = 400_000


def online_bild_put(site, img):
    with ONLINE["cond"]:
        b = ONLINE.setdefault("bilder", {})
        n = (b.get(site) or {}).get("n", 0) + 1
        b[site] = {"n": n, "t": time.time(), "img": img}


def online_bild_get(site, since=-1):
    b = (ONLINE.get("bilder") or {}).get(site)
    if not b or b["n"] <= since:
        return {"n": b["n"] if b else 0, "data": ""}
    return {"n": b["n"], "t": b["t"], "data": "data:image/jpeg;base64," + base64.b64encode(b["img"]).decode()}


def _quiet(f):
    try:
        f()
    except Exception as e:
        print("Live-Bild:", e)


def online_bild_senden():
    """Eigenes Board fotografieren und an alle verteilen (Gastgeber: selbst halten, Gast: zum Gastgeber)."""
    if not ONLINE["role"] or not _detector:
        return {"ok": False}
    img = _detector.board_bild()
    if not img:
        return {"ok": False}
    if ONLINE["role"] == "host":
        online_bild_put(online_site(), img)
    else:
        _peer_req("POST", f"/o/bild/{online_site()}", {"data": "data:image/jpeg;base64," + base64.b64encode(img).decode()}, timeout=15)
    return {"ok": True, "bytes": len(img)}


def online_bild_holen(site, since=-1):
    if ONLINE["role"] == "host" or site == online_site():
        if site == online_site() and ONLINE["role"] != "host":
            return {"n": 0, "data": ""}     # das eigene Bild braucht man hier nicht
        return online_bild_get(site, since)
    if ONLINE["role"] == "guest":
        return _peer_req("GET", f"/o/bild/{site}?since={int(since)}", timeout=15)
    return {"n": 0, "data": ""}


def online_dispatch(method, path, headers, raw, ip):
    """Wie _online_dispatch, aber jede Anfrage mit Dauer und Ergebnis ins Online-Protokoll."""
    t0 = time.time()
    try:
        st, ct, out = _online_dispatch(method, path, headers, raw, ip)
    except Exception as e:
        _olog("anfrage_fehler", weg="vermittler" if ip == "vermittler" else "direkt", m=method,
              pfad=urlparse(path).path, ms=int((time.time() - t0) * 1000), fehler=repr(e)[:200])
        raise
    u = urlparse(path)
    if u.path != "/o/ping" or st != 200:
        err = None
        if st != 200 and ct == "application/json":
            try:
                err = json.loads(out).get("error")
            except Exception:
                pass
        _olog("anfrage", weg="vermittler" if ip == "vermittler" else "direkt", m=method, pfad=u.path,
              st=st, ms=int((time.time() - t0) * 1000), rein=len(raw or b""), raus=len(out or b""), fehler=err)
    return st, ct, out


def _online_dispatch(method, path, headers, raw, ip):
    """Eine Anfrage eines Gastes beantworten (direkt ueber den eigenen Port oder ueber den Vermittler).
    Liefert (Status, Content-Type, Bytes)."""
    js = lambda d, st=200: (st, "application/json", json.dumps(d).encode())
    if ONLINE["role"] != "host":
        return js({"error": "Der Gastgeber hat das Online-Spiel beendet."}, 503)
    if not _online_auth(method, path, headers, raw, ip):
        return js({"error": "Falscher oder alter Einladungscode."}, 401)
    u = urlparse(path)
    q = {k: v[0] for k, v in parse_qs(u.query).items()}
    parts = u.path.strip("/").split("/")
    body = json.loads(raw) if raw and parts != ["o", "lern"] else {}
    if parts == ["o", "ping"]:
        return js({"ok": True, "name": online_name()})
    if parts == ["o", "hello"] and method == "POST":
        return js(host_hello(str(body.get("site"))[:20], body.get("name"), body.get("players")))
    if parts == ["o", "state"] and method == "GET":
        return js(host_state(int(q.get("since", -1)), q.get("epoch", ""), q.get("site", ""), min(25, float(q.get("wait", 20)))))
    if parts == ["o", "state"] and method == "POST":
        return js(host_put(int(body.get("base", -1)), body.get("epoch", ""), body.get("game"), str(body.get("site"))))
    if parts == ["o", "lern"]:  # Lerndaten direkt zwischen den Boards (nur mit Einladungscode)
        if not camlib:
            return js({"error": "Am Gastgeber-PC gibt es keine Kamera-Lerndaten."}, 400)
        if method == "POST":
            # Nicht gleich einlesen: erst in den Eingang, am TV kommt eine deutliche Warnung mit Annehmen/Ablehnen
            who = str(q.get("von") or "")[:30]
            try:
                fid = lern_eingang_put(raw, who)
            except ValueError as e:
                return js({"error": str(e)}, 400)
            remote_cmd({"type": "lern_frage", "id": fid, "von": who, "bytes": len(raw)})
            return js({"ok": True, "wartet": True, "text": "Angekommen. Am anderen Board muss es erst angenommen werden."})
        return 200, "application/zip", camlib.lern_export("klein" if q.get("bilder") == "1" else False, app_version())
    if len(parts) == 3 and parts[:2] == ["o", "bild"]:   # Live-Bild eines Boards (nach jedem Wurf)
        site = parts[2][:20]
        if method == "POST":
            d = body.get("data") or ""
            if d.startswith("data:image/jpeg;base64,") and len(d) < ONLINE_BILD_MAX:
                online_bild_put(site, base64.b64decode(d.partition(",")[2]))
            return js({"ok": True})
        return js(online_bild_get(site, int(q.get("since", -1))))
    if len(parts) == 4 and parts[:2] == ["o", "photo"]:
        site, rid = parts[2], int(parts[3])
        if method == "POST":
            d = body.get("data") or ""
            if d.startswith("data:image/") and len(d) < 560_000:
                ONLINE["photos"][(site, rid)] = base64.b64decode(d.partition(",")[2])
            return js({"ok": True})
        img = get_photo(rid) if site == online_site() else ONLINE["photos"].get((site, rid))
        return js({"data": "data:image/jpeg;base64," + base64.b64encode(img).decode() if img else ""})
    return js({"error": "unbekannt"}, 404)


class OnlineHandler(BaseHTTPRequestHandler):
    """Nur das Online-Spiel, sonst nichts: kein Zugriff auf App, Kameras oder Einstellungen."""

    def log_message(self, fmt, *args):
        pass

    def _handle(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > (LERN_MAX if self.path.startswith("/o/lern") else 2_000_000):
            st, ct, out = 413, "application/json", json.dumps({"error": "zu groß"}).encode()
        else:
            raw = self.rfile.read(n) if n else b""
            st, ct, out = online_dispatch(self.command, self.path, self.headers, raw, self.client_address[0])
        self.send_response(st)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_GET(self):
        try:
            self._handle()
        except Exception as e:
            try:
                b = json.dumps({"error": str(e)[:200]}).encode()
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)
            except Exception:
                pass

    do_POST = do_GET


# ---- Vermittler: Online-Spiel ohne Portfreigabe (Starlink, Mobilfunk). Siehe vermittler/vermittler.py.
# Der Gastgeber holt die Anfragen seiner Gaeste beim Vermittler ab und schickt die Antworten zurueck. Inhalt ist
# Ende-zu-Ende verschluesselt (AES-GCM); der Schluessel steckt im Einladungscode, der Vermittler kennt ihn nicht.
# Er sieht nur die Raumnummer (Hash des Schluessels) und die Paketgroessen.
def _e2e(k):
    """Aus dem Schluessel der Einladung: Raumnummer, Gastgeber-Geheimnis, Verschluesselung (je eigener Hash)."""
    kb = (k or "").encode()
    room = hashlib.sha256(b"dartrunde-raum\0" + kb).hexdigest()[:32]
    host = hashlib.sha256(b"dartrunde-gastgeber\0" + kb).hexdigest()
    aes = hashlib.sha256(b"dartrunde-inhalt\0" + kb).digest()
    return room, host, aes


def _seal(aes, obj, data=b""):
    """JSON-Kopf + Rohdaten verschluesseln: [4 Byte Kopflaenge][Kopf][Daten], dann AES-GCM mit Zufalls-Nonce."""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    head = json.dumps(obj, separators=(",", ":")).encode()
    nonce = secrets.token_bytes(12)
    return nonce + AESGCM(aes).encrypt(nonce, len(head).to_bytes(4, "big") + head + (data or b""), b"dartrunde1")


def _open(aes, blob):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    plain = AESGCM(aes).decrypt(blob[:12], blob[12:], b"dartrunde1")
    n = int.from_bytes(plain[:4], "big")
    return json.loads(plain[4:4 + n]), plain[4 + n:]


# Board-Ausweis: jede Anfrage an Vermittler und Sammelstelle wird mit dem eigenen Schluessel dieses Boards
# unterschrieben (Ed25519, liegt nur auf diesem PC). Es gibt keinen gemeinsamen App-Schluessel, den man aus der App
# auslesen koennte. Beim ersten Kontakt meldet sich das Board dort selbst an (nur Zufallsnummer + oeffentlicher
# Schluessel). Was im Spiel hin und her geht, ist davon unabhaengig Ende-zu-Ende verschluesselt.
def _board_id():
    if camlib:
        return camlib.lern_kennung()
    d = os.path.join(BASE, "lerndaten")
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "kennung.txt")
    try:
        with open(p, encoding="utf-8") as f:
            k = f.read().strip()
        if re.match(r"^[0-9a-f]{8}$", k):
            return k
    except OSError:
        pass
    k = os.urandom(4).hex()
    with open(p, "w", encoding="utf-8") as f:
        f.write(k)
    return k


def _board_headers(method, url, body):
    from cryptography.hazmat.primitives import serialization as ser
    k = _lern_board_key()
    board = _board_id()
    ts = str(int(time.time()))
    u = urlparse(url)
    path = u.path + ("?" + u.query if u.query else "")
    msg = f"{method}\n{path}\n{ts}\n{board}\n".encode() + hashlib.sha256(body or b"").digest()
    return {"X-Board": board, "X-Ts": ts, "X-Sig": k.sign(msg).hex(),
            "X-Pub": k.public_key().public_bytes(ser.Encoding.Raw, ser.PublicFormat.Raw).hex()}


# ---- Sammelstelle: Lerndaten automatisch teilen (nur mit Zustimmung, Schalter "lern_upload")
# Alle paar Minuten, wenn neue Wuerfe da sind und gerade keiner wirft (z. B. zwischen zwei Legs), geht ein kleines
# Paket raus: die neuen Wuerfe/Korrekturen und die Bildausschnitte um den Pfeil. Wichtig, weil die Kamerabilder
# nur fuer die letzten 200 Wuerfe auf dem PC bleiben. Verschluesselt fuer den oeffentlichen Schluessel der
# Trainings-Stelle (X25519 + AES-GCM); die Sammelstelle selbst kann nichts lesen. Signiert mit dem eigenen
# Schluessel dieses Boards (Ed25519), damit niemand unter seinem Namen schickt oder seine Daten loescht.
SAMMEL_PUB = "0" * 64
LERN_UP = {"lock": threading.Lock(), "last_try": 0, "error": "", "busy": False}


def _lern_up_paths():
    d = os.path.join(BASE, "lerndaten")
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, "board-schluessel.pem"), os.path.join(d, "hochgeladen.json")


def _lern_board_key():
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
    from cryptography.hazmat.primitives import serialization as ser
    p, _ = _lern_up_paths()
    if os.path.exists(p):
        with open(p, "rb") as f:
            return ser.load_pem_private_key(f.read(), None)
    k = Ed25519PrivateKey.generate()
    with open(p, "wb") as f:
        f.write(k.private_bytes(ser.Encoding.PEM, ser.PrivateFormat.PKCS8, ser.NoEncryption()))
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass
    return k


def _lern_seal(data):
    """Fuer die Trainings-Stelle verschluesseln: [DS1][32 Byte Einmal-Schluessel][12 Byte Nonce][AES-GCM]."""
    from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF
    from cryptography.hazmat.primitives import hashes, serialization as ser
    eph = X25519PrivateKey.generate()
    shared = eph.exchange(X25519PublicKey.from_public_bytes(bytes.fromhex(SAMMEL_PUB)))
    key = HKDF(hashes.SHA256(), 32, None, b"dartrunde-sammelstelle1").derive(shared)
    nonce = secrets.token_bytes(12)
    epub = eph.public_key().public_bytes(ser.Encoding.Raw, ser.PublicFormat.Raw)
    return b"DS1" + epub + nonce + AESGCM(key).encrypt(nonce, data, b"dartrunde-sammelstelle1")


def _sammel_post(what, body=b"", raw=False):
    base = (get_settings().get("lern_sammel") or "").strip().rstrip("/")
    if not base:
        raise RuntimeError("Keine Sammelstelle eingestellt")
    url = f"{base}/{what}"
    hdr = dict(_board_headers("POST", url, body), **{"Content-Type": "application/octet-stream"})
    req = urllib.request.Request(url, data=body, method="POST", headers=hdr)
    try:
        with urllib.request.urlopen(req, timeout=300) as r:
            if raw:
                n = int(r.headers.get("Content-Length") or 0)
                if n > LERN_PAKET_MAX:
                    raise RuntimeError("Datenpaket zu gross")
                return r.read(LERN_PAKET_MAX + 1)
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        try:
            msg = json.loads(e.read() or b"{}").get("error")
        except ValueError:
            msg = None
        raise RuntimeError(msg or f"Sammelstelle: Fehler {e.code}")


def _lern_cursor(new=None):
    _, p = _lern_up_paths()
    cur = {"t": 0, "pakete": 0, "wuerfe": 0, "zuletzt": 0}
    try:
        with open(p, encoding="utf-8") as f:
            cur.update(json.load(f))
    except (OSError, ValueError):
        pass
    if new:
        cur.update(new)
        json_sicher_speichern(p, cur)
    return cur


def lern_upload_now(force=False):
    """Alles Neue hochladen (in Paketen zu hoechstens 60 Pfeilen). Liefert den Stand."""
    if not camlib:
        raise ValueError("Lerndaten gibt es nur mit Kamera am Dart-PC.")
    with LERN_UP["lock"]:
        LERN_UP["busy"] = True
        try:
            for _ in range(20):
                cur = _lern_cursor()
                if not cur["t"]:   # beim ersten Mal: alles, was schon da ist, auch die Wuerfe von vorher
                    cur["t"] = 1
                data, t, n = camlib.lern_export_since(cur["t"], app_version())
                if not data:
                    break
                _sammel_post("s1/hoch", _lern_seal(data))
                _lern_cursor({"t": t, "pakete": cur["pakete"] + 1, "wuerfe": cur["wuerfe"] + n, "zuletzt": time.time()})
                LERN_UP["error"] = ""
                if n < 60:
                    break
        except Exception as e:
            LERN_UP["error"] = str(e)[:200]
            if force:
                raise ValueError(LERN_UP["error"])
        finally:
            LERN_UP["busy"] = False
            LERN_UP["last_try"] = time.time()
    return lern_upload_status()


def lern_upload_status():
    if not camlib:
        return {"an": False}
    cur = _lern_cursor()
    return {"an": bool(get_settings().get("lern_upload")), "pakete": cur["pakete"], "wuerfe": cur["wuerfe"],
            "zuletzt": cur["zuletzt"], "fehler": LERN_UP["error"], "laeuft": LERN_UP["busy"], "kennung": camlib.lern_kennung(),
            "empfang": _lern_empfang_state(), "fremd": camlib.lern_status().get("fremd", []),
            "netz": dict(_netz_state(), **(camlib.NETZ.status() if getattr(camlib, "NETZ_AN", False) else {}))}


# ---- Trainiertes Netz vom Dartrunde-Server holen (vermittler/netz_signieren.py)
# Nur mit gueltigem Stempel (NETZ_SIGN_PUB, Zweck "dartrunde-netz1": nie als Update oder Datenpaket gueltig). Das Netz
# laeuft vorerst nur still mit (camera.Netz) und wertet nichts. Holen teilt nichts: unabhaengig vom Schalter
# "Lerndaten teilen", nur wenn eine Sammelstelle eingestellt ist.
NETZ_HOLEN_ALLE = 6 * 3600
NETZ_MAX = 64 * 1024 * 1024


def _netz_state(new=None):
    p = os.path.join(BASE, "modell", "geholt.json")
    st = {"name": None, "zuletzt": 0, "fehler": ""}
    try:
        with open(p, encoding="utf-8") as f:
            st.update(json.load(f))
    except (OSError, ValueError):
        pass
    if new:
        st.update(new)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        json_sicher_speichern(p, st)
    return st


def netz_holen():
    """Neuestes gestempeltes Netz holen, Stempel pruefen, nach modell/ legen. -> Name des neuen Netzes oder None."""
    import io
    if not camlib or not getattr(camlib, "NETZ_AN", False):
        return None
    info = _sammel_post("s1/netz").get("netz") or {}
    name = str(info.get("name") or "")
    have = os.path.exists(os.path.join(camlib.NETZ_DIR, "netz.onnx"))
    if not re.match(r"^netz-\d{8}-\d{6}\.zip$", name) or (name == _netz_state()["name"] and have):
        _netz_state({"zuletzt": time.time(), "fehler": ""})
        return None
    if int(info.get("bytes") or 0) > NETZ_MAX:
        raise RuntimeError("Netz zu gross")
    data = _sammel_post("s1/netzpaket/" + name, raw=True)
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        z = None
    namen = {n for n in z.namelist() if not n.endswith("/")} if z is not None else set()
    # lupe.onnx (die Lupe, kern/kamera_netz.py) darf dabei sein, sonst genau diese drei Dateien, alle gestempelt
    if (z is None or not update_signed(z, b"dartrunde-netz1\n", NETZ_SIGN_PUB)
            or namen - {"lupe.onnx"} != {"netz.onnx", "netz.json", "SIGNATUR"}):
        raise RuntimeError(f"Netz {name} ist nicht richtig gestempelt und wurde verworfen")
    os.makedirs(camlib.NETZ_DIR, exist_ok=True)
    for n in ("lupe.onnx", "netz.json", "netz.onnx"):      # netz.onnx zuletzt: daran merkt das Netz, dass es neu laden muss
        if n not in namen:
            continue
        tmp = os.path.join(camlib.NETZ_DIR, n + ".neu")
        with open(tmp, "wb") as f:
            f.write(z.read(n))
        os.replace(tmp, os.path.join(camlib.NETZ_DIR, n))
    _netz_state({"name": name, "zuletzt": time.time(), "fehler": ""})
    return name


# ---- Lerndaten anderer Boards empfangen (gehoert zum Schalter "Lerndaten teilen": geben und nehmen)
# Der Server-Betreiber gibt die hochgeladenen Daten frei (vermittler/freigeben.py): entschluesselt, geprueft, aufgeraeumt und mit
# seinem Schluessel signiert (Zweck "dartrunde-daten1"). Das Board nimmt NUR so signierte Pakete an, ohne Nachfrage;
# alles andere wird verworfen. Daten kommen nach lerndaten/fremd/<board>/ (wie ein Datei-Import) und werden fuers
# Training gesammelt; sie aendern nichts an der Erkennung, solange kein Modell daraus gebaut ist.
LERN_PAKET_MAX = 512 * 1024 * 1024
LERN_FREMD_MAX = 3 * 1024 ** 3          # hoechstens 3 GB fremde Lerndaten auf diesem PC
LERN_EMPFANG_ALLE = 6 * 3600           # so oft nach neuen Paketen schauen


def _lern_empfang_state(new=None):
    p = os.path.join(BASE, "lerndaten", "empfangen.json")
    st = {"pakete": [], "zuletzt": 0, "fehler": ""}
    try:
        with open(p, encoding="utf-8") as f:
            st.update(json.load(f))
    except (OSError, ValueError):
        pass
    if new:
        st.update(new)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        json_sicher_speichern(p, st)
    return st


def _dir_size(d):
    total = 0
    for root, _, files in os.walk(d):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def lern_empfang_now():
    """Neue freigegebene Datenpakete holen, Signatur pruefen, einlesen. Liefert, wie viele Boards/Wuerfe neu sind."""
    import io
    if not camlib:
        return {}
    st = _lern_empfang_state()
    have = set(st["pakete"])
    neu = {"pakete": 0, "boards": 0, "wuerfe": 0}
    liste = _sammel_post("s1/pakete").get("pakete") or []
    for p in liste:
        name = str(p.get("name") or "")
        if name in have or not re.match(r"^daten-\d{8}-\d{6}\.zip$", name):
            continue
        if _dir_size(os.path.join(camlib.LERN_DIR, "fremd")) > LERN_FREMD_MAX:
            raise RuntimeError("Platz fuer fremde Lerndaten voll (3 GB)")
        data = _sammel_post("s1/paket/" + name, raw=True)
        try:
            z = zipfile.ZipFile(io.BytesIO(data))
        except zipfile.BadZipFile:
            z = None
        if z is None or not update_signed(z, b"dartrunde-daten1\n", DATA_SIGN_PUB):
            raise RuntimeError(f"Datenpaket {name} ist nicht richtig signiert und wurde verworfen")
        for inner in z.namelist():
            if not re.match(r"^[0-9a-f]{8}\.zip$", inner) or inner[:8] == camlib.lern_kennung():
                continue            # eigene Daten hat dieses Board schon
            c = camlib.lern_import(z.read(inner))
            neu["boards"] += 1
            neu["wuerfe"] += c.get("wuerfe", 0)
        neu["pakete"] += 1
        have.add(name)
        _lern_empfang_state({"pakete": sorted(have), "zuletzt": time.time(), "fehler": ""})
    _lern_empfang_state({"zuletzt": time.time(), "fehler": ""})
    return neu


def lern_upload_loop():
    """Jede Minute pruefen: Zustimmung da, neue Wuerfe, und seit 45 s kein Wurf (also zwischen den Runden)?"""
    time.sleep(60)
    while True:
        try:
            if (camlib and getattr(camlib, "NETZ_AN", False) and (get_settings().get("lern_sammel") or "").strip()
                    and time.time() - _netz_state()["zuletzt"] > NETZ_HOLEN_ALLE):
                d = _detector
                last = max([e["t"] for e in (d.events if d else []) if e.get("type") in ("dart", "takeout", "pulling")] or [0])
                if time.time() - last > 45 and not (d and (d.taking_out or d.busy)):    # nur zwischen den Runden
                    try:
                        netz_holen()
                    except Exception as e:
                        _netz_state({"zuletzt": time.time(), "fehler": str(e)[:200]})
        except Exception as e:
            print("Netz holen:", e)
        try:
            if camlib and get_settings().get("lern_upload") and time.time() - LERN_UP["last_try"] > 240:
                d = _detector
                last = max([e["t"] for e in (d.events if d else []) if e.get("type") in ("dart", "takeout", "pulling")] or [0])
                quiet = time.time() - last > 45 and not (d and (d.taking_out or d.busy))
                if quiet:
                    cur = _lern_cursor()
                    eig = os.path.join(camlib.LERN_DIR, "eigen.jsonl")
                    newer = os.path.exists(eig) and os.path.getmtime(eig) > (cur["t"] or 0)
                    if newer:
                        lern_upload_now()
                    if time.time() - _lern_empfang_state()["zuletzt"] > LERN_EMPFANG_ALLE:
                        try:
                            lern_empfang_now()
                        except Exception as e:
                            _lern_empfang_state({"zuletzt": time.time(), "fehler": str(e)[:200]})
        except Exception as e:
            LERN_UP["error"] = str(e)[:200]
        time.sleep(60)


def _relay_url():
    return (get_settings().get("online_relay") or "").strip().rstrip("/")


def _relay_http(url, data, headers, timeout):
    req = urllib.request.Request(url, data=data, method="POST",
                                 headers=dict(headers, **_board_headers("POST", url, data), **{"Content-Type": "application/octet-stream"}))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def _relay_host_loop(gen):
    """Gastgeber: beim Vermittler Anfragen abholen, jede in eigenem Faden beantworten."""
    s = get_settings()
    base = _relay_url()
    room, host, aes = _e2e(s.get("online_key"))
    hdr = {"X-Host": host}
    fails = 0

    seen, seen_lock = {}, threading.Lock()   # Nonces der letzten 15 Minuten: abgefangene Pakete nicht nochmal annehmen

    def answer(rid, blob):
        try:
            nonce, now = blob[:12], time.time()
            with seen_lock:
                for k in [k for k, t in seen.items() if now - t > 900]:
                    del seen[k]
                dup = nonce in seen
                seen[nonce] = now
            if dup:
                raise ValueError("Paket schon einmal angekommen (Wiederholung abgelehnt)")
            meta, raw = _open(aes, blob)   # falscher Schluessel -> Fehler, kommt nie bei online_dispatch an
            st, ct, out = online_dispatch(meta["m"], meta["p"], meta.get("h") or {}, raw, "vermittler")
            reply = _seal(aes, {"s": st, "ct": ct}, out)
        except Exception as e:
            _olog("vermittler_paket_fehler", fehler=str(e)[:200])
            reply = _seal(aes, {"s": 400, "ct": "application/json"}, json.dumps({"error": str(e)[:200]}).encode())
        t1 = time.time()
        try:
            st, _, _ = _relay_http(f"{base}/v1/{room}/reply/{rid}", reply, hdr, 30)
            if st != 200:
                _olog("vermittler_antwort_fehler", st=st, ms=int((time.time() - t1) * 1000), bytes=len(reply))
        except Exception as e:
            _olog("vermittler_antwort_fehler", fehler=_nice_err(e), ms=int((time.time() - t1) * 1000), bytes=len(reply))

    while ONLINE["gen"] == gen and ONLINE["role"] == "host":
        try:
            w = 25 if ONLINE.get("relay_ok") else 0     # erste Abfrage sofort: zeigt gleich "verbunden"
            st, data, h = _relay_http(f"{base}/v1/{room}/host?wait={w}", b"", hdr, 40)
            if st != 200:
                try:
                    why = json.loads(data or b"{}").get("error")
                except ValueError:
                    why = None
                raise RuntimeError(f"Vermittler: {why}" if why else f"Vermittler: Fehler {st}")
            if fails or not ONLINE.get("relay_ok"):
                _olog("vermittler_verbunden", nach_fehlern=fails or None)
            ONLINE["relay_ok"], ONLINE["relay_err"] = time.time(), ""
            fails = 0
            i = 0
            while i + 4 <= len(data):
                n = int.from_bytes(data[i:i + 4], "big"); rid = data[i + 4:i + 4 + n].decode(); i += 4 + n
                m = int.from_bytes(data[i:i + 4], "big"); blob = data[i + 4:i + 4 + m]; i += 4 + m
                threading.Thread(target=answer, args=(rid, blob), daemon=True).start()
        except Exception as e:
            fails += 1
            ONLINE["relay_err"] = _nice_err(e) if not str(e).startswith("Vermittler") else str(e)
            if fails <= 3 or fails % 10 == 0:
                _olog("vermittler_getrennt", fehler=ONLINE["relay_err"], versuch=fails)
            time.sleep(min(30, 2 * fails))


def _relay_req(inv, method, path, data, headers, timeout):
    """Gast: Anfrage ueber den Vermittler an den Gastgeber. Liefert (Status, Bytes)."""
    room, _, aes = _e2e(inv["k"])
    blob = _seal(aes, {"m": method, "p": path, "h": headers}, data)
    st, out, _ = _relay_http(f"{inv['r'].rstrip('/')}/v1/{room}/req", blob, {"X-Gast": online_site()}, timeout + 10)
    if st != 200:
        try:
            msg = json.loads(out or b"{}").get("error")
        except ValueError:
            msg = None
        raise RuntimeError(msg or f"Vermittler: Fehler {st}")
    meta, body = _open(aes, out)
    return meta.get("s", 200), body


def online_host_start():
    s = get_settings()
    if not s.get("online_key"):
        save_settings({"online_key": secrets.token_urlsafe(18)})
    port = int(s.get("online_port") or ONLINE_PORT_DEFAULT)
    relay = _relay_url()
    online_stop(keep_role=True)
    srv = None
    ONLINE["tls"] = False
    if not relay:
        # Nur ohne Vermittler: eigener Port fuer die Gaeste (Portfreigabe noetig). Mit Vermittler bleibt er zu,
        # dann kann von aussen niemand direkt an den Dart-PC.
        srv = ThreadingHTTPServer(("0.0.0.0", port), OnlineHandler)
        srv.daemon_threads = True
        cert = _online_cert()
        if cert:
            try:
                ctx = _ssl.SSLContext(_ssl.PROTOCOL_TLS_SERVER)
                ctx.load_cert_chain(*cert)
                srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
                ONLINE["tls"] = True
            except Exception:
                pass
    with ONLINE["cond"]:
        ONLINE.update(role="host", srv=srv, epoch=secrets.token_hex(4), rev=0, ver=0, game=None, sites={},
                      connected=True, error="")
        _online_bump()
    if srv:
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    save_settings({"online_role": "host"})
    online_set_players(s.get("online_players") or [])
    _olog("gastgeber_start", version=app_version(), weg="vermittler" if relay else "direkt", port=None if relay else port,
          tls=ONLINE["tls"], epoch=ONLINE["epoch"])
    if relay:   # ueber den Vermittler erreichbar (ohne Portfreigabe, Ende-zu-Ende verschluesselt)
        ONLINE.update(relay_ok=0, relay_err="", tls=True)
        threading.Thread(target=_relay_host_loop, args=(ONLINE["gen"],), daemon=True).start()
    else:
        threading.Thread(target=online_upnp, args=(port,), daemon=True).start()


def online_stop(keep_role=False):
    srv = ONLINE.get("srv")
    if ONLINE.get("role"):
        _olog("online_ende", neu_start=keep_role or None)
    with ONLINE["cond"]:
        ONLINE.update(role=None, srv=None, peer=None, connected=False, game=None, sites={}, error="", gen=ONLINE["gen"] + 1)
        _online_bump()
    if srv:
        threading.Thread(target=lambda: (srv.shutdown(), srv.server_close()), daemon=True).start()
    if not keep_role:
        save_settings({"online_role": ""})


# ---- Gast: Verbindung zum Gastgeber
def _peer_req(method, path, body=None, timeout=12, raw=None, want_raw=False):
    t0 = time.time()
    try:
        out = _peer_req0(method, path, body, timeout, raw, want_raw)
    except Exception as e:
        _olog("gast_anfrage_fehler", m=method, pfad=urlparse(path).path, ms=int((time.time() - t0) * 1000),
              fehler=_nice_err(e), art=type(e).__name__)
        raise
    p = urlparse(path).path
    if p != "/o/ping":
        _olog("gast_anfrage", m=method, pfad=p, ms=int((time.time() - t0) * 1000),
              raus=len(raw) if raw is not None else (len(json.dumps(body)) if body is not None else 0),
              rein=len(out) if isinstance(out, (bytes, bytearray)) else None,
              rev=out.get("rev") if isinstance(out, dict) else None, ok=out.get("ok") if isinstance(out, dict) else None)
    return out


def _peer_req0(method, path, body=None, timeout=12, raw=None, want_raw=False):
    inv = ONLINE["peer"]
    if not inv:
        raise RuntimeError("nicht verbunden")
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else b"")
    ts = str(int(time.time()))
    if inv.get("r"):   # ueber den Vermittler (Ende-zu-Ende verschluesselt)
        hdr = {"Content-Type": "application/zip" if raw is not None else "application/json",
               "X-Ts": ts, "X-Sig": _sign(inv["k"], method, path, ts, data)}
        st, got = _relay_req(inv, method, path, data, hdr, timeout)
        if st == 200 and want_raw:
            return got
        try:
            out = json.loads(got or b"{}")
        except ValueError:
            out = {}
        if st != 200:
            raise RuntimeError(out.get("error") or f"Fehler {st}")
        return out
    if inv.get("f"):
        ctx = _ssl.SSLContext(_ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode = _ssl.CERT_NONE  # wir pruefen selbst den Fingerabdruck aus dem Einladungscode
        conn = _httpc.HTTPSConnection(inv["a"], int(inv["p"]), timeout=timeout, context=ctx)
        conn.connect()
        if hashlib.sha256(conn.sock.getpeercert(True)).hexdigest()[:40] != inv["f"]:
            conn.close()
            raise RuntimeError("Falsches Zertifikat: Das ist nicht der Dart-PC aus der Einladung.")
    else:
        conn = _httpc.HTTPConnection(inv["a"], int(inv["p"]), timeout=timeout)
    try:
        conn.request(method, path, body=data, headers={"Content-Type": "application/zip" if raw is not None else "application/json",
                                                       "X-Ts": ts, "X-Sig": _sign(inv["k"], method, path, ts, data)})
        r = conn.getresponse()
        got = r.read()
    finally:
        conn.close()
    if r.status == 200 and want_raw:
        return got
    try:
        out = json.loads(got or b"{}")
    except ValueError:
        out = {}
    if r.status != 200:
        raise RuntimeError(out.get("error") or f"Fehler {r.status}")
    return out


def online_lern(action, bilder):
    """Gast: eigene Lerndaten an den Gastgeber schicken oder dessen Lerndaten holen."""
    if ONLINE["role"] != "guest":
        raise ValueError("Direkt senden geht vom verbundenen Board aus (Online > Mitspielen).")
    if not camlib:
        raise ValueError("Lerndaten gibt es nur mit Kamera am Dart-PC.")
    from urllib.parse import quote
    try:
        if action == "send":
            data = camlib.lern_export("klein" if bilder else False, app_version())
            return _peer_req("POST", "/o/lern?von=" + quote(online_name()), raw=data, timeout=300)
        data = _peer_req("GET", "/o/lern" + ("?bilder=1" if bilder else ""), timeout=300, want_raw=True)
    except (OSError, RuntimeError) as e:
        raise ValueError(_nice_err(e))
    return camlib.lern_import(data)


def _guest_hello():
    s = get_settings()
    ps = _own_players(s.get("online_players") or [])
    _peer_req("POST", "/o/hello", {"site": online_site(), "name": online_name(), "players": ps})
    for p in ps:
        if p["photo"]:
            img = get_photo(p["rid"])
            if img:
                try:
                    _peer_req("POST", f"/o/photo/{online_site()}/{p['rid']}", {"data": "data:image/jpeg;base64," + base64.b64encode(img).decode()})
                except Exception:
                    pass
    ONLINE["hello"] = True


def _guest_apply(r):
    with ONLINE["cond"]:
        ONLINE.update(rev=r["rev"], ver=r["ver"], game=r["game"], sites=r["sites"], connected=True, error="", last_ok=time.time())
        ONLINE["peer_epoch"] = r["epoch"]
        _online_bump()


GAST_LEERLAUF = 30 * 60   # so lange ohne Bewegung im Raum -> Gast verlaesst ihn von selbst


def _gast_aktiv():
    """Gast merkt sich, wann zuletzt etwas im Raum passiert ist (hoechstens einmal pro Minute gespeichert)."""
    t = time.time()
    ONLINE["aktiv_t"] = t
    if t - (get_settings().get("online_gast_t") or 0) > 60:
        save_settings({"online_gast_t": t})


def _guest_loop(gen):
    since, epoch = -1, ""
    while ONLINE["gen"] == gen and ONLINE["role"] == "guest":
        # Nicht ewig im Raum bleiben: sonst ist man beim naechsten Spiel des Gastgebers
        # automatisch dabei, ohne eine Einladung angenommen zu haben.
        if time.time() - (ONLINE.get("aktiv_t") or 0) > GAST_LEERLAUF:
            _olog("gast_leerlauf_ende")
            online_stop()
            return
        try:
            if not ONLINE["hello"]:
                _guest_hello()
            r = _peer_req("GET", f"/o/state?since={since}&epoch={epoch}&site={online_site()}&wait=20", timeout=30)
            if ONLINE["gen"] != gen:
                return
            if r["epoch"] != epoch and epoch:
                ONLINE["hello"] = False  # Gastgeber neu gestartet: neu anmelden
                _olog("gastgeber_neu_gestartet", alt=epoch, neu=r["epoch"])
            if not ONLINE["connected"]:
                _olog("gast_verbunden")
            if r["ver"] != since:
                _gast_aktiv()
            epoch, since = r["epoch"], r["ver"]
            _guest_apply(r)
        except Exception as e:
            was = ONLINE["connected"]
            with ONLINE["cond"]:
                ONLINE.update(connected=False, error=_nice_err(e))
                if was:
                    _online_bump()
            if was:
                _olog("gast_getrennt", fehler=_nice_err(e))
            ONLINE["hello"] = False
            time.sleep(3)


def _nice_err(e):
    t = str(e)
    if isinstance(e, (socket.timeout, TimeoutError)) or "timed out" in t:
        return "Der Gastgeber antwortet nicht. Läuft Dartrunde dort und ist der Port in der FritzBox freigegeben?"
    if isinstance(e, ConnectionRefusedError) or "refused" in t:
        return "Verbindung abgelehnt. Der Gastgeber hat das Online-Spiel gerade nicht offen."
    if isinstance(e, socket.gaierror):
        return "Adresse nicht gefunden. Stimmt die Adresse im Einladungscode?"
    return t[:200]


def online_join(code):
    inv = parse_invite(code)
    online_stop(keep_role=True)
    ONLINE["peer"] = inv
    try:
        r = _peer_req("GET", "/o/ping", timeout=8)
    except Exception as e:
        ONLINE["peer"] = None
        _olog("beitritt_fehler", weg="vermittler" if inv.get("r") else "direkt", fehler=_nice_err(e))
        raise ValueError(_nice_err(e))
    _olog("beitritt", version=app_version(), weg="vermittler" if inv.get("r") else "direkt", gastgeber=r.get("name") or inv.get("n"))
    save_settings({"online_role": "guest", "online_invite": "".join(code.split())})
    _gast_aktiv()
    with ONLINE["cond"]:
        ONLINE.update(role="guest", peer=inv, rev=0, ver=0, game=None, sites={}, connected=True, error="",
                      hello=False, peer_name=r.get("name") or inv.get("n") or "Gastgeber")
        gen = ONLINE["gen"] = ONLINE["gen"] + 1
        _online_bump()
    threading.Thread(target=_guest_loop, args=(gen,), daemon=True).start()
    return {"ok": True, "name": ONLINE["peer_name"]}


# ---- Fuer den eigenen TV (gleich, egal ob Gastgeber oder Gast)
def _own_players(ids):
    pl = {p["id"]: p for p in list_players()}
    s = get_settings()
    out = []
    for i in ids:
        if i in pl:
            a = online_ausweis(i)   # Konto-Verweis fuer das andere Board (kern/online_konto.py)
            out.append({"rid": i, "name": pl[i]["name"], "photo": bool(pl[i]["has_photo"]), "pr": _profil_von(i, s),
                        **({"aus": a} if a else {})})
    return out


def online_set_players(ids):
    ids = [int(i) for i in ids][:16]
    save_settings({"online_players": ids})
    if ONLINE["role"] == "host":
        host_hello(online_site(), online_name(), _own_players(ids), host=True)
    elif ONLINE["role"] == "guest":
        ONLINE["hello"] = False
        try:
            _guest_hello()
        except Exception:
            pass
    return online_status()


_FOTO_GEHOLT = {}   # Spieler vom anderen Board -> wann zuletzt das Profilbild geholt wurde
FOTO_ALLE = 6 * 3600   # hoechstens einmal je Abend nachsehen


def _local_id(site, rid, name, sitename):
    """Konto hier fuer einen Spieler vom anderen Board (einmal angelegt, danach gemerkt)."""
    key = f"{site}:{rid}"
    with ONLINE["map_lock"]:
        m = get_settings().get("online_map") or {}
        if key in m:
            with db() as con:
                if con.execute("SELECT 1 FROM players WHERE id = ?", (m[key],)).fetchone():
                    # Profilbild auffrischen, falls es am anderen Board neu ist
                    if time.time() - _FOTO_GEHOLT.get(key, 0) > FOTO_ALLE:
                        _FOTO_GEHOLT[key] = time.time()
                        threading.Thread(target=_fetch_photo, args=(site, rid, m[key]), daemon=True).start()
                    return m[key]
        base = str(name)[:30]
        cands = [base, f"{base} ({sitename})"[:30]] + [f"{base[:26]} ({k})" for k in range(2, 30)]
        with db() as con:
            taken = {r["name"].lower() for r in con.execute("SELECT name FROM players")}
        new = next(c for c in cands if c.lower() not in taken)
        pid = create_player(new)["id"]
        m[key] = pid
        save_settings({"online_map": m})
        _FOTO_GEHOLT[key] = time.time()
    threading.Thread(target=_fetch_photo, args=(site, rid, pid), daemon=True).start()
    return pid


def _fetch_photo(site, rid, pid):
    try:
        if ONLINE["role"] == "host":
            for _ in range(10):  # der Gast schickt die Fotos kurz nach der Anmeldung
                if (site, rid) in ONLINE["photos"]:
                    break
                time.sleep(2)
            img = ONLINE["photos"].get((site, rid))
            d = "data:image/jpeg;base64," + base64.b64encode(img).decode() if img else ""
        else:
            d = _peer_req("GET", f"/o/photo/{site}/{rid}").get("data") or ""
        if not d:
            return
        with db() as con:   # mit Konto verknuepft: das Bild kommt ueber das Konto, nicht von hier ueberschreiben
            if con.execute("SELECT 1 FROM players WHERE id = ? AND konto IS NOT NULL", (pid,)).fetchone():
                return
        alt = get_photo(pid)
        if not alt or base64.b64decode(d.partition(",")[2]) != alt:
            set_photo(pid, d)
    except Exception:
        pass


def _localize(game, sites):
    """Spieler-IDs auf dieses Board umrechnen: eigene bleiben, fremde bekommen ihr Konto hier."""
    if not game:
        return game
    g = json.loads(json.dumps(game))
    me = online_site()
    # Teams (Board gegen Board): die Mitglieder stecken im Team
    for p in [m for t in g.get("players") or [] for m in (t.get("members") or [t])]:
        if p.get("site") == me:
            p["id"] = p.get("rid")
        elif p.get("site"):
            p["id"] = _local_id(p["site"], p.get("rid"), p.get("name"), (sites.get(p["site"]) or {}).get("name", "online"))
    return g


def online_status():
    s = get_settings()
    me = online_site()
    sites = _public_sites() if ONLINE["role"] == "host" else (ONLINE["sites"] or {})
    for k, v in sites.items():  # fremde Spieler gleich hier anlegen, dann stimmen Fotos und Statistik
        if k != me:
            for p in v.get("players") or []:
                try:
                    p["id"] = _local_id(k, p["rid"], p["name"], v["name"])
                    if isinstance(p.get("pr"), dict) and _profil_setzen(p["id"], p["pr"]):   # Spitzname, Video, Stimme
                        remote_cmd({"type": "settings_neu"})
                    if p.get("aus"):   # Konto-Verweis (nur Profil und Freundschaftsanfrage, siehe kern/online_konto.py)
                        online_ausweis_erhalten(p["id"], p["aus"])
                except Exception:
                    pass
    return {"role": ONLINE["role"], "site": me, "name": online_name(), "connected": ONLINE["connected"],
            "error": ONLINE["error"], "tls": ONLINE["tls"] if ONLINE["role"] == "host" else bool((ONLINE["peer"] or {}).get("f")),
            "upnp": ONLINE["upnp"], "ext_ip": ONLINE["ext_ip"], "addr": s.get("online_addr") or "",
            "port": int(s.get("online_port") or ONLINE_PORT_DEFAULT), "invite": online_invite(),
            "peer": ONLINE.get("peer_name") if ONLINE["role"] == "guest" else None,
            "relay": _relay_url() if ONLINE["role"] == "host" else ((ONLINE["peer"] or {}).get("r") or ""),
            "relay_ok": ONLINE["role"] == "host" and time.time() - (ONLINE.get("relay_ok") or 0) < 60,
            "relay_err": ONLINE.get("relay_err") or "",
            "players": s.get("online_players") or [], "sites": sites, "lver": ONLINE["lver"],
            "remote_ids": sorted(set((get_settings().get("online_map") or {}).values()))}


def online_local_state(since, wait):
    with ONLINE["cond"]:
        end = time.time() + wait
        while ONLINE["lver"] <= since:
            left = end - time.time()
            if left <= 0:
                break
            ONLINE["cond"].wait(left)
        snap = {"rev": ONLINE["rev"], "lver": ONLINE["lver"], "game": ONLINE["game"], "role": ONLINE["role"],
                "connected": ONLINE["connected"], "error": ONLINE["error"]}
        sites = _public_sites() if ONLINE["role"] == "host" else dict(ONLINE["sites"] or {})
    snap["game"] = _localize(snap["game"], sites)
    return snap


def online_local_put(base, game):
    if game:
        game = json.loads(json.dumps(game))
        for p in game.get("players") or []:
            p.pop("id", None)
            for m in p.get("members") or []:
                m.pop("id", None)
    if ONLINE["role"] == "host":
        r = host_put(base, ONLINE["epoch"], game, online_site())
    elif ONLINE["role"] == "guest":
        try:
            r = _peer_req("POST", "/o/state", {"base": base, "epoch": ONLINE.get("peer_epoch", ""), "game": game, "site": online_site()})
        except Exception as e:
            _olog("sync_offline", base=base, spiel=_gsum(game), fehler=_nice_err(e))
            return {"ok": False, "offline": True, "error": _nice_err(e)}
        if not r.get("ok"):
            _olog("sync_konflikt", base=base, rev=r.get("rev"), neu=_gsum(game), stand=_gsum(r.get("game")))
        _guest_apply(r)
    else:
        return {"ok": False, "offline": True, "error": "Kein Online-Spiel offen."}
    sites = _public_sites() if ONLINE["role"] == "host" else dict(ONLINE["sites"] or {})
    return {"ok": r.get("ok", False), "rev": r["rev"], "game": None if r.get("ok") else _localize(r["game"], sites)}
