"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Optionen, Kameras, Kameras & Kalibrierung
// ------------------------------------------------------------ Ansicht: Optionen
const WIZ_FARBEN = { "180": ["#ff0096", "#00beff"], ton40: ["#ff0096", "#00beff"], ton: ["#ff0096"], bull: ["#ff2020", "#00ff3c"], checkout: ["#ff0096", "#ffaa00", "#00beff"],
  highfinish: ["#ff0096", "#ffaa00", "#00beff"], matchwin: ["#ff0096", "#ffaa00", "#00beff"], bust: ["#ff2020"], start: ["#ffe3bf"] };
const WIZ_EV = [["180", "180"], ["ton40", "140 und mehr"], ["ton", "100 und mehr"], ["bull", "Bull"], ["checkout", "Checkout"], ["highfinish", "High Finish ab 100"], ["matchwin", "Partie gewonnen"], ["bust", "Busted"], ["start", "Spielstart"]];
/** Optionen in Bereiche teilen: jede Karte gehoert zu einem Reiter (Design-Runde 2). Lange Karten werden geteilt. */
const OPT_GRUPPE = { "h-board": "bild", "h-tv": "bild", "h-wled": "licht", "h-wiz": "licht", "h-handy": "handy", "h-lern": "handy", "h-backup": "system", "h-sys": "system", "h-upd": "system" };
function optGruppen(view) {
  const opts = view.querySelector(".opts"); if (!opts) return;
  const neu = (id, titel, gruppe) => { const x = document.createElement("section"); x.className = "panel stack"; x.dataset.g = gruppe; x.setAttribute("aria-labelledby", id); x.innerHTML = `<h2 class="h3" id="${id}">${titel}</h2>`; return x; };
  // Show-Karte teilen: Schalter und Proben bleiben, Sprecher und Stimme bekommen eine eigene Karte
  const show = opts.querySelector('section[aria-label="Show"]');
  if (show) {
    show.dataset.g = "show";
    if (!show.querySelector("h2.h3")) show.insertAdjacentHTML("afterbegin", `<h2 class="h3" id="h-show">Effekte und Klänge</h2>`);
    const stimme = neu("h-stimme", "Ansager-Stimme", "show");
    const f = show.querySelector("#callerVoice"); const feld = f && f.closest(".field");
    if (feld) { feld.style.marginTop = "0"; stimme.appendChild(feld); }
    const eb = show.querySelector("#elevenBox"); if (eb) { eb.style.marginTop = "0"; stimme.appendChild(eb); }
    show.after(stimme);
  }
  // Licht: Presets je Ereignis in eine eigene Karte
  const wled = opts.querySelector('[aria-labelledby="h-wled"]'); const pr = wled && wled.querySelector(".presets");
  if (pr) {
    const k = neu("h-presets", "Lichteffekt je Ereignis", "licht");
    // Eingeklappt, sobald die App die Presets selbst zugeordnet hat; sonst offen, damit man die Nummern eintraegt
    const d = document.createElement("details"); d.className = "einklapp"; d.open = !SETTINGS.wled_mapped;
    d.innerHTML = `<summary>${SETTINGS.wled_mapped ? "Die App hat die Presets selbst zugeordnet. Von Hand ändern" : "Preset-Nummern eintragen"}</summary>`;
    d.appendChild(pr.closest(".field") || pr); const rv = wled.querySelector("#revertFeld"); if (rv) d.appendChild(rv);
    k.appendChild(d); wled.after(k);
  }
  // Ist eine WiZ-Lampe eingerichtet (und kein WLED), steht ihre Karte vorne
  const wiz = opts.querySelector('[aria-labelledby="h-wiz"]');
  if (wiz && wled && SETTINGS.wiz_enabled && !SETTINGS.wled_enabled) wled.before(wiz);
  const wledKarten = [wled, opts.querySelector('[aria-labelledby="h-presets"]')].filter(Boolean);
  // WiZ: die Effekt-Liste bekommt eine eigene Karte (zwei ausgewogene Spalten)
  const wl = wiz && wiz.querySelector(".wizliste");
  if (wl) {
    const k = neu("h-wizfx", "Effekte auf dem Ring", "licht");
    const aus = WIZ_EV.filter(([e]) => SETTINGS["wiz_ev_" + e] === false).length;
    const d = document.createElement("details"); d.className = "einklapp";
    d.innerHTML = `<summary>${aus ? `${WIZ_EV.length - aus} von ${WIZ_EV.length} Effekten an. Einzeln ändern` : "Alle Effekte an. Einzeln ändern oder testen"}</summary>`;
    d.appendChild(wl.closest(".field")); k.appendChild(d); wiz.after(k);
  }
  const anderes = (titel, text, karten, wo) => {
    karten.forEach((k) => k.dataset.weg = "1");
    const x = document.createElement("div"); x.className = "anders"; x.innerHTML = `<b>${titel}</b><span class="hint">${text}</span><button class="btn ghost klein" type="button">Einstellungen zeigen</button>`;
    wo.appendChild(x);
    x.querySelector("button").onclick = () => { karten.forEach((k) => delete k.dataset.weg); x.remove(); zeige("licht"); };
  };
  if (wiz && wled && !SETTINGS.wiz_enabled && !SETTINGS.wled_enabled) {
    const wizKarten = [wiz, opts.querySelector('[aria-labelledby="h-wizfx"]')].filter(Boolean);
    [...wledKarten, ...wizKarten].forEach((k) => k.dataset.weg = "1");
    const x = neu("h-lichtneu", "Licht einrichten", "licht");
    x.insertAdjacentHTML("beforeend", `<p style="margin:0">Noch kein Licht eingerichtet. Die App steuert einen <b>WLED-Controller</b> (ESP32 mit LED-Band) oder eine <b>WiZ-Lampe</b> als Ring. Bei 180, Checkout, Busted und Co. gibt es dann kurze Lichteffekte.</p>
      <div class="row"><button class="btn gold big" type="button" id="lichtNeuSuchen" ${API.mode === "local" ? "disabled" : ""}>Automatisch suchen</button></div>
      <span class="hint" id="lichtNeuOut">${UI.lichtNichts ? "Nichts gefunden. Ist das Gerät eingeschaltet und im selben WLAN wie dieser PC?" : "Dauert bis zu 20 Sekunden. Gefundene Geräte richtet die App selbst ein."}</span>
      <div class="lichthand"><span class="hint">Oder von Hand eintragen:</span><button class="btn ghost klein" type="button" data-hand="wled">WLED (ESP32)</button><button class="btn ghost klein" type="button" data-hand="wiz">WiZ-Lampe</button></div>`);
    opts.prepend(x);
    x.querySelector("#lichtNeuSuchen").onclick = () => { const b = view.querySelector("#wledFind"); if (b) b.click(); };
    x.querySelectorAll("[data-hand]").forEach((b) => b.onclick = () => {
      (b.dataset.hand === "wled" ? wledKarten : wizKarten).forEach((k) => delete k.dataset.weg); x.remove(); zeige("licht");
    });
  } else if (wiz && SETTINGS.wiz_enabled && !SETTINGS.wled_enabled) anderes("Anderes Lichtgerät", "Statt der WiZ-Lampe geht auch ein WLED-Controller (ESP32) mit LED-Band. „Automatisch suchen“ findet ihn.", wledKarten, wiz);
  else if (wiz && SETTINGS.wled_enabled && !SETTINGS.wiz_enabled) anderes("Anderes Lichtgerät", "Statt WLED geht auch eine WiZ-Lampe als Ring. „Automatisch suchen“ findet sie.", [wiz, opts.querySelector('[aria-labelledby="h-wizfx"]')].filter(Boolean), wled);
  opts.querySelectorAll(":scope > section").forEach((sec) => { if (!sec.dataset.g) { const h = sec.getAttribute("aria-labelledby") || (sec.querySelector("h2.h3[id]") || {}).id; sec.dataset.g = OPT_GRUPPE[h] || "system"; } });
  function zeige(g) { UI.optTab = g; opts.querySelectorAll(":scope > section").forEach((sec) => { sec.hidden = sec.dataset.g !== g || sec.dataset.weg === "1"; });
    view.querySelectorAll("[data-og]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.og === g))); }
  view.querySelectorAll("[data-og]").forEach((b) => b.onclick = () => zeige(b.dataset.og));
  zeige(UI.optTab || "show");
}
/** Bluetooth-Box einrichten (nur Linux, am Dart-PC): Box koppeln, Spotify-Empfaenger "Dartrunde", Ansager testen */
function boxKarte(view) {
  if (!SETTINGS.box_moeglich || API.mode !== "server") return;
  const opts = view.querySelector(".opts"); if (!opts) return;
  const sec = document.createElement("section"); sec.className = "panel stack"; sec.dataset.g = "show"; sec.setAttribute("aria-labelledby", "h-box");
  sec.innerHTML = `<h2 class="h3" id="h-box">Bluetooth-Box (Ansager und Spotify)</h2><div id="boxInhalt" class="stack" style="gap:10px"><span class="hint">Lädt ...</span></div>`;
  opts.appendChild(sec);
  const inh = sec.querySelector("#boxInhalt");
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let meldung = "", geraete = null, busy = "";
  const lauf = async (was, pfad, body, text) => {
    busy = text; meldung = ""; zeichne();
    try { const r = await API.call("POST", pfad, body || {}); if (r.geraete) geraete = r.geraete; else geraete = null; }
    catch (e) { meldung = (e && e.message) || "Das hat nicht geklappt."; }
    busy = ""; await lade();
  };
  const lade = async () => { try { sec._st = await API.call("GET", "musik/box"); } catch (e) { sec._st = null; } zeichne(); };
  function zeichne() {
    const st = sec._st;
    if (!st) { inh.innerHTML = `<span class="hint">Der Dart-PC antwortet nicht.</span>`; return; }
    if (!st.moeglich) { inh.innerHTML = `<span class="hint">Nur auf Linux möglich.</span>`; return; }
    const z = (ok, t) => `<div class="row" style="gap:8px;align-items:center"><span aria-hidden="true">${ok ? "✅" : "⬜"}</span><span>${t}</span></div>`;
    let h = "";
    if (st.fehlt.length) {
      h += `<p style="margin:0">Einmalig fehlen Programme: <b>${esc(st.fehlt.join(", "))}</b>. Das geht nur im Terminal des Dart-PCs:</p>
        <code style="display:block;user-select:all;overflow-wrap:anywhere">sudo apt install bluez pulseaudio-utils libspa-0.2-bluetooth</code>
        <span class="hint">Danach diese Seite neu öffnen. (Läuft der PC mit PulseAudio statt PipeWire: statt libspa-0.2-bluetooth das Paket pulseaudio-module-bluetooth.) Ohne Bluetooth im PC hilft ein USB-Bluetooth-Stick.</span>`;
    } else {
      h += z(st.ausgabe, st.ausgabe ? `Ausgabe: <b>${esc(st.box || "Bluetooth-Box")}</b>` : "Box noch nicht verbunden. Ansager und Musik laufen am Monitor.");
      h += z(st.spotify_laeuft, st.spotify_laeuft ? `Spotify läuft auf dem Dart-PC, Musik wird bei Ansagen leiser` : st.spotify ? "Spotify ist installiert, läuft aber gerade nicht" : "Spotify ist auf dem Dart-PC noch nicht installiert");
      h += `<div class="row"><button class="btn gold" id="boxSuche" ${busy ? "disabled" : ""}>${st.ausgabe ? "Andere Box suchen" : "1. Box suchen"}</button>
        <button class="btn ghost" id="boxTest" ${st.ausgabe ? "" : "disabled"}>Ansage testen</button></div>`;
      if (st.ducken) {
        const p = SETTINGS.box_ducken_pegel || 70;
        h += `<div class="field"><label for="boxPegel">Musik während der Ansagen</label><div class="range"><input type="range" id="boxPegel" min="10" max="100" step="5" value="${p}"><output id="boxPegelOut">${p} %</output></div><span class="hint">So laut bleibt die Musik, solange der Ansager spricht. 100 % heißt: gar nicht leiser. Zum Hören „Ansage testen“ antippen.</span></div>`;
      }
      if (!st.adapter) h += `<span class="hint">Kein Bluetooth im PC gefunden. Ein USB-Bluetooth-Stick einstecken und den PC neu starten.</span>`;
      if (!busy && !st.ausgabe) h += `<span class="hint">Schritt 1: Box einschalten und die Bluetooth-Taste halten, bis sie blinkt. Dann „Box suchen“.</span>`;
      if (geraete && !busy) h += geraete.length ? `<div class="stack" style="gap:6px"><span class="hint">Welche ist deine Box? Antippen zum Koppeln:</span>${geraete.map((g) => `<button class="btn ghost" data-mac="${esc(g.mac)}">${esc(g.name)}</button>`).join("")}</div>` : `<span class="hint">Nichts gefunden. Box im Kopplungsmodus? Noch einmal suchen.</span>`;
      if (!busy && st.ausgabe && !st.spotify) h += `<span class="hint">Schritt 2: Am Dart-PC die offizielle Spotify-App installieren (App Center, „Spotify“) und einmal anmelden. Sie startet danach mit dem PC. Am Handy oder iPad dann in Spotify diesen PC als Lautsprecher wählen.</span>`;
      if (!busy && st.spotify && st.spotify_laeuft) h += `<span class="hint">Ist es still, obwohl der PC in Spotify gewählt ist? Dann war die Box kurz weg: Spotify am Dart-PC einmal schließen und neu öffnen.</span>`;
    }
    if (busy) h += `<span class="hint">⏳ ${esc(busy)}</span>`;
    if (meldung) h += `<span class="hint" role="alert" style="color:var(--bad,#ff6b6b)">${esc(meldung)}</span>`;
    inh.innerHTML = h;
    const q = (s) => inh.querySelector(s);
    if (q("#boxSuche")) q("#boxSuche").onclick = () => lauf("suchen", "musik/box/suchen", {}, "Suche läuft, etwa 15 Sekunden ...");
    // Jeder Tipp: genau eine Ansage, jedes Mal eine andere (reihum durch alle Ansagen, Start zufaellig)
    if (q("#boxTest")) q("#boxTest").onclick = () => {
      Sound.unlock();
      if (sec._testNr == null) sec._testNr = Math.floor(Math.random() * CALL_DEMO.length);
      const [k, n, t] = CALL_DEMO[sec._testNr++ % CALL_DEMO.length];
      Caller.speak(Caller.lines(k, { p: { name: "Alex" }, n, t }));
    };
    if (q("#boxPegel")) {
      q("#boxPegel").oninput = (e) => { q("#boxPegelOut").textContent = e.target.value + " %"; };
      q("#boxPegel").onchange = async (e) => {
        try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ box_ducken_pegel: Number(e.target.value) })) }; }
        catch (err) { toast("Speichern hat nicht geklappt"); }
      };
    }
    inh.querySelectorAll("[data-mac]").forEach((b) => b.onclick = () => lauf("koppeln", "musik/box/koppeln", { mac: b.dataset.mac }, "Wird gekoppelt ..."));
  }
  lade();
}
VIEWS.optionen = async function () {
  const view = $("#view");
  const s = await API.settings(); SETTINGS = { ...DEFAULT_SETTINGS, ...s };
  const ev = [["start", "Spielstart"], ["180", "180"], ["ton40", "140 und mehr"], ["ton", "100 und mehr"], ["bull", "Bull getroffen"], ["checkout", "Checkout"], ["highfinish", "High Finish ab 100"], ["matchwin", "Partie gewonnen"], ["bust", "Busted"], ["idle", "Ruhezustand danach"]];
  const sw = (k, l, h) => `<label class="switch" for="sw-${k}"><span><b>${l}</b><br><span class="hint">${h}</span></span><input type="checkbox" id="sw-${k}" data-sw="${k}" ${SETTINGS[k] ? "checked" : ""}></label>`;
  view.innerHTML = `
  <div class="stack">
    <div class="stack" style="gap:10px"><h1 class="vt">Optionen</h1><span class="hint">Alles speichert sich sofort, sobald du etwas änderst.</span></div>
    <div class="optnav" role="group" aria-label="Bereiche">${[["show", "Ansager & Show"], ["bild", "Bildschirm & Scheibe"], ["licht", "Licht"], ["handy", "Handy & Lerndaten"], ["system", "System"]].map(([k, l]) => `<button type="button" data-og="${k}" aria-pressed="${(UI.optTab || "show") === k}">${l}</button>`).join("")}</div>
    <div class="opts">
      <section class="panel" aria-label="Show">
        ${sw("effects_enabled", "Bildschirm-Effekte", "Konfetti, Feuerwerk und Banner bei 180, Tonne, Bull und Checkout")}
        ${sw("sound_enabled", "Klänge", "Glocken, Fanfare und Busted-Ton")}
        ${sw("caller_enabled", "Ansager", "Sagt nach jeder Runde die geworfenen Punkte an, dazu Besonderheiten wie 180 oder Game Shot. Checkout-Wege werden nur angezeigt, nicht gesagt.")}
        <div class="row" style="margin-top:12px;gap:10px;flex-wrap:wrap"><select id="tryWas" class="sel" style="flex:1;min-width:200px" aria-label="Effekt zum Ausprobieren">${[["try180", "180"], ["tryBust", "Busted"], ["tryCo", "Checkout"], ["tryHf", "High Finish"], ["tryMw", "Partie gewonnen"], ["tryStart", "Spielstart"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select><button class="btn" type="button" id="tryGo">▶ Ausprobieren</button></div>
        <div hidden><button class="btn" id="try180">180 ausprobieren</button><button class="btn" id="tryBust">Busted ausprobieren</button><button class="btn" id="tryCo">Checkout ausprobieren</button><button class="btn" id="tryHf">High Finish</button><button class="btn" id="tryMw">Partie gewonnen</button><button class="btn" id="tryStart">Spielstart</button></div>
        <div class="field" style="margin-top:12px"><label for="legNext">Nächstes Leg startet von selbst nach (Sekunden, 0 = nur per Knopf)</label><input type="number" id="legNext" min="0" max="120" value="${SETTINGS.leg_next_seconds}"></div>
        <div class="field" style="margin-top:12px"><label for="callerVoice">Sprecher</label>
          <div class="row" style="gap:10px;flex-wrap:wrap"><select id="callerVoice" class="sel" style="flex:1;min-width:220px"></select><button class="btn" id="tryVoice">▶ Probe</button><button class="btn ghost" id="tryAllCalls">▶ Alle Ansagen</button></div>
          <span class="hint" id="callerVoiceHint">${SETTINGS.voice_engine === "elevenlabs" ? `Es spricht ${esc(SETTINGS.eleven_voice_label || "die ElevenLabs-Stimme")}.` : "Es spricht immer Florian."} Die Ansagen liegen als Dateien auf dem PC und gehen auch ohne Internet. <span id="voiceFiles"></span></span></div>
        ${API.mode === "server" && !(typeof isPhone === "function" && isPhone()) ? elevenBoxHTML() : ""}
      </section>
      <section class="panel stack" aria-labelledby="h-board">
        <h2 class="h3" id="h-board">Dartscheibe</h2>
        <p class="hint" style="margin:0">So sieht die Scheibe auf dem Bildschirm aus. Die Erkennung mit den Kameras ändert sich dadurch nicht.</p>
        <div class="row" style="gap:8px;flex-wrap:wrap" id="bsPick">${[...Object.entries(BOARD_STYLES), ["eigene", { ...boardColors(), name: "Individuell" }], ...(API.mode === "server" ? [["kamera", { name: "Kamera (live)" }], ["foto", { name: "Meine Scheibe (Foto)" }], ["real", { ...BOARD_STYLES.klassisch, ...(SETTINGS.board_colors_real || {}), name: "Meine Scheibe (gezeichnet)" }]] : [])].map(([k, st]) =>
          `<button class="btn ${(SETTINGS.board_style || "klassisch") === k ? "gold" : ""}" type="button" data-bs="${k}" aria-pressed="${(SETTINGS.board_style || "klassisch") === k}"><span aria-hidden="true" style="display:inline-flex;gap:3px;margin-right:8px">${k === "foto" ? "📷" : k === "kamera" ? "📹" : ["dark", "light", "red", "green"].map((c) => `<i style="display:inline-block;width:12px;height:12px;border-radius:50%;background:${st[c]};border:1px solid rgba(255,255,255,.35)"></i>`).join("")}</span>${esc(st.name)}</button>`).join("")}</div>
        <div class="row" id="bsFoto" style="gap:10px;flex-wrap:wrap;align-items:center" ${["foto", "real"].includes(SETTINGS.board_style) ? "" : "hidden"}>
          <button class="btn" type="button" id="bsShot"><span class="em" aria-hidden="true">📷</span>Foto neu aufnehmen</button>
          <span class="hint" id="bsShotOut">Die drei Kameras setzen eine Draufsicht deiner echten Scheibe zusammen. Vorher die Pfeile ziehen und das Board-Licht einschalten.</span>
        </div>
        <div class="row" id="bsCustom" style="gap:14px;flex-wrap:wrap;align-items:center" ${SETTINGS.board_style === "eigene" ? "" : "hidden"}>
          ${[["dark", "Felder dunkel"], ["light", "Felder hell"], ["red", "Ringe 1"], ["green", "Ringe 2"], ["face", "Zahlenring"]].map(([c, l]) => `<label style="display:inline-flex;gap:6px;align-items:center"><input type="color" data-bc="${c}" value="${boardColors()[c]}">${l}</label>`).join("")}
          <label style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="bcStars" ${boardColors().stars !== false ? "checked" : ""}>Sterne im Zahlenring</label>
        </div>
        <div class="stack" id="bsKam" style="gap:8px" ${SETTINGS.board_style === "kamera" ? "" : "hidden"}>
          <p class="hint" style="margin:0">Echtes Foto deiner Scheibe, nach jedem Ziehen neu aufgenommen. Gezählte Pfeile bekommen eine gut sichtbare Markierung, die Kameras laufen live daneben. Im Korrigieren-Fenster siehst du den Kameraausschnitt des Pfeils.</p>
          <div class="row" style="gap:16px;flex-wrap:wrap;align-items:center">
            <label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" id="kamLiveOn" ${SETTINGS.kamera_live !== false ? "checked" : ""}>Kameras live neben dem Board</label>
            <label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" id="kamPfOn" ${SETTINGS.kamera_pfeile !== false ? "checked" : ""}>Gelernte Pfeile auf dem Board (Meine Pfeile)</label>
            <label style="display:inline-flex;gap:8px;align-items:center">Markierung <select id="kamMarks"><option value="gelb" ${SETTINGS.kamera_marks !== "normal" ? "selected" : ""}>Gelb (gut sichtbar)</option><option value="normal" ${SETTINGS.kamera_marks === "normal" ? "selected" : ""}>Wie sonst (pink)</option></select></label>
          </div>
        </div>
        <div id="bsPrev" style="width:min(260px,60vw)">${boardSVG("bsprev")}</div>
      </section>
      <section class="panel stack" aria-labelledby="h-tv">
        <h2 class="h3" id="h-tv">Bildschirm</h2>
        <p class="hint" style="margin:0">Schneidet der TV am Rand etwas ab, erhöhe den Bildrand. Wirkt alles zu klein oder zu groß, ändere die Größe. Das Testbild zeigt, ob alle vier Ecken sichtbar sind.</p>
        <div class="field"><label for="tvInset">Bildrand</label><div class="range"><input type="range" id="tvInset" min="0" max="8" step="0.5" value="${SETTINGS.tv_inset}"><output id="tvInsetOut">${SETTINGS.tv_inset} %</output></div></div>
        <div class="field"><label for="tvZoom">Größe</label><div class="range"><input type="range" id="tvZoom" min="60" max="150" step="5" value="${SETTINGS.tv_zoom}"><output id="tvZoomOut">${SETTINGS.tv_zoom} %</output></div></div>
        <div class="field"><label for="ruheMin">Ruhemodus mit Highlight-Diashow nach (Minuten ohne Wurf, 0 = aus)</label><div class="row"><input type="number" id="ruheMin" min="0" max="240" value="${SETTINGS.ruhe_minutes}" style="max-width:8rem"><button class="btn" type="button" id="ruheTry">Jetzt zeigen</button></div></div>
        ${SETTINGS.touch_keyboard || navigator.maxTouchPoints > 0 || !SETTINGS.ist_windows ? `<label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" id="touchKb" ${SETTINGS.touch_keyboard ? "checked" : ""}>Eigene Bildschirmtastatur (für Touch ohne Tastatur)</label>
        <p class="hint" style="margin:0">Tippst du ein Eingabefeld an, erscheint unten eine Tastatur der App. Gedacht für den Fall, dass die Tastatur des Systems nicht erscheint oder gleich wieder verschwindet.</p>` : ""}
        <div class="row"><button class="btn" id="testbild">Testbild zeigen</button><button class="btn ghost" id="tvReset">Zurücksetzen</button></div>
        ${API.mode === "server" && /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && SETTINGS.kann_minimieren ? `<div class="row"><button class="btn" id="winMin">Minimieren (zum Desktop)</button></div><p class="hint" style="margin:0">Die App geht in die Taskleiste. ${SETTINGS.ist_windows ? "Ein Klick auf Edge in der Taskleiste" : "Ein Klick auf das App-Fenster in der Leiste"} holt sie im Vollbild zurück.</p>` : ""}
      </section>
      <section class="panel stack" aria-labelledby="h-handy">
        <h2 class="h3" id="h-handy">Handy-Fernbedienung</h2>
        <p class="hint" style="margin:0">Mitspieler scannen den Code auf der Startseite und dürfen nur mitspielen. Hier koppelst du dein eigenes Handy als Besitzer: Es darf alles, auch Einstellungen und Rechte.</p>
        <div class="row"><button class="btn gold" id="optPhone" ${API.mode === "local" ? "disabled" : ""}>Besitzer-Handy koppeln</button><button class="btn" id="optLinie" ${API.mode === "local" ? "disabled" : ""}>Tablet an der Linie koppeln</button><button class="btn ghost" id="optNewPin" ${API.mode === "local" ? "disabled" : ""}>Neue Codes (alle Handys abmelden)</button></div>
      </section>
      <section class="panel stack" aria-labelledby="h-backup">
        <h2 class="h3" id="h-backup">Sicherungen</h2>
        <p class="hint" style="margin:0">${API.mode === "server" ? "Einmal am Tag sichert die App alle Spieler, Partien und Fotos automatisch in den Ordner „sicherungen“ (die letzten 30 bleiben)." : "In der Vorschau liegen die Daten nur in diesem Browser. Sicherungen gibt es am Dart-PC."}</p>
        <div class="row"><button class="btn" id="bkNow" ${API.mode === "local" ? "disabled" : ""}>Jetzt sichern</button></div>
        <div class="list" id="bkList"></div>
      </section>
      ${API.mode === "server" ? `<section class="panel stack" aria-labelledby="h-sys"><h2 class="h3" id="h-sys">Startcheck und Feierabend</h2>
        <p class="hint" style="margin:0">Beim Einschalten prüft die App Kameras, Board-Licht, LED-Ring und Daten von selbst. Feierabend zeigt die Abendwertung, sichert alles, macht das Licht aus und fährt den PC herunter.</p>
        <div class="row"><button class="btn" id="optCheck">Startcheck jetzt</button><button class="btn" id="optNight"><span class="em" aria-hidden="true">🌙</span>Feierabend</button></div></section>
      ${updatePanel()}${lernPanel()}` : ""}
      <section class="panel stack" aria-labelledby="h-wled">
        <h2 class="h3" id="h-wled">WLED (ESP32)</h2>
        ${API.mode === "local" ? `<div class="empty">In der Vorschau bleibt das Licht aus. Zu Hause findet die App deinen WLED-Controller von selbst.</div>` : ""}
        ${sw("wled_enabled", "WLED ansteuern", "Spielt bei besonderen Würfen ein Preset auf deinem ESP32 ab")}
        <div class="field"><label for="wledIp">IP-Adresse des ESP32</label><div class="row"><input type="text" id="wledIp" value="${esc(SETTINGS.wled_ip)}" placeholder="automatisch"><button class="btn" id="wledFind" ${API.mode === "local" ? "disabled" : ""}>Automatisch suchen</button></div><span class="hint" id="wledOut">${SETTINGS.wled_ip ? "Gefunden bzw. eingetragen: " + esc(SETTINGS.wled_ip) : "„Automatisch suchen“ findet WLED-Controller und WiZ-Lampen im Heimnetz. Beim Start sucht die App von selbst, solange noch nichts eingerichtet ist. Presets mit Namen wie „180“, „Checkout“, „Busted“ oder „Idle“ werden automatisch zugeordnet."}</span></div>
        <div class="field"><span class="label">WLED-Preset, das bei diesem Ereignis abgespielt wird</span><span class="hint">Die Nummer aus der WLED-App deines ESP32 (dort unter „Presets“). 0 = bei diesem Ereignis nichts. Heißen die Presets „180“, „Checkout“, „Busted“ oder „Idle“, trägt die App die Nummern beim ersten Finden selbst ein.</span>
          <div class="presets">${ev.map(([k, l]) => `<label for="ps-${k}">${l}</label><input type="number" min="0" max="250" id="ps-${k}" data-ps="${k}" value="${SETTINGS["wled_preset_" + k] || 0}"><button class="btn ghost" data-test="${k}" ${API.mode === "local" ? "disabled" : ""}>Testen</button>`).join("")}</div></div>
        <div class="field"><span class="label">Finish-Licht: Zielfelder am Ring farbig (Double grün, Triple pink, Single cyan)</span><div class="row"><a class="btn" href="#ringlicht"><span class="em" aria-hidden="true">💡</span>Finish-Licht ${(SETTINGS.ziel_led_map || {}).pts ? (SETTINGS.ziel_licht ? "· an" : "· aus") : "einrichten"}</a></div></div>
        <div class="field"><label for="mdMode">Matchdart-Spannung: Herzschlag am Ring und am TV-Rand</label><select id="mdMode">
          ${[["aus", "Aus"], ["matchdart", "Nur bei Matchdart (Finish gewinnt die Partie)"], ["finish", "Bei jedem möglichen Finish"]].map(([v, l]) => `<option value="${v}" ${(SETTINGS.matchdart_mode || "matchdart") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="field" id="revertFeld"><label for="revert">Rückfall in den Ruhezustand (Sekunden, nur für Effekte ohne feste Länge)</label><input type="number" id="revert" min="0" max="60" value="${SETTINGS.wled_revert_seconds}"></div>
      </section>
      <section class="panel stack" aria-labelledby="h-wiz">
        <h2 class="h3" id="h-wiz">WiZ-Lampe als Ring</h2>
        <p class="hint" style="margin:0">Für einen Ring mit WiZ-Lampe statt WLED. Die App findet sie selbst. Nach jedem Effekt leuchtet die Lampe genau wie vorher, und die Kameras warten so lange.</p>
        ${sw("wiz_enabled", "WiZ-Lampe ansteuern", "Kurze Lichteffekte bei 180, Checkout, Busted und mehr")}
        <div class="field"><label for="wizIp">IP-Adresse der Lampe</label><div class="row"><input type="text" id="wizIp" value="${esc(SETTINGS.wiz_ip || "")}" placeholder="automatisch" style="flex:1;min-width:170px"><button class="btn" type="button" id="wizBlink" ${API.mode === "local" ? "disabled" : ""}>Blinken</button><button class="btn ghost" type="button" id="wizSuchen" ${API.mode === "local" ? "disabled" : ""}>Automatisch suchen</button></div>
          <span class="hint" id="wizOut"></span></div>
        <div class="field">
          <div class="wizliste">${WIZ_EV.map(([k, l]) => `<div class="wizrow"><label class="switch" for="wz-${k}"><span class="wizfarben" aria-hidden="true">${(WIZ_FARBEN[k] || []).map((c) => `<i style="background:${c}"></i>`).join("")}</span><span class="wiznm">${l}</span><input type="checkbox" id="wz-${k}" data-wizev="${k}" ${SETTINGS["wiz_ev_" + k] !== false ? "checked" : ""}></label><button class="btn ghost klein" type="button" data-test="${k}" data-wizzeig="${k}" ${API.mode === "local" ? "disabled" : ""}>Testen</button></div>`).join("")}</div></div>
      </section>
      ${API.mode === "server" ? `<section class="panel stack" aria-labelledby="h-ha" data-g="licht">
        <h2 class="h3" id="h-ha">Home Assistant</h2>
        <p class="hint" style="margin:0">Mit Home Assistant kann die App beim Spielabend noch mehr schalten, zum Beispiel Deckenlicht, Lautsprecher-Steckdose oder TV. In Home Assistant eine Automation mit dem Auslöser <b>Webhook</b> anlegen, dort festlegen, was passieren soll, und die Webhook-Adresse hier eintragen. Leer lassen, wenn du kein Home Assistant hast.</p>
        <div class="field"><label for="haStart">Bei „Licht an“ auf der Startseite</label><input type="text" id="haStart" value="${esc(SETTINGS.ha_webhook_spielabend || "")}" placeholder="z. B. http://homeassistant.local:8123/api/webhook/spielabend" autocomplete="off" spellcheck="false"></div>
        <div class="field"><label for="haEnde">Bei „Feierabend“, wenn der PC aus ist</label><input type="text" id="haEnde" value="${esc(SETTINGS.ha_webhook_feierabend || "")}" placeholder="z. B. http://homeassistant.local:8123/api/webhook/feierabend" autocomplete="off" spellcheck="false"></div>
      </section>` : ""}
    </div>
  </div>`;
  const collect = () => {
    const clamp = (el, lo, hi) => { let v = Math.round(+el.value || 0); v = Math.min(hi, Math.max(lo, v)); el.value = v; return v; };
    const out = { wled_ip: $("#wledIp").value.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, ""), wled_revert_seconds: clamp($("#revert"), 0, 60), tv_inset: +$("#tvInset").value, tv_zoom: +$("#tvZoom").value, leg_next_seconds: clamp($("#legNext"), 0, 120), ruhe_minutes: clamp($("#ruheMin"), 0, 240), matchdart_mode: $("#mdMode").value };
    $("#wledIp").value = out.wled_ip;
    view.querySelectorAll("[data-sw]").forEach((c) => out[c.dataset.sw] = c.checked);
    view.querySelectorAll("[data-ps]").forEach((c) => out["wled_preset_" + c.dataset.ps] = clamp(c, 0, 250));
    const wi = $("#wizIp"); if (wi) out.wiz_ip = wi.value.trim();
    // Home Assistant: nur http(s)-Adressen, sonst leer (leer = aus)
    const ha = (id) => { const v = ($(id) ? $(id).value.trim() : ""); if (/^https?:\/\/\S+$/i.test(v)) return v; if ($(id)) $(id).value = ""; return ""; };
    if ($("#haStart")) { out.ha_webhook_spielabend = ha("#haStart"); out.ha_webhook_feierabend = ha("#haEnde"); }
    view.querySelectorAll("[data-wizev]").forEach((c) => out["wiz_ev_" + c.dataset.wizev] = c.checked);
    return out;
  };
  const persist = async () => { SETTINGS = { ...SETTINGS, ...(await API.saveSettings(collect())) }; };
  view.querySelectorAll("[data-sw]").forEach((c) => c.onchange = persist);
  // Alles sofort speichern, sobald ein Feld verlassen wird. Kein Knopf vergessen moeglich.
  view.querySelectorAll("#wledIp, #wizIp, #haStart, #haEnde, #revert, #legNext, #ruheMin, #mdMode, [data-ps], [data-wizev]").forEach((c) => { c.onchange = () => persist().then(() => toast("Gespeichert")).catch(() => toast("Speichern hat nicht geklappt")); });
  boxKarte(view);
  optGruppen(view);
  $("#ruheTry").onclick = () => ruheOn();
  if ($("#optCheck")) { $("#optCheck").onclick = () => startCheck(true); $("#optNight").onclick = feierabendAsk; bindUpdatePanel(view); bindLernPanel(view); }
  const tvLive = () => { SETTINGS.tv_inset = +$("#tvInset").value; SETTINGS.tv_zoom = +$("#tvZoom").value; $("#tvInsetOut").textContent = SETTINGS.tv_inset + " %"; $("#tvZoomOut").textContent = SETTINGS.tv_zoom + " %"; applyScreen(); };
  // Waehrend des Ziehens nur die Zahl anzeigen, uebernommen wird beim Loslassen. Wuerde sich das Bild schon beim
  // Ziehen veraendern, rutscht der Regler unter dem Finger weg und die Groesse sprang am Touchscreen auf 150 %.
  // Dartscheibe auswaehlen: Vorschau sofort, gespeichert im Hintergrund
  const bsPrev = () => { $("#bsPrev").innerHTML = boardSVG("bsprev"); };
  const bsSave = (patch) => API.saveSettings(patch).then((r) => { SETTINGS = { ...SETTINGS, ...r }; }).catch(() => toast("Speichern hat nicht geklappt"));
  const bsTake = async () => {
    const out = $("#bsShotOut"), btn = $("#bsShot");
    if (!out) return;
    out.textContent = "Foto wird aus den drei Kameras zusammengesetzt …"; if (btn) btn.disabled = true;
    try {
      const r = await API.call("POST", "camera/boardphoto", {});
      const p = { board_photo_t: r.t, ...(r.colors && r.colors.dark ? { board_colors_real: r.colors } : {}) };
      Object.assign(SETTINGS, p); await bsSave(p);
      out.textContent = `Fertig, aus ${r.cams} Kameras. Gefällt es dir nicht, Licht anpassen und neu aufnehmen.`; bsPrev();
    } catch (e) { out.textContent = "Hat nicht geklappt: " + (e.message || e); }
    if (btn) btn.disabled = false;
  };
  if ($("#bsShot")) $("#bsShot").onclick = bsTake;
  view.querySelectorAll("[data-bs]").forEach((b) => b.onclick = () => {
    const k = b.dataset.bs, patch = { board_style: k };
    if (k === "eigene" && !(SETTINGS.board_colors && SETTINGS.board_colors.dark)) {
      const { name, ...cols } = BOARD_STYLES[SETTINGS.board_style] || BOARD_STYLES.klassisch; patch.board_colors = cols;
    }
    Object.assign(SETTINGS, patch);
    view.querySelectorAll("[data-bs]").forEach((x) => { const on = x.dataset.bs === k; x.classList.toggle("gold", on); x.setAttribute("aria-pressed", on); });
    $("#bsCustom").hidden = k !== "eigene";
    if ($("#bsFoto")) $("#bsFoto").hidden = !["foto", "real"].includes(k);
    if ($("#bsKam")) $("#bsKam").hidden = k !== "kamera";
    if (k === "kamera") {   // gleich ein Foto der Runde aufnehmen (geht nur bei leerem Board)
      bsSave(patch);
      API.call("POST", "camera/boardrunde").then((r) => { if (r && r.reason) toast("Foto kommt nach dem nächsten Ziehen: " + r.reason + "."); }).catch(() => {});
      setTimeout(bsPrev, 2500); bsPrev(); return;
    }
    // noch kein Foto bzw. keine abgelesenen Farben: gleich eins aufnehmen
    if ((k === "foto" && !SETTINGS.board_photo_t) || (k === "real" && !(SETTINGS.board_colors_real && SETTINGS.board_colors_real.dark))) { bsSave(patch); return bsTake(); }
    if (k === "eigene") { const c = boardColors(); view.querySelectorAll("[data-bc]").forEach((i) => i.value = c[i.dataset.bc]); $("#bcStars").checked = c.stars !== false; }
    bsPrev(); bsSave(patch);
  });
  const bcChange = () => {
    const cols = { ...(SETTINGS.board_colors || {}) };
    view.querySelectorAll("[data-bc]").forEach((i) => cols[i.dataset.bc] = i.value);
    cols.stars = $("#bcStars").checked;
    SETTINGS.board_colors = cols; bsPrev(); bsSave({ board_colors: cols });
  };
  view.querySelectorAll("[data-bc]").forEach((i) => { i.oninput = () => { const c = { ...(SETTINGS.board_colors || {}), [i.dataset.bc]: i.value }; SETTINGS.board_colors = c; bsPrev(); }; i.onchange = bcChange; });
  $("#bcStars").onchange = bcChange;
  if ($("#kamLiveOn")) $("#kamLiveOn").onchange = () => { SETTINGS.kamera_live = $("#kamLiveOn").checked; bsSave({ kamera_live: SETTINGS.kamera_live }); };
  if ($("#touchKb")) $("#touchKb").onchange = () => { SETTINGS.touch_keyboard = $("#touchKb").checked; bsSave({ touch_keyboard: SETTINGS.touch_keyboard }); toast(SETTINGS.touch_keyboard ? "Bildschirmtastatur ist an" : "Bildschirmtastatur ist aus"); };
  if ($("#kamPfOn")) $("#kamPfOn").onchange = () => { SETTINGS.kamera_pfeile = $("#kamPfOn").checked; bsSave({ kamera_pfeile: SETTINGS.kamera_pfeile }); };
  if ($("#kamMarks")) $("#kamMarks").onchange = () => { SETTINGS.kamera_marks = $("#kamMarks").value; bsSave({ kamera_marks: SETTINGS.kamera_marks }); };
  const tvShow = () => { $("#tvInsetOut").textContent = $("#tvInset").value + " %"; $("#tvZoomOut").textContent = $("#tvZoom").value + " %"; };
  $("#tvInset").oninput = tvShow; $("#tvZoom").oninput = tvShow;
  $("#tvInset").onchange = () => { tvLive(); persist(); }; $("#tvZoom").onchange = () => { tvLive(); persist(); };
  $("#tvReset").onclick = async () => { $("#tvInset").value = 0; $("#tvZoom").value = 100; tvLive(); await persist(); };
  if ($("#winMin")) $("#winMin").onclick = () => API.call("POST", "window/minimize").then(r => { if (!r || !r.ok) toast("Das Fenster ließ sich nicht minimieren. Drück die Windows-Taste."); }).catch(() => toast("Das Fenster ließ sich nicht minimieren. Drück die Windows-Taste."));
  $("#testbild").onclick = () => {
    const el = document.createElement("div"); el.className = "testbild"; el.tabIndex = 0;
    el.innerHTML = `<div class="c"><span class="eyebrow">Testbild</span><h2>Siehst du alle vier Ecken?</h2><p class="muted">Der blaue Rahmen und die pinken Winkel oben links und unten rechts müssen ganz zu sehen sein. Mit den Pfeiltasten ← → änderst du den Bildrand, mit ↑ ↓ die Größe. Klick oder Enter schließt das Testbild.</p><p id="tbVals" style="font-family:var(--font-mono)"></p></div>`;
    const show = () => { el.querySelector("#tbVals").textContent = `Bildrand ${SETTINGS.tv_inset} % · Größe ${SETTINGS.tv_zoom} %`; };
    const close = async () => { el.remove(); removeEventListener("keydown", onk, true); $("#tvInset").value = SETTINGS.tv_inset; $("#tvZoom").value = SETTINGS.tv_zoom; tvLive(); await persist(); };
    const onk = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "ArrowRight") SETTINGS.tv_inset = Math.min(8, SETTINGS.tv_inset + .5);
      else if (e.key === "ArrowLeft") SETTINGS.tv_inset = Math.max(0, SETTINGS.tv_inset - .5);
      else if (e.key === "ArrowUp") SETTINGS.tv_zoom = Math.min(150, SETTINGS.tv_zoom + 5);
      else if (e.key === "ArrowDown") SETTINGS.tv_zoom = Math.max(60, SETTINGS.tv_zoom - 5);
      else if (e.key === "Enter" || e.key === "Escape") return close();
      applyScreen(); show();
    };
    el.onclick = close; addEventListener("keydown", onk, true);
    document.body.appendChild(el); show(); el.focus();
  };
  $("#optPhone").onclick = openPhoneModal;
  $("#optLinie").onclick = openLinieModal;
  const bkShow = (list) => {
    const el = $("#bkList"); if (!el) return;
    el.innerHTML = list.slice(0, 5).map((b) => `<div class="item"><span class="t">${new Date(b.time * 1000).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} <span class="muted">· ${Math.max(1, Math.round(b.size / 1024))} KB</span></span><a class="btn ghost" href="/api/backups/${encodeURIComponent(b.name)}" download>Herunterladen</a></div>`).join("")
      || (API.mode === "server" ? `<div class="empty">Noch keine Sicherung. Die erste entsteht kurz nach dem Start.</div>` : "");
  };
  if (API.mode === "server") API.call("GET", "backups").then(bkShow).catch(() => {});
  if (API.mode === "server") API.call("GET", "platz").then(platzWarnung).catch(() => {});
  $("#bkNow").onclick = async () => { try { bkShow(await API.call("POST", "backups")); toast("Gesichert"); } catch (e) { toast(e.message); } };
  $("#optNewPin").onclick = async () => { try { const r = await API.call("POST", "remote/newpin"); toast("Neue PIN: " + r.pin); } catch (e) { toast(e.message); } };
  const sOut = (t) => ["#wledOut", "#wizOut", "#lichtNeuOut"].forEach((id) => { const e = $(id); if (e) e.textContent = t; });
  const lichtSuche = async () => {
    sOut("Suche im Heimnetz nach WLED und WiZ … (bis zu 20 Sekunden)");
    const r = await API.call("GET", "licht/suchen").catch(() => null);
    if (!r) { sOut("Die Suche hat nicht geklappt."); return; }
    const teile = [r.wled ? "WLED auf " + r.wled : "", r.wiz.length ? r.wiz.length + (r.wiz.length === 1 ? " WiZ-Lampe" : " WiZ-Lampen") : ""].filter(Boolean);
    toast(teile.length ? "Gefunden: " + teile.join(", ") : "Nichts gefunden");
    UI.lichtNichts = !teile.length;
    UI.wizGefunden = r.wiz; VIEWS.optionen();
  };
  if ($("#wledFind")) $("#wledFind").onclick = lichtSuche;
  if ($("#wizSuchen")) $("#wizSuchen").onclick = lichtSuche;
  // WiZ: gefundene Lampen zum Auswaehlen, Blinken zeigt, welche es ist
  const wizOut = $("#wizOut");
  if (wizOut && UI.wizGefunden && UI.wizGefunden.length > 1) {
    wizOut.innerHTML = `Mehrere WiZ-Lampen gefunden. Lass eine blinken und nimm die richtige: ${UI.wizGefunden.map((w) => `<button class="btn ghost" type="button" data-wizpick="${esc(w.ip)}">${esc(w.ip)}</button>`).join(" ")}`;
    wizOut.querySelectorAll("[data-wizpick]").forEach((b) => b.onclick = async () => {
      $("#wizIp").value = b.dataset.wizpick; await API.call("POST", "licht/wiztest", { ip: b.dataset.wizpick }).catch(() => null); await persist(); toast("Gespeichert: " + b.dataset.wizpick);
    });
  }
  view.querySelectorAll("[data-wizzeig]").forEach((b) => b.addEventListener("click", () => {
    const fa = b.closest(".wizrow").querySelector(".wizfarben"); fa.classList.remove("spielt"); void fa.offsetWidth; fa.classList.add("spielt");
  }));
  const wb = $("#wizBlink"); if (wb) wb.onclick = async () => {
    const ip = $("#wizIp").value.trim(); if (!ip) { toast("Erst die IP eintragen oder suchen lassen."); return; }
    const r = await API.call("POST", "licht/wiztest", { ip }).catch((e) => ({ ok: false, error: e.message }));
    toast(r && r.ok ? "Die Lampe hat kurz pink geblinkt." : (r && r.error) || "Die Lampe antwortet nicht.");
  };
  view.querySelectorAll("[data-test]").forEach((b) => b.onclick = async () => { await persist(); API.call("POST", "wled/" + b.dataset.test).then((r) => toast(r.sent ? "Preset gesendet" : "Nicht gesendet: " + (r.reason || "WLED nicht erreichbar"))).catch(() => toast("WLED nicht erreichbar")); });
  const fillVoices = () => {
    const sel = $("#callerVoice"); if (!sel) return;
    const vs = Caller.germanVoices(), cur = Caller.pick();
    sel.innerHTML = vs.length ? vs.map((v) => `<option value="${esc(v.name)}" ${cur && v.name === cur.name ? "selected" : ""}>${esc(v.name.replace(/^Microsoft\s+/, "").replace(/\s+Online \(Natural\)/, " (natürlich)"))}${/Multilingual/i.test(v.name) ? " · Deutsch + Englisch" : ""}</option>`).join("") : `<option value="">Gespeicherte Ansagen</option>`;
    const vh = $("#callerVoiceHint"); if (!vs.length && vh && !vh.dataset.ohne) { vh.dataset.ohne = "1"; vh.insertAdjacentText("afterbegin", "Dieser Browser hat keine eigene Sprachausgabe, deshalb laufen die gespeicherten Ansagen. "); }
  };
  fillVoices(); if ("speechSynthesis" in window) { speechSynthesis.onvoiceschanged = fillVoices; setTimeout(fillVoices, 800); }
  $("#callerVoice").onchange = async (e) => { SETTINGS.caller_voice_name = e.target.value; Caller.sample(); try { await API.saveSettings({ caller_voice_name: e.target.value }); } catch (err) { /* egal */ } };
  if (API.mode === "server") API.call("GET", "voice/status").then((r) => { const el = $("#voiceFiles"); if (el) el.textContent = `Gespeichert: ${r.files} Ansagen${r.waiting ? `, ${r.waiting} werden noch erzeugt` : ""}.`; }).catch(() => { /* egal */ });
  $("#tryVoice").onclick = () => { Caller.stop(); Caller.sample(); };
  bindEleven(view);
  $("#tryAllCalls").onclick = () => { Caller.stop(); Caller.sampleAll(); toast("Alle Ansagen laufen einmal durch (gut 1 Minute)"); };
  $("#tryGo").onclick = () => { const b = $("#" + $("#tryWas").value); b.dispatchEvent(new PointerEvent("pointerdown")); b.click(); };
  $("#try180").onclick = () => { Sound.unlock(); Sound.s180(); FX.confetti(320); FX.fireworks(3); FX.showtime("180", "Hundertachtzig!", "180", 4200); Caller.call("s180"); };
  $("#tryBust").onclick = () => { Sound.unlock(); API.wled("bust"); FX.showtime("Busted", "Überworfen", "bust", BUST_SHOW_MS); Caller.call("busted"); };
  // Beispielnamen fuer die Vorschau-Effekte: mal der eine, mal der andere
  const DEMO_NAMES = ["Alex", "Sam"];
  const demo = () => ({ id: 0, name: DEMO_NAMES[Math.floor(Math.random() * DEMO_NAMES.length)] });
  let demoWho = demo();
  ["#tryHf", "#tryMw", "#tryCo"].forEach((s) => $(s).addEventListener("pointerdown", () => { demoWho = demo(); }, true));
  // Beim schnellen Durchprobieren: alte Ansagen nicht in einer Warteschlange abarbeiten, sondern abbrechen
  ["#try180", "#tryBust", "#tryCo", "#tryHf", "#tryMw", "#tryStart"].forEach((s) => $(s).addEventListener("click", () => Caller.stop(), true));
  $("#tryHf").onclick = () => { Sound.unlock(); Sound.boom(); Sound.checkout(); Sound.fanfare(); API.wled("highfinish"); FX.showtime("121", "", "highfinish", effectMs("highfinish"), null, { score: 121, who: demoWho, legLine: "holt das Leg" }); Caller.call("leg", { p: demoWho }); };
  $("#tryMw").onclick = () => { Sound.unlock(); Sound.boom(); Sound.fanfare(); API.wled("matchwin"); FX.showtime("40", "", "matchwin", effectMs("matchwin"), null, { score: 40, who: demoWho }); Caller.call("match", { p: demoWho }); };
  $("#tryStart").onclick = () => { Sound.unlock(); API.wled("start"); FX.intro({ settings: { start: 501, outMode: "double", legsToWin: 2 }, players: DEMO_NAMES.map((name) => ({ id: 0, name })).sort(() => Math.random() - .5) }, effectMs("start"), () => Caller.call("game_on", { p: { name: document.querySelector(".showtime.intro .ilineup b")?.textContent || DEMO_NAMES[0] } })); };
  $("#tryCo").onclick = () => { Sound.unlock(); Sound.boom(); Sound.checkout(); API.wled("checkout"); FX.showtime("32", "", "checkout", effectMs("checkout"), null, { score: 32, who: demoWho, legLine: "holt das Leg" }); Caller.call("leg", { p: demoWho }); };
};

// ------------------------------------------------------------ Kameras
const CAM = { since: 0, primed: false, status: null, log: [], queue: [] };
const camActive = () => API.mode === "server" && CAM.status && CAM.status.running && (CAM.status.cameras || []).some((c) => c.ok && c.calibrated);
// Echte Ring-Radien (mm) auf die Ringe der Board-Grafik abbilden
const R_REAL = [0, 6.35, 15.9, 99, 107, 162, 170, 225], R_SVG = [0, 7, 17, 96, 108, 158, 170, 214];
function mmToSvg(x, y) {
  const r = Math.hypot(x, y); if (!r) return { x: 0, y: 0 };
  let k = R_REAL.findIndex((v) => v >= r); if (k < 1) k = R_REAL.length - 1;
  const t = Math.min(1, (r - R_REAL[k - 1]) / (R_REAL[k] - R_REAL[k - 1]));
  const rs = R_SVG[k - 1] + t * (R_SVG[k] - R_SVG[k - 1]);
  return { x: Math.round(x * rs / r), y: Math.round(y * rs / r) };
}
// Partien, die wegen eines Server-Aussetzers noch nicht gespeichert sind
function queueSave(p) { let q = []; try { q = JSON.parse(localStorage.getItem("dartrunde.pending") || "[]"); } catch (e) {} q.push(p); try { localStorage.setItem("dartrunde.pending", JSON.stringify(q)); } catch (e) {} }
async function flushSaves() {
  let q = []; try { q = JSON.parse(localStorage.getItem("dartrunde.pending") || "[]"); } catch (e) { return; }
  if (!q.length) return;
  const rest = [];
  for (const p of q) { try { await API.call("POST", "games", p); } catch (e) { rest.push(p); } }
  try { localStorage.setItem("dartrunde.pending", JSON.stringify(rest)); } catch (e) {}
  if (rest.length < q.length) toast("Nachgeholt: Partie in der Statistik gespeichert");
}
const NET = { fails: 0 };
function setOffline(off) {
  let el = $("#offline");
  if (off && !el) { el = document.createElement("div"); el.id = "offline"; el.className = "offline"; el.setAttribute("role", "status");
    el.innerHTML = "<b>Verbindung zum Dart-Server weg.</b> Er startet von selbst neu. Du kannst per Klick weiterspielen, nichts geht verloren."; document.body.appendChild(el); }
  if (!off && el) { el.remove(); toast("Verbindung wieder da"); flushSaves(); }
}
async function camPoll() {
  if (API.mode !== "server" || isPhone()) return;
  if (CAM.polling) return; // läuft die letzte Abfrage noch, nicht doppelt fragen (sonst käme ein Pfeil zweimal an)
  CAM.polling = true;
  try {
    // Server wartet bis 0,5 s auf einen neuen Pfeil und antwortet sofort, wenn einer kommt (statt erst beim naechsten Abfragen)
    const r = await API.call("GET", "camera/events?since=" + CAM.since + (CAM.primed ? "&warten=0.5" : ""));
    CAM.status = r.status;
    // gelernte Wertungsgrenzen des Boards (Triple/Doppel) uebernehmen, damit Hinweise und Feldvorschau gleich zaehlen
    const wg = r.status && r.status.wertung;
    if (Array.isArray(wg) && wg.length === 4 && wg.every((v) => typeof v === "number")) RINGS_MM.splice(2, 4, ...wg);
    if (!CAM.primed) { CAM.primed = true; CAM.since = r.last; }
    else {
      if (r.last < CAM.since) CAM.since = 0; // Erkennung wurde neu gestartet
      // Server neu gestartet oder Erkennung neu: weiss nicht mehr, wer wirft. Dann nochmal sagen (hoechstens alle 5 s).
      if (UI.dsPid != null && r.status && r.status.running && r.status.dartset_player !== UI.dsPid && Date.now() - (UI.dsResync || 0) > 5000) { UI.dsResync = Date.now(); const p = UI.dsPid; UI.dsPid = null; syncDartset(p); }
      for (const ev of r.events) { CAM.since = Math.max(CAM.since, ev.id); onCamEvent(ev); }
    }
    updateCamPill();
    if (NET.fails >= 12) setOffline(false);
    NET.fails = 0;
  } catch (e) { // Server kurz weg (12 Fehlversuche bei 150 ms = 1,8 s wie bisher)
    NET.fails++;
    if (NET.fails === 12) { setOffline(true); CAM.status = null; updateCamPill(); }
  } finally { CAM.polling = false; }
}
function onCamEvent(ev) {
  if (ev.type === "boardrunde") { kamNewPhoto(ev.photo_t); return; }   // neues Foto der leeren Scheibe (Ansicht "Kamera")
  if (ev.type === "pfeil") { onFremdPfeil(ev); return; }                 // Meine Pfeile: Pfeil passt nicht zum Set
  if (ev.type === "pfeilset") { onPfeilSet(ev); return; }               // Meine Pfeile: Set automatisch gewechselt/angelegt
  if (ev.type === "scheibe") { scheibeWarnung(ev.px); return; }          // Scheibe hat sich beim Ziehen bewegt
  if (!ev.replay) { CAM.log.unshift(ev); CAM.log = CAM.log.slice(0, 12); }
  if (["dart", "takeout", "bounceout"].includes(ev.type) && !ev.replay) activity();
  if (ev.type === "takeout") document.querySelectorAll(".werferwarn:not(.scheibe)").forEach((x) => x.querySelector("button").click());
  // Online: nach jedem eigenen Pfeil ein echtes Bild der Scheibe an die anderen (nur vom TV, nicht von jedem Handy)
  // und nach dem Ziehen (leere Scheibe: damit beginnt drueben die naechste Runde), in allen Online-Spielen
  if (["dart", "takeout"].includes(ev.type) && !ev.replay && onlG() && !isPhone()) API.call("POST", "online/bild", {}).catch(() => {});
  if (UI.camBusy && ["dart", "bounceout", "takeout"].includes(ev.type)) return; // Kameras werden gerade eingestellt
  if (VIEWS.kamera.live) VIEWS.kamera.live();
  if (XG && (location.hash || "") === "#xspiel" && ["dart", "takeout", "bounceout"].includes(ev.type)) { xCam(ev); return; } // Spiele & Training
  const inGame = GAME && (location.hash || "") === "#spiel";
  // Waehrend ein Fenster offen ist (z. B. Korrigieren), Wuerfe und Ziehen merken und danach abarbeiten
  if (inGame && UI.modal && UI.modal.kind !== "leg" && ["dart", "takeout", "bounceout"].includes(ev.type)) { CAM.queue.push(ev); return; }
  if (ev.type === "dart" && inGame && !UI.modal && UI.hold && UI.hold.remote) {
    // Online: am anderen Board wird noch gezogen. Der Pfeil zaehlt, sobald es weitergeht.
    CAM.queue.push(ev);
    toast(`Kurz warten: bei ${siteName(plAt(UI.hold.pi, UI.hold.turn, UI.hold.leg).site)} werden noch die Pfeile gezogen. Dein Pfeil zählt gleich.`);
    return;
  }
  if (ev.type === "dart" && inGame && !UI.modal && UI.hold && UI.hold.leg === GAME.legs.length - 1) {
    // Runde ist schon vorbei (3 Pfeile oder ueberworfen): weitere Pfeile zaehlen nicht, erst nach dem Ziehen ist der Naechste dran
    const t = UI.hold.turn, p0 = mmToSvg(ev.x, ev.y);
    (UI.hold.extra = UI.hold.extra || []).push({ s: ev.s, m: ev.m, x: p0.x, y: p0.y, cam: true, ev: ev.id });
    toast(t && t.bust ? "Überworfen, der Pfeil zählt nicht. Erst Pfeile ziehen." : "Die Runde ist schon voll. Erst Pfeile ziehen, dann ist der Nächste dran.");
    return;
  }
  // 69er-Video laeuft noch, der Naechste wirft schon: Video beenden, der Pfeil zaehlt
  if (ev.type === "dart" && inGame && !UI.modal && UI.showtime && UI.showtime.el.classList.contains("vonce")) FX.endShowtime();
  if (ev.type === "dart" && inGame && !UI.modal) {
    const p = mmToSvg(ev.x, ev.y), dd = { s: ev.s, m: ev.m, x: p.x, y: p.y, cam: true, ev: ev.id, evt: Math.round(ev.t) };
    const doubt = dartDoubt(ev); if (doubt) dd.doubt = doubt;
    addDart(dd); UI.spzN = (UI.spzN || 0) + 1;
    if (doubt) Sound.pop && Sound.pop();
  } else if (ev.type === "bounceout" && inGame && !UI.modal) onBounceOut(ev);
  else if (ev.type === "takeout" && inGame) { onTakeout(); if (isKamStyle()) pfLoad(true); spitzeStichprobe(); }
  else if (ev.type === "unsure" && inGame && !ev.quiet) toast("Kamera ist unsicher. Bitte kurz prüfen und notfalls korrigieren.");
  else if (ev.type === "resumed" && UI.showtime && !document.body.classList.contains("busted")) FX.endShowtime();
  else if (ev.type === "recalibrated") toast("Kameras waren leicht verrutscht und sind neu ausgerichtet.");
}
/** Ein Pfeil ist rausgefallen: der passende Dart der laufenden Runde zaehlt 0. */
function onBounceOut(ev) {
  const leg = GAME.legs[GAME.legs.length - 1]; if (!leg) return;
  const ti = leg.turns.length - 1, t = leg.turns[ti]; if (!t || !t.darts.length) return;
  const p = ev.x !== undefined ? mmToSvg(ev.x, ev.y) : null;
  let di = -1, best = Infinity;
  t.darts.forEach((d, i) => { if (d.s === 0) return; const dist = p && d.x !== undefined ? Math.hypot(d.x - p.x, d.y - p.y) : 1000 - i; if (dist < best) { best = dist; di = i; } });
  if (di < 0) return;
  const old = t.darts[di];
  t.darts[di] = { s: 0, m: 1, x: old.x, y: old.y, bounce: true };
  normalizeLeg(leg, GAME.players.length, GAME.settings);
  // War die Runde nur durch den abgeprallten Pfeil fertig (z. B. ueberworfen), geht sie jetzt weiter
  { const S = gameState(), lt = S.cur.turns[S.cur.turns.length - 1]; if (UI.hold && lt && !lt.complete) { clearTimeout(UI.holdTimer); UI.hold = null; } }
  saveCurrent(); renderGame();
  Sound.miss(); toast(`Abpraller: ${label(old)} zählt nicht. Falsch? Mit K korrigieren.`);
}
function onTakeout() {
  if (UI.finishPending && UI.finishPending.remote) return; // Online: dort wird gezogen, nicht hier
  if (UI.hold && UI.hold.remote) return;                    // Online: Warten aufs Ziehen am anderen Board
  if (UI.finishPending && !UI.modal) { confirmFinish(); return; }
  if (UI.modal) { if (UI.modal.kind === "leg") nextLeg(); return; }
  if (UI.hold) { if (UI.showtime && document.body.classList.contains("busted")) FX.endShowtime(false); releaseHold(); return; }
  const S = gameState(); const last = S.cur.turns[S.cur.turns.length - 1];
  if (last && !last.complete && last.darts.length && mineTurn()) { endTurn(); releaseHold(); }
}
function releaseHold() {
  const h = UI.hold;
  clearTimeout(UI.holdTimer); UI.hold = null; clearDoubts(); renderGame(); pushState(); zielSync();
  // Online: eigene Runde, Pfeile hier gezogen -> dem anderen Board melden, dort geht es jetzt auch weiter
  if (h && !h.remote && !ONL.applying && isOnlineGame() && GAME.legs[h.leg] && !remotePl(plAt(h.pi, h.turn, h.leg))) {
    GAME.online.gezogen = { leg: h.leg, n: GAME.legs[h.leg].turns.length }; saveCurrent();
  }
  // Online: drueben gezogen -> Pfeile, die hier schon geworfen wurden, jetzt zaehlen
  if (h && h.remote) setTimeout(() => { if (UI.modal || UI.hold || !CAM.queue.length) return; const q = CAM.queue.splice(0); q.forEach((ev) => onCamEvent({ ...ev, replay: true })); }, 0);
  const S2 = gameState(); if (S2.cur.winner !== null) return;
  const np = S2.cur.cur, rem = S2.cur.players[np].rem;
  const nt = nextThrower(np, S2);
  if (S2.cur.players[np].opened && checkoutWay(rem, 3, S2.st.outMode)) Caller.call("need", { p: nt, n: rem });
  else Caller.call("turn", { p: nt });
}
function camText() {
  const s = CAM.status;
  if (API.mode !== "server") return { t: "Vorschau · Pfeile antippen", c: "" };
  if (!s) return NET.fails >= 12 ?{ t: "Server startet neu …", c: "bad" } : { t: "Kamera …", c: "" };
  if (!s.available) return { t: "Kamera: OpenCV fehlt", c: "bad" };
  if (!s.enabled) return { t: "Kamera aus", c: "" };
  if (s.searching) return { t: "Kameras werden gesucht …", c: "warn" };
  if (!s.running) return { t: s.error ? "Keine Kamera · suche weiter …" : "Kamera startet …", c: "bad" };
  const cams = s.cameras || [], ok = cams.filter((c) => c.ok).length, cal = cams.filter((c) => c.ok && c.calibrated).length;
  if (cams.length && !ok) return { t: "Kamera getrennt · verbinde neu …", c: "bad" };
  if (!cal) return { t: "Kamera: bitte kalibrieren", c: "warn" };
  if (s.paused) return { t: "Kamera wartet auf Lichteffekt", c: "warn" };
  return { t: `Kamera bereit · ${cal}/${cams.length}` + (ok < cams.length ? " · 1 verbindet neu" : "") + (s.darts_on_board ? ` · ${s.darts_on_board} im Board` : ""), c: ok === cams.length ? "good" : "warn" };
}
function updateCamPill() {
  const el = $("#camPill"); if (!el) return;
  const { t, c } = camText(); el.textContent = t; el.className = "btn cam " + c;
}
async function camReset(silent) {
  if (API.mode !== "server") { toast("In der Vorschau tippst du die Pfeile aufs Board. Zu Hause zählen das die Kameras."); return; }
  try {
    const st = await API.call("POST", "camera/reset");
    if (st && st.dark) toast("Das Board wirkt sehr dunkel. Ist das Licht am Board an?");
    else if (!silent) toast("Kameras zurückgesetzt. Das Board gilt jetzt als leer.");
  } catch (e) { toast("Zurücksetzen hat nicht geklappt."); }
}
/** Alles reparieren: Kameras neu starten, Board neu suchen (gute Gitter bleiben), leeres Board merken. */
/** Vollbild-Hinweis, solange die Kameras eingestellt werden: dann wird nicht geworfen. */
function camBusyShow(text) {
  if (UI.camBusy) { const s = UI.camBusy.querySelector(".sub"); if (s) s.textContent = text; return; }
  const el = document.createElement("div");
  el.className = "showtime"; el.setAttribute("role", "status");
  el.innerHTML = `<div class="st">${FX.pigSVG("sau")}<div class="big">Moment …</div><div class="sub">${esc(text)}</div>
    <div class="next">Bitte nicht werfen, bis die Sau weg ist</div></div>`;
  document.body.appendChild(el); UI.camBusy = el;
}
function camBusyHide() { if (UI.camBusy) { UI.camBusy.remove(); UI.camBusy = null; } }
async function camRepairAll() {
  if (API.mode !== "server") return;
  camBusyShow("Kameras starten neu …");
  try {
  await API.call("POST", "camera/start").catch(() => {});
  // Warten, bis alle Kameras wieder Bilder liefern (Neustart der Kameras dauert je nach PC 5-15 s)
  for (let t = 0; t < 25; t++) {
    await new Promise((r) => setTimeout(r, 1000));
    const st = await API.call("GET", "camera/status").catch(() => null);
    const cs = (st && st.cameras) || [];
    if (st && st.running && !st.searching && cs.length && cs.every((c) => c.ok)) break;
  }
  await new Promise((r) => setTimeout(r, 2000)); // Belichtung einpendeln lassen
  await camRealign();
  } finally { camBusyHide(); }
}
/** Ein Klick: jede Kamera sucht das Board neu, danach gilt das Bild als leeres Board. */
async function camRealign() {
  if (API.mode !== "server") { toast("In der Vorschau gibt es keine Kameras."); return; }
  const st = await API.call("GET", "camera/status").catch(() => null);
  const cams = (st && st.cameras) || [];
  if (!cams.length) { toast("Keine Kamera aktiv. Ich suche weiter, schau unter „Kameras“."); return; }
  camBusyShow("Kameras werden ausgerichtet …");
  try {
  let ok = 0, kept = 0; const bad = [];
  for (const [i, c] of cams.entries()) {
    if (!c.ok) { bad.push(c.index); continue; }
    try { const r = await API.call("POST", "camera/autocalibrate/" + c.index, {}); ok++; if (r && r.kept) kept++; } catch (e) { bad.push(c.index); }
  }
  await camReset(true);
  if (!bad.length && kept === ok) toast("Ausrichtung passt bei allen Kameras, nichts geändert. Erkennung zurückgesetzt.");
  else if (!bad.length) toast(`${ok - kept} Kamera(s) neu ausgerichtet, ${kept} passten schon. Erkennung zurückgesetzt.`);
  else toast(`${ok} von ${cams.length} Kameras passen. Kamera ${bad.join(", ")}: bitte unter „Kameras“ einmal auf die Doppel-20 tippen.`);
  } finally { camBusyHide(); }
}
function openCamModal() {
  const s = CAM.status || {}; const cams = s.cameras || [];
  const bg = openModal(`
    <span class="eyebrow">Kameras</span>
    <h2>${esc(camText().t)}</h2>
    ${API.mode !== "server" ? `<p class="muted">In der Vorschau gibt es keine Kameras. Zu Hause am Board setzt du hier die Erkennung zurück oder kalibrierst neu.</p>` :
      `<div class="list" style="text-align:left">${cams.length ? cams.map((c, i) => `<div class="item"><span class="t"><b>Kamera ${i + 1}</b> <span class="muted">· Anschluss ${c.index}</span></span><span class="row"><span class="pill ${c.ok ? "good" : "bad"}">${c.ok ? "Bild da" : "kein Bild"}</span>${c.calibrated && c.fit != null && c.fit < 0.45 ? `<span class="pill bad">Gitter passt nicht</span>` : `${c.calibrated && c.fit != null && c.fit < 0.45 ? `<span class="pill bad">Gitter passt nicht</span>` : `<span class="pill ${c.calibrated ? "good" : "warn"}">${c.calibrated ? "kalibriert" : "nicht kalibriert"}</span>`}`}</span></div>`).join("") : `<div class="empty">Keine Kamera aktiv. Schalte sie unter „Kameras“ ein.</div>`}</div>`}
    <div class="actions">
      <button class="btn gold big" data-a="reset">Zurücksetzen <kbd>R</kbd></button>
      <button class="btn" data-a="calib">Neu ausrichten</button>
      <button class="btn" data-a="restart">Alles reparieren</button>
      <button class="btn ghost" data-a="close">Schließen</button>
    </div>
    <span class="hint">Erst alle Pfeile raus. <b>Zurücksetzen</b> merkt sich das leere Board. <b>Neu ausrichten</b> sucht das Board in jeder Kamera neu. <b>Alles reparieren</b> startet die Kameras neu und macht beides.</span>`,
    (k) => { if (k === "Escape") closeModal(); if (k === "Enter") { closeModal(); camReset(); } });
  bg.querySelector('[data-a="reset"]').onclick = () => { closeModal(); camReset(); };
  bg.querySelector('[data-a="calib"]').onclick = () => { closeModal(); camRealign(); };
  bg.querySelector('[data-a="restart"]').onclick = () => { closeModal(); camRepairAll(); };
  bg.querySelector('[data-a="close"]').onclick = closeModal;
}

// ------------------------------------------------------------ Ansicht: Kameras & Kalibrierung
VIEWS.kamera = async function () {
  const view = $("#view");
  VIEWS.kamera.live = null;
  const LABELS = ["Grenze 20 | 1", "Grenze 6 | 10", "Grenze 3 | 19", "Grenze 11 | 14"];
  if (API.mode !== "server") {
    view.innerHTML = `<div class="stack"><div class="stack" style="gap:6px"><h1 class="vt">Kameras</h1><span class="hint">Automatische Erkennung</span></div>
      <section class="panel stack"><p style="margin:0">So läuft die Kameraerkennung zu Hause am Board:</p>
      <ol class="steps-ol"><li><b>Kameras finden.</b> Passiert von selbst: Die App nimmt beim Start die Kameras, die das Board sehen, und verbindet sie neu, falls mal eine hängt.</li>
      <li><b>Kalibrieren.</b> „Automatisch kalibrieren“ drücken und einmal auf die Doppel-20 tippen. Die App findet das Board über die roten und grünen Ringe selbst. Danach liegt ein pinkes Gitter genau auf dem Board. Klappt das nicht, geht es auch von Hand mit 4 Punkten.</li>
      <li><b>Zurücksetzen.</b> Mit leerem Board einmal „Zurücksetzen“ drücken. Ab dann zählen die Würfe von selbst, und wenn du die Pfeile ziehst, kommt der nächste Spieler dran. Ist eine Kamera leicht verrutscht, richtet sie sich beim Zurücksetzen selbst neu aus.</li>
      <li><b>Lichteffekte.</b> WLED-Effekte kommen erst, wenn die Runde vorbei ist. Solange ein Effekt läuft, macht die Erkennung Pause. Danach merkt sie sich das Board neu.</li></ol></section></div>`;
    return;
  }
  const st = await API.call("GET", "camera/status").catch(() => ({}));
  CAM.status = st;
  const idx = (SETTINGS.camera_indices || [0, 1, 2]).join(", ");
  const tips = SETTINGS.camera_tips || {};
  const cams = st.cameras || [];
  const dirs = { auto: "automatisch", down: "unten", up: "oben", left: "links", right: "rechts" };
  view.innerHTML = `
  <div class="stack">
    <div class="row" style="justify-content:space-between;align-items:end">
      <div class="stack" style="gap:6px"><h1 class="vt">Kameras</h1><span class="hint">Erkennung einrichten</span></div>
      <div class="row"><button class="btn gold" id="camResetBtn">Zurücksetzen (Board leer)</button>${GAME ? `<a class="btn" href="#spiel">Zurück zum Spiel</a>` : ""}${API.mode === "server" ? `<a class="btn ghost" href="/api/camera/testprotokoll.zip" download>Testprotokoll laden</a>` : ""}</div>
    </div>
    <section class="panel stack">
      ${!st.available ? `<div class="empty">OpenCV fehlt noch. Führe „Installieren.bat“ noch einmal aus, dann wird es nachgeladen.</div>` : ""}
      <label class="switch" for="camOn"><span><b>Kameras benutzen</b><br><span class="hint">Schließe vorher Autodarts, sonst sind die Kameras belegt.</span></span><input type="checkbox" id="camOn" ${SETTINGS.camera_enabled ? "checked" : ""}></label>
      <label class="switch" for="camAuto"><span><b>Kameras automatisch finden</b><br><span class="hint">Nimmt beim Start die Kameras, die ein Dartboard sehen. Fällt eine aus, verbindet sie sich von selbst neu.</span></span><input type="checkbox" id="camAuto" ${SETTINGS.camera_auto ? "checked" : ""}></label>
      <div class="row"><span class="hint" id="scanOut">${st.searching ? "Suche Kameras …" : st.error ? esc(st.error) : (st.found || []).length ? "Gefunden: " + st.found.map((d) => `Anschluss ${d.index}${d.board > 0 ? " (Board im Bild)" : " (kein Board, bleibt aus)"}`).join(", ") : ""}</span><button class="btn" id="camScan">Jetzt neu suchen</button></div>
      <details ${SETTINGS.camera_auto ? "" : "open"}><summary class="muted">Von Hand festlegen</summary><div class="row" style="margin-top:8px"><label for="camIdx" class="muted">Anschlüsse</label><input type="text" id="camIdx" value="${esc(idx)}" style="width:9rem" ${SETTINGS.camera_auto ? "disabled" : ""}></div></details>
    </section>
    <div class="camgrid">${cams.map((c, i) => `
      <section class="panel stack camcard" data-cam="${c.index}">
        <div class="row" style="justify-content:space-between"><h2 class="h3">Kamera ${i + 1} <span class="muted" style="font-size:.85rem">· Anschluss ${c.index}</span></h2>
          <span class="row"><span class="pill ${c.ok ? "good" : "bad"}">${c.ok ? "Bild da" : "kein Bild"}</span>${c.calibrated && c.fit != null && c.fit < 0.45 ? `<span class="pill bad">Gitter passt nicht</span>` : `<span class="pill ${c.calibrated ? "good" : "warn"}">${c.calibrated ? "kalibriert" : "nicht kalibriert"}</span>`}</span></div>
        <div class="camimg"><img alt="Bild von Kamera ${i + 1}" data-img="${c.index}"><div class="clicks"></div></div>
        <div class="calhint hint" data-hint="${c.index}">${c.calibrated && c.fit != null && c.fit < 0.45 ? "<b>Das pinke Gitter liegt neben den Ringen.</b> Diese Kamera zählt solange nicht mit. Tippe „Automatisch kalibrieren“ und dann genau auf die Doppel-20, oder „Von Hand“." : c.calibrated ? "Liegt das pinke Gitter auf dem Board, passt alles." : "Tippe „Automatisch kalibrieren“ und dann einmal auf die Doppel-20."}</div>
        <div class="row"><button class="btn gold" data-auto="${c.index}" data-has="${c.calibrated && !(c.fit != null && c.fit < 0.45) ? 1 : 0}">Automatisch kalibrieren</button><button class="btn" data-cal="${c.index}">Von Hand</button>
          <label class="muted" for="tip-${c.index}">Pfeilspitze zeigt nach</label>
          <select id="tip-${c.index}" data-tip="${c.index}" class="sel">${Object.entries(dirs).map(([k, l]) => `<option value="${k}" ${(tips[c.index] || "auto") === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      </section>`).join("") || `<div class="empty">Noch keine Kamera aktiv. Schalte oben „Kameras benutzen“ ein.</div>`}
    </div>
    <section class="panel stack"><h2 class="h3">Letzte Erkennungen</h2><div class="list" id="camLog"></div><span class="hint">Wirf einen Pfeil und schau, ob hier das richtige Feld erscheint.</span></section>
  </div>`;
  const cal = { cam: null, pts: [] };
  const refresh = () => view.querySelectorAll("[data-img]").forEach((img) => { if (+img.dataset.img !== cal.cam) img.src = `/api/camera/snapshot/${img.dataset.img}?overlay=1&t=${Date.now()}`; });
  refresh();
  const iv = setInterval(() => { if (!document.body.contains(view.querySelector(".camgrid"))) return clearInterval(iv); refresh(); }, 1500);
  const logRender = () => { const el = $("#camLog"); if (!el) return; el.innerHTML = CAM.log.map((e) => `<div class="item"><span class="t"><b>${e.type === "dart" ? label(e) : e.type === "takeout" ? "Pfeile gezogen" : e.type === "pulling" ? "Ziehen erkannt" : e.type === "paused" ? "Pause für Lichteffekt" : e.type === "resumed" ? "Erkennung läuft wieder" : e.type === "recalibrated" ? "Automatisch nachjustiert" : e.type === "reset" ? "Zurückgesetzt" : e.type === "unsure" ? "Unsicher" : e.type}</b> <span class="muted">· ${new Date(e.t * 1000).toLocaleTimeString("de-DE")}${e.type === "dart" ? ` · x ${e.x} mm, y ${e.y} mm` : ""}${e.reason ? " · " + esc(e.reason) : ""}</span></span></div>`).join("") || `<div class="empty">Noch nichts erkannt.</div>`; };
  logRender(); VIEWS.kamera.live = logRender;
  const saveCam = async (patch) => { SETTINGS = { ...SETTINGS, ...(await API.saveSettings(patch)) }; setTimeout(() => VIEWS.kamera(), 2500); toast("Kameras starten neu …"); };
  $("#camOn").onchange = (e) => saveCam({ camera_enabled: e.target.checked });
  $("#camAuto").onchange = (e) => saveCam({ camera_auto: e.target.checked });
  $("#camIdx").onchange = (e) => saveCam({ camera_indices: e.target.value.split(/[ ,;]+/).filter(Boolean).map(Number).filter((n) => n >= 0) });
  $("#camScan").onclick = async () => { $("#scanOut").textContent = "Suche …"; const r = await API.call("POST", "camera/scan").catch(() => ({ found: [] })); $("#scanOut").textContent = r.found.length ? `Gefunden: ${r.found.join(", ")}` : "Keine Kamera gefunden. Ist Autodarts noch offen?"; if (r.found.length && !SETTINGS.camera_auto) { $("#camIdx").value = r.found.slice(0, 3).join(", "); } setTimeout(() => VIEWS.kamera(), 1500); };
  $("#camResetBtn").onclick = () => camReset();
  view.querySelectorAll("[data-tip]").forEach((s) => s.onchange = () => { const t = { ...(SETTINGS.camera_tips || {}) }; t[s.dataset.tip] = s.value; saveCam({ camera_tips: t }); });
  const autoCal = async (i, hint) => {
    const hintEl = view.querySelector(`[data-hint="${i}"]`);
    hintEl.textContent = "Suche das Board …";
    try {
      const r = await API.call("POST", "camera/autocalibrate/" + i, hint ? { hint } : {});
      toast(`Kamera kalibriert. Das Gitter trifft ${Math.round((r.quality.fit || 0) * 100)} % der Ringe.`);
      setTimeout(() => VIEWS.kamera(), 500);
    } catch (err) { hintEl.textContent = err.message + " Du kannst auch „Von Hand“ kalibrieren."; }
  };
  view.querySelectorAll("[data-auto]").forEach((b) => b.onclick = () => {
    const i = +b.dataset.auto;
    if (b.dataset.has === "1") return autoCal(i);
    // Erstes Mal: einmal auf die Doppel-20 tippen, damit klar ist, wo oben ist
    cal.cam = i;
    const card = view.querySelector(`[data-cam="${i}"]`), img = card.querySelector("img");
    card.classList.add("calibrating");
    view.querySelector(`[data-hint="${i}"]`).innerHTML = "Tippe einmal auf die <b>Doppel-20</b> im Bild.";
    img.onclick = (e) => {
      const r = img.getBoundingClientRect();
      const hint = [Math.round((e.clientX - r.left) * img.naturalWidth / r.width), Math.round((e.clientY - r.top) * img.naturalHeight / r.height)];
      img.onclick = null; card.classList.remove("calibrating"); cal.cam = null;
      autoCal(i, hint);
    };
  });
  view.querySelectorAll("[data-cal]").forEach((b) => b.onclick = () => {
    cal.cam = +b.dataset.cal; cal.pts = [];
    const card = view.querySelector(`[data-cam="${cal.cam}"]`), img = card.querySelector("img"), hint = card.querySelector("[data-hint]"), clicks = card.querySelector(".clicks");
    img.src = `/api/camera/snapshot/${cal.cam}?overlay=0&t=${Date.now()}`; clicks.innerHTML = "";
    hint.innerHTML = `Punkt 1 von 4: <b>${LABELS[0]}</b> auf dem äußeren Doppeldraht`;
    card.classList.add("calibrating");
    img.onclick = async (e) => {
      if (cal.cam !== +img.dataset.img) return;
      const r = img.getBoundingClientRect();
      const px = (e.clientX - r.left) * img.naturalWidth / r.width, py = (e.clientY - r.top) * img.naturalHeight / r.height;
      cal.pts.push([Math.round(px), Math.round(py)]);
      const dot = document.createElement("i"); dot.style.left = (e.clientX - r.left) + "px"; dot.style.top = (e.clientY - r.top) + "px"; dot.textContent = cal.pts.length; clicks.appendChild(dot);
      if (cal.pts.length < 4) { hint.innerHTML = `Punkt ${cal.pts.length + 1} von 4: <b>${LABELS[cal.pts.length]}</b>`; return; }
      try { const rr = await API.call("POST", "camera/calibrate/" + cal.cam, { points: cal.pts }); toast(rr.fit != null && rr.fit < 0.45 ? "Das Gitter passt noch nicht gut. Bitte die 4 Punkte noch einmal genau auf den äußeren Doppeldraht setzen." : "Kalibriert. Das pinke Gitter liegt jetzt auf dem Board."); }
      catch (err) { toast(err.message); }
      cal.cam = null; card.classList.remove("calibrating"); clicks.innerHTML = ""; img.onclick = null;
      hint.textContent = "Liegt das Gitter daneben? Einfach nochmal kalibrieren.";
      setTimeout(() => VIEWS.kamera(), 600);
    };
  });
};

