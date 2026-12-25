"use strict";
/* =====================================================================
   Dartrunde – Spiel-App. Laeuft mit dem lokalen Python-Server
   (Daten in SQLite) oder ohne Server im Vorschau-Modus (Browser-Speicher).
   ===================================================================== */

// ------------------------------------------------------------ Helfer
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt1 = (n) => (n || 0).toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function store(key, val) {
  try {
    if (val === undefined) return JSON.parse(localStorage.getItem(key) || "null");
    if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val));
  } catch (e) { return null; }
}
function toast(msg, ms = 2200) {
  document.querySelectorAll(".toast").forEach((o) => o.remove()); // immer nur ein Hinweis, nie uebereinander
  const t = document.createElement("div"); t.className = "toast"; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), ms);
}

// ------------------------------------------------------------ Regeln
const SEG_ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const MODES = { straight: "Straight", double: "Double", master: "Master" };
const val = (d) => d.s * d.m;
const label = (d) => d.s === 0 ? "Miss" : d.s === 25 ? (d.m === 2 ? "Bull" : "25") : (d.m === 3 ? "T" : d.m === 2 ? "D" : "") + d.s;
// ---------- Unsichere Pfeile: Kameras uneinig oder nur eine Kamera und Pfeil direkt am Draht
const DOUBT_MM = 3.0;
const RINGS_MM = [6.35, 15.9, 97.5, 107, 161.5, 170.5];   // Wertungsgrenzen wie camera.py (W_TIN ... W_DOUT)
function scoreMM(x, y) {
  const r = Math.hypot(x, y);
  if (r <= RINGS_MM[0]) return { s: 25, m: 2 };
  if (r <= RINGS_MM[1]) return { s: 25, m: 1 };
  if (r > RINGS_MM[5]) return { s: 0, m: 1 };
  const ang = ((Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360;
  const s = SEG_ORDER[Math.floor(((ang + 9) % 360) / 18)];
  return { s, m: r > RINGS_MM[2] && r <= RINGS_MM[3] ? 3 : r > RINGS_MM[4] ? 2 : 1 };
}
const sameField = (a, b) => a.s === b.s && (a.m === b.m || a.s === 0);
/** Liefert null (sicher) oder { s, m } = zweitwahrscheinlichstes Feld bzw. {} wenn unklar. */
function dartDoubt(ev) {
  if (ev.x === undefined) return null;
  // Neuere camera.py liefert conf (0..1) und alt selbst: gelb ab conf <= 0.5
  if (typeof ev.conf === "number") {
    if (ev.conf > 0.5 && !ev.unsicher) return null;
    return ev.alt && ev.alt.s !== undefined && !sameField(ev.alt, ev) ? { s: +ev.alt.s, m: ev.alt.s === 0 ? 1 : +ev.alt.m } : {};
  }
  const fin = { s: ev.s, m: ev.m };
  const ok = (ev.raw || []).filter((e) => e.ok && e.board);
  const votes = {};
  let agree = 0;
  for (const e of ok) {
    const sc = scoreMM(e.board[0], e.board[1]);
    if (sameField(sc, fin)) { agree++; continue; }
    const k = sc.s + ":" + sc.m; votes[k] = (votes[k] || 0) + 1;
  }
  const top = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
  if (top) { const [s, m] = top[0].split(":").map(Number); return { s, m }; }
  // Naechster Draht: Ring (radial) oder Segmentgrenze (quer)
  const x = ev.x, y = ev.y, r = Math.hypot(x, y);
  let best = Infinity, alt = null;
  for (const R of RINGS_MM) {
    const dd = Math.abs(r - R); if (dd < best && r > 0) { best = dd; const rr = r < R ? R + 1 : R - 1; alt = scoreMM(x * rr / r, y * rr / r); }
  }
  if (r > 15.9 && r <= 171) {
    const ang = ((Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360, off = (ang + 9) % 18;
    const toEdge = Math.min(off, 18 - off), arc = r * Math.sin(toEdge * Math.PI / 180);
    if (arc < best) { best = arc; const a2 = (ang + (off < 9 ? -(off + 1.5) : (18 - off + 1.5))) * Math.PI / 180; alt = scoreMM(r * Math.sin(a2), -r * Math.cos(a2)); }
  }
  if (ev.unsicher) return alt && !sameField(alt, fin) ? alt : {};
  if (agree >= 2) return null; // zwei Kameras sehen dasselbe Feld: sicher genug
  return best < DOUBT_MM && alt && !sameField(alt, fin) ? alt : null;
}
const doubtAlt = (d) => d && d.doubt && d.doubt.s !== undefined ? d.doubt : null;
/** Gelbe Markierungen weg (Pfeile gezogen = gilt als richtig erkannt). */
function clearDoubts() {
  if (!GAME) return;
  let n = 0;
  for (const leg of GAME.legs) for (const t of leg.turns) for (const d of t.darts) if (d.doubt) { delete d.doubt; n++; }
  if (n) saveCurrent();
}
/** Den zuletzt unsicher erkannten Pfeil der laufenden Runde auf die Alternative stellen (Taste A / Handy). */
function takeAlt() {
  if (!GAME) return false;
  const legIdx = GAME.legs.length - 1, leg = GAME.legs[legIdx];
  for (let ti = leg.turns.length - 1; ti >= Math.max(0, leg.turns.length - 1); ti--) {
    const t = leg.turns[ti];
    for (let di = t.darts.length - 1; di >= 0; di--) { const a = doubtAlt(t.darts[di]); if (a) return setDart(legIdx, ti, di, { s: a.s, m: a.m }); }
  }
  toast("Kein unsicherer Pfeil in dieser Runde."); return false;
}
const qualifies = (d, mode) => d.s > 0 && (mode === "straight" || (mode === "double" ? d.m === 2 : d.m >= 2));
function oneDartFinish(rem, mode) {
  if (mode === "double") return rem === 50 || (rem > 0 && rem <= 40 && rem % 2 === 0);
  if (mode === "master") return rem === 50 || (rem > 0 && rem <= 40 && rem % 2 === 0) || (rem > 0 && rem <= 60 && rem % 3 === 0);
  return false;
}

/** Bewertet eine Aufnahme (bis 3 Darts). */
function evalTurn(darts, remBefore, openedBefore, st) {
  let rem = remBefore, opened = openedBefore, score = 0, dbl = 0, bust = false, checkout = false, used = 0;
  for (const d of darts) {
    used++;
    if (!opened) {
      if (qualifies(d, st.inMode)) opened = true; else continue;
    }
    if (oneDartFinish(rem, st.outMode)) dbl++;
    const nr = rem - val(d);
    const minLeft = st.outMode === "straight" ? 0 : 2;
    if (nr < 0 || (nr > 0 && nr < minLeft) || (nr === 0 && !qualifies(d, st.outMode))) { bust = true; break; }
    rem = nr; score += val(d);
    if (rem === 0) { checkout = true; break; }
  }
  if (!bust && !checkout) used = darts.length;
  if (bust) return { score: 0, rem: remBefore, opened: openedBefore, bust, checkout: false, dbl, used };
  return { score, rem, opened, bust, checkout, dbl, used };
}

/** Rechnet ein Leg komplett durch. */
function computeLeg(leg, n, st) {
  const p = Array.from({ length: n }, () => ({ rem: st.start, opened: st.inMode === "straight", darts: 0, pts: 0, turns: 0, last: null }));
  const turns = [];
  let winner = null;
  for (const t of leg.turns) {
    const ps = p[t.pi];
    const r = evalTurn(t.darts, ps.rem, ps.opened, st);
    const complete = r.bust || r.checkout || t.darts.length >= 3;
    const info = { pi: t.pi, remBefore: ps.rem, ...r, complete, darts: t.darts, turnNo: ps.turns + 1 };
    turns.push(info);
    if (complete) {
      ps.turns++; ps.darts += t.darts.length; ps.pts += r.score; ps.rem = r.rem; ps.opened = r.opened; ps.last = info;
      if (r.checkout) { winner = t.pi; break; }
    } else {
      ps.live = info;
    }
  }
  let cur = null;
  if (winner === null) {
    const last = turns[turns.length - 1];
    cur = !last ? leg.starter : (!last.complete ? last.pi : (last.pi + 1) % n);
  }
  return { players: p, turns, winner, cur };
}

/** Raeumt ein Leg nach einer Korrektur auf: ueberzaehlige Darts weg, Luecken mit Miss fuellen. */
function normalizeLeg(leg, n, st) {
  const p = Array.from({ length: n }, () => ({ rem: st.start, opened: st.inMode === "straight" }));
  for (let i = 0; i < leg.turns.length; i++) {
    const t = leg.turns[i], ps = p[t.pi];
    let r = evalTurn(t.darts, ps.rem, ps.opened, st);
    if (r.used < t.darts.length) t.darts.length = r.used;
    const isLast = i === leg.turns.length - 1;
    if (!isLast && !r.bust && !r.checkout && t.darts.length < 3) {
      while (t.darts.length < 3) t.darts.push({ s: 0, m: 1, auto: true });
      r = evalTurn(t.darts, ps.rem, ps.opened, st);
      if (r.used < t.darts.length) t.darts.length = r.used;
    }
    ps.rem = r.rem; ps.opened = r.opened;
    if (r.checkout) { leg.turns.length = i + 1; break; }
  }
}

// Checkout-Wege
const ALL_DARTS = (() => {
  const a = [];
  for (let s = 1; s <= 20; s++) a.push({ s, m: 1 }, { s, m: 2 }, { s, m: 3 });
  a.push({ s: 25, m: 1 }, { s: 25, m: 2 });
  return a;
})();
const DBL_PREF = [20, 16, 8, 18, 12, 10, 14, 4, 6, 2, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1];
function finishRank(d, outMode) {
  if (outMode === "straight") { // Single Out: das breite Single-Feld ist das leichteste Ziel
    if (d.s === 25) return d.m === 2 ? 26 : 18;
    if (d.m === 1) return (20 - d.s) * 0.2;
    if (d.m === 3) return 8 + (20 - d.s) * 0.4;
    return 6 + DBL_PREF.indexOf(d.s) * 0.4;
  }
  if (d.s === 25) return d.m === 2 ? 12 : 30;
  if (d.m === 2) return DBL_PREF.indexOf(d.s);
  if (d.m === 3) return 14 + (20 - d.s) * 0.5;
  return 16 + (20 - d.s) * 0.3;
}
function setupRank(d) {
  if (d.s === 25) return d.m === 2 ? 9 : 7;
  if (d.m === 3) return (20 - d.s) * 0.6;
  if (d.m === 1) return 1 + (20 - d.s) * 0.6;
  return 6 + (20 - d.s) * 0.4;
}
const _coMemo = new Map();
/** Bis zu drei Wege zum Checkout, der beste zuerst. Jeder Weg ist eine Liste von Darts. */
// ---------- Persoenliche Rekorde (beste Runde, hoechstes Finish, kuerzestes Leg) aus allen gespeicherten Partien
const PB = {}; // pid -> { turn, finish, leg, games }
function computePBs(games) {
  for (const k of Object.keys(PB)) delete PB[k];
  for (const g of games || []) {
    for (const p of g.players || []) { const r = PB[p.id] || (PB[p.id] = { turn: 0, finish: 0, leg: 0, games: 0 }); r.games++; }
    for (const leg of g.legs || []) {
      if (leg.winner_id != null && leg.winner_darts) { const r = PB[leg.winner_id]; if (r && (!r.leg || leg.winner_darts < r.leg)) r.leg = leg.winner_darts; }
      for (const t of leg.turns || []) {
        const r = PB[t.player_id]; if (!r || t.bust) continue;
        if (t.score > r.turn) r.turn = t.score;
        if (t.checkout && t.score > r.finish) r.finish = t.score;
      }
    }
  }
}
/** Live im Spiel: neuer persoenlicher Rekord? Liefert Texte und merkt sich den neuen Wert (kein Doppel-Jubel). */
function checkPB(pid, kind, val) {
  const r = PB[pid]; if (!r || r.games < 2 || !val) return null; // erst ab der dritten Partie gibt es etwas zu knacken
  if (kind === "leg" ? (r.leg && val < r.leg) : val > r[kind]) {
    const old = r[kind]; r[kind] = val;
    if (!old) return null;
    return kind === "turn" ? `Beste Runde: ${val} (bisher ${old})` : kind === "finish" ? `Höchstes Finish: ${val} (bisher ${old})` : `Kürzestes Leg: ${val} Darts (bisher ${old})`;
  }
  return null;
}
function celebratePB(who, text, delay) {
  if (!text) return;
  let wait = 0;
  const fire = () => {
    // laengere Finish-Show mit Video: Rekord erst danach zeigen (hoechstens 8 s warten)
    if (UI.showtime && UI.showtime.el && UI.showtime.el.classList.contains("vid") && wait++ < 16) return setTimeout(fire, 500);
    FX.banner("Persönlicher Rekord!", `${who.name} · ${text}`, "", 3200);
    if (SETTINGS.effects_enabled) FX.confetti(140);
    Sound.fanfare && Sound.fanfare();
    Caller.call("pb", { p: who });
  };
  setTimeout(fire, delay);
}

// ---------- Persoenlicher Checkout: Wege enden bevorzugt auf dem Doppel, das der Spieler am besten trifft
const FAVDBL = {}; // pid -> [{ n, rate }] (beste zuerst)
const FAV_MIN_ATT = 8, FAV_MIN_HIT = 3;
function computeFavDoubles(games) {
  for (const k of Object.keys(FAVDBL)) delete FAVDBL[k];
  const ids = new Set();
  for (const g of games || []) for (const p of g.players || []) ids.add(p.id);
  for (const id of ids) {
    const st = dartStats(games, id);
    const good = st.dbl.filter((z) => z.att >= FAV_MIN_ATT && z.hit >= FAV_MIN_HIT && z.n !== 25).map((z) => ({ n: z.n, rate: z.hit / z.att })).sort((a, b) => b.rate - a.rate);
    if (good.length) FAVDBL[id] = good.slice(0, 2);
  }
  _coMemo.clear();
}
function favRank(d, outMode, pid) {
  const fav = pid != null && outMode !== "straight" && FAVDBL[pid];
  if (!fav || d.m !== 2 || d.s === 25) return null;
  const i = fav.findIndex((z) => z.n === d.s);
  return i === 0 ? -2 : i === 1 ? -1 : null;
}
const favOf = (pid) => (pid != null && FAVDBL[pid] ? FAVDBL[pid][0] : null);
function checkoutWays(rem, dartsLeft, outMode, pid) {
  if (rem < 2 && outMode !== "straight") return [];
  if (rem > 180 || rem < 1 || dartsLeft < 1) return [];
  if (pid != null && !FAVDBL[pid]) pid = null;
  const key = outMode + "|" + rem + "|" + dartsLeft + "|" + (pid == null ? "" : pid);
  if (_coMemo.has(key)) return _coMemo.get(key);
  const fin = ALL_DARTS.filter((d) => qualifies(d, outMode));
  const minLeft = outMode === "straight" ? 0 : 2;
  const top = []; // [score, combo], klein = besser
  const consider = (combo) => {
    const last = combo[combo.length - 1], fr = favRank(last, outMode, pid);
    const sc = combo.length * 100 + (fr !== null ? fr : finishRank(last, outMode)) * 2 + combo.slice(0, -1).reduce((a, d) => a + setupRank(d), 0);
    if (top.length >= 40 && sc >= top[top.length - 1][0]) return;
    top.push([sc, combo]); top.sort((x, y) => x[0] - y[0]); if (top.length > 40) top.pop();
  };
  for (let n = 1; n <= dartsLeft; n++) {
    if (n === 1) { for (const f of fin) if (val(f) === rem) consider([f]); }
    else if (n === 2) {
      for (const a of ALL_DARTS) { const r = rem - val(a); if (r < minLeft || r === 0) continue; for (const f of fin) if (val(f) === r) consider([a, f]); }
    } else if (top.length < 3) { // drei Darts nur, wenn es kuerzer nicht genug Wege gibt
      for (const a of ALL_DARTS) { const r1 = rem - val(a); if (r1 < minLeft || r1 === 0) continue;
        for (const b of ALL_DARTS) { if (setupRank(b) < setupRank(a)) continue; // Reihenfolge egal: nur einmal
          const r2 = r1 - val(b); if (r2 < minLeft || r2 === 0) continue;
          for (const f of fin) if (val(f) === r2) consider([a, b, f]); } }
    }
  }
  // Abwechslung: Alternativen sollen anders enden oder anders anfangen
  const out = [], seen = new Set();
  for (const [, c] of top) {
    const sig = label(c[c.length - 1]) + "|" + label(c[0]);
    if (seen.has(sig) || out.some((o) => o.length === c.length && o.map(label).join() === c.map(label).join())) continue;
    seen.add(sig); out.push(c);
    if (out.length === 3) break;
  }
  _coMemo.set(key, out);
  return out;
}
function checkoutWay(rem, dartsLeft, outMode, pid) {
  const w = checkoutWays(rem, dartsLeft, outMode, pid)[0];
  return w ? w.map(label) : null;
}
const coLabel = (d) => d.m === 1 && d.s > 0 && d.s < 25 ? "S" + d.s : label(d);
// ------------------------------------------------------------ Profilbilder
let PLAYERS = {};
async function loadPlayers() { try { const ps = await API.players(); PLAYERS = Object.fromEntries(ps.map((p) => [p.id, p])); Caller.prewarm(); } catch (e) { /* egal */ } return PLAYERS; }
function photoUrl(p) {
  if (!p || !p.has_photo) return null;
  return API.mode === "server" ? `/api/players/${p.id}/photo?v=${p.photo_ver || 0}` : p.photo;
}
const AV_COLORS = ["#ff4fc0", "#3fdcff", "#ffb347", "#9b7bff", "#4fe38a", "#ff5f6d"];
/** Rundes Profilbild, sonst Initialen auf Farbe. */
function avatar(id, name, cls = "") {
  const p = PLAYERS[id], url = photoUrl(p);
  const nm = (p && p.name) || name || "?";
  if (url) return `<span class="av ${cls}"><img src="${esc(url)}" alt="" loading="lazy"></span>`;
  const ini = nm.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const col = AV_COLORS[[...nm].reduce((a, c) => a + c.charCodeAt(0), 0) % AV_COLORS.length];
  return `<span class="av ${cls}" style="--avc:${col}">${esc(ini)}</span>`;
}
/** Bild aufnehmen/auswaehlen, quadratisch zuschneiden und klein rechnen. */
function pickPhoto(selfie = true) {
  return new Promise((resolve) => {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = "image/*"; if (selfie) inp.setAttribute("capture", "user");
    inp.onchange = async () => {
      const f = inp.files && inp.files[0]; if (!f) return resolve(null);
      try {
        const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(f); });
        const side = Math.min(img.naturalWidth, img.naturalHeight), S = 320;
        const c = document.createElement("canvas"); c.width = c.height = S;
        c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
        // unter ~55 KB bleiben (so passt es auch ins Konto, das es an andere Boards weitergibt)
        let url = c.toDataURL("image/jpeg", 0.85);
        for (const q of [0.72, 0.6, 0.45]) { if (url.length < 75000) break; url = c.toDataURL("image/jpeg", q); }
        resolve(url);
      } catch (e) { toast("Das Bild konnte nicht gelesen werden."); resolve(null); }
    };
    inp.click();
  });
}
async function openPhotoModal(id, after) {
  await loadPlayers();
  const p = PLAYERS[id]; if (!p) return;
  const bg = openModal(`<span class="eyebrow">Profilbild</span><h2>${esc(p.name)}</h2>
    <div style="display:grid;place-items:center">${avatar(id, p.name, "xl")}</div>
    <div class="actions">${isPhone() ? `<button class="btn gold" data-a="take"><span class="em" aria-hidden="true">📷</span>Selfie</button><button class="btn" data-a="pick">🖼 Aus Galerie</button>` : `<button class="btn gold" data-a="pick">Bild auswählen</button>`}${p.has_photo ? `<button class="btn ghost" data-a="del">Entfernen</button>` : ""}<button class="btn ghost" data-a="close">Fertig</button></div>
    ${isPhone() ? "" : `<span class="hint">Tipp: Am Handy unter „Spieler“ direkt ein Selfie machen.</span>`}`, (k) => { if (k === "Escape") closeModal(); });
  const done = async (msg) => { await loadPlayers(); closeModal(); toast(msg); if (after) after(); };
  const take = async (selfie) => { const d = await pickPhoto(selfie); if (!d) return; try { await API.setPhoto(id, d); done("Profilbild gespeichert"); } catch (e) { toast(e.message); } };
  bg.querySelectorAll('[data-a="take"],[data-a="pick"]').forEach((b) => b.onclick = () => take(b.dataset.a === "take"));
  const del = bg.querySelector('[data-a="del"]'); if (del) del.onclick = async () => { await API.setPhoto(id, null); done("Profilbild entfernt"); };
  bg.querySelector('[data-a="close"]').onclick = closeModal;
}

const OUT_NAME = { straight: "Single Out", double: "Double Out", master: "Master Out" };
/** Laesst das naechste Ziel des Checkout-Wegs auf dem Board leuchten. */
function aimAt(d) {
  document.querySelectorAll("#board .aim").forEach((e) => e.classList.remove("aim"));
  if (!d || !SETTINGS.effects_enabled) return;
  const sel = d.s === 25 ? `#board [data-s="25"][data-m="${d.m}"]` : `#board [data-s="${d.s}"][data-m="${d.m}"]`;
  document.querySelectorAll(sel).forEach((e) => e.classList.add("aim"));
}

// ------------------------------------------------------------ Datenhaltung
const API = {
  mode: "local",
  async init() {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 1500);
      const tok = store("dartrunde.token"), hd = tok ? { "X-Dart-Token": tok } : {};   // iPad-Home-Bildschirm: Kopplung steckt im Token, nicht im Cookie
      const r = await fetch("/api/settings", { signal: ctl.signal, headers: hd }); clearTimeout(tm);
      if (r.ok && (r.headers.get("content-type") || "").includes("json")) { this.mode = "server"; return; }
      if (r.status === 401) { this.mode = "server"; this.needLogin = true; return; } // Handy: erst PIN
    } catch (e) { /* kein Server: Vorschau-Modus */ }
    this.mode = "local"; Local.load();
  },
  async call(method, path, body, signal) {
    const headers = { "Content-Type": "application/json" }, tok = store("dartrunde.token"); if (tok) headers["X-Dart-Token"] = tok;
    const r = await fetch("/api/" + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const err = new Error(data.error || "Fehler"); err.status = r.status; throw err; }
    return data;
  },
  players() { return this.mode === "server" ? this.call("GET", "players") : Promise.resolve(Local.players()); },
  createPlayer(name) { return this.mode === "server" ? this.call("POST", "players", { name }) : Local.createPlayer(name); },
  renamePlayer(id, name) { return this.mode === "server" ? this.call("PUT", "players/" + id, { name }) : Local.renamePlayer(id, name); },
  setPhoto(id, data) { return this.mode === "server" ? (data ? this.call("PUT", `players/${id}/photo`, { data }) : this.call("DELETE", `players/${id}/photo`)) : Local.setPhoto(id, data); },
  archivePlayer(id) { return this.mode === "server" ? this.call("DELETE", "players/" + id) : Local.archivePlayer(id); },
  stats() { return this.mode === "server" ? this.call("GET", "stats") : Promise.resolve(Local.stats()); },
  games() { return this.mode === "server" ? this.call("GET", "games") : Promise.resolve(Local.games()); },
  history() { return this.mode === "server" ? this.call("GET", "history") : Promise.resolve(Local.history()); },
  addHighlight(h) { return this.mode === "server" ? this.call("POST", "highlights", h) : Promise.resolve(Local.addHighlight(h)); },
  highlights(pid) { return this.mode === "server" ? this.call("GET", "highlights" + (pid ? "?player=" + pid : "")) : Promise.resolve(Local.highlights(pid)); },
  highlightUrl(h) { return this.mode === "server" ? `/api/highlights/${h.id}` : h.image; },
  deleteHighlight(id) { return this.mode === "server" ? this.call("DELETE", "highlights/" + id) : Promise.resolve(Local.deleteHighlight(id)); },
  saveGame(g) { return this.mode === "server" ? this.call("POST", "games", g) : Promise.resolve(Local.saveGame(g)); },
  deleteGame(id) { return this.mode === "server" ? this.call("DELETE", "games/" + id) : Promise.resolve(Local.deleteGame(id)); },
  settings() { return this.mode === "server" ? this.call("GET", "settings") : Promise.resolve(Local.settings()); },
  extras() { return this.mode === "server" ? this.call("GET", "extras") : Promise.resolve(Local.extras()); },
  saveExtra(g) { return this.mode === "server" ? this.call("POST", "extras", g) : Promise.resolve(Local.saveExtra(g)); },
  deleteExtra(id) { return this.mode === "server" ? this.call("DELETE", "extras/" + id) : Promise.resolve(Local.deleteExtra(id)); },
  saveSettings(s) {
    if (this.mode !== "server") return Promise.resolve(Local.saveSettings(s));
    // vom Tablet/Handy geaendert: der TV holt sich die Einstellungen neu
    return this.call("POST", "settings", s).then((r) => { if (isPhone()) this.call("POST", "remote/cmd", { type: "settings_neu" }).catch(() => {}); return r; });
  },
  // Lichteffekt bei einem Ereignis: WLED (ESP32) oder WiZ-Lampe; welches Geraet, entscheidet der Server
  wled(ev) { if (this.mode === "server" && (SETTINGS.wled_enabled || SETTINGS.wiz_enabled)) this.call("POST", "wled/" + ev, EFFECTS[ev] ? { s: EFFECTS[ev].s } : undefined).catch(() => {}); },
};

