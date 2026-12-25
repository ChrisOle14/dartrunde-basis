"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Online-Spiel
// ------------------------------------------------------------ Online-Spiel (Board gegen Board)
// Jeder TV fuehrt das Spiel selbst (Caller, Effekte, Licht). Der Spielstand wird ueber den eigenen
// Server mit dem Gastgeber abgeglichen. Pfeile zaehlen nur auf dem Board des Spielers, der dran ist.
/** Online: Live-Bild vom Board des Spielers, der gerade wirft (oder eben geworfen hat), in allen Spielen (501 und
 *  Spiele & Training). Das Board schickt ein Bild nach jedem Pfeil, nach dem Ziehen (leere Scheibe) und beim
 *  Spielstart; so beginnt jede fremde Runde mit der leeren Scheibe. Es steht fest in der rechten Spalte ueber der
 *  gezeichneten Scheibe (nicht schwebend, verdeckt keine Fenster), antippen = gross. Weg ist es, sobald drueben
 *  gezogen ist und ein Spieler von hier dran ist. */
const LB = { site: null, n: -1, busy: false, spiel: null, el: null, letzte: null };   // el: bleibt, auch wenn die Ansicht neu gezeichnet wird
/** Tablet an der Linie: im Online-Spiel immer ein Live-Bild. Wirft drueben jemand, dessen Board,
 *  sonst das zuletzt gezeigte Board des Gegners (das Tablet laesst dann das letzte Bild stehen). */
function liveFuersTablet() {
  if (LB.site) return { site: LB.site, name: siteName(LB.site), dran: true };
  try {
    if (!isOnlineGame() || !GAME.players || (GAME.settings && GAME.settings.kind)) return null;
    let site = LB.letzte;
    if (!site) { const p = GAME.players.find((q) => remotePl(q)); site = p && p.site; }
    return site ? { site, name: siteName(site), dran: false } : null;
  } catch (e) { return null; }
}
/** Board, dessen Bild jetzt gezeigt wird: dort wirft jemand, oder seine Runde ist fertig und dort ist noch nicht gezogen */
function liveBildSite() {
  const h = location.hash || "";
  if (h === "#spiel" && isOnlineGame() && GAME.settings && !GAME.settings.kind) {
    const S = gameState(), last = S.cur.turns[S.cur.turns.length - 1];
    // Teams ueber Boards: plAt liefert den Spieler, der in dieser Runde wirklich wirft
    if (UI.hold && UI.hold.remote && GAME.players[UI.hold.pi]) return plAt(UI.hold.pi, UI.hold.turn, UI.hold.leg).site;
    if (UI.finishPending && UI.finishPending.remote && last) return plAt(last.pi, last).site;
    const pi = last && !last.complete ? last.pi : S.cur.cur, p = plAt(pi, last && !last.complete ? last : null);
    return remotePl(p) ? p.site : null;
  }
  if (h === "#xspiel" && isOnlineX()) {
    const C = xCompute(XG), last = C.turns[C.turns.length - 1];
    if (XUI.hold && XUI.hold.remote) { const t = C.turns[XUI.hold.ti]; return t ? XG.players[t.pi].site : null; }
    if (C.over) return null;
    const p = XG.players[last && !last.complete ? last.pi : C.cur];
    return remotePl(p) ? p.site : null;
  }
  return null;
}
async function liveBildTick() {
  let el = LB.el;
  const g = onlG();   // Spielstart: einmal die eigene (leere) Scheibe schicken, damit drueben kein altes Bild steht
  if (g && g.online && g.online.id && g.online.id !== LB.spiel && !isPhone()) { LB.spiel = g.online.id; API.call("POST", "online/bild", {}).catch(() => {}); }
  let site = null;
  try { site = liveBildSite(); } catch (e) { site = null; }
  if (el && UI.modal) el.classList.remove("gross");
  if (!site) { if (el) el.hidden = true; if (LB.site) { LB.site = null; pushState(); } return; }
  if (site !== LB.site) { LB.site = site; LB.letzte = site; LB.n = -1; pushState(); if (el) el.hidden = true; }   // Tablet zeigt es auch
  if (el && !el.hidden) liveBildPlatz(el);   // Ansicht kann neu gezeichnet worden sein
  if (LB.busy) return;
  LB.busy = true;
  try {
    const r = await API.call("GET", `online/bild?site=${encodeURIComponent(site)}&since=${LB.n}`);
    if (r && r.data && LB.site === site) {   // inzwischen gewechselt: altes Bild nicht mehr zeigen
      LB.n = r.n;
      el = LB.el;
      if (!el) {
        el = LB.el = document.createElement("div"); el.id = "liveBild"; el.hidden = true;
        el.innerHTML = `<img alt="Live-Bild vom anderen Board"><div class="lbcap"><span class="dot"></span><span class="lbname"></span></div>`;
        el.onclick = () => el.classList.toggle("gross");
        // gross: irgendwo daneben tippen macht es wieder klein
        document.addEventListener("pointerdown", (e) => { if (el.classList.contains("gross") && !el.contains(e.target)) el.classList.remove("gross"); }, true);
        el.querySelector("img").onload = () => liveBildPlatz(el);
      }
      el.querySelector("img").src = r.data;
      el.querySelector(".lbname").textContent = "Live: " + siteName(site);
      el.hidden = false;
      liveBildPlatz(el);
    }
  } catch (e) { /* Verbindung kurz weg: naechster Versuch */ }
  finally { LB.busy = false; }
}
/** Live-Bild in die rechte Spalte ueber die gezeichnete Scheibe (bzw. ueber Scheibe + Kameras). Am TV bekommt es
 *  hoechstens 45 % der Hoehe, die Scheibe den Rest; am Handy volle Breite im Bildformat der Kamera. */
