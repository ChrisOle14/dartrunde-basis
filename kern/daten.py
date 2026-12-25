"""Teil von server.py: Einstellungen, Spieler, Spiele & Training, Spiele, Highlight-Fotos, Sicherungen.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- settings
# Einstellungen im Speicher statt bei jeder Anfrage aus SQLite (der Linux-Mini-PC ist knapp an Rechenzeit).
# Die Tabelle settings wird nur von save_settings beschrieben, das den Speicher gleich mitzieht.
# _SET_WERT: key -> Wert; _SET_JSON: nur Listen/dicts als JSON-Text, damit jeder Aufruf frische Kopien bekommt.
_SET_WERT = None
_SET_JSON = {}
_set_lock = threading.Lock()   # eigene Sperre, damit get_settings nie auf _db_lock wartet


def _settings_merken(k, text):
    v = json.loads(text)
    _SET_WERT[k] = v
    if isinstance(v, (dict, list)):
        _SET_JSON[k] = text
    else:
        _SET_JSON.pop(k, None)


def get_settings():
    global _SET_WERT
    if _SET_WERT is None:
        with _set_lock:
            if _SET_WERT is None:
                with db() as con:
                    rows = con.execute("SELECT key, value FROM settings").fetchall()
                _SET_WERT = {}
                for row in rows:
                    _settings_merken(row["key"], row["value"])
    with _set_lock:
        s = dict(DEFAULT_SETTINGS)
        s.update(_SET_WERT)
        for k, text in _SET_JSON.items():   # Listen/dicts frisch, damit Aufrufer den Speicher nicht veraendern
            s[k] = json.loads(text)
    return s


def save_settings(data):
    get_settings()   # Speicher sicher geladen, bevor er nachgezogen wird
    with _db_lock, db() as con:
        neu = {k: json.dumps(v) for k, v in data.items() if k in DEFAULT_SETTINGS}
        for k, text in neu.items():
            con.execute("INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)", (k, text))
        con.commit()   # erst sicher gespeichert, dann der Speicher
        with _set_lock:
            for k, text in neu.items():
                _settings_merken(k, text)
    return get_settings()


# ---------------------------------------------------------------- players
def list_players(include_archived=False):
    with db() as con:
        q = "SELECT id, name, created, archived, photo_ver, (photo IS NOT NULL) AS has_photo, konto, konto_gast FROM players"
        if not include_archived:
            q += " WHERE archived = 0"
        q += " ORDER BY name COLLATE NOCASE"
        kopien, mit_ref = _online_kopien(con), get_settings().get("online_konto") or {}
        return [dict(r) | ({"kopie": True, "kref": str(r["id"]) in mit_ref} if r["id"] in kopien else {}) for r in con.execute(q)]


def _online_kopien(con):
    """Spieler, die nur als Kopie fuer ein Online-Spiel mit einem anderen Board angelegt wurden.
    Hier kennt man von ihnen nur die Online-Partien. Mit Konto-Verweis (kern/online_konto.py) stehen sie mit den Zahlen
    aus ihrem Konto in der Liste, sonst gar nicht. Ist die Kopie hier fest mit einem Konto verknuepft, spielt der
    Spieler auch hier: dann ist sie ein normaler Spieler."""
    ids = set((get_settings().get("online_map") or {}).values())
    if not ids:
        return set()
    mit_konto = {r[0] for r in con.execute("SELECT id FROM players WHERE konto IS NOT NULL")}
    return ids - mit_konto


def set_photo(pid, data_url):
    """Profilbild speichern (JPEG, vom Browser schon klein gerechnet). None loescht es."""
    import base64
    blob = None
    if data_url:
        head, _, b64 = data_url.partition(",")
        if not head.startswith("data:image/") or len(b64) > 400_000:
            raise ValueError("Bild zu gross oder ungueltig.")
        blob = base64.b64decode(b64)
    with _db_lock, db() as con:
        con.execute("UPDATE players SET photo = ?, photo_ver = photo_ver + 1 WHERE id = ?", (blob, pid))
        # fest verbundenes Konto: Bild geht beim naechsten Melden auch ins Konto (und so an alle Boards)
        con.execute("UPDATE players SET konto_foto_neu = 1 WHERE id = ? AND konto IS NOT NULL AND konto_gast IS NULL", (pid,))
    return {"ok": True}


def get_photo(pid):
    with db() as con:
        r = con.execute("SELECT photo FROM players WHERE id = ?", (pid,)).fetchone()
    return r["photo"] if r and r["photo"] else None


def create_player(name):
    name = (name or "").strip()
    if not name or len(name) > 30:
        raise ValueError("Name muss 1 bis 30 Zeichen lang sein.")
    with _db_lock, db() as con:
        row = con.execute("SELECT id, archived FROM players WHERE name = ?", (name,)).fetchone()
        if row:
            if row["archived"]:
                con.execute("UPDATE players SET archived = 0 WHERE id = ?", (row["id"],))
                return {"id": row["id"], "name": name}
            raise ValueError("Diesen Namen gibt es schon.")
        cur = con.execute("INSERT INTO players(name, created) VALUES(?, ?)", (name, time.time()))
        return {"id": cur.lastrowid, "name": name}


def rename_player(pid, name):
    name = (name or "").strip()
    if not name or len(name) > 30:
        raise ValueError("Name muss 1 bis 30 Zeichen lang sein.")
    with _db_lock, db() as con:
        try:
            con.execute("UPDATE players SET name = ? WHERE id = ?", (name, pid))
        except sqlite3.IntegrityError:
            raise ValueError("Diesen Namen gibt es schon.")
    return {"id": pid, "name": name}


def archive_player(pid):
    # Spieler werden nur ausgeblendet, damit alte Spiele und Statistiken erhalten bleiben.
    with _db_lock, db() as con:
        con.execute("UPDATE players SET archived = 1 WHERE id = ?", (pid,))


# ---------------------------------------------------------------- Spiele & Training
# Around the Clock, Cricket, Training usw. liegen getrennt von den 301/501-Partien,
# damit sie die normale Statistik und die Abendwertung nicht veraendern.
def save_extra(g):
    kind = str(g.get("kind") or "").strip()[:30]
    if not kind or not isinstance(g.get("players"), list):
        raise ValueError("Ungültiges Spiel")
    with _db_lock, db() as con:
        if g.get("started"):  # doppelt gesendet?
            row = con.execute("SELECT id FROM extra_games WHERE started = ? AND kind = ?", (g["started"], kind)).fetchone()
            if row:
                return {"id": row["id"], "duplicate": True}
        cur = con.execute(
            "INSERT INTO extra_games(started, ended, kind, data) VALUES(?, ?, ?, ?)",
            (g.get("started"), g.get("ended") or time.time(), kind, json.dumps(g, ensure_ascii=False)),
        )
        return {"id": cur.lastrowid}


def list_extras():
    with _db_lock, db() as con:
        rows = con.execute("SELECT id, data FROM extra_games ORDER BY started, id").fetchall()
    out = []
    for r in rows:
        try:
            d = json.loads(r["data"])
        except ValueError:
            continue
        # Pfeile immer mitschicken: Trefferbild und Statistik (auch Training), Elimination rechnet daraus nach
        d["id"] = r["id"]
        out.append(d)
    return out


def delete_extra(eid):
    with _db_lock, db() as con:
        con.execute("DELETE FROM extra_games WHERE id = ?", (eid,))
        gid = X_GID + int(eid)   # schon an den Konten-Dienst gemeldet (Statistik je Set)? Dann dort auch entfernen
        if con.execute("SELECT 1 FROM konto_hoch WHERE game_id = ?", (gid,)).fetchone():
            con.execute("INSERT OR IGNORE INTO konto_weg(game_id) VALUES(?)", (gid,))
            con.execute("DELETE FROM konto_hoch WHERE game_id = ?", (gid,))


# ---------------------------------------------------------------- games
def save_game(g):
    with _db_lock, db() as con:
        # Doppelt gesendet (Antwort ging verloren)? Dann die schon gespeicherte Partie nehmen
        if g.get("started"):
            row = con.execute("SELECT id FROM games WHERE started = ?", (g.get("started"),)).fetchone()
            if row:
                return {"id": row["id"], "duplicate": True}
        cur = con.execute(
            "INSERT INTO games(started, ended, settings, winner_id, winner_team) VALUES(?, ?, ?, ?, ?)",
            (g.get("started"), g.get("ended") or time.time(), json.dumps(g["settings"]), g.get("winner_id"), g.get("winner_team")),
        )
        gid = cur.lastrowid
        for pos, p in enumerate(g["players"]):
            con.execute(
                "INSERT INTO game_players(game_id, player_id, position, legs_won, team) VALUES(?, ?, ?, ?, ?)",
                (gid, p["id"], pos, p.get("legs_won", 0), p.get("team")),
            )
        for leg in g["legs"]:
            if leg.get("winner_id") is not None:
                con.execute(
                    "INSERT INTO legs(game_id, leg, winner_id, darts) VALUES(?, ?, ?, ?)",
                    (gid, leg["leg"], leg["winner_id"], leg.get("winner_darts", 0)),
                )
            for t in leg["turns"]:
                con.execute(
                    """INSERT INTO turns(game_id, leg, player_id, turn_no, remaining_before, score,
                       darts, bust, checkout, double_attempts, dart_list, dartset)
                       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        gid, leg["leg"], t["player_id"], t["turn_no"], t["remaining_before"],
                        t["score"], t["darts"], int(bool(t.get("bust"))), int(bool(t.get("checkout"))),
                        t.get("double_attempts", 0), json.dumps(t.get("dart_list", [])),
                        (str(t.get("dartset"))[:40] or None) if t.get("dartset") else None,
                    ),
                )
    return {"id": gid}


