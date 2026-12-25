"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Tablet an der Wurflinie, Musik am Tablet
// ------------------------------------------------------------ Tablet an der Wurflinie (#linie)
// Fest an der Linie, immer am Strom. Grosse Knoepfe zum Korrigieren, kein Menue, keine Anmeldung nach dem Koppeln.
// Android: Vollbild beim ersten Tippen, "App anheften" haelt es fest. iPad: als App auf dem Home-Bildschirm, dann ohne
// Safari-Leisten; festhalten geht nur mit "Gefuehrter Zugriff" (das kann eine Webseite nicht selbst einschalten).
// Der Bildschirm bleibt an, solange Dartrunde offen ist. Bei Feierabend oder "Dartrunde aus" laesst die Seite los,
// dann gilt wieder die normale Bildschirmzeit des Geraets. Sicher wach halten geht nur ueber https (Heimnetz-Zertifikat).
const LINIE = { wake: null, wantWake: false, app: null, geladen: Date.now(), verT: 0, aktiv: Date.now(), aus: false, video: null };
const istIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const alsApp = () => navigator.standalone === true || (window.matchMedia && matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches);
/** iPad: Die App auf dem Home-Bildschirm hat eigene Cookies, getrennt von Safari. Darum steckt die Kopplung in ihrer
 *  Start-Adresse (#linie=...). Beim Start hier abholen und aus der Adresszeile nehmen. */
function linieAusAdresse() {
  // Neu: Kopplung im Pfad (/l/<token>). Die Seite kommt dann schon mit Name, Symbol und Manifest vom Dart-PC,
  // so legt Safari sie sicher als eigene App ohne Leisten ab. Alt: #linie=<token>.
  const p = /^\/l\/([A-Za-z0-9_-]{8,80})$/.exec(location.pathname || "");
  if (p) {
    store("dartrunde.token", p[1]); store("dartrunde.linie", 1);
    if (!(location.hash || "").startsWith("#linie")) history.replaceState(null, "", location.pathname + "#linie");
    return;
  }
  const m = /^#linie=([A-Za-z0-9_-]{8,80})$/.exec(location.hash || "");
  if (!m) return;
  store("dartrunde.token", m[1]); store("dartrunde.linie", 1);
  if (alsApp()) history.replaceState(null, "", location.pathname + "#linie");   // Safari behaelt sie, fuers "Zum Home-Bildschirm"
}
/** Fuers iPad: was Safari fuer "Zum Home-Bildschirm" braucht (eigener Name, Symbol, ohne Leisten). Nur in der Tablet-Ansicht,
 *  damit Handys, die die Seite ablegen, ihre Anmeldung behalten. */
function linieAlsAppVorbereiten() {
  const meta = (n, c) => { let m = document.querySelector(`meta[name="${n}"]`); if (!m) { m = document.createElement("meta"); m.name = n; document.head.appendChild(m); } m.content = c; };
  meta("apple-mobile-web-app-capable", "yes"); meta("mobile-web-app-capable", "yes");
  meta("apple-mobile-web-app-status-bar-style", "black-translucent"); meta("apple-mobile-web-app-title", "Dartrunde"); meta("theme-color", "#0d0812");
  if (!document.querySelector('link[rel="apple-touch-icon"]')) { const l = document.createElement("link"); l.rel = "apple-touch-icon"; l.href = "/apple-touch-icon.png"; document.head.appendChild(l); }
  if (!istIOS() || alsApp() || /^\/l\//.test(location.pathname)) return;
  // Safari auf der alten Adresse: einmal auf /l/<token> wechseln, dort liefert der Dart-PC alles fuer "Zum Home-Bildschirm" mit
  const tok = ((document.cookie || "").match(/(?:^|;\s*)dr_token=([A-Za-z0-9_-]+)/) || [])[1] || store("dartrunde.token");
  if (tok) location.replace("/l/" + tok + "#linie");
}
function linieVollbild() {
  if (LINIE.aus || alsApp() || document.fullscreenElement || !document.documentElement.requestFullscreen) return;
  document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => { /* geht nur nach Tippen */ });
}
/** Ersatz, wo es kein "Wach halten" gibt (iPad am Dart-PC ohne https): ein winziges, stilles Video in Dauerschleife.
 *  Solange es laeuft, geht der Bildschirm nicht aus. Starten darf es nur ein Tippen, darum auch im pointerdown. */
const LINIE_VIDEO = "data:video/mp4;base64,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";
function linieVideo(an) {
  let v = LINIE.video;
  if (!an) { if (v) v.pause(); return; }
  if (!v) {
    v = LINIE.video = document.createElement("video");
    v.setAttribute("playsinline", ""); v.setAttribute("webkit-playsinline", ""); v.setAttribute("aria-hidden", "true"); v.loop = true; v.src = LINIE_VIDEO;
    v.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:-1";
    v.addEventListener("timeupdate", () => { if (v.currentTime > 3) v.currentTime = 0.5; });
    document.body.appendChild(v);
  }
  if (v.paused) v.play().catch(() => { /* braucht ein Tippen, kommt beim naechsten */ });
}
/** Bildschirm wach halten (an) oder das Geraet ihn wieder ausschalten lassen (aus). Erst das echte "Wach halten" des
 *  Browsers (Chrome mit Freischaltung, siehe Anleitung), sonst das stille Video. */
async function linieWach(an) {
  if (LINIE.holt || (LINIE.wantWake === an && (!an || LINIE.wake || (LINIE.video && !LINIE.video.paused)))) return;
  LINIE.wantWake = an;
  if (!an) { const w = LINIE.wake; LINIE.wake = null; if (w) w.release().catch(() => {}); linieVideo(false); return; }
  if (document.visibilityState !== "visible") return;
  if (!LINIE.wake && "wakeLock" in navigator) {
    LINIE.holt = true;
    try { LINIE.wake = await navigator.wakeLock.request("screen"); LINIE.wake.addEventListener("release", () => { LINIE.wake = null; }); }
    catch (e) { LINIE.wake = null; }
    LINIE.holt = false;
    if (!LINIE.wantWake && LINIE.wake) { const w = LINIE.wake; LINIE.wake = null; w.release().catch(() => {}); }   // inzwischen aus
    if (LINIE.wake) { linieVideo(false); return; }
  }
  if (!LINIE.wake) linieVideo(true);
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !document.body.classList.contains("linie-an")) return;
  if (LINIE.aus) { LINIE.aus = false; LINIE.aktiv = Date.now(); LINIE.neu = true; }   // App-Symbol wieder angetippt: Dartrunde ist wieder an
  if (LINIE.wantWake) { LINIE.wantWake = null; linieWach(true); }
});
document.addEventListener("pointerdown", () => {
  if (!document.body.classList.contains("linie-an") || LINIE.aus) return;
  LINIE.aktiv = Date.now(); linieVollbild();
  if (LINIE.wantWake && !LINIE.wake) linieVideo(true);
}, true);
document.addEventListener("contextmenu", (e) => { if (document.body.classList.contains("linie-an") && !e.target.closest("input, textarea")) e.preventDefault(); });
/** iPad/iPhone: Safari zoomt die ganze Seite trotz user-scalable=no. Auf dem Tablet und im Pfeilspitzen-Fenster nicht:
 *  dort hat das Bild seinen eigenen Zoom, und die Knoepfe sollen nicht aus dem Bild rutschen. */