function liveBildPlatz(el) {
  const b = document.getElementById("board"), gr = b && b.closest(".game-right");
  if (!el || !gr) { if (el) el.hidden = true; return; }
  const anker = b.closest(".kamrow") || b;
  if (el.nextElementSibling !== anker) gr.insertBefore(el, anker);
  const im = el.querySelector("img"), q = im && im.naturalWidth ? im.naturalHeight / im.naturalWidth : .75;   // Bildformat
  const w0 = gr.clientWidth;
  if (innerWidth > 980) {   // TV: Spalte hat feste Hoehe, die Scheibe schrumpft (flex)
    const h = Math.min(w0 * q, gr.clientHeight * .45);
    el.style.height = h + "px"; el.style.width = Math.min(w0, h / q) + "px";
  } else { el.style.width = Math.min(w0, 560) + "px"; el.style.height = Math.min(w0, 560) * q + "px"; }
}
addEventListener("resize", () => { if (LB.el && !LB.el.hidden) liveBildPlatz(LB.el); });
const ONL = { st: null, lver: -1, rev: 0, applying: false, busy: false, dirty: false, pushT: null, loop: false, conn: null, warnAt: 0, view: null, korrAn: false };
const onlSleep = (ms) => new Promise((r) => setTimeout(r, ms));
function isOnlineGame() { return !!(GAME && GAME.online); }
/** Spiele & Training online: XG mit online-Feld */
function isOnlineX() { return !!(XG && XG.online); }
/** Das laufende Online-Spiel, egal ob X01 (GAME) oder Spiele & Training (XG). Es gibt immer hoechstens eins. */
/** Online: gleicher Zufallswert fuer Videos auf allen Boards (Spiel-ID + Zahl aller Pfeile), sonst "" */
function onlineVidSeed() {
  const G = onlG(); if (!G) return "";
  const n = G.legs ? G.legs.reduce((a, l) => a + l.turns.reduce((b, t) => b + t.darts.length, 0), 0) : (G.turns || []).reduce((a, t) => a + t.length, 0);
  return G.online.id + "|" + n;
}
/** Online: kam der letzte Pfeil von einem Spieler an diesem Board? Nur dann legt dieses Board das Video fest
 *  (manche Videos starten verzoegert, dann darf nicht das andere Board zuerst waehlen). */
