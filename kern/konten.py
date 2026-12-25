"""Teil von server.py: Konten, Freunde, Gesamtstatistik, Anmelden am Handy.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- Konten, Freunde, Raumcode
# Konten liegen beim Dartrunde-Server (vermittler/konten.py), angelegt und bestaetigt am Handy per Passkey.
# Das Board verbindet lokale Spieler mit Konten (Spalte players.konto) und meldet alle 30 s, wer hier ist und ob ein
# Online-Spiel offen ist. Zurueck kommen: fester Raumcode, Boards mit Freunden, Einladungen.
# Gast-Konten (an einem fremden Board angemeldet) zaehlen 12 h als "hier".
KONTEN = {"stand": None, "t": 0, "fehler": "", "qr": {}, "lock": threading.Lock(), "anfragen": {}, "login": {}}
KONTO_GAST_H = 12


def _konto_post(was, d):
    return _sammel_post("k/b/" + was, json.dumps(d).encode())


SET_FELDER = ("gewicht", "marke", "material", "form", "schaft", "flight", "notiz")


def _konto_sets():
    """Meine Pfeile aller Konten hier (fest und Gast): Set-Namen mit ihren Daten, fuer die Konto-Seite."""
    s = get_settings()
    alle, listen, daten = s.get("dartsets") or [], s.get("player_set_listen") or {}, s.get("player_set_daten") or {}
    with db() as con:
        rows = con.execute("SELECT id, konto FROM players WHERE archived = 0 AND konto IS NOT NULL").fetchall()
        geworfen = {}
        for r in con.execute("SELECT DISTINCT player_id, dartset FROM turns WHERE dartset IS NOT NULL"):
            geworfen.setdefault(str(r[0]), []).append(r[1])
    out = {}
    for r in rows:
        pid = str(r["id"])
        namen = listen.get(pid)
        if not isinstance(namen, list):   # noch keine eigene Liste: aktuelles Set und die, mit denen er geworfen hat
            cur = (s.get("player_dartsets") or {}).get(pid)
            namen = [n for n in alle if n == cur or n in geworfen.get(pid, [])]
        d = daten.get(pid) or {}
        out[r["konto"]] = [{"set": str(n)[:40], "g": {k: (d.get(n) or {})[k] for k in SET_FELDER
                                                     if (d.get(n) or {}).get(k) not in (None, "")}}
                           for n in namen if n in alle][:12]
    return out


def _pf_hash(liste):
    return hashlib.sha1(json.dumps(liste, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:16]


def _pfeile_uebernehmen(pid, sets):
    """Stand vom Server fuer einen Spieler hier eintragen (Liste und Daten seiner Sets)."""
    with _pf_lock:
        s = get_settings()
        alle = list(s.get("dartsets") or [])
        namen = [str(x.get("set"))[:40] for x in sets if x.get("set")]
        listen = dict(s.get("player_set_listen") or {})
        listen[str(pid)] = namen
        daten = dict(s.get("player_set_daten") or {})
        d = dict(daten.get(str(pid)) or {})
        for x in sets:
            d[str(x.get("set"))[:40]] = {k: v for k, v in (x.get("g") or {}).items() if k in SET_FELDER}
        daten[str(pid)] = d
        save_settings({"dartsets": alle + [n for n in namen if n not in alle], "player_set_listen": listen, "player_set_daten": daten})


def _pfeile_abgleich_senden():
    """Was beim Melden mitgeht: geaenderte Sets (oder alle beim ersten Abgleich) und welchen Stand das Board kennt."""
    cur, stand = _konto_sets(), get_settings().get("konto_pfeile") or {}
    senden = {kid: {"basis": (stand.get(kid) or {}).get("ver"), "sets": l} for kid, l in cur.items()
              if kid not in stand or stand[kid].get("h") != _pf_hash(l)}
    return cur, senden, {kid: (stand.get(kid) or {}).get("ver", 0) for kid in cur}


PROFIL_FELDER = {"n": "player_nicks", "g": "player_gender", "v": "player_voice"}


def _profil_von(pid, s=None):
    """Spitzname, Geschlecht (welches Video) und Ansage-Stimme eines Spielers, nur gesetzte Werte."""
    s = s or get_settings()
    p = {k: str((s.get(key) or {}).get(str(pid)) or "") for k, key in PROFIL_FELDER.items()}
    return {k: v for k, v in p.items() if v}


def _profil_setzen(pid, p):
    """Profil von einem anderen Board (ueber das Konto oder online) hier eintragen. True = es hat sich etwas geaendert."""
    p = p if isinstance(p, dict) else {}
    neu = {"n": str(p.get("n") or "").strip()[:30], "g": p.get("g") if p.get("g") in ("m", "w") else "",
           "v": p.get("v") if p.get("v") in ("m", "w") else ""}
    with _pf_lock:
        s, patch = get_settings(), {}
        for k, key in PROFIL_FELDER.items():
            m = dict(s.get(key) or {})
            if (m.get(str(pid)) or "") != neu[k]:
                if neu[k]:
                    m[str(pid)] = neu[k]
                else:
                    m.pop(str(pid), None)
                patch[key] = m
        if patch:
            save_settings(patch)
    return bool(patch)


def _profil_abgleich_senden():
    s = get_settings()
    with db() as con:
        rows = con.execute("SELECT id, konto FROM players WHERE archived = 0 AND konto IS NOT NULL").fetchall()
    cur = {r["konto"]: _profil_von(r["id"], s) for r in rows}
    stand = s.get("konto_profil") or {}
    senden = {kid: {"basis": (stand.get(kid) or {}).get("ver"), "p": p} for kid, p in cur.items()
              if kid not in stand or stand[kid].get("h") != _pf_hash(p)}
    return cur, senden, {kid: (stand.get(kid) or {}).get("ver", 0) for kid in cur}


def _profil_abgleich_fertig(cur, antwort):
    """Antwort vom Server eintragen, ausser es wurde hier inzwischen schon wieder etwas geaendert."""
    if not isinstance(antwort, dict):
        return
    with db() as con:
        pids = {r["konto"]: r["id"] for r in con.execute("SELECT id, konto FROM players WHERE konto IS NOT NULL")}
    stand, neu = dict(get_settings().get("konto_profil") or {}), False
    for kid, x in antwort.items():
        if kid not in pids or kid not in cur or not isinstance(x, dict) or _profil_von(pids[kid]) != cur[kid]:
            continue
        neu = _profil_setzen(pids[kid], x.get("p")) or neu
        stand[kid] = {"ver": int(x.get("ver") or 0), "h": _pf_hash(_profil_von(pids[kid]))}
    if stand != (get_settings().get("konto_profil") or {}):
        save_settings({"konto_profil": stand})
    if neu:
        remote_cmd({"type": "settings_neu"})


def _pfeile_abgleich_fertig(cur, senden, antwort):
    """Antwort vom Server: neuen Stand eintragen. Hat sich hier inzwischen etwas geaendert, geht das beim naechsten Mal hoch."""
    if not isinstance(antwort, dict):
        return
    jetzt = _konto_sets()
    stand = dict(get_settings().get("konto_pfeile") or {})
    with db() as con:
        pids = {r["konto"]: r["id"] for r in con.execute("SELECT id, konto FROM players WHERE konto IS NOT NULL")}
    neu = False
    for kid, p in antwort.items():
        if kid not in pids or not isinstance(p, dict) or _pf_hash(jetzt.get(kid, [])) != _pf_hash(cur.get(kid, [])):
            continue
        sets = [x for x in (p.get("sets") or []) if isinstance(x, dict)]
        if [{"set": x["set"], "g": x.get("g") or {}} for x in sets] != jetzt.get(kid):
            _pfeile_uebernehmen(pids[kid], sets)
            neu = True
        stand[kid] = {"ver": int(p.get("ver") or 0), "h": _pf_hash(_konto_sets().get(kid, []))}
    if stand != (get_settings().get("konto_pfeile") or {}):
        save_settings({"konto_pfeile": stand})
    if neu:
        remote_cmd({"type": "pfeile_neu"})


def _konten_hier():
    now = time.time()
    with db() as con:
        rows = con.execute("SELECT id, konto, konto_gast FROM players WHERE archived = 0 AND konto IS NOT NULL").fetchall()
    sel = set(get_settings().get("online_players") or [])
    hier = [r for r in rows if r["konto_gast"] is None or now - r["konto_gast"] < KONTO_GAST_H * 3600]
    wahl = [r["konto"] for r in hier if r["id"] in sel]
    return wahl or [r["konto"] for r in hier]


def konten_melden(nochmal=True):
    """Einmal beim Konten-Dienst melden: wer ist hier, ist ein Online-Spiel offen -> Stand mit Freunden."""
    offen = ONLINE["role"] == "host"
    with db() as con:
        rows = con.execute("SELECT id, name, konto, konto_gast FROM players WHERE archived = 0 AND konto IS NOT NULL").fetchall()
    verbunden = [{"kid": r["konto"], "art": "fest" if r["konto_gast"] is None else "gast",
                  "bis": (r["konto_gast"] + KONTO_GAST_H * 3600) if r["konto_gast"] is not None else 0} for r in rows]
    for v in verbunden:   # Eigentuemer des Boards: sieht in der App die Statistik aller, die hier spielen
        if v["art"] == "fest" and konto_rechte(v["kid"])["besitzer"]:
            v["besitzer"] = True
    # fuer die Board-Seite in der App des Besitzers: wer ist dabei, wer will rein, wie erreicht man die Fernbedienung
    dabei = [{"pid": r["id"], "name": r["name"], "art": v["art"], "bis": v["bis"]} for r, v in zip(rows, verbunden)
             if v["art"] == "fest" or v["bis"] > time.time()]
    anfr = [{"id": i, "name": a["name"]} for i, a in KONTEN["anfragen"].items() if a["status"] == "offen"]
    try:
        _konto_fotos_hoch()   # vor dem Melden, damit die Antwort schon die neue Bild-Version enthaelt
    except Exception as e:
        KONTEN["fehler"] = f"Profilbild: {e}"[:200]
    urls = [f"http://{ip}:{PORT}/" for ip in local_ips()] if get_settings().get("remote_enabled") else []
    abz = _konto_abzeichen_offen()
    pf_cur, pf_senden, pf_ver = _pfeile_abgleich_senden()
    pr_cur, pr_senden, pr_ver = _profil_abgleich_senden()
    st = _konto_post("praesenz", {"name": online_name(), "offen": offen, "invite": online_invite() if offen else "",
                                   "spieler": _konten_hier(), "verbunden": verbunden, "dabei": dabei, "anfragen": anfr,
                                   "urls": urls, "erledigt": KONTEN.pop("erledigt", []), "abzeichen": abz,
                                   "sets": pf_senden, "sets_ver": pf_ver, "profil": pr_senden, "profil_ver": pr_ver})
    if st.get("getrennt"):   # in der Verwaltung vom Server getrennt: Konten hier loesen, nicht mehr melden
        _konten_getrennt()
        return
    with KONTEN["lock"]:
        KONTEN.update(stand=st, t=time.time(), fehler="")
    if abz:
        with _db_lock, db() as con:
            con.executemany("UPDATE konto_abz SET gesendet = 1 WHERE kid = ? AND daten = ?", [(k, json.dumps(v, sort_keys=True) if k != "_defs" else json.dumps(v)) for k, v in abz.items()])
    try:
        _pfeile_abgleich_fertig(pf_cur, pf_senden, st.get("pfeile"))
    except Exception as e:   # Meine Pfeile duerfen das Melden nie aufhalten
        KONTEN["fehler"] = f"Meine Pfeile: {e}"[:200]
    try:
        _profil_abgleich_fertig(pr_cur, st.get("profil"))
    except Exception as e:
        KONTEN["fehler"] = f"Profil: {e}"[:200]
    try:
        _konto_fotos(st.get("fotos"))
    except Exception as e:   # ein Bild darf das Melden nie aufhalten
        KONTEN["fehler"] = f"Profilbild: {e}"[:200]
    nochmal_melden = False
    # In der Handy-App selbst abgemeldet: Gast hier beenden, feste Verbindung loesen, Handys des Kontos abmelden
    if st.get("abmelden"):
        for kid in st["abmelden"]:
            if re.match(r"^[0-9a-f]{16}$", str(kid)):
                _konto_hier_beenden(kid)
        nochmal_melden = True
    # In der Verwaltung zusammengefuehrte Konten: alte Kennung hier auf die neue umstellen
    if isinstance(st.get("zusammen"), dict) and st["zusammen"]:
        for alt, neu in list(st["zusammen"].items())[:50]:
            if re.match(r"^[0-9a-f]{16}$", str(alt)) and re.match(r"^[0-9a-f]{16}$", str(neu)) and alt != neu:
                _konto_umziehen(alt, neu)
        nochmal_melden = True
    # Befehle aus der App des Besitzers (Gaeste zulassen/abmelden/eintragen, Name, Einladen, Feierabend)
    erledigt = []
    for b in st.get("befehle") or []:
        if b.get("id") in KONTEN.setdefault("gemacht", set()):
            erledigt.append(b["id"])
            continue
        try:
            d = b.get("daten") or {}
            if b.get("art") == "zulassen":
                konten_zulassen(d.get("id"), bool(d.get("ja")))
            elif b.get("art") == "entfernen":
                konten_entfernen(int(d.get("pid") or 0))
            elif b.get("art") == "name":
                save_settings({"online_name": str(d.get("name") or "").strip()[:30]})
                remote_cmd({"type": "board_name"})
            elif b.get("art") == "einladen":
                threading.Thread(target=lambda z=d.get("an_board"): _still(lambda: konten_einladen(z)), daemon=True).start()
            elif b.get("art") == "gast" and re.match(r"^[0-9a-f]{16}$", str(d.get("kid") or "")):
                _gast_eintragen(d["kid"], str(d.get("name") or "Gast")[:30])
            elif b.get("art") == "feierabend":   # aus der App, auch unterwegs: der TV macht dasselbe wie am Handy
                remote_cmd({"type": "feierabend", "quick": bool(d.get("quick"))})
        except Exception as e:
            KONTEN["fehler"] = f"Befehl aus der App: {e}"[:200]
        KONTEN["gemacht"].add(b.get("id"))
        erledigt.append(b.get("id"))
        nochmal_melden = True
    if erledigt:
        KONTEN["erledigt"] = erledigt
    if nochmal_melden and nochmal:
        return konten_melden(False)
    return st



def _konto_fotos(fotos):
    """Profilbilder aus den Konten uebernehmen, wenn sie in der App geaendert wurden (Version kommt beim Melden mit)."""
    import base64
    if not isinstance(fotos, dict):
        return
    with db() as con:
        rows = con.execute("SELECT id, konto, konto_foto FROM players WHERE konto IS NOT NULL AND konto_foto_neu = 0").fetchall()
    for r in rows:
        ver = int(fotos.get(r["konto"]) or 0)
        if r["konto_foto"] == -1 and not ver:   # gerade verbunden, Konto ohne Bild: das Bild von hier ins Konto
            with _db_lock, db() as con:
                con.execute("UPDATE players SET konto_foto = 0, konto_foto_neu = CASE WHEN photo IS NULL THEN 0 ELSE 1 END WHERE id = ?", (r["id"],))
            continue
        if ver == (r["konto_foto"] or 0):
            continue
        blob = None
        if ver:
            f = _konto_post("foto", {"kid": r["konto"]})
            if not f.get("bild"):
                continue
            blob, ver = base64.b64decode(f["bild"]), int(f.get("ver") or ver)
        with _db_lock, db() as con:
            con.execute("UPDATE players SET photo = ?, photo_ver = photo_ver + 1, konto_foto = ? WHERE id = ?", (blob, ver, r["id"]))



def _konto_fotos_hoch():
    """Am Board geaenderte Bilder fest verbundener Konten ins Konto schicken (Board ist deren Zuhause)."""
    import base64
    with db() as con:
        rows = con.execute("SELECT id, konto, photo FROM players WHERE konto IS NOT NULL AND konto_gast IS NULL AND konto_foto_neu = 1").fetchall()
    for r in rows:
        bild = "data:image/jpeg;base64," + base64.b64encode(r["photo"]).decode() if r["photo"] else ""
        a = _konto_post("foto-setzen", {"kid": r["konto"], "bild": bild})
        with _db_lock, db() as con:   # angenommen oder endgueltig abgelehnt: nicht immer wieder schicken
            con.execute("UPDATE players SET konto_foto_neu = 0, konto_foto = ? WHERE id = ?",
                        (int(a.get("ver") or 0), r["id"]))   # bei Ablehnung: aktuelle Konto-Version, das Bild hier bleibt


def _konto_hier_beenden(kid):
    with _db_lock, db() as con:
        con.execute("UPDATE players SET konto = NULL, konto_gast = NULL WHERE konto = ?", (kid,))
    konto_tokens_widerrufen(kid)


def _konto_umziehen(alt, neu):
    """Konto 'alt' wurde in 'neu' uebernommen. Haengt 'neu' hier schon an einem anderen Spieler, wird 'alt' nur getrennt
    (beide Spieler und ihre Statistik bleiben). Sonst bekommt der Spieler von 'alt' die neue Kennung."""
    with _db_lock, db() as con:
        if con.execute("SELECT 1 FROM players WHERE konto = ?", (neu,)).fetchone():
            con.execute("UPDATE players SET konto = NULL, konto_gast = NULL WHERE konto = ?", (alt,))
        else:
            con.execute("UPDATE players SET konto = ? WHERE konto = ?", (neu, alt))
            con.execute("UPDATE OR IGNORE konto_hoch SET kid = ? WHERE kid = ?", (neu, alt))
        con.execute("DELETE FROM konto_hoch WHERE kid = ?", (alt,))
        con.execute("DELETE FROM konto_abz WHERE kid = ?", (alt,))   # Abzeichen gehen beim naechsten Melden neu hoch
    konto_tokens_widerrufen(alt)


def _konten_getrennt():
    """Der Dartrunde-Server hat dieses Board getrennt: Spieler und ihre Statistik bleiben, die Konten haengen nicht mehr
    dran, Handys der Konten sind hier abgemeldet. Wer am Board wieder ein Konto per QR eintraegt, verbindet es neu."""
    with _db_lock, db() as con:
        kids = [r["konto"] for r in con.execute("SELECT konto FROM players WHERE konto IS NOT NULL")]
        con.execute("UPDATE players SET konto = NULL, konto_gast = NULL WHERE konto IS NOT NULL")
    for kid in kids:
        konto_tokens_widerrufen(kid)
    save_settings({"konten_getrennt": time.time()})
    with KONTEN["lock"]:
        KONTEN.update(stand={}, t=time.time(), fehler="Vom Dartrunde-Server getrennt. Mit einem Konto per QR wieder verbinden.")


def konten_loop():
    time.sleep(20)
    while True:
        try:
            if (get_settings().get("lern_sammel") or "").strip() and not get_settings().get("konten_getrennt"):
                konten_melden()
                konto_spiele_hochladen()
        except Exception as e:
            KONTEN["fehler"] = str(e)[:200]
        time.sleep(15)   # Befehle aus der App kommen so nach hoechstens 15 s an


# ---------------------------------------------------------------- Gesamtstatistik ueber alle Boards (Schritt B, 21.11.2026)
# Jede fertige X01-Partie eines Spielers mit Konto geht als kleine Zusammenfassung (Summen, keine einzelnen Wuerfe)
# an den Konten-Dienst. Alte Partien laufen beim ersten Melden mit (Nachtrag), geloeschte werden dort wieder entfernt.
# Der Dienst rechnet daraus die Statistik ueber alle Boards; die Konten-App und das Profil am Board zeigen sie.
SPIELE_JE_MELDUNG = 25   # mit Wurfdaten etwa 3 KB je Partie


def _spiel_zusammenfassung(con, gid, pid):
    t = con.execute(
        """SELECT COALESCE(SUM(CASE WHEN bust=1 THEN 0 ELSE score END),0) AS pts, COALESCE(SUM(darts),0) AS darts,
                  COALESCE(SUM(CASE WHEN score=180 AND bust=0 THEN 1 ELSE 0 END),0) AS s180,
                  COALESCE(SUM(CASE WHEN score>=140 AND score<180 AND bust=0 THEN 1 ELSE 0 END),0) AS s140,
                  COALESCE(SUM(CASE WHEN score>=100 AND score<140 AND bust=0 THEN 1 ELSE 0 END),0) AS s100,
                  COALESCE(MAX(CASE WHEN checkout=1 THEN score END),0) AS hf,
                  COALESCE(MAX(CASE WHEN bust=0 THEN score END),0) AS hs,
                  COALESCE(SUM(checkout),0) AS co, COALESCE(SUM(double_attempts),0) AS da,
                  COALESCE(SUM(CASE WHEN turn_no<=3 THEN (CASE WHEN bust=1 THEN 0 ELSE score END) ELSE 0 END),0) AS f9p,
                  COALESCE(SUM(CASE WHEN turn_no<=3 THEN darts ELSE 0 END),0) AS f9d
           FROM turns WHERE game_id = ? AND player_id = ?""", (gid, pid)).fetchone()
    legs = con.execute("SELECT COUNT(*) AS n, MIN(darts) AS best FROM legs WHERE game_id = ? AND winner_id = ?", (gid, pid)).fetchone()
    return {k: t[k] for k in t.keys()} | {"legs": legs["n"], "best": legs["best"] or 0}


def _spiel_sets(con, gid, pid):
    """Summen je Pfeil-Set in dieser Partie (fuer die Statistik je Set in der Dartrunde-App), mit Gewicht und Modell."""
    daten = (get_settings().get("player_set_daten") or {}).get(str(pid)) or {}
    out = {}
    for r in con.execute(
            """SELECT dartset, COALESCE(SUM(CASE WHEN bust=1 THEN 0 ELSE score END),0) AS pts, COALESCE(SUM(darts),0) AS darts,
                      COALESCE(SUM(CASE WHEN score=180 AND bust=0 THEN 1 ELSE 0 END),0) AS s180,
                      COALESCE(SUM(CASE WHEN score>=140 AND score<180 AND bust=0 THEN 1 ELSE 0 END),0) AS s140,
                      COALESCE(SUM(checkout),0) AS co, COALESCE(SUM(double_attempts),0) AS da,
                      COALESCE(MAX(CASE WHEN bust=0 THEN score END),0) AS hs,
                      COALESCE(MAX(CASE WHEN checkout=1 THEN remaining_before END),0) AS hf
               FROM turns WHERE game_id = ? AND player_id = ? AND dartset IS NOT NULL GROUP BY dartset""", (gid, pid)):
        i = daten.get(r["dartset"]) or {}
        out[r["dartset"][:40]] = {k: r[k] for k in ("pts", "darts", "s180", "s140", "co", "da", "hs", "hf")} | {
            "g": {k: i[k] for k in ("gewicht", "marke") if i.get(k) not in (None, "")}}
    return out


def _spiel_wuerfe(con, gid, pid, doppel_aus):
    """Wohin die Pfeile flogen (Felder, Einschlaege) und Doppelversuche je Feld, wie dartStats() in der App."""
    felder, dots, dbl, total, miss = {}, [], {}, 0, 0
    for t in con.execute("SELECT remaining_before, dart_list FROM turns WHERE game_id = ? AND player_id = ? ORDER BY leg, turn_no", (gid, pid)):
        rem = t["remaining_before"]
        try:
            pfeile = json.loads(t["dart_list"] or "[]")
        except ValueError:
            continue
        for d in pfeile:
            if not isinstance(d, list) or len(d) < 2:
                continue
            sg, m = int(d[0] or 0), int(d[1] or 0)
            total += 1
            if not sg:
                miss += 1
            else:
                felder[f"{sg}:{m}"] = felder.get(f"{sg}:{m}", 0) + 1
            if len(d) >= 4 and d[2] is not None and d[3] is not None:
                dots.append([round(float(d[2]), 1), round(float(d[3]), 1)])
            if doppel_aus and rem > 0 and (rem == 50 or (rem <= 40 and rem % 2 == 0)):
                z = dbl.setdefault(str(25 if rem == 50 else rem // 2), [0, 0])
                z[0] += 1
                if sg == (25 if rem == 50 else rem // 2) and m == 2:
                    z[1] += 1
            rem -= sg * m
            if rem <= 1:
                break
    return {"f": felder, "d": dots[-150:], "db": dbl, "t": total, "mi": miss}


ABEND_JE_MELDUNG = 12   # Spiele je Durchgang (mit Wurfpunkten etwa 5 KB je Spiel)
ABEND_MARKE = "_abend"  # in konto_hoch: dieses Spiel ist fuer die Abende in der Konten-App gemeldet
# Fassung der Abend-Meldung. Aeltere Marken gelten als nicht gemeldet: das Board schickt die Spiele einmal neu, der Dienst
# ersetzt sie. 4 (22.12.2026): gezaehlt wie in der Abendwertung am TV (100+ = 100 bis 179, bei Spiele & Training nur
# was der TV auch zaehlt), Online-Spiele dabei.
ABEND_STAND = 4


def _abend_punkte(p, summen):
    """Summen eines Spielers aus x_set_summen(alle=True), ueber alle Pfeil-Sets zusammengezaehlt."""
    z = {}
    for s in (summen.get(p.get("id")) or {}).values():
        for k, v in s.items():
            z[k] = max(z.get(k, 0), v) if k in ("hs", "hf") else z.get(k, 0) + v
    return z


def abend_spiele_sammeln(kid_von, kopien):
    """Alle Spiele (301/501 und Spiele & Training) mit mindestens einem Konto-Spieler, die der Konten-Dienst noch nicht
    fuer die Abende hat: je Spieler Punkte, Pfeile, 180er, 100+, Finish, Sieg, bei Elimination Rueckwuerfe, dazu
    Einschlaege fuers Trefferbild. Gezaehlt wird genau wie in der Abendwertung am TV (evenings() in app-auswertung.js),
    damit App und TV dieselben Zahlen zeigen (Durchsicht 18.12.2026): 100+ sind alle Runden von 100 bis 179; bei
    Spiele & Training zaehlen Punkte und Pfeile nur bei Elimination und Highscore, 180er/100+/Finish nur bei Elimination;
    Training allein zaehlt nicht. Online-Spiele sind dabei: jedes Board meldet sie fuer seine eigenen Spieler, die Spieler
    vom anderen Board (hier nur Kopien) stehen ohne Konto drin, sonst haette ihr Konto denselben Abend zweimal.
    Liefert (spiele, marken); marken = [(game_id, kid)] zum Merken, wenn der Dienst sie angenommen hat."""
    spiele, marken = [], []
    with db() as con:
        gemeldet = {r[0] for r in con.execute("SELECT game_id FROM konto_hoch WHERE kid = ? AND v >= ?", (ABEND_MARKE, ABEND_STAND))}
        for r in con.execute("SELECT id, started, ended, settings, winner_id, winner_team FROM games WHERE ended IS NOT NULL ORDER BY id DESC LIMIT 400"):
            if len(spiele) >= ABEND_JE_MELDUNG:
                break
            if r["id"] in gemeldet:
                continue
            st = json.loads(r["settings"] or "{}")
            if st.get("demo"):
                marken.append((r["id"], ABEND_MARKE)); continue
            sp = []
            for gp in con.execute("SELECT gp.player_id AS pid, gp.team, p.name FROM game_players gp JOIN players p ON p.id = gp.player_id WHERE gp.game_id = ? ORDER BY gp.position", (r["id"],)):
                z = _spiel_zusammenfassung(con, r["id"], gp["pid"])
                w = _spiel_wuerfe(con, r["id"], gp["pid"], st.get("outMode") != "straight")
                sieg = r["winner_id"] == gp["pid"] or (gp["team"] is not None and gp["team"] == r["winner_team"])
                kopie = st.get("online") and gp["pid"] in kopien
                sp.append({"name": gp["name"], "kid": None if kopie else kid_von.get(gp["pid"]), "sieg": bool(sieg),
                           "z": {"pts": z["pts"], "darts": z["darts"], "s180": z["s180"], "s100": z["s100"] + z["s140"], "hf": z["hf"]},
                           "w": {"f": w["f"], "d": w["d"][-60:]}})
            if any(x["kid"] for x in sp):
                spiele.append({"gid": r["id"], "ende": r["ended"], "art": str(st.get("start") or 501), "spieler": sp})
            marken.append((r["id"], ABEND_MARKE))
        for xr in con.execute("SELECT id, ended, kind, data FROM extra_games ORDER BY id DESC LIMIT 200"):
            if len(spiele) >= ABEND_JE_MELDUNG:
                break
            gid = X_GID + xr["id"]
            if gid in gemeldet:
                continue
            try:
                g = json.loads(xr["data"])
                summen = x_set_summen(g, alle=True)
            except (ValueError, TypeError, AttributeError):
                continue
            pl = [p for p in (g.get("players") or []) if isinstance(p, dict)]
            if g.get("group") != "spiel" or not any(p.get("id") is not None for p in pl):
                marken.append((gid, ABEND_MARKE)); continue
            wuerfe = {}
            for ti, t in enumerate(g.get("turns") or []):
                wer = g.get("wer") or []
                pi = wer[ti] if ti < len(wer) else 0
                if isinstance(t, list) and 0 <= pi < len(pl):
                    for d in t:
                        if isinstance(d, dict) and d.get("x") is not None and d.get("y") is not None:
                            wuerfe.setdefault(pi, []).append([d["x"], d["y"]])
            sp = []
            for i, p in enumerate(pl):
                z = _abend_punkte(p, summen)
                art, kopie = g.get("kind"), g.get("online") and p.get("id") in kopien
                punkte = art in ("elim", "highscore")   # wie am TV: nur dort zaehlen Punkte und Pfeile zum Average des Abends
                e = {"name": str(p.get("name") or "?")[:30], "kid": None if kopie else kid_von.get(p.get("id")),
                     "sieg": g.get("winner_id") is not None and g.get("winner_id") == p.get("id"),
                     "z": {"pts": z.get("pts", 0) if punkte else 0, "darts": z.get("darts", 0) if punkte else 0,
                           "s180": z.get("s180", 0) if art == "elim" else 0, "s100": z.get("s100", 0) + z.get("s140", 0) if art == "elim" else 0,
                           "hf": z.get("hf", 0) if art == "elim" else 0},
                     "w": {"f": {}, "d": wuerfe.get(i, [])[-60:]}}
                if g.get("kind") == "elim":
                    e["elim"] = {k: int(p.get(k) or 0) for k in ("kills", "zp", "back", "vp")}
                sp.append(e)
            if any(x["kid"] for x in sp):
                spiele.append({"gid": gid, "ende": xr["ended"] or time.time(), "art": str(g.get("kind") or "spiel")[:20], "name": str(g.get("name") or "")[:30], "spieler": sp})
            marken.append((gid, ABEND_MARKE))
    return spiele, marken


def konto_spiele_hochladen():
    """Noch nicht gemeldete Partien von Spielern mit Konto an den Konten-Dienst (hoechstens 40 je Durchgang)."""
    with db() as con:
        weg = [r[0] for r in con.execute("SELECT game_id FROM konto_weg LIMIT 200")]
        rows = con.execute(
            """SELECT g.id AS gid, g.started, g.ended, g.settings, g.winner_id, g.winner_team, gp.player_id AS pid,
                      gp.team, p.konto AS kid
               FROM games g JOIN game_players gp ON gp.game_id = g.id JOIN players p ON p.id = gp.player_id
               WHERE p.konto IS NOT NULL AND g.ended IS NOT NULL
                 AND NOT EXISTS (SELECT 1 FROM konto_hoch h WHERE h.game_id = g.id AND h.kid = p.konto AND h.v >= 2)
               ORDER BY g.id LIMIT ?""", (SPIELE_JE_MELDUNG,)).fetchall()
        spiele, ueberspringen = [], []
        # Online-Spiel: Spieler vom anderen Board sind hier nur eine Kopie. Ihr Heim-Board meldet
        # dieselbe Partie schon an ihr Konto, sonst zaehlt sie dort doppelt.
        kopien = set((get_settings().get("online_map") or {}).values())
        for r in rows:
            st = json.loads(r["settings"] or "{}")
            if st.get("demo") or (st.get("online") and r["pid"] in kopien):
                ueberspringen.append((r["gid"], r["kid"]))
                continue
            andere = [x["name"] for x in con.execute(
                """SELECT p.name FROM game_players gp JOIN players p ON p.id = gp.player_id
                   WHERE gp.game_id = ? AND gp.player_id != ? ORDER BY gp.position""", (r["gid"], r["pid"]))]
            n = con.execute("SELECT COUNT(*) FROM game_players WHERE game_id = ?", (r["gid"],)).fetchone()[0]
            gewonnen = r["winner_id"] == r["pid"] or (r["team"] is not None and r["team"] == r["winner_team"])
            spiele.append({"gid": r["gid"], "kid": r["kid"], "ende": r["ended"], "start": st.get("start"),
                           "out": st.get("outMode"), "gewonnen": bool(gewonnen), "solo": n == 1,
                           "gegner": andere[:7], "s": _spiel_zusammenfassung(con, r["gid"], r["pid"]),
                           "w": _spiel_wuerfe(con, r["gid"], r["pid"], st.get("outMode") != "straight"),
                           "sets": _spiel_sets(con, r["gid"], r["pid"])})
        # Spiele & Training: nur die Summen je Pfeil-Set (Statistik je Set in der Konten-App, auch beim Ueben).
        # Eigene Liste "xspiele": ein alter Konten-Dienst kennt sie nicht und ignoriert sie (dann nicht als gemeldet merken).
        kid_von = {r["id"]: r["konto"] for r in con.execute("SELECT id, konto FROM players WHERE konto IS NOT NULL")}
        daten_von = get_settings().get("player_set_daten") or {}
        xspiele = []
        for xr in con.execute("SELECT id, ended, data FROM extra_games ORDER BY id").fetchall():
            if len(xspiele) >= SPIELE_JE_MELDUNG:
                break
            try:
                g = json.loads(xr["data"])
                summen = x_set_summen(g)
            except (ValueError, TypeError, AttributeError):
                continue
            for p in g.get("players") or []:
                kid = kid_von.get(p.get("id")) if isinstance(p, dict) else None
                if kid and g.get("online") and p.get("id") in kopien:
                    ueberspringen.append((X_GID + xr["id"], kid))
                    continue
                if not kid or con.execute("SELECT 1 FROM konto_hoch WHERE game_id = ? AND kid = ? AND v >= 2", (X_GID + xr["id"], kid)).fetchone():
                    continue
                daten = daten_von.get(str(p["id"])) or {}
                sets = {ds: {k: z[k] for k in ("pts", "pd", "darts", "s180", "s140", "co", "da", "dh", "zd", "zh", "hs", "hf")} | {
                    "g": {k: (daten.get(ds) or {})[k] for k in ("gewicht", "marke") if (daten.get(ds) or {}).get(k) not in (None, "")}}
                    for ds, z in (summen.get(p["id"]) or {}).items()}
                xspiele.append({"gid": X_GID + xr["id"], "kid": kid, "ende": xr["ended"] or time.time(), "x": g.get("kind"), "sets": sets})
    if ueberspringen:
        with _db_lock, db() as con:
            con.executemany("INSERT OR REPLACE INTO konto_hoch(game_id, kid, v) VALUES(?, ?, 2)", ueberspringen)
    abend, abend_marken = abend_spiele_sammeln(kid_von, kopien)
    if not spiele and not weg and not xspiele and not abend and not abend_marken:
        return 0
    r = _konto_post("spiele", {"spiele": spiele, "weg": weg, "xspiele": xspiele, "abendspiele": abend})
    if not r.get("ok"):
        raise RuntimeError(r.get("error") or "Konten-Dienst hat die Spiele nicht angenommen")
    if "x_angenommen" in r:   # nur ein neuer Konten-Dienst nimmt Spiele & Training an
        spiele = spiele + xspiele
    with _db_lock, db() as con:
        con.executemany("INSERT OR REPLACE INTO konto_hoch(game_id, kid, v) VALUES(?, ?, 2)", [(s["gid"], s["kid"]) for s in spiele])
        if "abend_angenommen" in r:   # nur ein neuer Konten-Dienst nimmt die Abende an
            con.executemany("INSERT OR REPLACE INTO konto_hoch(game_id, kid, v) VALUES(?, ?, ?)", [(g, k, ABEND_STAND) for g, k in abend_marken])
        if weg:
            con.execute(f"DELETE FROM konto_weg WHERE game_id IN ({','.join('?' * len(weg))})", weg)
    return len(spiele)



def konto_abzeichen_setzen(zaehlung, defs):
    """Abzeichen je Spieler (von der App am TV ausgerechnet) fuer Spieler mit Konto merken; neue gehen beim Melden mit."""
    with db() as con:
        kid_von = {r["id"]: r["konto"] for r in con.execute("SELECT id, konto FROM players WHERE konto IS NOT NULL")}
        alt = {r["kid"]: r["daten"] for r in con.execute("SELECT kid, daten FROM konto_abz")}
    neu = []
    for pid, c in (zaehlung or {}).items():
        kid = kid_von.get(int(pid)) if str(pid).isdigit() else None
        if not kid or not isinstance(c, dict):
            continue
        d = json.dumps({str(k)[:40]: int(v) for k, v in c.items() if isinstance(v, (int, float)) and v > 0}, sort_keys=True)
        if alt.get(kid) != d:
            neu.append((kid, d))
    if isinstance(defs, list) and defs:
        d = json.dumps([{k: str(b.get(k) or "")[:120] for k in ("id", "icon", "name", "desc")} for b in defs[:60] if isinstance(b, dict)])
        if alt.get("_defs") != d:
            neu.append(("_defs", d))
    if neu:
        with _db_lock, db() as con:
            con.executemany("INSERT OR REPLACE INTO konto_abz(kid, daten, gesendet) VALUES(?, ?, 0)", neu)
    return {"ok": True, "neu": len(neu)}


def _konto_abzeichen_offen():
    with db() as con:
        return {r["kid"]: json.loads(r["daten"]) for r in con.execute("SELECT kid, daten FROM konto_abz WHERE gesendet = 0")}


def konto_gesamt(pid):
    """Gesamtstatistik eines Spielers mit Konto vom Konten-Dienst (fuer das Profil am Board)."""
    with db() as con:
        r = con.execute("SELECT konto FROM players WHERE id = ?", (int(pid),)).fetchone()
    if not r or not r["konto"]:
        return {"ok": False, "error": "Kein Konto verbunden."}
    if not (get_settings().get("lern_sammel") or "").strip():
        return {"ok": False, "error": "Keine Verbindung zum Dartrunde-Server eingerichtet."}
    try:
        return _konto_post("statistik", {"kid": r["konto"]})
    except Exception as e:
        return {"ok": False, "error": _nice_err(e)}


def konten_status():
    with db() as con:
        verbunden = [dict(r) for r in con.execute("SELECT id, name, konto, konto_gast FROM players WHERE archived = 0 AND konto IS NOT NULL")]
    for v in verbunden:
        if v["konto_gast"] is None:
            v["rechte"] = konto_rechte(v["konto"])
    st = KONTEN["stand"] or {}
    return {"ok": True, "raumcode": st.get("raumcode"), "boards": st.get("boards") or [], "freunde_weg": st.get("freunde_weg") or [],
            "einladungen": st.get("einladungen") or [], "spieler": verbunden, "fehler": KONTEN["fehler"],
            "alter": round(time.time() - KONTEN["t"]) if KONTEN["t"] else None, "rolle": ONLINE["role"],
            "anfragen": [{"id": i, "name": a["name"]} for i, a in KONTEN["anfragen"].items() if a["status"] == "offen"],
            "gast_h": KONTO_GAST_H, "mitspieler": mitspieler_liste(), "mitspieler_h": MITSPIELER_H}


def konten_qr(art, pid=None):
    """art: neu (neuer Spieler mit Konto), verbinden (vorhandenen Spieler pid), gast (Konto hier als Gast)."""
    if art not in ("neu", "verbinden", "gast"):
        raise ValueError("Falsche Anfrage")
    name = ""
    if art == "verbinden":
        p = next((x for x in list_players() if x["id"] == int(pid or 0)), None)
        if not p:
            raise ValueError("Spieler nicht gefunden.")
        name = p["name"]
    if get_settings().get("konten_getrennt"):   # war vom Server getrennt: wer hier ein Konto eintraegt, verbindet neu
        save_settings({"konten_getrennt": 0})
    try:
        r = _konto_post("qr", {"art": "neu" if art == "neu" else "anmelden", "name": name, "board_name": online_name()})
    except RuntimeError as e:
        raise ValueError(f"Dartrunde-Server: {e}")
    KONTEN["qr"][r["code"]] = {"art": art, "pid": int(pid) if pid else None, "t": time.time()}
    return {"ok": True, "code": r["code"], "url": r["url"]}


def konten_qr_stand(code):
    q = KONTEN["qr"].get(code)
    if not q:
        return {"status": "weg"}
    try:
        r = _konto_post("qr-stand", {"code": code})
    except RuntimeError as e:
        return {"status": "offen", "fehler": str(e)}
    if r.get("status") != "fertig":
        return {"status": r.get("status")}
    KONTEN["qr"].pop(code, None)
    k = r.get("konto") or {}
    kid, kname = str(k.get("kid") or ""), str(k.get("name") or "")[:30] or "Spieler"
    if not re.match(r"^[0-9a-f]{16}$", kid):
        return {"status": "weg"}
    with _db_lock, db() as con:
        schon = con.execute("SELECT id, name, archived FROM players WHERE konto = ?", (kid,)).fetchone()
        gast = time.time() if q["art"] == "gast" else None
        if q["art"] == "verbinden":
            if schon and schon["id"] != q["pid"]:
                raise ValueError(f"Dieses Konto gehört hier schon zu „{schon['name']}“.")
            # konto_foto -1 = Bild beim ersten Melden abgleichen: hat das Konto noch keins, geht das Bild von hier hoch
            con.execute("UPDATE players SET konto = ?, konto_gast = NULL, konto_foto = -1 WHERE id = ?", (kid, q["pid"]))
            pid = q["pid"]
            # Der Spieler hat schon gespielt: seine Abende gehen noch einmal an den Dienst, jetzt mit dem Konto. Sonst saehe
            # er in der App nur die Abende ab heute (Spiele & Training: alle noch einmal, dort steht der Spieler im Spiel selbst).
            con.execute("UPDATE konto_hoch SET v = 1 WHERE kid = ? AND (game_id >= ? OR game_id IN (SELECT game_id FROM game_players WHERE player_id = ?))",
                        (ABEND_MARKE, X_GID, pid))
        elif schon:
            con.execute("UPDATE players SET archived = 0, konto_gast = CASE WHEN konto_gast IS NULL THEN NULL ELSE ? END WHERE id = ?",
                        (gast or time.time(), schon["id"]))
            pid = schon["id"]
        else:
            name, n = kname, 2
            while con.execute("SELECT 1 FROM players WHERE name = ?", (name,)).fetchone():
                name, n = f"{kname} {n}", n + 1
            pid = con.execute("INSERT INTO players(name, created, konto, konto_gast) VALUES(?, ?, ?, ?)",
                              (name, time.time(), kid, gast)).lastrowid
    threading.Thread(target=lambda: _still(konten_melden), daemon=True).start()
    return {"status": "fertig", "pid": pid, "name": kname}


def _still(f):
    try:
        f()
    except Exception:
        pass


def konten_trennen(pid):
    with _db_lock, db() as con:
        r = con.execute("SELECT konto FROM players WHERE id = ?", (int(pid),)).fetchone()
        con.execute("UPDATE players SET konto = NULL, konto_gast = NULL WHERE id = ?", (int(pid),))
    if r and r["konto"]:
        konto_tokens_widerrufen(r["konto"])
    return {"ok": True}


def konten_beitreten(d):
    if ONLINE["role"] == "host" and ONLINE.get("game"):
        raise ValueError("Hier läuft gerade ein eigenes Online-Spiel.")
    try:
        r = _konto_post("beitreten", {k: d.get(k) for k in ("board", "raumcode", "einladung") if d.get(k)})
    except RuntimeError as e:
        raise ValueError(str(e))
    return online_join(r["invite"])


def konten_einladen(board):
    if ONLINE["role"] == "guest":
        raise ValueError("Ihr seid gerade bei jemand anderem im Spiel.")
    if ONLINE["role"] != "host":
        online_host_start()
    for _ in range(10):        # warten, bis der Raum ueber den Vermittler erreichbar ist
        if online_invite():
            break
        time.sleep(0.5)
    try:
        konten_melden()
        _konto_post("einladen", {"an_board": str(board)})
    except RuntimeError as e:
        raise ValueError(str(e))
    return {"ok": True}


# ---- Am Handy mit Konto anmelden: Besitzer (fest eingetragen) darf alles wie ein gekoppeltes Handy,
# Gaeste duerfen nur mitspielen. Unbekannte Konten muessen vom Besitzer (TV oder Besitzer-Handy) zugelassen werden.
GAST_BEFEHLE = {"dart", "undo", "end", "edit", "ins", "finish", "nextleg", "join", "xdart", "xundo", "xedit", "xagain", "spzdone", "spznimmt"}


def konto_tokens():
    return dict(get_settings().get("konto_tokens") or {})


def konto_token_neu(kid, rolle):
    tok = secrets.token_urlsafe(18)
    t = konto_tokens()
    t[tok] = {"kid": kid, "rolle": rolle, "t": time.time()}
    t = dict(sorted(t.items(), key=lambda kv: kv[1]["t"])[-100:])
    save_settings({"konto_tokens": t})
    remote_cmd({"type": "paired"})
    return tok


def konto_tokens_widerrufen(kid):
    t = konto_tokens()
    neu = {k: v for k, v in t.items() if v.get("kid") != kid}
    if neu != t:
        save_settings({"konto_tokens": neu})


def konto_rolle(kid):
    """fest eingetragen -> fest, aktiver Gast -> gast, sonst None."""
    with db() as con:
        r = con.execute("SELECT konto_gast FROM players WHERE archived = 0 AND konto = ?", (kid,)).fetchone()
    if not r:
        return None
    if r["konto_gast"] is None:
        return "fest"
    return "gast" if time.time() - r["konto_gast"] < KONTO_GAST_H * 3600 else None


# Rechte fest eingetragener Spieler mit Konto. Mitspielen geht immer; den Rest schaltet der
# Besitzer je Spieler frei. Rechte vergeben, Konten trennen und Handys koppeln bleibt beim Besitzer.
RECHTE = ("starten", "spieler", "einstellungen", "kameras", "updates")
RECHTE_AB_WERK = {"starten": True, "spieler": True, "einstellungen": False, "kameras": False, "updates": False}
# Handy-Befehle an den TV: was gehoert wozu (alles andere: Einstellungen)
# Feierabend wie Spiel starten/abbrechen: jeder fest Eingetragene darf den Abend beenden, Gaeste nicht (27.11.2026)
STARTEN_BEFEHLE = {"start", "xstart", "xonline", "abort", "xend", "xquit", "cup", "ceremony", "feierabend", "nav"}


def konto_rechte(kid):
    """Rechte eines fest eingetragenen Kontos (ab Werk: Spiele starten und Spieler verwalten)."""
    eig = (get_settings().get("konto_rechte") or {}).get(kid) or {}
    if eig.get("besitzer"):
        return {"besitzer": True, **{k: True for k in RECHTE}}
    return {"besitzer": False, **{k: bool(eig.get(k, RECHTE_AB_WERK[k])) for k in RECHTE}}


def konto_rechte_setzen(pid, rechte):
    with db() as con:
        r = con.execute("SELECT konto, konto_gast FROM players WHERE id = ? AND archived = 0", (int(pid),)).fetchone()
    if not r or not r["konto"] or r["konto_gast"] is not None:
        raise ValueError("Rechte gibt es nur für fest eingetragene Spieler mit Konto.")
    alle = dict(get_settings().get("konto_rechte") or {})
    alt = dict((get_settings().get("konto_rechte") or {}).get(r["konto"]) or {})
    alt = {k: bool(alt.get(k, RECHTE_AB_WERK.get(k, False))) for k in ("besitzer",) + RECHTE}
    alle[r["konto"]] = {k: bool((rechte or {}).get(k, alt[k])) for k in ("besitzer",) + RECHTE}
    save_settings({"konto_rechte": alle})
    return {"ok": True, "rechte": konto_rechte(r["konto"])}


def recht_noetig(method, parts, body):
    """Welches Recht braucht diese Anfrage? None = Mitspielen (duerfen alle, die verbunden sind)."""
    p0 = parts[:1]
    if method == "GET":
        if p0 in (["backups"], ["update"]):
            return "updates"
        if p0 == ["settings"] and parts != ["settings"]:
            return "einstellungen"
        if parts == ["musik", "einrichtung"]:
            return "einstellungen"
        return None
    if parts == ["remote", "cmd"]:
        t = (body or {}).get("type")
        if t in GAST_BEFEHLE or t == "feierabend_cancel":   # "Doch weiterspielen" darf jeder am Board
            return None
        if t in STARTEN_BEFEHLE:
            return "starten"
        return "kameras" if t == "camfix" else "einstellungen"
    if len(parts) == 3 and p0 == ["players"] and parts[2] == "photo":
        return "spieler"            # eigenes Bild: siehe Ausnahme in _verboten
    if p0 == ["online-profil"]:
        return None                 # Freundschaftsanfrage an einen Online-Spieler: geht vom eigenen Konto aus
    if p0 == ["players"] or parts in (["konten", "qr"], ["konten", "zulassen"], ["konten", "entfernen"], ["konten", "mitspieler-weg"]):
        return "spieler"
    if parts in (["konten", "beitreten"], ["konten", "einladen"]):
        return "starten"
    if p0 == ["camera"]:
        if method == "POST" and len(parts) == 3 and parts[1] == "spitze":
            return None             # Spitze im Kamerabild antippen: gehoert zum Korrigieren, darf jeder Mitspieler
        return "kameras"
    if p0 in (["update"], ["backups"]):
        return "updates"
    return "einstellungen"


def konto_login_start(host, gast_direkt=False):
    """Handy (noch nicht gekoppelt) will sich mit Konto anmelden -> Adresse der Bestaetigungsseite.
    gast_direkt: kam ueber den Mitspieler-Code vom TV, ein unbekanntes Konto wird ohne Nachfrage Gast."""
    now = time.time()
    KONTEN["login"] = {c: v for c, v in KONTEN["login"].items() if now - v["t"] < 900}
    if sum(1 for v in KONTEN["login"].values() if now - v["t"] < 60) >= 10:
        raise ValueError("Zu viele Anmeldungen gerade. Kurz warten.")
    if not re.match(r"^[A-Za-z0-9.\-\[\]:]+$", host or ""):
        raise ValueError("Unbekannte Adresse")
    try:
        r = _konto_post("qr", {"art": "login", "board_name": online_name(), "zurueck": f"http://{host}/#konto="})
    except RuntimeError as e:
        raise ValueError(f"Dartrunde-Server: {e}")
    KONTEN["login"][r["code"]] = {"t": now, "status": "offen", "kid": None, "name": "", "gast_direkt": bool(gast_direkt)}
    return {"ok": True, "url": r["url"]}


def konto_login_stand(code):
    """-> {status: offen|warten|abgelehnt|ok, token?, rolle?}. Fragt den Konten-Dienst nur einmal ab."""
    v = KONTEN["login"].get(code)
    if not v and re.match(r"^[A-HJ-NP-Z2-9]{8}$", code or ""):
        # Einmal-Code aus der Dartrunde-App ("Zum Board"): der Konten-Dienst sagt, wem er gehoert (nur fuer dieses Board)
        now = time.time()
        if sum(1 for x in KONTEN["login"].values() if now - x["t"] < 60) < 10:
            v = KONTEN["login"][code] = {"t": now, "status": "offen", "kid": None, "name": "", "gast_direkt": False}
    if not v:
        return {"status": "weg"}
    if v["status"] == "offen":
        r = _konto_post("qr-stand", {"code": code})
        if r.get("status") != "fertig":
            return {"status": "offen" if r.get("status") == "offen" else "weg"}
        k = r.get("konto") or {}
        if not re.match(r"^[0-9a-f]{16}$", str(k.get("kid") or "")):
            return {"status": "weg"}
        v.update(kid=k["kid"], name=str(k.get("name") or "Gast")[:30], status="pruefen")
    if v["status"] == "pruefen":
        rolle = konto_rolle(v["kid"])
        if rolle:
            v.update(status="ok", rolle=rolle)
        elif v.get("gast_direkt"):   # Mitspieler-Code vom TV gescannt: gleich als Gast dabei
            _gast_eintragen(v["kid"], v["name"])
            threading.Thread(target=lambda: _still(konten_melden), daemon=True).start()
            v.update(status="ok", rolle="gast")
        else:   # unbekanntes Konto: Besitzer fragen
            aid = secrets.token_hex(4)
            KONTEN["anfragen"][aid] = {"kid": v["kid"], "name": v["name"], "status": "offen", "t": time.time(), "code": code}
            v.update(status="warten", anfrage=aid)
            remote_cmd({"type": "gast_anfrage", "name": v["name"]})
    if v["status"] == "warten":
        a = KONTEN["anfragen"].get(v["anfrage"]) or {}
        if a.get("status") == "ja":
            v.update(status="ok", rolle="gast")
        elif a.get("status") == "nein" or time.time() - a.get("t", 0) > 600:
            v["status"] = "abgelehnt"
    if v["status"] == "ok" and not v.get("token"):
        v["token"] = konto_token_neu(v["kid"], v["rolle"])
    out = {"status": v["status"], "name": v["name"]}
    if v["status"] == "ok":
        out.update(token=v["token"], rolle=v["rolle"])
        KONTEN["login"].pop(code, None)   # Token nur einmal herausgeben
    return out


def _gast_eintragen(kid, name):
    with _db_lock, db() as con:
        schon = con.execute("SELECT id, konto_gast FROM players WHERE konto = ?", (kid,)).fetchone()
        if schon:
            if schon["konto_gast"] is not None:
                con.execute("UPDATE players SET archived = 0, konto_gast = ? WHERE id = ?", (time.time(), schon["id"]))
            return
        n, nm = 2, name
        while con.execute("SELECT 1 FROM players WHERE name = ?", (nm,)).fetchone():
            nm, n = f"{name} {n}", n + 1
        con.execute("INSERT INTO players(name, created, konto, konto_gast) VALUES(?, ?, ?, ?)", (nm, time.time(), kid, time.time()))


def konten_zulassen(aid, ja):
    a = KONTEN["anfragen"].get(str(aid))
    if not a or a["status"] != "offen":
        raise ValueError("Die Anfrage gibt es nicht mehr.")
    if ja:
        _gast_eintragen(a["kid"], a["name"])
    a["status"] = "ja" if ja else "nein"
    threading.Thread(target=lambda: _still(konten_melden), daemon=True).start()
    return {"ok": True}


def konten_entfernen(pid):
    """Gast hier abmelden (Spieler und Statistik bleiben, das Konto haengt nicht mehr dran)."""
    with _db_lock, db() as con:
        r = con.execute("SELECT konto, konto_gast FROM players WHERE id = ?", (int(pid),)).fetchone()
        if not r or not r["konto"]:
            raise ValueError("Kein Konto an diesem Spieler.")
        if r["konto_gast"] is None:
            raise ValueError("Fest eingetragene Konten nur am TV trennen.")
        con.execute("UPDATE players SET konto = NULL, konto_gast = NULL WHERE id = ?", (int(pid),))
    konto_tokens_widerrufen(r["konto"])
    threading.Thread(target=lambda: _still(konten_melden), daemon=True).start()
    return {"ok": True}


def online_resume():
    """Nach einem Neustart des Dart-PCs: Online-Spiel wieder oeffnen bzw. wieder verbinden."""
    s = get_settings()
    try:
        if s.get("online_role") == "host":
            online_host_start()
        elif s.get("online_role") == "guest" and s.get("online_invite"):
            ONLINE["aktiv_t"] = s.get("online_gast_t") or 0   # laenger nichts los -> Schleife verlaesst den Raum
            inv = parse_invite(s["online_invite"])
            with ONLINE["cond"]:
                ONLINE.update(role="guest", peer=inv, connected=False, hello=False, peer_name=inv.get("n") or "Gastgeber")
                gen = ONLINE["gen"] = ONLINE["gen"] + 1
            threading.Thread(target=_guest_loop, args=(gen,), daemon=True).start()
    except Exception:
        pass
