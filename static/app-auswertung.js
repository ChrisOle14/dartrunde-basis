"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Abzeichen, Abende, Quartalspokal, Ehrentitel, Highlight-Fotos
// ------------------------------------------------------------ Auswertung: Abzeichen, Abende, Heatmap, Verlauf
// Alles wird aus den gespeicherten Partien berechnet (gleiches Format am PC und in der Vorschau).
const HIST = {
  games: null,
  async load(force) {
    if (!this.games || force) { try { this.games = await API.history(); } catch (e) { this.games = this.games || []; } try { this.xg = await API.extras(); } catch (e) { this.xg = this.xg || []; } this._counts = null; computeFavDoubles(this.games); computePBs(this.games); computeCup(this.games); }
    return this.games;
  },
  drop() { this.games = null; this._counts = null; },
};

const BADGES = [
  { id: "maximum", icon: "🚀", name: "Maximum", desc: "180 in einer Runde" },
  { id: "100er-maschine", icon: "⚙️", name: "100er-Maschine", desc: "Drei eigene Runden hintereinander mit 100 oder mehr" },
  { id: "triple-trio", icon: "🔱", name: "Triple-Trio", desc: "Alle drei Pfeile einer Runde im Triple" },
  { id: "bullen-hattrick", icon: "🐂", name: "Bullen-Hattrick", desc: "Alle drei Pfeile einer Runde im Bull" },
  { id: "grosser-fisch", icon: "🐟", name: "Großer Fisch", desc: "170 ausgemacht, das höchste Finish überhaupt" },
  { id: "finish-kuenstler", icon: "🔥", name: "Finish-Künstler", desc: "Ein Leg mit 100 oder mehr beendet" },
  { id: "bull-finish", icon: "🎯", name: "Bull-Finish", desc: "Ein Leg auf dem Bullseye beendet" },
  { id: "neun-darter", icon: "💎", name: "Neun-Darter", desc: "501 in neun Pfeilen. Legende." },
  { id: "blitz-leg", icon: "⚡", name: "Blitz-Leg", desc: "Ein 501-Leg in höchstens 18 eigenen Pfeilen gewonnen" },
  { id: "zitterpartie", icon: "😅", name: "Zitterpartie", desc: "Ein Leg auf Doppel 1 beendet" },
  { id: "fruehstueck", icon: "🍳", name: "Bed & Breakfast", desc: "Einfach 20, Einfach 1 und Einfach 5 in einer Runde (26)" },
  { id: "oink", icon: "🐷", name: "Oink!", desc: "Eine ganze Runde ohne einen Punkt" },
  { id: "matchsieg", icon: "🏆", name: "Matchsieger", desc: "Ein Spiel gegen andere gewonnen" },
  { id: "zu-null", icon: "🧹", name: "Zu Null", desc: "Ein Spiel gewonnen, ohne ein Leg abzugeben" },
  { id: "koenig-des-abends", icon: "👑", name: "König des Abends", desc: "Bester Average eines Abends" },
  { id: "vernichter", icon: "🦾", name: "Der Vernichter", desc: "Die meisten Gegner an einem Abend in Elimination zurück auf Start geworfen (mindestens 2). Kennt keine Gnade." },
  { id: "sau-des-abends", icon: "🐖", name: "Sau des Abends", desc: "Schwächster Average eines Abends. Trägt es mit Stolz." },
  { id: "shanghai", icon: "🀄", name: "Shanghai!", desc: "Einfach, Doppel und Triple derselben Zahl in einer Shanghai-Runde" },
  { id: "weisses-pferd", icon: "🐎", name: "Weißes Pferd", desc: "Cricket: neun Marks in einer Runde (dreimal Triple)" },
  // Meilensteine beim Freischalten des Finish-Lichts: gibt es pro Spieler nur einmal, wenn sein hoechstes Finish die Marke zum ersten Mal knackt
  { id: "fin-30", icon: "🔓", name: "Finish 30+", desc: "Zum ersten Mal von 30 oder mehr gecheckt. Das Finish-Licht wächst mit." },
  { id: "fin-60", icon: "🗝️", name: "Finish 60+", desc: "Zum ersten Mal von 60 oder mehr gecheckt" },
  { id: "fin-90", icon: "💡", name: "Finish 90+", desc: "Zum ersten Mal von 90 oder mehr gecheckt" },
  { id: "fin-120", icon: "🌟", name: "Finish 120+", desc: "Zum ersten Mal von 120 oder mehr gecheckt" },
  { id: "fin-160", icon: "🚨", name: "Finish 160+", desc: "Zum ersten Mal von 160 oder mehr gecheckt. Fehlt nur noch der Große Fisch." },
];
const FIN_MARKS = [30, 60, 90, 120, 160];
/** Meilensteine einer Partie. prev = { pid: hoechstes Finish vorher } wird fortgeschrieben (ein Meilenstein gibt es nur einmal). */
function finMilestones(g, prev) {
  const out = [];
  for (const leg of g.legs || []) for (const t of leg.turns || []) {
    if (!t.checkout || t.bust) continue;
    const pid = t.player_id, was = prev[pid] || 0;
    for (const m of FIN_MARKS) if (was < m && t.score >= m) out.push({ pid, badge: "fin-" + m, key: `fin:${pid}:${m}` });
    if (t.score > was) prev[pid] = t.score;
  }
  return out;
}
/** Hoechstes Finish je Spieler aus den gespeicherten Partien, ohne die laufende (die zaehlt in finMilestones selbst). */
function finBestBefore(game) {
  const prev = {}, st = game && game.started ? game.started / 1000 : null;
  for (const g of HIST.games || []) {
    if (game && ((game.savedId != null && g.id === game.savedId) || (st && Math.abs((g.started || 0) - st) < 2))) continue;
    for (const leg of g.legs || []) for (const t of leg.turns || []) if (t.checkout && !t.bust && t.score > (prev[t.player_id] || 0)) prev[t.player_id] = t.score;
  }
  return prev;
}
const BADGE = Object.fromEntries(BADGES.map((b) => [b.id, b]));