const DEFAULT_SETTINGS = {
  wiz_enabled: false, wiz_ip: "", wiz_ev_start: false, wiz_ev_ton: false,
  wled_enabled: false, wled_ip: "", wled_preset_180: 1, wled_preset_checkout: 2, wled_preset_bust: 3, wled_preset_idle: 4, wled_preset_start: 5,
  wled_preset_ton: 0, wled_preset_ton40: 0, wled_preset_bull: 0, wled_preset_highfinish: 0, wled_preset_matchwin: 0,
  wled_revert_seconds: 6, sound_enabled: true, effects_enabled: true, caller_enabled: true, caller_voice_name: "", hart_spieler: [], hart_sprueche: [], voice_engine: "florian", eleven_voice_id: "", eleven_voice_ids: [], eleven_voice_label: "", eleven_model: "v2", eleven_all_ok: false, player_gender: {}, eleven_voice_male: "", eleven_voice_female: "", player_voice: {},
  tv_inset: 0, tv_zoom: 100, camera_enabled: true, camera_auto: true, camera_indices: [0, 1, 2], camera_tips: {}, wled_auto: true, groups: [], leg_next_seconds: 35, ruhe_minutes: 20, ruhe_led_bri: 25, touch_keyboard: false, pfeile_auto: true,
  matchdart_mode: "matchdart", ziel_licht: true, ziel_hell: 85, ziel_dyn: true, ziel_pro_spieler: true, ziel_ab: 40, ziel_led_map: {}, player_nicks: {}, board_style: "klassisch", board_colors: {}, board_photo_t: 0,
};
/** Passt das Bild an den TV an: Rand gegen Overscan und Gesamtgroesse. */
function applyScreen() {
  const inset = Math.max(0, Math.min(8, +SETTINGS.tv_inset || 0));
  const z = Math.max(50, Math.min(200, +SETTINGS.tv_zoom || 100)) / 100;
  document.documentElement.style.setProperty("--inset", inset + "vmin");
  document.body.style.zoom = z === 1 ? "" : z;
  document.body.style.height = z === 1 ? "" : (innerHeight / z) + "px";
}
addEventListener("resize", () => { applyScreen(); try { if (GAME && location.hash === "#spiel") renderGame(); else if (XG && location.hash === "#xspiel") xRender(); } catch (e) { /* noch nicht bereit */ } });