def recent_games(limit=20):
    with db() as con:
        games = [dict(r) for r in con.execute(
            "SELECT g.id, g.started, g.ended, g.settings, g.winner_id, p.name AS winner "
            "FROM games g LEFT JOIN players p ON p.id = g.winner_id ORDER BY g.id DESC LIMIT ?",
            (limit,),
        )]
        for g in games:
            g["settings"] = json.loads(g["settings"])
            g["players"] = [dict(r) for r in con.execute(
                "SELECT p.id, p.name, gp.legs_won, gp.team FROM game_players gp JOIN players p ON p.id = gp.player_id "
                "WHERE gp.game_id = ? ORDER BY gp.position",
                (g["id"],),
            )]
            wt = con.execute("SELECT winner_team FROM games WHERE id = ?", (g["id"],)).fetchone()[0]
            if wt is not None:
                g["winner"] = " & ".join(p["name"] for p in g["players"] if p["team"] == wt)
    return games


def game_history():
    """Alle Partien im selben Format, in dem die App sie speichert (fuer Abzeichen, Verlauf, Heatmap)."""
    with db() as con:
        games = {}
        for r in con.execute("SELECT id, started, ended, settings, winner_id, winner_team FROM games ORDER BY started"):
            games[r["id"]] = {"id": r["id"], "started": r["started"], "ended": r["ended"], "settings": json.loads(r["settings"]),
                              "winner_id": r["winner_id"], "winner_team": r["winner_team"], "players": [], "legs": {}}
        for r in con.execute("SELECT game_id, player_id, legs_won, team FROM game_players ORDER BY game_id, position"):
            if r["game_id"] in games:
                games[r["game_id"]]["players"].append({"id": r["player_id"], "legs_won": r["legs_won"], "team": r["team"]})
        for r in con.execute("SELECT game_id, leg, winner_id, darts FROM legs"):
            g = games.get(r["game_id"])
            if g:
                g["legs"].setdefault(r["leg"], {"leg": r["leg"], "winner_id": None, "winner_darts": 0, "turns": []})
                g["legs"][r["leg"]].update(winner_id=r["winner_id"], winner_darts=r["darts"])
        for r in con.execute("SELECT game_id, leg, player_id, turn_no, remaining_before, score, darts, bust, checkout, "
                             "double_attempts, dart_list FROM turns ORDER BY id"):
            g = games.get(r["game_id"])
            if not g:
                continue
            leg = g["legs"].setdefault(r["leg"], {"leg": r["leg"], "winner_id": None, "winner_darts": 0, "turns": []})
            leg["turns"].append({"player_id": r["player_id"], "turn_no": r["turn_no"], "remaining_before": r["remaining_before"],
                                 "score": r["score"], "darts": r["darts"], "bust": bool(r["bust"]), "checkout": bool(r["checkout"]),
                                 "double_attempts": r["double_attempts"], "dart_list": json.loads(r["dart_list"])})
        out = []
        for g in games.values():
            g["legs"] = [g["legs"][k] for k in sorted(g["legs"])]
            out.append(g)
        return out


