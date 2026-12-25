"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): App-Zustand, Router, Neues Spiel, Board, Kamera-Ansicht, Meine Pfeile, Spiel, Spielzuege, Modale, Korrigieren, Tastatur
// ------------------------------------------------------------ App-Zustand
let SETTINGS = { ...DEFAULT_SETTINGS };
let GAME = store("dartrunde.current");
const UI = { hold: null, holdTimer: null, buf: { m: 1, digits: "" }, sort: { key: "average", dir: -1 }, setup: store("dartrunde.setup") || { order: [], start: 501, inMode: "straight", outMode: "double", legsToWin: 2 } };
function saveCurrent() { if (isPhone()) return; store("dartrunde.current", GAME); navGameSync(); pushState(); onlineQueue(); }
/** Reiter "Laufendes Spiel": fuer 501/301 und genauso fuer die Spiele aus "Spiele & Training" */
function navGameSync() {
  const a = $("#navGame"); if (!a) return;
  const x = !GAME && XG && !XG.saved;
  a.hidden = !GAME && !x; a.setAttribute("href", x ? "#xspiel" : "#spiel");
}
function saveSetup() { store("dartrunde.setup", UI.setup); }

// ------------------------------------------------------------ Router
const VIEWS = {};
function route() {
  let name = (location.hash || (isPhone() ? "#handy" : "#start")).slice(1);
  if (isPhone()) {
    // Tablet an der Linie: bleibt immer in seiner Ansicht (auch nach Neuladen oder abgelaufener Kopplung)
    // Das Tablet darf alles wie das Besitzer-Handy, dazu die Optionen; "Spiel" ist dort die Tablet-Ansicht
    if (name.startsWith("linie=")) name = "linie";   // alte iPad-Adresse mit Kopplung
    const tablet = !!store("dartrunde.linie");
    if (tablet && ["handy", "pin", "kontologin"].includes(name)) { location.hash = "#linie"; return; }
    if (name.startsWith("mitspielen=")) { UI.mitCode = name.slice(11).replace(/[^A-Za-z0-9_-]/g, ""); location.hash = "#mitspielen"; return; }
    if (name.startsWith("konto=")) { UI.kontoCode = name.slice(6).replace(/[^A-Z0-9]/g, ""); location.hash = "#pin"; return; } // zurueck von der Konto-Bestaetigung
    if (name === "kontologin") { if (API.needLogin) { UI.kontoAuto = true; location.hash = "#pin"; } else location.hash = "#handy"; return; } // aus der Dartrunde-App: gleich mit Konto anmelden
    if (API.needLogin && name !== "pin" && name !== "linie" && !(name === "mitspielen" && UI.mitCode)) { location.hash = "#pin"; return; }
    if ((tablet ? ["spiel", "kamera", "xspiel"] : ["spiel", "kamera", "optionen", "xspiel"]).includes(name.split("/")[0])) { location.hash = "#handy"; return; }
  }
  const [base, arg] = name.split("/"); name = base;
  const v = VIEWS[name] ? name : "start";
  if (v === "spiel" && !GAME) { location.hash = "#start"; return; }
  if (v === "xspiel" && !XG) { location.hash = "#spiele"; return; }
  if (v !== "xspiel" && XUI.hold) { clearTimeout(XUI.holdTimer); XUI.hold = null; }
  const navv = v === "profil" ? (isPhone() && +arg === myId() ? "ich" : "spieler") : v === "rekorde" ? "spieler" : v === "xspiel" ? "spiel" : v;
  document.querySelectorAll("[data-nav]").forEach((a) => a.setAttribute("aria-current", a.dataset.nav === navv ? "page" : "false"));
  document.body.classList.toggle("in-game", v === "spiel" || v === "xspiel");
  document.body.classList.toggle("linie-an", v === "linie" && isPhone());
  document.body.classList.toggle("vor-kopplung", v === "pin" && !!API.needLogin);   // noch nicht verbunden: keine Reiter, die doch nur zur PIN fuehren
  // Andere Seite als eben: oben anfangen, wie in der Konten-App. Am Handy bleibt die Leiste unten stehen, sonst landet man
  // nach dem Scrollen mitten in der neuen Seite. Wird dieselbe Seite nur neu gezeichnet, bleibt die Stelle.
  const seite = v + "/" + (arg || "");
  if (UI.seite !== undefined && UI.seite !== seite) window.scrollTo(0, 0);
  UI.seite = seite;
  VIEWS[v](arg);
}
addEventListener("hashchange", route);

// ------------------------------------------------------------ Ansicht: Neues Spiel
VIEWS.start = async function () {
  const view = $("#view");
  const [plist, hist] = await Promise.all([loadPlayers(), HIST.load()]);
  // Wer oft dabei ist, steht vorne (gezaehlt: Partien der letzten 90 Tage, dann alle)
  const freq = {}, recent = Date.now() / 1000 - 90 * 86400;
  for (const g of hist || []) for (const p of g.players) freq[p.id] = (freq[p.id] || 0) + ((g.started || 0) > recent ? 1000 : 1);
  const players = Object.values(plist).filter((p) => !p.kopie).sort((a, b) => (freq[b.id] || 0) - (freq[a.id] || 0) || a.name.localeCompare(b.name, "de"));
  const lastGame = (hist || [])[(hist || []).length - 1];
  const lastIds = lastGame ? [...new Set(lastGame.players.map((p) => p.id))].filter((id) => plist[id]) : [];
  const groups = (SETTINGS.groups || []).map((g) => ({ ...g, ids: g.ids.filter((id) => plist[id]) }));
  const ids = new Set(players.map((p) => p.id));
  UI.setup.order = UI.setup.order.filter((id) => ids.has(id));
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  const s = UI.setup;
  const segBtns = (key, opts) => Object.entries(opts).map(([k, l]) => `<button type="button" data-set="${key}" data-val="${k}" aria-pressed="${String("false" in opts ? !!s[key] : s[key]) === k}">${l}</button>`).join("");
  const outHelp = { straight: "Jedes Feld beendet das Leg.", double: "Das Leg endet mit einem Doppel oder dem Bull.", master: "Das Leg endet mit Doppel, Triple oder dem Bull." };
  const inHelp = { straight: "Jeder Treffer zählt sofort.", double: "Punkte zählen erst nach einem Doppel.", master: "Punkte zählen erst nach Doppel oder Triple." };
  view.innerHTML = `
  <div class="setup">
    <div class="setup-hero">
      <div class="stack" style="gap:6px">
        <h1>Wer steht heute an der Linie?</h1>
        <p class="lead">Spieler antippen, Regeln wählen, los geht’s.</p>
      </div>
      <div class="row">${API.mode === "server" && !isPhone() ? `<button class="qrcard" id="phoneConnect" aria-label="Mitspielen mit dem Handy"><span id="qrMini" class="qrmini"></span><span class="stack" style="gap:2px;text-align:left"><b><span class="em" aria-hidden="true">📱</span>Mitspielen mit dem Handy</b><small>Pfeile eintragen, 12 Stunden</small></span></button>` : ""}${GAME && !isPhone() ? `<button class="btn" id="resume">Laufendes Spiel fortsetzen</button>` : ""}${isPhone() ? `<a class="btn" href="#spiele"><span class="em" aria-hidden="true">🎯</span>Spiele &amp; Training</a>` : ""}${API.mode === "server" ? `<a class="btn" href="#online"><span class="em" aria-hidden="true">🌐</span>Online-Spiel</a>` : ""}${lichtDa() ? `<button class="btn ghost" id="lichtBtn"><span class="em" aria-hidden="true">💡</span>Licht an</button>` : ""}${API.mode === "server" && !isPhone() ? `<button class="btn ghost" id="nightBtn"><span class="em" aria-hidden="true">🌙</span>Feierabend</button>` : ""}</div>
    </div>
    <section class="panel stack" aria-labelledby="h-players">
      <div class="row" style="justify-content:space-between"><h2 class="h3" id="h-players">Spieler</h2><span class="hint">Antippen zum Hinzufügen, so viele ihr wollt</span></div>
      ${groups.length || lastIds.length >= 2 ? `<div class="groups"><span class="label">Gruppen</span>
        ${groups.map((g, i) => `<span class="grp"><button type="button" class="chip gchip" data-grp="${i}" aria-pressed="${g.ids.length > 0 && g.ids.length === s.order.length && g.ids.every((id) => s.order.includes(id))}">👥 ${esc(g.name)} <small>${g.ids.length}</small></button><button type="button" class="iconbtn sm" data-gedit="${i}" aria-label="Gruppe ${esc(g.name)} bearbeiten">✎</button></span>`).join("")}
        ${lastIds.length >= 2 ? `<button type="button" class="chip gchip" id="lastPlayers">↺ Wie letztes Mal <small>${lastIds.length}</small></button>` : ""}
      </div>` : ""}
      ${lastIds.length >= 2 && !s.order.length ? `<button type="button" class="btn gold big quickgo" id="quickGo"><span aria-hidden="true">▶</span><span>Los, wie letztes Mal<small>${lastIds.map((id) => esc(plist[id].name)).join(" · ")} · ${UI.setup.start} ${OUT_NAME[UI.setup.outMode] || ""}</small></span></button>` : ""}
      <div class="chips">${players.length ? players.map((p) => `<button type="button" class="chip" data-pick="${p.id}" aria-pressed="${s.order.includes(p.id)}">${avatar(p.id, p.name, "sm")}${esc(p.name)}${honors(p.id)}</button>`).join("") : `<div class="empty">Noch keine Spieler. Legt unten das erste Konto an.</div>`}</div>
      ${UI.newOpen || UI.draftNew || !players.length ? `<form class="row" id="newPlayer">
        <input type="text" id="newName" placeholder="Neuer Spieler, z. B. Jürgen" maxlength="30" style="flex:1" autocomplete="off" enterkeyhint="done">
        <button class="btn" type="submit">Konto anlegen</button>
      </form>` : `<div class="row"><button type="button" class="chip" id="newOpen">＋ Neuer Spieler</button></div>`}
      <div class="field" ${s.order.length ? "" : "hidden"}>
        <div class="row" style="justify-content:space-between"><span class="label">Wurfreihenfolge</span>
          <span class="row"><button class="btn ghost" type="button" id="saveGroup" ${s.order.length < 2 ? "disabled" : ""}>Als Gruppe speichern</button><button class="btn ghost" type="button" id="shuffle" ${s.order.length < 2 ? "disabled" : ""}>Reihenfolge auslosen</button></span></div>
        ${s.order.length ? `<ol class="order">${s.order.map((id, i) => `<li><span class="name">${avatar(id, byId[id].name, "sm")}${esc(byId[id].name)}${honors(id)}${s.teams ? ` <span class="teamtag t${i % 2}">Team ${i % 2 + 1}</span>` : ""}</span><span class="acts">
          <button class="iconbtn" type="button" data-up="${i}" aria-label="Nach oben" ${i === 0 ? "disabled" : ""}>↑</button>
          <button class="iconbtn" type="button" data-down="${i}" aria-label="Nach unten" ${i === s.order.length - 1 ? "disabled" : ""}>↓</button>
          <button class="iconbtn" type="button" data-rm="${i}" aria-label="Entfernen">✕</button></span></li>`).join("")}</ol>` : `<div class="empty">Noch niemand ausgewählt.</div>`}
      </div>
    </section>
    <section class="panel stack" aria-labelledby="h-rules">
      <div class="row" style="justify-content:space-between;align-items:center"><h2 class="h3" id="h-rules">Spielregeln</h2>${UI.rulesOpen ? `<button type="button" class="btn ghost" id="rulesClose">Fertig</button>` : ""}</div>
      ${!UI.rulesOpen ? `<div class="rulesum"><span class="tag gold">${s.start}</span><span class="tag">${OUT_NAME[s.outMode]}</span>${s.inMode !== "straight" ? `<span class="tag">${MODES[s.inMode]} In</span>` : ""}<span class="tag">First to ${s.legsToWin}</span>${s.teams ? `<span class="tag">Teams</span>` : ""}${s.wheel ? `<span class="tag">🍀 Glücksrad</span>` : ""}<button type="button" class="btn ghost" id="rulesOpen">Ändern</button></div>` : `
      <div class="field"><span class="label">Spielart</span><div class="seg">${segBtns("teams", { false: "Jeder für sich", true: "Teams (2 gegen 2)" })}</div>
        <span class="hint">${s.teams ? (s.order.length >= 3 ? "Zwei Teams teilen sich ihre Punkte. Abwechselnd nach der Wurfreihenfolge eingeteilt, im Team wird reihum geworfen." : "Für Teams mindestens drei, am besten vier Spieler auswählen.") : "Jeder spielt gegen jeden."}</span></div>
      <div class="field"><span class="label">Startpunkte</span><div class="seg">${segBtns("start", { 301: "301", 501: "501", 701: "701" })}</div></div>
      <div class="field"><span class="label">Check-out</span><div class="seg">${segBtns("outMode", { straight: "Single Out", double: "Double Out", master: "Master Out" })}</div><span class="hint">${outHelp[s.outMode]}</span></div>
      <div class="field"><span class="label">Check-in</span><div class="seg">${segBtns("inMode", { straight: "Single In", double: "Double In", master: "Master In" })}</div><span class="hint">${inHelp[s.inMode]}</span></div>
      <div class="field"><span class="label">Anwurf</span><div class="seg">${segBtns("wheel", { false: "Nach Reihenfolge", true: "🍀 Glücksrad" })}</div>
        <span class="hint">${s.wheel ? "Vor dem Spiel dreht am TV ein Glücksrad und lost aus, wer anfängt. Danach geht es in der Reihenfolge oben weiter." : "Es fängt an, wer oben in der Reihenfolge zuerst steht."}</span></div>
      <div class="field"><span class="label">Gewonnen hat, wer zuerst so viele Legs holt</span>
        <div class="stepper"><button class="iconbtn" type="button" id="legMinus" aria-label="Weniger Legs">−</button><output id="legsOut">${s.legsToWin}</output><button class="iconbtn" type="button" id="legPlus" aria-label="Mehr Legs">+</button><span class="hint">First to ${s.legsToWin}</span></div></div>`}
      <div class="gobar ${s.order.length ? "" : "empty"}"><button class="btn gold big" id="go" ${s.order.length && (!s.teams || s.order.length >= 3) ? "" : "disabled"}>${s.order.length ? `Spiel starten · ${s.order.length} ${s.order.length === 1 ? "Spieler" : "Spieler"}` : "Erst Spieler antippen"}</button></div>
      ${API.mode === "server" && (!isPhone() || store("dartrunde.linie")) ? `<button class="btn ghost" type="button" id="freundEinl">🌐 Freund einladen</button>` : ""}
      ${GAME ? `<span class="hint">Ein neues Spiel ersetzt das laufende.</span>` : ""}
    </section>
  </div>`;
  const rerender = () => { saveSetup(); VIEWS.start(); };
  view.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => { const id = +b.dataset.pick; s.order = s.order.includes(id) ? s.order.filter((x) => x !== id) : [...s.order, id]; rerender(); });
  view.querySelectorAll("[data-grp]").forEach((b) => b.onclick = () => { s.order = groups[+b.dataset.grp].ids.slice(); rerender(); Sound.pop(); });
  if ($("#lastPlayers")) $("#lastPlayers").onclick = () => { s.order = lastIds.slice(); rerender(); Sound.pop(); };
  $("#saveGroup").onclick = () => groupModal(null, s.order.slice(), rerender);
  view.querySelectorAll("[data-gedit]").forEach((b) => b.onclick = () => groupModal(+b.dataset.gedit, s.order.slice(), rerender));
  view.querySelectorAll("[data-up]").forEach((b) => b.onclick = () => { const i = +b.dataset.up; [s.order[i - 1], s.order[i]] = [s.order[i], s.order[i - 1]]; rerender(); });
  view.querySelectorAll("[data-down]").forEach((b) => b.onclick = () => { const i = +b.dataset.down; [s.order[i + 1], s.order[i]] = [s.order[i], s.order[i + 1]]; rerender(); });
  view.querySelectorAll("[data-rm]").forEach((b) => b.onclick = () => { s.order.splice(+b.dataset.rm, 1); rerender(); });
  view.querySelectorAll("[data-set]").forEach((b) => b.onclick = () => { const k = b.dataset.set; s[k] = k === "start" ? +b.dataset.val : k === "teams" || k === "wheel" ? b.dataset.val === "true" : b.dataset.val; rerender(); });
  if ($("#legMinus")) {
    $("#legMinus").onclick = () => { s.legsToWin = Math.max(1, s.legsToWin - 1); rerender(); };
    $("#legPlus").onclick = () => { s.legsToWin = Math.min(11, s.legsToWin + 1); rerender(); };
  }
  if ($("#rulesOpen")) $("#rulesOpen").onclick = () => { UI.rulesOpen = true; VIEWS.start(); };
  if ($("#rulesClose")) $("#rulesClose").onclick = () => { UI.rulesOpen = false; VIEWS.start(); };
  if ($("#newOpen")) $("#newOpen").onclick = () => { UI.newOpen = true; VIEWS.start().then(() => { const n = $("#newName"); if (n) n.focus(); }); };
  if ($("#quickGo")) $("#quickGo").onclick = () => { s.order = lastIds.slice(); saveSetup(); $("#go").disabled = false; $("#go").onclick(); };
  $("#shuffle").onclick = () => { for (let i = s.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [s.order[i], s.order[j]] = [s.order[j], s.order[i]]; } rerender(); Sound.pop(); };
  // Getippter Name bleibt stehen, auch beim Umschalten der Regeln oder Seitenwechsel
  if ($("#newName")) { $("#newName").value = UI.draftNew || ""; $("#newName").oninput = (e) => { UI.draftNew = e.target.value; }; }
  if ($("#newPlayer")) $("#newPlayer").onsubmit = async (e) => {
    e.preventDefault();
    try { const p = await API.createPlayer($("#newName").value); UI.draftNew = ""; UI.newOpen = false; s.order.push(p.id); rerender(); toast(`${p.name} ist dabei`); }
    catch (err) { toast(err.message); }
  };
  if ($("#resume")) $("#resume").onclick = () => { location.hash = "#spiel"; };
  if ($("#nightBtn")) $("#nightBtn").onclick = feierabendAsk;
  if ($("#lichtBtn")) { $("#lichtBtn").onclick = lichtUmschalten; lichtKnopfStand(); }
  if ($("#phoneConnect")) { $("#phoneConnect").onclick = () => openPhoneModal("mit"); fillMiniQR(); }
  if ($("#freundEinl")) $("#freundEinl").onclick = () => freundEinladen("x01", s.order);
  $("#go").onclick = () => {
    Sound.unlock();
    GAME = {
      settings: { start: s.start, inMode: s.inMode, outMode: s.outMode, legsToWin: s.legsToWin, ...(s.teams ? { teams: true } : {}), ...(s.wheel ? { wheel: true } : {}) },
      players: s.teams ? makeTeams(s.order.map((id) => ({ id, name: byId[id].name }))) : s.order.map((id) => ({ id, name: byId[id].name })),
      legs: [{ starter: 0, turns: [] }], started: Date.now(), saved: false,
    };
    if (isPhone()) { // Das Handy schickt das Spiel an den TV
      const g = GAME; GAME = null;
      remoteSend({ type: "start", game: g }).then(() => { location.hash = "#handy"; });
      return;
    }
    saveCurrent();
    location.hash = "#spiel";
    gameIntro();
  };
};

/** Zwei Teams abwechselnd nach Wurfreihenfolge: 1., 3., 5. … gegen 2., 4., 6. … */
function makeTeams(ps) {
  return [0, 1].map((t) => { const members = ps.filter((_, i) => i % 2 === t); return { id: null, name: members.map((m) => m.name).join(" & "), members }; });
}

