"""Teil von server.py: Konto-Verweis fuer Spieler vom anderen Board im Online-Spiel.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren.

Die eigenen Spieler mit Konto bekommen im Online-Spiel einen Ausweis vom Konten-Dienst mit. Das andere Board legt ihn
dort vor und merkt sich nur, welches Konto hinter seiner Online-Kopie steckt ("online_konto": Spieler-Id -> Konto).
Das ist keine Verknuepfung: darueber wird nichts hochgeladen und kein Bild ins Konto geschrieben. Es dient nur dazu,
das Profil aus dem Konto zu zeigen (was der Spieler freigibt) und eine Freundschaftsanfrage zu schicken."""

OK_AUSWEIS = {"t": 0, "aus": {}, "laeuft": False}   # eigene Ausweise (Konto -> Ausweis), etwa einmal am Tag neu
OK_GEPRUEFT = set()                                   # Ausweise vom anderen Board, die schon geprueft wurden
OK_PROFIL = {}                                        # Spieler-Id -> (Zeit, Antwort vom Konten-Dienst)
OK_PROFIL_S = 3600


def _ausweise_holen():
    try:
        with db() as con:
            kids = [r[0] for r in con.execute("SELECT konto FROM players WHERE konto IS NOT NULL AND konto_gast IS NULL AND archived = 0")]
        if kids:
            OK_AUSWEIS["aus"] = (_konto_post("ausweise", {"kids": kids}) or {}).get("ausweise") or {}
        OK_AUSWEIS["t"] = time.time()
    except Exception:
        OK_AUSWEIS["t"] = time.time() - 23 * 3600   # Konten-Dienst nicht da: in einer Stunde nochmal
    finally:
        OK_AUSWEIS["laeuft"] = False


def online_ausweis(pid):
    """Ausweis fuer einen eigenen Spieler (oder None). Holt im Hintergrund neue, ohne das Online-Spiel aufzuhalten."""
    if time.time() - OK_AUSWEIS["t"] > 24 * 3600 and not OK_AUSWEIS["laeuft"]:
        OK_AUSWEIS["laeuft"] = True
        threading.Thread(target=_ausweise_holen, daemon=True).start()
    with db() as con:
        r = con.execute("SELECT konto FROM players WHERE id = ? AND konto_gast IS NULL", (pid,)).fetchone()
    return OK_AUSWEIS["aus"].get(r["konto"]) if r and r["konto"] else None


def _ausweis_pruefen(pid, aus):
    try:
        r = _konto_post("online-pruefen", {"aus": aus}) or {}
    except Exception:
        OK_GEPRUEFT.discard(aus)   # spaeter nochmal
        return
    if r.get("kid"):
        m = dict(get_settings().get("online_konto") or {})
        if m.get(str(pid)) != r["kid"]:
            m[str(pid)] = r["kid"]
            save_settings({"online_konto": m})
            OK_PROFIL.pop(pid, None)


def online_ausweis_erhalten(pid, aus):
    """Ausweis eines Spielers vom anderen Board: einmal beim Konten-Dienst pruefen lassen (im Hintergrund)."""
    aus = str(aus or "")[:64]
    if not aus or aus in OK_GEPRUEFT:
        return
    OK_GEPRUEFT.add(aus)
    threading.Thread(target=_ausweis_pruefen, args=(pid, aus), daemon=True).start()


def online_konto_von(pid):
    return (get_settings().get("online_konto") or {}).get(str(pid))


def _besitzer_konto():
    with db() as con:
        for r in con.execute("SELECT konto FROM players WHERE konto IS NOT NULL AND konto_gast IS NULL AND archived = 0"):
            if konto_rechte(r[0])["besitzer"]:
                return r[0]
    return None


def online_profil(pid, fuer=None, frisch=False):
    """Profil aus dem Konto fuer eine Online-Kopie, so wie 'fuer' (Konto am Board, sonst der Besitzer) es sehen darf."""
    kid = online_konto_von(pid)
    if not kid:
        raise ValueError("Zu diesem Spieler gibt es kein Konto.")
    fuer = fuer or _besitzer_konto()
    alt = OK_PROFIL.get(pid)
    if alt and alt[1] == fuer and not frisch and time.time() - alt[0] < OK_PROFIL_S:
        r = alt[2]
    else:
        r = _konto_post("online-profil", {"kid": kid, "fuer": fuer or ""}) or {}
        if r.get("bild"):   # Freunde: das Bild aus dem Konto ist das aktuelle
            try:
                neu = base64.b64decode(r["bild"])
                if neu != get_photo(pid):
                    set_photo(pid, "data:image/jpeg;base64," + r["bild"])
            except (ValueError, TypeError):
                pass
        r = {k: v for k, v in r.items() if k not in ("bild", "ok")}
        OK_PROFIL[pid] = (time.time(), fuer, r)
    return dict(r, pid=pid, konto_da=bool(fuer))


def online_profil_still(pid):
    """Fuer Listen: nur was schon da ist, sonst im Hintergrund holen (die Liste wartet nicht auf den Konten-Dienst)."""
    alt = OK_PROFIL.get(pid)
    if not alt or time.time() - alt[0] > OK_PROFIL_S:
        def holen():
            try:
                online_profil(pid, frisch=True)
            except Exception:
                pass
        threading.Thread(target=holen, daemon=True).start()
        alt = OK_PROFIL.get(pid) or alt
    return alt[2] if alt else None


def online_anfrage(pid, fuer):
    kid = online_konto_von(pid)
    if not kid:
        raise ValueError("Zu diesem Spieler gibt es kein Konto.")
    if not fuer:
        raise ValueError("Für eine Freundschaftsanfrage brauchst du ein Konto an diesem Board.")
    r = _konto_post("online-anfrage", {"kid": kid, "fuer": fuer}) or {}
    OK_PROFIL.pop(pid, None)
    return {"stand": r.get("stand") or "angefragt"}