function onlineLastDartMine() {
  const G = onlG(); if (!G) return false;
  let pi;
  if (G === GAME) { const t = GAME.legs.map((l) => l.turns[l.turns.length - 1]).filter(Boolean).pop(); pi = t && t.pi; }
  else { const C = xCompute(XG), t = C.turns[C.turns.length - 1]; pi = t && t.pi; }
  return pi !== undefined && !remotePl(G.players[pi]);
}
/** Einfacher Text-Hash (FNV-1a), immer >= 0 */
function hashStr(t) { let h = 2166136261; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function onlG() { return isOnlineGame() ? GAME : isOnlineX() ? XG : null; }
/** XG zum Abgleich: ohne das, was jedes Board fuer sich hat (gespeichert, Ergebnis) */
const xSync = (g) => { const c = { ...g }; delete c.saved; delete c.result; return c; };
const xFlat = (g) => (g.turns || []).flatMap((t, ti) => t.map((d) => ({ ti, d })));
/** Spiele & Training: b baut auf a auf (gleiche Pfeile, hoechstens mehr) -> die neuen Pfeile, sonst null */
function xExtra(a, b) {
  if (!a || !b || !a.online || !b.online || a.online.id !== b.online.id || a.online.aborted || b.online.aborted) return null;
  const fa = xFlat(a), fb = xFlat(b);
  if (fb.length < fa.length || !fa.every((x, i) => x.ti === fb[i].ti && x.d.s === fb[i].d.s && x.d.m === fb[i].d.m)) return null;
  return fb.slice(fa.length);
}
/** b baut auf a auf, fuer beide Spielarten */
const onlPrefixAny = (a, b) => a && a.kind ? !!xExtra(a, b) : onlinePrefix(a, b);
/** Spiele & Training: ist gerade jemand von diesem Board dran? */
function xMineTurn() {
  if (!isOnlineX()) return true;
  const C = xCompute(XG), last = C.turns[C.turns.length - 1];
  return !remotePl(XG.players[last && !last.complete ? last.pi : C.cur]);
}
function remotePl(p) { return !!(p && p.site && ONL.st && ONL.st.site && p.site !== ONL.st.site); }
function siteName(site) { const s = ONL.st && ONL.st.sites && ONL.st.sites[site]; return s ? s.name : "dem anderen Board"; }
/** Ist gerade jemand von diesem Board dran? (Offline-Spiel: immer ja) */
function mineTurn() {
  if (!isOnlineGame()) return true;
  const S = gameState(); const last = S.cur.turns[S.cur.turns.length - 1];
  const pi = last && !last.complete ? last.pi : S.cur.cur;
  return !remotePl(plAt(pi, last && !last.complete ? last : null));
}
function notMineToast() {
  if (Date.now() - ONL.warnAt < 4000) return; ONL.warnAt = Date.now();
  const p = isOnlineGame() ? plAt(gameState().cur.cur) : XG.players[xCompute(XG).cur];
  toast(`${p.name} wirft gerade bei ${siteName(p.site)}. Die Pfeile kommen von dort.`);
}
async function onlineStatus() {
  if (API.mode !== "server") return null;
  try { ONL.st = await API.call("GET", "online/status"); } catch (e) { /* Server kurz weg */ }
  return ONL.st;
}
const legKey = (l) => JSON.stringify((l.turns || []).map((t) => [t.pi, t.darts.map((d) => [d.s, d.m])]));
const legFlat = (l) => (l.turns || []).flatMap((t, ti) => t.darts.map((d) => ({ ti, pi: t.pi, d })));
/** b ist a plus weitere Pfeile im letzten Leg: die neuen Pfeile, sonst null. */
function onlineExtra(a, b) {
  if (!a || !b || !a.online || !b.online || a.online.id !== b.online.id || b.online.aborted || a.legs.length !== b.legs.length) return null;
  if (!onlinePrefix(a, b)) return null;
  return legFlat(b.legs[b.legs.length - 1]).slice(legFlat(a.legs[a.legs.length - 1]).length).map((x) => x.d);
}
/** b baut auf a auf (gleiche Pfeile, hoechstens mehr Pfeile oder ein neues Leg). */
function onlinePrefix(a, b) {
  if (!a || !b || !a.online || !b.online || a.online.id !== b.online.id || a.online.aborted || b.online.aborted || b.legs.length < a.legs.length) return false;
  const k = a.legs.length - 1;
  for (let i = 0; i < k; i++) if (legKey(a.legs[i]) !== legKey(b.legs[i])) return false;
  const fa = legFlat(a.legs[k]), fb = legFlat(b.legs[k]);
  if (fb.length < fa.length) return false;
  return fa.every((x, i) => x.ti === fb[i].ti && x.pi === fb[i].pi && x.d.s === fb[i].d.s && x.d.m === fb[i].d.m);
}
const onlSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Neuer Stand vom anderen Board: neue Pfeile wie echte Wuerfe abspielen, sonst Stand uebernehmen. */
async function applyOnline(g) {
  if (!g || !g.online || isPhone()) return;
  if (g.online.aborted) {
    if (isOnlineGame() && GAME.online.id === g.online.id) {
      closeModal(); if (UI.showtime) FX.endShowtime(false);
      ONL.applying = true; GAME = null; saveCurrent(); ONL.applying = false;
      location.hash = "#online"; toast(`🌐 Das Spiel wurde bei ${siteName(g.online.by)} abgebrochen.`);
    } else if (isOnlineX() && XG.online.id === g.online.id) {
      closeModal(); if (UI.showtime) FX.endShowtime(false);
      clearTimeout(XUI.holdTimer); XUI.hold = null; XUI.finPending = false;
      ONL.applying = true; XG = null; xSave(); ONL.applying = false;
      location.hash = "#online"; toast(`🌐 Das Spiel wurde bei ${siteName(g.online.by)} abgebrochen.`);
    }
    return;
  }
  if (g.kind) return xApplyOnline(g);
  if (!GAME || !GAME.online || GAME.online.id !== g.online.id) {
    if (isOnlineX()) { ONL.applying = true; XG = null; xSave(); ONL.applying = false; }
    if (GAME && !GAME.online && GAME.legs.some((l) => l.turns.length) && !GAME.saved) {
      if (Date.now() - ONL.warnAt > 20000) { ONL.warnAt = Date.now(); toast("🌐 Ein Online-Spiel wartet. Erst das laufende Spiel hier beenden."); }
      return;
    }
    if (isOnlineGame() && !GAME.saved && gameState().matchWinner !== null) await onlineAutoSave();
    closeModal(); if (UI.showtime) FX.endShowtime(false);
    UI.finishPending = null; clearTimeout(UI.holdTimer); UI.hold = null;
    ONL.applying = true; GAME = g; saveCurrent(); ONL.applying = false;
    location.hash = "#spiel"; renderGame(); gameIntro();
    toast("🌐 Online-Spiel gestartet: " + GAME.players.map((p) => p.name).join(" · "));
    return;
  }
  if (g.online.vid) GAME.online.vid = g.online.vid;   // Video vom anderen Board (vor dem Abspielen der Pfeile)
  if (onlSame(g, GAME)) return;
  const wasDone = !!GAME.legs[GAME.legs.length - 1].done;
  const extra = onlineExtra(GAME, g);
  if (extra && extra.length && !UI.modal && !UI.showtime) {
    ONL.applying = true;
    try { for (const d of extra) addDart({ ...d }); } finally { ONL.applying = false; }
  } else if (!extra || extra.length) {
    const newLeg = g.legs.length > GAME.legs.length, alt = GAME, korr = korrMerge(g);
    // schon gefeierte Abzeichen behalten, sonst ploppen alte (z. B. Bed & Breakfast) nach jedem Abgleich neu auf
    g.badgesShown = [...new Set([...(GAME.badgesShown || []), ...(g.badgesShown || [])])];
    ONL.applying = true; GAME = g; GAME.online.korr = korr; saveCurrent(); ONL.applying = false;
    if (!extra && !newLeg) korrHinweis(alt, g);
    if (newLeg) {
      closeModal(); if (UI.showtime) FX.endShowtime(false);
      UI.finishPending = null; clearTimeout(UI.holdTimer); UI.hold = null;
      Caller.call("next_leg", { p: nextThrower(GAME.legs[GAME.legs.length - 1].starter) });
    } else if (UI.modal && ["leg", "match"].includes(UI.modal.kind) && gameState().cur.winner === null) closeModal(); // Finish wurde drueben korrigiert
    if (location.hash === "#spiel") renderGame();
  }
  // Finish auf dem anderen Board bestaetigt (Pfeile gezogen): jetzt hier feiern
  const lastG = g.legs[g.legs.length - 1];
  if (lastG.done && !wasDone && GAME.legs.length === g.legs.length) {
    ONL.applying = true; GAME.legs[GAME.legs.length - 1].done = true; saveCurrent(); ONL.applying = false;
    const S = gameState();
    if (S.cur.winner !== null && !(UI.modal && ["leg", "match"].includes(UI.modal.kind))) { UI.finishPending = null; celebrateFinish(S.cur.turns[S.cur.turns.length - 1], true); }
  }
  onlineSignaleUebernehmen(g);
}
/** Signale vom anderen Board uebernehmen, auch wenn sonst nichts neu ist: dort gezogen / dort wird korrigiert */
function onlineSignaleUebernehmen(g) {
  const G = onlG();
  if (G && g.online && G.online.id === g.online.id) {
    const gz = g.online.gezogen, lz = G.online.gezogen, me = ONL.st && ONL.st.site;
    if (gz && (!lz || (gz.leg || 0) > (lz.leg || 0) || ((gz.leg || 0) === (lz.leg || 0) && gz.n > lz.n))) G.online.gezogen = gz;
    G.online.korr = korrMerge(g);
    ONL.applying = true; if (G === GAME) store("dartrunde.current", GAME); else store("dartrunde.xg", XG); ONL.applying = false;
    // Ein anderes Board hat ein altes "korrigiert gerade" von hier zurueckgeschickt: sofort richtigstellen
    if (g.online.korr && g.online.korr.site === me && !ONL.korrAn) { onlLog("korr_echo_verworfen", {}); onlineQueue(); }
    onlineSignale();
  }
}
/** Spiele & Training online: neuer Stand vom anderen Board. Neue Pfeile wie echte Wuerfe abspielen, sonst uebernehmen. */
async function xApplyOnline(g) {
  if (!isOnlineX() || XG.online.id !== g.online.id) {
    if (XG && !XG.online && XG.turns.length && !XG.saved) {
      if (Date.now() - ONL.warnAt > 20000) { ONL.warnAt = Date.now(); toast("🌐 Ein Online-Spiel wartet. Erst das laufende Spiel hier beenden."); }
      return;
    }
    if (GAME && !GAME.online && GAME.legs.some((l) => l.turns.length) && !GAME.saved) {
      if (Date.now() - ONL.warnAt > 20000) { ONL.warnAt = Date.now(); toast("🌐 Ein Online-Spiel wartet. Erst das laufende Spiel hier beenden."); }
      return;
    }
    closeModal(); if (UI.showtime) FX.endShowtime(false);
    ONL.applying = true;
    try {
      if (isOnlineGame()) { if (!GAME.saved && gameState().matchWinner !== null) await onlineAutoSave(); GAME = null; saveCurrent(); }
      XG = { ...g, saved: false }; xBegin();
    } finally { ONL.applying = false; }
    toast("🌐 Online-Spiel gestartet: " + XDEFS[XG.kind].name + " · " + XG.players.map((p) => p.name).join(" · "));
    return;
  }
  if (g.online.vid) XG.online.vid = g.online.vid;
  if (onlSame(xSync(g), xSync(XG))) return;
  const extra = xExtra(XG, g);
  if (extra && extra.length && !UI.modal && !UI.showtime) {
    ONL.applying = true;
    try { for (const x of extra) xAddDart({ ...x.d }); } finally { ONL.applying = false; }
  } else if (!extra || extra.length) {
    const alt = XG, korr = korrMerge(g);
    ONL.applying = true;
    try { XG = { ...g, saved: alt.saved, result: alt.result }; XG.online.korr = korr; if (!extra) xKorrHinweis(alt, XG); xAfterChange(); }
    finally { ONL.applying = false; }
  }
  onlineSignaleUebernehmen(g);
}
/** Spiele & Training online: nach einer Korrektur am anderen Board zeigen, welche Pfeile sich geaendert haben */
function xKorrHinweis(alt, neu) {
  const wer = siteName((alt.online && alt.online.korr && alt.online.korr.site) || ""), C = xCompute(neu), out = [];
  C.turns.forEach((t) => (neu.turns[t.ti] || []).forEach((d, di) => { const o = (alt.turns[t.ti] || [])[di]; if (o && (o.s !== d.s || o.m !== d.m)) out.push(`${neu.players[t.pi].name}: ${label(o)} → ${label(d)}`); }));
  if (out.length) toast(`✏️ Korrigiert bei ${wer}: ${out.slice(0, 3).join(", ")}${out.length > 3 ? " …" : ""}`, 8000);
}
/** Online: auf Signale vom anderen Board reagieren (dort gezogen -> weiter; dort wird korrigiert -> kurze Pause). */
function onlineSignale() {
  const G = onlG(); if (!G) return;
  const o = G.online, me = ONL.st && ONL.st.site, gz = o.gezogen;
  if (G === GAME && UI.hold && UI.hold.remote && gz && gz.leg === UI.hold.leg && gz.n >= UI.hold.n) {
    ONL.applying = true; try { releaseHold(); } finally { ONL.applying = false; }
  }
  if (G === XG && XUI.hold && XUI.hold.remote && gz && gz.n >= XUI.hold.n) {
    ONL.applying = true; try { xRelease(); } finally { ONL.applying = false; }
  }
  const k = o.korr && o.korr.site !== me ? o.korr : null;
  const pause = UI.modal && UI.modal.kind === "fremdkorr";
  if (k && !pause && !UI.modal) {
    const bg = openModal(`<span class="eyebrow">Online · kurze Pause${k.wer ? " · Board " + esc(siteName(k.site)) : ""}</span><h2>⏸ ${esc(k.wer || siteName(k.site) + " korrigiert gerade")}</h2>
      <p class="muted" style="margin:0">Bitte kurz nicht werfen. Sobald drüben fertig korrigiert ist, geht es hier automatisch weiter, und du siehst, was geändert wurde.</p>
      <div class="actions"><button class="btn ghost" data-a="x">Trotzdem weiterspielen</button></div>`);
    UI.modal.kind = "fremdkorr"; pushState();
    bg.querySelector('[data-a="x"]').onclick = () => closeModal();
    clearTimeout(ONL.korrT); ONL.korrT = setTimeout(() => { if (UI.modal && UI.modal.kind === "fremdkorr") closeModal(); }, 180000);
  } else if (!k && pause) { clearTimeout(ONL.korrT); closeModal(); }
}
/** Online: Korrektur-Signal aus einem fremden Stand uebernehmen. Ueber das eigene Signal entscheidet nur dieses
 *  Board (ONL.korrAn). Sonst bleibt ein altes "korrigiert gerade" haengen, wenn ein anderes Board einen aelteren
 *  Stand zurueckschickt, und geht danach mit jedem eigenen Pfeil wieder an alle raus. */
function korrMerge(g) {
  const me = ONL.st && ONL.st.site, G = onlG(), mine = G && G.online.korr, k = g.online && g.online.korr;
  if (ONL.korrAn && me) return mine && mine.site === me ? mine : { site: me, t: Date.now() };
  return k && k.site !== me ? k : null;
}
/** Online: dieses Board korrigiert gerade (Korrigieren-Fenster offen) -> dem anderen Board Bescheid geben. */
function onlineKorr(an, wer) {
  const G = onlG(), sv = () => (G === GAME ? saveCurrent() : xSave());
  if (!G || !ONL.st || !ONL.st.site || ONL.applying) return;
  ONL.korrAn = !!an;
  const me = ONL.st.site, k = G.online.korr;
  if (an && !(k && k.site === me && (k.wer || "") === (wer || ""))) { G.online.korr = { site: me, t: Date.now(), ...(wer ? { wer } : {}) }; sv(); }
  else if (!an && k && k.site === me) { G.online.korr = null; sv(); }
}
/** Online: nach einer Korrektur am anderen Board zeigen, welche Pfeile sich geaendert haben. */
function korrHinweis(alt, neu) {
  const wer = siteName((alt.online && alt.online.korr && alt.online.korr.site) || "");
  const out = [];
  neu.legs.forEach((l, li) => {
    const a = alt.legs[li]; if (!a) return;
    (l.turns || []).forEach((t, ti) => {
      const ta = (a.turns || [])[ti]; if (!ta) return;
      t.darts.forEach((d, di) => { const o = ta.darts[di]; if (o && (o.s !== d.s || o.m !== d.m)) out.push(`${GAME.players[t.pi] ? GAME.players[t.pi].name : "?"}: ${label(o)} → ${label(d)}`); });
    });
  });
  if (out.length) toast(`✏️ Korrigiert bei ${wer}: ${out.slice(0, 3).join(", ")}${out.length > 3 ? " …" : ""}`, 8000);
}
async function onlineAutoSave() {
  try { await API.saveGame(buildPayload(GAME)); GAME.saved = true; HIST.drop(); HIST.load(); toast("Partie gespeichert"); } catch (e) { queueSave(buildPayload(GAME)); GAME.saved = true; }
}
/** Eigene Aenderung an den Gastgeber schicken (gebuendelt, immer nur eine unterwegs). */
function onlineQueue() {
  if (ONL.applying || isPhone() || !onlG() || !ONL.st || !ONL.st.role) return;
  ONL.dirty = true; clearTimeout(ONL.pushT); ONL.pushT = setTimeout(onlinePush, 60);
}
/** Online-Protokoll am Dart-PC: was der TV dabei gemacht hat (nie stoerend, Fehler egal). */
function onlLog(ev, f) { try { API.call("POST", "online/log", { ev, f: f || {} }).catch(() => {}); } catch (e) {} }
async function onlinePush() {
  if (ONL.busy || !ONL.dirty || !onlG()) return;
  ONL.busy = true; ONL.dirty = false;
  let retry = 0;
  try {
    const r = await API.call("POST", "online/state", { base: ONL.rev, game: onlG().kind ? xSync(onlG()) : onlG() });
    if (r.ok) ONL.rev = r.rev;
    else if (r.offline) { ONL.dirty = true; retry = 3000; }
    else { // gleichzeitig geaendert: wer weiter ist, gewinnt
      ONL.rev = r.rev;
      if (!r.game || onlPrefixAny(r.game, onlG())) { ONL.dirty = true; retry = 10; onlLog("konflikt_eigener_neu", { rev: r.rev }); }
      else if (onlG()) { onlLog("konflikt_fremder_gewinnt", { rev: r.rev }); ONL.busy = false; await applyOnline(r.game); }
    }
  } catch (e) { ONL.dirty = true; retry = 3000; onlLog("senden_fehler", { fehler: String(e && e.message || e) }); }
  ONL.busy = false;
  if (ONL.dirty) { clearTimeout(ONL.pushT); ONL.pushT = setTimeout(onlinePush, retry || 60); }
}
/** Spiel abbrechen: auch am anderen Board beenden. */
function onlineAbort(g) {
  if (!g || !g.online || !ONL.st || !ONL.st.role) return;
  API.call("POST", "online/state", { base: ONL.rev, game: { online: { id: g.online.id, aborted: true, by: ONL.st.site } } })
    .then((r) => { if (r.ok) ONL.rev = r.rev; }).catch(() => {});
}
/** TV: dauernd auf Neues vom anderen Board warten. */
async function onlineLoop() {
  if (ONL.loop || API.mode !== "server" || isPhone()) return;
  ONL.loop = true;
  await onlineStatus();
  for (;;) {
    try {
      const r = await API.call("GET", `online/state?since=${ONL.lver}&wait=10`);
      const changed = r.lver !== ONL.lver; ONL.lver = r.lver;
      if (r.role && ONL.conn !== null && r.connected !== ONL.conn) toast(r.connected ? "🌐 Wieder mit dem anderen Board verbunden" : "🌐 Verbindung zum anderen Board weg. Ich versuche es weiter …");
      ONL.conn = r.role ? r.connected : null;
      if (changed) await onlineStatus();
      if (r.role && r.game) {
        while (ONL.busy) await onlSleep(50);
        if (r.rev !== ONL.rev) {
          const G = onlG(), mine = !!G && G.online.id === (r.game.online || {}).id && !r.game.online.aborted && onlPrefixAny(r.game, G) && !onlSame(r.game, G.kind ? xSync(G) : G);
          ONL.rev = r.rev;
          if (mine && ONL.dirty) { /* eigener neuerer Stand ist schon unterwegs */ }
          else { if (ONL.dirty) onlLog("eigenes_verworfen", { rev: r.rev }); await applyOnline(r.game); }
        }
      }
      if (changed && location.hash === "#online" && ONL.view) ONL.view();
    } catch (e) { await onlSleep(3000); }
  }
}

// ---------- Ansicht: Online
VIEWS.online = async function () {
  const view = $("#view");
  const [plist] = await Promise.all([loadPlayers(), onlineStatus()]);
  if ((location.hash || "") !== "#online") return; // inzwischen woanders hin gewechselt
  const st = ONL.st;
  if (!st) { view.innerHTML = `<div class="setup"><section class="panel"><div class="empty">Online-Spiel geht nur mit dem Dart-PC, nicht in der Vorschau.</div></section></div>`; return; }
  const s = UI.setup;
  const foreign = new Set(st.remote_ids || []); // Konten fuer Spieler von anderen Boards
  const players = Object.values(plist).filter((p) => !foreign.has(p.id)).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const sites = Object.entries(st.sites || {}).sort((a, b) => (b[1].host ? 1 : 0) - (a[1].host ? 1 : 0));
  const total = sites.reduce((n, [, v]) => n + (v.players || []).length, 0);
  const upnpText = { ok: `✓ Port ${st.port} in der FritzBox freigegeben`, verboten: `Die FritzBox hat die automatische Freigabe abgelehnt. Bitte Port ${st.port} einmal von Hand freigeben (Anleitung im Chat).`, belegt: `Port ${st.port} ist in der FritzBox schon für ein anderes Gerät freigegeben.`, "kein-upnp": `Bitte Port ${st.port} in der FritzBox an den Dart-PC weiterleiten (Anleitung im Chat).`, "": "Prüfe die FritzBox …" }[st.upnp] || `Freigabe nicht geklappt (${esc(st.upnp)}). Bitte Port ${st.port} von Hand freigeben.`;
  const wa = st.invite ? "https://wa.me/?text=" + encodeURIComponent(`Dart online gegen ${st.name}! Öffne bei dir Dartrunde > Online > Mitspielen und füg diesen Code ein:\n\n${st.invite}`) : "";
  const siteCard = ([k, v]) => `<div class="item"><span class="t"><b>${esc(v.name)}</b> <span class="muted">${v.host ? "· Gastgeber" : ""}${k === st.site ? " · ihr" : ""}</span>
      <span style="color:${v.online ? "var(--good,#5fe0a0)" : "#ff6b7a"}">${v.online ? "● verbunden" : "● nicht erreichbar"}</span></span>
      <span class="row">${(v.players || []).length ? v.players.map((p) => `<span class="chip" style="pointer-events:none">${avatar(k === st.site ? p.rid : p.id, p.name, "sm")}${esc(p.name)}</span>`).join("") : `<span class="muted">noch niemand ausgewählt</span>`}</span></div>`;
  if (!st.role) {
    view.innerHTML = `<div class="setup">
      <div class="setup-hero"><div class="stack" style="gap:6px"><span class="eyebrow">Online-Spiel · Board gegen Board</span><h1>Gegen eure Leute <em>bei sich zu Hause</em></h1></div></div>
      <section class="panel stack"><h2 class="h3">Gastgeber sein</h2>
        <p class="muted">Euer Dart-PC öffnet das Spiel. Du bekommst einen Einladungscode, den du per WhatsApp verschickst. Jeder wirft an seinem eigenen Board, die Kameras zählen dort.</p>
        <div class="field"><span class="label">So heißt euer Board bei den anderen</span><div class="row"><input type="text" id="onName" maxlength="30" value="${esc(st.name)}" style="flex:1"><button class="btn" type="button" id="onNameSave">Speichern</button></div></div>
        <div class="field"><span class="label">MyFRITZ-Adresse (freiwillig)</span><input type="text" id="onAddr" maxlength="100" placeholder="z. B. abcd1234efgh5678.myfritz.net" value="${esc(st.addr)}" autocomplete="off">
          <span class="hint">Ohne Adresse steht eure aktuelle Internet-Adresse im Code. Die wechselt bei der Telekom ab und zu, dann einfach einen neuen Code schicken.</span></div>
        <button class="btn gold big" id="onHost">Online-Spiel öffnen</button>
      </section>
      <section class="panel stack"><h2 class="h3">Bei jemandem mitspielen</h2>
        <p class="muted">Den Einladungscode aus WhatsApp kopieren und hier einfügen.</p>
        <input type="text" id="onCode" placeholder="DR1.…" autocomplete="off" spellcheck="false">
        <button class="btn gold big" id="onJoin">Verbinden</button>
      </section></div>`;
    $("#onNameSave").onclick = () => boardNameSpeichern($("#onName").value).then(() => VIEWS.online());
    $("#onHost").onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = "Öffne …";
      try { ONL.st = await API.call("POST", "online/host", { name: $("#onName").value, addr: $("#onAddr").value }); toast("🌐 Online-Spiel ist offen"); } catch (err) { toast(err.message); }
      VIEWS.online();
    };
    $("#onJoin").onclick = async (e) => {
      const code = $("#onCode").value.trim(); if (!code) { toast("Erst den Code einfügen."); return; }
      e.target.disabled = true; e.target.textContent = "Verbinde …";
      try { ONL.st = await API.call("POST", "online/join", { code, name: SETTINGS.online_name || undefined }); toast("🌐 Verbunden mit " + (ONL.st.peer || "dem Gastgeber")); }
      catch (err) { toast(err.message); }
      VIEWS.online();
    };
    return;
  }
  const mine = new Set(st.players || []);
  if (!s.onlTeamMode) s.onlTeamMode = "los";
  const oseg = (key, opts) => Object.entries(opts).map(([k, l]) => `<button type="button" data-oset="${key}" data-val="${k}" aria-pressed="${String("false" in opts ? !!s[key] : s[key]) === k}">${l}</button>`).join("");
  const boards = sites.filter(([, v]) => (v.players || []).length).length;
  // Teams: auslosen oder selbst einteilen, egal an welchem Board jemand steht (vorbelegt: Board gegen Board)
  const allP = sites.flatMap(([k, v]) => (v.players || []).map((p) => ({ k: k + ":" + p.rid, name: p.name })));
  const teamOf = onlTeamOf(sites);
  const teamOk = total >= 3 && (s.onlTeamMode !== "selbst" || [0, 1].every((t) => allP.some((p) => teamOf(p.k) === t)));
  const okind = XDEFS[s.onlKind] ? s.onlKind : "x01", xo = okind === "x01" ? {} : xOpts(okind, (XUI.setup.opts || {})[okind]);
  view.innerHTML = `<div class="setup">
    <div class="setup-hero"><div class="stack" style="gap:6px"><span class="eyebrow">Online-Spiel · ${st.role === "host" ? "ihr seid Gastgeber" : "verbunden mit " + esc(st.peer || "dem Gastgeber")}</span>
      <h2>${st.connected ? "Board gegen Board" : "Verbindung wird gesucht …"}</h2>${st.error ? `<p class="muted" style="color:#ff9ab0">${esc(st.error)}</p>` : ""}</div>
      <div class="row">${onlG() && !isPhone() ? `<button class="btn" id="onResume">Zum Spiel</button>` : ""}<button class="btn ghost" id="onStop">Online beenden</button></div></div>
    ${st.role === "host" ? `<section class="panel stack"><h2 class="h3">Einladung</h2>
      ${st.invite ? `<input type="text" id="onInvite" readonly value="${esc(st.invite)}" spellcheck="false">
        <div class="row"><button class="btn" id="onCopy">Kopieren</button><a class="btn gold" href="${esc(wa)}" target="_blank" rel="noopener">Per WhatsApp schicken</a><button class="btn ghost" id="onNewKey">Neuer Code</button></div>`
        : `<div class="empty">Eure Internet-Adresse ist noch nicht bekannt. Trag unten die MyFRITZ-Adresse ein.</div>`}
      ${st.relay ? `<span class="hint">${st.relay_ok ? "✓ Über den Vermittler erreichbar, ohne Portfreigabe. Ende-zu-Ende verschlüsselt: der Vermittler sieht weder Namen noch Spielstand." : st.relay_err ? "Vermittler gerade nicht erreichbar: " + esc(st.relay_err) + " Ich versuche es weiter." : "Verbinde mit dem Vermittler …"}</span>` : `<span class="hint">${upnpText}${st.tls ? " · verschlüsselt" : " · nur signiert (Verschlüsselung lädt beim nächsten Start)"}</span>`}
      ${st.relay ? "" : `<div class="row"><input type="text" id="onAddr" maxlength="100" placeholder="MyFRITZ-Adresse (freiwillig)" value="${esc(st.addr)}" style="flex:1" autocomplete="off"><button class="btn" id="onAddrSave">Übernehmen</button></div>`}
    </section>` : ""}
    <section class="panel stack"><h2 class="h3">Boards</h2><div class="list">${sites.length ? sites.map(siteCard).join("") : `<div class="empty">Noch niemand verbunden.</div>`}</div>
      ${st.role === "host" && sites.length < 2 ? `<span class="hint">Sobald deine Leute den Code eingeben, tauchen sie hier auf.</span>` : ""}</section>
    <section class="panel stack"><div class="row" style="justify-content:space-between"><h2 class="h3">Wer spielt bei euch?</h2><span class="hint">Antippen</span></div>
      <div class="chips">${players.map((p) => `<button type="button" class="chip" data-onp="${p.id}" aria-pressed="${mine.has(p.id)}">${avatar(p.id, p.name, "sm")}${esc(p.name)}</button>`).join("")}</div></section>
    <section class="panel stack"><h2 class="h3">Spiel</h2>
      ${st.role === "host" ? `<div class="chips">${["x01", ...XORDER.spiel, ...XORDER.training].map((k) => `<button type="button" class="chip" data-onk="${k}" aria-pressed="${okind === k}">${k === "x01" ? "🎯 " + s.start : XDEFS[k].icon + " " + esc(XDEFS[k].name)}</button>`).join("")}</div>
        ${okind === "x01" ? (!UI.onRules ? `<div class="rulesum"><span class="tag gold">${s.start}</span><span class="tag">${OUT_NAME[s.outMode]}</span>${s.inMode !== "straight" ? `<span class="tag">${MODES[s.inMode]} In</span>` : ""}<span class="tag">First to ${s.legsToWin}</span>${s.teams ? `<span class="tag">Teams${s.onlTeamMode === "selbst" ? "" : " ausgelost"}</span>` : ""}${s.wheel ? `<span class="tag">🍀 Glücksrad</span>` : ""}<button type="button" class="btn ghost" id="onRulesOpen">Ändern</button></div>`
          : `<div class="field"><span class="label">Spielart</span><div class="seg">${oseg("teams", { false: "Jeder für sich", true: "Teams" })}</div></div>
          ${s.teams ? `<div class="field"><span class="label">Teams</span><div class="seg">${oseg("onlTeamMode", { los: "Auslosen", selbst: "Selbst einteilen" })}</div>
            ${s.onlTeamMode === "selbst" ? `<div class="chips">${allP.map((p) => `<button type="button" class="chip" data-oteam="${esc(p.k)}" aria-pressed="${teamOf(p.k) === 1}">${esc(p.name)} · Team ${teamOf(p.k) + 1}</button>`).join("")}</div>` : ""}
            <span class="hint">${total < 3 ? "Für Teams mindestens drei Spieler auswählen." : !teamOk ? "Jedes Team braucht mindestens einen Spieler." : s.onlTeamMode === "selbst" ? "Antippen wechselt das Team. Im Team wird reihum geworfen." : "Zwei Teams werden beim Start ausgelost. Im Team wird reihum geworfen."}</span></div>` : ""}
          <div class="field"><span class="label">Startpunkte</span><div class="seg">${oseg("start", { 301: "301", 501: "501", 701: "701" })}</div></div>
          <div class="field"><span class="label">Check-out</span><div class="seg">${oseg("outMode", { straight: "Single Out", double: "Double Out", master: "Master Out" })}</div></div>
          <div class="field"><span class="label">Check-in</span><div class="seg">${oseg("inMode", { straight: "Single In", double: "Double In", master: "Master In" })}</div></div>
          <div class="field"><span class="label">Anwurf</span><div class="seg">${oseg("wheel", { false: "Ausgelost", true: "🍀 Glücksrad" })}</div>${s.wheel ? `<span class="hint">Das Rad dreht auf allen Fernsehern gleich.</span>` : ""}</div>
          <div class="field"><span class="label">Legs zum Sieg</span><div class="row"><button class="iconbtn" id="onLegM">−</button><b>${s.legsToWin}</b><button class="iconbtn" id="onLegP">＋</button></div></div>
          <div class="row"><button type="button" class="btn ghost" id="onRulesClose">Fertig</button></div>`)
        : XDEFS[okind].opts.filter((x) => !x.when || x.when(xo)).map((x) => `<div class="field"><span class="label">${esc(x.label)}</span><div class="seg">${Object.entries(x.choices).map(([v, l]) => `<button type="button" data-xopt="${x.key}" data-val="${v}" aria-pressed="${xo[x.key] === v}">${esc(l)}</button>`).join("")}</div></div>`).join("")}
        <button class="btn gold big" id="onGo" ${total >= 2 && boards >= 2 && (okind !== "x01" || !s.teams || teamOk) ? "" : "disabled"}>Spiel starten</button>
        <span class="hint">Reihenfolge wird ausgelost, die Boards wechseln sich ab.${okind === "x01" ? ` Alle starten mit ${s.start}.` : ""}</span>`
        : `<div class="empty">Der Gastgeber startet das Spiel. Dann geht es hier am TV von selbst los.</div>`}</section>
  </div>`;
  const re = () => VIEWS.online();
  $("#onStop").onclick = async () => { if (!confirm("Online-Spiel beenden? Die anderen werden getrennt.")) return; try { ONL.st = await API.call("POST", "online/stop", {}); } catch (e) { toast(e.message); } re(); };
  if ($("#onResume")) $("#onResume").onclick = () => { location.hash = isOnlineX() ? "#xspiel" : "#spiel"; };
  if ($("#onCopy")) $("#onCopy").onclick = () => {
    const i = $("#onInvite"); i.select(); i.setSelectionRange(0, 9999);
    let ok = false; try { ok = document.execCommand("copy"); } catch (e) { /* alt */ }
    if (!ok && navigator.clipboard) navigator.clipboard.writeText(i.value).then(() => toast("Code kopiert")).catch(() => toast("Bitte den markierten Code lange drücken und kopieren."));
    else toast(ok ? "Code kopiert" : "Bitte den markierten Code lange drücken und kopieren.");
  };
  if ($("#onNewKey")) $("#onNewKey").onclick = async () => { if (!confirm("Neuen Code erzeugen? Wer schon verbunden ist, muss den neuen Code eingeben.")) return; try { await API.call("POST", "online/newkey", {}); } catch (e) { toast(e.message); } re(); };
  if ($("#onAddrSave")) $("#onAddrSave").onclick = async () => { try { ONL.st = await API.call("POST", "online/host", { addr: $("#onAddr").value, open: false }); } catch (e) { toast(e.message); } re(); };
  view.querySelectorAll("[data-onp]").forEach((b) => b.onclick = async () => {
    const id = +b.dataset.onp; mine.has(id) ? mine.delete(id) : mine.add(id);
    b.setAttribute("aria-pressed", mine.has(id));
    try { ONL.st = await API.call("POST", "online/players", { ids: [...mine] }); } catch (e) { toast(e.message); }
    re();
  });
  view.querySelectorAll("[data-oset]").forEach((b) => b.onclick = () => { const k = b.dataset.oset; s[k] = k === "start" ? +b.dataset.val : k === "teams" || k === "wheel" ? b.dataset.val === "true" : b.dataset.val; saveSetup(); re(); });
  view.querySelectorAll("[data-oteam]").forEach((b) => b.onclick = () => { const k = b.dataset.oteam; s.onlTeams = { ...(s.onlTeams || {}), [k]: 1 - teamOf(k) }; saveSetup(); re(); });
  if ($("#onRulesOpen")) $("#onRulesOpen").onclick = () => { UI.onRules = true; re(); };
  if ($("#onRulesClose")) $("#onRulesClose").onclick = () => { UI.onRules = false; re(); };
  view.querySelectorAll("[data-onk]").forEach((b) => b.onclick = () => { s.onlKind = b.dataset.onk; saveSetup(); re(); });
  view.querySelectorAll("[data-xopt]").forEach((b) => b.onclick = () => { XUI.setup.opts = { ...(XUI.setup.opts || {}), [okind]: { ...xo, [b.dataset.xopt]: b.dataset.val } }; xSaveSetup(); re(); });
  if ($("#onLegM")) $("#onLegM").onclick = () => { s.legsToWin = Math.max(1, s.legsToWin - 1); saveSetup(); re(); };
  if ($("#onLegP")) $("#onLegP").onclick = () => { s.legsToWin = Math.min(11, s.legsToWin + 1); saveSetup(); re(); };
  if ($("#onGo")) $("#onGo").onclick = () => onlineStartGame();
  // Neue Mitspieler / Verbindung live anzeigen (nicht waehrend getippt wird)
  ONL.view = () => { const a = document.activeElement; if (location.hash === "#online" && !(a && a.tagName === "INPUT" && view.contains(a))) VIEWS.online(); };
  clearInterval(ONL.viewT);
  ONL.viewT = setInterval(async () => {
    if (location.hash !== "#online") return clearInterval(ONL.viewT);
    const before = JSON.stringify(ONL.st); await onlineStatus(); if (JSON.stringify(ONL.st) !== before) ONL.view();
  }, isPhone() ? 2500 : 5000);
};
/** Online-Teams selbst eingeteilt: Team 0/1 je Spieler ("site:rid"), sonst Board 1 gegen Board 2 (bei mehr Boards abwechselnd) */
function onlTeamOf(sites) {
  const bi = {}; sites.slice().sort((a, b) => (b[1].host ? 1 : 0) - (a[1].host ? 1 : 0)).filter(([, v]) => (v.players || []).length).forEach(([k], i) => { bi[k] = i % 2; });
  const t = UI.setup.onlTeams || {};
  return (key) => t[key] === 0 || t[key] === 1 ? t[key] : bi[key.split(":")[0]] || 0;
}
function onlineStartGame() {
  const st = ONL.st, s = UI.setup;
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const lists = shuffle(Object.entries(st.sites).filter(([, v]) => v.players.length).map(([k, v]) => shuffle(v.players.map((p) => ({ id: k === st.site ? p.rid : p.id, name: p.name, site: k, rid: p.rid })))));
  const players = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) lists.forEach((l) => { if (l[i]) players.push(l[i]); });
  if (players.length < 2 || players.some((p) => !p.id)) { toast("Spieler werden noch angelegt, gleich nochmal."); onlineStatus(); return; }
  const kind = XDEFS[s.onlKind] ? s.onlKind : null;
  if (kind) { // Spiele & Training online
    const opts = xOpts(kind, (XUI.setup.opts || {})[kind]);
    if (isPhone()) { remoteSend({ type: "xonline", kind, opts, players }).then(() => { location.hash = "#handy"; }); return; }
    closeModal(); Sound.unlock(); xStart(kind, opts, players, true); return;
  }
  // Teams online: ausgelost oder selbst eingeteilt, Mitglieder koennen an verschiedenen Boards stehen
  let ps = players;
  if (s.teams) {
    const teamOf = onlTeamOf(Object.entries(st.sites)), los = s.onlTeamMode !== "selbst";
    const pool = los ? shuffle(players.slice()) : players;
    const tl = [0, 1].map((t) => pool.filter((p, i) => (los ? i % 2 : teamOf(p.site + ":" + p.rid)) === t));
    if (players.length < 3 || tl.some((l) => !l.length)) { toast("Für Teams mindestens drei Spieler und in jedem Team einen."); return; }
    ps = shuffle(tl).map((l) => ({ id: null, name: l.map((m) => m.name).join(" & "), members: l }));
  }
  // Gluecksrad: der Gastgeber lost aus, alle Fernseher zeigen dasselbe Rad (gameIntro)
  let wheel = null;
  if (s.wheel) { const k = Math.floor(Math.random() * ps.length); wheel = { names: ps.map((p) => p.name), k }; ps = ps.slice(k).concat(ps.slice(0, k)); }
  if (!isPhone() && isOnlineX()) { ONL.applying = true; XG = null; xSave(); ONL.applying = false; }
  const g = {
    settings: { start: s.start, inMode: s.inMode, outMode: s.outMode, legsToWin: s.legsToWin, ...(s.teams ? { teams: true } : {}), ...(s.wheel ? { wheel: true } : {}) },
    players: ps, legs: [{ starter: 0, turns: [] }], started: Date.now(), saved: false,
    online: { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }, ...(wheel ? { wheel } : {}),
  };
  if (isPhone()) { remoteSend({ type: "start", game: g }).then(() => { location.hash = "#handy"; }); return; }
  closeModal(); GAME = g; saveCurrent(); location.hash = "#spiel"; gameIntro();
}