/** Gruppe anlegen (idx null) oder bearbeiten: Name, aktuelle Auswahl uebernehmen, loeschen. */
async function saveGroups(groups) {
  SETTINGS.groups = groups;
  try { const r = await API.saveSettings({ groups }); SETTINGS.groups = r.groups || groups; } catch (e) { toast("Speichern fehlgeschlagen: " + e.message); }
}
function groupModal(idx, order, after) {
  const groups = (SETTINGS.groups || []).slice();
  const g = idx === null ? null : groups[idx];
  const names = (ids) => ids.map((id) => PLAYERS[id] ? esc(PLAYERS[id].name) : null).filter(Boolean).join(", ");
  const bg = openModal(`<span class="eyebrow">${g ? "Gruppe bearbeiten" : "Neue Gruppe"}</span><h2>${g ? esc(g.name) : "Als Gruppe speichern"}</h2>
    <form id="grpF" class="stack" style="gap:12px">
      <input type="text" id="grpName" maxlength="30" placeholder="z. B. Saunagruppe" value="${g ? esc(g.name) : ""}" autofocus autocomplete="off">
      ${g ? `<p class="muted" style="margin:0">Jetzt drin: ${names(g.ids) || "niemand"}</p>` : ""}
      ${order.length ? `<p class="muted" style="margin:0">${g ? "Aktuelle Auswahl" : "Wer reinkommt"}: ${names(order)}</p>` : ""}
      <div class="actions">
        ${g ? `<button type="button" class="btn ghost danger" data-a="del">Gruppe löschen</button>` : ""}
        ${g && order.length >= 2 ? `<button type="button" class="btn" data-a="take">Aktuelle Auswahl übernehmen</button>` : ""}
        <button type="submit" class="btn gold">${g ? "Namen speichern" : "Speichern"}</button>
      </div>
    </form>`, (k) => { if (k === "Escape") closeModal(); });
  const nameOf = () => bg.querySelector("#grpName").value.trim().slice(0, 30);
  const done = async (list, msg) => { await saveGroups(list); closeModal(); toast(msg); after(); };
  bg.querySelector("#grpF").onsubmit = (e) => {
    e.preventDefault();
    const name = nameOf(); if (!name) { toast("Bitte einen Namen eingeben."); return; }
    if (g) { groups[idx] = { ...g, name }; return done(groups, "Gruppe gespeichert"); }
    const same = groups.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
    if (same >= 0) groups[same] = { name, ids: order }; else groups.push({ name, ids: order });
    done(groups, `Gruppe „${name}“ gespeichert`);
  };
  const take = bg.querySelector('[data-a="take"]'); if (take) take.onclick = () => { groups[idx] = { name: nameOf() || g.name, ids: order }; done(groups, "Gruppe aktualisiert"); };
  const del = bg.querySelector('[data-a="del"]'); if (del) del.onclick = () => { groups.splice(idx, 1); done(groups, "Gruppe gelöscht"); };
}