# ---------------------------------------------------------------- Highlight-Fotos
def add_highlight(h):
    """180 oder High Finish: Foto vom echten Board (Kamera), sonst das gezeichnete Board der App."""
    img, ctype = None, None
    if _detector and not h.get("no_photo"):  # Online: Pfeil steckt im anderen Board, kein Foto von hier
        try:
            img = _detector.highlight_photo()
            ctype = "image/jpeg" if img else None
        except Exception as e:
            print("Highlight-Foto:", repr(e))
    if not img and h.get("image"):
        head, _, b64 = str(h["image"]).partition(",")
        if len(b64) > 600_000:
            raise ValueError("Bild zu gross")
        import base64
        img = base64.b64decode(b64)
        ctype = "image/svg+xml" if "svg" in head else "image/jpeg"
    with _db_lock, db() as con:
        cur = con.execute(
            "INSERT INTO highlights(created, player_id, kind, score, darts, image, ctype) VALUES(?, ?, ?, ?, ?, ?, ?)",
            (time.time(), h.get("player_id"), str(h.get("kind") or "180")[:20], int(h.get("score") or 0),
             json.dumps(h.get("darts") or []), img, ctype),
        )
        # nicht endlos wachsen lassen: die neuesten 300 behalten
        con.execute("DELETE FROM highlights WHERE id NOT IN (SELECT id FROM highlights ORDER BY id DESC LIMIT 300)")
        return {"id": cur.lastrowid, "photo": ctype == "image/jpeg"}


