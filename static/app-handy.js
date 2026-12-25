"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Handy-Fernbedienung, Mitspieler-Handy, Ansager-Stimme
// ------------------------------------------------------------ Start
// ------------------------------------------------------------ Handy-Fernbedienung
/** Laeuft diese Seite auf einem Handy im WLAN (nicht auf dem Dart-PC selbst)? */
function isPhone() { return API.mode === "server" && !["localhost", "127.0.0.1", "[::1]", ""].includes(location.hostname); }
/** Wer am Handy ist (Spieler-ID, nur auf diesem Handy gemerkt). */
function myId() { const id = +store("dartrunde.me"); return id && PLAYERS[id] ? id : null; }
async function remoteSend(cmd) {
  try {
    const r = await API.call("POST", "remote/cmd", cmd);
    if (!r.tv_online) toast("Gesendet, aber der TV antwortet gerade nicht. Läuft die App dort?");
    return r;
  } catch (e) { if (e.status === 401) { API.needLogin = true; location.hash = "#pin"; } else toast("Nicht gesendet: " + e.message); }
}
// TV: Spielstand fuer das Handy ablegen (kurz gebuendelt: was in einem Schritt passiert, geht in einem Paket raus)
let _pushT = null;
function pushState() {
  if (API.mode !== "server" || isPhone()) return;
  clearTimeout(_pushT);
  _pushT = setTimeout(() => {
    API.call("PUT", "remote/state", { game: GAME, xg: XG && XDEFS[XG.kind] ? { ...XG, hold: XUI.hold ? XUI.hold.ti : null, fin: !!XUI.finPending } : null, hold: UI.hold ? { pi: UI.hold.pi, leg: UI.hold.leg } : null, finishPending: !!UI.finishPending, legLeft: UI.legAt ? Math.max(0, Math.round((UI.legAt - Date.now()) / 1000)) : 0, modal: UI.modal ? UI.modal.kind || "other" : null, show: !!UI.showtime, night: !!UI.night, view: location.hash, spz: UI.spzFrage || null, live: liveFuersTablet() }).catch(() => {});
  }, 30);
}
/** Handy und Tablet: Spielstand vom TV holen, sobald er sich aendert. Die Abfrage schickt den bekannten Stand mit
 *  (?warte=), der Dart-PC antwortet erst bei einem neuen (oder nach hoechstens 2,5 s). So ist jeder Pfeil gleich da,
 *  nicht erst beim naechsten Abfragen alle 500 ms.
 *  tick() gibt true zurueck, wenn ein neuer Stand kam: dann sofort weiter, sonst hoechstens alle 500 ms (alter Dart-PC, Fehler). */
function stateSchleife(aktiv, tick) {
  (async () => {
    while (aktiv()) {
      const t0 = Date.now();
      let neu = false;
      try { neu = await tick(); } catch (e) { /* tick kuemmert sich selbst */ }
      const rest = 500 - (Date.now() - t0);
      if (!neu && rest > 0) await new Promise((r) => setTimeout(r, rest));
    }
  })();
}
// TV: Befehle vom Handy abholen und ausfuehren. Wie beim Spielstand (stateSchleife) wartet der Dart-PC mit der Antwort,
// bis ein Befehl kommt (hoechstens 2,5 s), statt dass der TV alle 350 ms fragt. So ist jeder Tipp am Handy sofort am TV.
// Haengt eine Abfrage (WLAN/Server weg), bricht der TV sie nach 8 s ab und fragt neu.
const REM = { since: -1 };
async function remotePoll() {
  if (API.mode !== "server" || isPhone()) return false;
  const ab = new AbortController(), halt = setTimeout(() => ab.abort(), 8000);
  try {
    const r = await API.call("GET", "remote/poll?since=" + Math.max(0, REM.since) + (REM.since < 0 ? "" : "&warte=1"), undefined, ab.signal);
    if (REM.since < 0 || r.last < REM.since) { REM.since = r.last; pushState(); return true; } // Alte Befehle beim Start nicht ausfuehren; nach Server-Neustart Stand neu schicken
    for (const c of r.cmds) { REM.since = Math.max(REM.since, c.id); try { runRemote(c); } catch (e) { console.error(e); } }
    REM.since = Math.max(REM.since, r.last);   // auch abgelaufene Befehle (> 30 s) als gesehen merken, sonst kaeme die Antwort immer sofort
    return r.cmds.length > 0;
  } catch (e) { return false; /* Server kurz weg: in 0,5 s nochmal */ }
  finally { clearTimeout(halt); }
}
function runRemote(c) {
  activity();
  const toGame = () => { if (GAME && location.hash !== "#spiel") location.hash = "#spiel"; };
  if (c.type === "gast_anfrage") { setTimeout(einladungPruefen, 300); return; }
  if (c.type === "pfeile_neu") { API.settings().then((s) => { SETTINGS = { ...SETTINGS, ...s }; if ((location.hash || "").startsWith("#spieler")) route(); }).catch(() => {}); return; }
  if (c.type === "settings_neu") { API.settings().then((st) => { SETTINGS = { ...SETTINGS, ...st }; applyScreen(); if ((location.hash || "") === "#optionen") VIEWS.optionen(); }).catch(() => {}); return; }
  if (c.type === "board_name") { API.settings().then((s) => { SETTINGS = { ...SETTINGS, ...s }; if ((location.hash || "") === "#online") VIEWS.online(); }).catch(() => {}); return; }
  if (c.type === "paired") {
    if (UI.modal && UI.modal.kind === "phone") closeModal();
    toast(c.linie ? "📱 Tablet an der Linie verbunden" : "📱 Handy verbunden"); Sound.pop();
    return;
  }
  if (c.type === "voice_changed" || c.type === "voice_sample") { // Stimme am Handy geaendert: Einstellungen holen, Ansagen erzeugen
    API.settings().then((st) => { SETTINGS = { ...SETTINGS, ...st }; Caller.stop(); Caller.prewarm(); if (c.type === "voice_sample") setTimeout(() => (c.kind ? Caller.sampleKind(c.kind) : Caller.sample()), 1500); }).catch(() => { /* egal */ });
    return;
  }
  if (c.type === "join") { // "Ich spiel mit" vom Handy: fuers naechste Spiel vormerken
    loadPlayers().then(() => {
      const p = PLAYERS[+c.id]; if (!p) return;
      if (!UI.setup.order.includes(p.id)) { UI.setup.order.push(p.id); saveSetup(); }
      toast(GAME ? `📱 ${p.name} ist beim nächsten Spiel dabei` : `📱 ${p.name} spielt mit`); Sound.pop();
      if (!GAME && (location.hash || "#start") === "#start") VIEWS.start();
    });
    return;
  }
  if (c.type === "start" && c.game) {
    closeModal(); if (UI.showtime) FX.endShowtime(false);
    if (c.game.online && isOnlineX()) { ONL.applying = true; XG = null; xSave(); ONL.applying = false; }
    GAME = c.game; saveCurrent(); location.hash = "#spiel"; renderGame(); gameIntro(); toast("📱 Spiel vom Handy gestartet");
    return;
  }
  if (c.type === "ceremony") {
    closeModal(); if (UI.showtime) FX.endShowtime(false);
    HIST.load(true).then((games) => { const e = evenings(games)[0]; if (e && (e.sau || (e.vernichter || []).length)) { location.hash = "#abend"; ceremony(e, (id) => (PLAYERS[id] && PLAYERS[id].name) || "?"); } });
    return;
  }
  if (c.type === "camfix") { closeModal(); camRepairAll(); return; }
  if (c.type === "nav") {   // Tablet: TV soll eine Seite zeigen (z. B. Online nach Einladung), nie mitten aus einem Spiel
    if (["#online", "#start", "#spiele"].includes(c.hash) && !(GAME && !GAME.saved && (location.hash || "") === "#spiel") && !(XG && !XG.saved && (location.hash || "") === "#xspiel")) { closeModal(); location.hash = c.hash; }
    return;
  }
  if (c.type === "spznimmt") { spzNimmt("handy", c.id); return; }
  if (c.type === "spzdone") { const wer = UI.spzFrage && UI.spzFrage.id === c.id; spzFertig(c.id); if (wer && c.dank) toast("📱 Danke für die Hilfe"); return; }
  if (c.type === "lern_in") { toast(`🌐 Lerndaten von ${c.von || "einem Online-Board"} angekommen: ${c.wuerfe || 0} Würfe, ${c.korrekturen || 0} Korrekturen`); return; }
  if (c.type === "lern_frage") { if (!isPhone()) eingangFrage(); return; }
  if (c.type === "xonline" && XDEFS[c.kind]) { closeModal(); if (UI.showtime) FX.endShowtime(false); xStart(c.kind, c.opts || {}, c.players || [], true); toast("📱 Online-Spiel vom Handy gestartet"); return; }
  if (c.type === "xstart" && XDEFS[c.kind]) { // Spiele & Training vom Handy
    loadPlayers().then(() => {
      const ps = (c.ids || []).map((id) => PLAYERS[+id]).filter(Boolean);
      if (ps.length < XDEFS[c.kind].min) return;
      closeModal(); if (UI.showtime) FX.endShowtime(false);
      xStart(c.kind, c.opts || {}, ps.map((p) => ({ id: p.id, name: p.name }))); toast("📱 " + XDEFS[c.kind].name + " vom Handy gestartet");
    });
    return;
  }
  if (/^x/.test(c.type)) {
    if (!XG) return;
    const toX = () => { if (location.hash !== "#xspiel") location.hash = "#xspiel"; };
    if (c.type === "xdart") { toX(); if (UI.showtime) FX.endShowtime(); if (UI.modal && UI.modal.kind !== "xend") closeModal(); xAddDart({ s: +c.s, m: +c.m }); }
    else if (c.type === "xundo") { toX(); xUndo(); }
    else if (c.type === "xend") { toX(); if (UI.modal && UI.modal.kind !== "xend") closeModal(); xEndTurn(); }
    else if (c.type === "xedit") { const t = XG.turns[+c.ti]; if (t && t[+c.di]) { const o = t[+c.di]; t[+c.di] = { s: +c.s, m: +c.s === 0 ? 1 : (+c.s === 25 && +c.m === 3 ? 2 : +c.m), x: o.x, y: o.y, fixed: true }; xCamFix(o, t[+c.di]); if (UI.modal && !["xend", "handykorr"].includes(UI.modal.kind)) closeModal(); xAfterChange(); toast("📱 Korrigiert: " + label(o) + " → " + label(t[+c.di])); hKorrMerken(label(o) + " → " + label(t[+c.di])); } }
    else if (c.type === "xagain") { if (!XG.saved) return; closeModal(); xStart(XG.kind, XG.opts, [...XG.players.slice(1), XG.players[0]]); }
    else if (c.type === "xquit") {
      closeModal(); toast(c.abort ? "📱 Spiel am Handy abgebrochen" : "📱 Zurück zu den Spielen");
      if (c.abort) xAbbrechen(!!c.save);
      else { const g = XDEFS[XG.kind].group; XG = null; xSave(); location.hash = "#spiele/" + (g === "training" ? "training" : ""); }
    }
    return;
  }
  if (c.type === "korr") { handyKorr(c); return; }
  if (c.type === "feierabend") { feierabendStart({ quick: !!c.quick, force: true }); return; }
  if (c.type === "feierabend_cancel") { feierabendCancel(); return; }
  if (c.type === "cup") {
    closeModal(); if (UI.showtime) FX.endShowtime(false);
    HIST.load(true).then((games) => { const t = cupTable(evenings(games), String(c.q || "")); if (t.winner) { location.hash = "#abend"; cupCeremony(t, (id) => (PLAYERS[id] && PLAYERS[id].name) || "?", t.q !== quarterOfKey(eveningKey(Date.now() / 1000))); } });
    return;
  }
  if (!GAME) return;
  if (c.type === "dart") {
    toGame();
    if (UI.showtime) FX.endShowtime();
    if (UI.modal && UI.modal.kind !== "leg") closeModal();
    addDart({ s: +c.s, m: +c.m });
  } else if (c.type === "undo") { toGame(); undo(); }
  else if (c.type === "end") { toGame(); if (UI.modal && UI.modal.kind !== "leg") closeModal(); endTurn(); }
  else if (c.type === "edit") { setDart(+c.leg, +c.ti, +c.di, { s: +c.s, m: +c.m }); }
  else if (c.type === "ins") { insertDart(+c.leg, +c.ti, +c.pos, { s: +c.s, m: +c.m }); }
  else if (c.type === "nextleg") { // Handy: naechstes Leg, egal ob Leg-Fenster, Show oder "Pfeile ziehen"
    const S = gameState(); if (S.cur.winner === null || S.matchWinner !== null) return;
    if (UI.showtime) FX.endShowtime(false);
    UI.finishPending = null; clearTimeout(UI.holdTimer); UI.hold = null;
    nextLeg();
  }
  else if (c.type === "finish") { if (UI.modal && UI.modal.kind === "match") finish(!!c.rematch); }
  else if (c.type === "camreset") camReset();
  else if (c.type === "abort") { closeModal(); toast("📱 Spiel am Handy abgebrochen"); spielAbbrechen(!!c.save); }
}