// ------------------------------------------------------------ Board
/** Fotorealistisches Board: Sisal-Struktur, Stahldraht, Zahlenring. Farben in BOARD_STYLES. */
/** Auswahl in den Optionen: Felder dunkel/hell, Ringe rot/gruen, Zahlenring, Sternenhimmel im Zahlenring */
const BOARD_STYLES = {
  klassisch: { name: "Klassisch", dark: "#191817", light: "#f1e3c2", red: "#d6232c", green: "#1fae4e", face: "#0b0b0d", stars: true },
  turnier: { name: "Turnier", dark: "#141414", light: "#efe0bd", red: "#c8202a", green: "#14904a", face: "#0b0b0d", stars: false },
  neon: { name: "Neon", dark: "#1a0f24", light: "#3a2350", red: "#ff4fc0", green: "#3fdcff", face: "#0c0711", stars: true },
  blau: { name: "Rot-Blau", dark: "#161a22", light: "#e9e4d6", red: "#d6232c", green: "#2366d6", face: "#0a0d14", stars: false },
  gold: { name: "Schwarz-Gold", dark: "#121212", light: "#2b2b2b", red: "#c9a227", green: "#8a8f96", face: "#060606", stars: true },
};
function boardColors() {
  const base = BOARD_STYLES[SETTINGS.board_style] || BOARD_STYLES.klassisch;
  if (SETTINGS.board_style === "eigene") return { ...base, ...(SETTINGS.board_colors || {}) };
  // gezeichnet in den Farben der echten Scheibe (beim Foto aus den Kameras abgelesen)
  if (SETTINGS.board_style === "real") return { ...base, stars: false, ...(SETTINGS.board_colors_real || {}) };
  return base;
}
// ------------------------------------------------------------ Ansicht "Kamera"
// Echtes Foto der leeren Scheibe (nach jedem Ziehen neu), gezaehlte Pfeile als gelbe Markierung, daneben die Kameras live.
const isKamStyle = (marksId) => SETTINGS.board_style === "kamera" && API.mode === "server" && marksId !== "hl";
const kamPhotoT = (marksId) => (isKamStyle(marksId) && CAM.status && CAM.status.round_photo_t) || 0;
function markSVG(d, i) {
  if (isKamStyle() && SETTINGS.kamera_marks !== "normal")
    return `<g class="mark kam" transform="translate(${d.x},${d.y})"><circle r="8.5" fill="#ffd23f" stroke="#141414" stroke-width="3"/><text y="3.6" text-anchor="middle" font-size="10" font-weight="800" fill="#141414" font-family="system-ui,sans-serif">${i + 1}</text></g>`;
  return `<g class="mark" transform="translate(${d.x},${d.y})"><circle r="9" fill="rgba(255,154,217,.25)"/><circle r="4.5" fill="#ff9ad9" stroke="#2a0420" stroke-width="1.5"/><text y="-12" text-anchor="middle" font-size="13" font-weight="700" fill="#ff9ad9">${i + 1}</text></g>`;
}
// ---------- Meine Pfeile: gelerntes Aussehen der Pfeil-Sets (lernt die Kamera im Hintergrund)
const PF = { list: [], t: 0, busy: null };
/** Gleicher Schluessel wie in camera.py (_pf_key) */
const pfKey = (name) => String(name || "").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").slice(0, 40).replace(/^_+|_+$/g, "");
function pfLoad(force) {
  if (API.mode !== "server") return Promise.resolve(PF.list);
  if (!force && Date.now() - PF.t < 20000) return Promise.resolve(PF.list);
  if (PF.busy) return PF.busy;
  PF.busy = API.call("GET", "camera/pfeile").then((r) => { PF.list = Array.isArray(r) ? r : []; PF.t = Date.now(); return PF.list; })
    .catch(() => PF.list).finally(() => { PF.busy = null; });
  return PF.busy;
}
const pfOf = (name) => PF.list.find((s) => s.key === pfKey(name));
const pfImg = (s, cam) => `/api/camera/pfeile/${encodeURIComponent(s.key)}/${cam ?? s.best}.png?v=${(s.cams[cam ?? s.best] || {}).v || 0}`;
/** Den gezaehlten Dart zu einem Kamera-Ereignis finden (laufende oder gerade beendete Runde). */
function camDartOf(ev) {
  let hit = null;
  const look = (darts) => (darts || []).forEach((d) => { if (d && d.cam && d.ev === ev.dart && (!d.evt || !ev.t || Math.abs(d.evt - ev.t) <= 2)) hit = d; });
  if (GAME) { const leg = GAME.legs[GAME.legs.length - 1]; (leg ? leg.turns.slice(-2) : []).forEach((t) => look(t.darts)); if (UI.hold) look(UI.hold.extra); }
  if (XG && XG.turns) XG.turns.slice(-2).forEach(look);
  return hit;
}
/** Die Kamera meldet: dieser Pfeil sieht anders aus als das Set des Spielers, der dran ist (wird nicht mitgelernt). */
function onFremdPfeil(ev) {
  // Nur markieren (der Pfeil wird nicht mitgelernt und nicht als Bild aufs Board gelegt). Keine Meldung im Spiel:
  // ob der Richtige wirft, fragt die App nicht mehr.
  if (!ev.fremd) return;
  const hit = camDartOf(ev);
  if (hit) { hit.fremd = true; if (GAME && $("#oche")) { saveCurrent(); renderGame(); } else if (XG && $("#xoche")) xRender(); }
}
/** Die Scheibe hat sich bewegt (beim Ziehen verdreht): Treffer koennen daneben liegen. Grosse Warnung mit Knopf zum Neu-Kalibrieren. */
function scheibeWarnung(px) {
  if (isPhone()) return;
  document.querySelectorAll(".werferwarn").forEach((x) => x.remove());
  clearTimeout(UI.wwT);
  const max = Math.max(0, ...Object.values(px || {}));
  const el = document.createElement("div");
  el.className = "werferwarn scheibe"; el.setAttribute("role", "alert");
  el.innerHTML = `<div class="ww-kopf"><span class="ww-zeichen" aria-hidden="true">!</span>Scheibe verdreht</div>
    <div class="ww-zeilen">
      <div class="ww-zeile"><span>Die Scheibe hat sich beim Ziehen bewegt${max ? ` (etwa ${String(max.toFixed(1)).replace(".", ",")} Pixel)` : ""}. <b>Treffer können jetzt danebenliegen.</b></span></div>
      <div class="ww-zeile"><span class="ww-set">Scheibe gerade rücken, alle Pfeile raus, dann neu kalibrieren. Dauert ein paar Sekunden.</span></div>
    </div>
    <div class="ww-fuss"><button class="btn gold" type="button" data-a="kal">Jetzt neu kalibrieren</button><button class="btn ghost" type="button" data-a="spaeter">Später</button></div>`;
  const weg = () => { clearTimeout(UI.wwT); el.classList.add("weg"); setTimeout(() => el.remove(), 200); };
  el.querySelector('[data-a="spaeter"]').onclick = weg;
  el.querySelector('[data-a="kal"]').onclick = () => { weg(); camRealign(); };
  document.body.appendChild(el);
  el.querySelector('[data-a="kal"]').focus();
}
/** Automatik: Spieler wirft mit einem anderen seiner Sets, oder ein neues Set wurde angelegt. */
async function onPfeilSet(ev) {
  // still umstellen, keine Meldung im Spiel (zu sehen unter Meine Pfeile)
  const hit = camDartOf(ev);
  if (hit) hit.fremd = false;
  try { SETTINGS = { ...SETTINGS, ...(await API.settings()) }; } catch (e) { /* egal */ }
  await pfLoad(true);
  if (GAME && $("#oche")) { saveCurrent(); renderGame(); } else if (XG && $("#xoche")) xRender();
}
/** Markierungen fuers Board; in der Ansicht "Kamera" darunter die gelernten Pfeile des Werfers. */
function marksHTML(darts, pid) {
  darts = darts.filter((d) => d.x !== undefined);
  let spr = "";
  const set = pid != null && isKamStyle() && SETTINGS.kamera_pfeile !== false ? pfOf(playerSet(pid)) : null;
  if (set && set.ready && set.best != null) {
    const c = set.cams[set.best], top = c && c.top != null ? c.top : 0, [tx, ty] = set.tip, [w, h] = set.size;
    const k = 112 / Math.max(60, ty - top);   // Pfeil etwa 112 Einheiten lang (Doppelring hat Radius 170)
    spr = darts.map((d) => (d.s === 0 && d.bounce) || d.fremd ? "" : `<g transform="translate(${d.x} ${d.y}) rotate(145) scale(${k.toFixed(3)}) translate(${-tx} ${-ty})" pointer-events="none"><image href="${pfImg(set)}" width="${w}" height="${h}" style="filter:drop-shadow(6px 8px 5px rgba(0,0,0,.6))"/></g>`).join("");
  }
  return spr + darts.map(markSVG).join("");
}
/** Neues Foto der Runde: nur die Bildadresse tauschen (vorher laden, damit nichts flackert). */
function kamNewPhoto(t) {
  if (!CAM.status) return; CAM.status.round_photo_t = t;
  if (!isKamStyle()) return;
  const src = `/api/camera/boardrunde?t=${t}`, pre = new Image();
  pre.onload = () => document.querySelectorAll("image[data-kamfoto]").forEach((im) => im.setAttribute("href", src));
  pre.src = src;
}
const KAMLIVE = { timer: null, big: null };
/** Live-Spalte neben dem Board: kleine Bilder der Kameras, etwa 3 je Sekunde, Antippen = gross. */
function kamLiveStart() {
  const box = $("#kamLive"); if (!box) return;
  if (!CAM.status || !(CAM.status.cameras || []).length) {   // Status noch nicht da (gerade geladen) oder Kameras starten noch
    box.innerHTML = `<span class="hint">Kameras starten …</span>`;
    clearTimeout(KAMLIVE.wait); KAMLIVE.wait = setTimeout(kamLiveStart, 1000); return;
  }
  const cams =((CAM.status && CAM.status.cameras) || []).filter((c) => c.ok).map((c) => c.index);
  box.innerHTML = cams.length ? cams.map((i) => `<button class="kamtile" type="button" data-cam="${i}" aria-label="Kamera ${i} groß zeigen"><img alt=""><span class="kambadge"><i></i>LIVE · Kamera ${i}</span></button>`).join("") + `<span class="hint">Antippen = groß</span>` : `<span class="hint">Keine Kamera läuft.</span>`;
  box.querySelectorAll("[data-cam]").forEach((b) => b.onclick = () => kamBig(+b.dataset.cam));
  clearInterval(KAMLIVE.timer);
  const tick = () => {
    if (!document.body.contains(box)) { clearInterval(KAMLIVE.timer); KAMLIVE.timer = null; return; }
    if (document.hidden) return;
    box.querySelectorAll("[data-cam]").forEach((b) => {
      const img = b.querySelector("img"); if (img.dataset.busy) return;
      img.dataset.busy = "1";
      const n = new Image();
      n.onload = () => { img.src = n.src; delete img.dataset.busy; };
      n.onerror = () => { delete img.dataset.busy; };
      n.src = `/api/camera/live/${b.dataset.cam}?w=480&t=${Date.now()}`;
    });
  };
  tick(); KAMLIVE.timer = setInterval(tick, 350);
}
function kamBig(cam) {
  const bg = openModal(`<span class="eyebrow">LIVE · Kamera ${cam}</span>
    <img class="kambig" alt="Kamera ${cam} live" src="/api/camera/live/${cam}?w=1280&t=${Date.now()}">
    <div class="actions"><button class="btn gold" data-a="close">Schließen</button></div>`, (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
  bg.querySelector('[data-a="close"]').onclick = () => closeModal();
  bg.onclick = (e) => { if (e.target === bg) closeModal(); };   // daneben tippen schliesst auch
  const img = bg.querySelector(".kambig");
  let busy = false;
  const iv = setInterval(() => {
    if (!document.body.contains(img)) return clearInterval(iv);
    if (busy || document.hidden) return; busy = true;
    const n = new Image(); n.onload = () => { img.src = n.src; busy = false; }; n.onerror = () => { busy = false; };
    n.src = `/api/camera/live/${cam}?w=1280&t=${Date.now()}`;
  }, 250);
}
/** Board im Spiel; in der Ansicht "Kamera" mit der Live-Spalte daneben. */
function gameBoardHTML() {
  if (isKamStyle() && SETTINGS.kamera_live !== false && !isPhone()) return `<div class="kamrow"><div class="boardwrap" id="board">${boardSVG()}</div><div class="kamlive" id="kamLive"></div></div>`;
  return `<div class="boardwrap" id="board">${boardSVG()}</div>`;
}
/** Beweisbild im Korrigieren-Fenster: Ausschnitt der Kamera, die den Pfeil am besten gesehen hat. */
function proofHTML(old, di) {
  if (!old || !old.cam || !old.ev || API.mode !== "server") return "";
  return `<div class="proof" id="edProof"><img src="/api/camera/beweis/${old.ev}?t=${old.evt || 0}&n=${di + 1}" alt="Kameraausschnitt von Dart ${di + 1}"><div class="stack" style="gap:4px"><b>So hat die Kamera Pfeil ${di + 1} gesehen</b><span class="hint">Die Nummer steht am gemeinten Pfeil, der gelbe Kreis ist die erkannte Spitze. Liegt er auf der falschen Seite des Drahts, hier das richtige Feld antippen. Bild antippen = groß.</span></div></div>`;
}
function proofWire(bg, onSpitze) {
  const pr = bg.querySelector("#edProof"); if (!pr) return;
  const im = pr.querySelector("img");
  // Beweisbild lebt nur im Speicher (nach Neustart weg): dann ein Ausschnitt aus den gespeicherten Kamerabildern
  im.onerror = async () => {
    im.onerror = () => pr.remove();
    const m = im.src.match(/beweis\/(\d+)\?t=(\d+)/); if (!m) return pr.remove();
    try {
      const c = (await API.call("GET", `camera/spitze/${m[1]}?t=${m[2]}`)).kameras[0], [tx, ty] = c.tip || [c.w / 2, c.h / 2];
      const s = 240, x = Math.round(Math.min(Math.max(0, tx - s / 2), c.w - s)), y = Math.round(Math.min(Math.max(0, ty - s * 0.6), c.h - s));
      im.src = `/api/camera/spitzebild/${m[1]}/${c.cam}?t=${m[2]}&x=${x}&y=${y}&w=${s}&h=${s}&o=360`;
    } catch (e) { pr.remove(); }
  };
  im.onclick = () => pr.classList.toggle("big");
  if (onSpitze) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn gold"; b.textContent = "Auf die Spitze tippen";
    b.title = "Genauer korrigieren und dabei der Erkennung helfen";
    b.onclick = onSpitze; pr.querySelector(".stack").appendChild(b);
  }
}
/** Spitze antippen (3 Schritte): Kamerabild antippen, vergroessert genau einstellen, Feld bestaetigen.
 *  Die angetippte Stelle wird als echtes Lernbeispiel gespeichert. opts: title, quelle, pick(d), back(), later */
async function spitzeModal(old, opts) {
  let info;
  try { info = await API.call("GET", `camera/spitze/${old.ev}?t=${old.evt || 0}`); }
  catch (e) { toast(e.message); return opts.back(); }
  const cams = info.kameras; let ci = 0, step = 1, tap = null, feld = null, wahl = null;   // der Server sortiert: schaerfste Kamera zuerst
  // Gitter und Feld live: Kamerapixel <-> Scheibe (mm) ueber die Kalibrierung (H). Ringe wie im Server (camera.py).
  const RINGE = RINGS_MM;
  const proj = (M, x, y) => { const w = M[2][0] * x + M[2][1] * y + M[2][2]; return [(M[0][0] * x + M[0][1] * y + M[0][2]) / w, (M[1][0] * x + M[1][1] * y + M[1][2]) / w]; };
  const inv3 = (m) => { const [[a, b, c], [d, e, f], [g, h, i]] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
    return [[A / det, (c * h - b * i) / det, (b * f - c * e) / det], [B / det, (a * i - c * g) / det, (c * d - a * f) / det], [C / det, (b * g - a * h) / det, (a * e - b * d) / det]]; };
  const feldAn = (p) => { const H = cams[ci].H; if (!H) return null; const [x, y] = proj(H, p.x, p.y), r = Math.hypot(x, y);
    if (r <= RINGE[0]) return { s: 25, m: 2 }; if (r <= RINGE[1]) return { s: 25, m: 1 }; if (r > RINGE[5]) return { s: 0, m: 1 };
    const s = SEG_ORDER[Math.floor((((Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 + 9) % 360) / 18)];
    return { s, m: r > RINGE[2] && r <= RINGE[3] ? 3 : r > RINGE[4] ? 2 : 1 }; };
  /** Draehte (Ringe und Segmentgrenzen) im Ausschnitt r, damit man sieht, auf welcher Seite die Spitze steckt. */
  const gitter = (r) => { const H = cams[ci].H; if (!H) return ""; const Hi = inv3(H), pt = (R, g) => proj(Hi, R * Math.sin(g * Math.PI / 180), -R * Math.cos(g * Math.PI / 180));
    const f = (q) => `${(q[0] - r.x).toFixed(1)},${(q[1] - r.y).toFixed(1)}`;
    let d = RINGE.map((R) => { let s = ""; for (let g = 0; g <= 360; g += 1) s += (g ? " L" : "M") + f(pt(R, g)); return s; }).join(" ");
    for (let g = 9; g < 360; g += 18) d += ` M${f(pt(RINGE[1], g))} L${f(pt(RINGE[5], g))}`;
    const sw = r.w / 220;
    return `<path d="${d}" fill="none" stroke="#000" stroke-opacity=".45" stroke-width="${sw * 2.2}"/><path d="${d}" fill="none" stroke="#ff5fd2" stroke-opacity=".9" stroke-width="${sw}" stroke-dasharray="${sw * 4} ${sw * 3}"/>`; };
  const liveText = () => { const f = tap && feldAn(tap); return f ? `${esc(feldName(f))}<small>Pinke Linien = Drähte</small>` : ""; };
  /** Sieht die gewaehlte Kamera die Stelle deutlich groeber als die beste? -> {nr, faktor} oder null */
  const unscharf = () => {
    const best = cams.reduce((b, c, i) => (c.schaerfe || 0) > ((b && cams[b.i].schaerfe) || 0) ? { i } : b, null);
    const s = cams[ci].schaerfe;
    if (!best || best.i === ci || !s || cams[best.i].schaerfe < s * 1.4) return null;
    return { nr: best.i + 1, faktor: (cams[best.i].schaerfe / s).toFixed(1).replace(".", ",") };
  };
  const R1 = () => {   // Ausschnitt um die erkannte Spitze dieser Kamera
    const c = cams[ci], w = Math.min(c.w, 560), h = Math.min(c.h, 350);
    const [tx, ty] = c.tip || [c.w / 2, c.h / 2];
    return { x: Math.round(Math.min(Math.max(0, tx - w / 2), c.w - w)), y: Math.round(Math.min(Math.max(0, ty - h * 0.55), c.h - h)), w, h };
  };
  let r2 = null;
  // Zoomstufen fuer Schritt 2 (Breite des Ausschnitts in Kamerapixeln). Am Handy ist das Bild schmal: dort naeher starten.
  const ZW = [220, 150, 100];
  let zi = isPhone() ? 1 : 0;
  const R2 = () => {   // Vergroesserung um den Tipp (nicht zu stark, sonst nur noch Pixelbrei); bleibt beim Ziehen stehen
    const c = cams[ci], w = ZW[zi], h = Math.round(w * 138 / 220);
    return r2 || (r2 = { x: Math.round(Math.min(Math.max(0, tap.x - w / 2), c.w - w)), y: Math.round(Math.min(Math.max(0, tap.y - h / 2), c.h - h)), w, h });
  };
  const outW = () => Math.min(1280, Math.round(Math.min(600, innerWidth * 0.9) * (devicePixelRatio || 1)));
  const src = (r, vorher) => `/api/camera/spitzebild/${old.ev}/${cams[ci].cam}?t=${old.evt || 0}&x=${r.x}&y=${r.y}&w=${r.w}&h=${r.h}&o=${outW()}${vorher ? "&v=1" : ""}`;
  const cross = (r, p, big) => { const s = big ? r.w / 14 : r.w / 22, g = s / 5, x = p.x - r.x, y = p.y - r.y;
    const L = `<line x1="${x - s}" y1="${y}" x2="${x - g}" y2="${y}"/><line x1="${x + g}" y1="${y}" x2="${x + s}" y2="${y}"/><line x1="${x}" y1="${y - s}" x2="${x}" y2="${y - g}"/><line x1="${x}" y1="${y + g}" x2="${x}" y2="${y + s}"/>`;
    const sw = big ? r.w / 130 : r.w / 150;   // dunkler Rand: auf hellen Feldern gut zu sehen
    return `<g stroke="#000" stroke-opacity=".7" stroke-width="${sw * 2.4}">${L}</g><g stroke="#00ff8c" stroke-width="${sw}">${L}</g><circle cx="${x}" cy="${y}" r="${r.w / 260}" fill="#00ff8c" stroke="#000" stroke-width="${sw / 2}"/>`; };
  /** Kamera wechseln (Schritt 1 und beim Zoomen). Spieltag 27.11.2026: Nach dem Zoomen sah man den Pfeil in dieser Kamera
   *  doch nicht und musste ueber "Nochmal" ganz zurueck. */
  const kamZeile = () => cams.length > 1 ? `<div class="row" style="justify-content:center;gap:10px"><button class="btn ghost" type="button" data-k="-1" aria-label="Vorige Kamera">‹</button><span>Kamera ${ci + 1} von ${cams.length}</span><button class="btn ghost" type="button" data-k="1" aria-label="Nächste Kamera">›</button></div>` : "";
  /** Dieselbe Stelle der Scheibe im Bild einer anderen Kamera (ueber die Kalibrierung beider Kameras). */
  const umrechnen = (von, nach, p) => {
    const a = cams[von], b = cams[nach];
    let q = null;
    if (a.H && b.H && p) { const [x, y] = proj(a.H, p.x, p.y), [u, v] = proj(inv3(b.H), x, y); if (isFinite(u) && isFinite(v)) q = { x: u, y: v }; }
    if (!q) q = b.tip ? { x: b.tip[0], y: b.tip[1] } : { x: b.w / 2, y: b.h / 2 };
    return { x: Math.min(b.w, Math.max(0, q.x)), y: Math.min(b.h, Math.max(0, q.y)) };
  };
  const view = (r, overlay) => `<div class="spz" style="aspect-ratio:${r.w} / ${r.h}"><img src="${src(r)}" alt="Kamerabild" data-spz-img><svg viewBox="0 0 ${r.w} ${r.h}" preserveAspectRatio="none" aria-hidden="true">${overlay}</svg></div>`;
  const render = () => {
    const c = cams[ci];
    let body = "";
    if (step === 1) {
      const r = R1(), t = c.tip;
      body = `<p class="muted" style="margin:0">Tipp im Bild auf die Stelle, an der die Spitze in der Scheibe steckt.</p>
        ${view(r, t ? `<circle cx="${t[0] - r.x}" cy="${t[1] - r.y}" r="${r.w / 40}" fill="none" stroke="#ffd600" stroke-width="${r.w / 180}"/>` : "")}
        <span class="hint">Gelb = hier hat das Board die Spitze gesehen.${cams.length > 1 ? " Spitze verdeckt? Kamera wechseln." : ""}</span>
        ${unscharf() ? `<span class="hint" style="color:var(--brass-hi)">Diese Kamera sieht die Stelle unscharf (${unscharf().faktor}-mal gröber). Kamera ${unscharf().nr} ist genauer, wenn die Spitze dort zu sehen ist.</span>` : ""}
        ${kamZeile()}
        <div class="actions"><button class="btn ghost" data-a="skip">${esc(opts.later || "Überspringen")}</button></div>`;
    } else if (step === 2) {
      body = `<p class="muted" style="margin:0">Kreuz mit dem Finger genau auf die Spitze ziehen oder antippen.</p>
        ${view(R2(), gitter(R2()) + cross(R2(), tap, true))}
        <div class="spzlive" aria-live="polite">${liveText()}</div>
        <div class="spzzoom"><button class="btn ghost" type="button" data-z="-1" ${zi === 0 ? "disabled" : ""} aria-label="Weiter weg">−</button><button class="btn ghost" type="button" data-vorher>Gedrückt halten: ohne Pfeil</button><button class="btn ghost" type="button" data-z="1" ${zi === ZW.length - 1 ? "disabled" : ""} aria-label="Näher ran">+</button></div>
        ${kamZeile()}
        <div class="actions"><button class="btn ghost" data-a="again">Nochmal</button><button class="btn gold" data-a="here">Hier ist die Spitze</button></div>`;
    } else {
      const nb = feld.nachbar;
      body = nb ? `<p class="muted" style="margin:0">Die Spitze steckt ganz knapp am Draht. Welches Feld war es?</p>
        ${view(R2(), gitter(R2()) + cross(R2(), tap, true))}
        <div class="spzwahl"><button class="btn ${wahl === "nb" ? "ghost" : "gold"}" data-w="feld">${esc(feldName(feld))}</button><button class="btn ${wahl === "nb" ? "gold" : "ghost"}" data-w="nb">${esc(feldName(nb))}</button></div>
        <div class="actions"><button class="btn ghost" data-a="other">Anderes Feld</button><button class="btn gold" data-a="ok">Bestätigen</button></div>`
      : `<p class="muted" style="margin:0">Das Board erkennt daraus:</p>
        ${view(R1(), cross(R1(), tap, false))}
        <div class="spzfeld">${esc(feldName(feld))}</div>
        <div class="actions"><button class="btn ghost" data-a="other">Anderes Feld</button><button class="btn gold" data-a="ok">Bestätigen</button></div>`;
    }
    const bg = openModal(`<button class="btn ghost spzx" type="button" data-a="zu" aria-label="Schließen">✕</button><span class="eyebrow">${esc(opts.title || "Wurf korrigieren")}</span><h2>${["", "Auf die Spitze tippen", "Genau einstellen", "Feld bestätigen"][step]}</h2>${body}`,
      (k) => { if (k === "Escape") { if (step > 1) { step--; render(); } else opts.back(); } });
    bg.classList.add("spzmodal");
    // Bild so gross wie moeglich, aber alles darunter (Zoom, Knoepfe) muss ohne Scrollen sichtbar bleiben
    requestAnimationFrame(() => {
      const m = bg.querySelector(".modal"), z = bg.querySelector(".spz"); if (!m || !z) return;
      const zuviel = m.scrollHeight - m.clientHeight;
      if (zuviel > 0) { const w = z.getBoundingClientRect().width, h = z.getBoundingClientRect().height; z.style.maxWidth = Math.max(240, w - (zuviel + 6) * (w / Math.max(1, h))) + "px"; }
    });
    if (opts.sheet || isPhone()) bg.classList.add("sheet");
    if (opts.kind && UI.modal) UI.modal.kind = opts.kind;
    const img = bg.querySelector("[data-spz-img]");
    img.onerror = () => { toast("Kamerabild nicht mehr da"); opts.back(); };
    const at = (e, r) => { const b = img.getBoundingClientRect(); return { x: r.x + (e.clientX - b.left) / b.width * r.w, y: r.y + (e.clientY - b.top) / b.height * r.h }; };
    if (step === 1) img.onclick = (e) => { tap = at(e, R1()); r2 = null; step = 2; render(); };
    if (step === 2) {
      // Ziehen: das Kreuz wandert genau so weit wie der Finger (es bleibt sichtbar, der Finger liegt daneben).
      // Kurz tippen ohne Ziehen: Kreuz springt an die Stelle.
      const svg = bg.querySelector(".spz svg"), r = R2(), live = bg.querySelector(".spzlive"), netz = gitter(r);
      const draw = () => { svg.innerHTML = netz + cross(r, tap, true); live.innerHTML = liveText(); };
      let st = null;
      // Zwei Finger: eigene Zoomstufe statt Seiten-Zoom (der schob die Knoepfe aus dem Bild)
      const fing = new Map(); let pinch = null;
      const abstand = () => { const [a, b] = [...fing.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
      img.style.touchAction = "none";
      img.addEventListener("pointerdown", (e) => {
        e.preventDefault(); img.setPointerCapture(e.pointerId); fing.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (fing.size >= 2) { st = null; pinch = { d: abstand(), done: false }; return; }
        st = { x: e.clientX, y: e.clientY, tap: { ...tap }, moved: false };
      });
      img.addEventListener("pointermove", (e) => {
        if (fing.has(e.pointerId)) fing.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch) {
          if (pinch.done || fing.size < 2) return;
          const q = abstand() / Math.max(1, pinch.d), nz = q > 1.3 ? zi + 1 : q < 0.77 ? zi - 1 : zi;
          if (nz !== zi && nz >= 0 && nz < ZW.length) { pinch.done = true; zi = nz; r2 = null; fing.clear(); pinch = null; render(); }
          return;
        }
        if (!st) return;
        const dx = e.clientX - st.x, dy = e.clientY - st.y;
        if (!st.moved && Math.hypot(dx, dy) < 6) return;
        st.moved = true;
        // mit dem Finger halb so schnell: so laesst sich das Kreuz auf dem kleinen Handybild pixelgenau setzen
        const b = img.getBoundingClientRect(), k = e.pointerType === "touch" ? 0.5 : 1;
        tap = { x: Math.min(r.x + r.w, Math.max(r.x, st.tap.x + k * dx / b.width * r.w)), y: Math.min(r.y + r.h, Math.max(r.y, st.tap.y + k * dy / b.height * r.h)) };
        draw();
      });
      img.addEventListener("pointerup", (e) => { fing.delete(e.pointerId); if (pinch) { if (!fing.size) pinch = null; return; } if (st && !st.moved) { tap = at(e, r); draw(); } st = null; });
      img.addEventListener("pointercancel", (e) => { fing.delete(e.pointerId); if (!fing.size) pinch = null; st = null; });
      const vb = bg.querySelector("[data-vorher]"), now = img.src;
      const hold = (on) => { img.src = on ? src(r, true) : now; };
      vb.addEventListener("pointerdown", () => hold(true));
      ["pointerup", "pointerleave", "pointercancel"].forEach((k) => vb.addEventListener(k, () => hold(false)));
      vb.addEventListener("contextmenu", (e) => e.preventDefault());
      img.addEventListener("contextmenu", (e) => e.preventDefault());
      bg.querySelectorAll("[data-z]").forEach((b) => b.onclick = () => { zi = Math.max(0, Math.min(ZW.length - 1, zi + +b.dataset.z)); r2 = null; render(); });
    }
    bg.querySelectorAll("[data-k]").forEach((b) => b.onclick = () => {
      const alt = ci; ci = (ci + +b.dataset.k + cams.length) % cams.length;
      if (step === 2) { tap = umrechnen(alt, ci, tap); r2 = null; }   // Kreuz bleibt auf derselben Stelle der Scheibe, Zoomstufe bleibt
      render(); });
    const on = (a, f) => { const b = bg.querySelector(`[data-a="${a}"]`); if (b) b.onclick = f; };
    on("skip", () => opts.back());
    on("zu", () => opts.back());
    on("again", () => { step = 1; render(); });
    // Auswahl am Draht: nur umfaerben, nicht neu aufbauen (sonst geht der naechste Tipp im Einblenden verloren)
    bg.querySelectorAll("[data-w]").forEach((b) => b.onclick = () => { wahl = b.dataset.w;
      bg.querySelectorAll("[data-w]").forEach((x) => { const an = x.dataset.w === (wahl === "nb" ? "nb" : "feld"); x.classList.toggle("gold", an); x.classList.toggle("ghost", !an); x.setAttribute("aria-pressed", an); }); });
    on("here", async () => {
      try { feld = await API.call("POST", `camera/spitze/${old.ev}`, { t: old.evt || 0, cam: cams[ci].cam, x: tap.x, y: tap.y }); wahl = null; step = 3; render(); }
      catch (e) { toast(e.message); }
    });
    on("other", () => opts.back());
    on("ok", async () => {
      const f = wahl === "nb" && feld.nachbar ? feld.nachbar : feld;
      try { await API.call("POST", `camera/spitze/${old.ev}`, { t: old.evt || 0, cam: cams[ci].cam, x: tap.x, y: tap.y, speichern: true, quelle: opts.quelle || "korrektur", feld: f.feld }); }
      catch (e) { toast(e.message); }
      opts.pick({ s: f.s, m: f.s === 0 ? 1 : f.m });
    });
  };
  render();
}
const feldName = (f) => !f ? "" : feldLang(f.s, f.m);
/** Stichprobe (Optionen, ab Werk aus): etwa jeden 30. Wurf nach dem Ziehen kurz fragen, wo die Spitze war.
 *  Hilft dem Training mit echten Beispielen auch bei richtig erkannten Wuerfen. Stimmt das Feld nicht, wird korrigiert. */
async function spitzeStichprobe() {
  if (!SETTINGS.spitze_stichprobe || API.mode !== "server" || isPhone() || UI.modal || UI.spzFrage || (UI.spzN || 0) < 30) return;
  if ((location.hash || "") === "#xspiel" && XG && !XG.saved) return xStichprobe();
  if (!GAME) return;
  const legIdx = GAME.legs.length - 1, leg = GAME.legs[legIdx]; if (!leg) return;
  for (let ti = leg.turns.length - 1; ti >= Math.max(0, leg.turns.length - 2); ti--) {
    const t = leg.turns[ti], cand = t.darts.map((d, di) => ({ d, di })).filter((x) => x.d && x.d.cam && x.d.ev);
    if (!cand.length) continue;
    const { d, di } = cand[Math.floor(Math.random() * cand.length)];
    UI.spzN = 0;
    const p = GAME.players[t.pi], pid = p.id;
    // Hat der Werfer sein Handy gerade offen? Dann fragt nur sein Handy, sonst TV und Besitzer-Handys.
    let da = { werfer: false };
    try { da = await API.call("GET", "remote/handy-aktiv?pid=" + pid); } catch (e) { /* dann eben am TV */ }
    const q = { id: Date.now(), leg: legIdx, ti, di, pid, name: p.name, nur: da.werfer ? "werfer" : "alle",
      d: { ev: d.ev, evt: d.evt, s: d.s, m: d.m, cam: d.cam, x: d.x, y: d.y } };
    UI.spzFrage = q; pushState();
    clearTimeout(UI.spzT); UI.spzT = setTimeout(() => spzFertig(q.id), 180000);   // nach 3 Minuten verfaellt die Frage
    return spitzeModal(d, { title: `Kurz helfen? · ${p.name}, Dart ${di + 1}`, quelle: "stichprobe", later: "Später", kind: "spz",
      back: () => { closeModal(); spzFertig(q.id); },
      pick: (nd) => { if (label(nd) !== label(d)) setDart(legIdx, ti, di, nd); else toast("Danke"); closeModal(); spzFertig(q.id); } });
  }
}
/** Stichprobe bei Spiele & Training: wie bei 501, nur ueber XG.turns. Das Handy antwortet mit "xedit" (q.x). */
async function xStichprobe() {
  const C = xCompute(XG), fertig = C.turns.filter((t) => t.complete).slice(-2).reverse();
  for (const t of fertig) {
    const darts = XG.turns[t.ti] || [], cand = darts.map((d, di) => ({ d, di })).filter((x) => x.d && x.d.cam && x.d.ev);
    if (!cand.length) continue;
    const { d, di } = cand[Math.floor(Math.random() * cand.length)], ti = t.ti;
    UI.spzN = 0;
    const p = XG.players[t.pi], pid = p.id;
    if (isOnlineX() && remotePl(p)) return;   // Pfeil vom anderen Board: das Bild haben wir nicht
    let da = { werfer: false };
    try { da = await API.call("GET", "remote/handy-aktiv?pid=" + pid); } catch (e) { /* dann eben am TV */ }
    if (UI.modal || UI.spzFrage) return;
    const q = { id: Date.now(), x: true, ti, di, pid, name: p.name, nur: da.werfer ? "werfer" : "alle",
      d: { ev: d.ev, evt: d.evt, s: d.s, m: d.m, cam: d.cam, x: d.x, y: d.y } };
    UI.spzFrage = q; pushState();
    clearTimeout(UI.spzT); UI.spzT = setTimeout(() => spzFertig(q.id), 180000);
    return spitzeModal(d, { title: `Kurz helfen? · ${p.name}, Dart ${di + 1}`, quelle: "stichprobe", later: "Später", kind: "spz",
      back: () => { closeModal(); spzFertig(q.id); },
      pick: (nd) => {
        const tt = XG && XG.turns[ti];
        if (tt && tt[di] && label(nd) !== label(d)) { const o = tt[di]; tt[di] = { s: nd.s, m: nd.s === 0 ? 1 : nd.m, x: o.x, y: o.y, fixed: true }; xCamFix(o, tt[di]); closeModal(); xAfterChange(); }
        else { toast("Danke"); closeModal(); }
        spzFertig(q.id);
      } });
  }
}
/** Wer zuerst tippt, behaelt die Stichprobe: am TV die erste Beruehrung im Fenster, am Handy "Spitze antippen".
 *  Danach verschwindet sie auf allen anderen Geraeten. */
function spzNimmt(wer, id) {
  const q = UI.spzFrage; if (!q || q.wer || (id && q.id !== id)) return false;
  q.wer = wer; pushState();
  if (wer !== "tv" && UI.modal && UI.modal.kind === "spz") { closeModal(); toast("📱 Wird am Handy beantwortet"); }
  return true;
}
addEventListener("pointerdown", (e) => { if (UI.modal && UI.modal.kind === "spz" && UI.modal.el.contains(e.target)) spzNimmt("tv"); }, true);
/** Stichprobe erledigt (am TV oder am Handy beantwortet, weggedrueckt oder verfallen). */
function spzFertig(id) {
  if (!UI.spzFrage || (id && UI.spzFrage.id !== id)) return;
  UI.spzFrage = null; clearTimeout(UI.spzT); pushState();
  if (UI.modal && UI.modal.kind === "spz") closeModal();
}
function boardSVG(marksId = "marks") {
  const R = { bull: 7, obull: 17, tin: 96, tout: 108, din: 158, dout: 170, face: 214, rim: 226 };
  const P = (r, a) => [r * Math.sin(a * Math.PI / 180), -r * Math.cos(a * Math.PI / 180)];
  const f = (n) => n.toFixed(2);
  const arc = (r0, r1, a0, a1) => {
    const [x0, y0] = P(r1, a0), [x1, y1] = P(r1, a1), [x2, y2] = P(r0, a1), [x3, y3] = P(r0, a0);
    return `M${f(x0)},${f(y0)} A${r1},${r1} 0 0 1 ${f(x1)},${f(y1)} L${f(x2)},${f(y2)} A${r0},${r0} 0 0 0 ${f(x3)},${f(y3)}Z`;
  };
  const C = boardColors();
  const id = marksId;
  // Foto der eigenen Scheibe (aus den Kameras): als Bild unterlegen, die Felder bleiben unsichtbar zum Antippen darueber.
  // Nicht fuer die Highlight-Bilder ("hl"): die werden als eigenstaendige Datei gespeichert und koennen kein Foto nachladen.
  // Ansicht "Kamera": Foto der leeren Scheibe, nach jedem Ziehen neu (bis zum ersten Foto der Runde das normale Foto)
  const kamT = kamPhotoT(marksId);
  const photo = (SETTINGS.board_style === "foto" && SETTINGS.board_photo_t && marksId !== "hl") || !!kamT || (isKamStyle(marksId) && SETTINGS.board_photo_t);
  const photoSrc = kamT ? `/api/camera/boardrunde?t=${kamT}` : `/api/camera/boardphoto?t=${SETTINGS.board_photo_t}`;
  const fo = photo ? ` fill-opacity="0"` : "";
  let s = `<svg viewBox="-232 -232 464 464" role="img" aria-label="Dartboard zur Eingabe">
  <defs>
    <radialGradient id="${id}-rim" r=".5"><stop offset=".9" stop-color="#151515"/><stop offset=".965" stop-color="#2c2c2c"/><stop offset="1" stop-color="#070707"/></radialGradient>
    <radialGradient id="${id}-light" cx=".42" cy=".36" r=".72"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></radialGradient>
    <linearGradient id="${id}-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f6f8"/><stop offset=".45" stop-color="#aab2ba"/><stop offset=".55" stop-color="#d9dee3"/><stop offset="1" stop-color="#6f767d"/></linearGradient>
    <filter id="${id}-sisal" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="1.15" numOctaves="3" seed="7" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.1 .95" result="dots"/>
      <feComposite in="dots" in2="SourceAlpha" operator="in"/>
    </filter>
    <filter id="${id}-fiber" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency=".55 2.2" numOctaves="2" seed="11" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1.3 -.75" result="hi"/>
      <feComposite in="hi" in2="SourceAlpha" operator="in"/>
    </filter>
    <filter id="${id}-shadow" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation=".6"/></filter>
  </defs>
  ${photo ? `<clipPath id="${id}-clip"><circle r="${R.rim}"/></clipPath><image href="${photoSrc}"${isKamStyle(marksId) ? " data-kamfoto" : ""} x="-232" y="-232" width="464" height="464" preserveAspectRatio="none" clip-path="url(#${id}-clip)" pointer-events="none"/>` : ""}
  <circle class="hit" r="${R.rim}" fill="url(#${id}-rim)"${fo} data-s="0" data-m="1"/>
  <circle class="hit" r="${R.face}" fill="${C.face || "#0b0b0d"}"${fo} data-s="0" data-m="1"/>
  <g class="segs">`;
  SEG_ORDER.forEach((num, i) => {
    const a0 = i * 18 - 9, a1 = i * 18 + 9, even = i % 2 === 0;
    const single = even ? C.dark : C.light, ring = even ? C.red : C.green;
    s += `<path d="${arc(R.obull, R.tin, a0, a1)}" fill="${single}"${fo} data-s="${num}" data-m="1"/>`;
    s += `<path d="${arc(R.tin, R.tout, a0, a1)}" fill="${ring}"${fo} data-s="${num}" data-m="3"/>`;
    s += `<path d="${arc(R.tout, R.din, a0, a1)}" fill="${single}"${fo} data-s="${num}" data-m="1"/>`;
    s += `<path d="${arc(R.din, R.dout, a0, a1)}" fill="${ring}"${fo} data-s="${num}" data-m="2"/>`;
  });
  s += `<circle class="hit" r="${R.obull}" fill="${C.green}"${fo} data-s="25" data-m="1"/><circle class="hit" r="${R.bull}" fill="${C.red}"${fo} data-s="25" data-m="2"/></g>`;
  if (photo) return s + `<g id="${marksId}"></g></svg>`; // Draht, Zahlen, Struktur sind schon auf dem Foto
  // Handy-Board ("ph..."): ohne Rauschfilter und Weichzeichner. Die muss das Handy beim Zoomen sonst
  // bei jeder Stufe komplett neu rechnen, dann ruckelt es und der Tipp landet im falschen Feld.
  const lite = /^ph/.test(marksId);
  // Sisal-Struktur und Licht (klickdurchlaessig)
  s += `<g pointer-events="none">
    ${lite ? "" : `<circle r="${R.face}" fill="#000" filter="url(#${id}-sisal)" opacity=".32"/>
    <circle r="${R.face}" fill="#fff" filter="url(#${id}-fiber)" opacity=".10"/>`}
    <circle r="${R.face}" fill="url(#${id}-light)"/>
  </g>`;
  // Stahldraht: erst Schatten, dann Draht
  const wires = (stroke, w, dx) => {
    let g = `<g fill="none" stroke="${stroke}" stroke-width="${w}" transform="translate(${dx},${dx})" pointer-events="none">`;
    [R.bull, R.obull, R.tin, R.tout, R.din, R.dout].forEach((r) => { g += `<circle r="${r}"/>`; });
    SEG_ORDER.forEach((_, i) => { const [x0, y0] = P(R.obull, i * 18 - 9), [x1, y1] = P(R.dout, i * 18 - 9); g += `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"/>`; });
    return g + "</g>";
  };
  s += lite ? `<g opacity=".4">${wires("#000", 1.6, 1.1)}</g>` : `<g filter="url(#${id}-shadow)" opacity=".55">${wires("#000", 1.6, 1.1)}</g>`;
  s += wires(`url(#${id}-steel)`, 1.05, 0);
  // Gezeichnete eigene Scheibe: Zahlen, Logos und Schrift aus dem Foto (durchsichtig ausgeschnitten) statt der
  // gezeichneten Zahlen. Nicht fuer Highlight-Bilder (eigenstaendige Datei, kann nichts nachladen).
  if (SETTINGS.board_style === "real" && SETTINGS.board_photo_t && marksId !== "hl") {
    // Logos und Schrift aus dem Foto, die Zahlen selbst gezeichnet: Lage, Groesse, Breite, Strichstaerke und Farbe
    // wurden an den Zahlen der echten Scheibe gemessen (board_colors_real.num_*)
    const R2 = SETTINGS.board_colors_real || {};
    let nums = "";
    if (R2.num_r) {
      const fam = (R2.num_wratio || .6) < .5 ? `"Liberation Sans Narrow","Arial Narrow","Nimbus Sans Narrow",sans-serif` : `"Figtree","DejaVu Sans","Segoe UI",sans-serif`;
      const wgt = (R2.num_stroke || .15) > .17 ? 700 : 500;
      nums = `<g pointer-events="none" font-family='${fam}' font-weight="${wgt}" font-size="${f(R2.num_h / .72)}" fill="${R2.num_color || "#c8ccd2"}" text-anchor="middle" dominant-baseline="central">`;
      SEG_ORDER.forEach((num, i) => {
        const a = i * 18, [x, y] = P(R2.num_r, a), rot = a > 90 && a < 270 ? a - 180 : a; // unten nicht kopfueber
        nums += `<text x="${f(x)}" y="${f(y)}" transform="rotate(${rot} ${f(x)} ${f(y)})">${num}</text>`;
      });
      nums += `</g>`;
    }
    return s + `<image href="/api/camera/boardink?t=${SETTINGS.board_photo_t}" x="-232" y="-232" width="464" height="464" preserveAspectRatio="none" pointer-events="none"/>${nums}<g id="${marksId}"></g></svg>`;
  }
  // Zahlenring aus Draht
  // Sternenhimmel im schwarzen Zahlenbereich (fester Zufall, sieht immer gleich aus)
  let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  s += `<g pointer-events="none">`;
  for (let k = 0; k < (C.stars === false ? 0 : 260); k++) {
    const r = R.dout + 3 + rnd() * (R.face - R.dout - 5), a = rnd() * 360, [x, y] = P(r, a), big = rnd() > .93;
    s += `<circle cx="${f(x)}" cy="${f(y)}" r="${big ? 1.1 : .45 + rnd() * .4}" fill="#fff" opacity="${(.35 + rnd() * .6).toFixed(2)}"/>`;
  }
  s += `</g>`;
  // Drehbarer Zahlenring: Stahlring mit Laschen
  s += `<g pointer-events="none"><circle r="${R.face - 2}" fill="none" stroke="url(#${id}-steel)" stroke-width="2.2" opacity=".85"/><circle r="${R.dout + 6}" fill="none" stroke="url(#${id}-steel)" stroke-width=".7" opacity=".5"/>`;
  [45, 135, 225, 315].forEach((a) => { const [x, y] = P(R.face - 9, a); s += `<rect x="${f(x - 13)}" y="${f(y - 5)}" width="26" height="10" rx="3" fill="#6d7378" stroke="#c9ced3" stroke-width=".6" transform="rotate(${a} ${f(x)} ${f(y)})"/>`; });
  SEG_ORDER.forEach((num, i) => {
    const [nx, ny] = P(192, i * 18);
    s += `<text class="num" x="${f(nx)}" y="${f(ny)}" text-anchor="middle" dominant-baseline="central">${num}</text>`;
  });
  s += `</g><g id="${marksId}"></g></svg>`;
  return s;
}

// ------------------------------------------------------------ Ansicht: Spiel
function gameState() {
  const n = GAME.players.length, st = GAME.settings;
  const legInfos = GAME.legs.map((l) => computeLeg(l, n, st));
  const legsWon = Array(n).fill(0);
  legInfos.forEach((li) => { if (li.winner !== null) legsWon[li.winner]++; });
  const tot = Array.from({ length: n }, () => ({ pts: 0, darts: 0 }));
  legInfos.forEach((li) => li.turns.forEach((t) => { if (t.complete) { tot[t.pi].pts += t.score; tot[t.pi].darts += t.darts.length; } }));
  const cur = legInfos[legInfos.length - 1];
  const matchWinner = legsWon.findIndex((x) => x >= st.legsToWin);
  return { n, st, legInfos, cur, legsWon, tot, matchWinner: matchWinner >= 0 ? matchWinner : null };
}
const avgOf = (t) => t.darts ? t.pts / t.darts * 3 : 0;

VIEWS.spiel = function () {
  const view = $("#view");
  view.innerHTML = `
  <div class="game">
    <div class="game-left">
      <div class="gamebar"><div class="meta" id="meta"></div><div class="row"><button class="btn cam" id="camPill">Kamera …</button><button class="btn" id="fix">Korrigieren <kbd>K</kbd></button><button class="btn ghost" id="abort">Spiel abbrechen</button></div></div>
      <section class="oche" id="oche" aria-live="polite"></section>
      <div class="tafel-head"><span>#</span><span>Spieler</span><span>Legs</span><span>Rest</span><span>Ø</span></div>
      <div class="tafel" id="tafel"></div>
    </div>
    <div class="game-right">
      ${gameBoardHTML()}
      <div class="buffer" id="buffer" aria-live="polite"></div>
      <div class="pad">
        <button class="btn" data-quick="miss">Miss</button>
        <button class="btn" id="undo">Rückgängig</button>
        <button class="btn" id="endTurn">Runde beenden</button>
      </div>
    </div>
  </div>`;
  kamLiveStart();
  if (isKamStyle()) pfLoad().then(() => { if ($("#oche")) renderGame(); });
  $("#board svg").addEventListener("click", (e) => {
    const t = e.target.closest("[data-s]"); if (!t) return;
    const svg = $("#board svg"); const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    addDart({ s: +t.dataset.s, m: +t.dataset.m, x: Math.round(p.x), y: Math.round(p.y) });
  });
  view.querySelectorAll("[data-quick]").forEach((b) => b.onclick = () => {
    const q = b.dataset.quick; addDart(q === "miss" ? { s: 0, m: 1 } : q === "25" ? { s: 25, m: 1 } : { s: 25, m: 2 });
  });
  $("#undo").onclick = undo;
  $("#endTurn").onclick = endTurn;
  $("#abort").onclick = confirmAbort;
  $("#fix").onclick = () => openFixer();
  $("#camPill").onclick = openCamModal; updateCamPill();
  $("#oche").addEventListener("click", (e) => {
    const b = e.target.closest("[data-slot]"); if (!b) return;
    const leg = GAME.legs.length - 1, ti = +b.dataset.turn;
    if (ti >= 0) editDart(leg, ti, +b.dataset.slot, null);
  });
  renderGame();
};

function renderGame() {
  if (!GAME || !$("#oche")) return;
  const S = gameState();
  const { st, cur, legsWon, tot } = S;
  if (UI.finishPending && cur.winner === null) UI.finishPending = null;
  const pend = !!UI.finishPending;
  $("#meta").innerHTML = `<span class="tag gold">${st.start}</span><span class="tag">${MODES[st.inMode]} In · ${MODES[st.outMode]} Out</span><span class="tag">First to ${st.legsToWin}</span><span class="tag">Leg ${GAME.legs.length}</span>${(() => { const x = duelInfo(); return x ? `<span class="tag duel" title="Bisherige Duelle">Bilanz ${x.d.wa} : ${x.d.wb}</span>` : ""; })()}`;

  // Wer steht an der Linie (oder kurz noch der, der gerade geworfen hat)?
  let pi, turn, remShown, isHold = false;
  if (UI.hold && UI.hold.leg === GAME.legs.length - 1 && cur.winner === null) {
    isHold = true; pi = UI.hold.pi; turn = UI.hold.turn;
    // immer den aktuellen Stand dieser Runde zeigen (sie kann gerade korrigiert worden sein)
    const fresh = cur.turns.find((t) => t.pi === turn.pi && t.turnNo === turn.turnNo);
    if (fresh) { turn = fresh; UI.hold.turn = fresh; }
    remShown = turn.rem;
  } else if (cur.winner !== null) {
    pi = cur.winner; turn = cur.turns[cur.turns.length - 1]; remShown = 0;
  } else {
    pi = cur.cur;
    const last = cur.turns[cur.turns.length - 1];
    turn = last && !last.complete && last.pi === pi ? last : null;
    remShown = turn ? turn.rem : cur.players[pi].rem;
  }
  const ps = cur.players[pi];
  const who = isHold && turn ? throwerOf(pi, turn) : nextThrower(pi);
  if (!isHold && cur.winner === null) syncDartset(who.id);
  const mdNow = !isHold && cur.winner === null && !UI.finishPending && matchdartFor(S, pi, remShown, 3 - (turn ? turn.darts.length : 0), turn ? turn.opened : ps.opened);
  matchdartTV(mdNow);
  const darts = turn ? turn.darts : [];
  const opened = turn ? turn.opened : ps.opened;
  const dartsLeft = 3 - darts.length;
  let coHtml = "";
  aimAt(null);
  if (!isHold && cur.winner === null) {
    if (!opened) coHtml = `<span class="none">Erst ${st.inMode === "double" ? "ein Doppel" : "Doppel oder Triple"} zum Eröffnen</span>`;
    else if (remShown <= 180) {
      const ways = checkoutWays(remShown, dartsLeft, st.outMode, who.id);
      aimAt(ways[0] && ways[0][0]);
      const fav = favOf(who.id), favUsed = fav && ways[0] && ways[0][ways[0].length - 1].m === 2 && ways[0][ways[0].length - 1].s === fav.n;
      if (ways.length) coHtml = `<span class="eyebrow">Checkout · ${OUT_NAME[st.outMode] || ""}${favUsed ? ` · <span class="favdbl">auf dein Lieblingsdoppel D${fav.n}</span>` : ""}</span><span class="way">${ways[0].map((w) => `<span class="${w.s === 25 ? "cbull" : "cm" + w.m}">${coLabel(w)}</span>`).join("")}</span>`
        + ways.slice(1).map((w) => `<span class="alt">oder ${w.map(coLabel).join(" ")}</span>`).join("");
      else if (remShown <= 170) coHtml = `<span class="none">Mit ${dartsLeft === 1 ? "einem Dart" : dartsLeft + " Darts"} kein Finish möglich</span>`;
    }
  }
  const tIndex = turn ? cur.turns.indexOf(turn) : -1;
  const slot = (i) => { const d = darts[i]; if (!d) return `<div class="dslot">·</div>`; const a = doubtAlt(d); return `<button type="button" class="dslot on ${d.m === 3 ? "t" : ""} ${d.s === 0 ? "miss" : ""} ${d.doubt ? "doubt" : ""}" data-slot="${i}" data-turn="${tIndex}" title="Antippen zum Korrigieren">${label(d)}${d.doubt ? `<span class="alt">${a ? "oder " + label(a) + " · A" : "unsicher"}</span>` : ""}</button>`; };
  const turnScore = turn ? (turn.bust ? "Busted" : turn.score) : 0;
  const oche = $("#oche");
  const prevRest = oche.dataset.rest;
  oche.innerHTML = `
    ${pend ? `<span class="holdnote fin">Check-out? Pfeile ziehen, dann zählt es · falsch? K</span>` : ""}
    ${isHold ? `<span class="holdnote ${turn && turn.bust ? "bust" : ""}">${turn && turn.bust ? "Überworfen! " : ""}${camActive() ? "Pfeile ziehen · dann " : "Gleich: "}${esc(nextThrower(cur.cur).name)}</span>` : ""}
    <div class="who">
      <span class="eyebrow"><span>${pend ? "Check-out?" : cur.winner !== null ? "Leg gewonnen" : isHold ? (turn && turn.bust ? "Überworfen" : "Runde fertig") : "An der Linie"}</span><span class="muted">· Leg ${GAME.legs.length} · Runde ${isHold ? turn.turnNo : ps.turns + 1} · Ø ${fmt1(avgOf(tot[pi]))}</span></span>
      <div class="pname">${avatar(who.id, who.name, "lg")}<span>${esc(who.name)}${nickOf(who.id) ? `<small class="nick">„${esc(nickOf(who.id))}“</small>` : ""}</span>${honors(who.id, true)}${mdNow ? `<span class="mdtag">Matchdart</span>` : ""}${fireStreak(cur, pi) >= 3 ? `<span class="firetag">🔥 On Fire</span>` : ""}${GAME.players[pi].members ? `<small class="teamtag t${pi % 2}">Team ${esc(GAME.players[pi].name)}</small>` : ""}</div>
    </div>
    <div class="rest" id="restNum">${remShown}</div>
    <div class="stack" style="gap:10px">
      <div class="darts3">${slot(0)}${slot(1)}${slot(2)}</div>
      <div class="turnsum"><span>Diese Runde <b>${turnScore}</b></span><span>Darts im Leg <b>${ps.darts + (turn && !turn.complete ? darts.length : 0)}</b></span></div>
    </div>
    <div class="checkout">${coHtml}</div>`;
  oche.dataset.rest = remShown;
  if (prevRest !== undefined && +prevRest !== remShown) $("#restNum").classList.add("flash");

  // Tafel
  const curPi = cur.winner === null ? cur.cur : -1;
  // Alle Spieler immer sichtbar. Ab 5 Spielern zweispaltig: links die erste, rechts die zweite Haelfte.
  // (Frueher: ab 7 nur ein rotierender Ausschnitt; big bleibt fuer diesen alten Weg, ist aber aus.)
  const N = GAME.players.length, big = false, cols2 = N > 4;
  const focus = cur.winner === null ? cur.cur : 0;
  const nextCount = innerHeight / (parseFloat(getComputedStyle(document.body).zoom) || 1) < 800 ? 2 : 3; // kleiner TV: einer weniger
  const offs = (cur.turns.length ? [-1] : []).concat(Array.from({ length: nextCount + 1 + (cur.turns.length ? 0 : 1) }, (_, k) => k));
  const show = big ? offs.map((k) => (focus + k + N) % N) : GAME.players.map((_, i) => i);
  const rowOf = (i) => {
    const p = GAME.players[i];
    const pl = cur.players[i];
    const live = cur.turns.length && !cur.turns[cur.turns.length - 1].complete && cur.turns[cur.turns.length - 1].pi === i ? cur.turns[cur.turns.length - 1] : null;
    const rem = live ? live.rem : pl.rem;
    const last = pl.last ? (pl.last.bust ? "Busted" : pl.last.score) : "–";
    const dots = Array.from({ length: st.legsToWin }, (_, k) => `<i class="${k < legsWon[i] ? "won" : ""}"></i>`).join("");
    const tag = big ? (i === (focus - 1 + N) % N ? " · war gerade dran" : i === (focus + 1) % N ? " · als Nächstes" : "") : "";
    const hot = fireStreak(cur, i) >= 3;
    return `<div class="trow ${i === curPi ? "cur" : ""} ${hot ? "onfire" : ""} ${big && i === (focus - 1 + N) % N ? "prev" : ""}"><span class="pos">${i + 1}</span><span class="nm">${pav(p, "sm")}${esc(p.name)}${hot ? " 🔥" : ""}${p.members ? "" : honors(p.id)}${remotePl(p) ? ` <span class="tag" title="wirft bei ${esc(siteName(p.site))}"><span class="em" aria-hidden="true">🌐</span>${esc(siteName(p.site))}</span>` : ""}<small>Letzte Runde: ${last}${tag}</small></span><span class="legs" aria-label="${legsWon[i]} Legs">${dots}</span><span class="r">${rem}</span><span class="avg"><b>${fmt1(avgOf(tot[i]))}</b>Ø</span></div>`;
  };
  let tafelHtml = show.map(rowOf).join("");
  if (big) {
    const remOf = (i) => { const t = cur.turns[cur.turns.length - 1]; return t && !t.complete && t.pi === i ? t.rem : cur.players[i].rem; };
    const lead = GAME.players.map((_, i) => i).sort((a, b) => remOf(a) - remOf(b))[0];
    tafelHtml += `<div class="tmore"><span>+ ${N - show.length} weitere Spieler</span><span>Vorne: <b>${esc(GAME.players[lead].name)}</b> mit ${remOf(lead)} Rest</span></div>`;
  }
  $("#tafel").innerHTML = tafelHtml;
  const taf = $("#tafel");
  taf.classList.toggle("cols2", cols2);
  taf.style.gridTemplateRows = cols2 ? `repeat(${Math.ceil(N / 2)}, auto)` : "";
  { const th = taf.previousElementSibling; if (th && th.classList.contains("tafel-head")) th.style.display = cols2 ? "none" : ""; }
  // Alle Spieler ohne Scrollen zeigen: erst Zeilen kompakter, dann die Anzeige oben schmaler
  taf.classList.remove("dense", "tight"); oche.classList.remove("slim", "slimmer");
  const over = () => taf.scrollHeight > taf.clientHeight + 1;
  if (GAME.players.length > 4 || over()) taf.classList.add("dense");
  if (!big && over()) { taf.classList.add("tight"); oche.classList.add("slim"); }
  if (!big && over()) oche.classList.add("slimmer");
  tafelEinpassen(taf);
  // Wer dran ist, muss immer sichtbar sein (bei vielen Spielern scrollt die Tafel mit)
  const curRow = taf.querySelector(".trow.cur");
  if (curRow && (curRow.offsetTop < taf.scrollTop || curRow.offsetTop + curRow.offsetHeight > taf.scrollTop + taf.clientHeight)) taf.scrollTop = Math.max(0, curRow.offsetTop - taf.offsetTop - 4 - (taf.clientHeight - curRow.offsetHeight) / 2);

  // Markierungen der aktuellen Aufnahme aufs Board
  const marks = $("#marks");
  if (marks) marks.innerHTML = marksHTML(darts, who.id);
  renderBuffer();
  liveBildTick();   // Online: Live-Bild sofort weg bzw. da, nicht erst beim naechsten Takt
}

function renderBuffer() {
  const b = $("#buffer"); if (!b) return;
  const pre = UI.buf.m === 3 ? "T" : UI.buf.m === 2 ? "D" : "";
  b.textContent = pre || UI.buf.digits ? pre + UI.buf.digits + "…" : "";
}

// ------------------------------------------------------------ Spielzuege
function addDart(d) {
  if (!GAME || UI.modal || UI.showtime) return;
  Sound.unlock();
  if (UI.hold) { clearTimeout(UI.holdTimer); UI.hold = null; }
  const S = gameState();
  if (S.cur.winner !== null || S.matchWinner !== null) return;
  if (!ONL.applying && !mineTurn()) { notMineToast(); return; } // Online: der Spieler wirft an seinem eigenen Board
  if (d.s === 25 && d.m === 3) d.m = 2;
  const leg = GAME.legs[GAME.legs.length - 1];
  const lastInfo = S.cur.turns[S.cur.turns.length - 1];
  if (!lastInfo || lastInfo.complete) leg.turns.push({ pi: S.cur.cur, darts: [] });
  const t = leg.turns[leg.turns.length - 1];
  { const wer = nextThrower(S.cur.cur, S), ds = wer && wer.id != null ? playerSet(wer.id) : "";   // Statistik je Pfeil-Set
    if (ds && ds !== "gemischt" && !d.ds) d.ds = ds; }
  t.darts.push(d);
  saveCurrent();
  const after = computeLeg(leg, GAME.players.length, GAME.settings);
  const info = after.turns[after.turns.length - 1];
  // Kleine Effekte je Dart
  Sound.thud(d);
  // Licht (WLED) erst nach der Runde, damit es die Kameras beim Werfen nicht stoert
  if (d.s === 25 && d.m === 2 && !info.bust) { Sound.bull(); onBoardBurst(d); UI.pendingWled = "bull"; if (!info.complete) FX.banner("Bull!", "", "small", 1300); }
  else if (d.m === 3 && d.s >= 19) onBoardBurst(d, 30);
  if (info.complete) turnFinished(info, after);
  renderGame();
  hitRipple(d);
  zielSync();
}

/** Sichtbares "Pfeil erkannt": ein Ring am Einschlag auf dem Board und das Feld leuchtet kurz. */
function hitRipple(d) {
  if (!SETTINGS.effects_enabled) return;
  const svg = $("#board svg"); if (!svg) return;
  let x = d.x, y = d.y;
  if (x === undefined && d.s > 0) { // ohne Koordinate: Mitte des Feldes
    const r = d.s === 25 ? 0 : d.m === 3 ? 102 : d.m === 2 ? 164 : 133; // Radien im SVG-Board
    const a = SEG_ORDER.indexOf(d.s) * 18 * Math.PI / 180; x = Math.sin(a) * r; y = -Math.cos(a) * r;
    const ref = svg.querySelector(`[data-s="${d.s}"][data-m="${d.m}"]`);
    if (ref) ref.classList.add("justhit"), setTimeout(() => ref.classList.remove("justhit"), 700);
  }
  if (x === undefined) return;
  const pt = svg.createSVGPoint(); pt.x = x; pt.y = y; const p = pt.matrixTransform(svg.getScreenCTM());
  const el = document.createElement("div"); el.className = "ripple" + (d.m === 3 ? " t" : d.m === 2 ? " d" : "");
  el.style.left = p.x + "px"; el.style.top = p.y + "px";
  document.body.appendChild(el); setTimeout(() => el.remove(), 900);
}

function onBoardBurst(d, n = 60) {
  const svg = $("#board svg"); if (!svg || d.x === undefined) return;
  const pt = svg.createSVGPoint(); pt.x = d.x; pt.y = d.y; const p = pt.matrixTransform(svg.getScreenCTM());
  FX.burst(p.x, p.y, n);
}

/** Steht der naechste Werfer auf Matchdart: Herzschlag am Ring, solange noch gezogen wird (Kameras pausieren da sowieso). */
function matchdartLed(info) {
  if (API.mode !== "server" || isPhone() || !SETTINGS.wled_enabled || (SETTINGS.matchdart_mode || "matchdart") === "aus") return;
  const S = gameState(); if (S.cur.winner !== null || S.matchWinner !== null) return;
  const np = S.cur.cur, p = S.cur.players[np];
  if (!matchdartFor(S, np, p.rem, 3, p.opened)) return;
  const go = () => { if (UI.hold) API.call("POST", "wled/matchdart", { s: 3.5 }).catch(() => {}); };
  const wait = Math.max(0, (UI.fxUntil || 0) - Date.now());
  if (wait) setTimeout(go, wait + 300); else go();
}
function turnFinished(info, after) {
  const who = throwerOf(info.pi, info), name = who.name;
  const pend = UI.pendingWled; UI.pendingWled = null;
  const big = info.checkout || info.bust || info.score >= 100;
  const remote = isOnlineGame() && remotePl(who);
  if (pend && !big) celebrate(pend, "Bull!", name, "small", 1300);
  if (info.checkout && remote) { // Online: gefeiert wird, wenn drueben die Pfeile gezogen sind (bis dahin kann dort korrigiert werden)
    UI.finishPending = { leg: GAME.legs.length - 1, remote: true };
    Sound.ton(); FX.banner("Check-out?", name + " zieht gleich die Pfeile", "small", 2400);
    renderGame(); pushState(); return;
  }
  if (info.checkout) {
    // Mit Kamera zaehlt das Finish erst nach dem Ziehen: bis dahin kann ein falsch erkannter Pfeil noch korrigiert werden
    if (camActive()) { finishPending(); return; }
    celebrateFinish(info, false);
    return;
  }
  rundenFx(info, after, who, true);
  setTimeout(checkBadges, 300);
  if (!info.bust && info.score >= 60) celebratePB(who, checkPB(who.id, "turn", info.score), info.score >= 100 ? 2900 : 600);
  // Danach kurz die eigene Aufnahme stehen lassen
  UI.hold = { pi: info.pi, turn: info, leg: GAME.legs.length - 1 };
  clearTimeout(UI.holdTimer);
  matchdartLed(info);
  // Mit Kamera: warten bis die Pfeile gezogen sind. Ohne Kamera: kurz anzeigen.
  // Online, Runde vom anderen Board: warten, bis dort gezogen ist (kommt als GAME.online.gezogen), damit beide
  // Boards gleichzeitig weitermachen. Kommt nichts (anderes Board mit alter Version), nach 45 s.
  if (remote) {
    Object.assign(UI.hold, { remote: true, n: GAME.legs[UI.hold.leg].turns.length });
    UI.holdTimer = setTimeout(() => { if (UI.hold && UI.hold.remote) releaseHold(); }, 45000);
    onlineSignale();   // schon gezogen gemeldet (kam mit denselben Pfeilen)?
  } else if (!camActive()) UI.holdTimer = setTimeout(releaseHold, 1500);
}

/** Effekt, Ansage und Spruch nach einer Runde mit Punkten: 501/301 und alle Spiele, die Punkte zaehlen (Elimination,
 *  Highscore). info: { pi, score, bust, darts, rem }, after: { turns: [{ pi, complete, bust, score }] } fuer On Fire
 *  und Bust-Serie. x01: nur dort werden Highlights gespeichert.
 *  ohneSchlecht: kein Spruch fuer eine schlechte Runde,
 *  dann nur die Punkte-Ansage (Schnapszahl, 69 usw. bleiben). */
function rundenFx(info, after, who, x01, ohneSchlecht) {
  const name = who.name;
  if (info.bust) {
    celebrate("bust", "Busted", "Überworfen, " + name, "bust small", 1700);
    Caller.call("busted");
    // je oefter in Folge, desto fieser
    const k = ["bust1", "bust2", "bust3"][Math.min(3, Math.max(1, bustStreak(info, after))) - 1], i = spruch(k);
    Caller.call(k, { i }); setTimeout(() => FX.banner("Busted", SPRUECHE[k][i], "small", 2800), 1800);
  } else if (info.score === 180) {
    if (x01) saveHighlight("180", info);
    if (!FinishVid.has("180")) { Sound.s180(); FX.confetti(320); FX.fireworks(3); } // mit Video: nur Video + Ansage
    celebrate("180", "180", "Hundertachtzig, " + name + "!", "dim", 2600);
    Caller.call("s180"); Caller.call("s180x", { i: spruch("s180x") });
  } else if (info.score >= 140) {
    Sound.ton40(); FX.confetti(120); celebrate("ton40", String(info.score), "Ton Forty, " + name, "", 1900);
    Caller.score(info.score); tonSpruch(info, after);
  } else if (info.score === 111) {
    Sound.ton(); celebrate("ton", "111", "Schnapszahl!", "small schnaps", 1400); schnapsRain();
    Caller.call("schnaps", { n: 111 });
  } else if (info.score >= 100) {
    Sound.ton(); FX.confetti(60); celebrate("ton", String(info.score), "Die Tonne!", "small", 1700);
    Caller.score(info.score); tonSpruch(info, after);
  } else if (isBedBreakfast(info.darts.map((d) => [d.s, d.m]))) {
    FX.banner("26", "Bed & Breakfast", "small", 1700); Caller.call("bed");
  } else if (!ohneSchlecht && isHart(who) && info.score < HART_UNTER && (info.darts.length === 3 || info.score === 0)) {
    const i = spruch("hart"); FX.banner(String(info.score), SPRUECHE.hart[i], "small", 2900); Caller.call("hart", { n: info.score, i });
  } else if (info.score === 69) { // wie eine Schnapszahl
    show69(who.name);
  } else if (isSchnaps(info.score)) {
    FX.banner(String(info.score), "Schnapszahl!", "small schnaps dim", 1400); schnapsRain();
    Caller.call("schnaps", { n: info.score });
  } else if (!ohneSchlecht && info.score === 0) {
    const i = spruch("zero"); FX.banner("0", SPRUECHE.zero[i], "small", 2600); Caller.call("zero", { i });
  } else if (!ohneSchlecht && info.darts.length === 3 && info.darts.every((d) => d.s === 1 && d.m === 1)) {
    const i = spruch("ones"); FX.banner("3", SPRUECHE.ones[i], "small", 2600); Caller.call("ones", { i });
  } else if (!ohneSchlecht && info.darts.length === 3 && info.score < LOW_UNTER) {
    const i = spruch("low"); FX.banner(String(info.score), SPRUECHE.low[i], "small", 2600); Caller.call("low", { n: info.score, i });
  } else {
    Caller.score(info.score);
  }
  if (!info.bust) extraFx(info, after, who);
}

/** 69 geworfen oder 69 Rest: mit eigenem Video (Datei "69…" im Ordner finish-videos)
 *  laeuft das Video einmal, gleichzeitig der Jungfrau-Spruch. Das Video haengt nie an Effekt- oder WLED-Einstellung. */
function show69(name) {
  if (API.mode === "server" && !isPhone() && FinishVid.has("69")) FX.vid69Show(name);
  else { FX.banner("69", "Trink den Saft einer Jungfrau!", "small schnaps dim", 2600); schnapsRain(); }
  Caller.call("s69");
}
/** Spruch nach 100+ (nicht, wenn gleich "On Fire" kommt, sonst wird es zu viel) */
function tonSpruch(info, after) { if (fireStreak(after, info.pi) < 3) Caller.call("ton", { i: spruch("ton") }); }

// ---------- Abend-Effekte (19.11.2026): On Fire, Schnapszahl, Zeitlupe, Gluecksrad
/** Schnapszahl: alle Ziffern gleich, ab 11 (11, 22 … 99, 111, 222 …) */
const isSchnaps = (n) => n >= 11 && /^(\d)\1+$/.test(String(n));
/** Wie viele fertige Runden in Folge (in diesem Leg) hat Spieler pi zuletzt 100+ geworfen? */
function fireStreak(cur, pi) {
  let n = 0;
  for (let i = cur.turns.length - 1; i >= 0; i--) {
    const t = cur.turns[i]; if (t.pi !== pi || !t.complete) continue;
    if (t.bust || t.score < 100) break; n++;
  }
  return n;
}
/** Hefeweizenglas (SVG): schlank, unten eng, oben bauchig, Schaumkrone. */
const WEIZEN_SVG = `<svg viewBox="0 0 40 100" width="1em" height="2.5em" aria-hidden="true"><defs><linearGradient id="wzB" x1="0" x2="1"><stop offset="0" stop-color="#d98a12"/><stop offset=".45" stop-color="#ffc23d"/><stop offset="1" stop-color="#c9780c"/></linearGradient></defs><path d="M14 96 h12 l1-3 c0-6-3-14-3-26 c0-10 9-24 9-42 c0-6-1-10-2-13 H8 c-1 3-2 7-2 13 c0 18 9 32 9 42 c0 12-3 20-3 26 z" fill="url(#wzB)" stroke="rgba(255,255,255,.75)" stroke-width="1.6"/><path d="M6 14 c0-8 4-12 8-11 c2-3 9-3 12 0 c4-1 8 3 8 11 c-3 2-25 2-28 0z" fill="#fffaf0"/><path d="M11 30 c1 10 6 20 6 32" stroke="rgba(255,255,255,.55)" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="22" cy="50" r="1.2" fill="#fff6"/><circle cx="19" cy="66" r="1" fill="#fff6"/><circle cx="24" cy="36" r="1.1" fill="#fff6"/></svg>`;
/** Hefeweizenglaeser fallen kurz ueber das Bild, dazu Klirren. */
function schnapsRain() {
  Sound.clink();
  if (!SETTINGS.effects_enabled) return;
  const el = document.createElement("div"); el.className = "schnapsfx";
  el.innerHTML = Array.from({ length: 10 }, () => `<span style="left:${(4 + Math.random() * 90).toFixed(1)}%;animation-delay:${Math.round(Math.random() * 300)}ms;--r0:${Math.round(Math.random() * 40 - 20)}deg;--r1:${Math.round(Math.random() * 240 - 120)}deg">${WEIZEN_SVG}</span>`).join("");
  document.body.appendChild(el); setTimeout(() => el.remove(), 2000);
}
/** Flammen am unteren Bildrand */
function flamesFx(ms = 2600) {
  if (!SETTINGS.effects_enabled) return;
  const el = document.createElement("div"); el.className = "flames";
  el.innerHTML = Array.from({ length: 16 }, (_, i) => `<i style="left:${(i / 16 * 100 - 2 + Math.random() * 4).toFixed(1)}%;animation-delay:${Math.round(Math.random() * 1100)}ms;animation-duration:${(0.9 + Math.random() * 0.5).toFixed(2)}s"></i>`).join("");
  document.body.appendChild(el); setTimeout(() => el.remove(), ms);
}
/** Nach dem normalen Rundeneffekt: On Fire (3x in Folge 100+) und Schnapszahl beim Rest (111, 222, 333, 444). */
function extraFx(info, after, who) {
  const fire = fireStreak(after, info.pi), rest = info.rem;
  const q = [];
  if (fire >= 3) q.push(() => {
    FX.banner("🔥 On Fire", fire === 3 ? `${who.name}: dreimal in Folge 100+` : `${who.name}: ${fire}× in Folge 100+`, "small fire dim", 2800); flamesFx(2800); Sound.whoosh();
    Caller.call(fire === 3 ? "onfire" : "onfire_more", { p: who, n: fire });
  });
  if (rest === 69 && info.score !== 69) q.push(() => { // 69 Rest: wie eine Schnapszahl
    show69(who.name);
  });
  if (rest >= 111 && rest <= 999 && isSchnaps(rest)) q.push(() => {
    FX.banner(String(rest), "Schnapszahl!", "small schnaps dim", 1400); schnapsRain();
    Caller.call("schnaps_rest", { n: rest });
  });
  if (!q.length) return;
  const g = GAME, run = (k) => {
    if (GAME !== g || k >= q.length) return;
    if (UI.showtime || UI.modal) { setTimeout(() => run(k), 300); return; }
    q[k](); setTimeout(() => run(k + 1), 2900);
  };
  setTimeout(() => run(0), info.score >= 100 || info.score === 26 || info.score < 10 ? 2300 : isSchnaps(info.score) ? 1500 : 900);
}
/** Zeitlupe: Kamerabilder vom Siegpfeil schon waehrend der Finish-Show laden. Liefert ein Promise (oder null). */
function zeitlupeLoad(info) {
  // Zeitlupe beim Finish abgeschaltet; nur mit zeitlupe: true wieder an
  if (!SETTINGS.effects_enabled || SETTINGS.zeitlupe !== true || API.mode !== "server" || isPhone()) return null;
  const d = info.darts[info.darts.length - 1];
  if (!d || !d.cam || !d.ev) return null;
  if (isOnlineGame() && remotePl(plAt(info.pi, info))) return null;
  const who = throwerOf(info.pi, info) || GAME.players[info.pi];
  const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(src); im.onerror = () => res(null); im.src = src; });
  return (async () => {
    const r = await API.call("GET", `camera/spitze/${d.ev}?t=${d.evt || 0}`);
    const cams = [];
    for (const c of (r.kameras || []).filter((c) => c.tip).slice(0, 2)) {
      const w = Math.min(c.w, 640), h = Math.min(c.h, Math.round(w * 9 / 16)), [tx, ty] = c.tip;
      const x = Math.round(Math.min(Math.max(0, tx - w / 2), c.w - w)), y = Math.round(Math.min(Math.max(0, ty - h / 2), c.h - h));
      const base = `/api/camera/spitzebild/${d.ev}/${c.cam}?t=${d.evt || 0}&x=${x}&y=${y}&w=${w}&h=${h}&o=1280`;
      const [j, v] = await Promise.all([load(base), cams.length ? null : load(base + "&v=1")]);
      if (j) cams.push({ cam: c.cam, jetzt: j, vorher: v, ox: (tx - x) / w * 100, oy: (ty - y) / h * 100 });
    }
    return cams.length ? { name: who.name, label: label(d), cams } : null;
  })().catch(() => null);
}
/** Zeitlupe zeigen (wenn die Bilder rechtzeitig da sind), danach done(). */
function zeitlupeShow(zl, done) {
  if (!zl) return done();
  let fired = false;
  const go = (z) => { if (fired) return; fired = true; if (z && GAME && !UI.showtime && !UI.modal) FX.replay(z, done); else done(); };
  zl.then(go); setTimeout(() => go(null), 1500);
}
// ---------- Finish-Licht am LED-Ring: Zielfelder des Checkout-Wegs (Double gruen, Triple pink, Single cyan, Bull gold)
/** Finish-Licht: zu Beginn einer Runde (Board leer) den Weg schicken. Dynamisch (Standard): nach jedem erkannten Pfeil
 *  den neuen Weg fuer die restlichen Pfeile ("live", nur die geaenderten LEDs, ohne Kamera-Pause). Runde vorbei,
 *  Finish getroffen oder Busted: Licht aus. Fest (ziel_dyn aus): mitten in der Runde aendert sich nichts. */
/** Pro Spieler: das Licht kommt erst ab dem Rest, von dem er schon mal gecheckt hat (sein hoechstes Finish aus allen
 *  Partien und von heute). Bis ziel_ab (Standard 40) leuchtet es fuer alle, auch fuer Neue und Gaeste ohne Finish. */
const ZIEL_CO = {}; // pid -> hoechstes Finish seit dem Start der App (zaehlt sofort, nicht erst nach dem Speichern)
function zielBis(pid) {
  if (SETTINGS.ziel_pro_spieler === false) return 170;
  const ab = Math.max(2, Math.min(170, +SETTINGS.ziel_ab || 40));
  if (!HIST.games && !zielBis.lade) { zielBis.lade = true; HIST.load().then(() => { UI.zielKey = null; zielSync(); }).catch(() => {}); }
  return Math.max(ab, (PB[pid] && PB[pid].finish) || 0, ZIEL_CO[pid] || 0);
}
function zielSync() {
  if (API.mode !== "server" || isPhone() || !SETTINGS.wled_enabled || !SETTINGS.ziel_licht || !(SETTINGS.ziel_led_map || {}).pts) return;
  let t = [], live = false;
  if ($("#xoche")) {   // Spiele & Training am TV (auch gerade beendet: dann Licht aus)
    // Elimination-Licht: wie das Finish-Licht. Geht ein Checkout, zeigt der Ring den Checkout.
    // Sonst: ist ein Mitspieler hoechstens 40 Punkte unter dir, leuchten die Felder, mit denen du genau auf seinem
    // Stand landest (er muss dann zurueck auf Start). Andere Spiele: Ring bleibt warmweiss.
    if (XG && XG.kind === "elim" && !XG.saved) {
      const C = xCompute(XG), last = C.turns[C.turns.length - 1];
      if (XUI.hold || XUI.finPending || C.over) { if (SETTINGS.ziel_dyn === false) return; live = true; }
      else {
        const pi = C.cur, lv = last && !last.complete && last.pi === pi ? last : null;
        if (lv && SETTINGS.ziel_dyn === false) return; // fest: mitten in der Runde nichts aendern
        live = !!lv;
        const left = 3 - (lv ? lv.darts.length : 0), p = C.st.ps[pi], pid = XG.players[pi].id;
        if (left > 0) {
          const w = p.rem <= zielBis(pid) ? checkoutWays(p.rem, left, C.o.out || "double", pid)[0] : null;
          const z = w ? null : elimZiel(C.st, pi, left, C.o), way = w || (z && z.weg);
          if (way) t = way.map((d) => ({ s: d.s, m: d.m }));
        }
      }
    } else if (XG && !XG.saved && XDEFS[XG.kind]) {
      // Alle anderen Spiele und das Training: der Ring zeigt das Ziel der Runde (Zahl = alle drei Ringe, Doppel gruen,
      // Triple pink, Bull gold), wie das Finish-Licht bei 501. Online nur am Board dessen, der dran ist.
      const C = xCompute(XG), last = C.turns[C.turns.length - 1];
      if (XUI.hold || XUI.finPending || C.over) { if (SETTINGS.ziel_dyn === false) return; live = true; }
      else {
        const pi = C.cur, lv = last && !last.complete && last.pi === pi ? last : null;
        if (lv && SETTINGS.ziel_dyn === false) return;
        live = !!lv;
        const info = last && !last.complete ? last : null;
        let a = null;
        if (XG.kind === "c121" && xMineTurn()) { // Checkout-Training: wie bei 501 der Weg zum Finish
          const left = 3 - (lv ? lv.darts.length : 0), w = left > 0 ? checkoutWays(C.st.ps[pi].rem, left, "double", XG.players[pi].id)[0] : null;
          if (w) t = w.map((d) => ({ s: d.s, m: d.m }));
        } else
        try { a = C.def.aim ? C.def.aim(C.st, pi, info) : C.def.tgt ? C.def.tgt(C.st, pi, C.o) : null; } catch (e) { a = null; }
        if (a && !a.any && a.s > 0 && xMineTurn()) t = a.m === 0 && a.s !== 25 ? [1, 2, 3].map((m) => ({ s: a.s, m })) : [{ s: a.s, m: a.m || 2 }];
      }
    }
  } else if (GAME && !GAME.settings.kind) {
    const S = gameState();
    if ((UI.hold || UI.finishPending) && S.matchWinner === null) {
      // Runde vorbei (Finish getroffen, Busted oder 3 Pfeile): Ziel-Licht gleich aus, nur die Ziel-LEDs, ohne Kamera-Pause.
      // Fest-Modus: wie frueher erst nach dem Ziehen.
      if (SETTINGS.ziel_dyn === false) return;
      live = true;
    } else if (S.cur.winner === null && S.matchWinner === null) {
      const pi = S.cur.cur, ps = S.cur.players[pi], last = S.cur.turns[S.cur.turns.length - 1];
      const lv = last && !last.complete && last.pi === pi ? last : null;
      if (lv && SETTINGS.ziel_dyn === false) return; // fest: mitten in der Runde nichts aendern
      live = !!lv;
      const rem = lv ? lv.rem : ps.rem, opened = lv ? lv.opened : ps.opened, left = 3 - (lv ? lv.darts.length : 0);
      const th = nextThrower(pi, S);
      if (mineTurn() && opened && rem <= zielBis(th.id) && left > 0) {
        const w = checkoutWays(rem, left, S.st.outMode, th.id)[0];
        if (w) t = w.map((d) => ({ s: d.s, m: d.m }));
      }
    }
  }
  const key = JSON.stringify(t); if (key === UI.zielKey) return; UI.zielKey = key;
  API.call("POST", "wled/ziel", { ziel: t, live }).catch(() => { UI.zielKey = null; });
}
// Einrichtung: das rote Licht der Reihe nach ueber vier Zahlen schieben, der Rest wird ausgerechnet.
const RL_PTS = [[20, 0], [6, 90], [3, 180], [11, 270]];
/** Immer nur ein Auftrag gleichzeitig an den Ring; beim schnellen Tippen zaehlt nur die letzte Stelle. */
async function rlProbe(led) {
  const Q = rlProbe.q || (rlProbe.q = { busy: false, next: undefined });
  if (Q.busy) { Q.next = led; return { n: UI.rl ? UI.rl.n : 268 }; }
  Q.busy = true;
  try { const r = await API.call("POST", "wled/zielprobe", { led }); if (r && r.n && UI.rl) UI.rl.n = r.n; return r; }
  catch (e) { toast(e.message || "LED-Ring nicht erreichbar"); return null; }
  finally { Q.busy = false; if (Q.next !== undefined) { const n = Q.next; Q.next = undefined; rlProbe(n); } }
}
function rlKey(e) {
  const R = UI.rl; if (!R || R.step >= RL_PTS.length) return false;
  const k = e.key;
  if (k === "ArrowRight") rlMove(1); else if (k === "ArrowLeft") rlMove(-1);
  else if (k === "ArrowUp") rlMove(5); else if (k === "ArrowDown") rlMove(-5);
  else if (k === "Enter") rlOk(); else return false;
  return true;
}
function rlMove(d) { const R = UI.rl; R.led = ((R.led + d) % R.n + R.n) % R.n; rlProbe(R.led); const o = $("#rlLed"); if (o) o.textContent = R.led; }
function rlGuess() {
  const R = UI.rl, [, ang] = RL_PTS[R.step], p0 = R.pts[0][1];
  return Math.round(p0 + R.dir * R.n * ang / 360 + R.n * 4) % R.n;
}
function rlOk() {
  if (rlProbe.q) rlProbe.q.next = undefined;
  const R = UI.rl; R.pts.push([RL_PTS[R.step][1], R.led]);
  if (R.step === 1) { const d = ((R.pts[1][1] - R.pts[0][1]) % R.n + R.n) % R.n; R.dir = d <= R.n / 2 ? 1 : -1; }
  R.step++;
  if (R.step < RL_PTS.length) { R.led = rlGuess(); rlProbe(R.led); VIEWS.ringlicht(); return; }
  const map = { n: R.n, dir: R.dir, pts: R.pts };
  API.saveSettings({ ziel_led_map: map, ziel_licht: true }).then((st) => { SETTINGS = { ...SETTINGS, ...st }; UI.zielKey = null; toast("Gespeichert"); VIEWS.ringlicht(); rlTest(0); })
    .catch(() => toast("Speichern hat nicht geklappt"));
}
const RL_TESTS = [["T20 · T20 · D20 (Rest 160)", [{ s: 20, m: 3 }, { s: 20, m: 3 }, { s: 20, m: 2 }]], ["T19 · S18 · D16", [{ s: 19, m: 3 }, { s: 18, m: 1 }, { s: 16, m: 2 }]], ["T17 · D11 · Bull", [{ s: 17, m: 3 }, { s: 11, m: 2 }, { s: 25, m: 2 }]], ["D3 · D6 · D11", [{ s: 3, m: 2 }, { s: 6, m: 2 }, { s: 11, m: 2 }]]];
function rlTest(i) { API.call("POST", "wled/zieltest", { ziel: RL_TESTS[i][1] }).catch((e) => toast(e.message || "LED-Ring nicht erreichbar")); }
VIEWS.ringlicht = async function () {
  const view = $("#view");
  if (API.mode !== "server") { view.innerHTML = `<div class="empty">Das Finish-Licht geht nur am Dart-PC.</div>`; return; }
  if (!UI.rl) UI.rl = { step: -1, n: 268, led: 0, dir: 1, pts: [] };
  const R = UI.rl, m = SETTINGS.ziel_led_map || {}, done = !!m.pts;
  const legend = `<div class="rl-legend"><span style="color:#4dff7a;border-color:#4dff7a">Double = Grün</span><span style="color:#ff6fcd;border-color:#ff6fcd">Triple = Pink</span><span style="color:#3fdcff;border-color:#3fdcff">Single = Cyan</span><span style="color:#ffc23a;border-color:#ffc23a">Bull = 4 goldene Punkte</span></div>`;
  let body;
  if (R.step >= 0 && R.step < RL_PTS.length) {
    const [num] = RL_PTS[R.step];
    body = `<div class="rl-dots">${RL_PTS.map((_, i) => `<i class="${i <= R.step ? "on" : ""}"></i>`).join("")}</div>
      <div class="rl-step">Schieb das <span style="color:#ff4a4a">rote Licht</span> genau über die <b>${num}</b></div>
      <p class="hint" style="margin:0">Schritt ${R.step + 1} von 4. Mit den Pfeiltasten (← → = 1 LED, ↑ ↓ = 5 LEDs) oder hier tippen. Steht es mittig über der ${num}: <kbd>Enter</kbd> oder „Passt“.${R.step === 1 ? " Leuchtet es auf der ganz anderen Seite (bei der 11), einfach „Andere Richtung“ tippen." : ""}</p>
      <div class="rl-pad"><button class="btn" data-mv="-5">◀◀ 5</button><button class="btn" data-mv="-1">◀ 1</button><button class="btn" data-mv="1">1 ▶</button><button class="btn" data-mv="5">5 ▶▶</button></div>
      <div class="row"><button class="btn gold big" id="rlOk">Passt</button>${R.step === 1 ? `<button class="btn" id="rlFlip">Andere Richtung</button>` : ""}<button class="btn ghost" id="rlStop">Abbrechen</button><span class="muted">LED <b id="rlLed">${R.led}</b> von ${R.n}</span></div>`;
  } else {
    body = `<p class="muted" style="margin:0">${done ? "Eingerichtet. Zu Beginn jeder Runde leuchtet am Ring der Checkout-Weg des Spielers, der dran ist, und bleibt die ganze Runde gleich. Es leuchtet nur die Mitte der Zielfelder, das Board-Licht bleibt warmweiß." : "Einmal einrichten, das dauert etwa 2 Minuten: Ein rotes Licht läuft am Ring, du schiebst es nacheinander über die 20, 6, 3 und 11. Den Rest rechnet die App aus."}</p>
      ${legend}
      <label class="switch" for="rlOn"><span><b>Finish-Licht im Spiel</b><br><span class="hint">Aus = der Ring bleibt im Spiel wie bisher.</span></span><input type="checkbox" id="rlOn" ${SETTINGS.ziel_licht ? "checked" : ""}></label>
      <label class="switch" for="rlDyn"><span><b>Licht folgt jedem Pfeil</b><br><span class="hint">Nach jedem Pfeil zeigt der Ring den neuen Weg, ein getroffenes Feld geht aus. Aus = der Weg vom Rundenbeginn bleibt stehen.</span></span><input type="checkbox" id="rlDyn" ${SETTINGS.ziel_dyn !== false ? "checked" : ""}></label>
      <label class="switch" for="rlPro"><span><b>Pro Spieler freischalten</b><br><span class="hint">Das Licht kommt erst ab dem Rest, von dem der Spieler schon mal gecheckt hat (sein höchstes Finish). Aus = bei jedem möglichen Checkout bis 170.</span></span><input type="checkbox" id="rlPro" ${SETTINGS.ziel_pro_spieler !== false ? "checked" : ""}></label>
      <div class="field"><label for="rlAb">Für alle bis</label><div class="row"><input type="range" id="rlAb" min="2" max="170" step="1" value="${SETTINGS.ziel_ab || 40}"><output id="rlAbOut">${SETTINGS.ziel_ab || 40} Rest</output></div><span class="hint">Bis zu diesem Rest leuchtet es für jeden, auch für Neue und Gäste ohne Finish.</span></div>
      ${(() => { const ids = Object.keys(PB).filter((id) => PLAYERS[id] && !PLAYERS[id].archived); if (!ids.length) return ""; const ab = Math.max(2, Math.min(170, +SETTINGS.ziel_ab || 40));
        return `<div class="field"><span class="label">Freigeschaltet bis</span><div class="hint">${ids.map((id) => ({ n: PLAYERS[id].name, b: Math.max(ab, PB[id].finish || 0, ZIEL_CO[id] || 0) })).sort((a, b) => b.b - a.b).map((x) => `${esc(x.n)} ${x.b}`).join(" · ")}</div></div>`; })()}
      <div class="field"><label for="rlHell">Helligkeit der Farben</label><div class="row"><input type="range" id="rlHell" min="20" max="100" step="10" value="${SETTINGS.ziel_hell || 85}"><output id="rlHellOut">${SETTINGS.ziel_hell || 85} %</output></div><span class="hint">Stören die Farben die Erkennung, hier dunkler stellen.</span></div>
      <div class="row"><button class="btn gold" id="rlStart">${done ? "Neu einrichten" : "Jetzt einrichten"}</button></div>
      ${done ? `<div class="field"><span class="label">Test am Ring</span><div class="row">${RL_TESTS.map(([l], i) => `<button class="btn" data-rt="${i}">${l}</button>`).join("")}<button class="btn ghost" id="rlOff">Licht zurück</button></div></div>` : ""}`;
  }
  view.innerHTML = `<div class="rl-wrap"><div><span class="eyebrow">LED-Ring</span><h1 class="vt" style="margin:4px 0 0">Finish-Licht</h1></div><section class="panel stack">${body}</section></div>`;
  view.querySelectorAll("[data-mv]").forEach((b) => b.onclick = () => rlMove(+b.dataset.mv));
  if ($("#rlOk")) $("#rlOk").onclick = rlOk;
  if ($("#rlFlip")) $("#rlFlip").onclick = () => { R.dir = -R.dir; R.led = rlGuess(); rlProbe(R.led); VIEWS.ringlicht(); };
  if ($("#rlStop")) $("#rlStop").onclick = () => { UI.rl = null; rlProbe(null); VIEWS.ringlicht(); };
  if ($("#rlStart")) $("#rlStart").onclick = async () => { UI.rl = { step: 0, n: 268, led: 0, dir: 1, pts: [] }; const r = await rlProbe(0); if (r) VIEWS.ringlicht(); else UI.rl = null; };
  if ($("#rlOn")) $("#rlOn").onchange = async (e) => { try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ ziel_licht: e.target.checked })) }; UI.zielKey = null; toast(e.target.checked ? "Finish-Licht an" : "Finish-Licht aus"); } catch (err) { toast("Speichern hat nicht geklappt"); } };
  if ($("#rlDyn")) $("#rlDyn").onchange = async (e) => { try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ ziel_dyn: e.target.checked })) }; toast(e.target.checked ? "Licht folgt jedem Pfeil" : "Licht bleibt die Runde über fest"); } catch (err) { toast("Speichern hat nicht geklappt"); } };
  if ($("#rlPro")) $("#rlPro").onchange = async (e) => { try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ ziel_pro_spieler: e.target.checked })) }; UI.zielKey = null; toast(e.target.checked ? "Finish-Licht pro Spieler" : "Finish-Licht bei jedem Checkout"); } catch (err) { toast("Speichern hat nicht geklappt"); } };
  if ($("#rlAb")) { $("#rlAb").oninput = (e) => { $("#rlAbOut").textContent = e.target.value + " Rest"; }; $("#rlAb").onchange = async (e) => { try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ ziel_ab: +e.target.value })) }; UI.zielKey = null; VIEWS.ringlicht(); } catch (err) { toast("Speichern hat nicht geklappt"); } }; }
  if ($("#rlHell")) { $("#rlHell").oninput = (e) => { $("#rlHellOut").textContent = e.target.value + " %"; }; $("#rlHell").onchange = async (e) => { try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ ziel_hell: +e.target.value })) }; UI.zielKey = null; rlTest(0); } catch (err) { toast("Speichern hat nicht geklappt"); } }; }
  view.querySelectorAll("[data-rt]").forEach((b) => b.onclick = () => rlTest(+b.dataset.rt));
  if ($("#rlOff")) $("#rlOff").onclick = () => rlProbe(null);
};
/** Finish erkannt, aber noch nicht gewertet: Hinweis zeigen und aufs Ziehen (oder Enter) warten. */
function finishPending() {
  UI.finishPending = { leg: GAME.legs.length - 1 };
  Sound.ton();
  FX.banner("Check-out?", "Pfeile ziehen, dann zählt es", "small", 2400);
  renderGame(); pushState();
}
/** Finish bestaetigt (Pfeile gezogen oder Enter): jetzt erst feiern und das Leg abschliessen. */
function confirmFinish() {
  if (UI.finishPending && UI.finishPending.remote) { toast("Das Finish wird am anderen Board bestätigt, sobald dort gezogen ist."); return; }
  const p = UI.finishPending; UI.finishPending = null; clearDoubts();
  if (!GAME || !p) return;
  const S = gameState(); if (S.cur.winner === null || p.leg !== GAME.legs.length - 1) { renderGame(); pushState(); return; }
  celebrateFinish(S.cur.turns[S.cur.turns.length - 1], true);
}
/** Kennzahlen fuer die Finish-Show mit Video: Darts im Leg, Leg-Average, Legstand. */
function finStats(S, pi) {
  try {
    const out = [], turns = S.cur.turns.filter((t) => t.pi === pi && t.complete);
    const darts = turns.reduce((a, t) => a + t.darts.length, 0), pts = turns.reduce((a, t) => a + t.score, 0);
    if (darts) { out.push(["Darts", darts]); out.push(["Average", (pts / darts * 3).toFixed(1).replace(".", ",")]); }
    if (S.st.legsToWin > 1) out.push(["Legs", S.n === 2 ? S.legsWon[pi] + " : " + S.legsWon[1 - pi] : S.legsWon[pi] + " / " + S.st.legsToWin]);
    return out;
  } catch (e) { return []; }
}
function celebrateFinish(info, pulled) {
  setTimeout(zielSync, 0);
  if (API.mode === "server" && !isPhone()) { try { API.call("POST", "testlog/leg", { game_id: String(GAME.started || ""), leg: GAME.legs.length, gewinner: (throwerOf(info.pi, info) || {}).name || "", finish: info.score }).catch(() => {}); } catch (e) { /* egal */ } }
  if (isOnlineGame()) { const lg = GAME.legs[GAME.legs.length - 1]; if (!lg.done) { lg.done = true; saveCurrent(); } } // Online: Finish fuer das andere Board bestaetigen
  const who = throwerOf(info.pi, info), name = who.name;
  const S = gameState();
  const matchWin = S.matchWinner !== null;
  const high = info.score >= 100;
  Sound.boom();
  if (matchWin) { Sound.fanfare(); FX.confetti(320); FX.fireworks(9); }
  else { Sound.checkout(); if (high) Sound.fanfare(); FX.confetti(high ? 280 : 200); FX.fireworks(high ? 6 : 4); }
  if (high) saveHighlight("finish", info);
  const zl = zeitlupeLoad(info);
  setTimeout(checkBadges, 300);
  if (info.score > (ZIEL_CO[who.id] || 0)) ZIEL_CO[who.id] = info.score;
  { const pbs = [checkPB(who.id, "finish", info.score), GAME.players[info.pi].members ? null : checkPB(who.id, "leg", S.cur.players[info.pi].darts)].filter(Boolean);
    if (pbs.length) celebratePB(who, pbs.join(" · "), (SETTINGS.effects_enabled ? effectMs(matchWin ? "matchwin" : high ? "highfinish" : "checkout") : 2300) + 500); }
  celebrate(matchWin ? "matchwin" : high ? "highfinish" : "checkout", high ? String(info.score) : "Game Shot", high ? "High Finish · " + name : name + " checkt " + info.score, "dim", 2300,
    () => zeitlupeShow(zl, () => { showLegModal(); if (!matchWin) legAutoNext(); }), { score: info.score, who, legLine: "holt das Leg", stats: finStats(S, info.pi) });
  Caller.call(matchWin ? "match" : "leg", { p: who });
  if (info.score === 69 && hasOwnVideo("checkout", { score: 69 })) Caller.call("s69"); // 69er-Video beim Finish: Spruch dazu
  renderGame(); pushState();
}
/** Leg-Fenster: Countdown, dann startet das naechste Leg von selbst (Enter oder Handy geht sofort). */
function legAutoNext() {
  if (!UI.modal || UI.modal.kind !== "leg") return;
  const total = Math.max(0, Math.min(120, Math.round(+SETTINGS.leg_next_seconds || 0)));
  if (!total) return;
  const el = UI.modal.el, hint = el.querySelector(".hint");
  const bar = document.createElement("div"); bar.className = "legbar"; bar.innerHTML = `<i style="animation-duration:${total}s"></i>`;
  if (hint) hint.before(bar);
  let n = total;
  const tick = () => {
    if (!UI.modal || UI.modal.kind !== "leg") return;
    if (n <= 0) { UI.legAt = 0; nextLeg(); return; }
    if (hint) hint.innerHTML = `Nächstes Leg in <b class="legn">${n}</b> s · <kbd>Enter</kbd> oder Handy sofort · <kbd>⌫</kbd> letzten Dart zurücknehmen`;
    n--; UI.legTimer = setTimeout(tick, 1000);
  };
  clearTimeout(UI.legTimer); UI.legAt = Date.now() + total * 1000; tick(); pushState();
}