/** Welche Abzeichen eine Partie vergibt. key ist eindeutig, damit nichts doppelt gefeiert wird. */
function gameBadges(g) {
  const out = [], st = g.settings || {}, start = +st.start || 501, streak = {};
  for (const leg of g.legs || []) {
    for (const t of leg.turns || []) {
      const pid = t.player_id, dl = t.dart_list || [];
      const add = (b) => out.push({ pid, badge: b, key: `${leg.leg}:${t.turn_no}:${pid}:${b}` });
      // Was nur an den Pfeilen haengt, zaehlt auch, wenn die Runde ueberworfen war
      if (dl.length === 3 && dl.every((d) => d[1] === 3 && d[0] > 0 && d[0] <= 20)) add("triple-trio");
      if (dl.length === 3 && dl.every((d) => d[0] === 25)) add("bullen-hattrick");
      if (isBedBreakfast(dl)) add("fruehstueck");
      if (t.bust) { streak[pid] = 0; continue; }
      const sc = t.score;
      if (sc >= 100) { streak[pid] = (streak[pid] || 0) + 1; if (streak[pid] === 3) { add("100er-maschine"); streak[pid] = 0; } } else streak[pid] = 0;
      if (sc === 180) add("maximum");
      if (dl.length === 3 && sc === 0) add("oink");
      if (t.checkout) {
        const last = dl[dl.length - 1] || [0, 1];
        if (sc === 170) add("grosser-fisch"); else if (sc >= 100) add("finish-kuenstler");
        if (last[0] === 25 && last[1] === 2) add("bull-finish");
        if (last[0] === 1 && last[1] === 2) add("zitterpartie");
      }
    }
    if (leg.winner_id != null && start === 501 && leg.winner_darts) {
      if (leg.winner_darts <= 9) out.push({ pid: leg.winner_id, badge: "neun-darter", key: `${leg.leg}:leg:${leg.winner_id}:9` });
      else if (leg.winner_darts <= 18) out.push({ pid: leg.winner_id, badge: "blitz-leg", key: `${leg.leg}:leg:${leg.winner_id}:b` });
    }
  }
  const winners = gameWinners(g);
  // Allein gegen sich selbst ist kein Matchsieg
  if (g.winner_team == null && (g.players || []).length < 2) return out;
  winners.forEach((pid) => {
    out.push({ pid, badge: "matchsieg", key: `m:${pid}` });
    if ((+st.legsToWin || 1) >= 2 && g.players.every((p) => winners.includes(p.id) || !p.legs_won)) out.push({ pid, badge: "zu-null", key: `z:${pid}` });
  });
  return out;
}
/** Bed & Breakfast: genau Einfach 20, Einfach 1 und Einfach 5, egal in welcher Reihenfolge (nicht irgendwelche 26). */
function isBedBreakfast(dl) {
  if (!dl || dl.length !== 3 || dl.some((d) => d[1] !== 1)) return false;
  return dl.map((d) => d[0]).sort((a, b) => a - b).join(",") === "1,5,20";
}
function gameWinners(g) {
  if (g.winner_team != null) return g.players.filter((p) => p.team === g.winner_team).map((p) => p.id);
  return g.winner_id != null ? [g.winner_id] : [];
}

/** Abend = Kalendertag, aber ein Dartabend ueber Mitternacht bleibt ein Abend: Spiele nach 0 Uhr zaehlen zum
 *  Vorabend, solange seit dem letzten Spiel keine 4 Stunden vergangen sind.
 *  Lief um 23:59 noch ein Spiel, beginnt der neue Abend also fruehestens um 3:59. Schluessel = Datum des ersten Spiels. */