/** QR-Code als SVG (Bibliothek wird nur am Dart-PC nachgeladen). */
async function qrSVG(text, size = 220) {
  if (!window.qrcode) await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = "/qrcode.js"; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), c = size / (n + 8);
  let d = ""; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) d += `M${(k + 4) * c},${(r + 4) * c}h${c}v${c}h-${c}z`;
  return `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="QR-Code"><rect width="100%" height="100%" rx="14" fill="#fff"/><path d="${d}" fill="#170e1d"/></svg>`;
}
/** TV: Adresse zum Koppeln (im QR-Code steckt der Code, damit keine PIN noetig ist). */
async function phoneInfo() {
  if (API.mode !== "server" || isPhone()) return null;
  return API.call("GET", "remote/info").catch(() => null);
}
/** TV: Mitspieler-Code gross (Startseite antippen). Wer scannt, waehlt am Handy: Konto oder Name. */
async function openMitModal(info) {
  const url = info.enabled && (info.mit_urls || [])[0];
  const bg = openModal(`<span class="eyebrow">Mitspieler-Handy</span><h2>Zum Mitspielen scannen</h2>
    ${!info.enabled ? `<p class="muted">Die Handy-Steuerung ist aus. Schalte sie unter Optionen ein.</p>` : !url ? `<p class="muted">Der Dart-PC hat gerade kein WLAN/LAN. Ist er mit dem Router verbunden?</p>` :
    `<div id="qrBox" style="display:grid;place-items:center;margin:6px 0">…</div>
    <p style="margin:0">Mit der Handy-Kamera scannen, dann mit Konto anmelden oder einfach den eigenen Namen antippen. Für 12 Stunden: Pfeile eintragen und korrigieren. Einstellungen bleiben beim Besitzer.</p>
    <span class="hint">Das Handy muss im selben WLAN sein.</span>`}
    <div class="actions"><button class="btn gold" data-a="ok">Fertig</button></div>`, (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
  UI.modal.kind = "phone";
  bg.querySelector('[data-a="ok"]').onclick = closeModal;
  if (url) qrSVG(url, 260).then((svg) => { const b = bg.querySelector("#qrBox"); if (b) b.innerHTML = svg; }).catch(() => { const b = bg.querySelector("#qrBox"); if (b) b.textContent = ""; });
}
/** Handy: nach dem Scannen des Mitspieler-Codes. Mit Konto (fest oder als Gast) oder ohne Konto mit Namen. */
VIEWS.mitspielen = async function () {
  const view = $("#view"), code = UI.mitCode;
  if (!code) { location.hash = API.needLogin ? "#pin" : "#handy"; return; }
  if (!API.needLogin) {   // schon verbunden (z. B. Besitzer-Handy): nichts ueberschreiben
    view.innerHTML = `<div class="phone stack" style="max-width:420px;margin:0 auto;width:100%"><span class="eyebrow">Mitspielen</span><h1 class="vt">Schon verbunden</h1>
      <p class="muted" style="margin:0">Dieses Handy ist schon mit dem Board verbunden.</p><a class="btn gold" href="#handy">Zur Fernbedienung</a></div>`;
    UI.mitCode = null; return;
  }
  view.innerHTML = `<div class="phone stack" style="max-width:420px;margin:0 auto;width:100%"><span class="eyebrow">Dartrunde · Mitspielen</span><h1 class="vt">Wer bist du?</h1><span class="muted">Lade …</span></div>`;
  let r;
  try { r = await API.call("POST", "remote/mitspieler-liste", { code }); }
  catch (e) {
    view.innerHTML = `<div class="phone stack" style="max-width:420px;margin:0 auto;width:100%"><span class="eyebrow">Mitspielen</span><h1 class="vt">Das hat nicht geklappt</h1><p class="muted" style="margin:0">${esc(e.message)}</p><a class="btn" href="#pin">Anders verbinden</a></div>`;
    return;
  }
  view.innerHTML = `<div class="phone stack mitsp" style="max-width:420px;margin:0 auto;width:100%">
    <span class="eyebrow">Dartrunde · Mitspielen</span><h1 class="vt">Wer bist du?</h1>
    <section class="panel stack"><h3 class="h3" style="margin:0">Mit Dartrunde-Konto</h3>
      <span class="hint">Statistik und Abzeichen landen in deinem Konto. Bestätigen mit dem Fingerabdruck.</span>
      <button class="btn gold big" data-konto="fest"><span class="em" aria-hidden="true">🔑</span>Mit meinem Konto anmelden</button>
      <span class="hint">Für alle, die an diesem Board fest eingetragen sind.</span>
      <button class="btn big" data-konto="gast"><span class="em" aria-hidden="true">🎟️</span>Mit Konto als Gast mitspielen</button>
      <span class="hint">Zu Besuch: ${r.stunden} Stunden dabei, ohne dass jemand zustimmen muss.</span></section>
    <section class="panel stack"><h3 class="h3" style="margin:0">Ohne Konto</h3>
      <span class="hint">Deinen Namen antippen. ${r.stunden} Stunden Pfeile eintragen und korrigieren.</span>
      ${r.spieler.length ? `<div class="mitnamen">${r.spieler.map((p) => `<button class="btn" data-pid="${p.id}">${avatar(p.id, p.name)}<span>${esc(p.name)}</span></button>`).join("")}</div>` : ""}
      <form class="row" id="mitNeu"><input type="text" id="mitName" placeholder="Neuer Name" maxlength="30" style="flex:1" autocomplete="off" aria-label="Neuer Name"><button class="btn" type="submit">Mitspielen</button></form></section>
    <span class="hint" id="mitMsg" role="status"></span>
    <a class="hint" href="#pin" style="text-align:center">Besitzer? Mit PIN verbinden</a></div>`;
  const msg = (t) => { $("#mitMsg").textContent = t; };
  view.querySelectorAll("[data-konto]").forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try { const x = await API.call("POST", "remote/konto-start", b.dataset.konto === "gast" ? { code } : {}); location.href = x.url; }
    catch (e) { msg(e.message); b.disabled = false; }
  });
  const rein = async (body) => {
    try {
      const x = await API.call("POST", "remote/mitspieler", { code, ...body });
      if (x.token) store("dartrunde.token", x.token);
      if (body.pid) store("dartrunde.me", body.pid);
      UI.mitCode = null; API.needLogin = false;
      SETTINGS = { ...DEFAULT_SETTINGS, ...(await API.settings()), sound_enabled: false, caller_enabled: false, effects_enabled: false };
      await loadPlayers(); toast("Du spielst mit"); location.hash = "#handy";
    } catch (e) { msg(e.message); }
  };
  view.querySelectorAll("[data-pid]").forEach((b) => b.onclick = () => rein({ pid: +b.dataset.pid }));
  $("#mitNeu").onsubmit = (e) => { e.preventDefault(); const n = $("#mitName").value.trim(); if (!n) { msg("Bitte einen Namen eingeben."); return; } rein({ name: n }); };
};
/** TV: kleiner QR-Code auf der Startseite, wie beim Chromecast: scannen und fertig. */
async function fillMiniQR() {
  const box = $("#qrMini"); if (!box) return;
  const info = await phoneInfo();
  const url = info && info.enabled && (info.mit_urls || [])[0];
  const b = $("#qrMini"); if (!b) return;
  if (!url) { b.closest(".qrcard").hidden = true; return; }
  b.innerHTML = await qrSVG(url, 104).catch(() => "");
}
/** TV: Fenster mit grossem QR-Code (PIN nur noch als Notloesung). */
async function openPhoneModal(art) {
  if (API.mode !== "server") { toast("Die Handy-Steuerung gibt es zu Hause am Dart-PC."); return; }
  const info = await phoneInfo();
  if (!info) return toast("Konnte die Handy-Daten nicht laden.");
  if (art === "mit") return openMitModal(info);
  const url = (info.pair_urls || [])[0], plain = (info.urls || [])[0];
  const bg = openModal(`<span class="eyebrow">Besitzer-Handy · darf alles</span><h2>Dein Handy koppeln</h2>
    ${!info.enabled ? `<p class="muted">Die Handy-Steuerung ist aus. Schalte sie unter Optionen ein.</p>` : !url ? `<p class="muted">Der Dart-PC hat gerade kein WLAN/LAN. Ist er mit dem Router verbunden?</p>` :
    `<div id="qrBox" style="display:grid;place-items:center;margin:6px 0">…</div>
    <p style="margin:0">Kamera-App öffnen, auf den Code halten, Link antippen. Das Handy bleibt verbunden und darf alles, auch Einstellungen und Rechte. Zeig diesen Code nur deinem eigenen Handy. Mitspieler scannen den Code auf der Startseite.</p>
    <span class="hint">Das Handy muss im selben WLAN sein. Ohne Kamera: im Browser <b>${esc(plain.replace("/#handy", ""))}</b> öffnen und die PIN <b style="font-family:var(--font-mono);letter-spacing:.15em;color:var(--brass-hi)">${esc(info.pin || "")}</b> eingeben.</span>`}
    <div class="actions"><button class="btn gold" data-a="ok">Fertig</button></div>`, (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
  UI.modal.kind = "phone";
  bg.querySelector('[data-a="ok"]').onclick = closeModal;
  if (url) qrSVG(url, 260).then((svg) => { const b = bg.querySelector("#qrBox"); if (b) b.innerHTML = svg; }).catch(() => { const b = bg.querySelector("#qrBox"); if (b) b.textContent = ""; });
}

// Handy: zurueck von der Konto-Bestaetigung (#konto=CODE). Besitzer/Gast -> angemeldet; Neue warten aufs Zulassen.
async function kontoZurueck(view) {
  const code = UI.kontoCode;
  view.innerHTML = `<div class="phone stack" style="max-width:420px;margin:0 auto;width:100%">
    <span class="eyebrow">Dartrunde-Konto</span><h2 id="kzT">Einen Moment …</h2><p class="muted" id="kzM" style="margin:0"></p>
    <button class="btn ghost" id="kzX">Abbrechen</button></div>`;
  let aus = false;
  $("#kzX").onclick = () => { aus = true; UI.kontoCode = null; VIEWS.pin(); };
  for (let i = 0; i < 200 && !aus; i++) {
    let r;
    try { r = await API.call("POST", "remote/konto-stand", { code }); } catch (e) { $("#kzM").textContent = e.message; r = { status: "offen" }; }
    if (aus) return;
    if (r.status === "ok") {
      UI.kontoCode = null;
      if (r.token) store("dartrunde.token", r.token);
      API.needLogin = false; SETTINGS = { ...DEFAULT_SETTINGS, ...(await API.settings()), sound_enabled: false, caller_enabled: false, effects_enabled: false };
      await loadPlayers();
      toast(r.rolle === "besitzer" ? `Hallo ${r.name}, du bist als Besitzer angemeldet` : r.rolle === "fest" ? `Hallo ${r.name}, du bist angemeldet` : `Hallo ${r.name}, du spielst als Gast mit`);
      location.hash = "#handy"; return;
    }
    if (r.status === "warten") { $("#kzT").textContent = `Hallo ${r.name}!`; $("#kzM").textContent = "Warte, bis der Besitzer dich am TV oder an seinem Handy zulässt …"; }
    else if (r.status === "abgelehnt") { $("#kzT").textContent = "Nicht zugelassen"; $("#kzM").textContent = "Der Besitzer hat die Anfrage abgelehnt."; UI.kontoCode = null; return; }
    else if (r.status === "weg") { $("#kzT").textContent = "Abgelaufen"; $("#kzM").textContent = "Bitte nochmal „Mit Dartrunde-Konto anmelden“ antippen."; UI.kontoCode = null; return; }
    await new Promise((ok) => setTimeout(ok, 2500));
  }
}
/** Gerade dabei (Konten an diesem Board), Gast-Anfragen und "Gast hinzufuegen": TV (Spieler-Ansicht) und Besitzer-Handy. */
async function geradeDabeiPanel(box, handy, chef = !handy) {
  let st; try { st = await API.call("GET", "konten"); } catch (e) { return; }
  const now = Date.now() / 1000;
  const zeile = (p) => `<div class="item"><span class="t"><b>${esc(p.name)}</b> <span class="muted">· ${p.konto_gast == null ? (p.rechte && p.rechte.besitzer ? "Besitzer" : "fest eingetragen") : `Gast, noch ${Math.max(1, Math.round((p.konto_gast + st.gast_h * 3600 - now) / 3600))} Std.`}</span></span>
    ${p.konto_gast != null ? `<button class="btn ghost" data-kent="${p.id}">Abmelden</button>` : chef && p.rechte ? `<button class="btn ghost" data-krechte="${p.id}">Rechte</button>` : ""}</div>`;
  const gaeste = (st.spieler || []).filter((p) => p.konto_gast == null || p.konto_gast + st.gast_h * 3600 > now);
  box.innerHTML = `<section class="panel stack"><h2 class="h3" style="margin:0">Gerade dabei</h2>
    ${(st.anfragen || []).map((a) => `<div class="item"><span class="t"><b>${esc(a.name)}</b> möchte mitspielen</span><span class="row"><button class="btn gold" data-kja="${a.id}">Zulassen</button><button class="btn ghost" data-knein="${a.id}">Nein</button></span></div>`).join("")}
    <div class="list">${gaeste.map(zeile).join("")}${(st.mitspieler || []).map((m) => `<div class="item"><span class="t"><b>${esc(m.name)}</b> <span class="muted">· Mitspieler-Handy, noch ${Math.max(1, Math.round((m.t + st.mitspieler_h * 3600 - now) / 3600))} Std.</span></span><button class="btn ghost" data-mweg="${esc(m.id)}">Abmelden</button></div>`).join("")}${gaeste.length || (st.mitspieler || []).length ? "" : `<div class="empty">Noch niemand per Handy dabei.</div>`}</div>
    <div class="row"><button class="btn" id="kGastH"><span class="em" aria-hidden="true">📱</span>Gast hinzufügen</button></div>
    <span class="hint">${handy ? "Zeigt einen QR-Code hier am Handy. Der Gast scannt ihn und bestätigt mit seinem Finger." : "Gäste können sich auch selbst am Handy anmelden. Dann fragt das Board hier nach."}</span></section>`;
  const neu = () => geradeDabeiPanel(box, handy, chef);
  box.querySelectorAll("[data-krechte]").forEach((b) => b.onclick = () => rechteModal((st.spieler || []).find((p) => p.id === +b.dataset.krechte), neu));
  box.querySelectorAll("[data-kja]").forEach((b) => b.onclick = () => API.call("POST", "konten/zulassen", { id: b.dataset.kja, ja: true }).then(neu).catch((e) => toast(e.message)));
  box.querySelectorAll("[data-knein]").forEach((b) => b.onclick = () => API.call("POST", "konten/zulassen", { id: b.dataset.knein, ja: false }).then(neu).catch((e) => toast(e.message)));
  box.querySelectorAll("[data-mweg]").forEach((b) => b.onclick = () => { if (confirm("Dieses Handy abmelden?")) API.call("POST", "konten/mitspieler-weg", { id: b.dataset.mweg }).then(neu).catch((e) => toast(e.message)); });
  box.querySelectorAll("[data-kent]").forEach((b) => b.onclick = () => { if (confirm("Diesen Gast hier abmelden?")) API.call("POST", "konten/entfernen", { pid: +b.dataset.kent }).then(neu).catch((e) => toast(e.message)); });
  box.querySelector("#kGastH").onclick = () => kontoQR("gast", null, neu);
}
/** Rechte eines fest eingetragenen Spielers mit Konto. Mitspielen geht immer, der Rest ist einzeln freischaltbar. */
const RECHTE_TEXT = [
  ["starten", "Spiele starten", "Neues Spiel anlegen, Modus und Spieler wählen, Spiel abbrechen"],
  ["spieler", "Spieler verwalten", "Spieler anlegen, umbenennen und Fotos ändern, Gäste hinzufügen und zulassen"],
  ["einstellungen", "Einstellungen", "Optionen wie Anzeige, Ton, Licht und Ansager, Feierabend"],
  ["kameras", "Kameras", "Kameras einrichten, kalibrieren und reparieren"],
  ["updates", "Updates und Sicherung", "Updates einspielen, Sicherungen anlegen und laden"]];
function rechteModal(p, fertig) {
  if (!p) return;
  const r = { ...p.rechte };
  const bg = openModal(`<span class="eyebrow">Fest eingetragen · Konto</span><h2>Was darf ${esc(p.name)}?</h2>
    <p class="muted" style="margin:0">Mitspielen geht immer: Pfeile eintragen und korrigieren, eigenes Profilbild. Den Rest schaltest du hier frei. Es gilt sofort, auch auf dem Handy.</p>
    <label class="switch chefsw" for="re-besitzer"><span><b>Besitzer: darf alles</b><br><span class="hint">Auch Rechte vergeben und Handys koppeln. Für dein eigenes Konto.</span></span><input type="checkbox" id="re-besitzer" data-recht="besitzer" ${r.besitzer ? "checked" : ""}></label>
    <div class="rechte">${RECHTE_TEXT.map(([k, l, h]) => `<label class="switch" for="re-${k}"><span><b>${l}</b><br><span class="hint">${h}</span></span><input type="checkbox" id="re-${k}" data-recht="${k}" ${r[k] ? "checked" : ""} ${r.besitzer ? "disabled" : ""}></label>`).join("")}</div>
    <span class="hint">Rechte vergeben, Konten trennen und Handys koppeln kannst nur du als Besitzer.</span>
    <div class="actions"><button class="btn gold" data-a="ok">Fertig</button></div>`, (k) => { if (k === "Escape" || k === "Enter") zu(); });
  if (isPhone()) bg.classList.add("sheet");
  const zu = () => { closeModal(); if (fertig) fertig(); };
  bg.querySelector('[data-a="ok"]').onclick = zu;
  bg.querySelectorAll("[data-recht]").forEach((c) => c.onchange = async () => {
    r[c.dataset.recht] = c.checked;
    try {
      const x = await API.call("POST", "konten/rechte", { pid: p.id, rechte: r }); p.rechte = x.rechte;
      // Besitzer an: alle Einzelrechte an und gesperrt; aus: wieder die eigenen Schalter
      if (c.dataset.recht === "besitzer") bg.querySelectorAll(".rechte [data-recht]").forEach((e) => { e.checked = !!x.rechte[e.dataset.recht]; e.disabled = !!x.rechte.besitzer; });
    }
    catch (e) { c.checked = !c.checked; r[c.dataset.recht] = c.checked; toast(e.message); }
  });
}
// Handy: PIN eingeben (nur noch Notloesung, normal reicht der QR-Code)
VIEWS.pin = function () {
  const view = $("#view");
  if (UI.kontoCode) return kontoZurueck(view);
  view.innerHTML = `<div class="phone stack" style="max-width:420px;margin:0 auto;width:100%">
    <span class="eyebrow">Dartrunde · Fernbedienung</span><h2>Mit dem TV verbinden</h2>
    <button class="btn gold big" id="kontoLogin"><span class="em" aria-hidden="true">🔑</span>Mit Dartrunde-Konto anmelden</button>
    <p style="margin:0">Zum Mitspielen: am TV auf der Startseite den <b>QR-Code mit der Handy-Kamera scannen</b>.</p>
    <p class="muted" style="margin:0">Besitzer: hier die PIN eingeben. Sie steht am TV unter Optionen › Handy › Besitzer-Handy koppeln.</p>
    <input id="pinIn" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="one-time-code" class="pinin" aria-label="PIN">
    <div class="ppad">${[1,2,3,4,5,6,7,8,9,"",0,"⌫"].map((k) => k === "" ? "<span></span>" : `<button class="btn" data-k="${k}">${k}</button>`).join("")}</div>
    <span class="hint" id="pinMsg"></span></div>`;
  if (UI.kontoAuto) { UI.kontoAuto = false; setTimeout(() => { const b = $("#kontoLogin"); if (b) b.click(); }, 300); }
  $("#kontoLogin").onclick = async (e) => {
    e.target.disabled = true;
    try { const r = await API.call("POST", "remote/konto-start"); location.href = r.url; }
    catch (err) { $("#pinMsg").textContent = err.message; e.target.disabled = false; }
  };
  const inp = $("#pinIn");
  const tryLogin = async () => {
    if (inp.value.length !== 4) return;
    try {
      const r = await API.call("POST", "remote/login", { pin: inp.value });
      if (r.token) store("dartrunde.token", r.token);
      API.needLogin = false; SETTINGS = { ...DEFAULT_SETTINGS, ...(await API.settings()), sound_enabled: false, caller_enabled: false, effects_enabled: false };
      await loadPlayers(); location.hash = "#handy";
    } catch (e) { $("#pinMsg").textContent = e.message; inp.value = ""; }
  };
  inp.oninput = () => { inp.value = inp.value.replace(/\D/g, "").slice(0, 4); tryLogin(); };
  view.querySelectorAll("[data-k]").forEach((b) => b.onclick = () => { const k = b.dataset.k; inp.value = k === "⌫" ? inp.value.slice(0, -1) : (inp.value + k).slice(0, 4); tryLogin(); });
};

const BOARD_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
/** Handy-Board: Antippen waehlt sofort. Zwei Finger zoomen (fluessig, nur das Board, nicht die ganze Seite),
 *  ein Finger verschiebt das gezoomte Board. Finger halten oder ziehen zeigt eine Lupe ueber dem Finger,
 *  Loslassen waehlt das Feld unter dem Fadenkreuz. onPick({s, m}) */
function phoneBoardTouch(wrap, onPick) {
  const svg = wrap.querySelector("svg"), zr = wrap.parentElement.querySelector("[data-zr]");
  const z = { s: 1, x: 0, y: 0 }, pts = new Map();
  let g = null, holdT = null, lupe = null, lastHit = null, idle = null;
  const fit = () => {
    const w = wrap.clientWidth;
    z.s = Math.min(6, Math.max(1, z.s));
    z.x = Math.min(0, Math.max(w - w * z.s, z.x)); z.y = Math.min(0, Math.max(w - w * z.s, z.y));
    svg.style.transform = z.s > 1.001 ? `translate(${z.x}px,${z.y}px) scale(${z.s})` : "";
    wrap.classList.toggle("zoomed", z.s > 1.001);
    if (zr) zr.hidden = z.s <= 1.001;
    // waehrend der Geste als Bild verschieben (schnell), danach einmal scharf neu zeichnen
    wrap.classList.add("moving"); clearTimeout(idle); idle = setTimeout(() => wrap.classList.remove("moving"), 180);
  };
  const local = (p) => { const b = wrap.getBoundingClientRect(); return { x: p.x - b.left, y: p.y - b.top }; };
  const fieldAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && svg.contains(el) ? el.closest("[data-s]") : null; };
  const mark = (el) => {
    if (lastHit === el) return;
    if (lastHit) lastHit.classList.remove("lupehit");
    lastHit = el; if (el) el.classList.add("lupehit");
  };
  const lupeShow = (x, y) => {
    const L = 150;
    if (!lupe) { lupe = document.createElement("div"); lupe.className = "phlupe"; lupe.innerHTML = "<i></i><b></b>"; document.body.appendChild(lupe); lupe._svg = null; }
    const el = fieldAt(x, y); mark(el);
    // Kopie des Boards (mit Markierung) vergroessert, der Punkt unter dem Finger liegt in der Mitte der Lupe
    const c = svg.cloneNode(true); c.removeAttribute("style");
    const r = svg.getBoundingClientRect(), M = Math.max(2, Math.min(3, 8 / z.s));
    c.style.width = c.style.height = r.width * M + "px";
    c.style.transform = `translate(${L / 2 - (x - r.left) * M}px,${L / 2 - (y - r.top) * M}px)`;
    if (lupe._svg) lupe._svg.replaceWith(c); else lupe.prepend(c);
    lupe._svg = c;
    lupe.querySelector("b").textContent = el ? feldName({ s: +el.dataset.s, m: +el.dataset.m }) : "";
    // ueber dem Finger, am oberen Rand daneben
    let lx = x - L / 2, ly = y - L - 46;
    if (ly < 6) { ly = Math.max(6, y - L / 2); lx = x < innerWidth / 2 ? x + 46 : x - L - 46; }
    lupe.style.transform = `translate(${Math.round(Math.max(4, Math.min(innerWidth - L - 4, lx)))}px,${Math.round(ly)}px)`;
  };
  const lupeEnd = () => { clearTimeout(holdT); holdT = null; if (lupe) { lupe.remove(); lupe = null; } mark(null); };
  const pick = (x, y) => { const el = fieldAt(x, y); lupeEnd(); if (el) onPick({ s: +el.dataset.s, m: +el.dataset.m }); };
  wrap.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    try { wrap.setPointerCapture(e.pointerId); } catch (err) { /* egal */ }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      g = { mode: "tap", sx: e.clientX, sy: e.clientY, z0: { ...z } };
      clearTimeout(holdT);
      holdT = setTimeout(() => { if (g && g.mode === "tap") { g.mode = "lupe"; const p = pts.values().next().value; lupeShow(p.x, p.y); } }, 260);
    } else if (pts.size === 2) {
      lupeEnd();
      const [a, b] = [...pts.values()], m = local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      g = { mode: "pinch", d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (m.x - z.x) / z.s, cy: (m.y - z.y) / z.s, s0: z.s };
    }
  });
  wrap.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.mode === "pinch" && pts.size >= 2) {
      const [a, b] = [...pts.values()], m = local({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      z.s = Math.min(6, Math.max(1, g.s0 * Math.hypot(a.x - b.x, a.y - b.y) / g.d0));
      z.x = m.x - g.cx * z.s; z.y = m.y - g.cy * z.s; fit();
      return;
    }
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
    if (g.mode === "tap" && Math.hypot(dx, dy) > 8) {
      clearTimeout(holdT);
      if (z.s > 1.001) g.mode = "pan";
      else { g.mode = "lupe"; }
    }
    if (g.mode === "pan") { z.x = g.z0.x + dx; z.y = g.z0.y + dy; fit(); }
    else if (g.mode === "lupe") lupeShow(e.clientX, e.clientY);
  });
  const up = (e, cancel) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (!g) return;
    if (cancel) { lupeEnd(); g = null; return; }
    if (g.mode === "pinch") {
      // nach dem Zoomen: der zweite Finger verschiebt nur noch, waehlt nichts aus
      if (pts.size === 1) { const p = pts.values().next().value; g = { mode: "pan", sx: p.x, sy: p.y, z0: { ...z } }; } else g = null;
      return;
    }
    if (pts.size) return;
    if (g.mode === "tap" || g.mode === "lupe") pick(e.clientX, e.clientY);
    else lupeEnd();
    g = null;
  };
  wrap.addEventListener("pointerup", (e) => up(e, false));
  wrap.addEventListener("pointercancel", (e) => up(e, true));
  wrap.addEventListener("contextmenu", (e) => e.preventDefault());
  if (zr) zr.onclick = () => { z.s = 1; z.x = 0; z.y = 0; fit(); };
  return () => lupeEnd();
}
/** Handy/Tablet: Korrigieren beginnt oder ist fertig -> der TV zeigt, wer wo korrigiert (online auch die anderen Boards). */
const PKORR = { an: false };
function phoneKorr(an) {
  if (!isPhone() || PKORR.an === an) return;
  PKORR.an = an;
  const id = myId();
  API.call("POST", "remote/cmd", { type: "korr", an, wer: id ? PLAYERS[id].name : "", geraet: document.body.classList.contains("linie-an") ? "Tablet" : "Handy" }).catch(() => {});
}
/** TV: am Handy/Tablet wird korrigiert. Grosses Fenster (Kamera-Pfeile warten so lange), online Pause bei den anderen
 *  Boards, danach steht 5 Sekunden da, was sich geaendert hat. Kommt kein "fertig" (Handy zu), endet es nach 2 Minuten. */