function endTurn() {
  if (!GAME || UI.modal) return;
  if (UI.finishPending) { confirmFinish(); return; }
  if (UI.hold) { releaseHold(); return; } // Runde ist schon fertig: nur weiter zum naechsten Spieler
  const S = gameState(); if (S.cur.winner !== null) return;
  if (!mineTurn()) { notMineToast(); return; }
  const last = S.cur.turns[S.cur.turns.length - 1];
  const have = last && !last.complete ? last.darts.length : 0;
  for (let i = have; i < 3; i++) { addDart({ s: 0, m: 1, auto: true }); const s2 = gameState(); const l2 = s2.cur.turns[s2.cur.turns.length - 1]; if (l2.complete) break; }
}

function undo() {
  if (!GAME) return;
  if (UI.savingP) { UI.savingP.then(() => undo()); return; } // Speichern laeuft noch: danach zuruecknehmen
  if (GAME.saved && (GAME.savedId == null || isOnlineGame())) { toast("Das Spiel ist schon gespeichert."); return; }
  // Schon (zwischen)gespeichert und doch noch korrigiert: den korrigierten Stand gleich neu speichern
  const resave = GAME.savedId != null;
  if (isOnlineGame()) { // Online: nur eigene Pfeile zuruecknehmen (fremde korrigiert man ueber K)
    const lg = GAME.legs[GAME.legs.length - 1], lt = lg.turns[lg.turns.length - 1] || (GAME.legs.length > 1 && !lg.turns.length ? GAME.legs[GAME.legs.length - 2].turns.slice(-1)[0] : null);
    const li = lg.turns.length ? GAME.legs.length - 1 : GAME.legs.length - 2, lw = lt && plAt(lt.pi, { turnNo: GAME.legs[li].turns.filter((x) => x.pi === lt.pi).length }, li);
    if (lw && remotePl(lw)) { toast(`Der letzte Pfeil kam von ${siteName(lw.site)}. Korrigieren geht mit K.`); return; }
  }
  if (UI.hold) { clearTimeout(UI.holdTimer); UI.hold = null; }
  GAME.saved = false;
  closeModal();
  let leg = GAME.legs[GAME.legs.length - 1];
  if (!leg.turns.length && GAME.legs.length > 1) { GAME.legs.pop(); leg = GAME.legs[GAME.legs.length - 1]; }
  const t = leg.turns[leg.turns.length - 1];
  if (!t) { toast("Nichts zum Zurücknehmen."); return; }
  t.darts.pop();
  if (!t.darts.length) leg.turns.pop();
  UI.finishPending = null;
  saveCurrent(); renderGame(); pushState(); zielSync();
  if (resave) saveProgress(false);
}

