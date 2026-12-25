"""Teil von server.py: Update per ZIP und ueber den Dartrunde-Server, Speicherplatz.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------- Update ueber Handy oder TV: ZIP hochladen, pruefen, sichern, austauschen, neu starten
UPDATE_STATE = os.path.join(BASE, "update-status.json")
UPDATE_ALLOWED = ("server.py", "camera.py", "waechter.py", "requirements.txt", "LIESMICH.txt", "Installieren.bat", "Deinstallieren.bat")
# kern/: Python-Module, in die server.py und camera.py nach und nach aufgeteilt werden (Punkt 12, 03.12.2026).
# Muss auf allen Boards angekommen sein, bevor das erste Update Code dorthin verschiebt: aeltere Boards lassen den
# Ordner beim Update weg, dann scheitert der Probelauf und das Board bleibt auf dem alten Stand.
UPDATE_DIRS = ("static/", "windows/", "kern/") + (("linux/",) if os.name != "nt" else ())
UPDATE_MAX = 30 * 1024 * 1024
LERN_MAX = 400 * 1024 * 1024  # Lerndaten-ZIP mit Kamerabildern


def file_md5(path):
    try:
        with open(path, "rb") as f:
            return hashlib.md5(f.read()).hexdigest()
    except OSError:
        return None


def app_seiten_dateien():
    """Alles, was die TV-/Handy-/Tablet-App laedt: app.html, app.css, app-*.js (Punkt 12, 03.12.2026) und diagramme.js."""
    try:
        teile = sorted(n for n in os.listdir(STATIC) if n.startswith("app-") and n.endswith(".js"))
    except OSError:
        teile = []
    return ["static/" + n for n in ["app.html", "app.css", "diagramme.js"] + teile]


def app_md5():
    """Ein Stempel ueber alle Dateien der App: aendert sich eine davon, laden TV, Handy und Tablet neu."""
    h = hashlib.md5()
    for rel in app_seiten_dateien():
        h.update((file_md5(os.path.join(BASE, rel)) or "-").encode())
    return h.hexdigest()


def server_md5():
    """Stempel ueber server.py und alle Teile in kern/ (Punkt 12: der Server steht nicht mehr in einer Datei)."""
    h = hashlib.md5((file_md5(os.path.join(BASE, "server.py")) or "-").encode())
    for n in sorted(os.listdir(os.path.join(BASE, "kern"))):
        if n.endswith(".py"):
            h.update((file_md5(os.path.join(BASE, "kern", n)) or "-").encode())
    return h.hexdigest()


def app_version():
    return {"version": VERSION, "app": app_md5()[:8], "server": server_md5()[:8],
            "camera": (file_md5(os.path.join(BASE, "camera.py")) or "")[:8]}


def _update_selftest(stage):
    """Neuen Server testweise auf einem anderen Port starten: antwortet er und liefert die App aus?"""
    port = 18421 + secrets.randbelow(500)
    env = dict(os.environ, DARTRUNDE_PORT=str(port), DARTRUNDE_HOST="127.0.0.1", DARTRUNDE_SELFTEST="1")
    flags = 0x08000000 if os.name == "nt" else 0
    p = subprocess.Popen([sys.executable, os.path.join(stage, "server.py")], cwd=stage, env=env, creationflags=flags,
                         stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    try:
        for _ in range(60):
            if p.poll() is not None:
                err = (p.stderr.read() or b"").decode("utf-8", "replace")[-400:]
                return False, "Neuer Server startet nicht: " + (err.strip().splitlines() or ["?"])[-1]
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/api/settings", timeout=1).read()
                page = urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=3).read()
                if b"</html>" not in page and b"</script>" not in page:
                    return False, "Neue App-Seite ist unvollständig."
                return True, "ok"
            except Exception:
                time.sleep(0.5)
        return False, "Neuer Server antwortet nicht."
    finally:
        if p.poll() is None:
            p.kill()
            try:
                p.wait(timeout=5)
            except Exception:
                pass


# Oeffentlicher Schluessel des Dartrunde-Servers. Was das Verhalten eines Boards aendert (App-Updates, spaeter
# Modelle und gelernte Pfeile), nimmt ein Board ohne Nachfrage nur an, wenn es damit signiert ist. Der private
# Schluessel liegt nur auf dem Server (root). Signieren: vermittler/signieren.py
SERVER_SIGN_PUB = "0" * 64   # in der Basisversion keine Updates ueber einen Server
NETZ_SIGN_PUB = "0" * 64   # in der Basisversion kein Server
DATA_SIGN_PUB = "0" * 64   # in der Basisversion kein Server


def update_signed(z, zweck=b"dartrunde-update1\n", pub=None):
    """Ist die ZIP signiert (Updates: SERVER_SIGN_PUB, Datenpakete: pub=DATA_SIGN_PUB), und passt jede Datei zur
    Signatur? -> True/False. Zwei getrennte Schluessel, dazu trennt zweck Updates ("dartrunde-update1") von
    Datenpaketen ("dartrunde-daten1"): eine Signatur fuer Daten gilt nie als Update und umgekehrt.
    Fehlt 'cryptography' (und laesst sich nicht nachladen), gibt es eine klare Meldung statt "unsigniert":
    sonst sieht ein richtig signiertes Update am TV aus wie ein fremdes."""
    if not _pip_import("cryptography", "cryptography"):
        raise ValueError("Update nicht geprüft: Das Python-Paket „cryptography“ fehlt und ließ sich nicht nachladen "
                         "(kein Internet?). Ohne kann die Unterschrift nicht geprüft werden. Bitte mit Internet "
                         "den Installer nochmal starten.")
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
        names = [n for n in z.namelist() if not n.endswith("/")]
        sig_name = next((n for n in names if n.split("/")[-1] == "SIGNATUR"), None)
        if not sig_name:
            return False
        sig = json.loads(z.read(sig_name))
        files = sig["dateien"]
        body = json.dumps(files, sort_keys=True, separators=(",", ":")).encode()
        Ed25519PublicKey.from_public_bytes(bytes.fromhex(pub or SERVER_SIGN_PUB)).verify(bytes.fromhex(sig["sig"]), zweck + body)
        prefix = sig_name[:-len("SIGNATUR")]
        rest = {n[len(prefix):]: n for n in names if n != sig_name}
        # jede Datei in der ZIP muss genau so signiert sein (nichts dazugeschmuggelt, nichts veraendert)
        return set(rest) == set(files) and all(hashlib.sha256(z.read(n)).hexdigest() == files[r] for r, n in rest.items())
    except Exception:
        return False


def install_update(data, unsigned_ok=False):
    if len(data) > UPDATE_MAX:
        raise ValueError("Datei ist zu groß.")
    import io
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("Das ist keine ZIP-Datei. Bitte die dartrunde.zip auswählen.")
    if not update_signed(z) and not unsigned_ok:
        # nicht vom Dartrunde-Server: nur nach ausdruecklicher Warnung am TV
        raise ValueError("UNSIGNIERT: Dieses Update ist nicht vom Dartrunde-Server signiert.")
    names = [n for n in z.namelist() if not n.endswith("/")]
    # Oberordner (z. B. "dartrunde/") abschneiden
    prefix = ""
    if names and all(n.startswith(names[0].split("/")[0] + "/") for n in names) and "/" in names[0]:
        prefix = names[0].split("/")[0] + "/"
    files = {}
    for n in names:
        rel = n[len(prefix):]
        if ".." in rel.split("/") or rel.startswith("/") or "__pycache__" in rel:
            continue
        if rel in UPDATE_ALLOWED or rel.startswith(UPDATE_DIRS):
            files[rel] = z.read(n)
    if "server.py" not in files or "static/app.html" not in files:
        raise ValueError("In der ZIP fehlen server.py oder static/app.html. Ist das die richtige Datei?")
    return _install_files(files)


def _install_files(files, fertig=None):
    """Neue Programmdateien {rel: bytes} pruefen, im Probelauf testen, alten Stand sichern, austauschen.
    fertig(changed) laeuft nach dem Austausch, aber vor dem Neustart."""
    for rel, b in files.items():
        if rel.endswith(".py"):
            try:
                compile(b, rel, "exec")
            except SyntaxError as e:
                raise ValueError(f"{rel} ist beschädigt (Zeile {e.lineno}).")
    # Windows: install.ps1 kopiert start.cmd, start.vbs und stop.cmd aus windows/ nach oben in den Programmordner, Autostart
    # und Verknuepfung zeigen dorthin. Ein Update bringt sie nur unter windows/ mit: die Kopie oben zieht hier mit, sonst
    # kaeme eine Aenderung an den Startskripten nie an (Durchsicht 18.12.2026). Sicherung und Ruecknahme wie bei allen Dateien.
    if os.name == "nt":
        for n in ("start.cmd", "start.vbs", "stop.cmd"):
            if "windows/" + n in files and os.path.exists(os.path.join(BASE, n)):
                files[n] = files["windows/" + n]
    changed = [rel for rel, b in files.items() if file_md5(os.path.join(BASE, rel)) != hashlib.md5(b).hexdigest()]
    if not changed:
        if fertig:
            fertig([])
        return {"ok": True, "changed": [], "restart": False, "text": "Schon auf dem neuesten Stand."}
    stamp = time.strftime("%Y%m%d-%H%M%S")
    # 1) Probelauf in einer Kopie: alter Stand + neue Dateien
    stage = os.path.join(BASE, "sicherungen", "update-probe")
    shutil.rmtree(stage, ignore_errors=True)
    os.makedirs(stage)
    for rel in set(list(files) + ["server.py", "camera.py", "static/qrcode.js", "static/fokus.html"] + app_seiten_dateien()):
        dst = os.path.join(stage, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if rel in files:
            with open(dst, "wb") as f:
                f.write(files[rel])
        elif os.path.exists(os.path.join(BASE, rel)):
            shutil.copy2(os.path.join(BASE, rel), dst)
    # kern/ gehoert immer zum Programm: auch was das Update nicht mitbringt, muss im Probelauf da sein
    for root, dirs, fs in os.walk(os.path.join(BASE, "kern")):
        dirs[:] = [d for d in dirs if d != "__pycache__"]
        for fn in fs:
            rel = os.path.relpath(os.path.join(root, fn), BASE).replace(os.sep, "/")
            dst = os.path.join(stage, rel)
            if rel not in files and not os.path.exists(dst):
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                shutil.copy2(os.path.join(BASE, rel), dst)
    ok, why = _update_selftest(stage)
    shutil.rmtree(stage, ignore_errors=True)
    if not ok:
        raise ValueError("Update nicht installiert, der alte Stand läuft weiter. " + why)
    # 2) Alten Stand sichern
    bdir = os.path.join(BASE, "sicherungen", f"vor-update-{stamp}")
    for rel in changed:
        src = os.path.join(BASE, rel)
        if os.path.exists(src):
            dst = os.path.join(bdir, rel)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)
    try:
        make_backup("vor-update")
    except Exception:
        pass
    # 3) Austauschen
    for rel in changed:
        dst = os.path.join(BASE, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        tmp = dst + ".neu"
        with open(tmp, "wb") as f:
            f.write(files[rel])
        os.replace(tmp, dst)
    json_sicher_speichern(UPDATE_STATE, {"time": time.time(), "backup": bdir, "changed": changed, "new": [r for r in changed if not os.path.exists(os.path.join(bdir, r))],
                                         "confirmed": False, "starts": 0})
    restart = any(r.endswith(".py") for r in changed)
    if fertig:
        fertig(changed)
    if restart:  # Waechter startet den Server sofort neu
        threading.Timer(1.5, lambda: os._exit(3)).start()
    return {"ok": True, "changed": changed, "restart": restart, "backup": os.path.basename(bdir),
            "text": f"{len(changed)} Dateien aktualisiert." + (" Der Server startet neu." if restart else "")}


# ---------- App-Update ueber den Dartrunde-Server: Knopf "Nach Update suchen".
# Der Server holt den neuesten Stand (Zweig main) mit einem Zugang, der nur lesen
# kann (vermittler/update_spiegel.py), und gibt ihn ueber die Sammelstelle an angemeldete Boards weiter. Das Board
# vergleicht jede Datei per Git-Pruefsumme und holt nur, was anders ist. Programmdateien laufen durch denselben
# Probelauf mit Sicherung und Ruecknahme wie das ZIP-Update. Ansagen und Finish-Videos werden direkt ersetzt oder
# ergaenzt, geloescht wird dabei nie etwas. Ausloesen darf es, wer das Recht "Updates" hat, auch vom Handy (28.11.2026).
GITHUB_STAND = os.path.join(BASE, "github-stand.json")   # was zuletzt ueber den Knopf kam
GITHUB_MEDIEN = ("stimme/", "finish-videos/")
_gh = {"pruefung": None, "voll": None, "t": 0, "job": None}
_gh_lock = threading.Lock()
_blob_cache = {}


def _git_blob(data):
    """Pruefsumme wie Git sie fuer eine Datei bildet: so laesst sich jede Datei mit dem Repository vergleichen."""
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def _lokal_blob(rel):
    p = os.path.join(BASE, rel)
    try:
        st = os.stat(p)
    except OSError:
        return None
    k = (rel, st.st_size, st.st_mtime_ns)
    if k not in _blob_cache:
        with open(p, "rb") as f:
            _blob_cache[k] = _git_blob(f.read())
    return _blob_cache[k]


def _gh_art(rel):
    if ".." in rel.split("/") or rel.startswith("/") or "__pycache__" in rel:
        return None
    if rel in UPDATE_ALLOWED or rel.startswith(UPDATE_DIRS):
        return "programm"
    if rel.startswith(GITHUB_MEDIEN) and not rel.endswith(".tmp"):
        return "medien"
    return None


def _gh_stand():
    try:
        with open(GITHUB_STAND, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def github_pruefen(neu=False):
    """Was ist im neuesten Stand anders als hier? 60 s zwischengespeichert."""
    with _gh_lock:
        if not neu and _gh["pruefung"] and time.time() - _gh["t"] < 60:
            return _gh["pruefung"]
    try:
        s = _sammel_post("s1/update")
    except RuntimeError as e:
        raise ValueError(str(e) if "Sammelstelle" in str(e) or "Server" in str(e) else f"Dartrunde-Server: {e}")
    except Exception:
        raise ValueError("Der Dartrunde-Server ist nicht erreichbar. Ist der PC im Internet?")
    if not s.get("sha") or not isinstance(s.get("dateien"), dict):
        raise ValueError("Der Dartrunde-Server hat noch keinen App-Stand.")
    stand = _gh_stand()
    alt = stand.get("blobs") or {}
    blobs, anders, hier = {}, [], []
    for rel, (sha, groesse) in s["dateien"].items():
        art = _gh_art(rel)
        if not art or not re.match(r"^[0-9a-f]{40}$", str(sha)):
            continue
        if art == "programm":
            blobs[rel] = sha
        lokal = _lokal_blob(rel)
        if lokal == sha:
            continue
        anders.append({"pfad": rel, "art": art, "sha": sha, "groesse": int(groesse or 0)})
        # hier anders eingespielt (z. B. noch nicht gemergte Pull Requests)? Sicher weiss die App das nur,
        # wenn sie sich gemerkt hat, was sie zuletzt geholt hat
        if art == "programm" and lokal is not None and alt.get(rel) != lokal:
            hier.append(rel)
    commits = s.get("commits") or []
    titel = []
    for c in commits:              # neueste zuerst, bis zum Stand, der hier zuletzt installiert wurde
        if c.get("sha") == stand.get("sha"):
            break
        if c.get("titel"):
            titel.append(str(c["titel"])[:160])
    erg = {"ok": True, "sha": s["sha"][:7], "datum": s.get("datum"), "aenderungen": titel[:12] or [str((commits[:1] or [{}])[0].get("titel") or "")],
           "aktuell": not anders, "programm": [a["pfad"] for a in anders if a["art"] == "programm"],
           "medien": sum(1 for a in anders if a["art"] == "medien"), "mb": round(sum(a["groesse"] for a in anders) / 1e6, 1),
           "hier_geaendert": hier, "stand_bekannt": bool(alt)}
    with _gh_lock:
        _gh.update(pruefung=erg, voll={"sha": s["sha"], "anders": anders, "blobs": blobs}, t=time.time())
    return erg


def _gh_job_setzen(**kw):
    with _gh_lock:
        _gh["job"] = dict(_gh["job"] or {}, **kw)


def _gh_installieren():
    import io
    try:
        github_pruefen(neu=True)
        voll = _gh["voll"]
        sha, anders = voll["sha"], voll["anders"]
        _gh_job_setzen(gesamt=len(anders), fertig=0, schritt="Lade vom Dartrunde-Server …")
        files, offen, fertig = {}, list(anders), 0
        while offen:
            # gebuendelt holen; die Sammelstelle liefert so viel, wie in ein Paket passt, den Rest beim naechsten Mal
            data = _sammel_post("s1/updatepaket", json.dumps([a["sha"] for a in offen[:2000]]).encode(), raw=True)
            try:
                z = zipfile.ZipFile(io.BytesIO(data))
            except zipfile.BadZipFile:
                raise ValueError("Der Server hat kein gültiges Paket geschickt. Nichts am Programm geändert.")
            da = set(z.namelist())
            if not da:
                raise ValueError("Der Server hat die Dateien nicht mehr (gerade neuer Stand?). Bitte nochmal suchen.")
            rest = []
            for a in offen:
                if a["sha"] not in da:
                    rest.append(a)
                    continue
                inhalt = z.read(a["sha"])
                if _git_blob(inhalt) != a["sha"]:
                    raise ValueError(f"{a['pfad']} kam beschädigt an. Nichts am Programm geändert.")
                if a["art"] == "programm":
                    files[a["pfad"]] = inhalt
                else:  # Ansage oder Video: direkt ersetzen
                    dst = os.path.join(BASE, a["pfad"])
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    with open(dst + ".neu", "wb") as f:
                        f.write(inhalt)
                    os.replace(dst + ".neu", dst)
                fertig += 1
            offen = rest
            _gh_job_setzen(fertig=fertig)

        def merken(_changed):
            json_sicher_speichern(GITHUB_STAND, {"sha": sha, "zeit": time.time(), "blobs": voll["blobs"]})

        if files:
            _gh_job_setzen(schritt="Probelauf mit dem neuen Stand …")
            r = _install_files(files, fertig=merken)
        else:
            merken([])
            r = {"ok": True, "changed": [], "restart": False}
        n_med = sum(1 for a in anders if a["art"] == "medien")
        text = (f"{len(r.get('changed') or [])} Programmdateien" if r.get("changed") else "Programm unverändert") + \
               (f", {n_med} Ansagen/Videos" if n_med else "") + " aktualisiert." + (" Der Server startet neu." if r.get("restart") else "")
        _gh_job_setzen(laeuft=False, ok=True, text=text, restart=bool(r.get("restart")), schritt="Fertig")
    except Exception as e:
        _gh_job_setzen(laeuft=False, ok=False, fehler=str(e) if isinstance(e, ValueError) else f"Fehler: {e}", schritt="Abgebrochen")
    finally:
        with _gh_lock:
            _gh["t"] = 0   # naechste Pruefung frisch


def github_installieren():
    with _gh_lock:
        if _gh["job"] and _gh["job"].get("laeuft"):
            raise ValueError("Das Update läuft schon.")
        _gh["job"] = {"laeuft": True, "start": time.time(), "schritt": "Prüfe …"}
    threading.Thread(target=_gh_installieren, daemon=True).start()
    return {"ok": True}


# ------------------------------------------------------------ Speicherplatz (Hinweis in den Optionen)
PLATZ_ORDNER = (("testprotokoll", "Testprotokoll"), ("lerndaten", "Lerndaten"), ("sicherungen", "Sicherungen"), ("pfeile", "Pfeile"),
                ("finish-videos", "Finish-Videos"), ("stimme", "Ansagen"))
_PLATZ = {"t": 0, "ordner": []}


def _ordner_groesse(pfad):
    n = 0
    for wurzel, _dirs, dateien in os.walk(pfad):
        for d in dateien:
            try:
                n += os.path.getsize(os.path.join(wurzel, d))
            except OSError:
                pass
    return n


def platz_info():
    """Freier Platz auf der Platte der App und Groesse der grossen App-Ordner. Loescht nichts.
    knapp: unter 15 % der Platte frei (Linux-Mini-PC 28 GB: 4,2 GB), auf grossen Platten hoechstens 30 GB.
    aufraeumen_gb: ab hier loescht camera.py alte Rohbilder (min(20 GB, 10 % der Platte), siehe _roh_aufraeumen)."""
    du = shutil.disk_usage(BASE)
    gb = 1024 ** 3
    if time.time() - _PLATZ["t"] > 600:   # Ordner durchzaehlen dauert auf dem Linux-Mini-PC etwas: hoechstens alle 10 Minuten
        ordner = []
        for name, titel in PLATZ_ORDNER:
            p = os.path.join(BASE, name)
            if os.path.isdir(p):
                ordner.append({"name": titel, "bytes": _ordner_groesse(p)})
        ordner.sort(key=lambda o: -o["bytes"])
        _PLATZ.update(t=time.time(), ordner=ordner)
    aufraeumen = min(20.0, du.total / gb * 0.10)
    return {"frei": du.free, "gesamt": du.total, "knapp": du.free < min(30 * gb, du.total * 0.15),
            "aufraeumen_gb": round(aufraeumen, 1), "ordner": _PLATZ["ordner"]}


def update_status():
    try:
        with open(UPDATE_STATE, encoding="utf-8") as f:
            st = json.load(f)
    except Exception:
        st = {}
    st.update(app_version())
    st.pop("backup", None)
    return st


def update_confirm():
    """Die App am TV laeuft mit dem neuen Stand: Update gilt als gelungen."""
    try:
        with open(UPDATE_STATE, encoding="utf-8") as f:
            st = json.load(f)
        if not st.get("confirmed"):
            st["confirmed"] = True
            json_sicher_speichern(UPDATE_STATE, st)
    except Exception:
        pass
