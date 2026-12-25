#!/usr/bin/env python3
"""Eigenes TV-Fenster fuer Dartrunde unter Linux (statt Firefox im Kiosk).

Zeigt die TV-Ansicht im Vollbild mit WebKit (steckt in Ubuntu schon drin: gir1.2-webkit2-4.1, python3-gi).
- Startet immer im Vollbild, merkt sich keine Fenstergroesse.
- Am Touch-Bildschirm vom oberen Rand nach unten wischen (oder mit der Maus ziehen): Fenster wird minimiert,
  der Desktop ist frei.
- Dartrunde-Symbol nochmal antippen (start.sh startet dieses Skript erneut): das laufende Fenster kommt wieder
  nach vorne und ins Vollbild. Es laeuft immer nur ein Fenster.
- Geht das Fenster auf anderem Weg aus dem Vollbild (Gesten des Systems), wird es ebenfalls minimiert.

Aufruf: python3 tv-fenster.py http://127.0.0.1:8420/
"""
import os
import sys

import gi

gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402

URL = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8420/")
RAND_PX = 40        # so weit vom oberen Rand muss das Wischen beginnen
WISCH_PX = 120      # so weit nach unten, dann wird minimiert
DATEN = os.path.join(GLib.get_user_data_dir(), "dartrunde-tv")
CACHE = os.path.join(GLib.get_user_cache_dir(), "dartrunde-tv")

# Wird vor jeder Seite eingespielt. Getestet auf dem Linux-Mini-PC 02.12.2026: mit "loop" lief ein Finish-Video 11 Bilder und
# blieb dann stehen, ohne "loop" lief es sauber. Mit dieser Schleife lief es dreimal hintereinander durch.
SCHLEIFE_JS = r"""
// WebKitGTK (Ubuntu 24.04, Linux-Mini-PC 02.12.2026): Videos mit "loop" bleiben nach ein paar Bildern stehen.
// Darum die Schleife selbst machen: loop-Attribut entfernen, merken, am Ende von vorne abspielen.
(() => {
  const merk = (v) => { if (v.hasAttribute("loop")) { v.removeAttribute("loop"); v.dataset.drLoop = "1"; } };
  const orig = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "loop");
  Object.defineProperty(HTMLMediaElement.prototype, "loop", {
    configurable: true,
    get() { return this.dataset.drLoop === "1"; },
    set(an) { if (an) this.dataset.drLoop = "1"; else delete this.dataset.drLoop; orig.set.call(this, false); },
  });
  document.addEventListener("ended", (e) => {
    const v = e.target;
    if (v instanceof HTMLMediaElement && v.dataset.drLoop === "1") { v.load(); v.play().catch(() => {}); }
  }, true);
  const pruef = (n) => { if (n.nodeType !== 1) return; if (n.matches("video, audio")) merk(n); n.querySelectorAll("video[loop], audio[loop]").forEach(merk); };
  new MutationObserver((ms) => ms.forEach((m) => (m.type === "attributes" ? merk(m.target) : m.addedNodes.forEach(pruef))))
    .observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["loop"] });
})();
"""