// ------------------------------------------------------------ Modale
function openModal(html, onKey) {
  closeModal();
  const bg = document.createElement("div"); bg.className = "modal-bg"; bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  $("#modalRoot").appendChild(bg); UI.modal = { el: bg, onKey }; setTimeout(pushState, 0);
  const f = bg.querySelector("[autofocus], .btn.gold"); if (f) f.focus();
  return bg;
}
function closeModal() {
  clearTimeout(UI.legTimer); UI.legAt = 0;
  if (UI.modal) { UI.modal.el.remove(); UI.modal = null; pushState(); }
  // gemerkte Kamera-Ereignisse nachholen, sobald kein Fenster mehr offen ist
  setTimeout(() => { if (UI.modal || !CAM.queue.length) return; const q = CAM.queue.splice(0); q.forEach((ev) => onCamEvent({ ...ev, replay: true })); }, 0);
  // Online: Korrigieren-Fenster (auch mehrere nacheinander) ganz zu -> das andere Board darf weiterspielen
  setTimeout(() => { if (!UI.modal) { onlineKorr(false); phoneKorr(false); } }, 80);
}
const CROWN = `<svg class="crown" viewBox="0 0 64 44" aria-hidden="true"><path d="M4 38 L8 12 L20 24 L32 4 L44 24 L56 12 L60 38 Z" fill="none" stroke="#ff9ad9" stroke-width="2.4" stroke-linejoin="round"/><circle cx="32" cy="4" r="3" fill="#ff9ad9"/><circle cx="8" cy="12" r="2.5" fill="#ff4fc0"/><circle cx="56" cy="12" r="2.5" fill="#ff4fc0"/><path d="M8 38 H56" stroke="#ff4fc0" stroke-width="2"/></svg>`;

