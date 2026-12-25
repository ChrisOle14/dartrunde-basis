"""Teil von server.py: App-Fenster minimieren, Florian als Dateien (Ansagen).

Laeuft im Namensraum von server.py (server.py laedt die Teile in kern/ der Reihe nach), deshalb ohne eigene
Imports: alle Namen aus server.py und den Teilen davor sind da. Nicht einzeln importieren."""


# ---------------------------------------------------------------- HTTP
def minimize_window():
    """Das Edge-Vollbildfenster der App in die Taskleiste schicken (Desktop wird frei).
    Beim Zurueckholen ueber die Taskleiste ist es wieder im Vollbild."""
    if os.name != "nt":
        # Linux: mit xdotool (falls installiert) das Kiosk-Fenster minimieren
        if not shutil.which("xdotool"):
            return {"ok": False, "error": "Unter Linux braucht das xdotool"}
        n = 0
        for name in ("Dartrunde", "Dartrunde"):
            try:
                r = subprocess.run(["xdotool", "search", "--onlyvisible", "--name", name], capture_output=True, text=True, timeout=5)
                for wid in r.stdout.split():
                    subprocess.run(["xdotool", "windowminimize", wid], timeout=5)
                    n += 1
            except Exception:
                pass
        return {"ok": n > 0, "windows": n}
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.windll.user32
    found = []

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def cb(hwnd, _):
        if user32.IsWindowVisible(hwnd):
            n = user32.GetWindowTextLengthW(hwnd)
            if n:
                buf = ctypes.create_unicode_buffer(n + 1)
                user32.GetWindowTextW(hwnd, buf, n + 1)
                if "Dartrunde" in buf.value or "Dartrunde" in buf.value:
                    found.append(hwnd)
        return True

    user32.EnumWindows(cb, 0)
    for h in found:
        user32.ShowWindowAsync(h, 6)  # SW_MINIMIZE
    return {"ok": bool(found), "windows": len(found)}


# ------------------------------------------------------------ Florian als Dateien (spricht auch ohne Internet)
# Jede Ansage wird einmal mit Florian (Microsoft, mehrsprachig) erzeugt und als MP3 in stimme/ gespeichert.
# Danach spielt der TV nur noch die Datei ab. Internet braucht es nur fuer neue Saetze (z. B. neuer Spieler).
VOICE_DIR = os.path.join(BASE, "stimme")
VOICE_NAME = "de-DE-FlorianMultilingualNeural"
VOICE = {"queue": [], "queued": set(), "lock": threading.Lock(), "ev": threading.Event(), "pip": threading.Lock(),
         "next_pip": 0.0, "err": "", "made": 0, "fails": 0}


ELEVEN_KEY_FILE = os.path.join(BASE, "elevenlabs-schluessel.txt")  # nur auf dem Dart-PC, nie im Chat oder auf GitHub
ELEVEN_MODEL = "eleven_multilingual_v2"
ELEVEN_MODELS = {"v2": "eleven_multilingual_v2", "v3": "eleven_v3", "v4": "eleven_v4"}
_ELEVEN_M = {"t": 0, "m": ELEVEN_MODEL}
# Stimmung pro Satz: normal ruhig, frech fuer Sprueche, elan fuer 180, Game shot, Busted ...
# v2: ueber stability/style. v3: zusaetzlich Regie-Tags vor dem Text.
ELEVEN_STYLES = {
    "normal": {"stability": 0.55, "style": 0.15, "tag": ""},
    "frech": {"stability": 0.4, "style": 0.5, "tag": "[cheeky] "},
    "elan": {"stability": 0.4, "style": 0.7, "tag": "[excited] "},
    # Elimination-Sprueche: frech und asozial, haemisch. Nur Gefuehls-Tags, die Stimme bleibt dieselbe.
    "asozial": {"stability": 0.3, "style": 0.85, "tag": "[mocking] [sarcastic] "},
    # 180 wie im Stadion: lang gezogen, laut, voller Emotion. Keine Rollen-Tags, die die Stimme selbst veraendern (immer dieselbe Person).
    "stadion": {"stability": 0.35, "style": 0.8, "tag": "[excited] [shouting] "},
}