// ------------------------------------------------------------ Profil eines Online-Spielers mit Konto
// Spieler vom anderen Board: hier kennt man nur die Online-Partien. Ihr Konto zeigt die echten Zahlen, soweit sie es
// fuer dich freigeben (am Handy dein Konto, am TV der Besitzer). Darunter: Freundschaftsanfrage von deinem Konto.
async function onlineProfil(view, pid) {
  const p = PLAYERS[pid] || { name: "" };
  view.innerHTML = `<div class="stack profil"><a href="#spieler" class="back">← Alle Spieler</a><div class="empty">Profil wird aus dem Konto geladen …</div></div>`;
  let r;
  try { r = await API.call("GET", `online-profil/${pid}`); } catch (e) { r = { fehler: e.message }; }
  if (location.hash !== `#profil/${pid}`) return;
  const s = r.s, d = (n) => (s && s.spiele ? fmt1(n) : "–");
  const kz = s ? [["Average", d(s.average)], ["First 9", d(s.first9)], ["Siege", `${s.siege} von ${s.spiele}`],
    ["Doppelquote", s.checkout_rate ? s.checkout_rate.toLocaleString("de-DE") + " %" : "–"], ["180er", s.s180], ["140+", s.s140],
    ["Höchstes Finish", s.high_finish || "–", 1], ["Bestes Leg", s.best_leg ? s.best_leg + " Darts" : "–", 1]] : [];
  const pts = s ? (s.verlauf || []).slice(-20).map((v) => ({ label: v.tag.slice(8, 10) + "." + v.tag.slice(5, 7), v: v.average, sub: `${v.spiele} Spiele` })) : [];
  const boards = s ? (s.boards || []).map((b) => esc(b.name)).join(", ") : "";
  const knopf = r.fehler ? "" : !r.konto_da ? `<span class="hint">Für eine Freundschaftsanfrage melde dich mit deinem Konto an.</span>`
    : r.ich ? "" : r.freund ? `<span class="hint">✓ Ihr seid Freunde.</span>` : r.angefragt ? `<span class="hint">Anfrage geschickt. ${esc(r.name || p.name)} muss sie noch annehmen.</span>`
    : `<button class="btn" type="button" id="oAnfrage">Freundschaftsanfrage schicken</button>`;
  view.innerHTML = `
  <div class="stack profil">
    <div class="profilehead">
      <span class="avbtn">${avatar(pid, p.name, "xl")}</span>
      <div class="stack" style="gap:6px"><a href="#spieler" class="back">← Alle Spieler</a><h1 class="pname">${esc(r.name || p.name)} <span class="otag">Online</span></h1>
        <span class="muted">${s ? `${s.spiele} Spiele${boards ? " an " + boards : ""} · Ø ${d(s.average)} · aus dem Konto` : "Spielt an einem anderen Board"}</span></div>
    </div>
    ${r.fehler ? `<div class="empty">Das Konto ist gerade nicht erreichbar: ${esc(r.fehler)}</div>` : ""}
    ${s ? `<section class="panel stack"><h2 class="h3">Kennzahlen</h2>
      <dl class="pkz">${kz.map(([n, w, gold]) => `<div><dt>${n}</dt><dd${gold ? ' class="gold"' : ""}>${w}</dd></div>`).join("")}</dl></section>
    <section class="panel stack"><h2 class="h3">Average je Abend</h2>${lineChartSVG(pts)}</section>`
    : !r.fehler ? `<div class="empty">${esc(r.name || p.name)} zeigt die Statistik nur Freunden.</div>` : ""}
    ${knopf ? `<section class="panel stack">${knopf}</section>` : ""}
  </div>`;
  const b = $("#oAnfrage");
  if (b) b.onclick = async () => {
    b.disabled = true;
    try {
      const a = await API.call("POST", `online-profil/${pid}/anfrage`, {});
      toast(a.stand === "freunde" ? "Ihr seid jetzt Freunde" : a.stand === "schon" ? "Ihr seid schon Freunde" : "Anfrage geschickt");
      onlineProfil(view, pid);
    } catch (e) { b.disabled = false; toast(e.message); }
  };
}