function showLegModal() {
  if (!GAME) return;
  const S = gameState(); if (S.cur.winner === null) return;
  const wi = S.cur.winner, name = GAME.players[wi].name, last = S.cur.turns[S.cur.turns.length - 1];
  if (S.matchWinner !== null) return showMatchModal(S);
  saveProgress(false);
  const bg = openModal(`
    ${CROWN}
    <span class="eyebrow">Leg ${GAME.legs.length} gewonnen</span>
    <div style="display:grid;place-items:center">${pav(GAME.players[wi], "xl")}</div>
    <h2>${esc(name)}${GAME.players[wi].members ? "" : honors(GAME.players[wi].id, true)}</h2>
    <p class="muted">Checkout ${last.score} mit ${S.cur.players[wi].darts} Darts. Stand: ${GAME.players.map((p, i) => `${esc(p.name)} ${S.legsWon[i]}`).join(" · ")}</p>
    <div class="actions"><button class="btn" data-a="undo">Rückgängig</button><button class="btn gold big" data-a="next">Nächstes Leg</button></div>
    <span class="hint"><kbd>Enter</kbd> nächstes Leg · <kbd>⌫</kbd> letzten Dart zurücknehmen</span>`,
    (k) => { if (k === "Enter") nextLeg(); if (k === "Backspace") undo(); });
  UI.modal.kind = "leg";
  bg.querySelector('[data-a="undo"]').onclick = undo;
  bg.querySelector('[data-a="next"]').onclick = nextLeg;
}
function nextLeg() {
  closeModal();
  const prev = GAME.legs[GAME.legs.length - 1];
  GAME.legs.push({ starter: (prev.starter + 1) % GAME.players.length, turns: [] });
  saveCurrent(); renderGame(); zielSync();
  const st = nextThrower(GAME.legs[GAME.legs.length - 1].starter);
  Caller.call("next_leg", { p: st });
}