const keinSeitenZoom = () => document.body.classList.contains("linie-an") || !!document.querySelector(".spzmodal");
["gesturestart", "gesturechange", "gestureend"].forEach((t) => document.addEventListener(t, (e) => { if (keinSeitenZoom()) e.preventDefault(); }, { passive: false }));
document.addEventListener("touchmove", (e) => { if (e.touches.length > 1 && keinSeitenZoom()) e.preventDefault(); }, { passive: false });
/** "Dartrunde aus": Bildschirm darf wieder ausgehen, Vollbild weg, Hinweis wie man das Geraet wieder normal nutzt. */
function linieAus() {
  LINIE.aus = true; linieWach(false);
  if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
}
/** Neue App-Version am Dart-PC? Dann neu laden. Nur nach einer geglueckten Antwort, damit nie die Chrome-Fehlerseite stehen bleibt. */
async function linieVersion(spiel) {
  if (Date.now() - LINIE.verT < 60000 || UI.modal) return;
  LINIE.verT = Date.now();
  try {
    const v = await API.call("GET", "version");
    if (!LINIE.app) LINIE.app = v.app;
    else if (v.app !== LINIE.app) return location.reload();
    if (!spiel && Date.now() - LINIE.geladen > 12 * 3600e3) location.reload();   // einmal am Tag frisch, nie mitten im Spiel
  } catch (e) { /* naechster Versuch in einer Minute */ }
}
/** TV: QR-Code fuers Tablet an der Linie. */
async function openLinieModal() {
  const info = await phoneInfo();
  if (!info) return toast("Konnte die Handy-Daten nicht laden.");
  const url = info.enabled && (info.linie_urls || [])[0], origin = url ? url.replace(/\/t\/.*$/, "") : "";
  const https = info.enabled && (info.linie_https || [])[0], zert = (info.zert_urls || [])[0];
  const n = (info.linie || {}).n || 0;
  const qrPlatz = (id, titel, text) => `<div class="stack" style="gap:6px;align-items:center;text-align:center;flex:1;min-width:240px"><b>${titel}</b><div id="${id}" style="display:grid;place-items:center">…</div><span class="hint" style="margin:0">${text}</span></div>`;
  const bg = openModal(`<span class="eyebrow">Tablet an der Linie · darf alles</span><h2>Tablet koppeln</h2>
    ${!info.enabled ? `<p class="muted">Die Handy-Steuerung ist aus. Schalte sie unter Optionen ein.</p>` : !url ? `<p class="muted">Der Dart-PC hat gerade kein WLAN/LAN. Ist er mit dem Router verbunden?</p>` :
    https ? `<div class="row" style="gap:18px;align-items:flex-start;justify-content:center;flex-wrap:wrap">
        ${qrPlatz("qrZert", "1. Einmal: Zertifikat", "Scannen, „Zulassen“. Dann Einstellungen › Profil geladen › Installieren. Danach Allgemein › Info › Zertifikatsvertrauenseinstellungen › „Dartrunde Heimnetz“ einschalten.")}
        ${qrPlatz("qrBox", "2. Koppeln", "Scannen, in Safari öffnen. Dann Teilen › „Zum Home-Bildschirm“ (Als Web-App öffnen: an).")}
      </div>
      <p style="margin:0">Dann startet Dartrunde mit einem Tipp aufs Symbol im Vollbild, und der Bildschirm bleibt an. Das Tablet darf alles wie dein Besitzer-Handy. Zeig den rechten Code nur dem Tablet.</p>
      <span class="hint">Android-Tablet ohne Zertifikat: <button class="btn ghost" type="button" data-a="android" style="padding:4px 12px">Code für Android</button></span>`
    : `<div id="qrBox" style="display:grid;place-items:center;margin:6px 0">…</div>
    <p style="margin:0">Am Tablet die Kamera öffnen, auf den Code halten und den Link öffnen (Android in Chrome, iPad in Safari). Am iPad danach Teilen › „Zum Home-Bildschirm“, dann startet es mit einem Tipp aufs Symbol. Das Tablet bleibt gekoppelt, zeigt im Spiel die große Ansicht für die Linie und darf alles wie dein Besitzer-Handy: Spiele starten, Spieler, Optionen. Zeig diesen Code nur dem Tablet.</p>
    <span class="hint">Nur Android: Damit der Bildschirm im Spiel wach bleibt, in Chrome unter <b>chrome://flags</b> bei „Insecure origins treated as secure“ diese Adresse eintragen: <b style="font-family:var(--font-mono)">${esc(origin)}</b></span>`}
    <span class="hint">${n ? `Gekoppelt: ${n} ${n === 1 ? "Tablet" : "Tablets"}${(info.linie || {}).online ? ", gerade online" : ""}.` : "Noch kein Tablet gekoppelt."}</span>
    <div class="actions"><button class="btn gold" data-a="ok">Fertig</button>${n ? `<button class="btn ghost" data-a="weg">Tablet abmelden</button>` : ""}</div>`, (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
  UI.modal.kind = "phone";
  bg.querySelector('[data-a="ok"]').onclick = closeModal;
  const weg = bg.querySelector('[data-a="weg"]');
  if (weg) weg.onclick = async () => { try { await API.call("POST", "remote/linie-weg"); toast("Tablet abgemeldet, der alte Code gilt nicht mehr"); closeModal(); } catch (e) { toast(e.message); } };
  const qr = (id, u, px) => qrSVG(u, px).then((svg) => { const b = bg.querySelector("#" + id); if (b) b.innerHTML = svg; }).catch(() => { const b = bg.querySelector("#" + id); if (b) b.textContent = ""; });
  if (https) { qr("qrBox", https, 230); if (zert) qr("qrZert", zert, 230); }
  else if (url) qr("qrBox", url, 260);
  const an = bg.querySelector('[data-a="android"]');
  if (an) an.onclick = () => { qr("qrBox", url, 230); an.closest(".hint").innerHTML = `Rechts steht jetzt der Code für Android (ohne https). Damit der Bildschirm wach bleibt, in Chrome unter <b>chrome://flags</b> bei „Insecure origins treated as secure“ eintragen: <b style="font-family:var(--font-mono)">${esc(origin)}</b>`; };
}
// ------------------------------------------------------------ Musik am Tablet (Home Assistant, z. B. JBL Link 500)
// Unten eine kleine Steuerzentrale: Cover, Titel, Interpret, Restzeit, zurueck/Pause/weiter, leiser/lauter.
// Antippen oeffnet alles: Lieblingssender, Radiosuche, Lautstaerke, Einrichtung.
const MUSIK = { st: null, t: 0, busy: false, uhr: null, sheet: false };
const MIC = {   // klare Symbole statt Emoji (die Schrift am Tablet hat nicht alle)
  zurueck: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z" fill="currentColor"/></svg>`,
  weiter: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z" fill="currentColor"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z" fill="currentColor"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>`,
};
const mmss = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
function musikRest(st) {
  if (!st || !st.dauer || st.pos == null) return null;
  const lauf = st.zustand === "playing" && st.pos_zeit ? (Date.now() - Date.parse(st.pos_zeit)) / 1000 : 0;
  const pos = Math.min(st.dauer, st.pos + Math.max(0, lauf));
  return { pos, rest: st.dauer - pos, anteil: pos / st.dauer };
}
async function musikTick(sofort) {
  const el = document.getElementById("lMusik"); if (!el) return;
  const st = MUSIK.st, warten = !st ? 0 : st.eingerichtet ? 2000 : 60000;
  if (MUSIK.busy || (!sofort && Date.now() - MUSIK.t < warten)) return;
  MUSIK.busy = true; MUSIK.t = Date.now();
  try { MUSIK.st = await API.call("GET", "musik/status"); } catch (e) { /* naechstes Mal */ }
  finally { MUSIK.busy = false; }
  musikMalen();
}
function musikMalen() {
  const el = document.getElementById("lMusik"); if (!el) return;
  const st = MUSIK.st;
  if (!st || !st.eingerichtet || LINIE.aus) { el.hidden = true; return; }
  el.hidden = false;
  const an = st.zustand === "playing", leer = !st.titel && !st.fehler;
  const unter = st.fehler ? st.fehler : leer ? (st.zustand === "off" || st.zustand === "idle" ? "Gerade aus. Antippen: Sender wählen" : st.app || "Bereit") : [st.interpret, st.album].filter(Boolean).join(" · ");
  const sig = JSON.stringify([st.titel, st.interpret, st.bild, st.zustand, st.laut, st.fehler, st.name]);
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig;
    el.innerHTML = `<button class="mcover" type="button" data-m="auf" aria-label="Musik öffnen">${st.bild ? `<img alt="" src="${esc(st.bild)}">` : `<span aria-hidden="true">♫</span>`}</button>
      <button class="mtext" type="button" data-m="auf"><b>${esc(st.titel || (st.fehler ? "Musik" : st.name))}</b><span class="muted">${esc(unter)}</span>
        <span class="mzeit"><span class="mbar"><i></i></span><span class="mrest"></span></span></button>
      <div class="mknoepfe"><button class="btn ghost" type="button" data-m="zurueck" aria-label="Zurück">${MIC.zurueck}</button><button class="btn ${an ? "gold" : ""}" type="button" data-m="pause" aria-label="${an ? "Pause" : "Abspielen"}">${an ? MIC.pause : MIC.play}</button><button class="btn ghost" type="button" data-m="weiter" aria-label="Weiter">${MIC.weiter}</button></div>
      <div class="mknoepfe mlaut"><button class="btn ghost" type="button" data-m="leiser" aria-label="Leiser">−</button><span class="mvol">${st.laut != null ? Math.round(st.laut * 100) + " %" : ""}</span><button class="btn ghost" type="button" data-m="lauter" aria-label="Lauter">+</button></div>`;
    el.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => b.dataset.m === "auf" ? musikSheet() : musikCmd({ was: b.dataset.m }));
  }
  musikUhr();
  clearInterval(MUSIK.uhr); MUSIK.uhr = setInterval(musikUhr, 1000);
}
function musikUhr() {
  const el = document.getElementById("lMusik"); if (!el || el.hidden) { clearInterval(MUSIK.uhr); return; }
  const r = musikRest(MUSIK.st), bar = el.querySelector(".mbar i"), t = el.querySelector(".mrest");
  if (!bar) return;
  el.querySelector(".mzeit").hidden = !r;
  if (r) { bar.style.width = (r.anteil * 100).toFixed(1) + "%"; t.textContent = "−" + mmss(r.rest); }
  const g = document.querySelector(".msheet .mrest"); if (g) g.textContent = r ? `${mmss(r.pos)} / ${mmss(MUSIK.st.dauer)}` : "";
}
async function musikCmd(b) {
  try { await API.call("POST", "musik/cmd", b); } catch (e) { toast(e.message); }
  setTimeout(() => musikTick(true).then(() => { if (MUSIK.sheet) musikSheetMalen(); }), 400);
}
function musikSheet() {
  MUSIK.sheet = true;
  const bg = openModal(`<div class="msheet" id="mSheet"></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.classList.add("sheet");
  if (UI.modal) UI.modal.kind = "musik";
  const zu = new MutationObserver(() => { if (!document.body.contains(bg)) { MUSIK.sheet = false; zu.disconnect(); } });
  zu.observe(document.body, { childList: true, subtree: true });
  musikSheetMalen();
}
function musikSheetMalen(suche) {
  const box = document.getElementById("mSheet"); if (!box) return;
  const st = MUSIK.st || {}, an = st.zustand === "playing";
  const sender = st.sender || [];
  box.innerHTML = `<div class="mkopf"><span class="mbild">${st.bild ? `<img alt="" src="${esc(st.bild)}">` : `<span aria-hidden="true">♫</span>`}</span>
      <div class="stack" style="gap:4px;text-align:left;min-width:0"><span class="eyebrow">Musik · ${esc(st.name || "Lautsprecher")}</span><h2 style="margin:0">${esc(st.titel || "Gerade nichts")}</h2>
      <span class="muted">${esc([st.interpret, st.album].filter(Boolean).join(" · ") || st.app || "")}</span><span class="mrest muted"></span></div></div>
    ${st.fehler ? `<div class="hwarn">${esc(st.fehler)}</div>` : ""}
    <div class="mgross"><button class="btn ghost big" data-m="zurueck" aria-label="Zurück">${MIC.zurueck}</button><button class="btn gold big" data-m="pause">${an ? MIC.pause + " Pause" : MIC.play + " Abspielen"}</button><button class="btn ghost big" data-m="weiter" aria-label="Weiter">${MIC.weiter}</button></div>
    <div class="mgross"><button class="btn ghost big" data-m="leiser">− Leiser</button><input type="range" min="0" max="100" step="1" value="${Math.round((st.laut || 0) * 100)}" id="mVol" aria-label="Lautstärke"><button class="btn ghost big" data-m="lauter">+ Lauter</button></div>
    <div id="mPlBox" hidden><span class="label" style="text-align:left">Meine Playlists</span><div class="msender" id="mPlListe"></div></div>
    <div class="myt"><a class="btn ${MUSIK.pl && MUSIK.pl.length ? "ghost" : "gold"} big" href="https://music.youtube.com/" target="_blank" rel="noopener">${MIC.play} YouTube Music öffnen</a>
      <span class="hint" style="text-align:left">In YouTube Music einen Titel oder eine Playlist starten, oben auf das Cast-Symbol tippen und „${esc(st.name || "den Lautsprecher")}“ wählen. Danach zurück zu Dartrunde: Cover, Titel, Pause, Weiter und Lautstärke gehen dann von hier.</span></div>
    <span class="label" style="text-align:left">Radio · Lieblingssender</span>
    <div class="msender">${sender.length ? sender.map((x) => `<button class="btn" data-play="${esc(x.url)}">${x.bild ? `<img alt="" src="${esc(x.bild)}" onerror="this.remove()">` : "📻"}<span>${esc(x.name)}</span></button>`).join("") : `<span class="muted">Noch keine. Unten suchen und mit ★ merken.</span>`}</div>
    <form class="row" id="mSuche" style="gap:10px"><input type="text" id="mQ" placeholder="Radiosender suchen, z. B. 1LIVE, Antenne, bigFM" value="${esc(suche || "")}" style="flex:1" autocomplete="off"><button class="btn" type="submit">Suchen</button></form>
    <div class="list" id="mTreffer"></div>
    <span class="hint" style="text-align:left">Spotify und andere Apps genauso: auf den Lautsprecher streamen, dann steht es hier und lässt sich steuern.</span>
    <div class="actions"><button class="btn ghost" data-a="setup">⚙ Einrichten</button><button class="btn gold" data-a="zu">Fertig</button></div>`;
  box.querySelectorAll("[data-m]").forEach((b) => b.onclick = () => musikCmd({ was: b.dataset.m }));
  box.querySelectorAll("[data-play]").forEach((b) => b.onclick = () => musikCmd({ was: "sender", url: b.dataset.play }));
  musikPlaylists(box);
  const vol = box.querySelector("#mVol"); vol.onchange = () => musikCmd({ was: "laut", wert: +vol.value / 100 });
  box.querySelector('[data-a="zu"]').onclick = closeModal;
  box.querySelector('[data-a="setup"]').onclick = () => { closeModal(); musikEinrichten(); };
  box.querySelector("#mSuche").onsubmit = async (e) => {
    e.preventDefault();
    const q = box.querySelector("#mQ").value, out = box.querySelector("#mTreffer");
    out.innerHTML = `<div class="empty">Suche …</div>`;
    try {
      const r = await API.call("GET", "musik/suche?q=" + encodeURIComponent(q));
      const merk = new Set(sender.map((x) => x.url));
      out.innerHTML = r.sender.length ? r.sender.map((x, i) => `<div class="item"><span class="t">${x.bild ? `<img alt="" src="${esc(x.bild)}" class="msicon" onerror="this.remove()">` : ""}<b>${esc(x.name)}</b> <span class="muted">${esc(x.land)}${x.info ? " · " + esc(x.info) : ""}</span></span>
        <span class="row" style="gap:8px"><button class="btn ghost" data-merk="${i}" ${merk.has(x.url) ? "disabled" : ""} aria-label="Merken">★</button><button class="btn gold" data-spiel="${i}">▶</button></span></div>`).join("") : `<div class="empty">Nichts gefunden.</div>`;
      out.querySelectorAll("[data-spiel]").forEach((b) => b.onclick = () => musikCmd({ was: "sender", url: r.sender[+b.dataset.spiel].url }));
      out.querySelectorAll("[data-merk]").forEach((b) => b.onclick = async () => {
        try { const x = r.sender[+b.dataset.merk], a = await API.call("POST", "musik/sender", x); MUSIK.st.sender = a.sender; b.disabled = true; toast("★ " + x.name + " gemerkt"); }
        catch (err) { toast(err.message); }
      });
    } catch (err) { out.innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
  };
  // Lange auf einen Lieblingssender halten: entfernen
  box.querySelectorAll("[data-play]").forEach((b) => { let t; b.addEventListener("pointerdown", () => { t = setTimeout(async () => { if (!confirm("Sender entfernen?")) return; try { const a = await API.call("POST", "musik/sender", { weg: b.dataset.play }); MUSIK.st.sender = a.sender; musikSheetMalen(); } catch (e) { toast(e.message); } }, 700); }); ["pointerup", "pointerleave", "pointercancel"].forEach((k) => b.addEventListener(k, () => clearTimeout(t))); });
  musikUhr();
}
/** Playlists aus Music Assistant (YouTube Music, Spotify ...): antippen = laeuft auf dem Lautsprecher.
 *  Die Liste wird gemerkt und im Hintergrund neu geholt. */
async function musikPlaylists(box) {
  const malen = () => {
    const w = box.querySelector("#mPlBox"), l = box.querySelector("#mPlListe"); if (!w || !l) return;
    const pl = MUSIK.pl || [];
    w.hidden = !pl.length;
    l.innerHTML = pl.map((x, i) => `<button class="btn" data-pl="${i}">${x.bild ? `<img alt="" src="${esc(x.bild)}" onerror="this.remove()">` : "🎵"}<span>${esc(x.name)}</span></button>`).join("");
    l.querySelectorAll("[data-pl]").forEach((b) => b.onclick = () => { const x = pl[+b.dataset.pl]; musikCmd({ was: "playlist", uri: x.uri }); toast("▶ " + x.name); });
  };
  malen();
  if (MUSIK.plT && Date.now() - MUSIK.plT < 60000) return;
  try { const r = await API.call("GET", "musik/playlists"); MUSIK.pl = r.playlists || []; MUSIK.plT = Date.now(); malen(); }
  catch (e) { /* ohne Music Assistant einfach keine Playlists */ }
}
/** Einrichtung: Home-Assistant-Adresse, Zugangsschluessel, welcher Lautsprecher. */
async function musikEinrichten() {
  let info = {}; try { info = await API.call("GET", "musik/einrichtung"); } catch (e) { toast(e.message); }
  const bg = openModal(`<span class="eyebrow">Musik</span><h2>Lautsprecher einrichten</h2>
    <p class="muted" style="margin:0;text-align:left">Die Musik läuft über Home Assistant. Dort einmal einen Schlüssel machen: unten links auf deinen Namen › Sicherheit › „Langlebige Zugangstoken“ › Token erstellen, Namen „Dartrunde“. Den Schlüssel hier einfügen. Er bleibt nur auf dem Dart-PC.</p>
    <label class="field" style="text-align:left"><span class="label">Home-Assistant-Adresse</span><input type="url" id="mUrl" value="${esc(info.url || "")}" placeholder="http://192.168.1.20:8123" autocomplete="off"></label>
    <label class="field" style="text-align:left"><span class="label">Zugangsschlüssel ${info.hat_key ? "(gespeichert, leer lassen = behalten)" : ""}</span><input type="password" id="mKey" autocomplete="off" placeholder="${info.hat_key ? "••••••••" : "eyJ…"}"></label>
    ${info.error ? `<div class="hwarn">${esc(info.error)}</div>` : ""}
    <label class="field" style="text-align:left"><span class="label">Lautsprecher</span><select id="mPl">${(info.players || []).length ? `<option value="">– bitte wählen –</option>` + info.players.map((p) => `<option value="${esc(p.id)}" ${p.id === info.player ? "selected" : ""}>${esc(p.name)}${/jbl/i.test(p.id) ? " (JBL)" : ""}${p.state === "unavailable" ? " · gerade nicht erreichbar" : ""}</option>`).join("") : `<option value="">Erst Adresse und Schlüssel speichern</option>`}</select></label>
    <div class="actions"><button class="btn gold" data-a="ok">Speichern</button><button class="btn ghost" data-a="x">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  if (isPhone()) bg.classList.add("sheet");
  bg.querySelector('[data-a="x"]').onclick = closeModal;
  bg.querySelector('[data-a="ok"]').onclick = async () => {
    const body = { url: bg.querySelector("#mUrl").value, player: bg.querySelector("#mPl").value };
    const k = bg.querySelector("#mKey").value.trim(); if (k) body.key = k;
    try {
      const r = await API.call("POST", "musik/einrichtung", body);
      if (!r.ok) return toast(r.error || "Nicht gespeichert");
      closeModal();
      if (r.error) { toast(r.error); return musikEinrichten(); }
      if (!r.player) { toast("Gespeichert. Jetzt den Lautsprecher wählen."); return musikEinrichten(); }
      toast("✓ Musik eingerichtet"); MUSIK.st = null; musikTick(true);
    } catch (e) { toast(e.message); }
  };
}
/** Online-Spiel: Live-Bild vom Board des Gegners auch am Tablet. Der TV sagt, welches Board
 *  gerade dran ist; das Bild kommt vom Dart-PC (online/bild), nach jedem Pfeil neu. */
async function linieLive(live) {
  if (!live || !live.site) { LINIE.liveSite = null; LINIE.liveData = null; const g = document.getElementById("lLiveGross"); if (g) g.remove(); return; }
  if (live.site !== LINIE.liveSite) { LINIE.liveSite = live.site; LINIE.liveN = -1; LINIE.liveData = null; }
  if (LINIE.liveBusy || Date.now() - (LINIE.liveT || 0) < 1200) return;
  LINIE.liveBusy = true; LINIE.liveT = Date.now();
  try {
    const r = await API.call("GET", `online/bild?site=${encodeURIComponent(live.site)}&since=${LINIE.liveN}`);
    if (r && r.data && LINIE.liveSite === live.site) {
      LINIE.liveN = r.n; LINIE.liveData = r.data;
      const b = document.getElementById("lLive");
      if (b) { let im = b.querySelector("img"); if (!im) { b.querySelector(".muted")?.remove(); im = document.createElement("img"); im.alt = ""; im.draggable = false; b.prepend(im); if (b.zoomNeu) b.zoomNeu(); } im.src = r.data; }
      const g = document.querySelector("#lLiveGross img"); if (g) g.src = r.data;
    }
  } catch (e) { /* naechster Versuch */ }
  finally { LINIE.liveBusy = false; }
}
function linieLiveGross() {
  if (!LINIE.liveData) return;
  const g = document.createElement("div"); g.id = "lLiveGross"; g.className = "llivegross";
  g.innerHTML = `<div class="llivez"><img alt="Live-Bild vom anderen Board" src="${LINIE.liveData}" draggable="false"><button class="btn ghost lzreset" type="button" hidden>Ganzes Bild</button></div><button class="btn gold big" type="button">Schließen</button>`;
  g.querySelector(".btn.gold").onclick = () => g.remove();
  zoomFlaeche(g.querySelector(".llivez"), { s: 1, x: 0, y: 0 });
  document.body.appendChild(g);
}
/** Bild in el mit zwei Fingern zoomen (bis 6-fach), mit einem Finger verschieben, doppelt tippen = ganzes Bild.
 *  z = {s, x, y} bleibt erhalten, auch wenn das Bild neu kommt oder die Ansicht neu gemalt wird. */
function zoomFlaeche(el, z) {
  const fing = new Map(); let start = null, tippT = 0;
  const knopf = el.querySelector(".lzreset");
  const begrenzen = () => {
    z.s = Math.min(6, Math.max(1, z.s));
    const mx = (el.clientWidth * (z.s - 1)) / 2, my = (el.clientHeight * (z.s - 1)) / 2;
    z.x = Math.min(mx, Math.max(-mx, z.x)); z.y = Math.min(my, Math.max(-my, z.y));
  };
  const malen = () => {
    begrenzen();
    const im = el.querySelector("img"); if (im) im.style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
    if (knopf) knopf.hidden = z.s <= 1.01;
  };
  const mitte = () => { const v = [...fing.values()], r = el.getBoundingClientRect();
    return { x: v.reduce((a, p) => a + p.x, 0) / v.length - r.left - r.width / 2, y: v.reduce((a, p) => a + p.y, 0) / v.length - r.top - r.height / 2 }; };
  const abst = () => { const [a, b] = [...fing.values()]; return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
  const neuStart = () => { start = { z: { ...z }, m: mitte(), d: abst() }; };
  el.style.touchAction = "none";
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId); fing.set(e.pointerId, { x: e.clientX, y: e.clientY }); neuStart();
    if (fing.size === 1) { const t = Date.now(); if (t - tippT < 300) { z.s = 1; z.x = 0; z.y = 0; malen(); } tippT = t; }
  });
  el.addEventListener("pointermove", (e) => {
    if (!fing.has(e.pointerId)) return;
    fing.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const m = mitte();
    if (fing.size >= 2 && start.d > 0) {
      // um den Punkt zwischen den Fingern zoomen
      const ns = Math.min(6, Math.max(1, start.z.s * abst() / start.d)), k = ns / start.z.s;
      z.s = ns; z.x = m.x - (start.m.x - start.z.x) * k; z.y = m.y - (start.m.y - start.z.y) * k;
    } else if (z.s > 1) { z.x = start.z.x + m.x - start.m.x; z.y = start.z.y + m.y - start.m.y; }
    malen();
  });
  const los = (e) => { fing.delete(e.pointerId); if (fing.size) neuStart(); };
  el.addEventListener("pointerup", los); el.addEventListener("pointercancel", los);
  el.addEventListener("wheel", (e) => { e.preventDefault(); z.s *= e.deltaY < 0 ? 1.15 : 1 / 1.15; malen(); }, { passive: false });
  if (knopf) knopf.onclick = () => { z.s = 1; z.x = 0; z.y = 0; malen(); };
  el.zoomNeu = malen;
  malen();
}
VIEWS.linie = function () {
  const view = $("#view");
  if (!isPhone()) { view.innerHTML = `<div class="empty">Die Tablet-Ansicht ist fürs Tablet an der Linie. Koppeln unter Optionen › Handy-Fernbedienung › Tablet an der Linie koppeln.</div>`; return; }
  if (!store("dartrunde.linie")) { store("dartrunde.linie", 1); phoneTabs(); }
  const vp = document.querySelector('meta[name="viewport"]');   // kein Zoomen aus Versehen
  if (vp) vp.content = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
  linieAlsAppVorbereiten();
  const L = { ver: -1, st: null, fails: 0, aus: false };
  view.innerHTML = `<div class="linie" id="lBox"><div class="lruhe"><span class="muted">Verbinde mit dem Dart-PC …</span></div></div>
    <div class="lmusik" id="lMusik" hidden></div>
    <div class="lnetz" id="lNetz" hidden><div><b>Dart-PC nicht erreichbar</b><span class="muted">Ist er an und im WLAN? Das Tablet verbindet sich von selbst wieder.</span></div></div>`;
  const box = () => $("#lBox");
  const ruhe = (inner) => `<div class="lruhe"><div class="stack">${inner}</div></div>`;
  const nichtGekoppelt = (abgelaufen) => {
    linieWach(false);
    box().innerHTML = ruhe(`<span class="eyebrow">Tablet an der Linie</span><h1>${abgelaufen ? "Nicht mehr gekoppelt" : "Noch nicht gekoppelt"}</h1>
      <p class="muted" style="margin:0">Am TV: Optionen › Handy-Fernbedienung › <b>Tablet an der Linie koppeln</b>. Dann den QR-Code mit diesem Tablet scannen.</p>
      <button class="btn ghost" id="lNormal">Als normales Handy nutzen</button>`);
    $("#lNormal").onclick = () => { store("dartrunde.linie", null); phoneTabs(); location.hash = "#pin"; };
  };
  /** Rechte Spalte (bei 501 und bei Spiele & Training gleich): Live-Bild vom anderen Board oder das Dartboard, Knoepfe, Kleines */
  const seite = (s, knoepfe, rundenId) => `<aside class="lside">
        ${s.live && s.live.dran ? `<div class="llive" id="lLive" role="img" aria-label="Live-Bild vom anderen Board, mit zwei Fingern zoomen">${LINIE.liveData && LINIE.liveSite === s.live.site ? `<img alt="" src="${LINIE.liveData}" draggable="false">` : `<span class="muted">Live-Bild kommt …</span>`}<span class="lbcap">${s.live.dran ? `<span class="dot"></span>Live: ` : "Zuletzt: "}${esc(s.live.name || "anderes Board")}</span><button class="btn ghost lzreset" type="button" hidden>Ganzes Bild</button><button class="btn ghost lgross" type="button" aria-label="Vollbild">⛶</button></div>` : `<div class="panel lbrett"><div class="boardwrap" id="lBrett">${boardSVG("lMarks")}</div></div>`}
        ${knoepfe ? `<div class="lact">${knoepfe}</div>` : ""}
        <div class="lklein">${rundenId ? `<button class="btn ghost" id="${rundenId}">Ältere Runden</button>` : ""}<button class="btn ghost" data-lcam><span class="em" aria-hidden="true">📷</span>Kameras</button><button class="btn ghost" id="lMehr">☰ Mehr</button></div>
      </aside>`;
  /** Nach dem Malen: Pfeile aufs Board, Live-Bild zoombar, "☰ Mehr". abbruch = { text, info, los(speichern) }, regeln = Spielart (Spiele & Training) */
  const binde = (b, darts, pid, abbruch, regeln) => {
    const lm = b.querySelector("#lMarks"); if (lm) lm.innerHTML = marksHTML(darts, pid);
    const lv = b.querySelector("#lLive");
    if (lv) { zoomFlaeche(lv, LINIE.lz || (LINIE.lz = { s: 1, x: 0, y: 0 })); lv.querySelector(".lgross").onclick = () => linieLiveGross(); }
    const mehr = b.querySelector("#lMehr"); if (!mehr) return;
    mehr.onclick = () => {
      const mb = openModal(`<span class="eyebrow">Tablet an der Linie</span><h2>Mehr</h2>
        <div class="lmenu"><a class="btn" href="#spieler" data-zu>📊 Spieler</a><a class="btn" href="#abend" data-zu>🐷 Abend</a><a class="btn" href="#optionen" data-zu>⚙ Optionen</a></div>
        <div class="lmenu"><a class="btn" href="#online" data-zu>🌐 Online</a><button class="btn" data-a="musik">♫ Musik</button><button class="btn" data-a="feier">🌙 Feierabend</button></div>
        <div class="lmenu"><a class="btn ghost" href="${KONTEN_MELDEN}" target="_blank" rel="noopener">💬 Idee oder Fehler melden</a><button class="btn ghost" data-a="aus">⏻ Dartrunde aus</button>${regeln ? `<button class="btn ghost" data-a="regeln">ⓘ Regeln</button>` : ""}${abbruch ? `<button class="btn ghost danger" data-a="abort">${abbruch.text}</button>` : ""}</div>
        <div class="actions"><button class="btn gold" data-a="x">Zurück zum Spiel</button></div>`, (k) => { if (k === "Escape") closeModal(); });
      mb.classList.add("sheet");
      mb.querySelectorAll("[data-zu]").forEach((a) => a.addEventListener("click", closeModal));
      mb.querySelector('[data-a="x"]').onclick = closeModal;
      mb.querySelector('[data-a="musik"]').onclick = () => { closeModal(); MUSIK.st && MUSIK.st.eingerichtet ? musikSheet() : musikEinrichten(); };
      mb.querySelector('[data-a="feier"]').onclick = () => { closeModal(); feierabendAsk(); };
      mb.querySelector('[data-a="aus"]').onclick = () => { closeModal(); linieAus(); L.dirty = true; paint(); };
      if (regeln) mb.querySelector('[data-a="regeln"]').onclick = () => { closeModal(); xInfo(regeln); UI.modal.el.classList.add("sheet"); };
      if (abbruch) mb.querySelector('[data-a="abort"]').onclick = () => { closeModal(); abbruchFrage({ ...abbruch.info, sheet: true, los: abbruch.los }); };
    };
  };
  const paint = () => {
    const b = box(); if (!b || UI.modal) return;   // waehrend ein Korrektur-Fenster offen ist, nichts verschieben
    const st = L.st, s = st && st.state, g = s && s.game, xg = s && s.xg && XDEFS[s.xg.kind] ? s.xg : null;
    const xLaeuft = !!(xg && (s.view === "#xspiel" || (!g && !xg.saved && xg.turns.length)));
    if (LINIE.aus) {
      const ios = istIOS();
      b.innerHTML = ruhe(`<span class="eyebrow">Tablet an der Linie</span><h1><span class="em" aria-hidden="true">⏻</span>Dartrunde ist aus</h1>
        <p class="muted" style="margin:0">Der Bildschirm geht jetzt wieder nach der normalen Zeit aus. ${ios
          ? (alsApp() ? "Vom unteren Rand nach oben wischen, dann bist du auf dem Home-Bildschirm und kannst das iPad ganz normal nutzen." : "Du kannst den Tab jetzt schließen.")
          + " Läuft „Geführter Zugriff“: erst dreimal die obere Taste drücken (bei iPads mit Home-Taste diese), Code eingeben, „Beenden“."
          : "Mit der Übersicht-Taste zu anderen Apps. Ist Chrome angeheftet: „Zurück“ und „Übersicht“ gleichzeitig halten."}</p>
        <span class="hint">Wieder an: das Dartrunde-Symbol antippen oder hier.</span>
        <button class="btn gold big" id="lWiederAn">Dartrunde wieder an</button>`);
      $("#lWiederAn").onclick = () => { LINIE.aus = false; LINIE.aktiv = Date.now(); L.dirty = true; paint(); linieVollbild(); };
      return;
    }
    const warn = (st && !st.tv_online ? `<div class="hwarn">Der TV antwortet nicht. Ist die App am Dart-PC offen?</div>` : "")
      + (st && st.scheibe ? `<div class="hwarn scheibe" role="alert"><b>Scheibe verdreht.</b> Treffer können danebenliegen. Scheibe gerade rücken, Pfeile raus, dann neu kalibrieren.<button class="btn gold" type="button" data-lcam>Jetzt neu kalibrieren</button></div>` : "");
    const bindCam = () => b.querySelectorAll("[data-lcam]").forEach((x) => x.onclick = camFixFromPhone);
    if (!s) { b.innerHTML = warn + ruhe(`<span class="muted">Warte auf den TV …</span>`); return; }
    if (s.night) {
      b.innerHTML = ruhe(`<span class="eyebrow">Feierabend</span><h1><span class="em" aria-hidden="true">🌙</span>Gute Nacht!</h1><span class="muted">Der Bildschirm geht gleich von selbst aus.</span>
        <button class="btn gold big" id="lNoNight">Doch weiterspielen</button>`);
      $("#lNoNight").onclick = () => remoteSend({ type: "feierabend_cancel" }).then(() => toast("Abgebrochen"));
      return;
    }
    if (xLaeuft) {   // Spiele & Training: dasselbe Tablet wie bei 501 (grosses Profilbild, Board, Live-Bild, ☰ Mehr)
      const { C, def, st, o, info, pi, hold, p, big, darts, prev, tile, ended, status, rank, rows } = xLage(xg, s, null);
      const knoepfe = ended ? `<button class="btn big" id="xhBack">Andere Spiele</button><button class="btn gold big" id="xhAgain">Nochmal</button>`
        : s.xg.fin ? `<button class="btn gold big" id="xhEnd">Jetzt werten</button>`
        : `<button class="btn big" id="xhUndo">↶ Rückgängig</button><button class="btn gold big" id="xhEnd">Runde beenden</button>`;
      b.innerHTML = `${warn}<div class="lgrid">
      <section class="panel lmain">
        <span class="eyebrow">${def.icon} ${esc(def.name)} · ${status}</span>
        ${ended ? `<h1 class="lende">${def.group === "spiel" && xg.players.length > 1 ? esc(xg.players[rank[0]].name) + " gewinnt" : "Fertig"}</h1>
        <div class="lrang">${rank.map((i, k) => `<div class="lrz${k === 0 ? " erst" : ""}"><b>${k + 1}.</b>${avatar(xg.players[i].id, xg.players[i].name)}<span class="lrname"><span>${esc(xg.players[i].name)}${honors(xg.players[i].id)}</span><small>${esc(def.sum(st, i, o))}</small></span></div>`).join("")}</div>` : `
        <div class="lwho">${avatar(p.id, p.name, "lav")}<div class="lwer"><b class="hname${[...p.name].length > 12 ? " lang" : ""}"><span>${esc(p.name)}</span></b>${honors(p.id)}<span class="lrest">${esc(String(big.v))}</span></div></div>
        <span class="hint">${esc(big.l || "")} · ${def.line(st, pi, o)}</span>
        ${!hold && !C.over && def.aim ? (() => { const w = def.extra(st, pi, info); return w ? `<div class="hway checkout">${w}</div>` : ""; })() : ""}
        <div class="ltiles">${[0, 1, 2].map(tile).join("")}</div>
        ${prev ? `<div class="hprev"><span class="muted">Letzte Runde ${esc(xg.players[prev.pi].name)}:</span> ${xg.turns[prev.ti].map((d, i) => `<button class="chip" data-xed="${prev.ti}:${i}">${label(d)}</button>`).join("")}</div>` : ""}
        <span class="hint">${darts.length || prev ? "Falsch erkannt? Pfeil antippen." : "Die Kamera zählt. Fehlt ein Pfeil, tippe auf „+ fehlt“."}</span>`}
        ${ended ? "" : `<div class="hlist">${rows}</div>`}
      </section>
      ${seite(s, knoepfe, ended ? "" : "xhRounds")}</div>`;
      bindPhoneX(b, xg); bindCam();
      binde(b, darts, p.id, ended ? null : { text: "Spiel abbrechen", info: xAbbruchInfo(xg), los: (speichern) => remoteSend({ type: "xquit", abort: true, save: speichern }) }, xg.kind);
      return;
    }
    if (!g) {
      b.innerHTML = warn + ruhe(`<span class="eyebrow">Tablet an der Linie</span><h1>Gerade läuft kein Spiel</h1>
        <div class="lmenu"><a class="btn gold big" href="#start">＋ Neues Spiel</a><a class="btn big" href="#spiele"><span class="em" aria-hidden="true">🎯</span>Spiele &amp; Training</a><a class="btn big" href="#online"><span class="em" aria-hidden="true">🌐</span>Online</a></div>
        <div class="lmenu"><a class="btn ghost" href="#spieler"><span class="em" aria-hidden="true">📊</span>Spieler</a><a class="btn ghost" href="#abend"><span class="em" aria-hidden="true">🐷</span>Abend</a><a class="btn ghost" href="#optionen"><span class="em" aria-hidden="true">⚙</span>Optionen</a><button class="btn ghost" id="lMusikBtn"><span class="em" aria-hidden="true">♫</span>Musik</button></div>
        <div class="lmenu"><button class="btn ghost" data-lcam><span class="em" aria-hidden="true">📷</span>Kameras</button><button class="btn ghost" id="lNight"><span class="em" aria-hidden="true">🌙</span>Feierabend</button><button class="btn ghost" id="lAus"><span class="em" aria-hidden="true">⏻</span>Dartrunde aus</button></div>
        <a class="hmelden" href="${KONTEN_MELDEN}" target="_blank" rel="noopener">💬 Idee oder Fehler melden</a>
        <span class="hint">${istIOS() && !alsApp() ? "Fürs iPad: unten oder oben auf Teilen tippen › „Zum Home-Bildschirm“. Dann startet Dartrunde mit einem Tipp aufs Symbol ohne Safari-Leisten." : "Der Bildschirm bleibt an, solange Dartrunde offen ist. „Dartrunde aus“ oder Feierabend gibt das Gerät frei."}</span>`);
      bindCam(); $("#lNight").onclick = feierabendAsk; $("#lAus").onclick = () => { linieAus(); L.dirty = true; paint(); };
      $("#lMusikBtn").onclick = () => (MUSIK.st && MUSIK.st.eingerichtet ? musikSheet() : musikEinrichten());
      return;
    }
    GAME = g;   // nur zum Rechnen, das Tablet speichert nichts
    const S = gameState(), cur = S.cur, legIdx = GAME.legs.length - 1;
    const hold = s.hold && s.hold.leg === legIdx && cur.winner === null ? s.hold : null;
    const pi = hold ? hold.pi : cur.winner !== null ? cur.winner : cur.cur;
    const ti = (() => { for (let i = cur.turns.length - 1; i >= 0; i--) if (cur.turns[i].pi === pi) return i; return -1; })();
    const t = ti >= 0 ? cur.turns[ti] : null;
    const showTurn = t && (!t.complete || hold || cur.winner !== null) ? t : null;
    const rem = showTurn ? showTurn.rem : cur.players[pi].rem;
    const darts = showTurn ? showTurn.darts : [];
    const ways = cur.winner === null && !hold && cur.players[pi].opened ? checkoutWays(rem, 3 - darts.length, S.st.outMode, nextThrower(pi).id) : [];
    const who = nextThrower(pi), legWon = cur.winner !== null && S.matchWinner === null;
    const canAdd = cur.winner === null && !hold && darts.length < 3;
    let prevTi = -1;
    if (!darts.length) for (let i = cur.turns.length - 1; i >= 0; i--) if (cur.turns[i].complete && cur.turns[i].darts.length) { prevTi = i; break; }
    const prevT = prevTi >= 0 ? cur.turns[prevTi] : null;
    const tile = (i) => darts[i] ? `<button class="htile on ${darts[i].m === 3 ? "t" : ""} ${darts[i].s === 0 ? "miss" : ""} ${darts[i].doubt ? "doubt" : ""}" data-ed="${i}"><small>Pfeil ${i + 1}</small>${label(darts[i])}${darts[i].doubt ? `<span class="alt">${doubtAlt(darts[i]) ? "oder " + label(doubtAlt(darts[i])) : "unsicher"}</span>` : ""}</button>`
      : canAdd && i === darts.length ? `<button class="htile add" data-add="1"><small>Pfeil ${i + 1}</small>+ fehlt</button>` : `<span class="htile"><small>Pfeil ${i + 1}</small>·</span>`;
    const status = cur.winner !== null ? (s.finishPending ? "Check-out? Pfeile ziehen, dann zählt es" : "Leg gewonnen") : hold ? "Pfeile ziehen · dann " + esc(GAME.players[cur.cur].name) : "An der Linie";
    const knoepfe = s.modal === "match" ? `<button class="btn gold big" id="lSave">Fertig</button><button class="btn big" id="lRematch">Revanche</button>`
      : legWon ? `<button class="btn ghost big" id="lUndo">↶ Check-out zurück</button><button class="btn gold big" id="lNext">Nächstes Leg ▶</button>`
      : !s.modal && S.matchWinner === null ? `<button class="btn big" id="lUndo">↶ Rückgängig</button><button class="btn gold big" id="lEnd">Runde beenden</button>` : "";
    b.innerHTML = `${warn}<div class="lgrid">
      <section class="panel lmain">
        <span class="eyebrow">${status} · Leg ${GAME.legs.length}</span>
        <div class="lwho">${avatar(who.id, who.name, "lav")}<div class="lwer"><b class="hname${[...who.name].length > 12 ? " lang" : ""}"><span>${esc(who.name)}</span></b>${honors(who.id)}<span class="lrest">${rem}</span></div></div>
        ${ways.length ? `<div class="hway"><span class="label">Checkout</span><b>${ways[0].map(coLabel).join(" · ")}</b></div>` : ""}
        <div class="ltiles">${[0, 1, 2].map(tile).join("")}</div>
        ${prevT ? `<div class="hprev"><span class="muted">Letzte Runde ${esc(GAME.players[prevT.pi].name)}:</span> ${prevT.darts.map((d, i) => `<button class="chip" data-edp="${i}">${label(d)}</button>`).join("")} <b>${prevT.bust ? "Busted" : prevT.score}</b></div>` : ""}
        <span class="hint">${darts.length || prevT ? "Falsch erkannt? Pfeil antippen." : "Die Kamera zählt. Fehlt ein Pfeil, tippe auf „+ fehlt“."}</span>
      </section>
      ${seite(s, knoepfe, "lRounds")}</div>`;
    const ed = (tt, tIdx, di) => phoneFix(tt, di, (d) => remoteSend({ type: "edit", leg: legIdx, ti: tIdx, di, ...d }).then(() => toast(`Geändert: ${label(tt.darts[di])} → ${label(d)}`)));
    b.querySelectorAll("[data-ed]").forEach((x) => x.onclick = () => ed(t, ti, +x.dataset.ed));
    b.querySelectorAll("[data-edp]").forEach((x) => x.onclick = () => ed(prevT, prevTi, +x.dataset.edp));
    const add = b.querySelector("[data-add]");
    if (add) add.onclick = () => phoneFix({ pi: cur.cur, darts: [], turnNo: 0 }, darts.length, (d) => remoteSend({ type: "dart", ...d }));
    const on = (id, f) => { const el = b.querySelector(id); if (el) el.onclick = f; };
    on("#lNext", () => remoteSend({ type: "nextleg" }));
    on("#lSave", () => remoteSend({ type: "finish", rematch: false }));
    on("#lRematch", () => remoteSend({ type: "finish", rematch: true }));
    on("#lUndo", () => remoteSend({ type: "undo" }));
    on("#lEnd", () => remoteSend({ type: "end" }));
    on("#lRounds", () => phoneRounds(legIdx));
    binde(b, darts, who.id, { text: "Spiel abbrechen", info: spielAbbruchInfo(GAME), los: (speichern) => remoteSend({ type: "abort", save: speichern }) });
    bindCam();
  };
  const lBox = box(), aktiv = () => document.body.contains(lBox);
  /** Alle 500 ms, unabhaengig vom Spielstand: Live-Bild, Musik, neue Version, Bildschirm wach halten */
  const neben = () => {
    if (!aktiv()) { clearInterval(iv); linieWach(false); return; }
    if (!L.st || L.aus) return;
    const s = L.st.state, spiel = !!(s && !s.night && (s.game || s.xg));
    linieVersion(spiel);
    if (spiel) LINIE.aktiv = Date.now();
    linieLive(s && s.live);
    musikTick();
    // Bildschirm an, solange Dartrunde offen ist. Nur Feierabend und "Dartrunde aus" geben frei.
    linieWach(!LINIE.aus && !(s && s.night));
  };
  const tick = async () => {
    try {
      const warte = L.dirty || L.aus || LINIE.neu || UI.modal ? -1 : L.ver;   // Korrektur offen: wie bisher alle 500 ms
      const st = await API.call("GET", "remote/state?warte=" + warte);
      if (!aktiv()) return false;
      L.fails = 0; $("#lNetz").hidden = true; API.needLogin = false;
      LINIE.st = st.state || null;
      if (st.ver !== L.ver || !!st.tv_online !== !!(L.st && L.st.tv_online) || !!st.scheibe !== !!(L.st && L.st.scheibe) || L.dirty || L.aus || LINIE.neu) {
        const neu = st.ver !== L.ver;
        L.ver = st.ver; L.st = st; L.dirty = !!UI.modal; L.aus = false; LINIE.neu = false; paint(); neben();
        return neu;
      }
      L.st = st;
    } catch (e) {
      if (e.status === 401 || e.status === 403) { if (!L.aus) nichtGekoppelt(L.st !== null || L.ver !== -1); L.aus = true; L.ver = -1; return false; }
      if (++L.fails >= 6) $("#lNetz").hidden = false;   // 3 Sekunden ohne Antwort
    }
    return false;
  };
  const iv = setInterval(neben, 500);
  stateSchleife(aktiv, tick);
};

// Handy: "Ich" - wer bin ich, eigenes Profil, Selfie, "Ich spiel mit"
VIEWS.ich = async function () {
  const view = $("#view");
  await loadPlayers();
  const me = myId();
  if (me) {
    await VIEWS.profil(me);
    const top = view.querySelector(".stack"); if (!top) return;
    const bar = document.createElement("div"); bar.className = "panel row mebar";
    bar.innerHTML = `<button class="btn gold" id="meJoin">Ich spiel mit</button><button class="btn" id="mePhoto"><span class="em" aria-hidden="true">📷</span>Profilbild</button><button class="btn ghost" id="meSwitch">Ich bin jemand anderes</button>`;
    top.prepend(bar);
    const back = top.querySelector(".back"); if (back) back.remove();
    $("#meJoin").onclick = () => remoteSend({ type: "join", id: me }).then((r) => r && toast("Du stehst am TV auf der Liste"));
    $("#mePhoto").onclick = () => openPhotoModal(me, () => VIEWS.ich());
    $("#meSwitch").onclick = () => { store("dartrunde.me", null); VIEWS.ich(); };
    const up = document.createElement("div"); up.innerHTML = updatePanel(); if (up.firstElementChild) up.firstElementChild.dataset.pt = "ueberblick"; top.appendChild(up.firstElementChild); bindUpdatePanel(top); { const lp = document.createElement("div"); lp.innerHTML = lernPanel(); if (lp.firstElementChild) lp.firstElementChild.dataset.pt = "ueberblick"; top.appendChild(lp.firstElementChild); bindLernPanel(top); }
    return;
  }
  const list = Object.values(PLAYERS).filter((p) => !p.kopie).sort((a, b) => a.name.localeCompare(b.name, "de"));
  view.innerHTML = `<div class="phone stack">
    <div class="stack" style="gap:6px"><span class="eyebrow">Auf diesem Handy</span><h1 class="vt">Wer bist du?</h1><span class="hint">Einmal antippen. Das Handy merkt es sich und zeigt dir dann dein Profil.</span></div>
    <div class="pgrid">${list.map((p) => `<button class="pcard" data-me="${p.id}">${avatar(p.id, p.name, "lg")}<b>${esc(p.name)}</b></button>`).join("") || `<div class="empty">Noch keine Spieler.</div>`}</div>
    <section class="panel stack"><h2 class="h3">Neu dabei?</h2>
      <form class="row" id="meNew"><input type="text" id="meName" placeholder="Dein Name" maxlength="30" style="flex:1" autocomplete="off" enterkeyhint="done"><button class="btn gold" type="submit">Anlegen</button></form>
      <span class="hint">Danach kannst du direkt ein Selfie als Profilbild machen.</span></section>
  </div>`;
  view.querySelectorAll("[data-me]").forEach((b) => b.onclick = () => { store("dartrunde.me", +b.dataset.me); VIEWS.ich(); });
  $("#meNew").onsubmit = async (e) => {
    e.preventDefault();
    try { const p = await API.createPlayer($("#meName").value); await loadPlayers(); store("dartrunde.me", p.id); toast(`Willkommen, ${p.name}!`); openPhotoModal(p.id, () => VIEWS.ich()); VIEWS.ich(); }
    catch (err) { toast(err.message); }
  };
};

/** Handy: Spielerliste mit Fotos und den wichtigsten Zahlen. */
async function phonePlayers(view, stats) {
  const me = myId();
  const sorted = stats.slice().sort((a, b) => (b.id === me) - (a.id === me) || (b.darts ? b.average : -1) - (a.darts ? a.average : -1));
  view.innerHTML = `<div class="phone stack">
    <div class="stack" style="gap:6px"><h1 class="vt">Die Dartrunde</h1><span class="hint">Aufs Bild tippen für ein neues Foto, auf den Namen für Statistik, Abzeichen und Duelle.</span></div>
    <div class="list">${sorted.map((s) => `<div class="item pitem ${s.id === me ? "me" : ""}">${s.online ? `<span class="avbtn">${avatar(s.id, s.name, "lg")}</span>` : `<button class="avbtn" data-photo="${s.id}" aria-label="Foto von ${esc(s.name)} ändern">${avatar(s.id, s.name, "lg")}</button>`}
      <a class="plink t" href="#profil/${s.id}"><b>${esc(s.name)}${honors(s.id)}</b>${s.online ? ` <span class="otag">Online</span>` : ""}<br><span class="muted">${s.games}&nbsp;Spiele · ${s.wins}&nbsp;Siege${s.darts ? " · Ø&nbsp;" + fmt1(s.average) : ""}${s.s180 ? " · " + s.s180 + "×&nbsp;180" : ""}</span></a><span class="muted">›</span></div>`).join("") || `<div class="empty">Noch keine Spieler angelegt.</div>`}</div>
    <section class="panel stack"><h2 class="h3">Neuer Spieler</h2>
      <form class="row" id="addP"><input type="text" id="addName" placeholder="Name" maxlength="30" style="flex:1" autocomplete="off"><button class="btn" type="submit">Anlegen</button></form></section>
    <a class="btn ghost" href="#rekorde">Ehrentafel mit allen Rekorden</a>
  </div>`;
  view.querySelectorAll("[data-photo]").forEach((b) => b.onclick = () => openPhotoModal(+b.dataset.photo, () => VIEWS.spieler()));
  $("#addP").onsubmit = async (e) => { e.preventDefault(); try { const p = await API.createPlayer($("#addName").value); await loadPlayers(); openPhotoModal(p.id, () => VIEWS.spieler()); } catch (err) { toast(err.message); } };
  // Konten: Besitzer-Handy bekommt "Gerade dabei" mit Gast hinzufuegen/zulassen; Gaeste legen keine Spieler an
  API.call("GET", "remote/whoami").then((w) => {
    const ph = view.querySelector(".phone"); if (!ph) return;
    if (!(w.rechte || {}).spieler) {
      const f = view.querySelector("#addP"); if (f) f.closest("section").remove();
      // ohne "Spieler verwalten" nur das eigene Bild aendern
      const ich = w.spieler && w.spieler.id;
      view.querySelectorAll("[data-photo]").forEach((b) => { if (+b.dataset.photo !== ich) { b.onclick = null; b.disabled = true; b.removeAttribute("aria-label"); } });
      const h = view.querySelector(".phone .hint"); if (h) h.textContent = "Auf dein Bild tippen für ein neues Foto, auf einen Namen für Statistik, Abzeichen und Duelle.";
      return;
    }
    const box = document.createElement("div"); ph.insertBefore(box, ph.children[1] || null); geradeDabeiPanel(box, true, w.rolle === "besitzer");
  }).catch(() => {});
}
VIEWS.rekorde = async function () {
  const view = $("#view");
  const stats = await API.stats(); await loadPlayers(); computeHonors(stats);
  view.innerHTML = `<div class="phone stack"><a href="#spieler" class="back">← Spieler</a><h2>Ehrentafel</h2><div class="records">${RECORDS.map((r) => `<div class="record"><span class="eyebrow"><i class="ricon">${r.icon}</i> ${r.name}</span><span class="v">${r.v == null ? "–" : r.show ? r.show(r.v) : r.v}${r.v != null && r.unit ? `<small style="font-size:1rem"> ${r.unit}</small>` : ""}</span><span class="w">${r.who.length ? r.who.map((x) => esc(x.name)).join(" & ") : "Noch offen"}</span></div>`).join("")}</div></div>`;
};

/** Abendwertung als Bild (zum Teilen in der WhatsApp-Gruppe). */
async function eveningImage(e, nm) {
  const W = 1080, rows = e.ranked.slice(0, 12), H = 600 + rows.length * 74 + 110;
  const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  const g = x.createRadialGradient(W / 2, 0, 50, W / 2, 0, H); g.addColorStop(0, "#3a1040"); g.addColorStop(1, "#0c0711");
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const font = (w, s, f = "Figtree, system-ui, sans-serif") => { x.font = `${w} ${s}px ${f}`; };
  const disp = "'Bricolage Grotesque', Figtree, system-ui, sans-serif";
  x.textAlign = "center"; x.fillStyle = "#ff4fc0"; font(700, 30); x.fillText("DARTRUNDE · ABENDWERTUNG", W / 2, 70);
  x.fillStyle = "#fdf0fb"; font(500, 30); x.fillText(new Date(e.ts * 1000).toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "long", year: "numeric" }) + ` · ${e.games} ${e.games === 1 ? "Spiel" : "Spiele"}`, W / 2, 116);
  const img = (id) => new Promise((res) => { const u = photoUrl(PLAYERS[id]); if (!u) return res(null); const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = u; });
  const face = async (id, cx, cy, r, col) => {
    x.save(); x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.closePath();
    const im = await img(id);
    if (im) { x.clip(); x.drawImage(im, cx - r, cy - r, r * 2, r * 2); }
    else { x.fillStyle = "#22152b"; x.fill(); x.fillStyle = "#fdf0fb"; font(800, r * .8, disp); x.textBaseline = "middle"; x.fillText(nm(id).slice(0, r > 40 ? 2 : 1).toUpperCase(), cx, cy + 4); x.textBaseline = "alphabetic"; }
    x.restore(); x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.lineWidth = 8; x.strokeStyle = col; x.stroke();
  };
  const hero = async (p, cx, title, col) => {
    await face(p.id, cx, 260, 100, col);
    x.fillStyle = col; font(700, 30); x.fillText(title, cx, 410);
    x.fillStyle = "#fdf0fb"; font(800, 52, disp); x.fillText(nm(p.id), cx, 466);
    x.fillStyle = "#c9b3cf"; font(500, 28); x.fillText("Ø " + fmt1(p.avg), cx, 504);
  };
  if (e.king && e.sau) { await hero(e.king, W * .28, "👑 KÖNIG", "#ff4fc0"); await hero(e.sau, W * .72, "🐖 SAU", "#3fdcff"); }
  else if (e.king) await hero(e.king, W / 2, "👑 KÖNIG DES ABENDS", "#ff4fc0");
  let y = 560;
  x.textAlign = "left"; x.fillStyle = "#c9b3cf"; font(600, 24);
  x.fillText("#", 70, y); x.fillText("SPIELER", 130, y); x.textAlign = "right"; x.fillText("SIEGE", 700, y); x.fillText("Ø", 860, y); x.fillText("180", 1010, y);
  y += 20;
  for (const [i, p] of rows.entries()) {
    const top = y + 10;
    x.fillStyle = e.king && p.id === e.king.id ? "rgba(255,79,192,.18)" : e.sau && p.id === e.sau.id ? "rgba(63,220,255,.14)" : "rgba(23,14,29,.85)";
    x.beginPath(); x.roundRect ? x.roundRect(50, top, W - 100, 62, 16) : x.rect(50, top, W - 100, 62); x.fill();
    const by = top + 42;
    x.textAlign = "left"; x.fillStyle = "#c9b3cf"; font(700, 28); x.fillText(String(i + 1), 72, by);
    await face(p.id, 152, top + 31, 22, "#3a2443");
    x.fillStyle = "#fdf0fb"; font(700, 32); x.fillText(nm(p.id) + (e.king && p.id === e.king.id ? " 👑" : e.sau && p.id === e.sau.id ? " 🐖" : ""), 190, by);
    x.textAlign = "right"; font(600, 30); x.fillText(String(p.wins), 700, by); x.fillText(fmt1(p.avg), 860, by); x.fillText(String(p.s180 || "–"), 1010, by);
    y += 74;
  }
  x.textAlign = "center"; x.fillStyle = "#ff4fc0"; font(600, 24); x.fillText("🐷 Oink! Bis zum nächsten Mal.", W / 2, H - 40);
  return c;
}
async function shareEvening(e, nm) {
  const c = await eveningImage(e, nm);
  const url = c.toDataURL("image/png"), name = `abendwertung-${e.key}.png`;
  // Teilen-Menue gibt es nur ueber HTTPS; im Heimnetz klappt dafuer "lange drauf druecken"
  try {
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    const file = new File([blob], name, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: "Abendwertung" }); return; }
  } catch (err) { if (err && err.name === "AbortError") return; }
  const bg = openModal(`<span class="eyebrow">Abendwertung als Bild</span><img src="${url}" alt="Abendwertung" style="width:100%;border-radius:14px">
    <span class="hint">${isPhone() ? "Lange auf das Bild drücken, dann „Teilen“ oder „Sichern“." : "Bild herunterladen und verschicken."}</span>
    <div class="actions"><a class="btn gold" href="${url}" download="${name}">Herunterladen</a><button class="btn ghost" data-a="x">Schließen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.querySelector('[data-a="x"]').onclick = closeModal;
}