class TvFenster(Gtk.Application):
    def __init__(self):
        super().__init__(application_id="de.dartrunde.tv", flags=Gio.ApplicationFlags.FLAGS_NONE)
        self.win = None
        self.vollbild = False
        self.minimiert = False
        self.wisch = None
        self.ausweis = None
        self.holt = False           # gerade beim Zurueckholen: Zwischenzustaende nicht als "runtergezogen" werten

    # Das Dartrunde-Symbol gibt dem zweiten Aufruf einen "Ausweis" mit (XDG_ACTIVATION_TOKEN). Ohne ihn darf sich das
    # Fenster unter GNOME nicht selbst nach vorne holen, es kaeme nur die Meldung "Dartrunde ist bereit".
    def do_before_emit(self, daten):
        for k in ("activation-token", "desktop-startup-id"):
            v = daten.lookup_value(k, None)
            if v is not None and v.get_string():
                self.ausweis = v.get_string()
                break
        Gtk.Application.do_before_emit(self, daten)

    # ---- Fenster bauen (erster Aufruf) bzw. zurueckholen (jeder weitere Aufruf)
    def do_activate(self):
        if self.win:
            self.zurueckholen()
            return
        GLib.set_application_name("Dartrunde")
        win = self.win = Gtk.ApplicationWindow(application=self, title="Dartrunde")
        win.set_default_size(1280, 720)
        win.override_background_color(Gtk.StateFlags.NORMAL, Gdk.RGBA(0.08, 0.05, 0.11, 1))

        daten = WebKit2.WebsiteDataManager(base_data_directory=DATEN, base_cache_directory=CACHE)
        ctx = WebKit2.WebContext.new_with_website_data_manager(daten)
        ctx.set_cache_model(WebKit2.CacheModel.DOCUMENT_VIEWER)   # wenig Zwischenspeicher, eine Seite reicht
        inhalt = WebKit2.UserContentManager()
        inhalt.add_script(WebKit2.UserScript(SCHLEIFE_JS, WebKit2.UserContentInjectedFrames.ALL_FRAMES,
                                             WebKit2.UserScriptInjectionTime.START, None, None))
        # Ton immer erlauben (Linux-Mini-PC 02.12.2026): Ohne das liess WebKit nur den ersten Ton ohne Antippen zu. Danach
        # blieben die Ansagen stumm (NotAllowedError), und ein Video, das stumm startet und dann laut geschaltet
        # wird (Elimination), blieb nach einer halben Sekunde stehen. Nur "Testen" (ein Tipp) ging.
        try:
            pol = {"website_policies": WebKit2.WebsitePolicies(autoplay=WebKit2.AutoplayPolicy.ALLOW)}
        except (AttributeError, TypeError):  # sehr altes WebKitGTK: dann wie bisher
            pol = {}
        view = self.view = WebKit2.WebView(web_context=ctx, user_content_manager=inhalt, **pol)
        s = view.get_settings()
        s.set_media_playback_requires_user_gesture(False)          # Ansager und Videos ohne Antippen
        s.set_javascript_can_access_clipboard(True)
        s.set_enable_developer_extras(False)
        s.set_enable_back_forward_navigation_gestures(False)
        s.set_enable_smooth_scrolling(True)
        view.connect("context-menu", lambda *a: True)               # kein Rechtsklick-Menue
        view.connect("load-failed", self.laden_fehlgeschlagen)
        view.connect("web-process-terminated", lambda *a: GLib.timeout_add_seconds(2, self.neu_laden))
        view.connect("create", lambda *a: None)                     # keine neuen Fenster/Tabs

        # Wischen vom oberen Rand: nur mitlesen, die Seite bekommt die Beruehrung trotzdem
        g = self.geste = Gtk.GestureDrag.new(view)
        g.set_propagation_phase(Gtk.PropagationPhase.CAPTURE)
        g.set_touch_only(False)
        g.connect("drag-begin", self.wisch_start)
        g.connect("drag-update", self.wisch_weiter)
        g.connect("drag-end", lambda *a: setattr(self, "wisch", None))

        win.connect("window-state-event", self.zustand)
        win.add(view)
        view.load_uri(URL)
        win.show_all()
        win.fullscreen()

    def zurueckholen(self):
        self.holt = True
        GLib.timeout_add_seconds(2, lambda: setattr(self, "holt", False))
        war_weg = self.minimiert
        self.minimiert = False
        if self.ausweis:
            self.win.set_startup_id(self.ausweis)
            self.ausweis = None
        if war_weg:
            # Minimiertes Fenster frisch anzeigen: neu gezeigte Fenster holt GNOME auch ohne Ausweis nach vorne
            self.win.hide()
            self.win.show_all()
        self.win.deiconify()
        self.win.fullscreen()
        self.win.present()

    def minimieren(self):
        if self.minimiert:
            return
        self.minimiert = True
        self.win.iconify()

    # ---- Fensterzustand: aus dem Vollbild gefallen -> minimieren; zurueckgeholt -> Vollbild
    def zustand(self, _w, ev):
        st = ev.new_window_state
        war_voll = self.vollbild
        self.vollbild = bool(st & Gdk.WindowState.FULLSCREEN)
        ikon = bool(st & Gdk.WindowState.ICONIFIED)
        if not ikon and self.minimiert:          # z. B. ueber die linke Leiste zurueckgeholt
            self.minimiert = False
            self.holt = True
            GLib.timeout_add_seconds(2, lambda: setattr(self, "holt", False))
            if not self.vollbild:
                self.win.fullscreen()
            return False
        if war_voll and not self.vollbild and not ikon and not self.minimiert and not self.holt:
            self.minimieren()
        return False

    # ---- Wischgeste
    def wisch_start(self, _g, _x, y):
        self.wisch = y if y <= RAND_PX else None

    def wisch_weiter(self, _g, dx, dy):
        if self.wisch is not None and dy > WISCH_PX and dy > abs(dx) * 1.5:
            self.wisch = None
            self.minimieren()

    # ---- Server noch nicht da oder Seite abgestuerzt: nach kurzer Zeit nochmal
    def laden_fehlgeschlagen(self, _v, _ereignis, uri, fehler):
        if fehler.matches(WebKit2.NetworkError.quark(), WebKit2.NetworkError.CANCELLED) or \
                fehler.matches(WebKit2.PolicyError.quark(), WebKit2.PolicyError.FRAME_LOAD_INTERRUPTED_BY_POLICY_CHANGE):
            return False                          # nur abgebrochen (neue Seite geladen), kein Fehler
        if not (uri or "").startswith(URL.rstrip("/")):
            return False                          # fremde Seiten nicht immer wieder versuchen
        GLib.timeout_add_seconds(3, self.neu_laden)
        return True

    def neu_laden(self):
        self.view.load_uri(URL)
        return False


if __name__ == "__main__":
    GLib.set_prgname("dartrunde")
    sys.exit(TvFenster().run([sys.argv[0]]))