function gameSummary(S) {
  const rows = GAME.players.map((p, i) => {
    let s180 = 0, hf = 0, ton = 0;
    S.legInfos.forEach((li) => li.turns.forEach((t) => { if (t.pi !== i || !t.complete || t.bust) return; if (t.score === 180) s180++; else if (t.score >= 100) ton++; if (t.checkout) hf = Math.max(hf, t.score); }));
    return { name: p.name, legs: S.legsWon[i], avg: avgOf(S.tot[i]), s180, ton, hf };
  });
  return `<div class="tablewrap"><table><thead><tr><th>Spieler</th><th>Legs</th><th>Ø</th><th>100+</th><th>180</th><th>Höchstes Finish</th></tr></thead><tbody>
    ${rows.sort((a, b) => b.legs - a.legs || b.avg - a.avg).map((r) => `<tr><td class="n">${esc(r.name)}</td><td>${r.legs}</td><td>${fmt1(r.avg)}</td><td>${r.ton}</td><td>${r.s180}</td><td>${r.hf || "–"}</td></tr>`).join("")}
  </tbody></table></div>`;
}
/** Spielstand speichern, sobald ein Leg gewonnen und die Pfeile gezogen sind.
 *  Die Partie steht dann sofort in der Statistik; nach jedem Leg wird sie durch den neuen Stand ersetzt.
 *  final = Spiel entschieden: danach gilt sie als fertig gespeichert. "Rückgängig" speichert den korrigierten Stand neu. */
function saveProgress(final) {
  if (!GAME) return Promise.resolve();
  const g = GAME;
  UI.savingP = (UI.savingP || Promise.resolve()).then(async () => {
    if (final && g.saved) return;
    const payload = buildPayload(g);
    if (!payload.legs.some((l) => l.turns.length)) return;
    try {
      if (g.savedId != null) { await API.deleteGame(g.savedId).catch((e) => { if (!e.status) throw e; }); g.savedId = null; } // schon weg? egal
      const r = await API.saveGame(payload);
      g.savedId = r && r.id != null ? r.id : null;
      if (final) { g.saved = true; toast("Partie gespeichert"); }
      HIST.drop(); HIST.load(); loadHonors();
    } catch (e) {
      if (!final) return; // Zwischenstand: beim naechsten Leg oder am Ende klappt es
      if (API.mode === "server" && !e.status) { queueSave(payload); g.saved = true; toast("Server kurz weg. Die Partie wird automatisch gespeichert, sobald er wieder da ist."); }
      else toast("Speichern fehlgeschlagen: " + e.message);
    } finally { if (g === GAME) saveCurrent(); }
  });
  const mine = UI.savingP;
  mine.finally(() => { if (UI.savingP === mine) UI.savingP = null; });
  return mine;
}
const autoSaveGame = () => saveProgress(true);
function showMatchModal(S) {
  setTimeout(() => { if (UI.modal) { UI.modal.kind = "match"; pushState(); } }, 0);
  autoSaveGame();
  const name = GAME.players[S.matchWinner].name;
  const bg = openModal(`
    ${CROWN}
    <span class="eyebrow">Sieger in der Dartrunde</span>
    <div style="display:grid;place-items:center">${pav(GAME.players[S.matchWinner], "xl")}</div>
    <h2>${esc(name)}${GAME.players[S.matchWinner].members ? "" : honors(GAME.players[S.matchWinner].id, true)}</h2>
    ${gameSummary(S)}
    <div class="actions"><button class="btn" data-a="undo">Rückgängig</button><button class="btn" data-a="rematch">Revanche</button><button class="btn gold big" data-a="done">Fertig</button></div>
    <span class="hint">Die Partie ist automatisch in der Statistik. Rückgängig korrigiert sie dort mit.</span>`,
    (k) => { if (k === "Enter") finish(false); if (k === "Backspace") undo(); });
  bg.querySelector('[data-a="undo"]').onclick = undo;
  bg.querySelector('[data-a="rematch"]').onclick = () => finish(true);
  bg.querySelector('[data-a="done"]').onclick = () => finish(false);
}
async function finish(rematch) {
  await autoSaveGame(); // meist schon passiert, als das Spielende kam
  if (!GAME || !GAME.saved) return; // Speichern ging schief (Meldung kam schon)
  closeModal();
  if (rematch) {
    // Revanche: gleiche Spieler und Einstellungen, Reihenfolge neu ausgelost (nie genau wie eben)
    const old = GAME.players.map((p) => p.name).join("|");
    let ps = GAME.players.slice();
    for (let k = 0; k < 6; k++) { for (let i = ps.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ps[i], ps[j]] = [ps[j], ps[i]]; } if (ps.map((p) => p.name).join("|") !== old) break; }
    GAME = { settings: GAME.settings, players: ps, legs: [{ starter: 0, turns: [] }], started: Date.now(), saved: false, ...(GAME.online ? { online: { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) } } : {}) };
    saveCurrent(); location.hash = "#spiel"; renderGame(); API.wled("start");
    FX.banner("Revanche!", "Neu ausgelost: " + ps.map((p) => p.name).join(" · "), "", 3200);
    HIST.load(true).then(() => { renderGame(); showDuelBanner(3500); });
    Caller.call("revanche", { p: nextThrower(0) });
  } else {
    GAME = null; saveCurrent(); location.hash = "#spieler";
  }
  zielSync();
}
/** Rueckfrage beim Abbrechen, ueberall dieselbe: am TV, am Handy und am Tablet, bei 301/501 und bei Spiele & Training
 *  (Durchsicht 18.12.2026: vorher sechs Fassungen mit anderen Woertern, anderer Reihenfolge und am Handy ohne Speichern).
 *  kannSpeichern = es gibt Wuerfe, die zaehlen koennten. los(speichern) fuehrt es aus. sheet = Darstellung am Handy/Tablet. */