def eleven_model():
    """Gewaehltes ElevenLabs-Modell (kurz zwischengespeichert, voice_path wird sehr oft gerufen)."""
    if time.time() - _ELEVEN_M["t"] > 5:
        try:
            _ELEVEN_M["m"] = ELEVEN_MODELS.get(str(get_settings().get("eleven_model") or "v2"), ELEVEN_MODEL)
        except Exception:
            pass
        _ELEVEN_M["t"] = time.time()
    return _ELEVEN_M["m"]


def _lang_style(lang):
    """"de", "en", "de-frech", "en-elan" -> ("de"|"en", "normal"|"frech"|"elan")"""
    base, _, st = str(lang or "de").partition("-")
    return ("en" if base == "en" else "de"), (st if st in ELEVEN_STYLES else "normal")


def voice_engine():
    """("florian", "") oder ("elevenlabs", voice_id). Bestimmt, welche Dateien gespielt und erzeugt werden."""
    try:
        s = get_settings()
    except Exception:
        return ("florian", "")
    if s.get("voice_engine") == "elevenlabs":
        return ("elevenlabs", str(s.get("eleven_voice_id") or "").strip())
    return ("florian", "")


def voice_path(text, rate, lang="de", eng=None):
    eng = eng or voice_engine()
    # Florian behaelt seine alten Dateinamen; jede ElevenLabs-Stimme hat eigene Dateien (Wechsel zurueck geht sofort)
    who = VOICE_NAME if eng[0] == "florian" else f"eleven:{eng[1]}:{eleven_model()}:s2"  # s2: gleichmaessige Stimme (20.11.)
    if eng[0] != "florian" and lang != "de":  # Englische Rufe und Stimmungen ("de-frech") haben eigene Dateien
        who += ":" + lang
    key = hashlib.md5(f"{who}|{float(rate):.2f}|{text}".encode("utf-8")).hexdigest()
    return os.path.join(VOICE_DIR, key + ".mp3")