def list_highlights(pid=None):
    with db() as con:
        q = "SELECT h.id, h.created, h.player_id, h.kind, h.score, h.darts, h.ctype, p.name FROM highlights h LEFT JOIN players p ON p.id = h.player_id"
        rows = con.execute(q + (" WHERE h.player_id = ?" if pid else "") + " ORDER BY h.id DESC LIMIT 120", (pid,) if pid else ())
        return [dict(r, darts=json.loads(r["darts"] or "[]"), photo=r["ctype"] == "image/jpeg") for r in rows]


def get_highlight(hid):
    with db() as con:
        r = con.execute("SELECT image, ctype FROM highlights WHERE id = ?", (hid,)).fetchone()
        return (r["image"], r["ctype"] or "image/jpeg") if r and r["image"] else (None, None)


def delete_highlight(hid):
    with _db_lock, db() as con:
        con.execute("DELETE FROM highlights WHERE id = ?", (hid,))


# ---------------------------------------------------------------- Sicherungen
BACKUP_DIR = os.path.join(BASE, "sicherungen")
BACKUP_KEEP = 30


def make_backup(tag=""):
    """Kopie der Datenbank (sicher auch waehrend des Betriebs). Die letzten 30 bleiben."""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    name = time.strftime("dartrunde-%Y-%m-%d_%H-%M") + (f"-{tag}" if tag else "") + ".db"
    dst = os.path.join(BACKUP_DIR, name)
    with _db_lock:
        src = sqlite3.connect(DB_PATH)
        out = sqlite3.connect(dst)
        try:
            src.backup(out)
        finally:
            out.close()
            src.close()
    files = sorted((f for f in os.listdir(BACKUP_DIR) if f.endswith(".db")), key=lambda f: os.path.getmtime(os.path.join(BACKUP_DIR, f)))
    for old in files[:-BACKUP_KEEP]:
        try:
            os.remove(os.path.join(BACKUP_DIR, old))
        except OSError:
            pass
    return {"name": name}


def list_backups():
    if not os.path.isdir(BACKUP_DIR):
        return []
    out = []
    for f in os.listdir(BACKUP_DIR):
        if f.endswith(".db"):
            st = os.stat(os.path.join(BACKUP_DIR, f))
            out.append({"name": f, "size": st.st_size, "time": st.st_mtime})
    return sorted(out, key=lambda x: x["time"], reverse=True)


def backup_loop():
    """Einmal am Tag automatisch sichern (und gleich beim Start, wenn die letzte Sicherung alt ist)."""
    time.sleep(20)
    while True:
        try:
            last = list_backups()
            if not last or time.time() - last[0]["time"] > 20 * 3600:
                make_backup()
        except Exception as e:
            print("Sicherung:", repr(e))
        time.sleep(3600)


def delete_game(gid):
    with _db_lock, db() as con:
        con.execute("DELETE FROM games WHERE id = ?", (gid,))
        # schon an den Konten-Dienst gemeldet? Dann dort beim naechsten Melden auch entfernen
        if con.execute("SELECT 1 FROM konto_hoch WHERE game_id = ?", (gid,)).fetchone():
            con.execute("INSERT OR IGNORE INTO konto_weg(game_id) VALUES(?)", (gid,))
            con.execute("DELETE FROM konto_hoch WHERE game_id = ?", (gid,))