// ------------------------------------------------------------ Eigene Bildschirmtastatur
// Fuer Touch ohne echte Tastatur, wenn die Tastatur des Systems nicht mitspielt (z. B. Ubuntu/GNOME mit Firefox im
// Kiosk: sie geht kurz auf und gleich wieder zu). Erscheint, sobald ein Textfeld den Fokus bekommt. Die Tasten nehmen
// dem Feld den Fokus nicht weg. inputmode="none" sagt der System-Tastatur, dass sie wegbleiben soll.
const OKB = (() => {
  let el = null, tgt = null, shift = false, nums = false, start = "";
  const ROWS = {
    abc: [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "ß"], ["q", "w", "e", "r", "t", "z", "u", "i", "o", "p", "ü"], ["a", "s", "d", "f", "g", "h", "j", "k", "l", "ö", "ä"], ["⇧", "y", "x", "c", "v", "b", "n", "m", "-", "⌫"]],
    sym: [["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"], ["!", "?", ".", ",", ":", "'", "\"", "(", ")", "&"], ["@", "#", "+", "*", "/", "_", "€", "%", "=", "⌫"]],
  };
  const isText = (t) => t && ((t.tagName === "INPUT" && /^(text|search|email|url|tel|number|password|)$/i.test(t.type || "")) || t.tagName === "TEXTAREA") && (!t.readOnly || t.dataset.okb) && !t.disabled;
  // hw = echte Tastatur benutzt: dann bleibt die Bildschirmtastatur aus (bis die Seite neu laedt)
  let hw = false;
  const on = () => SETTINGS.touch_keyboard && !isPhone() && !hw;
  function draw() {
    const rows = nums ? ROWS.sym : ROWS.abc;
    const key = (k) => {
      const cls = k === "⇧" || k === "⌫" ? "w2" + (k === "⇧" && shift ? " on" : "") : "";
      const lab = k.length === 1 && shift && k !== "ß" ? k.toUpperCase() : k;
      return `<button type="button" class="${cls}" data-k="${esc(k)}">${esc(lab)}</button>`;
    };
    el.innerHTML = rows.map((r) => `<div class="r">${r.map(key).join("")}</div>`).join("") +
      `<div class="r"><button type="button" class="w2" data-k="#">${nums ? "abc" : "?123"}</button><button type="button" class="w5" data-k=" ">Leertaste</button><button type="button" class="w2" data-k="⌨">⌄</button><button type="button" class="ok" data-k="⏎">Fertig</button></div>`;
  }
  function put(s) {
    if (!tgt) return;
    if (tgt.type === "number") { if (/^[0-9.,-]$/.test(s)) tgt.value = String(tgt.value) + s.replace(",", "."); }
    else {
      const max = tgt.maxLength > 0 ? tgt.maxLength : Infinity;
      if (tgt.value.length - (tgt.selectionEnd - tgt.selectionStart) >= max) return;
      tgt.setRangeText(s, tgt.selectionStart, tgt.selectionEnd, "end");
    }
    tgt.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function back() {
    if (!tgt) return;
    if (tgt.type === "number") tgt.value = String(tgt.value).slice(0, -1);
    else {
      let a = tgt.selectionStart, b = tgt.selectionEnd;
      if (a === b && a > 0) a--;
      tgt.setRangeText("", a, b, "end");
    }
    tgt.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function press(k) {
    if (k === "⇧") { shift = !shift; return draw(); }
    if (k === "#") { nums = !nums; shift = false; return draw(); }
    if (k === "⌫") return back();
    if (k === "⌨") { const t = tgt; hide(); if (t) t.blur(); return; }
    if (k === "⏎") {
      const t = tgt;
      if (t && t.tagName === "TEXTAREA") return put("\n");
      // wie die echte Enter-Taste: Felder, die auf Enter reagieren (z. B. "Anlegen"), bekommen sie
      const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      if (t) t.dispatchEvent(ev);
      if (t && document.activeElement === t) { hide(); t.blur(); }
      return;
    }
    put(shift && k !== "ß" ? k.toUpperCase() : k);
    if (shift) { shift = false; draw(); }
  }
  function show(t) {
    if (tgt && tgt !== t) hide();   // direkt ins naechste Feld: das alte wieder freigeben
    tgt = t; start = t.value; shift = !t.value && t.type !== "number"; nums = t.type === "number";
    if (!el) {
      el = document.createElement("div"); el.className = "okb"; el.setAttribute("role", "group"); el.setAttribute("aria-label", "Bildschirmtastatur");
      // Fokus im Feld lassen: Tasten loesen beim Druecken aus, nicht erst beim Loslassen (schneller bei Touch)
      el.addEventListener("pointerdown", (e) => { e.preventDefault(); const b = e.target.closest("[data-k]"); if (b) press(b.dataset.k); });
      el.addEventListener("mousedown", (e) => e.preventDefault());
      document.body.appendChild(el);
    }
    draw(); el.hidden = false; document.body.classList.add("okb-open");
    // Feld nicht unter der Tastatur verstecken
    setTimeout(() => { if (!tgt) return; const r = tgt.getBoundingClientRect(), kb = el.getBoundingClientRect(); if (r.bottom > kb.top - 10) scrollBy({ top: r.bottom - kb.top + 30, behavior: "smooth" }); }, 30);
  }
  function hide() {
    if (tgt && tgt.value !== start) tgt.dispatchEvent(new Event("change", { bubbles: true }));
    if (tgt && tgt.dataset.okb) { tgt.readOnly = false; delete tgt.dataset.okb; }
    tgt = null; if (el) el.hidden = true; document.body.classList.remove("okb-open");
  }
  // Schon beim Antippen (vor dem Fokus): fuer das System schreibgeschuetzt, sonst geht die Ubuntu-Tastatur trotzdem
  // auf (Firefox gibt inputmode="none" nicht weiter). Die App schreibt per Skript trotzdem hinein.
  const lock = (t) => { t.setAttribute("inputmode", "none"); if (!t.readOnly) { t.readOnly = true; t.dataset.okb = "1"; } };
  document.addEventListener("pointerdown", (e) => { if (on() && isText(e.target)) lock(e.target); }, true);
  // Echte Taste gedrueckt, waehrend ein Feld fuer die Bildschirmtastatur gesperrt ist: den Buchstaben uebernehmen,
  // Feld freigeben, Bildschirmtastatur zu. Ab dann tippt die echte Tastatur ganz normal (z. B. Setups mit Tastatur,
  // bei denen der Schalter trotzdem an ist).
  document.addEventListener("keydown", (e) => {
    if (!e.isTrusted || e.ctrlKey || e.metaKey || e.altKey || !SETTINGS.touch_keyboard) return;
    const t = tgt || (isText(e.target) && e.target.dataset.okb ? e.target : null);
    if (!t) return;
    hw = true;
    if (!tgt) tgt = t;
    if (e.key.length === 1) { e.preventDefault(); put(e.key); }
    else if (e.key === "Backspace") { e.preventDefault(); back(); }
    if (t.dataset.okb) { t.readOnly = false; delete t.dataset.okb; }
    t.removeAttribute("inputmode");
    tgt = null; if (el) el.hidden = true; document.body.classList.remove("okb-open");
  }, true);
  // Feld verschwunden (Fenster zu, Seite neu gezeichnet): Tastatur auch weg
  setInterval(() => { if (tgt && !document.contains(tgt)) hide(); }, 400);
  document.addEventListener("focusin", (e) => {
    if (!on() || !isText(e.target)) return;
    lock(e.target);
    show(e.target);
  });
  document.addEventListener("focusout", (e) => { if (e.target === tgt) setTimeout(() => { if (tgt && document.activeElement !== tgt) hide(); }, 0); });
  return { hide };
})();

const Local = {
  db: null,
  load() {
    this.db = store("dartrunde.local") || { players: [], games: [], settings: {}, nextId: 1 };
    if (!this.db.players.length && !this.db.seeded) { this.db.seeded = true; seedDemo(this); }
    this.save();
  },
  save() { store("dartrunde.local", this.db); },
  id() { return this.db.nextId++; },
  players() { return this.db.players.filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name, "de")); },
  createPlayer(name) {
    name = (name || "").trim();
    if (!name || name.length > 30) return Promise.reject(new Error("Name muss 1 bis 30 Zeichen lang sein."));
    const ex = this.db.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (ex && !ex.archived) return Promise.reject(new Error("Diesen Namen gibt es schon."));
    if (ex) { ex.archived = false; this.save(); return Promise.resolve(ex); }
    const p = { id: this.id(), name, created: Date.now() / 1000, archived: false };
    this.db.players.push(p); this.save(); return Promise.resolve(p);
  },
  renamePlayer(id, name) {
    name = (name || "").trim();
    if (!name || name.length > 30) return Promise.reject(new Error("Name muss 1 bis 30 Zeichen lang sein."));
    if (this.db.players.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) return Promise.reject(new Error("Diesen Namen gibt es schon."));
    const p = this.db.players.find((x) => x.id === id); if (p) p.name = name; this.save(); return Promise.resolve(p);
  },
  archivePlayer(id) { const p = this.db.players.find((x) => x.id === id); if (p) p.archived = true; this.save(); return Promise.resolve({ ok: true }); },
  setPhoto(id, data) { const p = this.db.players.find((x) => x.id === id); if (p) { p.photo = data || null; p.has_photo = !!data; p.photo_ver = (p.photo_ver || 0) + 1; } this.save(); return Promise.resolve({ ok: true }); },
  saveGame(g) { const gg = { ...g, id: this.id() }; this.db.games.push(gg); this.save(); return { id: gg.id }; },
  deleteGame(id) { this.db.games = this.db.games.filter((g) => g.id !== id); this.save(); return { ok: true }; },
  history() { return this.db.games.slice().sort((a, b) => (a.started || 0) - (b.started || 0)); },
  addHighlight(h) {
    const hl = this.db.highlights || (this.db.highlights = []);
    const x = { ...h, id: this.id(), created: Date.now() / 1000 }; hl.push(x);
    this.db.highlights = hl.slice(-12); // Browser-Speicher ist knapp
    try { this.save(); } catch (e) { this.db.highlights = hl.slice(-4); this.save(); }
    return { id: x.id };
  },
  highlights(pid) {
    const byId = Object.fromEntries(this.db.players.map((p) => [p.id, p]));
    return (this.db.highlights || []).filter((h) => !pid || h.player_id === pid).slice().reverse().map((h) => ({ ...h, name: byId[h.player_id] ? byId[h.player_id].name : "?" }));
  },
  deleteHighlight(id) { this.db.highlights = (this.db.highlights || []).filter((h) => h.id !== id); this.save(); return { ok: true }; },
  games() {
    const byId = Object.fromEntries(this.db.players.map((p) => [p.id, p]));
    return this.db.games.slice().reverse().slice(0, 20).map((g) => ({
      id: g.id, started: g.started, ended: g.ended, settings: g.settings, winner_id: g.winner_id,
      winner: gameWinners(g).map((id) => byId[id] ? byId[id].name : "?").join(" & ") || null,
      players: g.players.map((p) => ({ id: p.id, name: byId[p.id] ? byId[p.id].name : "?", legs_won: p.legs_won })),
    }));
  },
  settings() { return { ...DEFAULT_SETTINGS, ...this.db.settings }; },
  extras() { return this.db.extras || []; },
  saveExtra(g) { const x = { ...g, id: this.id() }; (this.db.extras = this.db.extras || []).push(x); this.save(); return { id: x.id }; },
  deleteExtra(id) { this.db.extras = (this.db.extras || []).filter((g) => g.id !== id); this.save(); return { ok: true }; },
  saveSettings(s) { Object.assign(this.db.settings, s); this.save(); return this.settings(); },
  stats() {
    return this.players().map((p) => {
      let pts = 0, darts = 0, s180 = 0, s140 = 0, s100 = 0, hf = 0, hs = 0, co = 0, da = 0, f9p = 0, f9d = 0, games = 0, wins = 0, legsWon = 0, bestLeg = null;
      for (const g of this.db.games) {
        if (!g.players.some((x) => x.id === p.id)) continue;
        games++; if (gameWinners(g).includes(p.id)) wins++;
        for (const leg of g.legs) {
          if (leg.winner_id === p.id) { legsWon++; if (bestLeg === null || leg.winner_darts < bestLeg) bestLeg = leg.winner_darts; }
          for (const t of leg.turns) {
            if (t.player_id !== p.id) continue;
            const sc = t.bust ? 0 : t.score;
            pts += sc; darts += t.darts; da += t.double_attempts || 0;
            if (t.turn_no <= 3) { f9p += sc; f9d += t.darts; }
            if (!t.bust) { if (sc === 180) s180++; else if (sc >= 140) s140++; else if (sc >= 100) s100++; hs = Math.max(hs, sc); }
            if (t.checkout) { co++; hf = Math.max(hf, sc); }
          }
        }
      }
      return {
        id: p.id, name: p.name, games, wins, legs_won: legsWon, best_leg: bestLeg,
        average: darts ? Math.round(pts / darts * 300) / 100 : 0, first9: f9d ? Math.round(f9p / f9d * 300) / 100 : 0,
        darts, s180, s140, s100, high_finish: hf, high_score: hs, checkouts: co, dbl_attempts: da,
        checkout_rate: da ? Math.round(co / da * 1000) / 10 : 0,
      };
    });
  },
};