function abbruchFrage({ text, kannSpeichern, los, sheet }) {
  const bg = openModal(`<span class="eyebrow">Spiel abbrechen</span><h2>Wirklich abbrechen?</h2>
    <p class="muted">${text}</p>
    <div class="actions"><button class="btn danger" data-a="yes">${kannSpeichern ? "Ohne Speichern" : "Ja, abbrechen"}</button>${kannSpeichern ? `<button class="btn" data-a="save">Abbrechen und speichern</button>` : ""}<button class="btn gold" data-a="no">Weiterspielen</button></div>`,
    (k) => { if (k === "Escape") closeModal(); });
  if (sheet) bg.classList.add("sheet");
  bg.querySelector('[data-a="no"]').onclick = closeModal;
  bg.querySelector('[data-a="yes"]').onclick = () => { closeModal(); los(false); };
  const sv = bg.querySelector('[data-a="save"]');
  if (sv) sv.onclick = () => { closeModal(); los(true); };
}
/** 301/501: Text der Rueckfrage und ob es schon fertige Runden gibt (nur dann laesst sich der Abbruch speichern) */
function spielAbbruchInfo(g) {
  const thrown = buildPayload(g).legs.some((l) => l.turns.length); // mindestens eine fertige Runde
  return { kannSpeichern: thrown, text: thrown ? "Mit Speichern zählen die fertigen Runden in der Statistik (Average, Rekorde, gewonnene Legs). Den Sieg bekommt, wer die meisten Legs gewonnen hat, bei Gleichstand niemand. Ohne Speichern zählt nichts davon." : "Die Partie wird nicht gespeichert und zählt nicht in der Statistik." };
}
/** Laufende Partie beenden, am TV und auf Befehl vom Handy oder Tablet gleich. Ohne Speichern verschwindet auch der
 *  Zwischenstand wieder aus der Statistik (er wird nach jedem Leg automatisch gespeichert). */
async function spielAbbrechen(speichern) {
  if (!GAME) return;
  const end = () => { onlineAbort(GAME); GAME = null; saveCurrent(); zielSync(); location.hash = "#start"; };
  if (speichern && spielAbbruchInfo(GAME).kannSpeichern) { GAME.abortSave = true; await saveProgress(true); if (GAME && GAME.saved) end(); return; }
  if (GAME.savedId != null && !GAME.saved) API.deleteGame(GAME.savedId).then(() => { HIST.drop(); HIST.load(); }).catch(() => {});
  end();
}
function confirmAbort() { abbruchFrage({ ...spielAbbruchInfo(GAME), los: spielAbbrechen }); }

// ------------------------------------------------------------ Korrigieren
function openFixer(legIdx) {
  onlineKorr(true);
  if (!GAME) return;
  if (UI.hold) { clearTimeout(UI.holdTimer); UI.hold = null; renderGame(); }
  const n = GAME.players.length, st = GAME.settings;
  if (legIdx === undefined) legIdx = GAME.legs.length - 1;
  const info = computeLeg(GAME.legs[legIdx], n, st);
  const rows = info.turns.map((t, ti) => ({ t, ti })).reverse();
  const legTabs = GAME.legs.length > 1 ? `<div class="seg" style="align-self:center">${GAME.legs.map((_, i) => `<button type="button" data-leg="${i}" aria-pressed="${i === legIdx}">Leg ${i + 1}</button>`).join("")}</div>` : "";
  const bg = openModal(`
    <span class="eyebrow">Korrigieren</span>
    <h2>Würfe in Leg ${legIdx + 1}</h2>
    <p class="muted">Tippe einen Dart an und wähle das richtige Feld. Rest, Checkout und Statistik rechnen sich neu.</p>
    ${legTabs}
    <div class="list" style="text-align:left;max-height:50vh;overflow:auto">${rows.length ? rows.map(({ t, ti }) => `
      <div class="item"><span class="t"><b>${esc(GAME.players[t.pi].name)}</b> <span class="muted">· Runde ${t.turnNo} · Rest vorher ${t.remBefore}</span></span>
      <span class="row">${t.darts.map((d, di) => `<button class="btn" data-ed="${ti}:${di}" style="min-width:4.2rem">${label(d)}</button>`).join("")}
      <b style="min-width:3.5rem;text-align:right">${t.bust ? "Busted" : t.score}</b></span>${canInsert(t) ? `<span class="misswrap"><button type="button" class="misslink" data-ins="${ti}">Pfeil fehlt?</button></span>` : ""}</div>`).join("") : `<div class="empty">In diesem Leg wurde noch nicht geworfen.</div>`}</div>
    <div class="actions"><button class="btn gold" data-a="close">Fertig</button></div>`,
    (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
  bg.querySelector('[data-a="close"]').onclick = closeModal;
  bg.querySelectorAll("[data-leg]").forEach((b) => b.onclick = () => openFixer(+b.dataset.leg));
  bg.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => { const [ti, di] = b.dataset.ed.split(":").map(Number); editDart(legIdx, ti, di, () => openFixer(legIdx)); });
  bg.querySelectorAll("[data-ins]").forEach((b) => b.onclick = () => insertDartModal(legIdx, +b.dataset.ins, () => openFixer(legIdx)));
}

/** Fenster "Pfeil fehlt?": Stelle waehlen (Pfeil 1-3), dann Miss oder aufs Feld tippen. */
function insertDartModal(legIdx, ti, back) {
  const t = GAME.legs[legIdx].turns[ti]; if (!t) return;
  const real = realDarts(t); let pos = 0;
  const bg = openModal(`
    <span class="eyebrow">${esc(GAME.players[t.pi].name)} · Pfeil fehlt</span>
    <h2>Welcher Pfeil fehlte?</h2>
    <div class="seg" style="align-self:center" id="insPos">${Array.from({ length: real + 1 }, (_, i) => `<button type="button" data-p="${i}" aria-pressed="${i === 0}">Pfeil ${i + 1}</button>`).join("")}</div>
    <p class="muted" id="insOrder"></p>
    <div class="pad"><button class="btn big wide" data-q="miss">Miss</button></div>
    <div class="boardwrap" style="max-width:min(330px,42vh);width:100%;margin-inline:auto" id="insBoard">${boardSVG("insMarks")}</div>
    <div class="actions"><button class="btn ghost" data-a="back">Abbrechen</button></div>
    <span class="hint">Meist war es ein Miss neben der Scheibe. Sonst aufs Feld tippen.</span>`,
    (k) => {
      if (k === "Escape") return back ? back() : closeModal();
      if (k.toLowerCase() === "m") return apply({ s: 0, m: 1 });
      if (/^[1-3]$/.test(k) && +k <= real + 1) { pos = +k - 1; show(); }
    });
  const real3 = t.darts.slice(0, real);
  const show = () => {
    bg.querySelectorAll("#insPos [data-p]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.p === pos)));
    const seq = real3.map(label); seq.splice(pos, 0, "?");
    bg.querySelector("#insOrder").textContent = "Reihenfolge danach: " + seq.join(" · ");
  };
  const apply = (d) => { if (!insertDart(legIdx, ti, pos, d)) return; back ? back() : closeModal(); };
  bg.querySelectorAll("#insPos [data-p]").forEach((b) => b.onclick = () => { pos = +b.dataset.p; show(); });
  bg.querySelector('[data-q="miss"]').onclick = () => apply({ s: 0, m: 1 });
  bg.querySelector("#insBoard svg").addEventListener("click", (e) => { const el = e.target.closest("[data-s]"); if (el) apply({ s: +el.dataset.s, m: +el.dataset.m }); });
  bg.querySelector('[data-a="back"]').onclick = () => back ? back() : closeModal();
  show();
}

/** Einen Dart nachtraeglich aendern (vom Korrigier-Fenster oder vom Handy). */
function setDart(legIdx, ti, di, d) {
  const leg = GAME && GAME.legs[legIdx], t = leg && leg.turns[ti]; if (!t || !t.darts[di]) return false;
  const old = t.darts[di];
  if (d.s === 25 && d.m === 3) d.m = 2;
  if (!changeTurn(legIdx, ti, () => { t.darts[di] = { s: d.s, m: d.s === 0 ? 1 : d.m, ...(old.cam && old.ev ? { cam: true, ev: old.ev, evt: old.evt, fixed: true } : {}) }; })) return false;
  if (old.cam && old.ev && API.mode === "server") API.call("POST", "camera/correction", { ev: old.ev, from: label(old), to: label(t.darts[di] || d) }).catch(() => {});
  saveCurrent(); renderGame(); toast(`Geändert: ${label(old)} → ${label(t.darts[di] || d)}`);
  hKorrMerken(`${GAME.players[t.pi] ? GAME.players[t.pi].name + ": " : ""}${label(old)} → ${label(t.darts[di] || d)}`);
  return true;
}
/** Wie viele Pfeile einer Runde wirklich geworfen/erkannt wurden (ohne die beim Weitergehen aufgefuellten Misses). */
function realDarts(t) { return t.darts.filter((d) => !d.auto).length; }
/** Darf in diese Runde ein vergessener Pfeil nachgetragen werden? */
function canInsert(info) { return !!info && !info.checkout && realDarts(info) < 3; }
/** Einen Pfeil nachtragen, den die Kamera nicht erkannt hat: an Stelle pos einfuegen, die anderen ruecken nach rechts. */
function insertDart(legIdx, ti, pos, d) {
  const leg = GAME && GAME.legs[legIdx], t = leg && leg.turns[ti]; if (!t) return false;
  const real = realDarts(t); if (real >= 3) return false;
  pos = Math.max(0, Math.min(real, pos));
  if (d.s === 25 && d.m === 3) d.m = 2;
  const nd = { s: d.s, m: d.s === 0 ? 1 : d.m, added: true };
  const ok = changeTurn(legIdx, ti, () => {
    t.darts.splice(pos, 0, nd);
    // war die Runde schon mit Miss aufgefuellt, faellt dafuer ein aufgefuellter Miss weg
    while (t.darts.length > 3) { const k = t.darts.map((x) => !!x.auto).lastIndexOf(true); if (k < 0) break; t.darts.splice(k, 1); }
  });
  if (!ok) return false;
  saveCurrent(); renderGame(); toast(`Nachgetragen: ${label(nd)} als Pfeil ${pos + 1}`);
  hKorrMerken(`${GAME.players[t.pi] ? GAME.players[t.pi].name + ": " : ""}${label(nd)} nachgetragen`);
  return true;
}
/** Eine Runde aendern (mutate) und alles nachziehen: Leg aufraeumen, Sieger pruefen, laufende Runde/Finish anpassen. */
function changeTurn(legIdx, ti, mutate) {
  const leg = GAME.legs[legIdx];
  const n = GAME.players.length, st = GAME.settings;
  const before = JSON.stringify(GAME.legs[legIdx]);
  const wasWinner = computeLeg(leg, n, st).winner;
  mutate();
  normalizeLeg(leg, n, st);
  const isLastLeg = legIdx === GAME.legs.length - 1;
  if (!isLastLeg && computeLeg(leg, n, st).winner !== wasWinner) {
    GAME.legs[legIdx] = JSON.parse(before);
    toast("Das würde den Sieger dieses Legs ändern. Nimm dafür die späteren Legs mit Rückgängig zurück.");
    return false;
  }
  if (isLastLeg && GAME.legs.length > 0) {
    const after = computeLeg(leg, n, st);
    // Laufende Runde korrigiert, solange die Pfeile noch stecken:
    // war sie fertig (z. B. ueberworfen) und ist es jetzt nicht mehr, geht dieselbe Runde weiter.
    // Wird sie erst durch die Korrektur fertig (z. B. jetzt ueberworfen), wartet die App aufs Ziehen.
    const lastT = after.turns[after.turns.length - 1];
    if (after.winner === null && lastT && ti === after.turns.length - 1) {
      if (UI.hold && UI.hold.leg === legIdx && !lastT.complete && lastT.pi === UI.hold.pi) {
        const extra = UI.hold.extra || []; clearTimeout(UI.holdTimer); UI.hold = null;
        // Pfeile, die nach dem vermeintlichen Bust noch geworfen wurden, gehoeren zu dieser Runde
        if (extra.length) setTimeout(() => { for (const d of extra) { const S = gameState(), l = S.cur.turns[S.cur.turns.length - 1]; if (UI.hold || !l || l.complete || l.pi !== lastT.pi) break; addDart(d); } }, 50);
      }
      else if (!UI.hold && lastT.complete && camActive()) UI.hold = { pi: lastT.pi, turn: lastT, leg: legIdx };
    }
    if (after.winner === null && UI.finishPending) UI.finishPending = null; // war doch kein Finish: Runde geht normal weiter
    if (after.winner !== null && wasWinner === null && camActive()) {
      // Checkout erst durch die Korrektur, Pfeile stecken noch: wie beim erkannten Finish aufs Ziehen warten
      UI.finishPending = { leg: legIdx }; clearTimeout(UI.holdTimer); UI.hold = null;
    } else if (after.winner !== null && wasWinner === null) {
      // Checkout erst durch die Korrektur: Finish genauso feiern wie bei einem erkannten Wurf (Licht, Ton, Banner)
      setTimeout(() => {
        const S = gameState(), lt = S.cur.turns[S.cur.turns.length - 1], who = GAME.players[after.winner].name;
        const matchWin = S.matchWinner !== null, high = !!(lt && lt.score >= 100);
        if (matchWin) { Sound.fanfare(); FX.confetti(260); FX.fireworks(7); } else { Sound.checkout(); FX.confetti(high ? 220 : 140); if (high) FX.fireworks(4); }
        const wer = throwerOf(after.winner, lt) || GAME.players[after.winner];
        celebrate(matchWin ? "matchwin" : high ? "highfinish" : "checkout", high ? String(lt.score) : "Game Shot", high ? "High Finish · " + who : who + " checkt " + (lt ? lt.score : ""), "dim", 2300, () => { showLegModal(); if (!matchWin) legAutoNext(); },
          lt ? { score: lt.score, who: wer, legLine: "holt das Leg", stats: finStats(S, after.winner) } : undefined);
      }, 300);
    }
  }
  return true;
}
function editDart(legIdx, ti, di, back) {
  onlineKorr(true);
  const leg = GAME.legs[legIdx], t = leg.turns[ti]; if (!t || !t.darts[di]) return;
  const old = t.darts[di];
  const bg = openModal(`
    <span class="eyebrow">${esc(GAME.players[t.pi].name)} · Dart ${di + 1}</span>
    <h2>${label(old)} ändern in …</h2>
    ${proofHTML(old, di)}
    ${doubtAlt(old) ? `<div class="pad"><button class="btn big wide maybe" data-alt="1">Vielleicht ${label(doubtAlt(old))}?</button></div>` : ""}
    <div class="boardwrap" style="max-width:min(360px,48vh);width:100%;margin-inline:auto" id="edBoard">${boardSVG("edMarks")}</div>
    <div class="pad"><button class="btn big wide" data-q="miss">Miss</button></div>
    <div class="actions"><button class="btn ghost" data-a="back">Abbrechen</button></div>
    <span class="hint" id="edKbd">Auf das Feld tippen oder tippen: T20, D16, 7, B = 25, DB = Bull, M = Miss</span>`,
    (k) => {
      if (k === "Escape") return back ? back() : closeModal();
      // Tastatur: T/D/S + Zahl, B = 25, DB = Bull, M oder 0 = Miss
      const key = k.toLowerCase(), b = edBuf;
      if (key === "t" || key === "d" || key === "s") { b.m = key === "t" ? 3 : key === "d" ? 2 : 1; b.n = ""; }
      else if (key === "m" || (key === "0" && !b.n)) return apply({ s: 0, m: 1 });
      else if (key === "b") return apply({ s: 25, m: b.m === 2 ? 2 : 1 });
      else if (/^[0-9]$/.test(key)) {
        b.n += key; const v = +b.n;
        if (b.n.length === 2 || v > 2) { if (v >= 1 && v <= 20) return apply({ s: v, m: b.m }); b.n = ""; }
      } else if (key === "enter" && b.n) { const v = +b.n; if (v >= 1 && v <= 20) return apply({ s: v, m: b.m }); }
      else return;
      const el = bg.querySelector("#edKbd"); if (el) el.textContent = "Eingabe: " + (b.m === 3 ? "T" : b.m === 2 ? "D" : "") + b.n + " …";
    });
  const edBuf = { m: 1, n: "" };
  const apply = (d) => {
    if (!setDart(legIdx, ti, di, d)) return;
    back ? back() : closeModal();
  };
  proofWire(bg, () => spitzeModal(old, { title: `${GAME.players[t.pi].name} · Dart ${di + 1}`, back: () => editDart(legIdx, ti, di, back),
    pick: (d) => { if (label(d) === label(old)) { toast("Stimmt, bleibt " + label(old)); return back ? back() : closeModal(); } apply(d); } }));
  bg.querySelector("#edBoard svg").addEventListener("click", (e) => { const el = e.target.closest("[data-s]"); if (el) apply({ s: +el.dataset.s, m: +el.dataset.m }); });
  { const ab = bg.querySelector("[data-alt]"); if (ab) ab.onclick = () => { const a = doubtAlt(old); apply({ s: a.s, m: a.m }); }; }
  bg.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => { const q = b.dataset.q; apply(q === "miss" ? { s: 0, m: 1 } : q === "25" ? { s: 25, m: 1 } : { s: 25, m: 2 }); });
  bg.querySelector('[data-a="back"]').onclick = () => back ? back() : closeModal();
}

// ------------------------------------------------------------ Tastatur (Rii-Fernbedienung)
addEventListener("keydown", (e) => {
  if (e.target.matches("input, textarea, select")) return;
  if (UI.showtime) { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); Caller.stop(); FX.endShowtime(); } return; }
  if (UI.modal) {
    if (UI.modal.onKey && (["Enter", "Backspace", "Escape"].includes(e.key) || (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey))) { e.preventDefault(); UI.modal.onKey(e.key); }
    return;
  }
  if ((location.hash || "") === "#ringlicht" && UI.rl) { if (rlKey(e)) e.preventDefault(); return; }
  if (e.key === "Enter" && ["", "#start"].includes(location.hash || "") && !isPhone()) { const g = $("#go"); if (g && !g.disabled) { e.preventDefault(); g.click(); } return; }
  if (e.key === "Enter" && /^#spiele/.test(location.hash || "") && !isPhone()) { const g = $("#xGo"); if (g && !g.disabled) { e.preventDefault(); g.click(); } return; }
  if ((location.hash || "") === "#xspiel" && XG) { if (xKey(e)) e.preventDefault(); return; }
  if ((location.hash || "") !== "#spiel" || !GAME) return;
  const k = e.key.toLowerCase(), b = UI.buf;
  const commit = (s, m) => { UI.buf = { m: 1, digits: "" }; addDart({ s, m: s === 0 ? 1 : m }); };
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (k === "k") { openFixer(); }
  else if (k === "a") { takeAlt(); }
  else if (k === "r") { camReset(); }
  else if (k === "c") { openCamModal(); }
  else if (k === "t") { b.m = 3; renderBuffer(); }
  else if (k === "d") { b.m = 2; renderBuffer(); }
  else if (k === "s") { b.m = 1; renderBuffer(); }
  else if (k === "b") commit(25, b.m >= 2 ? 2 : 1);
  else if (k === "m" || (k === "0" && !b.digits)) commit(0, 1);
  else if (/^[0-9]$/.test(k)) {
    const d = b.digits + k;
    if (d === "1" || d === "2") { b.digits = d; renderBuffer(); }
    else if (+d >= 1 && +d <= 20) commit(+d, b.m);
    else if (d === "25") commit(25, b.m >= 2 ? 2 : 1);
    else { UI.buf = { m: 1, digits: "" }; renderBuffer(); toast("Kein gültiges Feld"); }
  }
  else if (k === "enter") { e.preventDefault(); if (b.digits) commit(+b.digits, b.m); else if (b.m !== 1) { UI.buf = { m: 1, digits: "" }; renderBuffer(); } else endTurn(); }
  else if (k === "backspace") { e.preventDefault(); if (b.digits || b.m !== 1) { UI.buf = { m: 1, digits: "" }; renderBuffer(); } else undo(); }
  else if (k === "escape") { UI.buf = { m: 1, digits: "" }; renderBuffer(); }
  else return;
  e.preventDefault();
});