const ABEND_PAUSE = 4 * 3600;
let ABEND_PLAN = []; // Abende der Spielhistorie (aufsteigend), kommt aus computeCup
const datumKey = (ts) => { const d = new Date(ts * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** [{ key, von, bis }] je Abend: von = Beginn des ersten Spiels, bis = Ende des letzten. */
function abendPlan(games) {
  const plan = [];
  for (const [s, e] of games.map((g) => [g.started || g.ended, g.ended || g.started]).filter((x) => x[0]).sort((a, b) => a[0] - b[0])) {
    const cur = plan[plan.length - 1];
    if (cur && (datumKey(s) === cur.key || s - cur.bis < ABEND_PAUSE)) cur.bis = Math.max(cur.bis, e);
    else plan.push({ key: datumKey(s), von: s, bis: e });
  }
  return plan;
}
/** Abend zu einem Zeitpunkt (auch "jetzt"): gleiche Regel wie oben, sonst ein neuer Abend mit diesem Datum. */
function eveningKey(ts, plan = ABEND_PLAN) {
  for (let i = plan.length - 1; i >= 0; i--) {
    const a = plan[i];
    if (a.von > ts) continue;
    return ts <= a.bis || datumKey(ts) === a.key || ts - a.bis < ABEND_PAUSE ? a.key : datumKey(ts);
  }
  return datumKey(ts);
}
const EVENING_MIN_DARTS = 30; // wer weniger geworfen hat, kommt nicht in die Wertung
// ---------- Quartalspokal "Goldenes Schweinchen": Punkte je Abend (dabei 1, Sieg 2, Koenig des Abends 3)
const CUP_PTS = { abend: 1, sieg: 2, koenig: 3 };
const quarterOfKey = (k) => `${k.slice(0, 4)}-Q${Math.floor((+k.slice(5, 7) - 1) / 3) + 1}`;
function quarterLabel(q) { return `${q.slice(6)}. Quartal ${q.slice(0, 4)}`; }
function prevQuarter(q) { let y = +q.slice(0, 4), n = +q.slice(6) - 1; if (n < 1) { n = 4; y--; } return `${y}-Q${n}`; }
function cupTable(evs, q) {
  const pl = {};
  let nEv = 0;
  for (const e of evs) {
    if (quarterOfKey(e.key) !== q) continue;
    nEv++;
    for (const x of e.ranked) {
      const r = pl[x.id] || (pl[x.id] = { id: x.id, pts: 0, abende: 0, siege: 0, koenig: 0, p: 0, d: 0 });
      r.abende++; r.siege += x.wins; r.p += x.pts; r.d += x.darts;
      if (e.king && e.king.id === x.id) r.koenig++;
    }
  }
  const rows = Object.values(pl).map((r) => ({ ...r, avg: r.d ? r.p / r.d * 3 : 0, pts: r.abende * CUP_PTS.abend + r.siege * CUP_PTS.sieg + r.koenig * CUP_PTS.koenig }))
    .sort((a, b) => b.pts - a.pts || b.avg - a.avg);
  return { q, evenings: nEv, rows, winner: rows.length >= 2 ? rows[0] : null };
}
let CUP_HOLDER = null; // Sieger des letzten abgeschlossenen Quartals
function computeCup(games) {
  ABEND_PLAN = abendPlan((games || []).concat(xAbendSpiele(HIST.xg)));
  const evs = evenings(games || []);
  const now = quarterOfKey(eveningKey(Date.now() / 1000));
  const t = cupTable(evs, prevQuarter(now));
  CUP_HOLDER = t.winner ? { id: t.winner.id, q: t.q } : null;
  // Sau-Ruessel: die Sau des letzten abgeschlossenen Abends traegt ihn, bis der naechste Abend vorbei ist
  const today = eveningKey(Date.now() / 1000);
  const last = evs.find((e) => e.key !== today && e.sau);
  SAU_HOLDER = last ? { id: last.sau.id, key: last.key } : null;
}
let SAU_HOLDER = null;
function sauDate(k) { const d = new Date(k + "T12:00:00"); return d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" }); }
/** Runden einer Elimination nachrechnen: [{ pi, sc, co }] (sc = gezaehlte Punkte, 0 bei Bust; co = ausgecheckt). */
function elimRunden(g) {
  const o = g.opts || {}, start = +o.start || 501, dbl = (o.out || "double") === "double", n = g.players.length, rem = Array(n).fill(start), out = [];
  let pi = 0;
  for (const t of g.turns || []) {
    const vor = rem[pi]; let r = vor, sc = 0, co = false, bust = false;
    for (const d of t.slice(0, 3)) {
      const nr = r - d.s * d.m;
      if (nr === 0 && (!dbl || d.m === 2)) { r = 0; co = true; break; }
      if (nr < 0 || (dbl && nr < 2)) { bust = true; break; }
      r = nr;
    }
    if (bust) r = vor; else sc = vor - r;
    rem[pi] = r; out.push({ pi, sc, co });
    if (co) break;
    if (!bust && sc && t.length >= 3) rem.forEach((q, j) => { if (j !== pi && q === r) rem[j] = start; });   // zurueck auf Start
    pi = (pi + 1) % n;
  }
  return out;
}
/** Spiele & Training in der Abendwertung: jedes Spiel zaehlt bei Spiele und Siege.
 *  Average, 180er, 100+ und Finish kommen aus Spielen mit Punkten (Elimination, Highscore). Training (allein) zaehlt nicht. */
function xAbendSpiele(xg) { return (xg || []).filter((g) => g.group === "spiel" && (g.players || []).some((p) => p.id != null)); }
function evenings(games, xg = HIST.xg) {
  const xs = xAbendSpiele(xg);
  if (typeof xElimNachrechnen === "function") xElimNachrechnen(xs);   // aeltere Elimination-Spiele ohne gespeicherte Rueckwuerfe
  const map = new Map(), plan = abendPlan(games.concat(xs));
  const abend = (g) => {
    const k = eveningKey(g.started || g.ended, plan);
    let e = map.get(k);
    if (!e) { e = { key: k, ts: g.started || g.ended, games: 0, pl: {}, list: [] }; map.set(k, e); }
    e.ts = Math.min(e.ts, g.started || g.ended); e.games++;
    return e;
  };
  const spieler = (e, id) => e.pl[id] || (e.pl[id] = { id, pts: 0, darts: 0, games: 0, wins: 0, s180: 0, hf: 0, s100: 0, ek: 0, ezp: 0, eback: 0, evp: 0, eg: 0, ew: 0 });
  const runde = (x, sc, co) => { if (sc === 180) x.s180++; else if (sc >= 100) x.s100++; if (co) x.hf = Math.max(x.hf, sc); };
  for (const g of xs) {
    const e = abend(g);
    for (const p of g.players) {
      if (p.id == null) continue;
      const x = spieler(e, p.id);
      x.games++; if (g.winner_id != null && g.winner_id === p.id) x.wins++;
      if (g.kind === "elim" && g.players.length > 1) { x.eg++; if (g.winner_id === p.id) x.ew++; x.ek += p.kills || 0; x.ezp += p.zp || 0; x.eback += p.back || 0; x.evp += p.vp || 0; }
      if ((g.kind === "elim" || g.kind === "highscore") && p.darts) { x.darts += p.darts; x.pts += g.kind === "highscore" ? p.pts || 0 : Math.max(0, (p.avg || 0) * p.darts / 3); }
    }
    if (g.kind === "elim") for (const r of elimRunden(g)) { const p = g.players[r.pi]; if (p && p.id != null) runde(spieler(e, p.id), r.sc, r.co); }
  }
  for (const g of games) {
    const e = abend(g);
    e.list.push(g);
    const win = gameWinners(g);
    for (const p of g.players) {
      const x = spieler(e, p.id);
      x.games++; if (win.includes(p.id)) x.wins++;
    }
    for (const leg of g.legs) for (const t of leg.turns) {
      const x = e.pl[t.player_id]; if (!x) continue;
      const sc = t.bust ? 0 : t.score;
      x.pts += sc; x.darts += t.darts;
      runde(x, sc, t.checkout);
    }
  }
  const list = [...map.values()].sort((a, b) => b.key.localeCompare(a.key));
  for (const e of list) {
    e.ranked = Object.values(e.pl).map((x) => ({ ...x, avg: x.darts ? x.pts / x.darts * 3 : 0 }))
      .sort((a, b) => b.avg - a.avg);
    const q = e.ranked.filter((x) => x.darts >= EVENING_MIN_DARTS);
    e.king = q.length >= 2 ? q[0] : null;
    e.sau = q.length >= 3 ? q[q.length - 1] : null;
    // Elimination des Abends: wer hat die meisten Gegner zurueck auf Start geworfen (bei Gleichstand: mehr Punkte weggenommen)
    e.elim = Object.values(e.pl).filter((x) => x.eg > 0).sort((a, b) => b.ek - a.ek || b.ezp - a.ezp || b.ew - a.ew);
    const t = e.elim[0];
    e.vernichter = t && t.ek >= 2 ? e.elim.filter((x) => x.ek === t.ek && x.ezp === t.ezp) : [];
  }
  return list;
}

/** Abzeichen je Spieler: { pid: { badge: anzahl } } */
function badgeCounts(games) {
  const c = {};
  const inc = (pid, b) => { const x = c[pid] || (c[pid] = {}); x[b] = (x[b] || 0) + 1; };
  for (const g of games) gameBadges(g).forEach((x) => inc(x.pid, x.badge));
  { const prev = {}; for (const g of [...games].sort((a, b) => (a.started || 0) - (b.started || 0))) finMilestones(g, prev).forEach((x) => inc(x.pid, x.badge)); }
  for (const e of evenings(games)) { if (e.king) inc(e.king.id, "koenig-des-abends"); if (e.sau) inc(e.sau.id, "sau-des-abends"); (e.vernichter || []).forEach((x) => inc(x.id, "vernichter")); }
  return c;
}
HIST.counts = function () {
  if (!this._counts) {
    this._counts = badgeCounts(this.games || []);
    // Abzeichen aus Spiele & Training (beim Speichern im Spiel mitgeschrieben)
    for (const g of this.xg || []) for (const b of g.badges || []) { const x = this._counts[b.pid] || (this._counts[b.pid] = {}); x[b.badge] = (x[b.badge] || 0) + 1; }
  }
  return this._counts;
};
/** Gespeicherte Abzeichen plus die aus der laufenden, noch nicht gespeicherten Partie.
 *  So steht ein Abzeichen sofort im Profil, nicht erst nach "Speichern". game = laufende Partie (TV: GAME, Handy: vom TV). */
function liveBadgeCounts(game) {
  const base = HIST.counts();
  if (!game || game.saved || !game.players || !game.legs) return base;
  let found;
  try { const pl = buildPayload(game); found = [...gameBadges(pl), ...finMilestones(pl, finBestBefore(game))]; } catch (e) { return base; }
  if (!found.length) return base;
  const c = {};
  for (const [pid, x] of Object.entries(base)) c[pid] = { ...x };
  found.forEach((x) => { const y = c[x.pid] || (c[x.pid] = {}); y[x.badge] = (y[x.badge] || 0) + 1; });
  return c;
}

/** Wohin ein Spieler wirft (Felder, Punkte auf dem Board) und wie oft er welches Doppel trifft. */
function dartStats(games, pid, xg) {
  const fields = {}, dots = [], dbl = {};
  let total = 0, miss = 0;
  for (const g of xg || []) for (const d of xWuerfe(g)) {   // Spiele & Training: Felder und Trefferbild (ohne Doppelquote)
    if (d.id !== pid) continue;
    total++;
    if (!d.s) miss++; else fields[d.s + ":" + d.m] = (fields[d.s + ":" + d.m] || 0) + 1;
    if (d.x != null && d.y != null) dots.push([d.x, d.y, g.started || g.ended || 0]);
  }
  for (const g of games) {
    const dblOut = (g.settings || {}).outMode !== "straight";
    for (const leg of g.legs) for (const t of leg.turns) {
      if (t.player_id !== pid) continue;
      let rem = t.remaining_before;
      for (const d of t.dart_list || []) {
        const [s, m, x, y] = d; total++;
        if (!s) miss++; else fields[s + ":" + m] = (fields[s + ":" + m] || 0) + 1;
        if (x != null && y != null) dots.push([x, y, g.started || 0]);
        if (dblOut && rem > 0 && (rem === 50 || (rem <= 40 && rem % 2 === 0))) {
          const n = rem === 50 ? 25 : rem / 2, z = dbl[n] || (dbl[n] = { n, att: 0, hit: 0 });
          z.att++; if (s === n && m === 2) z.hit++;
        }
        rem -= s * m; if (rem <= 1) break;
      }
    }
  }
  dots.sort((a, b) => a[2] - b[2]);   // die neuesten 500, egal aus welchem Spiel
  return { fields, dots: dots.slice(-500).map(([x, y]) => [x, y]), dbl: Object.values(dbl).sort((a, b) => b.att - a.att), total, miss };
}

/** Zwei Spieler gegeneinander: nur Partien, in denen beide gegeneinander gespielt haben. */
function duel(games, a, b) {
  const r = { games: 0, wa: 0, wb: 0, la: 0, lb: 0, pa: 0, da: 0, pb: 0, db: 0, last: [] };
  for (const g of games) {
    const A = g.players.find((p) => p.id === a), B = g.players.find((p) => p.id === b);
    if (!A || !B || (A.team != null && A.team === B.team)) continue;
    r.games++;
    const w = gameWinners(g);
    if (w.includes(a)) { r.wa++; r.last.push("a"); } else if (w.includes(b)) { r.wb++; r.last.push("b"); } else r.last.push("x");
    r.la += A.legs_won || 0; r.lb += B.legs_won || 0;
    for (const leg of g.legs) for (const t of leg.turns) {
      const sc = t.bust ? 0 : t.score;
      if (t.player_id === a) { r.pa += sc; r.da += t.darts; }
      if (t.player_id === b) { r.pb += sc; r.db += t.darts; }
    }
  }
  r.last = r.last.slice(-8);
  return r;
}

// ---------- Ehrentitel: Rekordhalter der Gesamtstatistik bekommen ein Symbol neben dem Namen
const TITLES = [
  { id: "avg", icon: "📈", name: "Bester Average", unit: "", min: (s) => s.darts >= 30, val: (s) => s.average, show: (v) => fmt1(v) },
  { id: "s180", icon: "🚀", name: "Meiste 180er", val: (s) => s.s180 },
  { id: "hf", icon: "🔥", name: "Höchstes Finish", val: (s) => s.high_finish },
  { id: "leg", icon: "⚡", name: "Kürzestes Leg", unit: "Darts", low: true, val: (s) => s.best_leg },
  { id: "wins", icon: "🏆", name: "Meiste Siege", val: (s) => s.wins },
  { id: "dbl", icon: "🎯", name: "Beste Doppelquote", min: (s) => s.dbl_attempts >= 15, val: (s) => s.checkout_rate, show: (v) => v.toLocaleString("de-DE") + " %" },
];
let HONORS = {}, RECORDS = [];
/** Rekorde aus der Statistik: bei Gleichstand bekommen alle das Symbol. */
function computeHonors(stats) {
  HONORS = {}; RECORDS = [];
  stats = stats.filter((s) => !s.online);   // Online-Spieler vom anderen Board: Zahlen aus ihrem Konto, keine Rekorde hier
  for (const t of TITLES) {
    const c = stats.filter((s) => (!t.min || t.min(s)) && t.val(s));
    if (!c.length) { RECORDS.push({ ...t, v: null, who: [] }); continue; }
    const best = t.low ? Math.min(...c.map(t.val)) : Math.max(...c.map(t.val));
    const who = c.filter((s) => t.val(s) === best);
    RECORDS.push({ ...t, v: best, who });
    if (who.length > 2) continue; // Gleichstand bei vielen: noch keine Ehrung, sonst traegt jeder alles
    who.forEach((s) => (HONORS[s.id] = HONORS[s.id] || []).push({ icon: t.icon, name: t.name, text: `${t.name}: ${t.show ? t.show(best) : best}${t.unit ? " " + t.unit : ""}` }));
  }
  return HONORS;
}
async function loadHonors() { try { computeHonors(await API.stats()); } catch (e) { /* egal */ } }
function honors(pid, big) {
  let h = (pid != null && HONORS[pid]) || [];
  if (CUP_HOLDER && pid === CUP_HOLDER.id) h = [{ icon: "🥇", text: "Goldenes Schweinchen · " + quarterLabel(CUP_HOLDER.q) }, ...h];
  if (SAU_HOLDER && pid === SAU_HOLDER.id) h = [{ icon: "🐽", text: "Sau des Abends vom " + sauDate(SAU_HOLDER.key) + " · trägt den Rüssel bis zum nächsten Abend" }, ...h];
  if (!h.length) return "";
  return `<span class="honors${big ? " big" : ""}">${h.map((x) => `<i title="${esc(x.text)}" aria-label="${esc(x.text)}">${x.icon}</i>`).join("")}</span>`;
}

// ---------- Darstellung

// Trefferkarte, Average-Kurve und Lernkurve je Set (heatBoardSVG, lineChartSVG, setKurveSVG): static/diagramme.js
/** Treffer eines Abends (optional nur ein Spieler) + der wildeste Ausreisser (weitester Pfeil von der Mitte). */
/** Pfeile eines Spiels aus "Spiele & Training": [{ id, s, m, x, y }]. Werfer aus g.wer; aeltere Spiele ohne wer nur,
 *  wenn er eindeutig ist (allein oder Elimination, dort reihum). */
function xWuerfe(g) {
  const n = (g.players || []).length, out = [];
  (g.turns || []).forEach((t, i) => {
    const pi = g.wer ? g.wer[i] : n === 1 ? 0 : g.kind === "elim" ? i % n : -1, p = g.players[pi];
    for (const d of t) out.push({ id: p ? p.id : null, s: d.s, m: d.m, x: d.x, y: d.y });
  });
  return out;
}
function eveningHeat(e, pid) {
  const fields = {}, dots = []; let worst = null, total = 0;
  for (const g of HIST.xg || []) {   // Spiele & Training (auch Training allein) desselben Abends
    if (eveningKey(g.started || g.ended) !== e.key) continue;
    for (const d of xWuerfe(g)) {
      if (pid != null && d.id !== pid) continue;
      total++;
      if (d.s) fields[d.s + ":" + d.m] = (fields[d.s + ":" + d.m] || 0) + 1;
      if (d.x != null && d.y != null) { dots.push([d.x, d.y]); const r = Math.hypot(d.x, d.y); if (!d.s && (!worst || r > worst.r)) worst = { r, x: d.x, y: d.y, id: d.id }; }
    }
  }
  for (const g of e.list || []) for (const leg of g.legs) for (const t of leg.turns) {
    if (pid != null && t.player_id !== pid) continue;
    for (const d of t.dart_list || []) {
      const [s, m, x, y] = d; total++;
      if (s) fields[s + ":" + m] = (fields[s + ":" + m] || 0) + 1;
      if (x != null && y != null) {
        dots.push([x, y]);
        const r = Math.hypot(x, y);
        if (!s && (!worst || r > worst.r)) worst = { r, x, y, id: t.player_id };
      }
    }
  }
  return { fields, dots, worst, total };
}

function badgeShelf(counts, compact, nur) {   // nur: "hat" = nur verdiente, "fehlt" = nur fehlende
  return `<div class="badges${compact ? " compact" : ""}">${BADGES.filter((b) => !nur || (nur === "hat") === !!counts[b.id]).map((b) => {
    const n = counts[b.id] || 0;
    return `<div class="badge${n ? "" : " off"}" title="${esc(b.desc)}"><span class="medal">${n ? b.icon : "?"}</span><span class="bn">${esc(b.name)}</span><span class="bd">${n ? (n > 1 ? n + "×" : "einmal") : esc(b.desc)}</span></div>`;
  }).join("")}</div>`;
}

// ---------- Live im Spiel: neue Abzeichen feiern
const BADGE_Q = { list: [], busy: false };
function checkBadges() {
  if (!GAME || isPhone()) return;
  let found;
  try { const pl = buildPayload(GAME); found = [...gameBadges(pl), ...finMilestones(pl, finBestBefore(GAME))]; } catch (e) { return; }
  const shown = new Set(GAME.badgesShown || []);
  const fresh = found.filter((x) => !shown.has(x.key));
  if (!fresh.length) return;
  GAME.badgesShown = [...shown, ...fresh.map((x) => x.key)];
  saveCurrent();
  const hist = HIST.counts();
  const before = {}; // wie oft schon in dieser Partie (vor diesem Moment)
  found.filter((x) => shown.has(x.key)).forEach((x) => { before[x.pid + x.badge] = (before[x.pid + x.badge] || 0) + 1; });
  for (const x of fresh) {
    const n = ((hist[x.pid] || {})[x.badge] || 0) + (before[x.pid + x.badge] || 0) + 1;
    before[x.pid + x.badge] = (before[x.pid + x.badge] || 0) + 1;
    const p = GAME.players.find((q) => q.id === x.pid) || (GAME.members || []).find((q) => q.id === x.pid) || PLAYERS[x.pid] || { name: "?" };
    BADGE_Q.list.push({ ...x, n, name: p.name });
  }
  runBadgeQueue();
}
function runBadgeQueue() {
  if (BADGE_Q.busy || !BADGE_Q.list.length) return;
  if (UI.showtime) { setTimeout(runBadgeQueue, 400); return; } // erst wenn die Show vorbei ist
  BADGE_Q.busy = true;
  const x = BADGE_Q.list.shift(), b = BADGE[x.badge];
  const isNew = x.n === 1;
  const el = document.createElement("div");
  el.className = "badgepop" + (isNew ? " new" : "");
  el.setAttribute("role", "status");
  el.innerHTML = `<div class="bp-medal"><span>${b.icon}</span><i class="shine"></i></div>
    <div class="bp-text"><span class="eyebrow">${isNew ? "Neues Abzeichen!" : `Abzeichen · ${x.n}. Mal`}</span><b>${esc(b.name)}</b><span class="bp-who">${avatar(x.pid, x.name, "sm")}${esc(x.name)}</span><span class="muted">${esc(b.desc)}</span></div>`;
  document.body.appendChild(el);
  Sound.badge(isNew);
  if (isNew) { FX.burst(innerWidth / 2, 120, 50); Caller.call("badge", { p: { id: x.pid, name: x.name } }); }
  setTimeout(() => el.classList.add("out"), isNew ? 3600 : 2600);
  setTimeout(() => { el.remove(); BADGE_Q.busy = false; runBadgeQueue(); }, isNew ? 4100 : 3100);
}

// ---------- Highlight-Fotos (180, High Finish)
/** Position fuer einen Dart ohne Koordinaten (Tastatur, Handy): Mitte des Feldes. */
function segPos(s, m) {
  if (!s) return null;
  if (s === 25) return m === 2 ? { x: 0, y: 0 } : { x: 0, y: -12 };
  const i = SEG_ORDER.indexOf(s), r = m === 3 ? 102 : m === 2 ? 164 : 130, a = i * 18 * Math.PI / 180;
  return { x: Math.round(r * Math.sin(a)), y: Math.round(-r * Math.cos(a)) };
}
function highlightSVG(darts, big, sub) {
  let s = boardSVG("hl").replace(/<svg viewBox="-232 -232 464 464"[^>]*>/, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-232 -262 464 524"><style>.num{font:700 21px "Bricolage Grotesque","Segoe UI",sans-serif;fill:#eef1f3}</style><rect x="-232" y="-262" width="464" height="524" fill="#0c0711"/>`);
  const marks = darts.map((d, i) => { const p = d.x !== undefined ? d : segPos(d.s, d.m); return p ? `<g transform="translate(${p.x},${p.y})"><circle r="10" fill="rgba(255,154,217,.3)"/><circle r="5" fill="#ff9ad9" stroke="#2a0420" stroke-width="1.6"/><text y="-13" text-anchor="middle" font-size="14" font-weight="700" fill="#ff9ad9" font-family="sans-serif">${i + 1}</text></g>` : ""; }).join("");
  s = s.replace('<g id="hl"></g>', `<g>${marks}</g><text x="0" y="-240" text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="24" fill="#ff4fc0">${esc(big)}</text><text x="0" y="252" text-anchor="middle" font-family="sans-serif" font-size="15" fill="#fdf0fb">${esc(sub)}</text>`);
  return "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(s)));
}
/** Teams: wer aus dem Team wirft. Die Mitglieder wechseln sich ab, jedes Leg beginnt ein anderer. */
function throwerOf(pi, info, legIdx) {
  const p = GAME.players[pi]; if (!p || !p.members) return p;
  const li = legIdx ?? GAME.legs.length - 1;
  return p.members[((info ? info.turnNo : 1) - 1 + li) % p.members.length];
}
function nextThrower(pi, S) {
  const p = GAME.players[pi]; if (!p || !p.members) return p;
  return throwerOf(pi, { turnNo: (S || gameState()).cur.players[pi].turns + 1 });
}
/** Wer wirft (bei Teams das Mitglied, das kann online an einem anderen Board stehen): t = Runde mit turnNo, ohne t wer als Naechstes dran ist */
function plAt(pi, t, li) { const p = GAME.players[pi]; return p && p.members ? (t ? throwerOf(pi, t, li) : nextThrower(pi)) : p; }
function pav(p, cls = "") { return p && p.members ? `<span class="avpair">${p.members.map((m) => avatar(m.id, m.name, cls)).join("")}</span>` : avatar(p && p.id, p && p.name, cls); }
function saveHighlight(kind, info) {
  if (isPhone()) return;
  const p = GAME.players[info.pi], who = throwerOf(info.pi, info) || p;
  const big = kind === "180" ? "180" : "High Finish " + info.score;
  const sub = `${who.name} · ${new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })}`;
  const h = { kind, player_id: who.id, score: info.score, darts: info.darts.map(label), image: highlightSVG(info.darts, big, sub), ...(remotePl(who) ? { no_photo: true } : {}) };
  API.addHighlight(h).catch(() => {});
}
function highlightCard(h) {
  const t = h.kind === "180" ? "180" : "Finish " + h.score;
  const d = new Date(h.created * 1000).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
  return `<button class="hlcard" data-hl="${h.id}"><img src="${esc(API.highlightUrl(h))}" alt="${esc(t)} von ${esc(h.name || "")}" loading="lazy"><span><b>${esc(t)}</b> ${esc(h.name || "")}<small>${d}${h.darts && h.darts.length ? " · " + esc(h.darts.join(" ")) : ""}</small></span></button>`;
}
function bindHighlights(root, list, after) {
  root.querySelectorAll("[data-hl]").forEach((b) => b.onclick = () => {
    const h = list.find((x) => String(x.id) === b.dataset.hl); if (!h) return;
    const bg = openModal(`<span class="eyebrow">${h.kind === "180" ? "Maximum" : "High Finish"}</span><h2>${esc(h.name || "")} · ${h.score}</h2>
      <img class="hlbig" src="${esc(API.highlightUrl(h))}" alt="">
      <p class="muted">${new Date(h.created * 1000).toLocaleString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}${h.darts && h.darts.length ? " · " + esc(h.darts.join(" · ")) : ""}</p>
      <div class="actions"><button class="btn ghost danger" data-a="del">Foto löschen</button><button class="btn gold" data-a="ok">Schließen</button></div>`, (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
    bg.querySelector('[data-a="ok"]').onclick = closeModal;
    bg.querySelector('[data-a="del"]').onclick = async () => { await API.deleteHighlight(h.id); closeModal(); if (after) after(); };
  });
}

// Beispieldaten fuer die Vorschau (simulierte Partien)
function simThrow(target, skill) {
  const r = Math.random();
  const idx = SEG_ORDER.indexOf(target.s);
  const nb = () => SEG_ORDER[(idx + (Math.random() < .5 ? 1 : 19)) % 20];
  if (target.s === 25) return r < .18 * skill ? { s: 25, m: 2 } : r < .55 ? { s: 25, m: 1 } : { s: SEG_ORDER[Math.floor(Math.random() * 20)], m: 1 };
  if (target.m === 3) return r < .22 * skill ? target : r < .82 ? { s: target.s, m: 1 } : { s: nb(), m: Math.random() < .1 ? 3 : 1 };
  if (target.m === 2) return r < .32 * skill ? target : r < .62 ? { s: target.s, m: 1 } : r < .85 ? { s: 0, m: 1 } : { s: nb(), m: 1 };
  return r < .85 ? target : { s: nb(), m: 1 };
}
function parseLabel(l) {
  if (l === "Bull") return { s: 25, m: 2 }; if (l === "25") return { s: 25, m: 1 };
  if (l[0] === "T") return { s: +l.slice(1), m: 3 }; if (l[0] === "D") return { s: +l.slice(1), m: 2 };
  return { s: +l, m: 1 };
}
function simulateGame(players, settings, skills) {
  const game = { settings, players, legs: [{ starter: 0, turns: [] }], started: Date.now() - 3600e3 };
  const n = players.length;
  for (let guard = 0; guard < 4000; guard++) {
    const leg = game.legs[game.legs.length - 1];
    let info = computeLeg(leg, n, settings);
    if (info.winner !== null) {
      const won = game.legs.filter((l) => computeLeg(l, n, settings).winner === info.winner).length;
      if (won >= settings.legsToWin) break;
      game.legs.push({ starter: (leg.starter + 1) % n, turns: [] }); continue;
    }
    const pi = info.cur;
    let last = leg.turns[leg.turns.length - 1];
    if (!last || info.turns[info.turns.length - 1].complete) { last = { pi, darts: [] }; leg.turns.push(last); }
    const ps = info.players[pi];
    const live = evalTurn(last.darts, ps.rem, ps.opened, settings);
    const way = live.opened ? checkoutWay(live.rem, 3 - last.darts.length, settings.outMode) : null;
    const target = way ? parseLabel(way[0]) : (Math.random() < .8 ? { s: 20, m: 3 } : { s: 19, m: 3 });
    last.darts.push(simThrow(settings.inMode === "double" && !live.opened ? { s: 20, m: 2 } : target, skills[pi]));
  }
  return game;
}
function seedDemo(local) {
  const names = ["Jürgen", "Klaus", "Ralf", "Thomas", "Bernd"];
  const ps = names.map((name) => { const p = { id: local.id(), name, created: Date.now() / 1000, archived: false }; local.db.players.push(p); return p; });
  const pick = (ids) => ids.map((i) => ({ id: ps[i].id, name: ps[i].name }));
  const st = { start: 501, inMode: "straight", outMode: "double", legsToWin: 2, demo: true };
  [[0, 1, 2, 3], [1, 3, 4], [0, 2, 4, 1]].forEach((ids, k) => {
    const g = simulateGame(pick(ids), st, ids.map((i) => [1.25, 1.1, .95, 1.4, .85][i]));
    const payload = buildPayload(g); payload.started -= (3 - k) * 86400; payload.ended -= (3 - k) * 86400;
    local.db.games.push({ ...payload, id: local.id() });
  });
  if (!UI.setup.order.length) { UI.setup.order = ps.slice(0, 3).map((p) => p.id); saveSetup(); }
}

