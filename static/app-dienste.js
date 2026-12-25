"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Ruhemodus, Neustart, Dartsets, Startcheck, Feierabend, Speicherplatz, Update, Lerndaten, fremde Daten
// ------------------------------------------------------------ Ruhemodus: nach X Minuten ohne Wurf Diashow mit Highlights, LED-Band gedimmt
const RUHE = { last: Date.now(), timer: null, slides: [], i: 0 };
function activity() { RUHE.last = Date.now(); if (UI.ruhe) ruheOff(); }
async function ruheOn() {
  if (UI.ruhe || isPhone()) return;
  let list = [];
  try { list = await API.highlights(); } catch (e) { /* egal */ }
  await HIST.load();   // fuer die Abendgrenze (Mitternacht, ausser es wird noch gespielt)
  const tonight = eveningKey(Date.now() / 1000);
  const fresh = list.filter((h) => eveningKey(h.created) === tonight);
  list = (fresh.length >= 3 ? fresh : list).slice(0, 40);
  // gemischt, aber die von heute zuerst
  list.sort(() => Math.random() - .5); list.sort((a, b) => (eveningKey(b.created) === tonight) - (eveningKey(a.created) === tonight));
  const el = document.createElement("div"); el.className = "ruhe"; el.setAttribute("role", "status");
  const date = (h) => new Date(h.created * 1000).toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit" });
  const slides = list.map((h) => `<div class="slide"><img src="${esc(API.highlightUrl(h))}" alt=""><div class="cap"><b>${h.kind === "180" ? "180" : "Finish " + h.score} · ${esc(h.name || "")}</b><span>${eveningKey(h.created) === tonight ? "Heute" : esc(date(h))}${h.darts && h.darts.length ? " · " + esc(h.darts.join(" ")) : ""}</span></div></div>`);
  if (!slides.length) slides.push(`<div class="slide"><div class="stack" style="align-items:center;gap:10px"><div style="font-size:clamp(4rem,14vh,9rem)">🐷</div><b style="font-family:var(--font-display);font-size:clamp(2rem,6vh,4rem)">Dartrunde</b><span class="muted">Die erste 180 des Abends landet hier.</span></div></div>`);
  el.innerHTML = `<div class="corner"><span class="eyebrow">🐷 Dartrunde${GAME ? " · Spiel pausiert" : ""}</span><span class="clock"></span></div>${slides.join("")}<div class="wake">Werfen, Taste drücken oder aufs Handy tippen zum Aufwecken</div>`;
  document.body.appendChild(el); UI.ruhe = el;
  const tick = () => { const c = el.querySelector(".clock"); if (c) c.textContent = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }); };
  const all = el.querySelectorAll(".slide"); RUHE.i = 0; all[0].classList.add("on"); tick();
  clearInterval(RUHE.timer);
  RUHE.timer = setInterval(() => { tick(); if (all.length < 2) return; all[RUHE.i].classList.remove("on"); RUHE.i = (RUHE.i + 1) % all.length; all[RUHE.i].classList.add("on"); }, 9000);
  if (API.mode === "server") API.call("POST", "ruhe", { on: true }).catch(() => {});
  pushState();
}
function ruheOff() {
  if (!UI.ruhe) return;
  clearInterval(RUHE.timer); UI.ruhe.remove(); UI.ruhe = null; RUHE.last = Date.now();
  if (API.mode === "server") API.call("POST", "ruhe", { on: false }).catch(() => {});
  pushState();
}
// Jede Taste, jeder Klick weckt auf; die Taste selbst loest dann nichts weiter aus
addEventListener("keydown", (e) => { if (UI.ruhe) { e.preventDefault(); e.stopImmediatePropagation(); activity(); } else RUHE.last = Date.now(); }, true);
addEventListener("pointerdown", (e) => { if (UI.ruhe) { e.preventDefault(); e.stopImmediatePropagation(); activity(); } else RUHE.last = Date.now(); }, true);

// ------------------------------------------------------------ Nach Absturz oder Neustart: laufendes Spiel fortsetzen
async function resumeOffer() {
  if (API.mode !== "server" || isPhone()) return false;
  if (!GAME) {
    try {
      const r = await API.call("GET", "current");
      if (r && r.game && !r.game.saved && Date.now() / 1000 - r.t < 12 * 3600) { GAME = r.game; store("dartrunde.current", GAME); }
    } catch (e) { /* egal */ }
  }
  if (!GAME || GAME.saved || !GAME.legs.some((l) => l.turns.length)) return false;
  const S = gameState(), cur = S.cur, last = cur.turns[cur.turns.length - 1];
  const mid = last && !last.complete && last.darts.length ? last : null;
  const next = cur.winner === null ? nextThrower(cur.cur) : null;
  const bg = openModal(`<span class="eyebrow">Weiter geht's</span><h2>Spiel fortsetzen?</h2>
    <p class="muted">Leg ${GAME.legs.length} · ${GAME.players.map((p, i) => `${esc(p.name)} <b>${cur.players[i].rem}</b>${S.legsWon[i] ? ` (${S.legsWon[i]} ${S.legsWon[i] === 1 ? "Leg" : "Legs"})` : ""}`).join(" · ")}</p>
    ${next ? `<p><b>${esc(next.name)}</b> ist dran${mid ? `, hat schon ${mid.darts.map(label).join(" ")} geworfen und wirft weiter` : ""}.</p>` : ""}
    <p class="hint">Steckende Pfeile bitte erst ziehen. Die Kamera merkt sich dann das leere Board.</p>
    <div class="actions"><button class="btn gold big" data-a="go">Board ist leer, weiter</button><button class="btn ghost" data-a="drop">Spiel verwerfen</button></div>
    <span class="hint"><kbd>Enter</kbd> weiter</span>`, (k) => { if (k === "Enter") go(); });
  const go = () => { closeModal(); camReset(true); location.hash = "#spiel"; renderGame(); if (next) Caller.call("resume", { p: next }); else showLegModal(); };
  bg.querySelector('[data-a="go"]').onclick = go;
  bg.querySelector('[data-a="drop"]').onclick = () => {
    if (!confirm("Spiel wirklich verwerfen? Es wird nicht gespeichert.")) return;
    closeModal();
    // wie "Ohne Speichern" beim Abbrechen: der Zwischenstand (nach jedem Leg gespeichert) zaehlt dann auch nicht
    if (GAME.savedId != null && !GAME.saved) API.deleteGame(GAME.savedId).then(() => { HIST.drop(); HIST.load(); }).catch(() => {});
    GAME = null; saveCurrent(); route();
  };
  return true;
}