/** Baut die Spieldaten fuer die Statistik-Datenbank. */
function buildPayload(game) {
  const n = game.players.length;
  // Online-Spiel merken: dann meldet nur das Heim-Board eines Spielers die Partie an sein Konto (sonst doppelt)
  const settings = game.online ? { ...game.settings, online: true } : game.settings;
  const legsWon = Array(n).fill(0);
  const legs = game.legs.map((leg, li) => {
    const info = computeLeg(leg, n, game.settings);
    if (info.winner !== null) legsWon[info.winner]++;
    return {
      leg: li + 1,
      winner_id: info.winner !== null ? (game.players[info.winner].members ? game.players[info.winner].members[(info.players[info.winner].turns - 1 + li) % game.players[info.winner].members.length].id : game.players[info.winner].id) : null,
      winner_darts: info.winner !== null ? info.players[info.winner].darts : 0,
      turns: info.turns.filter((t) => t.complete).map((t) => ({
        player_id: game.players[t.pi].members ? game.players[t.pi].members[(t.turnNo - 1 + li) % game.players[t.pi].members.length].id : game.players[t.pi].id, turn_no: t.turnNo, remaining_before: t.remBefore,
        score: t.bust ? 0 : t.score, darts: t.darts.length, bust: t.bust, checkout: t.checkout,
        double_attempts: t.dbl, dart_list: t.darts.map((d) => d.x !== undefined ? [d.s, d.m, Math.round(d.x), Math.round(d.y)] : [d.s, d.m]),
        dartset: (t.darts.find((d) => d && d.ds) || {}).ds || null,
      })),
    };
  });
  let wi = legsWon.findIndex((x) => x >= game.settings.legsToWin);
  // Abgebrochen und gespeichert: wer die meisten Legs hat, gewinnt (bei Gleichstand niemand)
  if (wi < 0 && game.abortSave) { const mx = Math.max(...legsWon); if (mx > 0 && legsWon.filter((x) => x === mx).length === 1) wi = legsWon.indexOf(mx); }
  if (game.settings.teams) {
    return {
      started: game.started / 1000, ended: Date.now() / 1000, settings,
      winner_id: null, winner_team: wi >= 0 ? wi : null,
      players: game.players.flatMap((p, i) => p.members.map((m) => ({ id: m.id, legs_won: legsWon[i], team: i }))), legs,
    };
  }
  return {
    started: game.started / 1000, ended: Date.now() / 1000,
    settings, winner_id: wi >= 0 ? game.players[wi].id : null,
    players: game.players.map((p, i) => ({ id: p.id, legs_won: legsWon[i] })), legs,
  };
}