def player_stats(pid=None):
    """Statistiken je Spieler. Average = Punkte pro 3 Darts."""
    with db() as con:
        where = "WHERE p.archived = 0" if pid is None else "WHERE p.id = ?"
        args = () if pid is None else (pid,)
        players = [dict(r) for r in con.execute(f"SELECT p.id, p.name FROM players p {where} ORDER BY p.name COLLATE NOCASE", args)]
        kopien = _online_kopien(con) if pid is None else set()
        out = []
        for p in players:
            if p["id"] in kopien:   # Online-Kopie: Zahlen aus dem Konto oder gar nicht
                z = (online_profil_still(p["id"]) or {}).get("s") if online_konto_von(p["id"]) else None
                if z:
                    out.append({"id": p["id"], "name": p["name"], "online": True, "games": z.get("spiele") or 0,
                                "wins": z.get("siege") or 0, "legs_won": z.get("legs") or 0, "best_leg": z.get("best_leg"),
                                "average": z.get("average") or 0, "first9": z.get("first9") or 0, "darts": 1,
                                "s180": z.get("s180") or 0, "s140": z.get("s140") or 0, "s100": z.get("s100") or 0,
                                "high_finish": z.get("high_finish") or 0, "high_score": z.get("high_score") or 0,
                                "checkouts": 0, "dbl_attempts": 1 if z.get("checkout_rate") else 0,
                                "checkout_rate": z.get("checkout_rate") or 0})
                continue
            t = con.execute(
                """SELECT COALESCE(SUM(CASE WHEN bust=1 THEN 0 ELSE score END),0) AS pts,
                          COALESCE(SUM(darts),0) AS darts,
                          COUNT(*) AS turns,
                          COALESCE(SUM(CASE WHEN score=180 AND bust=0 THEN 1 ELSE 0 END),0) AS s180,
                          COALESCE(SUM(CASE WHEN score>=140 AND score<180 AND bust=0 THEN 1 ELSE 0 END),0) AS s140,
                          COALESCE(SUM(CASE WHEN score>=100 AND score<140 AND bust=0 THEN 1 ELSE 0 END),0) AS s100,
                          COALESCE(MAX(CASE WHEN checkout=1 THEN score END),0) AS high_finish,
                          COALESCE(MAX(CASE WHEN bust=0 THEN score END),0) AS high_score,
                          COALESCE(SUM(checkout),0) AS checkouts,
                          COALESCE(SUM(double_attempts),0) AS dbl_attempts
                   FROM turns WHERE player_id = ?""",
                (p["id"],),
            ).fetchone()
            f9 = con.execute(
                """SELECT COALESCE(SUM(CASE WHEN bust=1 THEN 0 ELSE score END),0) AS pts,
                          COALESCE(SUM(darts),0) AS darts
                   FROM turns WHERE player_id = ? AND turn_no <= 3""",
                (p["id"],),
            ).fetchone()
            g = con.execute(
                """SELECT COUNT(*) AS games,
                          COALESCE(SUM(CASE WHEN g.winner_id = ? OR (gp.team IS NOT NULL AND gp.team = g.winner_team) THEN 1 ELSE 0 END),0) AS wins
                   FROM game_players gp JOIN games g ON g.id = gp.game_id WHERE gp.player_id = ?""",
                (p["id"], p["id"]),
            ).fetchone()
            legs = con.execute(
                "SELECT COUNT(*) AS legs_won, MIN(darts) AS best_leg FROM legs WHERE winner_id = ?",
                (p["id"],),
            ).fetchone()
            darts = t["darts"]
            out.append({
                "id": p["id"],
                "name": p["name"],
                "games": g["games"],
                "wins": g["wins"],
                "legs_won": legs["legs_won"],
                "best_leg": legs["best_leg"],
                "average": round(t["pts"] / darts * 3, 2) if darts else 0,
                "first9": round(f9["pts"] / f9["darts"] * 3, 2) if f9["darts"] else 0,
                "darts": darts,
                "s180": t["s180"],
                "s140": t["s140"],
                "s100": t["s100"],
                "high_finish": t["high_finish"],
                "high_score": t["high_score"],
                "checkouts": t["checkouts"],
                "dbl_attempts": t["dbl_attempts"],
                "checkout_rate": round(t["checkouts"] / t["dbl_attempts"] * 100, 1) if t["dbl_attempts"] else 0,
            })
        return out
