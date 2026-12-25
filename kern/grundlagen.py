"""Teil von server.py: Pfade, Standard-Einstellungen, Datenbank.

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


STATIC = os.path.join(BASE, "static")
DB_PATH = os.path.join(BASE, "dartrunde.db")
PORT = int(os.environ.get("DARTRUNDE_PORT", "8420"))

DEFAULT_SETTINGS = {
    "wled_enabled": False,
    "wled_ip": "",
    "wled_preset_180": 1,
    "wled_preset_checkout": 2,
    "wled_preset_bust": 3,
    "wled_preset_idle": 4,
    "wled_preset_start": 5,
    "wled_preset_ton": 0,
    "wled_preset_ton40": 0,
    "wled_preset_bull": 0,
    "wled_preset_highfinish": 0,
    "wled_preset_matchwin": 0,
    "wled_revert_seconds": 6,
    "wiz_enabled": False,       # Ring ist eine WiZ-Lampe (statt WLED), wird selbst gesucht
    "wiz_ip": "",
    "wiz_ev_start": False, "wiz_ev_180": True, "wiz_ev_ton40": True, "wiz_ev_ton": False, "wiz_ev_bull": True,
    "wiz_ev_checkout": True, "wiz_ev_highfinish": True, "wiz_ev_matchwin": True, "wiz_ev_bust": True,
    "sound_enabled": True,
    "effects_enabled": True,
    "caller_enabled": True,
    "tv_inset": 0,
    "tv_zoom": 100,
    "leg_next_seconds": 35,     # nach gewonnenem Leg startet das naechste von selbst (0 = aus)
    "camera_enabled": True,     # schaltet sich ab, wenn keine Kamera da ist (App laeuft dann per Hand)
    "camera_auto": True,        # Kameras selbst suchen: die mit Dartboard im Bild
    "camera_indices": [0, 1, 2],
    "camera_tips": {},
    "wled_auto": True,          # WLED-Controller selbst im Heimnetz suchen
    "wled_mapped": False,       # Presets wurden schon einmal automatisch zugeordnet
    "remote_enabled": True,     # Handy-Fernbedienung im Heimnetz
    "remote_pin": "",           # 4-stellige PIN, wird beim ersten Start erzeugt
    "remote_tokens": [],        # angemeldete Handys (bleiben nach Neustart angemeldet)
    "remote_pair": "",          # Code im QR-Code auf dem TV: scannen = verbunden, ohne PIN
    "konto_tokens": {},         # Handys, die mit Dartrunde-Konto angemeldet sind (sonst nach dem Bestaetigen gleich wieder weg)
    "konto_rechte": {},         # Rechte fest eingetragener Konten, je Konto-Kennung
    "mitspieler_code": "",      # QR-Code auf der Startseite: Handy darf 12 Stunden mitspielen, ohne Konto
    "mitspieler_tokens": {},    # angemeldete Mitspieler-Handys: {token: {pid, t}}
    "linie_code": "",           # QR-Code fuers Tablet an der Wurflinie (Optionen > Handy)
    "linie_tokens": {},         # gekoppelte Tablets an der Linie: {token: {t}}; duerfen alles wie das Besitzer-Handy
    "groups": [],               # feste Gruppen, z. B. {"name": "Saunagruppe", "ids": [1, 2, 3]}
    "caller_voice_name": "",    # Sprecher (Edge-Stimme), leer = beste deutsche Stimme automatisch
    "voice_engine": "florian",  # "florian" (Microsoft, Standard) | "elevenlabs" (eigene Stimme, Ansagen einmal als Dateien)
    "eleven_voice_id": "",      # ElevenLabs: ID der gewaehlten Stimme (der Schluessel liegt nur in elevenlabs-schluessel.txt)
    "eleven_voice_label": "",   # ElevenLabs: Name der Stimme, nur zur Anzeige
    "eleven_voice_ids": [],     # ElevenLabs: weitere Stimmen, die im Hintergrund mit vorbereitet werden (z. B. Frau + Mann)
    "eleven_model": "v2",       # ElevenLabs-Modell: "v2" (eleven_multilingual_v2) oder "v3" (eleven_v3, versteht Stimmungs-Tags)
    "eleven_all_ok": False,     # ElevenLabs: Proben freigegeben, jetzt alle Ansagen erzeugen
    "eleven_voice_male": "",    # ElevenLabs: Stimme fuer Spielerinnen (Mann spricht)
    "eleven_voice_female": "",  # ElevenLabs: Stimme fuer Spieler (Frau spricht)
    "player_voice": {},         # Spieler-ID -> "m" | "w": wer ihn ansagt (leer = Gegengeschlecht)
    "hart_spieler": [],         # Namen, die unter 15 Punkten harte Sprueche bekommen (nur in lokal.json eintragen)
    "hart_sprueche": [],        # eigene harte Sprueche dazu (nur in lokal.json, leer = allgemeine)
    "dartsets": ["Neon-Gelb", "Schwarz-Orange", "Regenbogen", "Gold"],  # Pfeil-Sets im Club
    "player_dartsets": {},      # Spieler-ID -> Set-Name oder "gemischt"
    "pfeile_gemischt_2026": False,
    "pfeile_auto_neu_2026": False,  # einmal die Automatik mit den neuen Regeln (6 Wuerfe, eindeutig) eingeschaltet  # einmal alle Spieler auf "gemischt" gestellt (Pfeilfarbe nur noch, wenn man ein Set waehlt)
    "player_set_listen": {},    # Spieler-ID -> seine Sets (Meine Pfeile zeigt nur diese, weitere ueber "Set hinzufuegen")
    "konto_pfeile": {},         # Konto -> {"ver": Stand vom Server, "h": Pruefsumme} (Abgleich von Meine Pfeile)
    "konto_profil": {},         # Konto -> {"ver", "h"}: Abgleich von Spitzname, Geschlecht und Ansage-Stimme
    "player_set_daten": {},     # Spieler-ID -> {Set-Name: Daten der Pfeile} (gewicht, marke, material, form, schaft, flight,
                                # notiz). Nur fuer diesen Spieler, wird nie mit anderen abgeglichen.
    # Home Assistant: nach "Feierabend" schaltet HA die Stecker aus, sobald der PC wirklich aus ist (leer = aus)
    "ha_webhook_feierabend": "",  # echte Adressen in lokal.json eintragen
    "ha_webhook_abbrechen": "",
    "ha_webhook_spielabend": "",  # Knopf "Licht an" auf der Startseite: HA macht an, was zum Spielabend gehoert (leer = aus)
    "ruhe_minutes": 20,         # Ruhemodus mit Highlight-Diashow nach so vielen Minuten ohne Wurf (0 = aus)
    "touch_keyboard": False,    # eigene Bildschirmtastatur der App (Touch ohne echte Tastatur, z. B. Linux-Kiosk)
    "spitze_stichprobe": False, # ab und zu nach einem Wurf fragen: "Tipp auf die Spitze" (echte Lernbeispiele)
    "ruhe_led_bri": 25,         # Helligkeit des LED-Bands im Ruhemodus (Segment 0, das Board-Licht bleibt an)
    "ring_strength": 30,
    "ziel_licht": True,         # Finish-Licht: Zielfelder des Checkout-Wegs am Ring farbig (nur wenn eingerichtet)
    "ziel_hell": 85,            # Helligkeit der Zielfarben in Prozent
    "ziel_dyn": True,           # Finish-Licht folgt nach jedem Pfeil dem neuen Weg (aus = fest fuer die ganze Runde)
    "ziel_pro_spieler": True,   # Finish-Licht erst ab dem Rest, von dem der Spieler schon mal gecheckt hat (sein hoechstes Finish)
    "ziel_ab": 40,              # ... bis zu diesem Rest leuchtet es fuer alle (auch Neue und Gaeste ohne Finish)
    "ziel_led_map": {},         # Einrichtung: {"n": LEDs im Ring, "dir": 1/-1, "pts": [[Winkel, LED], ...]} (Winkel ab Mitte der 20, im Uhrzeigersinn)        # wie stark der Farbton ist (Prozent), der Rest bleibt warmweiss
    "matchdart_mode": "matchdart",  # Herzschlag am Ring + TV: "aus" | "matchdart" | "finish"
    "player_nicks": {},         # Spieler-ID -> Spitzname fuer den Caller
    "player_gender": {},        # Spieler-ID -> "m" | "w" (welches Finish-Video laeuft)
    "board_style": "klassisch",  # Aussehen der Dartscheibe auf dem TV (siehe BOARD_STYLES in app.html)
    "kamera_live": True,         # Ansicht "Kamera": die Kameras live neben dem Board
    "kamera_marks": "gelb",      # Ansicht "Kamera": Markierung der Pfeile, "gelb" oder "normal"
    "kamera_pfeile": True,       # Ansicht "Kamera": gelernte Pfeile (Meine Pfeile) auf dem Board zeigen
    "pfeile_auto": True,         # Meine Pfeile: Sets selbst erkennen, wechseln und neue anlegen
    "board_colors": {},          # eigene Farben: {"dark", "light", "red", "green", "face", "stars"}
    "board_photo_t": 0,          # Zeitpunkt des letzten Fotos der eigenen Scheibe (0 = keins)
    "board_colors_real": {},     # Farben, die aus dem Foto der eigenen Scheibe abgelesen wurden (gezeichnete Fassung)
    # Online-Spiel (Dartrunde gegen Dartrunde, ohne fremden Dienst)
    "online_role": "",          # "host" | "guest" | "" (wird nach Neustart wieder aufgenommen)
    "online_name": "",          # so heisst dieses Board bei den anderen (leer = Dartrunde)
    "online_addr": "",          # feste Adresse fuer die Einladung, z. B. MyFRITZ (leer = aktuelle IP)
    "online_port": 8423,        # Port, den die FritzBox an den Dart-PC weiterleitet
    "online_relay": "",   # Vermittler (Ende-zu-Ende verschluesselt), leer = nur direkt mit Portfreigabe
    "lern_upload": False,       # Lerndaten automatisch an die Sammelstelle (verschluesselt, nur mit Zustimmung)
    "lern_sammel": "",   # Sammelstelle fuer Lerndaten
    "konten_getrennt": 0,   # Zeitpunkt, an dem der Dartrunde-Server dieses Board in der Verwaltung getrennt hat (0 = verbunden)
    "online_key": "",           # geheimer Schluessel, steckt im Einladungscode
    "online_site": "",          # Kennung dieses Boards
    "online_invite": "",        # Gast: Einladung des Gastgebers
    "online_players": [],       # eigene Spieler fuers Online-Spiel
    "online_map": {},           # Spieler vom anderen Board -> Konto hier
    "online_konto": {},         # Online-Kopie -> ihr Konto (nur Profil/Freundschaftsanfrage, kern/online_konto.py)
    # Musik ueber Home Assistant (z. B. JBL Link 500 per Google Cast). Der Zugangsschluessel liegt in ha-schluessel.txt.
    "musik_ha_url": "",         # leer = aus ha_webhook_feierabend ableiten
    "musik_player": "",         # media_player.… in Home Assistant
    "musik_sender": [],         # Lieblingssender [{name, url, bild}]
    # Musik leiser, solange der Ansager spricht (nur Linux mit pactl, z. B. Bluetooth-Box + Spotify-Connect auf dem Dart-PC)
    "box_ducken": False,        # an: Spotify-Stream waehrend der Ansagen absenken
    "box_ducken_pegel": 70,     # so viel Prozent der eingestellten Lautstaerke bleiben waehrend der Ansage
}

# Private Einstellungen (z. B. Home-Assistant-Webhooks) liegen in lokal.json neben server.py.
# Die Datei gehoert nicht ins Git-Repository (siehe .gitignore, Vorlage: lokal.beispiel.json).
try:
    with open(os.path.join(BASE, "lokal.json"), encoding="utf-8") as _f:
        DEFAULT_SETTINGS.update({k: v for k, v in json.load(_f).items() if k in DEFAULT_SETTINGS})
except (OSError, ValueError):
    pass

_db_lock = threading.Lock()

PAGE_HEAD = (
    b'<!doctype html><html lang="de"><head><meta charset="utf-8">'
    b'<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
    b'<style>[hidden]{display:none!important}body{margin:0}</style></head><body>'
)


def db():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


def init_db():
    with db() as con:
        con.executescript(
            """
            CREATE TABLE IF NOT EXISTS players (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                created REAL NOT NULL,
                archived INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS games (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started REAL, ended REAL,
                settings TEXT NOT NULL,
                winner_id INTEGER
            );
            CREATE TABLE IF NOT EXISTS game_players (
                game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
                player_id INTEGER NOT NULL REFERENCES players(id),
                position INTEGER NOT NULL,
                legs_won INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS turns (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
                leg INTEGER NOT NULL,
                player_id INTEGER NOT NULL REFERENCES players(id),
                turn_no INTEGER NOT NULL,
                remaining_before INTEGER NOT NULL,
                score INTEGER NOT NULL,
                darts INTEGER NOT NULL,
                bust INTEGER NOT NULL DEFAULT 0,
                checkout INTEGER NOT NULL DEFAULT 0,
                double_attempts INTEGER NOT NULL DEFAULT 0,
                dart_list TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS legs (
                game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
                leg INTEGER NOT NULL,
                winner_id INTEGER NOT NULL,
                darts INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY, value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS highlights (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created REAL NOT NULL,
                player_id INTEGER,
                kind TEXT NOT NULL,
                score INTEGER,
                darts TEXT,
                image BLOB
            );
            CREATE TABLE IF NOT EXISTS extra_games (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started REAL, ended REAL,
                kind TEXT NOT NULL,
                data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS konto_hoch (
                game_id INTEGER NOT NULL, kid TEXT NOT NULL, PRIMARY KEY (game_id, kid)
            );
            CREATE TABLE IF NOT EXISTS konto_weg (
                game_id INTEGER PRIMARY KEY
            );
            CREATE TABLE IF NOT EXISTS badges (
                player_id INTEGER NOT NULL,
                badge TEXT NOT NULL,
                first REAL NOT NULL,
                last REAL NOT NULL,
                count INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY (player_id, badge)
            );
            """
        )
        # Spalten, die spaeter dazugekommen sind (alte Datenbanken nachruesten)
        cols = {r[1] for r in con.execute("PRAGMA table_info(players)")}
        if "photo" not in cols:
            con.execute("ALTER TABLE players ADD COLUMN photo BLOB")
        if "photo_ver" not in cols:
            con.execute("ALTER TABLE players ADD COLUMN photo_ver INTEGER NOT NULL DEFAULT 0")
        if "konto" not in cols:   # Dartrunde-Konto (Passkey, beim Dartrunde-Server), siehe konten_qr
            con.execute("ALTER TABLE players ADD COLUMN konto TEXT")
            con.execute("ALTER TABLE players ADD COLUMN konto_gast REAL")
        if "konto_foto" not in cols:   # Version des Profilbilds aus dem Konto, das hier zuletzt uebernommen wurde
            con.execute("ALTER TABLE players ADD COLUMN konto_foto INTEGER NOT NULL DEFAULT 0")
        if "v" not in {r[1] for r in con.execute("PRAGMA table_info(konto_hoch)")}:   # 2 = mit Wurfdaten (Heatmap)
            con.execute("ALTER TABLE konto_hoch ADD COLUMN v INTEGER NOT NULL DEFAULT 1")
        con.execute("CREATE TABLE IF NOT EXISTS konto_abz (kid TEXT PRIMARY KEY, daten TEXT NOT NULL, gesendet INTEGER NOT NULL DEFAULT 0)")
        if "konto_foto_neu" not in cols:   # 1 = Bild hier am Board geaendert, muss noch ins Konto
            con.execute("ALTER TABLE players ADD COLUMN konto_foto_neu INTEGER NOT NULL DEFAULT 0")
        if "team" not in {r[1] for r in con.execute("PRAGMA table_info(game_players)")}:
            con.execute("ALTER TABLE game_players ADD COLUMN team INTEGER")
        if "winner_team" not in {r[1] for r in con.execute("PRAGMA table_info(games)")}:
            con.execute("ALTER TABLE games ADD COLUMN winner_team INTEGER")
        if "dartset" not in {r[1] for r in con.execute("PRAGMA table_info(turns)")}:   # mit welchem Pfeil-Set (Statistik je Set)
            con.execute("ALTER TABLE turns ADD COLUMN dartset TEXT")
        if "ctype" not in {r[1] for r in con.execute("PRAGMA table_info(highlights)")}:
            con.execute("ALTER TABLE highlights ADD COLUMN ctype TEXT")