const HKORR = { an: null, aend: [], t: null };
function handyKorr(c) {
  clearTimeout(HKORR.t);
  if (c.an) {
    const wer = String(c.wer || "").slice(0, 40), wo = c.geraet === "Tablet" ? "Tablet" : "Handy";
    if (!HKORR.an) HKORR.aend = [];
    HKORR.an = { wer, wo };
    const titel = `${wer ? esc(wer) + " korrigiert" : "Es wird korrigiert"} am ${wo}`;
    if (!UI.modal) {
      const bg = openModal(`<span class="eyebrow">📱 Korrigieren</span><h2>✏️ ${titel}</h2>
        <p class="muted" style="margin:0">Bitte kurz nicht werfen. Sobald am ${wo} fertig ist, geht es hier weiter.</p>
        <div class="list hkorr"></div><div class="actions"><button class="btn ghost" data-a="x">Ausblenden</button></div>`, (k) => { if (k === "Escape") closeModal(); });
      UI.modal.kind = "handykorr"; pushState();
      bg.querySelector('[data-a="x"]').onclick = closeModal;
      hKorrListe();
    } else if (UI.modal.kind !== "handykorr") toast(`📱 ${wer ? wer + " korrigiert" : "Es wird korrigiert"} am ${wo}`, 4000);
    onlineKorr(true, `${wer || "Jemand"} korrigiert am ${wo}`);
    HKORR.t = setTimeout(() => handyKorr({ an: false }), 120000);
    return;
  }
  const a = HKORR.an; HKORR.an = null;
  if (UI.modal && UI.modal.kind === "handykorr") closeModal(); else if (!UI.modal) onlineKorr(false);
  const n = HKORR.aend.length;
  if (a && n) toast(`✏️ ${a.wer ? a.wer + " hat" : "Es wurde"} am ${a.wo} korrigiert: ${HKORR.aend.slice(0, 3).map((x) => (a.wer && x.startsWith(a.wer + ": ") ? x.slice(a.wer.length + 2) : x)).join(", ")}${n > 3 ? " …" : ""}`, 5000);
}
/** TV: Aenderung waehrend des Korrigierens am Handy merken (fuer das Fenster und die Meldung danach). */
function hKorrMerken(txt) { if (!HKORR.an) return; HKORR.aend.push(txt); hKorrListe(); }
function hKorrListe() {
  const el = UI.modal && UI.modal.kind === "handykorr" && UI.modal.el.querySelector(".hkorr");
  if (el) el.innerHTML = HKORR.aend.map((x) => `<div class="item"><span class="t">${esc(x)}</span></div>`).join("");
}
/** Handy: Pfeil korrigieren. Schnellknoepfe fuer typische Kamera-Fehler, sonst Mini-Board. */
function phoneFix(t, di, onPick) {
  phoneKorr(true);
  const d = t.darts[di], who = t.who || GAME.players[t.pi].name;
  const opt = (x, cls = "") => `<button class="btn qfix ${cls} ${d && x.s === d.s && x.m === d.m ? "now" : ""}" data-s="${x.s}" data-m="${x.m}">${label(x)}</button>`;
  let quick = doubtAlt(d) ? `<span class="label">Kamera war unsicher</span><div class="qrow">${opt(doubtAlt(d), "maybe big")}</div>` : "";
  if (d && d.s >= 1 && d.s <= 20) {
    const i = BOARD_ORDER.indexOf(d.s), l = BOARD_ORDER[(i + 19) % 20], r = BOARD_ORDER[(i + 1) % 20];
    quick += `<span class="label">Anderer Ring</span><div class="qrow">${[1, 2, 3].map((m) => opt({ s: d.s, m })).join("")}</div>
      <span class="label">Nachbarfeld</span><div class="qrow">${[{ s: l, m: d.m }, { s: r, m: d.m }].filter((x) => !doubtAlt(d) || label(x) !== label(doubtAlt(d))).map((x) => opt(x)).join("")}</div>`;
  } else if (d && d.s === 25) quick += `<span class="label">Anderer Ring</span><div class="qrow">${opt({ s: 25, m: 1 })}${opt({ s: 25, m: 2 })}</div>`;
  // Pfeil von der Kamera: Spitze im Kamerabild antippen (wie am TV). Das korrigiert genau und wird ein Lernbeispiel.
  const spz = d && d.cam && d.ev && API.mode === "server";
  const bg = openModal(`
    <span class="eyebrow">${esc(who)} · Pfeil ${di + 1}</span>
    <h2>${d ? `${label(d)} <span class="muted">ändern</span>` : "Pfeil fehlt"}</h2>
    <div class="fixgrid"><div class="fixl">
    ${spz ? `<div class="phspz"><img alt="" src="/api/camera/beweis/${d.ev}?t=${d.evt || 0}&n=${di + 1}"><button class="btn gold" data-a="spz"><span class="em" aria-hidden="true">🎯</span>Pfeilspitze im Kamerabild antippen<br><small>genau, und hilft beim Lernen</small></button></div>` : ""}
    ${quick ? `<div class="stack" style="gap:8px;text-align:left">${quick}</div>` : ""}
    <button class="btn big qfix zero" data-s="0" data-m="1">Zählt nicht <small>(daneben, abgeprallt)</small></button>
    </div><div class="fixl">
    <span class="label" style="text-align:left">${d ? "Oder genau aufs Feld tippen" : "Aufs Feld tippen"}</span>
    <div class="boardwrap phzoom" style="max-width:min(360px,90vw);width:100%;margin-inline:auto" id="phBoard">${boardSVG("phMarks")}</div>
    <div class="phzbar"><span class="hint">Zwei Finger = zoomen · Finger halten = Lupe</span><button class="btn ghost small" type="button" data-zr hidden>Ganzes Board</button></div>
    </div></div>
    <div class="actions"><button class="btn ghost" data-a="x">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.classList.add("sheet");
  let stopTouch = null;
  const pick = (x) => { if (stopTouch) stopTouch(); closeModal(); onPick({ s: x.s, m: x.s === 0 ? 1 : x.m }); };
  bg.querySelectorAll(".qfix").forEach((b) => b.onclick = () => pick({ s: +b.dataset.s, m: +b.dataset.m }));
  stopTouch = phoneBoardTouch(bg.querySelector("#phBoard"), pick);
  bg.querySelector('[data-a="x"]').onclick = () => { stopTouch(); closeModal(); };
  if (spz) {
    const im = bg.querySelector(".phspz img");
    im.onerror = () => im.remove();   // Beweisbild ist nach einem Neustart weg, der Knopf geht trotzdem
    bg.querySelector('[data-a="spz"]').onclick = () => { stopTouch(); spitzeModal(d, { title: `${who} · Pfeil ${di + 1}`, sheet: true,
      back: () => phoneFix(t, di, onPick),
      pick: (nd) => { closeModal(); if (label(nd) === label(d)) toast("Stimmt, bleibt " + label(d) + ". Danke!"); else onPick(nd); } }); };
  }
}
/** Handy: alle Runden des laufenden Legs, jeder Pfeil antippbar. */
function phoneRounds(legIdx) {
  phoneKorr(true);
  const n = GAME.players.length, info = computeLeg(GAME.legs[legIdx], n, GAME.settings);
  const rows = info.turns.map((t, ti) => ({ t, ti })).filter((x) => x.t.darts.length).reverse();
  const bg = openModal(`<span class="eyebrow">Leg ${legIdx + 1}</span><h2>Runden korrigieren</h2>
    <div class="list hrounds">${rows.map(({ t, ti }) => `<div class="item"><span class="t"><b>${esc(GAME.players[t.pi].name)}</b></span>
      <span class="row" style="gap:6px">${t.darts.map((d, di) => `<button class="chip" data-ed="${ti}:${di}">${label(d)}</button>`).join("")}<b class="sc">${t.bust ? "Busted" : t.score}</b></span>${canInsert(t) ? `<span class="misswrap"><button type="button" class="misslink" data-ins="${ti}">Pfeil fehlt?</button></span>` : ""}</div>`).join("") || `<div class="empty">Noch nichts geworfen.</div>`}</div>
    <div class="actions"><button class="btn gold" data-a="x">Fertig</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.classList.add("sheet");
  bg.querySelector('[data-a="x"]').onclick = closeModal;
  bg.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => {
    const [ti, di] = b.dataset.ed.split(":").map(Number), t = info.turns[ti];
    phoneFix(t, di, (d) => remoteSend({ type: "edit", leg: legIdx, ti, di, ...d }).then(() => toast(`Geändert: ${label(t.darts[di])} → ${label(d)}`)));
  });
  bg.querySelectorAll("[data-ins]").forEach((b) => b.onclick = () => {
    const ti = +b.dataset.ins, t = info.turns[ti], real = realDarts(t);
    const go = (pos) => phoneFix({ ...t, darts: [] }, pos, (d) => remoteSend({ type: "ins", leg: legIdx, ti, pos, ...d }).then(() => toast(`Nachgetragen: ${label(d)} als Pfeil ${pos + 1}`)));
    const seq = (pos) => { const a = t.darts.slice(0, real).map(label); a.splice(pos, 0, "?"); return a.join(" · "); };
    const pb = openModal(`<span class="eyebrow">${esc(GAME.players[t.pi].name)} · Pfeil fehlt</span><h2>Welcher Pfeil fehlte?</h2>
      <div class="stack" style="gap:8px">${Array.from({ length: real + 1 }, (_, i) => `<button class="btn big" data-p="${i}">Pfeil ${i + 1} <small class="muted">(${seq(i)})</small></button>`).join("")}</div>
      <div class="actions"><button class="btn ghost" data-a="x">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    pb.classList.add("sheet");
    pb.querySelectorAll("[data-p]").forEach((x) => x.onclick = () => { closeModal(); go(+x.dataset.p); });
    pb.querySelector('[data-a="x"]').onclick = closeModal;
  });
}

// Handy: ein Knopf, der alle Kameras repariert (Pfeile vorher raus)
function camFixFromPhone() {
  const bg = openModal(`<span class="eyebrow">Kameras</span><h2>Alle Pfeile raus?</h2>
    <p class="muted">Die Kameras starten neu, suchen das Board und merken sich das leere Board. Dauert etwa 10 Sekunden.</p>
    <div class="actions"><button class="btn gold big" data-a="go">Board ist leer, los</button><button class="btn ghost" data-a="x">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.classList.add("sheet");
  bg.querySelector('[data-a="go"]').onclick = () => { closeModal(); remoteSend({ type: "camfix" }).then(() => toast("Kameras werden repariert, schau auf den TV")); };
  bg.querySelector('[data-a="x"]').onclick = closeModal;
}

// ------------------------------------------------------------ Ansager-Stimme: Florian oder ElevenLabs (TV-Optionen und Handy)
// Der Schluessel geht nur im Heimnetz an den Dart-PC und kommt nie zurueck (angezeigt werden nur die letzten 4 Zeichen).
function elevenBoxHTML() {
  const on = SETTINGS.voice_engine === "elevenlabs";
  return `<div class="field" id="elevenBox" style="margin-top:12px"><label for="voiceEngine">Stimme</label>
    <div class="row" style="gap:10px;flex-wrap:wrap"><select id="voiceEngine" class="sel" style="flex:1;min-width:220px"><option value="florian" ${on ? "" : "selected"}>Florian (Microsoft)</option><option value="elevenlabs" ${on ? "selected" : ""}>Eigene Stimme von ElevenLabs</option></select></div>
    <div class="stack" id="paketBox" style="gap:6px;margin-top:8px" hidden><button class="btn gold" id="paketUse">Fertige Ansager-Stimmen nutzen (ohne Abo)</button>
      <span class="hint" id="paketOut"></span></div>
    <div class="stack" id="elevenCfg" style="gap:8px;margin-top:8px" ${on ? "" : "hidden"}>
      <div class="row" style="gap:10px;flex-wrap:wrap"><input id="elevenKey" class="sel" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="ElevenLabs-Schlüssel hier einfügen" style="flex:1;min-width:200px"><button class="btn" id="elevenKeySave">Schlüssel speichern</button></div>
      <div class="row" style="gap:10px;flex-wrap:wrap"><select id="elevenVoice" class="sel" style="flex:1;min-width:200px"><option value="">Stimmen werden geladen …</option></select><button class="btn ghost" id="elevenReload" aria-label="Neu laden">↻</button></div>
      <div class="row" style="gap:10px;flex-wrap:wrap"><select id="elevenModel" class="sel" style="flex:1;min-width:200px"><option value="v2" ${!["v3", "v4"].includes(SETTINGS.eleven_model) ? "selected" : ""}>Modell v2 (bewährt)</option><option value="v3" ${SETTINGS.eleven_model === "v3" ? "selected" : ""}>Modell v3 (mehr Gefühl)</option><option value="v4" ${SETTINGS.eleven_model === "v4" ? "selected" : ""}>Modell v4 (neuestes)</option></select></div>
      <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" data-probe="normal">▶ Normal</button><button class="btn" data-probe="frech">▶ Frech</button><button class="btn" data-probe="elan">▶ 180 &amp; Co.</button></div>
      <button class="btn ${SETTINGS.eleven_all_ok ? "ghost" : "gold"}" id="elevenAll">${SETTINGS.eleven_all_ok ? "✓ Alle Ansagen werden erzeugt" : "✓ Passt so, alle Ansagen erzeugen"}</button>
      <span class="hint" id="elevenOut">Erst die Proben anhören, dann freigeben: Vorher wird nichts im Voraus erzeugt (spart Credits). Der Schlüssel bleibt nur auf dem Dart-PC. Jede Ansage wird einmal bei ElevenLabs erzeugt und als Datei gespeichert. Florians Dateien bleiben, zurückwechseln geht sofort.</span>
    </div></div>`;
}
function bindEleven(root) {
  const q = (sel) => root.querySelector(sel);
  if (!q("#elevenBox")) return;
  const phone = typeof isPhone === "function" && isPhone();
  const out = (t) => { const el = q("#elevenOut"); if (el) el.textContent = t; };
  const loadEleven = async () => {
    const sel = q("#elevenVoice"); if (!sel) return;
    const r = await API.call("GET", "voice/eleven").catch(() => null);
    if (!r) { sel.innerHTML = `<option value="">ElevenLabs nicht erreichbar</option>`; return; }
    q("#elevenKey").placeholder = r.has_key ? `Schlüssel gespeichert (${r.key_hint || "…"}), zum Ändern neu einfügen` : "ElevenLabs-Schlüssel hier einfügen";
    if (!r.has_key) { sel.innerHTML = `<option value="">Erst den Schlüssel speichern</option>`; return; }
    if (r.error) { sel.innerHTML = `<option value="">Keine Stimmen geladen</option>`; out(r.error); return; }
    const vs = r.voices || [];
    sel.innerHTML = `<option value="">Stimme wählen …</option>` + vs.map((v) => `<option value="${esc(v.id)}" ${v.id === SETTINGS.eleven_voice_id ? "selected" : ""}>${esc(v.name)}${v.info ? " · " + esc(v.info) : ""}</option>`).join("");
    if (!vs.length) out("Im Konto ist noch keine Stimme. In der Voice Library eine Stimme mit „Add to my voices“ hinzufügen, dann ↻ drücken.");
    else if (SETTINGS.eleven_voice_id && !vs.some((v) => v.id === SETTINGS.eleven_voice_id)) out("Die gewählte Stimme ist nicht in deinem Konto. In ElevenLabs „Add to my voices“ drücken, dann ↻.");
    else if (SETTINGS.eleven_voice_id && !SETTINGS.eleven_voice_label) { const v = vs.find((x) => x.id === SETTINGS.eleven_voice_id); if (v) setEngine({ eleven_voice_label: v.name }); }
  };
  const setEngine = async (patch) => {
    SETTINGS = { ...SETTINGS, ...patch };
    try { await API.saveSettings(patch); } catch (e) { /* egal */ }
    if (phone) { remoteSend({ type: "voice_changed" }).catch(() => { /* egal */ }); return; }
    Caller.stop(); Caller.prewarm();
  };
  q("#voiceEngine").onchange = async (e) => {
    const on = e.target.value === "elevenlabs"; q("#elevenCfg").hidden = !on;
    await setEngine({ voice_engine: on ? "elevenlabs" : "florian" });
    if (on) loadEleven(); else toast("Florian spricht wieder");
  };
  q("#elevenKeySave").onclick = async () => {
    const inp = q("#elevenKey"), k = inp.value.trim(); if (!k) return toast("Bitte erst den Schlüssel einfügen");
    const r = await API.call("POST", "voice/eleven", { key: k }).catch((e) => ({ ok: false, error: e && e.message }));
    inp.value = "";
    if (!r || !r.ok) return out((r && r.error) || "Speichern ging nicht");
    toast("Schlüssel gespeichert"); loadEleven();
  };
  q("#elevenReload").onclick = loadEleven;
  // Fertige Ansagen aus dem Repository (Ordner stimme, paket.json): Mann + Frau, ohne Schluessel und ohne Abo
  API.call("GET", "voice/paket").then((r) => {
    const pk = r && r.paket, box = q("#paketBox"); if (!pk || !box) return;
    const m = pk.voices.find((v) => v.gender === "m") || pk.voices[0], w = pk.voices.find((v) => v.gender === "w") || m;
    const aktiv = SETTINGS.voice_engine === "elevenlabs" && SETTINGS.eleven_voice_male === m.id && SETTINGS.eleven_voice_female === w.id && SETTINGS.eleven_model === pk.model;
    box.hidden = false;
    q("#paketOut").textContent = aktiv ? `Aktiv: ${m.name} und ${w.name}. Spieler hören die Frau, Spielerinnen den Mann.`
      : `${pk.voices.map((v) => v.name).join(" und ")}, schon fertig auf dem PC. Bekannte Vornamen werden genannt, andere bekommen den Satz ohne Namen.`;
    if (aktiv) { q("#paketUse").classList.replace("gold", "ghost"); q("#paketUse").textContent = "✓ Fertige Stimmen sind aktiv"; }
    q("#paketUse").onclick = async () => {
      await setEngine({ voice_engine: "elevenlabs", eleven_model: pk.model, eleven_voice_id: m.id, eleven_voice_label: m.name,
        eleven_voice_ids: [...new Set([m.id, w.id])], eleven_voice_male: m.id, eleven_voice_female: w.id });
      q("#voiceEngine").value = "elevenlabs"; q("#elevenCfg").hidden = false; loadEleven();
      q("#paketUse").classList.replace("gold", "ghost"); q("#paketUse").textContent = "✓ Fertige Stimmen sind aktiv";
      q("#paketOut").textContent = `Aktiv: ${m.name} und ${w.name}. Spieler hören die Frau, Spielerinnen den Mann.`;
      toast("Fertige Stimmen aktiv");
    };
  }).catch(() => { /* egal */ });
  const probe = (kind) => { if (phone) remoteSend({ type: "voice_sample", kind }).then(() => toast("Probe läuft am TV")); else { Caller.stop(); Caller.sampleKind(kind); } };
  root.querySelectorAll("[data-probe]").forEach((b) => b.onclick = () => probe(b.dataset.probe));
  q("#elevenModel").onchange = async (e) => { await setEngine({ eleven_model: e.target.value }); out(e.target.value === "v4" ? "v4: neuestes Modell, versteht Regieanweisungen. Proben anhören." : e.target.value === "v3" ? "v3: mehr Gefühl, versteht Regieanweisungen. Proben anhören." : "v2: bewährt und gleichmäßig. Proben anhören."); };
  q("#elevenAll").onclick = async () => {
    if (!SETTINGS.eleven_voice_id) return toast("Bitte erst eine Stimme wählen");
    await setEngine({ eleven_all_ok: true });
    const b = q("#elevenAll"); b.textContent = "✓ Alle Ansagen werden erzeugt"; b.classList.remove("gold"); b.classList.add("ghost");
    out("Der PC erzeugt jetzt alle Ansagen im Hintergrund. Das dauert eine Weile, gespielt werden kann trotzdem.");
  };
  q("#elevenVoice").onchange = async (e) => {
    const o = e.target.selectedOptions[0];
    // jede einmal gewaehlte Stimme bleibt vorbereitet (z. B. Frau und Mann), hoechstens 3
    const ids = [...new Set([...(Array.isArray(SETTINGS.eleven_voice_ids) ? SETTINGS.eleven_voice_ids : []), e.target.value].filter(Boolean))].slice(-3);
    await setEngine({ eleven_voice_id: e.target.value, eleven_voice_ids: ids, eleven_voice_label: e.target.value ? (o.textContent.split(" · ")[0] || "") : "" });
    if (e.target.value) out(SETTINGS.eleven_all_ok ? "Ansagen werden jetzt im Hintergrund erzeugt." : "Stimme gewählt. Jetzt die Proben anhören.");
  };
  if (SETTINGS.voice_engine === "elevenlabs") loadEleven();
}
function openVoicePhone() {
  const bg = openModal(`<span class="eyebrow">Ansager</span><h2>Stimme</h2>${elevenBoxHTML()}
    <div class="actions"><button class="btn ghost" data-a="close">Fertig</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bindEleven(bg);
  bg.querySelector('[data-a="close"]').onclick = closeModal;
}

// Handy: Fernbedienung
// Melden geht in der Dartrunde-App (Konto noetig), damit Meldungen beim Spieler bleiben und er den Stand sieht
const KONTEN_MELDEN = "#melden-aus";
// im laufenden Spiel nur als leiser Link ganz unten, damit die Fernbedienung nicht voller wird
const H_MELDEN = `<a class="hmelden" href="${KONTEN_MELDEN}" target="_blank" rel="noopener">Idee oder Fehler melden</a>`;
VIEWS.handy = function () {
  const view = $("#view");
  if (!isPhone() && API.mode === "server") { view.innerHTML = `<div class="empty">Die Fernbedienung ist fürs Handy gedacht. <button class="btn" id="phoneBtn">Handy verbinden</button></div>`; $("#phoneBtn").onclick = () => openPhoneModal("mit"); return; }
  if (API.mode !== "server") { view.innerHTML = `<div class="empty">So sieht zu Hause die Fernbedienung auf dem Handy aus, sobald es mit dem Dart-PC verbunden ist.</div>`; return; }
  const H = { ver: -1, st: null };
  view.innerHTML = `<div class="phone stack"><div id="hStatus" class="stack"><span class="muted">Verbinde …</span></div></div>`;
  view.addEventListener("click", (e) => { if (e.target.closest("#hScheibe")) camFixFromPhone(); });   // Warnung „Scheibe verdreht“
  const paint = () => {
    const st = H.st, box = $("#hStatus"); if (!box) return;
    if (UI.modal) return; // waehrend ein Korrektur-Fenster offen ist, nichts unterm Finger verschieben
    const g = st && st.state && st.state.game;
    const warn = (st && !st.tv_online ? `<div class="hwarn">Der TV antwortet nicht. Ist die App am Dart-PC offen?</div>` : "")
      + (st && st.scheibe ? `<div class="hwarn scheibe" role="alert"><b>Scheibe verdreht.</b> Treffer können danebenliegen. Scheibe gerade rücken, Pfeile raus, dann neu kalibrieren.<button class="btn gold" type="button" id="hScheibe">Jetzt neu kalibrieren</button></div>` : "");
    if (!st || !st.state) { box.innerHTML = `${warn}<div class="panel"><span class="muted">Warte auf den TV …</span></div><button class="btn ghost" id="hVoice"><span class="em" aria-hidden="true">🔊</span>Ansager-Stimme</button>`; $("#hVoice").onclick = openVoicePhone; return; }
    const me = myId();
    const xg = st.state.xg;
    // "Kurz helfen?" (Stichprobe): bei 501 und bei Spiele & Training gleich
    const q = st.state.spz, zeigeSpz = q && !q.wer && !(UI.spzWeg || {})[q.id] && (q.pid === me || (q.nur === "alle" && H.rolle === "besitzer"));
    const spzKarte = zeigeSpz ? `<div class="panel stack spzfrage" role="status"><span class="eyebrow">Kurz helfen?</span>
        <b>Wo steckt die Spitze von ${q.pid === me ? `deinem Pfeil ${q.di + 1}` : `Pfeil ${q.di + 1} von ${esc(q.name)}`}?</b>
        <span class="hint">Einmal im Kamerabild antippen. Das bringt der Erkennung echte Beispiele bei.</span>
        <div class="row"><button class="btn gold" data-spzfrage="ja">Spitze antippen</button><button class="btn ghost" data-spzfrage="nein">Später</button></div></div>` : "";
    const bindSpz = () => {
      if (!zeigeSpz) return;
      const fertig = (dank) => { (UI.spzWeg = UI.spzWeg || {})[q.id] = 1; remoteSend({ type: "spzdone", id: q.id, dank }); H.dirty = true; };
      box.querySelector('[data-spzfrage="nein"]').onclick = () => { fertig(false); paint(); };
      box.querySelector('[data-spzfrage="ja"]').onclick = () => { remoteSend({ type: "spznimmt", id: q.id }); spitzeModal(q.d, { title: `Kurz helfen? · ${q.name}, Pfeil ${q.di + 1}`, quelle: "stichprobe", later: "Später", sheet: true,
        back: () => { closeModal(); fertig(false); paint(); },
        pick: (nd) => { closeModal(); if (label(nd) !== label(q.d)) remoteSend(q.x ? { type: "xedit", ti: q.ti, di: q.di, ...nd } : { type: "edit", leg: q.leg, ti: q.ti, di: q.di, ...nd }).then(() => toast(`Korrigiert: ${label(nd)}`)); else toast("Stimmt. Danke!"); fertig(true); paint(); } }); };
    };
    if (!st.state.night && xg && XDEFS[xg.kind] && (st.state.view === "#xspiel" || (!g && !xg.saved && xg.turns.length))) { box.innerHTML = warn + spzKarte + phoneX(xg, st.state, me); bindPhoneX(box, xg); bindSpz(); return; }
    if (st.state.night) {
      box.innerHTML = `<div class="panel stack" style="text-align:center"><span class="eyebrow">Feierabend</span><h2 style="margin:0"><span class="em" aria-hidden="true">🌙</span>Gute Nacht!</h2><span class="muted">Der PC fährt gleich herunter.</span>
        <button class="btn gold big" id="hNoNight">Doch weiterspielen</button></div>`;
      $("#hNoNight").onclick = () => remoteSend({ type: "feierabend_cancel" }).then((r) => { if (r && r.tv_online) toast("Abgebrochen"); });
      return;
    }
    if (!g) {
      box.innerHTML = `${warn}<div class="panel stack"><h1 class="ptitle">Gerade läuft kein Spiel</h1>
        <a class="btn gold big" href="#start">Neues Spiel starten</a>
        <a class="btn big" href="#spiele"><span class="em" aria-hidden="true">🎯</span>Spiele &amp; Training</a>
        ${me ? `<button class="btn big" id="hJoin">${avatar(me, PLAYERS[me].name, "sm")}Ich spiel mit</button>` : `<a class="btn big" href="#ich">Ich spiel mit</a>`}
        <span class="hint">„Ich spiel mit“ setzt dich am TV auf die Liste fürs nächste Spiel.</span></div>
        <div class="hrow"><button class="btn ghost" id="hCam"><span class="em" aria-hidden="true">📷</span>Kameras reparieren</button><button class="btn ghost" id="hNight"><span class="em" aria-hidden="true">🌙</span>Feierabend</button></div>
        <button class="btn ghost" id="hVoice"><span class="em" aria-hidden="true">🔊</span>Ansager-Stimme</button><a class="btn ghost" href="#ringlicht"><span class="em" aria-hidden="true">💡</span>Finish-Licht am Ring</a>
        <a class="btn ghost" href="${KONTEN_MELDEN}" target="_blank" rel="noopener"><span class="em" aria-hidden="true">💬</span>Idee oder Fehler melden</a>`;
      $("#hVoice").onclick = openVoicePhone;
      $("#hCam").onclick = camFixFromPhone;
      $("#hNight").onclick = feierabendAsk;
      const j = $("#hJoin"); if (j) j.onclick = () => remoteSend({ type: "join", id: me }).then((r) => r && toast("Du stehst auf der Liste"));
      return;
    }
    GAME = g; // nur zum Rechnen, das Handy speichert nichts
    const S = gameState(), cur = S.cur, legIdx = GAME.legs.length - 1;
    const hold = st.state.hold && st.state.hold.leg === legIdx && cur.winner === null ? st.state.hold : null;
    const pi = hold ? hold.pi : cur.winner !== null ? cur.winner : cur.cur;
    const ti = (() => { for (let i = cur.turns.length - 1; i >= 0; i--) if (cur.turns[i].pi === pi) return i; return -1; })();
    const t = ti >= 0 ? cur.turns[ti] : null;
    const showTurn = t && (!t.complete || hold || cur.winner !== null) ? t : null;
    const rem = showTurn ? showTurn.rem : cur.players[pi].rem;
    const darts = showTurn ? showTurn.darts : [];
    const ways = cur.winner === null && !hold && cur.players[pi].opened ? checkoutWays(rem, 3 - darts.length, S.st.outMode, nextThrower(pi).id) : [];
    const modal = st.state.modal, who = nextThrower(pi);
    const legWon = cur.winner !== null && S.matchWinner === null;
    const canAdd = cur.winner === null && !hold && darts.length < 3;
    // Ist die eigene Runde noch leer, die letzte fertige Runde zum Korrigieren anbieten
    let prevTi = -1;
    if (!darts.length) for (let i = cur.turns.length - 1; i >= 0; i--) if (cur.turns[i].complete && cur.turns[i].darts.length) { prevTi = i; break; }
    const prevT = prevTi >= 0 ? cur.turns[prevTi] : null;
    const isMe = me && who.id === me;
    const tile = (i) => darts[i] ? `<button class="htile on ${darts[i].m === 3 ? "t" : ""} ${darts[i].s === 0 ? "miss" : ""} ${darts[i].doubt ? "doubt" : ""}" data-ed="${i}"><small>Pfeil ${i + 1}</small>${label(darts[i])}${darts[i].doubt ? `<span class="alt">${doubtAlt(darts[i]) ? "oder " + label(doubtAlt(darts[i])) : "unsicher"}</span>` : ""}</button>`
      : canAdd && i === darts.length ? `<button class="htile add" data-add="1"><small>Pfeil ${i + 1}</small>+ fehlt</button>` : `<span class="htile"><small>Pfeil ${i + 1}</small>·</span>`;
    box.innerHTML = `${warn}${spzKarte}
      <div class="panel stack hstat ${isMe ? "mine" : ""}">
        <span class="eyebrow">${cur.winner !== null ? (st.state.finishPending ? "Check-out? Pfeile ziehen, dann zählt es" : "Leg gewonnen") : hold ? "Pfeile ziehen · dann " + esc(GAME.players[cur.cur].name) : isMe ? "Du bist dran" : "An der Linie"} · Leg ${GAME.legs.length}</span>
        <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap"><b class="hname">${avatar(who.id, who.name)} <span>${esc(who.name)}${honors(who.id)}</span></b><span class="hrest">${rem}</span></div>
        ${ways.length ? `<div class="hway"><span class="label">Checkout</span><b>${ways[0].map(coLabel).join(" · ")}</b></div>` : ""}
        <div class="htiles">${[0, 1, 2].map(tile).join("")}</div>
        ${prevT ? `<div class="hprev"><span class="muted">Letzte Runde ${esc(GAME.players[prevT.pi].name)}:</span> ${prevT.darts.map((d, i) => `<button class="chip" data-edp="${i}">${label(d)}</button>`).join("")} <b>${prevT.bust ? "Busted" : prevT.score}</b></div>` : ""}
        <span class="hint">${darts.length || prevT ? "Falsch erkannt? Pfeil antippen." : "Die Kamera zählt. Fehlt ein Pfeil, tippe auf „+ fehlt“."}</span>
      </div>
      ${legWon ? `<button class="btn gold big hnext" id="hNext">Nächstes Leg ▶</button>
        <span class="hint" style="text-align:center">${st.state.legLeft ? "Sonst startet es gleich von selbst (Countdown am TV)." : st.state.finishPending ? "Der Check-out zählt, sobald die Pfeile gezogen sind oder du hier tippst." : "Startet das nächste Leg am TV."}</span>
        <button class="btn ghost" id="hUndo">↶ Check-out zurücknehmen</button>` : ""}
      ${modal === "match" ? `<div class="hrow"><button class="btn gold big" id="hSave">Fertig</button><button class="btn big" id="hRematch">Revanche</button></div>` : ""}
      ${!modal && !legWon && S.matchWinner === null ? `<div class="hrow"><button class="btn big" id="hUndo">↶ Rückgängig</button><button class="btn gold big" id="hEnd">Runde beenden</button></div>` : ""}
      <button class="btn ghost" id="hRounds">Ältere Runden korrigieren</button>
      <div class="panel hlist">${GAME.players.map((p, i) => `<span class="${i === cur.cur && cur.winner === null ? "cur" : ""} ${me && nextThrower(i).id === me ? "me" : ""}">${esc(p.name)} <b>${(() => { const lt = cur.turns[cur.turns.length - 1]; return lt && !lt.complete && lt.pi === i ? lt.rem : cur.players[i].rem; })()}</b>${S.legsWon[i] ? ` · ${S.legsWon[i]} ${S.legsWon[i] === 1 ? "Leg" : "Legs"}` : ""}</span>`).join("")}</div>
      <div class="hrow"><button class="btn ghost" id="hCam"><span class="em" aria-hidden="true">📷</span>Kameras reparieren</button><button class="btn ghost danger" id="hAbort">Spiel abbrechen</button></div>
      ${H_MELDEN}`;
    const ed = (tt, tIdx, di) => phoneFix(tt, di, (d) => remoteSend({ type: "edit", leg: legIdx, ti: tIdx, di, ...d }));
    box.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => ed(t, ti, +b.dataset.ed));
    box.querySelectorAll("[data-edp]").forEach((b) => b.onclick = () => ed(prevT, prevTi, +b.dataset.edp));
    const add = box.querySelector("[data-add]");
    if (add) add.onclick = () => phoneFix({ pi: cur.cur, darts: [], turnNo: 0 }, darts.length, (d) => remoteSend({ type: "dart", ...d }));
    const on = (id, f) => { const el = $(id); if (el) el.onclick = f; };
    on("#hNext", () => remoteSend({ type: "nextleg" }));
    on("#hSave", () => remoteSend({ type: "finish", rematch: false }));
    on("#hRematch", () => remoteSend({ type: "finish", rematch: true }));
    on("#hUndo", () => remoteSend({ type: "undo" }));
    on("#hEnd", () => remoteSend({ type: "end" }));
    on("#hRounds", () => phoneRounds(legIdx));
    on("#hCam", camFixFromPhone);
    bindSpz();
    on("#hAbort", () => abbruchFrage({ ...spielAbbruchInfo(GAME), sheet: true, los: (speichern) => remoteSend({ type: "abort", save: speichern }) }));
  };
  const hBox = $("#hStatus");
  const tick = async () => {
    try {
      const warte = H.dirty || UI.modal ? -1 : H.ver;   // Korrektur offen: wie bisher alle 500 ms
      const st = await API.call("GET", "remote/state?warte=" + warte + (myId() ? "&ich=" + myId() : ""));
      if (st.ver !== H.ver || !!st.tv_online !== !!(H.st && H.st.tv_online) || !!st.scheibe !== !!(H.st && H.st.scheibe) || H.dirty) { const neu = st.ver !== H.ver; H.ver = st.ver; H.st = st; H.dirty = !!UI.modal; paint(); handyEinpassen(); return neu; }
    } catch (e) { if (e.status === 401) { API.needLogin = true; location.hash = "#pin"; } }
    return false;
  };
  stateSchleife(() => document.body.contains(hBox), tick);
  API.call("GET", "remote/whoami").then((w) => { H.rolle = w.rolle; if (w.spieler && w.spieler.id && !myId()) store("dartrunde.me", w.spieler.id); }).catch(() => {});
};

/** Handy im Spiel: alles muss ueber die untere Leiste passen, bei jeder Groesse und jedem Spielstand.
 *  Reichen die kompakten Abstaende nicht (z. B. Checkout-Zeile auf kleinen Handys, quer mit vielen Spielern),
 *  wird die Ansicht so weit verkleinert, dass sie passt. */
function handyEinpassen() {
  const box = $("#hStatus"); if (!box) return;
  box.style.zoom = "";
  const tb = document.querySelector(".tabbar"), unten = tb && getComputedStyle(tb).display !== "none" ? tb.getBoundingClientRect().top : innerHeight;
  const r = box.getBoundingClientRect(), frei = unten - 8 - (r.top + scrollY);
  if (r.height > frei && frei > 0) box.style.zoom = Math.max(0.6, frei / r.height);
}
addEventListener("resize", handyEinpassen);