// ------------------------------------------------------------ Dartsets: wer wirft mit welchen Pfeilen (Hilfe fuer die Kamera)
// ---------- Spitzname (Caller)
function nickOf(pid) { return pid == null ? "" : String((SETTINGS.player_nicks || {})[pid] || "").trim(); }
async function savePlayerPatch(key, pid, val) {
  const fresh = { ...DEFAULT_SETTINGS, ...(await API.settings()) };
  const map = { ...(fresh[key] || {}) };
  if (val) map[pid] = val; else delete map[pid];
  SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ [key]: map })) };
  if (key === "player_nicks") Caller.prewarm(); // neuen Spitznamen gleich als Datei erzeugen
}
function colorBox(pid, box) {
  if (!box) return;
  const nick = nickOf(pid);
  box.innerHTML = `<h2 class="h3">Spitzname</h2>
    <div class="field"><label for="nickIn">Spitzname für den Ansager (leer = richtiger Name)</label>
      <div class="row"><input type="text" id="nickIn" maxlength="30" value="${esc(nick)}" placeholder="z. B. Der Eber"><button class="btn ghost" id="nickTry">Anhören</button></div></div>`;
  const inp = box.querySelector("#nickIn");
  inp.onchange = async () => {
    const v = inp.value.trim().slice(0, 30);
    try { await savePlayerPatch("player_nicks", pid, v); toast(v ? `Der Ansager sagt jetzt „${v}“` : "Der Ansager sagt wieder den Namen"); } catch (e) { toast("Speichern hat nicht geklappt"); }
  };
  { const g = (SETTINGS.player_gender || {})[pid] || guessGender((PLAYERS[pid] || {}).name);
    box.insertAdjacentHTML("beforeend", `<div class="field"><label>Mann oder Frau (welches Sieg-Video läuft)</label><div class="chips" id="pgChips">${[["m", "Mann"], ["w", "Frau"]].map(([v, t]) => `<button class="chip" data-g="${v}" aria-pressed="${g === v}">${t}</button>`).join("")}</div></div>`);
    box.querySelectorAll("[data-g]").forEach((b) => b.onclick = async () => {
      try { await savePlayerPatch("player_gender", pid, b.dataset.g); box.querySelectorAll("[data-g]").forEach((x) => x.setAttribute("aria-pressed", x === b)); toast("Gespeichert"); } catch (e) { toast("Speichern hat nicht geklappt"); }
    });
    const pv = (SETTINGS.player_voice || {})[pid] || "";
    box.insertAdjacentHTML("beforeend", `<div class="field"><label>Wer sagt dich an?</label><div class="chips" id="pvChips">${[["", "Automatisch (Gegengeschlecht)"], ["w", "Frauenstimme"], ["m", "Männerstimme"]].map(([v, t]) => `<button class="chip" data-pv="${v}" aria-pressed="${pv === v}">${t}</button>`).join("")}</div></div>`);
    box.querySelectorAll("[data-pv]").forEach((b) => b.onclick = async () => {
      try { await savePlayerPatch("player_voice", pid, b.dataset.pv); box.querySelectorAll("[data-pv]").forEach((x) => x.setAttribute("aria-pressed", x === b)); toast("Gespeichert"); } catch (e) { toast("Speichern hat nicht geklappt"); }
    }); }
  box.querySelector("#nickTry").onclick = () => { const v = inp.value.trim() || (PLAYERS[pid] || {}).name || ""; Caller.stop(); Caller.speak(Caller.lines("need", { p: { name: v }, n: 40 })); };
}
/** Matchdart: steht der Werfer jetzt auf einem Finish (und gewinnt damit je nach Einstellung die Partie)? */
const MATCHDART_UNDER = 30;
function matchdartFor(S, pi, rem, dartsLeft, opened) {
  const mode = SETTINGS.matchdart_mode || "matchdart";
  // Erst ab weniger als 30 Rest pulsieren, vorher ist es zu frueh
  if (mode === "aus" || !opened || rem >= MATCHDART_UNDER || !checkoutWay(rem, dartsLeft, S.st.outMode)) return false;
  return mode === "finish" || S.legsWon[pi] >= S.st.legsToWin - 1;
}
function matchdartTV(on) {
  if (isPhone()) on = false;
  if (!SETTINGS.effects_enabled && !SETTINGS.sound_enabled) on = false;
  if (on === !!UI.md) return;
  UI.md = on;
  let g = $(".mdglow"); if (!g) { g = document.createElement("div"); g.className = "mdglow"; document.body.appendChild(g); }
  document.body.classList.toggle("matchdart", on && SETTINGS.effects_enabled);
  clearInterval(UI.mdTimer);
  if (on) { Sound.heart(); UI.mdTimer = setInterval(() => Sound.heart(), 1100); }
}
function playerSet(pid) { return ((SETTINGS.player_dartsets || {})[pid]) || "gemischt"; }
/** Statistik je Set in "Meine Pfeile": Alle Boards (Konto), je Board, oder nur dieses Board (ohne Konto). */
async function dsStatistik(pid, box) {
  const lokal = await API.call("GET", `players/${pid}/sets`).catch(() => []);
  const hier = (Array.isArray(lokal) ? lokal : []).map((o) => ({ ...o, doppelquote: o.dbl_versuche ? o.doppelquote : null }));
  let g = null;
  try { g = await API.call("GET", "konten/gesamt/" + pid); } catch (e) { g = null; }   // ohne Konto: ok = false
  const gesamt = g && g.ok && Array.isArray(g.sets) ? g.sets.filter((o) => o.darts) : null;
  const boards = gesamt ? [...new Set(gesamt.flatMap((o) => (o.boards || []).map((b) => b.board)))] : [];
  const sichten = gesamt ? [["alle", "Alle Boards"], ...(boards.length > 1 ? boards.map((b) => ["b:" + b, b]) : [])] : [["hier", "Dieses Board"]];
  const zeilen = (wahl) => wahl === "hier" ? hier : wahl === "alle" ? gesamt
    : gesamt.map((o) => (o.boards || []).find((b) => "b:" + b.board === wahl)).filter(Boolean);
  let kwahl = [], kzeit = "3m";
  const kurve = (wahl) => wahl === "hier" ? "" : setKurveSVG(zeilen(wahl), kwahl, kzeit);
  const z = (x) => String(x).replace(".", ",");
  const zeichnen = (wahl) => {
    const el = box.querySelector("#dsStat"); if (!el) return;
    const st = zeilen(wahl);
    if (!st.length && sichten.length === 1) { el.innerHTML = ""; return; }
    const best = st.length > 1 ? st.filter((o) => (o.pdarts != null ? o.pdarts : o.darts) >= 30).reduce((b, o) => (!b || o.average > b.average ? o : b), null) : null;
    const zq = st.some((o) => o.zielquote != null);   // Zielwurf-Training: Spalte nur, wenn es Daten gibt
    el.innerHTML = `<h3 class="h3" style="margin:6px 0 10px">Statistik je Set</h3>
      ${sichten.length > 1 ? `<label class="auswahl">Boards <select data-dsw-wahl>${sichten.map(([k, l]) => `<option value="${esc(k)}"${k === wahl ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label>` : ""}
      ${st.length ? `<div class="tablewrap"><table class="dsstat"><thead><tr><th scope="col">Set</th><th scope="col">Spiele</th><th scope="col">Darts</th><th scope="col">Average</th><th scope="col">Doppelquote</th>${zq ? `<th scope="col">Zielquote</th>` : ""}<th scope="col">180</th><th scope="col">140+</th><th scope="col">Höchste</th><th scope="col">Höchstes Finish</th></tr></thead>
      <tbody>${st.map((o) => `<tr${best && best.set === o.set ? ' class="best"' : ""}><th scope="row">${esc(o.set)}${best && best.set === o.set ? ' <span class="pill">bester Average</span>' : ""}</th><td>${o.spiele}</td><td>${o.darts}</td><td>${o.average ? z(Number(o.average).toFixed(2)) : "–"}</td><td>${o.doppelquote != null ? z(o.doppelquote) + " %" : "–"}</td>${zq ? `<td>${o.zielquote != null ? z(o.zielquote) + " %" : "–"}</td>` : ""}<td>${o.s180}</td><td>${o.s140}</td><td>${o.hoechste || "–"}</td><td>${o.bester_finish || "–"}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Hier noch keine Würfe mit einem Set.</div>`}
      ${kurve(wahl) ? `<h3 class="h3" style="margin:14px 0 10px">Lernkurve</h3>${kurve(wahl)}` : ""}
      <span class="hint">${wahl === "hier" ? "Nur Spiele an diesem Board." : wahl === "alle" ? "Alle Boards, an denen du mit Konto spielst. Neue Spiele kommen nach wenigen Minuten dazu." : `Nur Spiele am Board „${esc(wahl.slice(2))}“.`} „Bester Average“ erst ab 30 Darts je Set.</span>`;
    const bw = el.querySelector("[data-dsw-wahl]");
    if (bw) bw.onchange = () => { zeichnen(bw.value); const neu = el.querySelector("[data-dsw-wahl]"); if (neu) neu.focus(); };
    el.querySelectorAll("[data-kurve]").forEach((b) => b.onclick = () => {
      kwahl = kurvenWahlNeu(kwahl, b.dataset.kurve, zeilen(wahl)); zeichnen(wahl);
      const neu = el.querySelector(`[data-kurve="${CSS.escape(b.dataset.kurve)}"]`); if (neu) neu.focus();
    });
    const zw = el.querySelector("[data-kzeit-wahl]");
    if (zw) zw.onchange = () => { kzeit = zw.value; zeichnen(wahl); const neu = el.querySelector("[data-kzeit-wahl]"); if (neu) neu.focus(); };
  };
  zeichnen(sichten[0][0]);
}
/** Die Sets eines Spielers (Meine Pfeile). Noch keine eigene Liste: sein aktuelles Set und die, mit denen er schon geworfen hat. */
function meineSets(pid) {
  const alle = SETTINGS.dartsets || [], eigen = (SETTINGS.player_set_listen || {})[pid];
  if (Array.isArray(eigen)) return eigen.filter((n) => alle.includes(n));
  const cur = playerSet(pid);
  return alle.filter((n) => n === cur || ((pfOf(n) || {}).players || []).map(String).includes(String(pid)));
}
/** Daten der Pfeile eines Sets (fuer alle Spieler gleich, das Set ist ja dasselbe). */
const DS_FELDER = [
  ["gewicht", "Gewicht (g)", "z. B. 22", "number"], ["marke", "Hersteller und Modell", "z. B. Target Phil Taylor Power 9Five", "text"],
  ["material", "Material", "z. B. 90 % Tungsten", "text"], ["form", "Barrel-Form und Grip", "z. B. gerade, Ringgrip", "text"],
  ["schaft", "Schaft", "z. B. kurz, Nylon", "text"], ["flight", "Flight", "z. B. Standard, Slim, Kite", "text"], ["notiz", "Notiz", "z. B. neue Spitzen am 20.11.", "text"]];
const dsInfo = (pid, n) => ((SETTINGS.player_set_daten || {})[pid] || {})[n] || {};
/** Wem gehoert ein Set (Spieler, in deren "Meine Pfeile" es steht)? */
const dsBesitzer = (n, ausser) => Object.keys(PLAYERS).filter((p) => String(p) !== String(ausser) && meineSets(p).includes(n));
const dsKurz = (pid, n) => { const i = dsInfo(pid, n); return [i.gewicht ? `${String(i.gewicht).replace(".", ",")} g` : "", i.marke || ""].filter(Boolean).join(" · "); };
/** Bis zu 3 Bilder je Set: die Kameras mit den meisten gelernten Wuerfen (alte, abgebaute Kameras fallen raus). */
const pfCams = (s) => Object.keys(s.cams).sort((a, b) => (s.cams[b].n || 0) - (s.cams[a].n || 0)).slice(0, 3)
  .sort((a, b) => (a === String(s.best) ? -1 : b === String(s.best) ? 1 : +a - +b));
async function dartsetBox(pid, box) {
  if (!box) return;
  if (API.mode === "server") await pfLoad(true);
  const cur = playerSet(pid), sets = meineSets(pid), andere = (SETTINGS.dartsets || []).filter((n) => !sets.includes(n));
  // Karte je Set: gelerntes Bild (aus allen Kameras), Stand des Lernens
  const card = (n) => {
    const s = pfOf(n), on = cur === n;
    let pic = `<div class="imgs empty" aria-hidden="true">🎯</div>`, st = API.mode === "server" ? "noch nicht gelernt" : "";
    if (s && s.n) {
      pic = `<div class="imgs${s.ready ? "" : " learning"}">${pfCams(s).map((c) => `<img src="${pfImg(s, c)}" alt="" loading="lazy">`).join("")}</div>`;
      st = s.ready ? `gelernt aus ${s.n} Würfen` : `wird gelernt · ${s.n} von ${s.need} Würfen`;
    }
    return `<div class="dscard${on ? " on" : ""}">
      <button class="dspick" type="button" data-set="${esc(n)}" aria-pressed="${on}">${pic}<b><span class="em" aria-hidden="true">🎯</span>${esc(n)}</b>${dsKurz(pid, n) ? `<span class="dskurz">${esc(dsKurz(pid, n))}</span>` : ""}
        ${s && s.n && !s.ready ? `<span class="dsbar"><i style="width:${Math.round(100 * s.n / s.need)}%"></i></span>` : ""}
        <span class="hint">${st}${on ? (st ? " · " : "") + "gerade benutzt" : ""}</span></button>
      <div class="row" style="gap:6px;justify-content:center;flex-wrap:wrap"><button class="btn ghost small" type="button" data-daten="${esc(n)}">Daten</button><button class="btn ghost small" type="button" data-rename="${esc(n)}">Umbenennen</button>${s && s.n ? `<button class="btn ghost small" type="button" data-relearn="${esc(n)}">Neu lernen</button>` : ""}<button class="btn ghost small" type="button" data-weg="${esc(n)}">Entfernen</button></div>
    </div>`;
  };
  box.innerHTML = `<h2 class="h3">Meine Pfeile</h2>
    <div class="dsgrid">${sets.map(card).join("")}
      <div class="dscard${cur === "gemischt" ? " on" : ""}"><button class="dspick" type="button" data-set="gemischt" aria-pressed="${cur === "gemischt"}"><div class="imgs empty" aria-hidden="true">🔀</div><b>Gemischt / wechselnd</b><span class="hint">ohne Vorgabe</span></button></div>
    </div>
    <div class="row" style="gap:14px;flex-wrap:wrap;align-items:center"><button class="btn" type="button" id="dsNew">＋ Set hinzufügen</button>${API.mode === "server" ? `<label style="display:inline-flex;gap:8px;align-items:center"><input type="checkbox" id="dsAuto" ${SETTINGS.pfeile_auto ? "checked" : ""}>Sets automatisch erkennen, wechseln und neue anlegen</label>` : ""}</div>
    <div id="dsStat"></div>
    <span class="hint">Die Kamera weiß dann, welche Pfeile gerade fliegen. Bei „Gemischt“ sucht sie ohne Vorgabe wie bisher.${API.mode === "server" ? " Mit jedem Wurf lernt sie, wie dein Set aussieht, aus allen Kameras. Das Bild erscheint in der Ansicht „Kamera“ auf dem Board. Mit der Automatik merkt sie selbst, wenn du andere Pfeile wirfst: Nach 6 gleichen Würfen (zwei Runden) wechselt sie zu dem Set, das eindeutig passt, oder legt ein neues an. Sehen zwei Sets fast gleich aus, ändert sie nichts. Spielen zwei mit denselben Pfeilen, teilen sie sich das Set. Im Spiel gibt es dazu keine Meldungen." : ""}</span>`;
  box.querySelectorAll("[data-rename]").forEach((b) => b.onclick = () => {
    const old = b.dataset.rename;
    if (API.mode !== "server") return toast("Umbenennen geht nur mit dem Dart-Server.");
    const bg = openModal(`<span class="eyebrow">Meine Pfeile</span><h2>Set umbenennen</h2>
      <div class="field"><label for="dsRen">Neuer Name für „${esc(old)}“</label><input type="text" id="dsRen" maxlength="30" value="${esc(old)}" autocomplete="off"></div>
      <div class="actions"><button class="btn gold" data-a="ok">Speichern</button><button class="btn ghost" data-a="no">Abbrechen</button></div>`,
      (k) => { if (k === "Escape") closeModal(); });
    const inp = bg.querySelector("#dsRen");
    const ok = async () => {
      const n = inp.value.trim().slice(0, 30); if (!n) return inp.focus();
      if (n === old) return closeModal();
      try {
        await API.call("POST", `camera/pfeile/${encodeURIComponent(pfKey(old))}/umbenennen`, { name: n });
        closeModal(); SETTINGS = { ...SETTINGS, ...(await API.settings()) }; toast(`Umbenannt in „${n}“`); dartsetBox(pid, box);
      } catch (e) { toast(e.message || "Hat nicht geklappt"); }
    };
    bg.querySelector('[data-a="ok"]').onclick = ok;
    bg.querySelector('[data-a="no"]').onclick = () => closeModal();
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } });
    setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 50);
  });
  { const a = box.querySelector("#dsAuto"); if (a) a.onchange = async () => {
    try { SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ pfeile_auto: a.checked })) }; toast(a.checked ? "Die Kamera erkennt die Sets jetzt selbst" : "Sets nur noch von Hand"); } catch (e) { toast("Speichern hat nicht geklappt"); }
  }; }
  box.querySelectorAll("[data-relearn]").forEach((b) => b.onclick = async () => {
    const n = b.dataset.relearn;
    const bg = openModal(`<span class="eyebrow">Meine Pfeile</span><h2>„${esc(n)}“ neu lernen?</h2>
      <p class="hint" style="margin:0">Das gelernte Aussehen wird gelöscht und mit den nächsten Würfen neu gelernt.</p>
      <div class="actions"><button class="btn gold" data-a="ok">Neu lernen</button><button class="btn ghost" data-a="no">Abbrechen</button></div>`,
      (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = () => closeModal();
    bg.querySelector('[data-a="ok"]').onclick = async () => {
      closeModal();
      try { await API.call("DELETE", "camera/pfeile/" + encodeURIComponent(pfKey(n))); toast(`„${n}“ wird neu gelernt`); dartsetBox(pid, box); } catch (e) { toast("Hat nicht geklappt"); }
    };
  });
  /** Auswahl speichern. liste: neue eigene Liste (beim Hinzufuegen und Entfernen), sonst bleibt sie. */
  const save = async (name, newSet, liste, daten) => {
    try {
      const fresh = { ...DEFAULT_SETTINGS, ...(await API.settings()) };
      const map = { ...(fresh.player_dartsets || {}), [pid]: name };
      const patch = { player_dartsets: map, player_set_listen: { ...(fresh.player_set_listen || {}), [pid]: liste || sets } };
      if (daten) { const alle = { ...(fresh.player_set_daten || {}) }; alle[pid] = { ...(alle[pid] || {}), [name]: { ...daten } }; patch.player_set_daten = alle; }
      if (newSet && !(fresh.dartsets || []).includes(newSet)) patch.dartsets = [...(fresh.dartsets || []), newSet];
      SETTINGS = { ...SETTINGS, ...(await API.saveSettings(patch)) };
      toast(name === "gemischt" ? "Gemischt: die Kamera sucht ohne Vorgabe" : `Gespeichert: ${name}`);
      dartsetBox(pid, box);
    } catch (e) { toast("Speichern hat nicht geklappt"); }
  };
  box.querySelectorAll(".dsgrid [data-set]").forEach((b) => b.onclick = () => save(b.dataset.set));
  // Daten der Pfeile eintragen
  box.querySelectorAll("[data-daten]").forEach((b) => b.onclick = () => {
    const n = b.dataset.daten, i = dsInfo(pid, n);
    const bg = openModal(`<span class="eyebrow">Meine Pfeile</span><h2>Daten zu „${esc(n)}“</h2>
      <div class="dsfelder">${DS_FELDER.map(([k, l, ph, typ]) => `<div class="field"><label for="dsf-${k}">${l}</label><input id="dsf-${k}" data-f="${k}" type="${typ}" ${typ === "number" ? 'inputmode="decimal" min="10" max="50" step="0.5"' : 'maxlength="60"'} value="${esc(i[k] == null ? "" : String(i[k]))}" placeholder="${esc(ph)}" autocomplete="off"></div>`).join("")}</div>
      <span class="hint">Nur für deine Pfeile. Andere Spieler haben ihre eigenen Sets und Daten.</span>
      <div class="actions"><button class="btn gold" data-a="ok">Speichern</button><button class="btn ghost" data-a="no">Abbrechen</button></div>`,
      (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = () => closeModal();
    bg.querySelector('[data-a="ok"]').onclick = async () => {
      const neu = {};
      bg.querySelectorAll("[data-f]").forEach((x) => { const w = x.value.trim(); if (w) neu[x.dataset.f] = x.type === "number" ? Math.round(+w.replace(",", ".") * 10) / 10 : w.slice(0, 60); });
      try {
        const fresh = { ...DEFAULT_SETTINGS, ...(await API.settings()) }, alle = { ...(fresh.player_set_daten || {}) }, meine = { ...(alle[pid] || {}) };
        if (Object.keys(neu).length) meine[n] = neu; else delete meine[n];
        alle[pid] = meine;
        SETTINGS = { ...SETTINGS, ...(await API.saveSettings({ player_set_daten: alle })) };
        closeModal(); toast("Gespeichert"); dartsetBox(pid, box);
      } catch (e) { toast("Speichern hat nicht geklappt"); }
    };
  });
  // Statistik je Set: mit Konto ueber alle Boards (vom Dartrunde-Server), umschaltbar je Board; sonst nur dieses Board
  if (API.mode === "server") dsStatistik(pid, box);
  // Entfernen: nur aus den eigenen Sets, das Set (und was gelernt ist) bleibt fuer die anderen
  box.querySelectorAll("[data-weg]").forEach((b) => b.onclick = () => {
    const n = b.dataset.weg;
    const bg = openModal(`<span class="eyebrow">Meine Pfeile</span><h2>„${esc(n)}“ entfernen?</h2>
      <p class="hint" style="margin:0">Das Set verschwindet nur aus deinen Pfeilen. Was die Kamera gelernt hat, bleibt. Über „Set hinzufügen“ holst du es wieder.</p>
      <div class="actions"><button class="btn gold" data-a="ok">Entfernen</button><button class="btn ghost" data-a="no">Abbrechen</button></div>`,
      (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = () => closeModal();
    bg.querySelector('[data-a="ok"]').onclick = () => { closeModal(); save(cur === n ? "gemischt" : cur, null, sets.filter((x) => x !== n)); };
  });
  // Eigenes Fenster statt prompt(): im Browser-Fenster funktioniert die Bildschirmtastatur nicht
  // Set hinzufuegen: eins der vorhandenen Sets waehlen oder ein neues anlegen
  box.querySelector("#dsNew").onclick = () => {
    const klein = (n) => { const s = pfOf(n); return s && s.n ? `<img src="${pfImg(s)}" alt="" loading="lazy">` : `<span class="em" aria-hidden="true">🎯</span>`; };
    const von = (n) => dsBesitzer(n, pid).map((p) => (PLAYERS[p] || {}).name).filter(Boolean);
    const bg = openModal(`<span class="eyebrow">Meine Pfeile</span><h2>Set hinzufügen</h2>
      ${andere.length ? `<p class="hint" style="margin:0">Vorhandenes Set antippen. Gehört es schon jemandem, bekommst du ein eigenes Set mit seinen Daten als Vorlage.</p><div class="dsadd">${andere.map((n) => `<button class="dspick" type="button" data-set="${esc(n)}">${klein(n)}<b>${esc(n)}</b>${von(n).length ? `<span class="dskurz">von ${esc(von(n).join(", "))}</span>` : ""}</button>`).join("")}</div>` : ""}
      <div class="field"><label for="dsName">${andere.length ? "Oder neues Set anlegen" : "Name des neuen Sets"}</label><input type="text" id="dsName" maxlength="30" placeholder="z. B. Rot-Schwarz" autocomplete="off"></div>
      <div class="actions"><button class="btn gold" data-a="ok">Neu anlegen</button><button class="btn ghost" data-a="no">Abbrechen</button></div>`,
      (k) => { if (k === "Escape") closeModal(); });
    const inp = bg.querySelector("#dsName"), okBtn = bg.querySelector('[data-a="ok"]');
    let vorlage = null;   // Daten aus dem Set eines anderen (einmal kopiert, danach getrennt)
    bg.querySelectorAll(".dsadd [data-set]").forEach((b) => b.onclick = () => {
      const n = b.dataset.set, owner = dsBesitzer(n, pid);
      if (!owner.length) { closeModal(); save(n, null, [...sets, n]); return; }   // freies Set: einfach nehmen
      vorlage = dsInfo(owner[0], n);
      bg.querySelectorAll(".dsadd [data-set]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      inp.value = `${n} ${(PLAYERS[pid] || {}).name || ""}`.trim().slice(0, 30);
      okBtn.textContent = "Als eigenes Set anlegen";
      inp.focus(); inp.select();
    });
    inp.addEventListener("input", () => { if (!inp.value.trim()) { vorlage = null; okBtn.textContent = "Neu anlegen"; } });
    const ok = () => { const n = inp.value.trim().slice(0, 30); if (!n) return inp.focus(); if (n.toLowerCase() === "gemischt") return toast("„Gemischt“ gibt es schon");
      const da = (SETTINGS.dartsets || []).find((x) => x.toLowerCase() === n.toLowerCase());
      if (da && dsBesitzer(da, pid).length) return toast(`„${da}“ gehört schon ${dsBesitzer(da, pid).map((p) => (PLAYERS[p] || {}).name).join(", ")}. Bitte einen anderen Namen.`);
      closeModal(); save(da || n, da ? null : n, [...sets.filter((x) => x !== (da || n)), da || n], vorlage && Object.keys(vorlage).length ? vorlage : null); };
    okBtn.onclick = ok;
    bg.querySelector('[data-a="no"]').onclick = () => closeModal();
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } });
    if (!andere.length) setTimeout(() => inp.focus(), 50);
  };
}
/** TV: bei jedem Wechsel des Werfers der Kamera sagen, welches Set kommt. */
function syncDartset(pid) {
  if (API.mode !== "server" || isPhone() || pid == null || UI.dsPid === pid) return;
  UI.dsPid = pid;
  API.call("POST", "camera/dartset", { player: pid }).catch(() => {});
}

// ------------------------------------------------------------ Startcheck: Kameras, Licht, LED-Ring, Daten
const CHECK_ICON = { ok: "✓", warn: "!", bad: "✕", wait: "…", off: "–" };
async function startCheck(manual) {
  if (API.mode !== "server" || isPhone()) return;
  if (UI.check) UI.check.remove();
  const el = document.createElement("div"); el.className = "scheck"; el.setAttribute("role", "status");
  document.body.appendChild(el); UI.check = el;
  const t0 = Date.now();
  let r = null, erst = !!manual;   // "Nochmal prüfen": erste Abfrage prüft „dunkel“ sofort neu
  const paint = (final) => {
    const st = r ? r.state : "wait";
    el.innerHTML = `<h2 class="h3">${st === "ok" ? "✓ Alles bereit. Game on!" : st === "wait" ? "Startcheck läuft …" : st === "warn" ? "Fast alles bereit" : "Da stimmt was nicht"}</h2>
      ${(r ? r.items : []).map((i) => `<div class="ci ${i.state}"><i>${CHECK_ICON[i.state] || "·"}</i><span>${esc(i.text)}</span></div>`).join("")}
      ${final && st !== "ok" ? `<div class="row" style="margin-top:4px">${r.items.some((i) => (i.key === "kameras" || i.key === "licht") && (i.state === "bad" || i.state === "warn")) ? `<button class="btn gold" data-a="fix">Kameras reparieren</button>` : ""}<button class="btn" data-a="again">Nochmal prüfen</button><button class="btn ghost" data-a="x">Schließen</button></div>` : ""}`;
    const on = (a, f) => { const b = el.querySelector(`[data-a="${a}"]`); if (b) b.onclick = f; };
    on("fix", () => { el.remove(); UI.check = null; camRepairAll(); });
    on("again", () => startCheck(true));
    on("x", () => { el.remove(); UI.check = null; });
  };
  paint(false);
  while (UI.check === el) {
    try { r = await API.call("GET", erst ? "check?neu=1" : "check"); } catch (e) { r = null; }
    erst = false;
    const waiting = !r || r.state === "wait";
    if (!waiting || Date.now() - t0 > 45000) break;
    paint(false);
    await new Promise((res) => setTimeout(res, 2000));
  }
  if (UI.check !== el) return;
  if (!r) { el.remove(); UI.check = null; return; }
  paint(true);
  if (r.state === "ok") { setTimeout(() => el.classList.add("bye"), manual ? 5000 : 3500); setTimeout(() => { el.remove(); if (UI.check === el) UI.check = null; }, manual ? 5800 : 4300); }
}

// ------------------------------------------------------------ Feierabend: Abendwertung, sichern, Licht aus, PC aus
async function feierabendStart(opts = {}) {
  if (API.mode !== "server") { toast("Feierabend gibt es nur am Dart-PC."); return; }
  if (GAME && !GAME.saved && GAME.legs.some((l) => l.turns.length) && !opts.force) {
    const bg = openModal(`<span class="eyebrow">Feierabend</span><h2>Es läuft noch ein Spiel</h2><p class="muted">Das laufende Spiel wird nicht gespeichert.</p>
      <div class="actions"><button class="btn danger" data-a="yes">Trotzdem Feierabend</button><button class="btn gold" data-a="no">Weiterspielen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = closeModal;
    bg.querySelector('[data-a="yes"]').onclick = () => { closeModal(); feierabendStart({ ...opts, force: true }); };
    return;
  }
  closeModal(); if (UI.showtime) FX.endShowtime(false);
  GAME = null; saveCurrent();
  const games = await HIST.load(true);
  const e = evenings(games)[0], nm = (id) => (PLAYERS[id] && PLAYERS[id].name) || "?";
  const tonight = e && e.key === eveningKey(Date.now() / 1000) && (e.sau || (e.vernichter || []).length);
  location.hash = "#abend";
  if (tonight && SETTINGS.effects_enabled && !opts.quick) { ceremony(e, nm, () => goodNight()); return; }
  goodNight();
}
async function goodNight() {
  let r = null;
  try { r = await API.call("POST", "feierabend", { shutdown: true, delay: 60 }); } catch (err) { toast("Feierabend hat nicht geklappt: " + err.message); return; }
  if (UI.night) UI.night.remove();
  const el = document.createElement("div"); el.className = "night"; UI.night = el;
  document.body.appendChild(el);
  let n = 60;
  const paint = () => {
    el.innerHTML = `<div class="stack" style="align-items:center;gap:14px"><div class="moon">🌙🐷</div><div class="big">Gute Nacht, Dartrunde!</div>
      <span class="muted">${r.backup ? "Alles gesichert. " : ""}${r.led ? "Licht ist aus. " : ""}Der PC fährt herunter in</span><div class="cd">${n}</div>
      <button class="btn big" data-a="cancel">Doch weiterspielen</button><span class="hint">Abbrechen geht auch am Handy</span></div>`;
    el.querySelector('[data-a="cancel"]').onclick = () => feierabendCancel();
  };
  paint();
  Caller.call("feierabend");
  clearInterval(UI.nightT);
  UI.nightT = setInterval(() => { n = Math.max(0, n - 1); const c = el.querySelector(".cd"); if (c) c.textContent = n; if (!n) clearInterval(UI.nightT); }, 1000);
  pushState();
}
async function feierabendCancel() {
  clearInterval(UI.nightT);
  try { await API.call("POST", "feierabend/abbrechen", {}); } catch (e) { /* egal */ }
  if (UI.night) { UI.night.remove(); UI.night = null; }
  toast("Feierabend abgebrochen, Licht ist wieder an."); location.hash = "#start"; pushState();
}
/** Knopf "Licht an" auf der Startseite: Ring hell (damit liefern die Kameras abends 30 statt 10 Bilder/s),
 *  Home Assistant Bescheid (falls eingerichtet) und die gekoppelte Musikbox verbinden. Nochmal tippen = Licht aus. */
const lichtDa = () => API.mode === "server" && !isPhone() && ((SETTINGS.wiz_enabled && SETTINGS.wiz_ip) || (SETTINGS.wled_enabled && SETTINGS.wled_ip));
function lichtKnopf(hell) {
  const b = $("#lichtBtn"); if (!b) return;
  b.dataset.hell = hell ? "1" : "";
  b.innerHTML = `<span class="em" aria-hidden="true">💡</span>${hell ? "Licht aus" : "Licht an"}`;
}
async function lichtKnopfStand() {
  try { const r = await API.call("GET", "licht/hell"); lichtKnopf(r.hell); } catch (e) { /* Licht antwortet nicht: Knopf bleibt "Licht an" */ }
}
async function lichtUmschalten() {
  const b = $("#lichtBtn"); if (!b || b.disabled) return;
  const an = !b.dataset.hell;
  b.disabled = true;
  try {
    const r = await API.call("POST", "licht/hell", { an });
    lichtKnopf(r.hell);
    if (!r.licht) { toast("Das Licht antwortet nicht."); return; }
    if (!an) { toast("Licht aus"); return; }
    toast(r.home_assistant === false ? "Licht an. Home Assistant hat nicht geantwortet." : "Licht an");
    const box = await API.call("POST", "musik/box/verbinden").catch(() => null);
    if (box && box.ok) toast("Musikbox verbunden");
    else if (box && box.fehler) toast(box.fehler, 4000);
  } catch (e) { toast(e.message); }
  finally { b.disabled = false; }
}
function feierabendAsk() {
  const bg = openModal(`<span class="eyebrow">Feierabend</span><h2>Schluss für heute?</h2>
    <p class="muted">Erst die Abendwertung (König und Sau), dann wird alles gesichert, der LED-Ring und das Board-Licht gehen aus und der PC fährt nach einer Minute herunter. Abbrechen geht bis zuletzt.</p>
    <div class="actions"><button class="btn gold big" data-a="go"><span class="em" aria-hidden="true">🌙</span>Feierabend</button><button class="btn" data-a="quick">Ohne Show</button><button class="btn ghost" data-a="x">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  // Handy: nur Erfolg melden, wenn das Board den Befehl angenommen hat und der TV da ist (sonst bleibt die Fehlermeldung stehen)
  const go = (quick) => { closeModal(); if (isPhone()) remoteSend({ type: "feierabend", quick }).then((r) => { if (r && r.tv_online) toast("Feierabend läuft am TV"); }); else feierabendStart({ quick }); };
  bg.querySelector('[data-a="go"]').onclick = () => go(false);
  bg.querySelector('[data-a="quick"]').onclick = () => go(true);
  bg.querySelector('[data-a="x"]').onclick = closeModal;
  if (isPhone()) bg.classList.add("sheet");
}

// ------------------------------------------------------------ Speicherplatz: Hinweis oben in den Optionen, nur wenn es knapp wird
function platzText(bytes) {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toLocaleString("de-DE", { maximumFractionDigits: 1 })} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}
function platzWarnung(p) {
  const nav = $("#view .optnav"); if (!p || !p.knapp || !nav || $("#view .platzwarn")) return;
  const gross = p.ordner.filter((o) => o.bytes >= 10 * 1024 ** 2).slice(0, 4).map((o) => `${esc(o.name)} ${platzText(o.bytes)}`).join(" · ");
  nav.insertAdjacentHTML("beforebegin", `<section class="panel stack platzwarn" role="status">
    <h2 class="h3">⚠️ Wenig Platz auf der Platte: nur noch ${platzText(p.frei)} frei</h2>
    ${gross ? `<p class="hint">Am meisten belegen: ${gross}.</p>` : ""}
    <p class="hint">Unter ${p.aufraeumen_gb.toLocaleString("de-DE")} GB löscht die App von selbst die ältesten Rohbilder im Testprotokoll. Spiele und Spieler bleiben.</p></section>`);
}

// ------------------------------------------------------------ Update: ZIP vom Handy oder am PC einspielen
function updatePanel() {
  return `<section class="panel stack" aria-labelledby="h-upd"><h2 class="h3" id="h-upd">App aktualisieren</h2>
    <p class="hint" id="verInfo" style="margin:0"></p>
    <div class="row"><button class="btn gold" id="ghCheck">Nach Update suchen</button></div>
    <div class="stack" id="ghBox" style="gap:8px" hidden></div>
    <p class="hint" style="margin:0">Oder eine <b>dartrunde.zip</b> von Hand einspielen:</p>
    <p class="hint" style="margin:0">Neue <b>dartrunde.zip</b> auswählen. Die App prüft sie erst im Probelauf, sichert den alten Stand und tauscht dann aus. Startet etwas nicht, kommt automatisch der alte Stand zurück.</p>
    <div class="row"><label class="btn ghost" for="updFile">ZIP auswählen</label><input type="file" id="updFile" accept=".zip,application/zip" hidden></div>
    <span class="hint" id="updInfo"></span></section>`;
}
// Update ueber den Dartrunde-Server (Stand von GitHub): nachsehen und installieren am TV und am Handy mit Recht "Updates"
function bindGithubUpdate(root) {
  const btn = root.querySelector("#ghCheck"), box = root.querySelector("#ghBox"); if (!btn) return;
  const zeig = (html) => { box.hidden = false; box.innerHTML = html; };
  const dat = (s) => { try { return new Date(s).toLocaleString("de-DE", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } };
  async function warten() {
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      let j; try { j = await API.call("GET", "update/github/status"); } catch (e) { continue; }   // Server startet gerade neu
      if (j.laeuft) { zeig(`<span class="hint">${esc(j.schritt || "")}${j.gesamt ? ` ${j.fertig || 0} von ${j.gesamt} Dateien` : ""}</span>`); continue; }
      if (j.ok) {
        zeig(`<span class="hint">✓ ${esc(j.text || "Fertig.")}</span>`); toast("✓ " + (j.text || "Update fertig"));
        if (j.restart) setTimeout(() => location.reload(), 8000);
      } else zeig(`<span class="hint">✕ ${esc(j.fehler || "Fehler")} Der alte Stand läuft weiter.</span>`);
      btn.disabled = false; return;
    }
  }
  btn.onclick = async () => {
    btn.disabled = true; zeig(`<span class="hint">Schaue nach …</span>`);
    let d;
    try { d = await API.call("GET", "update/github?neu=1"); } catch (e) { zeig(`<span class="hint">✕ ${esc(e.message)}</span>`); btn.disabled = false; return; }
    btn.disabled = false;
    if (d.aktuell) { zeig(`<span class="hint">✓ Alles auf dem neuesten Stand (Stand ${esc(d.sha)} vom ${esc(dat(d.datum))}).</span>`); return; }
    const teile = [];
    if (d.programm.length) teile.push(`${d.programm.length} Programmdateien (${esc(d.programm.join(", "))})`);
    if (d.medien) teile.push(`${d.medien} Ansagen/Videos`);
    const warn = d.hier_geaendert.length
      ? `<p class="hint" style="margin:0;color:#ffb3b3">⚠️ ${d.stand_bekannt ? "Auf diesem Gerät wurde seit dem letzten Update etwas von Hand geändert" : "Dieses Gerät wurde bisher von Hand aktualisiert"} (${esc(d.hier_geaendert.join(", "))}). Was davon noch nicht gemergt ist, z. B. offene Pull Requests, geht mit dem Update verloren. Die alten Dateien liegen danach in den Sicherungen.</p>` : "";
    zeig(`<p style="margin:0"><b>Neuer Stand da</b> (${esc(d.sha)} vom ${esc(dat(d.datum))})</p>
      <ul class="hint" style="margin:0;padding-left:18px">${d.aenderungen.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
      <span class="hint">Ändert ${teile.join(" und ")}, zusammen ${d.mb} MB.</span>${warn}
      ${d.installieren ? `<div class="row"><button class="btn gold" id="ghGo">Jetzt installieren</button></div>
        <span class="hint">Erst Probelauf, dann Sicherung des alten Stands. Startet etwas nicht, kommt automatisch der alte Stand zurück.</span>`
        : `<span class="hint">Installieren darf nur, wer das Recht „Updates und Sicherung“ hat.</span>`}`);
    const go = box.querySelector("#ghGo");
    if (go) go.onclick = async () => {
      go.disabled = true; btn.disabled = true;
      try { await API.call("POST", "update/github"); } catch (e) { zeig(`<span class="hint">✕ ${esc(e.message)}</span>`); btn.disabled = false; return; }
      warten();
    };
  };
}
async function bindUpdatePanel(root) {
  bindGithubUpdate(root);
  const inp = root.querySelector("#updFile"), info = root.querySelector("#updInfo"); if (!inp) return;
  try { const v = await API.call("GET", "update"); const vi = root.querySelector("#verInfo") || info; vi.innerHTML = `${v.version ? `<b class="vername">Version ${esc(v.version)}</b><br>` : ""}Stand: App ${esc(v.app)} · Server ${esc(v.server)} · Kamera ${esc(v.camera)}${v.rolled_back ? " · letztes Update wurde zurückgenommen" : ""}`; } catch (e) { /* egal */ }
  inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    info.textContent = "Wird geprüft und installiert … (bis zu einer Minute)";
    try {
      const headers = { "Content-Type": "application/zip" }, tok = store("dartrunde.token"); if (tok) headers["X-Dart-Token"] = tok;
      let r = await fetch("/api/update", { method: "POST", headers, body: f });
      let d = await r.json().catch(() => ({}));
      if (!r.ok && String(d.error || "").startsWith("UNSIGNIERT")) {
        // nicht vom Dartrunde-Server signiert: nur am TV nach deutlicher Warnung
        if (isPhone()) throw new Error("Dieses Update ist nicht vom Dartrunde-Server signiert. So etwas geht nur direkt am TV, nicht vom Handy.");
        info.textContent = "Nicht signiert.";
        const ok = await fremdWarnung("Unsigniertes Update installieren?", `Die Datei „${esc(f.name)}“ ist <b>nicht vom Dartrunde-Server signiert</b>. Ein Update tauscht das Programm selbst aus und kann damit <b>alles auf diesem PC</b> tun: Daten lesen, Kameras einschalten, ins Internet schicken. Nur installieren, wenn du genau weißt, woher die Datei stammt.`, "Trotzdem installieren");
        if (!ok) { info.textContent = "Nicht installiert."; inp.value = ""; return; }
        info.textContent = "Wird geprüft und installiert … (bis zu einer Minute)";
        r = await fetch("/api/update?unsigniert=1", { method: "POST", headers, body: f });
        d = await r.json().catch(() => ({}));
      }
      if (!r.ok) throw new Error(d.error || "Fehler");
      info.textContent = d.text + (d.changed && d.changed.length ? " (" + d.changed.join(", ") + ")" : "");
      toast("✓ " + d.text);
      if (d.restart) setTimeout(() => location.reload(), isPhone() ? 9000 : 8000);
    } catch (e) { info.textContent = "✕ " + e.message; toast(e.message); }
    inp.value = "";
  };
}
// ------------------------------------------------------------ Lerndaten teilen: Wuerfe und Korrekturen als Datei weitergeben oder einlesen
function lernPanel() {
  return `<section class="panel stack" aria-labelledby="h-lern"><h2 class="h3" id="h-lern">Lerndaten teilen</h2>
    ${API.mode === "server" ? `<div class="stack" id="sammel" style="gap:8px;padding:12px;border:1px solid var(--line);border-radius:14px">
      <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" id="sammelAn" style="flex:none;width:22px;height:22px;margin-top:2px"> <span><b>Lerndaten automatisch teilen</b><br><span class="hint">Zwischen den Runden gehen die neuen Würfe mit Bildausschnitten um den Pfeil an die Dartrunde-Sammelstelle, damit die Erkennung für alle besser wird. Schon auf diesem PC verschlüsselt. Nach einer Prüfung bekommen alle teilnehmenden Boards die Daten der anderen (nur Würfe und kleine Ausschnitte um den Pfeil, ohne Namen, Profilfotos und Netzwerkadressen). Angenommen werden nur geprüfte, signierte Pakete. Jederzeit wieder ausschalten und löschen; was schon an andere Boards ging, bleibt dort.</span></span></label>
      <span class="hint" id="sammelInfo"></span>
      <span class="hint" id="sammelEmpf"></span>
      <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" id="spzOn" style="flex:none;width:22px;height:22px;margin-top:2px" ${SETTINGS.spitze_stichprobe ? "checked" : ""}> <span><b>Ab und zu nach der Spitze fragen</b><br><span class="hint">Etwa jeden 30. Wurf fragt das Board nach dem Ziehen kurz, wo die Spitze steckt, auch bei richtig erkannten Würfen. Das sind die wertvollsten Lerndaten. Jederzeit mit „Später“ wegtippen. Einzelne Würfe gehen auch über Korrigieren → Wurf → „Auf die Spitze tippen“.</span></span></label>
      <div class="row" style="gap:10px;flex-wrap:wrap"><button class="btn" type="button" id="sammelJetzt">Jetzt hochladen</button><button class="btn" type="button" id="sammelHol">Neue Daten abholen</button><button class="btn ghost" type="button" id="sammelDel">Meine Daten auf dem Server löschen</button></div>
    </div>` : ""}
    <p class="hint" style="margin:0">Freiwillig: Deine Würfe und Korrekturen als Datei speichern und weitergeben, zum Beispiel per WhatsApp. Damit wird die Pfeilerkennung besser. In der Datei stehen keine Namen, keine Profilfotos und keine Netzwerkadressen.</p>
    <label style="display:flex;gap:10px;align-items:flex-start;cursor:pointer"><input type="checkbox" id="lernBilder" style="flex:none;width:22px;height:22px;margin-top:2px"> <span>Kamerabilder der letzten 200 Würfe mitgeben (hilft am meisten; nur der Ausschnitt um den Pfeil, passt in WhatsApp oder eine Mail)</span></label>
    <div class="row"><button class="btn" id="lernExport">Lerndaten speichern</button><label class="btn" for="lernFile">Lerndaten einlesen</label><input type="file" id="lernFile" accept=".zip,application/zip" hidden></div>
    <div class="stack" id="lernOnline" style="gap:8px"></div>
    <span class="hint" id="lernInfo"></span><div class="list" id="lernList"></div></section>`;
}
/** Sammelstelle: automatisch teilen (Schalter, Stand, jetzt hochladen, auf dem Server loeschen) */
function bindSammel(root) {
  const box = root.querySelector("#sammel"); if (!box) return;
  const cb = box.querySelector("#sammelAn"), info = box.querySelector("#sammelInfo");
  const show = (st) => {
    cb.checked = !!st.an;
    const wann = st.zuletzt ? new Date(st.zuletzt * 1000).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "";
    info.textContent = (st.laeuft ? "Lädt gerade hoch … " : "") + (st.wuerfe ? `Geteilt: ${st.wuerfe} Würfe in ${st.pakete} Paketen, zuletzt ${wann}.` : st.an ? "Noch nichts geteilt. Das erste Paket geht gleich los." : "Aus.") + (st.fehler ? ` Letzter Versuch: ${st.fehler}` : "");
    const em = box.querySelector("#sammelEmpf"), e = st.empfang || {}, fr = st.fremd || [];
    if (em) {
      const w = fr.reduce((a, f) => a + (f.wuerfe || 0), 0);
      em.textContent = (fr.length ? `Empfangen: ${w} Würfe von ${fr.length} ${fr.length === 1 ? "anderen Board" : "anderen Boards"}.` : st.an ? "Empfangen: noch nichts von anderen Boards." : "")
        + (e.fehler ? ` ✕ ${e.fehler}` : "");
    }
  };
  const spz = box.querySelector("#spzOn"); if (spz) spz.onchange = async () => { SETTINGS.spitze_stichprobe = spz.checked; try { await API.call("POST", "settings", { spitze_stichprobe: spz.checked }); toast(spz.checked ? "Das Board fragt ab und zu nach der Spitze" : "Keine Stichproben mehr"); } catch (e) { toast(e.message); } };
  const hol = box.querySelector("#sammelHol");
  if (hol) hol.onclick = async () => {
    hol.disabled = true;
    try { const r = await API.call("POST", "camera/sammelstelle/empfangen"); toast(r.neu && r.neu.pakete ? `${r.neu.wuerfe} Würfe von anderen Boards eingelesen` : "Nichts Neues da"); show(r); }
    catch (err) { toast(err.message); }
    hol.disabled = false;
  };
  const load = () => API.call("GET", "camera/sammelstelle").then(show).catch(() => { box.hidden = true; });
  load();
  cb.onchange = async () => { try { show(await API.call("POST", "camera/sammelstelle", { an: cb.checked })); toast(cb.checked ? "Lerndaten werden ab jetzt automatisch geteilt" : "Automatisches Teilen ist aus"); setTimeout(load, 8000); } catch (e) { toast(e.message); } };
  box.querySelector("#sammelJetzt").onclick = async (e) => {
    e.target.disabled = true; info.textContent = "Lädt hoch …";
    try { show(await API.call("POST", "camera/sammelstelle/jetzt")); toast("Hochgeladen"); } catch (err) { info.textContent = "✕ " + err.message; }
    e.target.disabled = false;
  };
  box.querySelector("#sammelDel").onclick = () => {
    const bg = openModal(`<span class="eyebrow">Lerndaten</span><h2>Daten auf dem Server löschen?</h2>
      <p class="hint" style="margin:0">Alles, was dieses Board an die Sammelstelle geschickt hat, wird sofort gelöscht, und das automatische Teilen geht aus. Deine Würfe hier auf dem PC bleiben.</p>
      <div class="actions"><button class="btn gold" data-a="ok">Löschen</button><button class="btn ghost" data-a="no">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = () => closeModal();
    bg.querySelector('[data-a="ok"]').onclick = async () => { closeModal(); try { show(await API.call("POST", "camera/sammelstelle/loeschen")); toast("Auf dem Server gelöscht"); } catch (err) { toast(err.message); } };
  };
}
async function bindLernPanel(root) {
  bindSammel(root);
  const info = root.querySelector("#lernInfo"), list = root.querySelector("#lernList"), inp = root.querySelector("#lernFile"); if (!inp) return;
  const hdr = (h = {}) => { const tok = store("dartrunde.token"); if (tok) h["X-Dart-Token"] = tok; return h; };
  const refresh = async () => {
    try {
      const st = await API.call("GET", "camera/lerndaten");
      info.textContent = `Hier gespeichert: ${st.eigen.wuerfe} Würfe, ${st.eigen.korrekturen} Korrekturen. Eingelesene Daten bleiben auf diesem Gerät.`;
      list.innerHTML = st.fremd.map((f) => `<div class="item"><span class="t"><b>Eingelesen ${esc(f.kennung)}</b> <span class="muted">${f.wuerfe} Würfe, ${f.korrekturen} Korrekturen${f.bilder ? `, Bilder zu ${f.bilder} Würfen` : ""}</span></span><button class="btn ghost small" data-lern-del="${esc(f.kennung)}">Entfernen</button></div>`).join("");
      list.querySelectorAll("[data-lern-del]").forEach((b) => b.onclick = async () => { try { await API.call("DELETE", "camera/lerndaten/" + b.dataset.lernDel); toast("Entfernt"); } catch (e) { toast(e.message); } refresh(); });
    } catch (e) { info.textContent = "Lerndaten gibt es nur mit Kamera am Dart-PC."; }
  };
  refresh();
  // Direkt uebers Online-Spiel: ohne Datei, verschluesselt, nur mit Einladungscode
  const onl = root.querySelector("#lernOnline");
  onlineStatus().then((st) => {
    if (!onl || !st) return;
    if (st.role === "guest") {
      const peer = esc(st.peer || "dem Gastgeber");
      onl.innerHTML = `<div class="row"><button class="btn gold" id="lernSend"><span class="em" aria-hidden="true">🌐</span>Direkt an ${peer} schicken</button><button class="btn" id="lernFetch"><span class="em" aria-hidden="true">🌐</span>Von ${peer} holen</button></div>
        <span class="hint">Geht über die Online-Verbindung, ganz ohne Datei. Der Haken oben gilt auch hier.</span>`;
      const go = async (act, btn) => {
        const mit = root.querySelector("#lernBilder").checked;
        btn.disabled = true; info.textContent = act === "send" ? "Wird gepackt und geschickt … (kann ein paar Minuten dauern)" : "Wird geholt … (kann ein paar Minuten dauern)";
        try {
          const d = await API.call("POST", "online/lern/" + act, { bilder: mit });
          toast(act === "send" ? `✓ Bei ${st.peer || "dem Gastgeber"} angekommen: ${d.wuerfe} neue Würfe, ${d.korrekturen} Korrekturen` : `✓ Geholt: ${d.wuerfe} neue Würfe, ${d.korrekturen} Korrekturen`);
          await refresh();
        } catch (e) { info.textContent = "✕ " + e.message; toast(e.message); }
        btn.disabled = false;
      };
      onl.querySelector("#lernSend").onclick = (e) => go("send", e.target);
      onl.querySelector("#lernFetch").onclick = (e) => go("fetch", e.target);
    } else if (st.role === "host") {
      onl.innerHTML = `<span class="hint"><span class="em" aria-hidden="true">🌐</span>Wer mit eurem Einladungscode verbunden ist, kann seine Lerndaten direkt schicken oder eure holen, ganz ohne Datei.</span>`;
    } else {
      onl.innerHTML = `<span class="hint"><span class="em" aria-hidden="true">🌐</span>Ohne Datei geht es auch: Über Online › Mitspielen verbinden, dann hier „Direkt schicken“.</span>`;
    }
  });
  root.querySelector("#lernExport").onclick = async () => {
    const mit = root.querySelector("#lernBilder").checked;
    info.textContent = mit ? "Datei wird gepackt … (kann eine Minute dauern)" : "Datei wird gepackt …";
    try {
      const r = await fetch("/api/camera/lerndaten.zip" + (mit ? "?bilder=1" : ""), { headers: hdr() });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Fehler");
      const blob = await r.blob(), a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = "dartrunde-lerndaten.zip"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      toast("✓ Lerndaten gespeichert"); refresh();
    } catch (e) { info.textContent = "✕ " + e.message; toast(e.message); }
  };
  inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    if (!(await fremdWarnung("Lerndaten aus einer Datei einlesen?", `Die Datei „${esc(f.name)}“ kommt nicht vom Dartrunde-Server, sondern von jemandem direkt (z. B. per WhatsApp). Sie wird getrennt von deinen eigenen Daten abgelegt und ändert die Erkennung nicht von selbst.`, "Trotzdem einlesen"))) { inp.value = ""; return; }
    info.textContent = "Wird eingelesen …";
    try {
      const r = await fetch("/api/camera/lerndaten/import", { method: "POST", headers: hdr({ "Content-Type": "application/zip" }), body: f });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Fehler");
      toast(`✓ Eingelesen: ${d.wuerfe} neue Würfe, ${d.korrekturen} Korrekturen`);
      await refresh();
    } catch (e) { info.textContent = "✕ " + e.message; toast(e.message); }
    inp.value = "";
  };
}
// ------------------------------------------------------------ Fremde Daten: nur vom Server ohne Nachfrage
/** Grosses Warnfenster fuer alles, was nicht vom Dartrunde-Server kommt. Liefert Promise<true|false>. */
function fremdWarnung(titel, text, ja = "Trotzdem annehmen") {
  return new Promise((done) => {
    const bg = openModal(`<div class="warnbig" role="alert"><div class="warnico" aria-hidden="true">⚠️</div>
      <span class="eyebrow" style="color:#ffb3b3">Nicht vom Dartrunde-Server</span><h2>${esc(titel)}</h2>
      <p style="margin:0">${text}</p>
      <p class="hint" style="margin:0">Nur annehmen, wenn du die Person kennst und das gerade selbst so ausgemacht hast.</p></div>
      <div class="actions"><button class="btn gold" data-a="no">Ablehnen</button><button class="btn ghost danger" data-a="ok">${esc(ja)}</button></div>`,
      (k) => { if (k === "Escape") { closeModal(); done(false); } });
    bg.querySelector('[data-a="no"]').onclick = () => { closeModal(); done(false); };
    bg.querySelector('[data-a="ok"]').onclick = () => { closeModal(); done(true); };
  });
}
/** Lerndaten von einem Online-Board warten im Eingang: annehmen oder ablehnen (nur am TV). */
async function eingangFrage() {
  if (API.mode !== "server" || isPhone() || UI.eingangOffen) return;
  let list = []; try { list = await API.call("GET", "camera/eingang"); } catch (e) { return; }
  if (!list.length) return;
  UI.eingangOffen = true;
  try {
    for (const it of list) {
      const mb = (it.bytes / 1048576).toFixed(1);
      const ok = await fremdWarnung(`Lerndaten von „${it.von || "einem Online-Board"}“ annehmen?`,
        `Ein Board aus dem Online-Spiel hat dir Lerndaten geschickt (${mb} MB). Sie kommen direkt von dort, nicht geprüft vom Dartrunde-Server. Angenommen landen sie getrennt von deinen eigenen Daten und ändern die Erkennung nicht von selbst.`);
      try { const r = await API.call("POST", "camera/eingang/" + it.id, { annehmen: ok }); toast(ok ? `Angenommen: ${r.wuerfe || 0} Würfe` : "Abgelehnt und gelöscht"); } catch (e) { toast(e.message); }
    }
  } finally { UI.eingangOffen = false; }
}
/** TV: neue App-Version da? Dann neu laden, sobald kein Spiel laeuft. */
const VER = { app: null };
async function versionPoll() {
  if (API.mode !== "server" || isPhone()) return;
  try {
    const v = await API.call("GET", "version");
    if (!VER.app) { VER.app = v.app; API.call("POST", "update/confirm", {}).catch(() => {}); return; }
    if (v.app !== VER.app) {
      if (!GAME || (location.hash || "#start") !== "#spiel") location.reload();
      else if (!UI.verToast) { UI.verToast = true; toast("Update ist da. Die App lädt nach diesem Spiel neu."); }
    }
  } catch (e) { /* Server startet gerade neu */ }
}