def eleven_key():
    try:
        with open(ELEVEN_KEY_FILE, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def eleven_set_key(key):
    key = str(key or "").strip()
    if key and (len(key) > 200 or not all(c.isalnum() or c in "_-" for c in key)):
        return {"ok": False, "error": "Das sieht nicht wie ein ElevenLabs-Schlüssel aus."}
    if key:
        with open(ELEVEN_KEY_FILE, "w", encoding="utf-8") as f:
            f.write(key)
    else:
        try:
            os.remove(ELEVEN_KEY_FILE)
        except OSError:
            pass
    return {"ok": True, "has_key": bool(key)}


def _eleven_req(path, body=None, timeout=30):
    import urllib.request
    req = urllib.request.Request("https://api.elevenlabs.io" + path, method="POST" if body is not None else "GET",
                                 data=json.dumps(body).encode("utf-8") if body is not None else None,
                                 headers={"xi-api-key": eleven_key(), "Content-Type": "application/json", "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


_ELEVEN_REST = {"t": 0, "v": None}


def _eleven_rest():
    """Restliche ElevenLabs-Zeichen im Abo (2 Minuten zwischengespeichert), None wenn unbekannt."""
    if time.time() - _ELEVEN_REST["t"] < 120:
        return _ELEVEN_REST["v"]
    _ELEVEN_REST["t"] = time.time()
    try:
        d = json.loads(_eleven_req("/v1/user/subscription", timeout=10))
        _ELEVEN_REST["v"] = int(d.get("character_limit") or 0) - int(d.get("character_count") or 0)
    except Exception:
        _ELEVEN_REST["v"] = None
    return _ELEVEN_REST["v"]


def eleven_voices():
    """Stimmen im ElevenLabs-Konto (eigene, geklonte und aus der Bibliothek hinzugefuegte)."""
    k = eleven_key()
    if not k:
        return {"has_key": False, "voices": []}
    hint = "…" + k[-4:]  # nur die letzten 4 Zeichen, zum Wiedererkennen
    try:
        d = json.loads(_eleven_req("/v1/voices", timeout=15))
    except Exception as e:
        return {"has_key": True, "key_hint": hint, "voices": [], "error": _eleven_err(e)}
    out = []
    for v in d.get("voices") or []:
        lab = v.get("labels") or {}
        out.append({"id": v.get("voice_id"), "name": v.get("name") or "?", "category": v.get("category") or "",
                    "info": ", ".join(x for x in (lab.get("language"), lab.get("accent"), lab.get("gender"), lab.get("age")) if x)})
    return {"has_key": True, "key_hint": hint, "voices": out}


def voice_paket():
    """Fertige Ansagen aus dem Repository (stimme/paket.json): spielen ohne ElevenLabs-Abo und ohne Schluessel.
    Neue Saetze (z. B. eigene Spielernamen) gibt es damit nicht, dafuer kommt der Satz ohne Namen."""
    try:
        with open(os.path.join(VOICE_DIR, "paket.json"), encoding="utf-8") as f:
            d = json.load(f)
        vs = [v for v in d.get("voices") or [] if isinstance(v, dict) and v.get("id")]
        return {"model": str(d.get("model") or "v2"), "voices": vs} if vs else None
    except (OSError, ValueError):
        return None


def _eleven_err(e):
    code = getattr(e, "code", None)
    if code == 401:
        return "Schlüssel abgelehnt (falsch oder ohne Rechte für Sprache)."
    if code in (402, 429):
        return "Kontingent bei ElevenLabs aufgebraucht oder zu viele Anfragen."
    if code == 404:
        return "Stimme nicht im Konto gefunden."
    return ("ElevenLabs: " + str(e))[:200]


def _eleven_make(text, rate, vid, tmp, lang="de"):
    speed = max(0.7, min(1.2, float(rate)))  # mehr erlaubt ElevenLabs nicht
    base, style = _lang_style(lang)
    st = ELEVEN_STYLES[style]
    model = eleven_model()
    if model in ("eleven_v3", "eleven_v4"):  # v3/v4: Stimmung ueber Tags, stability nur 0 / 0.5 / 1
        body = {"text": st["tag"] + text, "model_id": model, "language_code": base,
                "voice_settings": {"stability": 0.5, "similarity_boost": 0.9, "use_speaker_boost": True}}  # 0.5: Gefuehl, aber immer dieselbe Stimme
    else:
        body = {"text": text, "model_id": model, "language_code": base,
                "voice_settings": {"stability": st["stability"], "similarity_boost": 0.8, "style": st["style"], "use_speaker_boost": True, "speed": speed}}
    url = f"/v1/text-to-speech/{vid}?output_format=mp3_44100_128"
    try:
        data = _eleven_req(url, body)
    except Exception as e:
        if getattr(e, "code", None) in (400, 422):  # Modell kennt ein Feld nicht: schlichter nochmal
            body.pop("language_code", None)
            body["voice_settings"] = {k: v for k, v in body["voice_settings"].items() if k in ("stability", "similarity_boost")}
            data = _eleven_req(url, body)
        else:
            raise
    with open(tmp, "wb") as f:
        f.write(data)


# Soundeffekte von ElevenLabs: einmal erzeugt, dann aus stimme\ gespielt.
# Ohne Schluessel oder bei Fehler spielt die App ihren eingebauten Ersatzklang.
SFX = {
    "bust": {"v": 1, "sec": 4.0, "text": "Cinematic slow-motion failure sting: time slows down with a deep whoosh, then one massive low bass impact, "
             "followed by a dark ominous synth swell that fades out with a long reverb tail. Video game death screen sound, no voice, no music melody."},
    "crowd": {"v": 1, "sec": 5.0, "text": "Huge darts arena crowd erupting in loud cheering and roaring after a perfect throw, thousands of fans screaming, "
              "clapping and whistling in a big indoor hall, no music, no announcer."},
}
SFX_STATE = {"lock": threading.Lock(), "next": {}}


def sfx_file(k):
    """Pfad zur MP3 des Effekts, erzeugt sie beim ersten Mal (braucht den ElevenLabs-Schluessel). Sonst None."""
    d = SFX.get(k)
    if not d:
        return None
    p = os.path.join(VOICE_DIR, f"sfx-{k}-v{d['v']}.mp3")
    if os.path.exists(p) and os.path.getsize(p) > 500:
        return p
    if not eleven_key() or time.time() < SFX_STATE["next"].get(k, 0):
        return None
    with SFX_STATE["lock"]:
        if os.path.exists(p) and os.path.getsize(p) > 500:
            return p
        try:
            data = _eleven_req("/v1/sound-generation?output_format=mp3_44100_128",
                               {"text": d["text"], "duration_seconds": d["sec"], "prompt_influence": 0.6}, timeout=90)
            if len(data) < 500:
                raise ValueError("zu kurz")
            os.makedirs(VOICE_DIR, exist_ok=True)
            tmp = p + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, p)
            return p
        except Exception as e:
            SFX_STATE["next"][k] = time.time() + 1800  # nicht bei jedem Busted neu versuchen
            VOICE["err"] = "Soundeffekt: " + _eleven_err(e)
            return None


# Finish-Videos: eigene Clips im Ordner finish-videos neben server.py (nicht im Repository).
# Liegt dort ein Video, laeuft es in der Finish-Show statt Taenzerin und Feuerwerk.
# Name: "180..." bei 180, "match..." beim Matchgewinn, sonst Finish; "..._m" nur fuer Maenner, "..._w" nur fuer Frauen.
FINISH_DIR = os.path.join(BASE, "finish-videos")
FINISH_TYPES = {".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/mp4"}


def finish_videos():
    try:
        names = sorted(os.listdir(FINISH_DIR))
    except OSError:
        return []
    return [n for n in names if os.path.splitext(n)[1].lower() in FINISH_TYPES and os.path.getsize(os.path.join(FINISH_DIR, n)) > 1000]


def _voice_lib():
    """edge-tts laden, beim ersten Mal still nachinstallieren (braucht Internet)."""
    try:
        import edge_tts
        return edge_tts
    except ImportError:
        pass
    with VOICE["pip"]:
        try:
            import edge_tts
            return edge_tts
        except ImportError:
            pass
        if time.time() < VOICE["next_pip"]:
            return None
        VOICE["next_pip"] = time.time() + 600
        py = os.path.join(os.path.dirname(sys.executable), "python.exe")
        if not os.path.exists(py):
            py = sys.executable
        try:
            subprocess.run([py, "-m", "pip", "install", "--no-warn-script-location", "edge-tts"], capture_output=True,
                           timeout=600, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            import importlib
            importlib.invalidate_caches()
            import edge_tts
            return edge_tts
        except Exception as e:
            VOICE["err"] = "edge-tts: " + str(e)[:150]
            return None


def voice_make(text, rate=1.0, lang="de", tries=2, vid=None):
    """Pfad zur MP3 (aus dem Speicher oder frisch erzeugt) oder None. vid: andere ElevenLabs-Stimme vorbereiten."""
    eng = ("elevenlabs", vid) if vid else voice_engine()
    p = voice_path(text, rate, lang, eng)
    if os.path.exists(p) and os.path.getsize(p) > 500:
        return p
    if eng[0] == "elevenlabs":  # nie auf Florian ausweichen: ohne Datei bleibt es still
        if not eng[1] or not eleven_key():
            VOICE["err"] = "ElevenLabs: Schlüssel oder Stimme fehlt"
            return None
        os.makedirs(VOICE_DIR, exist_ok=True)
        tmp = f"{p}.{threading.get_ident()}.tmp"
        for attempt in range(tries):
            try:
                _eleven_make(text, rate, eng[1], tmp, lang)
                if os.path.getsize(tmp) < 500:
                    raise ValueError("leere Antwort")
                os.replace(tmp, p)
                VOICE["made"] += 1
                return p
            except Exception as e:
                VOICE["err"] = _eleven_err(e)
                VOICE["fails"] += 1
                try:
                    os.remove(tmp)
                except OSError:
                    pass
                if getattr(e, "code", None) in (401, 402, 404):
                    break  # bringt nichts, es nochmal zu versuchen
                if attempt + 1 < tries:
                    time.sleep(1.5)
        return None
    lib = _voice_lib()
    if not lib:
        return None
    import asyncio
    os.makedirs(VOICE_DIR, exist_ok=True)
    tmp = f"{p}.{threading.get_ident()}.tmp"
    pct = int(round((float(rate) - 1) * 100))
    for attempt in range(tries):  # Microsoft liefert ab und zu keinen Ton: kurz danach klappt es meist
        try:
            asyncio.run(asyncio.wait_for(lib.Communicate(text, VOICE_NAME, rate=f"{pct:+d}%").save(tmp), 20))
            if os.path.getsize(tmp) < 500:
                raise ValueError("leere Antwort")
            os.replace(tmp, p)
            VOICE["made"] += 1
            return p
        except Exception as e:
            VOICE["err"] = str(e)[:200]
            VOICE["fails"] += 1
            try:
                os.remove(tmp)
            except OSError:
                pass
            if attempt + 1 < tries:
                time.sleep(1.5)
    return None


def _voice_item(it):
    try:
        t, r = str(it[0]).strip(), float(it[1] if len(it) > 1 else 1)
        b, st = _lang_style(it[2] if len(it) > 2 else "de")
        lang = b if st == "normal" else f"{b}-{st}"
    except Exception:
        return None
    if not t or len(t) > 200 or not 0.5 <= r <= 2:
        return None
    return t, round(r, 2), lang


def voice_prewarm(items):
    """Liste [text, rate] vormerken; fehlende werden im Hintergrund erzeugt."""
    new = cached = 0
    eng = voice_engine()
    engs = [eng]
    if eng[0] == "elevenlabs":  # weitere gewaehlte Stimmen gleich mit erzeugen (Umschalten geht dann sofort)
        try:
            extra = get_settings().get("eleven_voice_ids") or []
        except Exception:
            extra = []
        engs += [("elevenlabs", str(v)) for v in extra if v and str(v) != eng[1]]
    with VOICE["lock"]:
        for e in engs:
            for it in items or []:
                x = _voice_item(it)
                if not x:
                    continue
                # 4. Feld (optional): nur fuer diese Stimme vorbereiten (z. B. Elimination-Sprueche je Spieler), spart Credits
                want = str(it[3]) if isinstance(it, (list, tuple)) and len(it) > 3 and it[3] else ""
                if want and e[0] == "elevenlabs" and e[1] != want:
                    continue
                p = voice_path(*x, e)
                x = x + ((e[1] if e != eng else None),)
                if os.path.exists(p):
                    cached += 1
                elif x not in VOICE["queued"]:
                    VOICE["queued"].add(x)
                    VOICE["queue"].append(x)
                    new += 1
    if new:
        VOICE["ev"].set()
    return {"cached": cached, "queued": new, "waiting": len(VOICE["queue"])}


def _voice_worker():
    """Ein Satz nach dem anderen, mit Pause. Microsoft bremst sonst (dann kommt kurz kein Ton zurueck)."""
    wait, tries = 0, {}
    while True:
        VOICE["ev"].wait()
        with VOICE["lock"]:
            if not VOICE["queue"]:
                VOICE["ev"].clear()
                continue
            x = VOICE["queue"][0]
        # Reserve: Vorab-Erzeugen stoppt, solange im Abo weniger als
        # eleven_reserve Zeichen (Standard 3000) uebrig sind. Was im Spiel wirklich gebraucht wird, kommt trotzdem.
        e_ = ("elevenlabs", x[3]) if x[3] else voice_engine()
        if e_[0] == "elevenlabs" and not os.path.exists(voice_path(x[0], x[1], x[2], e_)):
            rest, res = _eleven_rest(), int(get_settings().get("eleven_reserve") or 3000)
            if rest is not None and rest - len(x[0]) < res:
                VOICE["err"] = f"ElevenLabs: nur noch {max(0, rest)} Zeichen, Reserve {res} bleibt frei. Vorab-Erzeugen pausiert."
                time.sleep(1800)
                continue
        if voice_make(x[0], x[1], x[2], tries=4, vid=x[3]):
            wait = 0
            with VOICE["lock"]:
                if VOICE["queue"] and VOICE["queue"][0] == x:
                    VOICE["queue"].pop(0)
                    VOICE["queued"].discard(x)
            time.sleep(0.8)
        else:
            # gebremst oder kein Internet: warten und denselben Satz nochmal (1, 2, 4 ... bis 10 Minuten)
            if "Kontingent" in VOICE["err"] or "fehlt" in VOICE["err"] or "abgelehnt" in VOICE["err"]:
                time.sleep(1800)  # ElevenLabs-Kontingent leer oder Schluessel fehlt: nichts verwerfen, spaeter weiter
                continue
            wait = min(600, max(60, wait * 2))
            tries[x] = tries.get(x, 0) + 1
            if tries[x] >= 6:  # dieser Satz klappt nie: weglassen, Rest weiter
                with VOICE["lock"]:
                    if VOICE["queue"] and VOICE["queue"][0] == x:
                        VOICE["queue"].pop(0)
                        VOICE["queued"].discard(x)
                wait = 0
                continue
            time.sleep(wait)


def voice_status():
    try:
        n = sum(1 for f in os.listdir(VOICE_DIR) if f.endswith(".mp3"))
    except OSError:
        n = 0
    eng = voice_engine()
    return {"files": n, "waiting": len(VOICE["queue"]), "made": VOICE["made"], "fails": VOICE["fails"], "error": VOICE["err"],
            "engine": eng[0], "eleven_has_key": bool(eleven_key())}
