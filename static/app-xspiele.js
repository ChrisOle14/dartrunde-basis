"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Spiele & Training, Start der App
// ===================================================================== Spiele & Training
// Weitere Spiele neben 301/501 (Around the Clock, Cricket, …) und ein Trainingsmodus mit eigener Statistik.
// Bewusst getrennt vom normalen Spiel (GAME): eigener Zustand XG, eigene Ansichten #spiele und #xspiel,
// eigene Ablage (/api/extras). Gespeichert werden nur die Pfeile; der Stand wird jedes Mal aus allen
// Pfeilen neu gerechnet. So stimmt nach jeder Korrektur alles, auch wer gerade dran ist.
let XG = store("dartrunde.xg");
const XUI = { hold: null, holdTimer: null, finPending: false, elimOffen: null, nachElim: null, elimT: null, setup: store("dartrunde.xsetup") || { order: null, kind: "atc", opts: {} }, hist: null, statPid: null };
function xSave() { if (isPhone()) return; store("dartrunde.xg", XG); navGameSync(); pushState(); if (!XG) zielSync(); if (isOnlineX()) onlineQueue(); }
function xSaveSetup() { store("dartrunde.xsetup", XUI.setup); }

/** Ziel {s, m}: m 0 = jedes Feld der Zahl; any = jedes Doppel/Triple */
const xHit = (d, t) => !!t && d.s > 0 && (t.any ? (t.m === 2 ? d.m === 2 : d.m === 3) : d.s === t.s && (t.m === 0 || d.m === t.m));
const tName = (t) => !t ? "–" : t.any ? (t.m === 2 ? "Doppel" : "Triple") : t.s === 25 ? (t.m === 0 ? "Bull" : t.m === 2 ? "Bull" : "25") : (t.m === 3 ? "T" : t.m === 2 ? "D" : "") + t.s;
const tSay = (t) => t.any ? (t.m === 2 ? "ein Doppel" : "ein Triple") : t.s === 25 ? "Bull" : t.m === 3 ? "Triple " + deNum(t.s) : t.m === 2 ? "Doppel " + deNum(t.s) : bigFirst(deNum(t.s));
const pctTxt = (a, b) => b ? (Math.round(a / b * 1000) / 10).toLocaleString("de-DE") + " %" : "–";
const pctNum = (a, b) => b ? Math.round(a / b * 1000) / 10 : 0;
const fmtDe = (v) => (Math.round(v * 10) / 10).toLocaleString("de-DE");
const xPlayers = (n, f) => Array.from({ length: n }, f);
const CRICKET_NUMS = [20, 19, 18, 17, 16, 15, 25];
const HALVE_SEQ = [{ s: 15, m: 0 }, { s: 16, m: 0 }, { s: 0, m: 2, any: true }, { s: 17, m: 0 }, { s: 18, m: 0 }, { s: 0, m: 3, any: true }, { s: 19, m: 0 }, { s: 20, m: 0 }, { s: 25, m: 0 }];
const ZIEL_T = { t20: { s: 20, m: 3 }, t19: { s: 19, m: 3 }, t18: { s: 18, m: 3 }, d20: { s: 20, m: 2 }, d16: { s: 16, m: 2 }, bull: { s: 25, m: 2 }, s20: { s: 20, m: 0 } };
const ZIEL_NAME = { t20: "Triple 20", t19: "Triple 19", t18: "Triple 18", d20: "Doppel 20", d16: "Doppel 16", bull: "Bull", s20: "Die 20 (ganzes Segment)" };

const XDEFS = {
  // ---------------------------------------------------------------- Spiele
  atc: {
    name: "Around the Clock", icon: "🕐", group: "spiel", min: 1,
    short: "Der Reihe nach 1 bis 20 treffen, zum Schluss das Bull.",
    rules: [
      "Alle werfen der Reihe nach auf die 1, dann die 2, die 3 … bis zur 20 und zum Schluss aufs Bull.",
      "Erst wenn das Ziel getroffen ist, geht es zur nächsten Zahl. Das aktuelle Ziel blinkt auf dem Board.",
      "„Nur Doppel“ oder „Nur Triple“ macht es schwerer: dann zählt nur dieser Ring.",
      "Mit „springen weiter“ bringt ein Doppel zwei Zahlen weiter, ein Triple drei.",
      "Wer zuerst durch ist, gewinnt. Alleine geht es darum, mit möglichst wenigen Darts durchzukommen.",
    ],
    opts: [
      { key: "ring", label: "Was zählt", choices: { any: "Jedes Feld", d: "Nur Doppel", t: "Nur Triple" }, def: "any" },
      { key: "jump", label: "Doppel und Triple", choices: { aus: "Zählen wie ein Treffer", an: "Springen 2 bzw. 3 weiter" }, def: "aus", when: (o) => o.ring === "any", tag: (v) => v === "an" ? "D/T springen" : "" },
      { key: "bull", label: "Zum Schluss aufs Bull", choices: { ja: "Ja", nein: "Nein" }, def: "ja", tag: (v) => v === "ja" ? "mit Bull" : "ohne Bull" },
    ],
    init(n, o) {
      const seq = [...Array.from({ length: 20 }, (_, i) => i + 1), ...(o.bull !== "nein" ? [25] : [])];
      return { seq, ps: xPlayers(n, () => ({ idx: 0, darts: 0, hits: 0, fin: false, finDarts: 0 })) };
    },
    tgt(st, pi, o) {
      const s = st.seq[Math.min(st.ps[pi].idx, st.seq.length - 1)];
      return { s, m: o.ring === "d" ? 2 : o.ring === "t" ? (s === 25 ? 2 : 3) : 0 };
    },
    dart(st, pi, d, o) {
      const p = st.ps[pi]; p.darts++;
      if (p.fin || !xHit(d, this.tgt(st, pi, o))) return {};
      p.hits++;
      const at = st.seq[p.idx], last20 = st.seq.indexOf(20);
      const step = o.ring === "any" && o.jump === "an" && at !== 25 ? d.m : 1;
      p.idx = p.idx <= last20 ? Math.min(p.idx + step, last20 + 1) : p.idx + 1; // ueber die 20 hinaus geht es nur bis zum Bull
      if (p.idx >= st.seq.length) { p.fin = true; p.finDarts = p.darts; return { hit: true, ends: true }; }
      return { hit: true };
    },
    over(st) { return st.ps.some((p) => p.fin); },
    say(st, pi, o) { return ["x_target", { t: tSay(this.tgt(st, pi, o)) }]; },
    big(st, pi, o) { const p = st.ps[pi]; return p.fin ? { v: "✓", l: "Durch" } : { v: tName(this.tgt(st, pi, o)), l: "Ziel" }; },
    line(st, pi) { const p = st.ps[pi]; return `Treffer <b>${p.hits}</b> von <b>${p.darts}</b>`; },
    row(st, i, o) { const p = st.ps[i]; return { v: p.fin ? "✓" : tName(this.tgt(st, i, o)), mid: `<span class="xprog" title="${p.idx} von ${st.seq.length}"><i style="width:${Math.round(p.idx / st.seq.length * 100)}%"></i></span>`, sub: `${p.idx} von ${st.seq.length} geschafft` }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => { const A = st.ps[a], B = st.ps[b]; return (B.fin - A.fin) || (A.fin ? A.finDarts - B.finDarts : B.idx - A.idx) || A.darts - B.darts; }); },
    sum(st, i) { const p = st.ps[i]; return p.fin ? `durch mit ${p.finDarts} Darts` : `bis ${tName({ s: st.seq[p.idx], m: 0 })} gekommen`; },
    result(st, i) { const p = st.ps[i]; return { fin: p.fin, darts: p.darts, fin_darts: p.fin ? p.finDarts : null, reached: p.idx, hits: p.hits, rate: pctNum(p.hits, p.darts) }; },
  },

  cricket: {
    name: "Cricket", icon: "🏏", group: "spiel", min: 1,
    short: "15 bis 20 und Bull schließen und dabei Punkte sammeln.",
    rules: [
      "Es zählen nur die 15 bis 20 und das Bull. Alles andere ist ein Fehlwurf.",
      "Jede Zahl braucht drei Treffer, dann ist sie „zu“. Ein Doppel zählt zwei Treffer, ein Triple drei. Beim Bull zählt die 25 einfach, das Bull doppelt.",
      "Triffst du eine Zahl, die bei dir schon zu ist, bei jemand anderem aber noch nicht, gibt es Punkte in Höhe der Zahl.",
      "Gewonnen hat, wer alle Zahlen zu hat und dabei mindestens so viele Punkte wie alle anderen.",
      "Cut-Throat: Die Punkte bekommen die anderen, bei denen die Zahl noch offen ist. Hier gewinnt, wer alles zu hat und die wenigsten Punkte.",
      "Ist das Rundenlimit erreicht, gewinnt der Punktbeste (bei Cut-Throat der mit den wenigsten).",
    ],
    opts: [
      { key: "mode", label: "Variante", choices: { normal: "Normal", cut: "Cut-Throat" }, def: "normal" },
      { key: "limit", label: "Rundenlimit", choices: { 15: "15", 20: "20", 0: "Ohne" }, def: "20", tag: (v) => +v ? `max. ${v} Runden` : "ohne Rundenlimit" },
    ],
    init(n) { return { ps: xPlayers(n, () => ({ mk: Object.fromEntries(CRICKET_NUMS.map((x) => [x, 0])), pts: 0, marks: 0, darts: 0 })) }; },
    closed(p) { return CRICKET_NUMS.every((x) => p.mk[x] >= 3); },
    dart(st, pi, d, o) {
      const p = st.ps[pi]; p.darts++;
      if (!CRICKET_NUMS.includes(d.s)) return {};
      const hits = d.s === 25 ? Math.min(d.m, 2) : d.m, before = p.mk[d.s];
      p.mk[d.s] = Math.min(3, before + hits);
      const extra = before + hits - p.mk[d.s];
      const others = st.ps.filter((q, j) => j !== pi && q.mk[d.s] < 3);
      let scored = 0;
      if (extra && others.length) {
        scored = extra * d.s;
        if (o.mode === "cut") others.forEach((q) => { q.pts += scored; }); else p.pts += scored;
      }
      const useful = (p.mk[d.s] - before) + (scored ? extra : 0);
      p.marks += useful;
      return useful ? { hit: true, marks: useful } : {};
    },
    over(st, o) {
      const better = (a, b) => o.mode === "cut" ? a.pts <= b.pts : a.pts >= b.pts;
      if (st.ps.some((p) => this.closed(p) && st.ps.every((q) => q === p || better(p, q)))) return true;
      return +o.limit > 0 && st.turnsOf.every((t) => t >= +o.limit);
    },
    tgt(st, pi) { const p = st.ps[pi], x = CRICKET_NUMS.find((k) => p.mk[k] < 3); return x ? { s: x, m: x === 25 ? 0 : 3 } : null; },
    big(st, pi, o) { return { v: st.ps[pi].pts, l: o.mode === "cut" ? "Punkte (wenig ist gut)" : "Punkte" }; },
    line(st, pi) { const p = st.ps[pi], r = st.turnsOf[pi] + (st.live === pi ? 1 : 0); return `Treffer pro Runde <b>${r ? fmtDe(p.marks / r) : "0"}</b> · Zu <b>${CRICKET_NUMS.filter((k) => p.mk[k] >= 3).length}</b> von 7`; },
    table(st, o, C) {
      const ps = XG.players, sym = ["", "╱", "✕", "Ⓧ"];
      const head = `<tr><th></th>${ps.map((p, i) => `<th class="${i === C.cur && !C.over ? "cur" : ""}">${avatar(p.id, p.name, "sm")}<span>${esc(p.name)}</span></th>`).join("")}</tr>`;
      const rows = CRICKET_NUMS.map((k) => `<tr class="${st.ps.every((p) => p.mk[k] >= 3) ? "dead" : ""}"><td class="num">${k === 25 ? "Bull" : k}</td>${st.ps.map((p) => `<td class="mk c${p.mk[k]}">${sym[p.mk[k]]}</td>`).join("")}</tr>`).join("");
      return `<table class="xcrick">${head}${rows}<tr class="pts"><td class="num">Punkte</td>${st.ps.map((p) => `<td>${p.pts}</td>`).join("")}</tr></table>`;
    },
    rank(st, o) {
      const sgn = o.mode === "cut" ? 1 : -1;
      return st.ps.map((_, i) => i).sort((a, b) => { const A = st.ps[a], B = st.ps[b]; return (this.closed(B) - this.closed(A)) || sgn * (A.pts - B.pts) || B.marks - A.marks; });
    },
    sum(st, i, o) { const p = st.ps[i], r = Math.max(1, st.turnsOf[i]); return `${p.pts} Punkte · ${CRICKET_NUMS.filter((k) => p.mk[k] >= 3).length}/7 zu · ${fmtDe(p.marks / r)} pro Runde`; },
    result(st, i) { const p = st.ps[i]; return { pts: p.pts, marks: p.marks, rounds: st.turnsOf[i], mpr: st.turnsOf[i] ? Math.round(p.marks / st.turnsOf[i] * 100) / 100 : 0, closed: CRICKET_NUMS.filter((k) => p.mk[k] >= 3).length }; },
  },

  shanghai: {
    name: "Shanghai", icon: "🀄", group: "spiel", min: 1,
    short: "Runde 1 auf die 1, Runde 2 auf die 2 … Shanghai gewinnt sofort.",
    rules: [
      "In Runde 1 zählt nur die 1, in Runde 2 nur die 2 und so weiter.",
      "Punkte gibt es nur für die Zahl der Runde: Single einfach, Doppel doppelt, Triple dreifach.",
      "Wer in einer Runde Single, Doppel und Triple der Rundenzahl trifft, hat ein „Shanghai“ und gewinnt sofort.",
      "Sonst gewinnt nach der letzten Runde, wer die meisten Punkte hat.",
    ],
    opts: [{ key: "rounds", label: "Runden", choices: { 7: "7", 10: "10", 20: "20" }, def: "7", tag: (v) => v + " Runden" }],
    init(n) { return { sh: null, ps: xPlayers(n, () => ({ pts: 0, darts: 0, hits: 0, set: 0, tp: 0 })) }; },
    tgt(st, pi) { return { s: Math.min(st.turnsOf[pi] + 1, 20), m: 0 }; },
    dart(st, pi, d, o, i) {
      const p = st.ps[pi]; if (i === 0) { p.set = 0; p.tp = 0; }
      p.darts++;
      if (d.s !== this.tgt(st, pi).s) return {};
      p.pts += d.s * d.m; p.tp += d.s * d.m; p.hits++; p.set |= 1 << d.m;
      if (p.set === 14) { st.sh = pi; return { hit: true, ends: true }; }
      return { hit: true };
    },
    turnEnd(st, pi) { return st.sh === pi ? { fx: "highfinish", big: "Shanghai!", calls: [["x_shanghai"]] } : { calls: [["score", { n: st.ps[pi].tp }]] }; },
    over(st, o) { return st.sh !== null || st.turnsOf.every((t) => t >= +o.rounds); },
    say(st, pi) { return ["x_target", { t: tSay(this.tgt(st, pi)) }]; },
    big(st, pi) { return { v: tName(this.tgt(st, pi)), l: "Ziel" }; },
    line(st, pi) { return `Punkte <b>${st.ps[pi].pts}</b> · Treffer <b>${st.ps[pi].hits}</b>`; },
    row(st, i) { const p = st.ps[i]; return { v: p.pts, sub: `${p.hits} Treffer insgesamt${st.sh === i ? " · Shanghai!" : ""}` }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => ((b === st.sh) - (a === st.sh)) || st.ps[b].pts - st.ps[a].pts); },
    sum(st, i) { return st.sh === i ? `Shanghai! (${st.ps[i].pts} Punkte)` : `${st.ps[i].pts} Punkte`; },
    result(st, i) { const p = st.ps[i]; return { pts: p.pts, hits: p.hits, darts: p.darts, shanghai: st.sh === i }; },
  },

  killer: {
    name: "Killer", icon: "🔪", group: "spiel", min: 2,
    short: "Erst Killer werden, dann den anderen die Leben abschießen.",
    rules: [
      "Jeder bekommt zu Beginn eine eigene Zahl (sie steht neben dem Namen).",
      "Zuerst musst du das Doppel deiner eigenen Zahl treffen. Dann bist du „Killer“.",
      "Als Killer nimmt jeder Treffer auf das Doppel eines Mitspielers ihm ein Leben.",
      "Vorsicht: Triffst du als Killer dein eigenes Doppel, verlierst du selbst ein Leben (lässt sich abschalten).",
      "Wer keine Leben mehr hat, ist raus. Der Letzte, der übrig bleibt, gewinnt.",
    ],
    opts: [
      { key: "lives", label: "Leben", choices: { 3: "3", 5: "5" }, def: "3", tag: (v) => v + " Leben" },
      { key: "self", label: "Eigenes Doppel als Killer", choices: { ja: "Kostet ein Leben", nein: "Zählt nicht" }, def: "ja", tag: () => "" },
    ],
    prep(o, n) { const pool = Array.from({ length: 20 }, (_, i) => i + 1); for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; } o.nums = pool.slice(0, n); },
    init(n, o) { return { outs: 0, ps: xPlayers(n, () => ({ lives: +o.lives, killer: false, out: false, outAt: 0, darts: 0, kills: 0 })) }; },
    dart(st, pi, d, o) {
      const p = st.ps[pi], nm = (j) => XG.players[j].name; p.darts++;
      if (d.m !== 2 || d.s === 25) return {};
      const j = o.nums.indexOf(d.s); if (j < 0) return {};
      const hurt = (k) => { const q = st.ps[k]; q.lives--; if (q.lives <= 0) { q.out = true; q.outAt = ++st.outs; } return q.out; };
      if (j === pi) {
        if (!p.killer) { p.killer = true; return { hit: true, note: "Killer!", sub: nm(pi), calls: [["x_killer", { pi }]] }; }
        if (o.self !== "ja") return {};
        const gone = hurt(pi);
        return { hit: true, ends: gone, note: gone ? "Raus!" : "Autsch!", sub: gone ? nm(pi) + " hat sich selbst erwischt" : nm(pi) + " trifft sich selbst", calls: gone ? [["x_out", { pi }]] : [] };
      }
      if (!p.killer || st.ps[j].out) return {};
      const gone = hurt(j); p.kills++;
      return { hit: true, note: gone ? "Raus!" : "Treffer!", sub: gone ? nm(j) + " ist raus" : nm(j) + " verliert ein Leben", calls: gone ? [["x_out", { pi: j }]] : [] };
    },
    skip(st, i) { return st.ps[i].out; },
    over(st) { return st.ps.filter((p) => !p.out).length <= 1; },
    tgt(st, pi, o) {
      const p = st.ps[pi]; if (!p.killer) return { s: o.nums[pi], m: 2 };
      const foes = st.ps.map((q, j) => ({ q, j })).filter((x) => x.j !== pi && !x.q.out).sort((a, b) => a.q.lives - b.q.lives);
      return foes.length ? { s: o.nums[foes[0].j], m: 2 } : null;
    },
    hearts(p, o) { return "♥".repeat(Math.max(0, p.lives)) + "♡".repeat(Math.max(0, +o.lives - Math.max(0, p.lives))); },
    big(st, pi, o) { const p = st.ps[pi]; return p.killer ? { v: tName(this.tgt(st, pi, o)), l: "Killer · Ziel" } : { v: "D" + o.nums[pi], l: "Erst Killer werden" }; },
    line(st, pi, o) { const p = st.ps[pi]; return `Deine Zahl <b>${o.nums[pi]}</b> · Leben <b class="xlives">${this.hearts(p, o)}</b>${p.killer ? ` · <b>Killer</b>` : ""}`; },
    row(st, i, o) { const p = st.ps[i]; return { v: "D" + o.nums[i], mid: `<span class="xlives">${p.out ? "raus" : this.hearts(p, o)}</span>`, sub: p.out ? "ist raus" : p.killer ? "🔪 Killer" : "noch kein Killer", dim: p.out }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => { const A = st.ps[a], B = st.ps[b]; return (A.out - B.out) || (A.out ? B.outAt - A.outAt : B.lives - A.lives); }); },
    sum(st, i) { const p = st.ps[i]; return p.out ? `raus · ${p.kills} Leben abgenommen` : `${p.lives} ${p.lives === 1 ? "Leben" : "Leben"} übrig · ${p.kills} abgenommen`; },
    result(st, i) { const p = st.ps[i]; return { lives: p.lives, out: p.out, kills: p.kills }; },
  },

  elim: {
    name: "Elimination", icon: "💥", group: "spiel", min: 2,
    short: "Wie 301/501, aber: Wer auf deinem Stand landet, wirft dich zurück auf Start.",
    rules: [
      "Alle starten bei 301 oder 501 und zählen wie gewohnt herunter.",
      "Landest du nach deiner Runde genau auf dem Stand eines Mitspielers, muss er zurück auf den Start (301 bzw. 501). Er ist „eliminiert“ und fängt von vorn an. Eine Runde mit 0 Punkten oder ein Bust wirft niemanden zurück.",
      "Unter dem Stand siehst du, wen du gerade zurückwerfen kannst und wie viele Punkte du dafür brauchst.",
      "Wirfst du mehr, als du noch hast, ist das Busted: Die Runde zählt nicht, du bleibst beim Stand vor der Runde. Bei Double Out ist auch 1 Rest Busted.",
      "Bei Double Out muss der letzte Dart ein Doppel oder das Bull sein. Bei Single Out reicht jedes Feld.",
      "Wer zuerst genau auf 0 kommt, gewinnt.",
    ],
    opts: [
      { key: "start", label: "Start", choices: { 301: "301", 501: "501" }, def: "501", tag: (v) => v },
      { key: "out", label: "Check-out", choices: { straight: "Single Out", double: "Double Out" }, def: "double" },
    ],
    init(n, o) { return { win: -1, ps: xPlayers(n, () => ({ rem: +o.start, ts: +o.start, darts: 0, pts: 0, bustNow: false, busts: 0, kills: 0, back: 0, zp: 0, vp: 0 })) }; },
    dart(st, pi, d, o, i) {
      const p = st.ps[pi]; if (i === 0) { p.ts = p.rem; p.bustNow = false; st.last = null; }
      p.darts++;
      const v = d.s * d.m, nr = p.rem - v, dbl = o.out === "double";
      if (nr === 0 && (!dbl || d.m === 2)) { p.pts += v; p.rem = 0; st.win = pi; return { hit: true, ends: true }; }
      if (nr < 0 || (dbl && nr < 2)) { p.pts -= p.ts - p.rem; p.rem = p.ts; p.bustNow = true; p.busts++; return { bust: true, ends: true }; }
      p.rem = nr; p.pts += v;
      if (i < 2) return v ? { hit: true } : {};
      // Runde voll (3 Darts): wer genau auf meinem neuen Stand steht, muss zurueck auf Start
      const n = p.ts - p.rem, calls = [[n ? "score" : "zero", { n }]];
      const hit = n ? st.ps.map((q, j) => j).filter((j) => j !== pi && st.ps[j].rem === p.rem) : [];
      // zp/vp: wie viele Punkte Fortschritt das den anderen gekostet hat (Statistik "Punkte zurueckgesetzt")
      hit.forEach((j) => { const lost = +o.start - st.ps[j].rem; p.zp += lost; st.ps[j].vp += lost; st.ps[j].rem = +o.start; st.ps[j].back++; p.kills++; calls.push(["x_elim_spruch", { pi: j, n: +o.start, t: Caller.who(XG.players[pi]).who }]); });
      if (!hit.length) return { hit: !!v, calls };
      st.last = { by: pi, who: hit }; // bleibt sichtbar, bis der Naechste wirft (auch ohne Effekte)
      const names = hit.map((j) => XG.players[j].name).join(" und ");
      return { hit: true, calls, note: `Zurück auf ${o.start}!`, sub: `${XG.players[pi].name} landet auf ${p.rem} · ${names} ${hit.length > 1 ? "müssen" : "muss"} neu anfangen` };
    },
    turnEnd(st, pi) {
      const p = st.ps[pi];
      if (p.bustNow) return { fx: "bust", big: "Busted", sub: "Überworfen, " + XG.players[pi].name + " · bleibt bei " + p.rem, calls: [["busted"]] };
      return {};
    },
    over(st) { return st.win >= 0; },
    // Zu Beginn der Runde: Rest, und wen man mit hoechstens 40 Punkten eliminieren kann.
    // Der Satz mit Namen ist je Spieler eine Datei, die Zahl kommt aus den schon vorhandenen "… Punkte."-Saetzen.
    say(st, pi, o) {
      const r = [["x_rest", { n: st.ps[pi].rem }]], z = elimZiel(st, pi, 3, o);
      if (z) r.push(["x_elimkann", { p: XG.players[z.j], n: z.need }]);
      return r;
    },
    big(st, pi) { return { v: st.ps[pi].rem, l: "Rest" }; },
    avg(p) { return p.darts ? fmtDe(Math.max(0, p.pts) / p.darts * 3) : "–"; },
    line(st, pi, o) {
      const p = st.ps[pi], L = st.last && st.last.by === pi ? st.last : null;
      const now = L ? ` · <b class="xelim">💥 ${L.who.map((j) => esc(XG.players[j].name)).join(" und ")} zurück auf ${o.start}</b>` : "";
      return `Zurückgeworfen <b>${p.kills}×</b>${p.back ? ` · selbst zurück <b>${p.back}×</b>` : ""}${now}`;
    },
    extra(st, pi, info, o) {
      const p = st.ps[pi], left = 3 - (info && !info.complete ? info.darts.length : 0), mode = (XG.opts || {}).out || "double";
      // Wen kann ich mit den restlichen Darts zurueckwerfen? (genau auf seinen Stand, ohne zu ueberwerfen)
      const foes = st.ps.map((q, j) => ({ j, need: p.rem - q.rem })).filter((x) => x.j !== pi && x.need > 0 && x.need <= left * 60 && st.ps[x.j].rem !== +XG.opts.start)
        .sort((a, b) => a.need - b.need).slice(0, 3);
      const z = elimZiel(st, pi, left, XG.opts || {}), zw = z ? ` (${z.weg.map(coLabel).join(" ")})` : "";
      const elim = foes.length ? `<span class="alt">💥 Zurückwerfen: ${foes.map((x) => `${esc(XG.players[x.j].name)} mit <b>${x.need}</b>${z && z.j === x.j ? zw : ""}`).join(" · ")}</span>` : "";
      const ways = p.rem <= 170 ? checkoutWays(p.rem, left, mode, XG.players[pi].id) : [];
      const co = ways.length ? `<span class="eyebrow">Checkout</span><span class="way">${ways[0].map((w) => `<span>${coLabel(w)}</span>`).join("")}</span>${ways.slice(1).map((w) => `<span class="alt">oder ${w.map(coLabel).join(" ")}</span>`).join("")}` : "";
      return co + elim;
    },
    aim(st, pi, info) {
      const p = st.ps[pi], left = 3 - (info && !info.complete ? info.darts.length : 0);
      const w = p.rem <= 170 ? checkoutWays(p.rem, left, (XG.opts || {}).out || "double", XG.players[pi].id)[0] : null;
      const z = w && w[0] ? null : elimZiel(st, pi, left, XG.opts || {}), d = w && w[0] ? w[0] : z ? z.weg[0] : null;
      return d ? { s: d.s, m: d.m } : null;
    },
    row(st, i) {
      const p = st.ps[i], hit = st.last && st.last.who.includes(i);
      return { v: p.rem, mid: hit ? `<span class="tag xelim">💥 zurück</span>` : "", sub: `${p.back ? `${p.back}× zurück` : ""}${p.back && p.kills ? " · " : ""}${p.kills ? `${p.kills}× zurückgeworfen` : ""}` };
    },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => ((b === st.win) - (a === st.win)) || st.ps[a].rem - st.ps[b].rem); },
    // Am Ende: wie viele Punkte jeder insgesamt werfen musste (Start + was er durchs Zurueckwerfen
    // verloren hat) und wie viele Punkte er den anderen weggenommen hat
    sum(st, i) {
      const p = st.ps[i], z = (n) => Math.max(0, n).toLocaleString("de-DE");
      return [st.win === i ? "ausgecheckt" : "Rest " + p.rem, `${z(p.pts)} Punkte geworfen`, `Average ${this.avg(p)}`,
        p.kills ? `${p.kills}× zurückgeworfen, ${z(p.zp)} Punkte weggenommen` : "niemanden zurückgeworfen",
        p.back ? `selbst ${p.back}× zurück, ${z(p.vp)} Punkte verloren` : ""].filter(Boolean).join(" · ");
    },
    // Ende-Fenster am TV: die zwei Zahlen gross, der Rest klein darunter
    ende(st, i) {
      const p = st.ps[i], z = (n) => Math.max(0, n).toLocaleString("de-DE");
      return `<span class="xende"><span><b>${z(p.pts)}</b>Punkte geworfen</span><span><b>${z(p.zp)}</b>Punkte weggenommen</span></span>
        <span class="muted">${st.win === i ? "ausgecheckt" : "Rest " + p.rem} · Average ${this.avg(p)} · ${p.kills}× zurückgeworfen${p.back ? ` · selbst ${p.back}× zurück (${z(p.vp)} verloren)` : ""}</span>`;
    },
    result(st, i) { const p = st.ps[i]; return { rem: p.rem, fin: st.win === i, darts: p.darts, avg: p.darts ? Math.round(Math.max(0, p.pts) / p.darts * 300) / 100 : 0, kills: p.kills, back: p.back, busts: p.busts, zp: p.zp, vp: p.vp }; },
  },

  halveit: {
    name: "Halve-It", icon: "✂️", group: "spiel", min: 1,
    short: "Feste Ziele je Runde. Kein Treffer? Punkte werden halbiert.",
    rules: [
      "Jede Runde hat ein festes Ziel: 15, 16, ein Doppel, 17, 18, ein Triple, 19, 20 und zum Schluss das Bull.",
      "Treffer auf das Ziel bringen ihren Feldwert als Punkte (beim Doppel- bzw. Triple-Ziel zählt jedes Doppel bzw. Triple).",
      "Triffst du in einer Runde gar nicht, werden deine Punkte halbiert.",
      "Nach der Bull-Runde gewinnt, wer die meisten Punkte hat.",
    ],
    opts: [],
    init(n) { return { ps: xPlayers(n, () => ({ pts: 0, darts: 0, hits: 0, th: 0, tp: 0, halved: 0 })) }; },
    tgt(st, pi) { return HALVE_SEQ[Math.min(st.turnsOf[pi], HALVE_SEQ.length - 1)]; },
    dart(st, pi, d, o, i) {
      const p = st.ps[pi]; if (i === 0) { p.th = 0; p.tp = 0; }
      p.darts++;
      if (!xHit(d, this.tgt(st, pi))) return {};
      p.pts += d.s * d.m; p.tp += d.s * d.m; p.th++; p.hits++;
      return { hit: true };
    },
    turnEnd(st, pi) {
      const p = st.ps[pi];
      if (p.th) return { calls: [["score", { n: p.tp }]] };
      p.pts = Math.floor(p.pts / 2); p.halved++;
      return { big: "Halbiert!", sub: XG.players[pi].name + " hat jetzt " + p.pts, calls: [["x_halved"]] };
    },
    over(st) { return st.turnsOf.every((t) => t >= HALVE_SEQ.length); },
    say(st, pi) { return ["x_target", { t: tSay(this.tgt(st, pi)) }]; },
    big(st, pi) { return { v: tName(this.tgt(st, pi)), l: "Ziel" }; },
    line(st, pi) { return `Punkte <b>${st.ps[pi].pts}</b> · Halbiert <b>${st.ps[pi].halved}×</b>`; },
    row(st, i) { const p = st.ps[i]; return { v: p.pts, sub: `${p.hits} Treffer insgesamt · ${p.halved}× halbiert` }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => st.ps[b].pts - st.ps[a].pts); },
    sum(st, i) { return `${st.ps[i].pts} Punkte · ${st.ps[i].halved}× halbiert`; },
    result(st, i) { const p = st.ps[i]; return { pts: p.pts, hits: p.hits, halved: p.halved }; },
  },

  highscore: {
    name: "Highscore", icon: "📈", group: "spiel", min: 1,
    short: "Eine feste Zahl Runden: Wer die meisten Punkte wirft, gewinnt.",
    rules: [
      "Ganz einfach: Jeder wirft eine feste Zahl von Runden mit je drei Darts.",
      "Alle Punkte werden zusammengezählt, kein Überwerfen, kein Check-out.",
      "Wer am Ende die meisten Punkte hat, gewinnt. Gut zum Aufwärmen.",
    ],
    opts: [{ key: "rounds", label: "Runden", choices: { 5: "5", 8: "8", 10: "10", 15: "15" }, def: "8", tag: (v) => v + " Runden" }],
    init(n) { return { ps: xPlayers(n, () => ({ pts: 0, darts: 0, tp: 0, best: 0 })) }; },
    dart(st, pi, d, o, i) { const p = st.ps[pi]; if (i === 0) p.tp = 0; p.darts++; p.pts += d.s * d.m; p.tp += d.s * d.m; return {}; },
    turnEnd(st, pi) {
      const p = st.ps[pi], n = p.tp; p.best = Math.max(p.best, n);
      if (n === 180) return {};
      if (n >= 140) return { fx: "ton40", big: String(n), sub: "Ton Forty", calls: [["score", { n }]] };
      if (n >= 100) return { fx: "ton", big: String(n), sub: "Die Tonne!", calls: [["score", { n }]] };
      return { calls: [[n ? "score" : "zero", { n }]] };
    },
    over(st, o) { return st.turnsOf.every((t) => t >= +o.rounds); },
    big(st, pi) { return { v: st.ps[pi].pts, l: "Punkte" }; },
    line(st, pi) { return `Beste Runde <b>${st.ps[pi].best}</b>`; },
    row(st, i) { const p = st.ps[i]; return { v: p.pts, sub: `beste Runde ${p.best}` }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => st.ps[b].pts - st.ps[a].pts); },
    sum(st, i) { const p = st.ps[i]; return `${p.pts} Punkte · Ø ${p.darts ? fmtDe(p.pts / p.darts * 3) : "–"}`; },
    result(st, i) { const p = st.ps[i]; return { pts: p.pts, darts: p.darts, avg: p.darts ? Math.round(p.pts / p.darts * 300) / 100 : 0, best: p.best }; },
  },

  // ---------------------------------------------------------------- Training
  ziel: {
    name: "Zielwurf", icon: "🎯", group: "training", min: 1,
    short: "Immer auf dasselbe Ziel, z. B. Triple 20. Trefferquote mit Verlauf.",
    rules: [
      "Du wirfst alle Darts auf ein festes Ziel, zum Beispiel Triple 20.",
      "Gezählt werden die Treffer genau aufs Ziel (Trefferquote) und wie oft du wenigstens das richtige Segment erwischst.",
      "Beim Bull zählt das Bull als Treffer, die 25 als Segment.",
      "Am Ende siehst du Quote und Punkteschnitt. Unter „Statistik“ siehst du, wie du dich entwickelst.",
      "Mit mehreren wirft jeder abwechselnd seine Runde, jeder bekommt seine eigene Statistik.",
    ],
    opts: [
      { key: "target", label: "Ziel", choices: { t20: "T20", t19: "T19", t18: "T18", d20: "D20", d16: "D16", bull: "Bull", s20: "20" }, def: "t20" },
      { key: "rounds", label: "Runden (je 3 Darts)", choices: { 10: "10", 20: "20", 33: "33" }, def: "10", tag: (v) => `${v} Runden` },
    ],
    init(n) { return { ps: xPlayers(n, () => ({ darts: 0, hits: 0, seg: 0, pts: 0, th: 0 })) }; },
    tgt(st, pi, o) { return ZIEL_T[o.target] || ZIEL_T.t20; },
    dart(st, pi, d, o, i) {
      const p = st.ps[pi], t = this.tgt(st, pi, o); if (i === 0) p.th = 0;
      p.darts++; p.pts += d.s * d.m;
      if (d.s === t.s) p.seg++;
      if (xHit(d, t)) { p.hits++; p.th++; return { hit: true }; }
      return {};
    },
    turnEnd(st, pi) { return { calls: [["x_hits", { n: st.ps[pi].th }]] }; },
    over(st, o) { return st.turnsOf.every((t) => t >= +o.rounds); },
    say(st, pi, o) { return st.turnsOf[pi] === 0 ? ["x_target", { t: tSay(this.tgt(st, pi, o)) }] : null; },
    big(st, pi, o) { return { v: tName(this.tgt(st, pi, o)), l: "Ziel" }; },
    line(st, pi) { const p = st.ps[pi]; return `Treffer <b>${p.hits}/${p.darts}</b> · Segment <b>${pctTxt(p.seg, p.darts)}</b>`; },
    row(st, i) { const p = st.ps[i]; return { v: pctTxt(p.hits, p.darts), sub: `${p.hits}/${p.darts} Treffer · Segment ${pctTxt(p.seg, p.darts)}` }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => pctNum(st.ps[b].hits, st.ps[b].darts) - pctNum(st.ps[a].hits, st.ps[a].darts)); },
    sum(st, i) { const p = st.ps[i]; return `${p.hits} von ${p.darts} getroffen (${pctTxt(p.hits, p.darts)}) · Ø ${p.darts ? fmtDe(p.pts / p.darts * 3) : "–"}`; },
    result(st, i, o) { const p = st.ps[i]; return { target: o.target, darts: p.darts, hits: p.hits, seg: p.seg, pts: p.pts, rate: pctNum(p.hits, p.darts), seg_rate: pctNum(p.seg, p.darts), avg: p.darts ? Math.round(p.pts / p.darts * 300) / 100 : 0 }; },
    best: { key: (r) => r.target, v: (r) => r.darts >= 15 ? r.rate : null, label: "Trefferquote" },
  },

  bob27: {
    name: "Bob's 27", icon: "🔢", group: "training", min: 1,
    short: "Doppel-Training: D1 bis D20 und Bull, Start mit 27 Punkten.",
    rules: [
      "Du startest mit 27 Punkten. Runde 1 geht auf Doppel 1, Runde 2 auf Doppel 2 … bis Doppel 20, zum Schluss das Bull.",
      "Jeder Treffer bringt den Wert des Doppels dazu (D5 = 10 Punkte, Bull = 50).",
      "Triffst du in einer Runde kein einziges Mal, wird der Wert des Doppels abgezogen.",
      "Fällt dein Stand auf 0 oder darunter, ist das Training für dich vorbei (lässt sich abschalten).",
      "Profis kommen meist ohne Absturz durch. Ziel: möglichst hoher Stand.",
    ],
    opts: [{ key: "out", label: "Bei 0 oder weniger", choices: { ja: "Ist Schluss", nein: "Weiterspielen" }, def: "ja", tag: (v) => v === "ja" ? "" : "ohne Ausscheiden" }],
    init(n) { return { ps: xPlayers(n, () => ({ score: 27, darts: 0, hits: 0, th: 0, out: false, low: 27 })) }; },
    tgt(st, pi) { const r = st.turnsOf[pi]; return { s: r < 20 ? r + 1 : 25, m: 2 }; },
    dart(st, pi, d, o, i) {
      const p = st.ps[pi], t = this.tgt(st, pi); if (i === 0) p.th = 0;
      p.darts++;
      if (!xHit(d, t)) return {};
      p.hits++; p.th++; p.score += t.s * 2;
      return { hit: true };
    },
    turnEnd(st, pi, info, o) {
      const p = st.ps[pi], t = info.tgt, calls = [["x_hits", { n: p.th }]];
      if (!p.th) p.score -= t.s * 2;
      p.low = Math.min(p.low, p.score);
      if (p.score <= 0 && o.out === "ja") { p.out = true; return { big: "Vorbei", sub: XG.players[pi].name + " ist bei " + p.score, calls }; }
      return { calls };
    },
    skip(st, i) { return st.ps[i].out || st.turnsOf[i] >= 21; },
    over(st) { return st.ps.every((p, i) => p.out || st.turnsOf[i] >= 21); },
    say(st, pi) { return ["x_target", { t: tSay(this.tgt(st, pi)) }]; },
    big(st, pi) { return { v: tName(this.tgt(st, pi)), l: "Stand " + st.ps[pi].score }; },
    line(st, pi) { const p = st.ps[pi]; return `Stand <b>${p.score}</b> · Doppel getroffen <b>${p.hits}/${p.darts}</b> (${pctTxt(p.hits, p.darts)})`; },
    row(st, i) { const p = st.ps[i]; return { v: p.score, sub: p.out ? "ausgeschieden" : `${pctTxt(p.hits, p.darts)} Doppel · bei ${tName(this.tgt(st, i))}`, dim: p.out }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => (st.ps[a].out - st.ps[b].out) || st.ps[b].score - st.ps[a].score); },
    sum(st, i) { const p = st.ps[i]; return `${p.out ? "ausgeschieden bei " + tName(this.tgt(st, i)) + ", " : ""}Stand ${p.score} · Doppelquote ${pctTxt(p.hits, p.darts)}`; },
    result(st, i) { const p = st.ps[i]; return { score: p.score, hits: p.hits, darts: p.darts, rate: pctNum(p.hits, p.darts), out: p.out, done: !p.out && st.turnsOf[i] >= 21 }; },
    best: { key: () => "", v: (r) => r.score, label: "Stand" },
  },

  c121: {
    name: "Checkout 121", icon: "✅", group: "training", min: 1,
    short: "In 9 Darts auschecken (Double Out). Geschafft? Das Ziel steigt.",
    rules: [
      "Du startest bei 121 (oder dem gewählten Wert) und hast 9 Darts, also drei Runden, um auf 0 zu kommen.",
      "Der letzte Dart muss ein Doppel oder das Bull sein, wie bei Double Out. Überwerfen setzt auf den Stand vor der Runde zurück.",
      "Geschafft: Das nächste Ziel ist eins höher. Nicht geschafft: Das Ziel bleibt.",
      "Wie bei 501 werden dir die Checkout-Wege angezeigt.",
      "Am Ende zählen Erfolgsquote und das höchste Ziel, das du gecheckt hast.",
    ],
    opts: [
      { key: "start", label: "Start", choices: { 61: "61", 81: "81", 121: "121" }, def: "121", tag: (v) => "Start " + v },
      { key: "tries", label: "Versuche", choices: { 5: "5", 10: "10", 20: "20" }, def: "10", tag: (v) => v + " Versuche" },
    ],
    init(n, o) { return { ps: xPlayers(n, () => ({ target: +o.start, rem: +o.start, used: 0, att: 0, ok: 0, best: 0, darts: 0, ts: +o.start, okNow: false })) }; },
    dart(st, pi, d, o, i) {
      const p = st.ps[pi]; if (i === 0) { p.ts = p.rem; p.okNow = false; }
      p.used++; p.darts++;
      const nr = p.rem - d.s * d.m;
      if (nr === 0 && d.m === 2) {
        p.ok++; p.att++; p.best = Math.max(p.best, p.target); p.target++; p.rem = p.target; p.used = 0; p.okNow = true;
        return { hit: true, ends: true };
      }
      if (nr < 2) { p.rem = p.ts; return { bust: true, ends: true }; }
      p.rem = nr; return {};
    },
    turnEnd(st, pi) {
      const p = st.ps[pi];
      if (p.okNow) return { fx: "checkout", big: "Check!", sub: XG.players[pi].name + " · nächstes Ziel " + p.target, calls: [["x_check"]] };
      p.used = Math.ceil(p.used / 3) * 3;
      if (p.used >= 9) { p.att++; p.rem = p.target; p.used = 0; return { big: "Nicht geschafft", sub: "Nächster Versuch: wieder " + p.target, calls: [["x_nocheck"]] }; }
      return {};
    },
    skip(st, i, o) { return st.ps[i].att >= +o.tries; },
    over(st, o) { return st.ps.every((p) => p.att >= +o.tries); },
    say(st, pi) { return ["x_rest", { n: st.ps[pi].rem }]; },
    big(st, pi) { return { v: st.ps[pi].rem, l: "Rest" }; },
    line(st, pi, o) { const p = st.ps[pi]; return `Ziel <b>${p.target}</b> · noch <b>${9 - p.used}</b> Darts · Versuch <b>${Math.min(p.att + 1, +o.tries)}/${o.tries}</b> · geschafft <b>${p.ok}</b>`; },
    extra(st, pi, info) {
      const p = st.ps[pi], left = 3 - (info && !info.complete ? info.darts.length : 0);
      const ways = p.rem <= 170 ? checkoutWays(p.rem, left, "double", XG.players[pi].id) : [];
      return ways.length ? `<span class="eyebrow">Checkout</span><span class="way">${ways[0].map((w) => `<span>${coLabel(w)}</span>`).join("")}</span>${ways.slice(1).map((w) => `<span class="alt">oder ${w.map(coLabel).join(" ")}</span>`).join("")}` : (p.rem <= 170 ? `<span class="none">Mit ${left === 1 ? "einem Dart" : left + " Darts"} kein Finish möglich</span>` : "");
    },
    aim(st, pi, info) { const p = st.ps[pi], left = 3 - (info && !info.complete ? info.darts.length : 0); const w = p.rem <= 170 ? checkoutWay(p.rem, left, "double", XG.players[pi].id) : null; return w && w[0] ? { s: w[0].s, m: w[0].m } : null; },
    row(st, i, o) { const p = st.ps[i]; return { v: p.rem, sub: `Ziel ${p.target} · ${p.ok}/${p.att} geschafft${p.att >= +o.tries ? " · fertig" : ""}` }; },
    rank(st) { return st.ps.map((_, i) => i).sort((a, b) => st.ps[b].ok - st.ps[a].ok || st.ps[b].best - st.ps[a].best); },
    sum(st, i) { const p = st.ps[i]; return `${p.ok} von ${p.att} geschafft (${pctTxt(p.ok, p.att)})${p.best ? " · höchstes Ziel " + p.best : ""}`; },
    result(st, i, o) { const p = st.ps[i]; return { start: +o.start, att: p.att, ok: p.ok, rate: pctNum(p.ok, p.att), best: p.best, darts: p.darts }; },
    best: { key: (r) => String(r.start), v: (r) => r.att >= 5 ? r.rate : null, label: "Erfolgsquote" },
  },
};
/** Elimination: ab wie nah (Punkte bis zum Stand eines Mitspielers) Licht und Ansage kommen */
const ELIM_NAH = 40;
/** Einfacher Weg, um mit den restlichen Pfeilen genau "need" Punkte zu werfen: lieber Singles als Doppel/Triple,
 *  gleiche Zahl zweimal (16 + 16), sonst 20 + Rest. Die uebrigen Pfeile muessen dann danebengehen. */
function elimWeg(need, left) {
  if (!(need > 0) || left < 1) return null;
  if (need <= 20) return [{ s: need, m: 1 }];
  if (left >= 2 && need <= 40) return need % 2 === 0 ? [{ s: need / 2, m: 1 }, { s: need / 2, m: 1 }] : [{ s: 20, m: 1 }, { s: need - 20, m: 1 }];
  if (need <= 40 && need % 2 === 0) return [{ s: need / 2, m: 2 }];
  if (need <= 60 && need % 3 === 0) return [{ s: need / 3, m: 3 }];
  return null;
}
/** Wen kann der Werfer mit hoechstens ELIM_NAH Punkten eliminieren? Der, den es am meisten kostet (niedrigster Stand).
 *  Liefert { j, need, weg } oder null. Wer noch auf Start steht, zaehlt nicht (da gibt es nichts zurueckzusetzen). */
function elimZiel(st, pi, left, o) {
  const p = st.ps[pi], start = +o.start || 501, min = o.out === "straight" ? 1 : 2;
  const c = st.ps.map((q, j) => ({ j, need: p.rem - q.rem, rem: q.rem }))
    .filter((x) => x.j !== pi && x.need > 0 && x.need <= ELIM_NAH && x.rem !== start && x.rem >= min)
    .map((x) => ({ ...x, weg: elimWeg(x.need, left) })).filter((x) => x.weg)
    .sort((a, b) => a.rem - b.rem || a.need - b.need);
  return c[0] || null;
}
const XORDER = { spiel: ["atc", "cricket", "shanghai", "killer", "elim", "halveit", "highscore"], training: ["ziel", "bob27", "c121"] };

/** Optionen mit Standardwerten auffuellen */
function xOpts(kind, o = {}) {
  const def = XDEFS[kind], r = {};
  for (const x of def.opts) r[x.key] = o[x.key] !== undefined && x.choices[o[x.key]] !== undefined ? String(o[x.key]) : x.def;
  return r;
}
function xOptText(kind, o) {
  return XDEFS[kind].opts.filter((x) => !x.when || x.when(o)).map((x) => x.tag ? x.tag(o[x.key]) : x.choices[o[x.key]]).filter(Boolean);
}

/** Rechnet den ganzen Stand aus den gespeicherten Pfeilen. */
// Wie 501: Spiele, die Punkte zaehlen, bekommen dieselben Effekte, Ansagen und Sprueche.
// Spalten der Tafel: [Mitte, Wert]. Die letzte Spalte ist bei Punkte-Spielen der Average, sonst die Trefferquote.
const XSPALTEN = { atc: ["Fortschritt", "Ziel"], shanghai: ["", "Punkte"], killer: ["Leben", "Zahl"], elim: ["", "Rest"], halveit: ["", "Punkte"],
  highscore: ["", "Punkte"], ziel: ["", "Quote"], bob27: ["", "Stand"], c121: ["", "Rest"] };
const xPunkte = (kind) => kind === "elim" || kind === "highscore";
/** Eine fertige Runde: Punkte (ohne Busted) und Treffer */
function xRundeWert(t) {
  const bust = t.res.some((r) => r.bust);
  return { bust, score: bust ? 0 : t.darts.reduce((a, d) => a + d.s * (d.s === 25 && d.m === 3 ? 2 : d.m), 0), hits: t.res.filter((r) => r.hit).length };
}
/** Abzeichen eines Spiels aus "Spiele & Training": dieselben Pfeil-Abzeichen wie bei 501 (Triple-Trio, Bullen-Hattrick,
 *  Bed & Breakfast, Maximum, 100er-Maschine, Oink), dazu Matchsieger und Abzeichen der Spiele selbst.
 *  xg = { kind, opts, players, turns } (laufendes Spiel oder nachgerechnet). Gleiche Form wie gameBadges: { pid, badge, key }. */
function xBadgesOf(xg) {
  const C = xCompute(xg), out = [], rounds = C.turns.filter((t) => t.complete);
  const pid = (t) => xg.players[t.pi].id;
  const pseudo = { settings: { start: 501 }, legs: [{ leg: 1, turns: rounds.map((t) => {
    const w = xRundeWert(t);
    return { player_id: pid(t), turn_no: t.ti + 1, score: w.score, bust: w.bust, checkout: false, dart_list: t.darts.map((d) => [d.s, d.m]) };
  }) }] };
  gameBadges(pseudo).forEach((x) => { if (x.badge !== "grosser-fisch") out.push({ ...x, key: "x:" + x.key }); });
  for (const t of rounds) {
    if (xg.kind === "shanghai") {
      const ms = new Set(t.darts.filter((d) => d.s === t.round).map((d) => d.m));
      if (ms.has(1) && ms.has(2) && ms.has(3)) out.push({ pid: pid(t), badge: "shanghai", key: `x:sh:${t.ti}` });
    }
    if (xg.kind === "cricket") {
      const marks = t.darts.reduce((a, d) => a + (d.s === 25 ? Math.min(d.m, 2) : d.s >= 15 && d.s <= 20 ? d.m : 0), 0);
      if (marks >= 9) out.push({ pid: pid(t), badge: "weisses-pferd", key: `x:wp:${t.ti}` });
    }
  }
  if (C.over && XDEFS[xg.kind].group === "spiel" && xg.players.length > 1) {
    const w = xg.players[XDEFS[xg.kind].rank(C.st, C.o)[0]];
    if (w) out.push({ pid: w.id, badge: "matchsieg", key: "x:win:" + w.id });
  }
  return out;
}
/** Neue Abzeichen waehrend eines Spiels aus "Spiele & Training" feiern (wie checkBadges bei 501, auch online) */
function xCheckBadges() {
  if (!XG || isPhone()) return;
  let found; try { found = xBadgesOf(XG); } catch (e) { return; }
  const shown = new Set(XG.badgesShown || []), fresh = found.filter((x) => !shown.has(x.key));
  if (!fresh.length) return;
  XG.badgesShown = [...shown, ...fresh.map((x) => x.key)];
  const hist = HIST.counts(), before = {};
  found.filter((x) => shown.has(x.key)).forEach((x) => { before[x.pid + x.badge] = (before[x.pid + x.badge] || 0) + 1; });
  for (const x of fresh) {
    const n = ((hist[x.pid] || {})[x.badge] || 0) + (before[x.pid + x.badge] || 0) + 1;
    before[x.pid + x.badge] = (before[x.pid + x.badge] || 0) + 1;
    const p = XG.players.find((q) => q.id === x.pid) || PLAYERS[x.pid] || { name: "?" };
    BADGE_Q.list.push({ ...x, n, name: p.name });
  }
  runBadgeQueue();
}
/** Average (Punkte-Spiele) bzw. Trefferquote eines Spielers, aus allen seinen Pfeilen */
function xQuote(C, pi) {
  let darts = 0, pts = 0, hits = 0;
  C.turns.forEach((t) => { if (t.pi !== pi) return; const w = xRundeWert(t); darts += t.darts.length; pts += w.score; hits += w.hits; });
  if (xPunkte(XG.kind) || XG.kind === "ziel") return { v: darts ? fmt1(pts / darts * 3) : "–", l: "Ø" };
  return { v: darts ? Math.round(hits / darts * 100) + " %" : "–", l: "Quote" };
}
function xLetzte(C, pi) {
  const t = [...C.turns].reverse().find((x) => x.pi === pi && x.complete); if (!t) return "–";
  const w = xRundeWert(t);
  return xPunkte(XG.kind) ? (w.bust ? "Busted" : String(w.score)) : w.hits === 1 ? "1 Treffer" : w.hits + " Treffer";
}
/** Fuer On Fire und Bust-Serie: die fertigen Runden so, wie 501 sie kennt */
const xNach = (C) => ({ turns: C.turns.filter((t) => t.complete).map((t) => ({ pi: t.pi, complete: true, ...xRundeWert(t) })) });
function xCompute(g) {
  const def = XDEFS[g.kind], o = g.opts, n = g.players.length;
  const st = def.init(n, o); st.turnsOf = Array(n).fill(0); st.live = -1;
  const turns = []; let cur = 0, over = false;
  for (let ti = 0; ti < g.turns.length && !over; ti++) {
    const darts = g.turns[ti], pi = cur;
    const info = { ti, pi, darts: [], res: [], complete: false, round: st.turnsOf[pi] + 1, tgt: def.tgt ? def.tgt(st, pi, o) : null };
    st.live = pi;
    for (let i = 0; i < darts.length; i++) {
      const r = def.dart(st, pi, darts[i], o, i, info) || {};
      info.darts.push(darts[i]); info.res.push(r);
      over = def.over(st, o, n);
      if (r.ends || over || info.darts.length === 3) { info.complete = true; break; }
    }
    info.void = darts.length - info.darts.length; // Pfeile nach dem Rundenende zaehlen nicht
    if (info.complete) {
      info.out = (def.turnEnd && def.turnEnd(st, pi, info, o)) || {};
      st.turnsOf[pi]++; st.live = -1;
      over = def.over(st, o, n);
      if (!over) { cur = xNextPi(def, st, pi, n, o); if (cur < 0) over = true; }
    }
    turns.push(info);
  }
  if (!over && !turns.length && def.skip && def.skip(st, 0, o)) over = true;
  return { def, st, turns, cur, over, n, o };
}
function xNextPi(def, st, pi, n, o) {
  for (let k = 1; k <= n; k++) { const j = (pi + k) % n; if (!def.skip || !def.skip(st, j, o)) return j; }
  return -1;
}

// ------------------------------------------------------------ Spielzuege
function xAddDart(d) {
  if (!XG || UI.modal || UI.showtime) return;
  if (!ONL.applying && !xMineTurn()) { notMineToast(); return; } // Online: der Spieler wirft an seinem eigenen Board
  Sound.unlock();
  if (XUI.hold) { clearTimeout(XUI.holdTimer); XUI.hold = null; }
  const C = xCompute(XG); if (C.over || XUI.finPending) return;
  if (d.s === 25 && d.m === 3) d.m = 2;
  const last = C.turns[C.turns.length - 1];
  if (!last || last.complete) XG.turns.push([]);
  { const wer = XG.players[last && !last.complete ? last.pi : C.cur], ds = wer && wer.id != null ? playerSet(wer.id) : "";   // Statistik je Pfeil-Set, wie bei 501
    if (ds && ds !== "gemischt" && !d.ds) d.ds = ds; }
  XG.turns[XG.turns.length - 1].push(d);
  xSave();
  const A = xCompute(XG), info = A.turns[A.turns.length - 1], r = info.res[info.res.length - 1] || {};
  Sound.thud(d);
  if (r.hit && d.x !== undefined) onBoardBurst(d, 24);
  const sag = () => (r.calls || []).forEach(([k, a]) => Caller.call(k, { ...(a || {}), p: a && a.pi !== undefined ? XG.players[a.pi] : XG.players[info.pi] }));
  // Elimination: nach dem Spruch darf die Ansage fuer den Naechsten kommen ("Jetzt ist … dran. Noch …"), siehe xRelease
  const sagE = () => { sag(); xElimFertig(); };
  const who0 = XG.players[info.pi];
  /** Elimination: wirft jemand einen anderen zurueck auf Start, laeuft ein Elimination-Video
   *  (Datei "elim…", "_m"/"_w" wie beim Finish nach dem Werfer) genau einmal, mit seinem eigenen Ton ("Eliminated").
   *  Der Spruch kommt erst, wenn das Video vorbei ist, damit sich beides nicht ueberlagert.
   *  Laeuft gerade noch eine andere Show (z. B. 180), kommt es danach. Haengt nie an Effekt- oder WLED-Einstellung. */
  function elimVideo(r, who) {
    if (API.mode !== "server" || isPhone() || !FinishVid.has("elim", genderOf(who.id))) return false;
    const g = XG, t0 = Date.now();
    FinishVid.pick("elim", genderOf(who.id)); // Online: Video gleich festlegen, damit es mit den Pfeilen an die anderen Boards geht
    const go = () => {
      if (XG !== g) return;
      // erst wenn keine andere Show laeuft und der Caller fertig ist (Punkte-Ansage), damit sich nichts ueberlagert
      if ((UI.showtime || UI.modal || Caller.playing || (Caller.q || []).length) && Date.now() - t0 < 12000) { setTimeout(go, 300); return; }
      if (UI.modal) { if (r.note) FX.banner(r.note, r.sub || "", "small", 2200); sagE(); return; }
      FX.vidOnceShow("elim", genderOf(who.id), r.note || "Eliminiert!", who.name, r.sub || "", "", () => { if (XG === g) sagE(); }, true);
    };
    setTimeout(go, 1900);
    return true;
  }
  if (xPunkte(XG.kind) && info.complete) {
    // wie 501: erst Punkte und Spruch, dann was das Spiel noch dazu sagt (z. B. "Ralf muss zurück auf 501!")
    r.calls = (r.calls || []).filter(([k]) => k !== "score" && k !== "zero" && k !== "busted");
    xTurnDone(A, info);
    const elim = XG.kind === "elim" && r.calls.some(([k]) => k === "x_elim_spruch");
    // Reihenfolge: erst Elimination-Video und Spruch, dann die Ansage fuer den Naechsten.
    // Wird waehrenddessen gezogen, wartet die Ansage (xRelease). Laenger als 20 s wartet sie nie.
    if (!A.over && elim) { XUI.elimOffen = XG; clearTimeout(XUI.elimT); XUI.elimT = setTimeout(xElimFertig, 20000); }
    if (!A.over && elim && elimVideo(r, who0)) { /* Video + Spruch */ }
    else if (!A.over) setTimeout(() => { if (r.note) FX.banner(r.note, r.sub || "", "small", 2200); if (elim) sagE(); else sag(); }, r.calls.length || r.note ? 1900 : 0);
    xRender(); hitRipple(d); return;
  }
  if (r.note) FX.banner(r.note, r.sub || "", "small", 1500);
  sag();
  if (info.complete) xTurnDone(A, info);
  xRender();
  hitRipple(d);
}
/** Runde fertig: Effekt, Ansage, dann bis zum Ziehen stehen lassen. */
function xTurnDone(A, info) {
  const who = XG.players[info.pi], out = info.out || {};
  xCheckBadges();
  const t180 = info.darts.length === 3 && info.darts.every((d) => d.s === 20 && d.m === 3);
  if (xPunkte(XG.kind)) {
    // Punkte-Spiele: dieselben Effekte, Ansagen und Sprueche wie bei 501 (Tonne, 180, Schnapszahl, Null, On Fire …).
    // Der Sieg selbst kommt wie bei 501 als eigene Feier (xFinish).
    const w = xRundeWert(info), st = A.st.ps && A.st.ps[info.pi];
    // Elimination: wer in dieser Runde jemanden zurueckwirft, bekommt keinen Spruch fuer eine schlechte Runde
    const elim = XG.kind === "elim" && (info.res || []).some((r) => (r && r.calls || []).some(([k]) => k === "x_elim_spruch"));
    if (!(A.over && !w.bust)) rundenFx({ pi: info.pi, score: w.score, bust: w.bust, darts: info.darts, rem: st && st.rem !== undefined ? st.rem : undefined }, xNach(A), who, false, elim);
    (out.calls || []).filter(([k]) => k !== "score" && k !== "zero" && k !== "busted").forEach(([k, a]) => Caller.call(k, { ...(a || {}), p: who }));
  } else if (xRundeWert(info).score === 69) { // 69 geworfen: das 69er-Video wie bei 501, auch hier
    show69(who.name);
    (out.calls || []).filter(([k]) => k !== "x_hits").forEach(([k, a]) => Caller.call(k, { ...(a || {}), p: who }));
  } else if (t180) {
    if (!FinishVid.has("180")) { Sound.s180(); FX.confetti(320); FX.fireworks(3); }
    celebrate("180", "180", "Hundertachtzig, " + who.name + "!", "dim", 2600); Caller.call("s180");
  } else if (!out.fx && !out.big && info.darts.length === 3 && info.darts.every((d) => d.s === 0)) {
    // dreimal daneben: derselbe Spruch wie bei 501 statt nur "Kein Treffer"
    const i = spruch("zero"); FX.banner("0", SPRUECHE.zero[i], "small", 2600); Caller.call("zero", { i });
    (out.calls || []).filter(([k]) => k !== "x_hits" && k !== "score" && k !== "zero").forEach(([k, a]) => Caller.call(k, { ...(a || {}), p: who }));
  } else {
    if (out.fx) celebrate(out.fx, out.big || "", out.sub || who.name, "small", 1700);
    else if (out.big) FX.banner(out.big, out.sub || "", "small", 1700);
    (out.calls || []).forEach(([k, a]) => Caller.call(k, { ...(a || {}), p: who }));
  }
  // Online, Runde vom anderen Board: warten, bis dort gezogen ist (kommt als XG.online.gezogen), wie bei 501.
  // Kommt nichts, nach 45 s weiter. Auch das Spielende zaehlt erst nach dem Ziehen drueben.
  if (isOnlineX() && remotePl(who)) {
    XUI.hold = { ti: info.ti, remote: true, n: info.ti + 1 };
    clearTimeout(XUI.holdTimer); XUI.holdTimer = setTimeout(() => { if (XUI.hold && XUI.hold.remote) xRelease(); }, 45000);
    onlineSignale();   // schon gezogen gemeldet (kam mit denselben Pfeilen)?
    return;
  }
  if (A.over) { // Mit Kamera erst nach dem Ziehen werten, damit man noch korrigieren kann
    if (camActive()) { XUI.finPending = true; Sound.ton(); FX.banner("Spiel vorbei?", "Pfeile ziehen, dann zählt es", "small", 2400); }
    else setTimeout(() => xFinish(), 900);
    return;
  }
  XUI.hold = { ti: info.ti };
  clearTimeout(XUI.holdTimer);
  if (!camActive()) XUI.holdTimer = setTimeout(xRelease, 1500);
}
function xRelease() {
  const h = XUI.hold;
  clearTimeout(XUI.holdTimer); XUI.hold = null; xClearDoubts(); xRender();
  xGezogen(h);
  // Online: drueben gezogen -> Pfeile, die hier schon geworfen wurden, jetzt zaehlen
  if (h && h.remote) setTimeout(() => { if (UI.modal || XUI.hold || !CAM.queue.length) return; const q = CAM.queue.splice(0); q.forEach((ev) => onCamEvent({ ...ev, replay: true })); }, 0);
  const C = xCompute(XG); if (C.over) { if (h && h.remote && !XG.saved) xFinish(); return; }
  // Elimination: Video und Spruch laufen noch -> "Jetzt ist … dran" erst danach
  if (XUI.elimOffen && XUI.elimOffen === XG) {
    const g = XG, cur = C.cur;
    XUI.nachElim = () => { if (XG !== g) return; const C2 = xCompute(XG); if (!C2.over && C2.cur === cur) xSayTurn(C2, false); };
    return;
  }
  xSayTurn(C, false);
}
/** Elimination: Video und Spruch sind durch (oder 20 s vorbei): jetzt die aufgeschobene Ansage fuer den Naechsten */
function xElimFertig() {
  const f = XUI.nachElim; XUI.elimOffen = null; XUI.nachElim = null; clearTimeout(XUI.elimT);
  if (f) f();
}
/** Online: eigene Runde, Pfeile hier gezogen -> dem anderen Board melden, dort geht es jetzt auch weiter */
function xGezogen(h) {
  if (!h || h.remote || ONL.applying || !isOnlineX()) return;
  XG.online.gezogen = { n: h.ti + 1 }; xSave();
}
function xSayTurn(C, first) {
  if (!SETTINGS.caller_enabled) return;
  const p = XG.players[C.cur], segs = [];
  if (!first && XG.players.length > 1) segs.push(...Caller.lines("turn", { p }));
  const x = C.def.say ? C.def.say(C.st, C.cur, C.o) : null;
  (x && Array.isArray(x[0]) ? x : x ? [x] : []).forEach(([k, a]) => segs.push(...Caller.lines(k, { p, ...a })));
  Caller.speak(segs);
}
function xClearDoubts() { if (!XG) return; let ch = false; XG.turns.forEach((t) => t.forEach((d) => { if (d.doubt) { delete d.doubt; ch = true; } })); if (ch) xSave(); }
function xEndTurn() {
  if (!XG || UI.modal) return;
  if (XUI.finPending) { XUI.finPending = false; xFinish(); return; }
  if (XUI.hold) { xRelease(); return; }
  for (let i = 0; i < 3; i++) {
    const C = xCompute(XG); if (C.over) return;
    const l = C.turns[C.turns.length - 1];
    if (i > 0 && (!l || l.complete)) break;
    xAddDart({ s: 0, m: 1 });
    const C2 = xCompute(XG), l2 = C2.turns[C2.turns.length - 1]; if (l2 && l2.complete) break;
  }
}
function xUndo() {
  if (!XG) return;
  if (XG.saved) { toast("Das Spiel ist schon gespeichert."); return; }
  const t = XG.turns[XG.turns.length - 1];
  if (!t) { toast("Nichts zum Zurücknehmen."); return; }
  if (isOnlineX()) { // Online: nur eigene Pfeile zuruecknehmen (fremde korrigiert man ueber K)
    const C = xCompute(XG), lt = C.turns[C.turns.length - 1], p = lt && XG.players[lt.pi];
    if (remotePl(p)) { toast(`Der letzte Pfeil kam von ${siteName(p.site)}. Korrigieren geht mit K.`); return; }
  }
  clearTimeout(XUI.holdTimer); XUI.hold = null; XUI.finPending = false; closeModal();
  t.pop(); if (!t.length) XG.turns.pop();
  xSave(); xRender();
}
/** Nach einer Korrektur: Halten, Spielende usw. neu bestimmen */
function xAfterChange() {
  xSave();
  const C = xCompute(XG), last = C.turns[C.turns.length - 1];
  if (XUI.hold) { const t = C.turns[XUI.hold.ti]; if (!t || !t.complete) { clearTimeout(XUI.holdTimer); XUI.hold = null; } }
  if (XUI.finPending && !C.over) XUI.finPending = false;
  if (C.over && !XUI.finPending && !XG.saved) { if (camActive()) XUI.finPending = true; else { xRender(); setTimeout(xFinish, 300); return; } }
  else if (!C.over && last && last.complete && !XUI.hold && last.ti === XG.turns.length - 1 && XG.turns[last.ti].length) {
    XUI.hold = { ti: last.ti }; if (!camActive()) XUI.holdTimer = setTimeout(xRelease, 1500);
  }
  xRender();
}
function xBounce(ev) {
  const t = XG.turns[XG.turns.length - 1]; if (!t || !t.length) return;
  const p = ev.x !== undefined ? mmToSvg(ev.x, ev.y) : null;
  let di = -1, best = Infinity;
  t.forEach((d, i) => { if (d.s === 0) return; const dist = p && d.x !== undefined ? Math.hypot(d.x - p.x, d.y - p.y) : 1000 - i; if (dist < best) { best = dist; di = i; } });
  if (di < 0) return;
  const old = t[di]; t[di] = { s: 0, m: 1, x: old.x, y: old.y, bounce: true };
  xAfterChange();
  Sound.miss(); toast(`Abpraller: ${label(old)} zählt nicht. Falsch? Mit K korrigieren.`);
}
function xOnTakeout() {
  if (XUI.hold && XUI.hold.remote) return; // Online: dort wird gezogen, nicht hier
  if (UI.modal) return;
  if (XUI.finPending) { XUI.finPending = false; xFinish(); return; }
  if (XUI.hold) { if (UI.showtime && document.body.classList.contains("busted")) FX.endShowtime(false); xRelease(); return; }
  const C = xCompute(XG), last = C.turns[C.turns.length - 1];
  if (!C.over && last && !last.complete && last.darts.length) { xEndTurn(); if (XUI.hold) xRelease(); }
}
function xCam(ev) {
  if (UI.modal && UI.modal.kind !== "xend") { CAM.queue.push(ev); return; }
  if (UI.modal) return; // Endfenster: Pfeile ziehen aendert nichts mehr
  if (ev.type === "dart") {
    const C = xCompute(XG);
    if (C.over || XUI.finPending) { toast("Das Spiel ist vorbei. Erst Pfeile ziehen."); return; }
    if (XUI.hold && XUI.hold.remote) { CAM.queue.push(ev); return; } // Online: erst wenn drueben gezogen ist
    if (XUI.hold) { toast("Die Runde ist schon voll. Erst Pfeile ziehen, dann ist der Nächste dran."); return; }
    const p = mmToSvg(ev.x, ev.y), dd = { s: ev.s, m: ev.m, x: p.x, y: p.y, cam: true, ev: ev.id, evt: Math.round(ev.t) };
    const doubt = dartDoubt(ev); if (doubt) dd.doubt = doubt;
    if (UI.showtime && UI.showtime.el.classList.contains("vonce")) FX.endShowtime(); // Elimination-/69er-Video: der Pfeil zaehlt
    xAddDart(dd); UI.spzN = (UI.spzN || 0) + 1;
  } else if (ev.type === "bounceout") xBounce(ev);
  else if (ev.type === "takeout") { xOnTakeout(); if (isKamStyle()) pfLoad(true); spitzeStichprobe(); }
}

// ------------------------------------------------------------ Ende, Speichern
function xResultPayload(C) {
  const { def, st, o } = C, rank = def.rank(st, o);
  return {
    kind: XG.kind, name: def.name, group: def.group, opts: o, started: XG.started / 1000, ended: Date.now() / 1000,
    players: XG.players.map((p, i) => ({ id: p.id, name: p.name, place: rank.indexOf(i) + 1, ...def.result(st, i, o) })),
    winner_id: def.group === "spiel" && XG.players.length > 1 ? XG.players[rank[0]].id : null,
    // Stelle auf der Scheibe und Pfeil-Set je Pfeil
    turns: XG.turns.map((t) => t.map((d) => ({ s: d.s, m: d.m, ...(d.x != null && d.y != null ? { x: Math.round(d.x), y: Math.round(d.y) } : {}), ...(d.ds ? { ds: d.ds } : {}) }))),
    wer: C.turns.map((t) => t.pi),   // wer die Runde geworfen hat (Spieler-Nummer)
    ...(XG.online ? { online: true } : {}),   // Online: nur das Heim-Board meldet ans Konto
  };
}
async function xStore(C) {
  if (XG.saved || !XG.turns.length) return;
  const pay = xResultPayload(C);
  try { pay.badges = xBadgesOf(XG).map(({ pid, badge, key }) => ({ pid, badge, key })); } catch (e) { pay.badges = []; }
  // Bestwerte im Training: mit der bisherigen Statistik vergleichen (vor dem Speichern)
  const bd = C.def.best, prev = bd ? await xHist().catch(() => []) : [];
  if (bd) {
    pay.players.forEach((r) => {
      const v = bd.v(r); if (v == null) return;
      const old = prev.filter((g) => g.kind === XG.kind).flatMap((g) => g.players.filter((x) => x.id === r.id && bd.key(x) === bd.key(r))).map((x) => bd.v(x)).filter((x) => x != null);
      if (old.length && v > Math.max(...old)) r.record = true;
    });
  }
  XG.saved = true; XG.result = pay.players; xSave();
  try { await API.saveExtra(pay); XUI.hist = null; HIST.drop(); }
  catch (e) { XG.saved = false; xSave(); toast("Konnte nicht speichern: " + e.message); }
}
async function xFinish() {
  if (!XG) return;
  if (isOnlineX() && !ONL.applying && !XG.saved) { // Online: eigenes Spielende hier gezogen -> drueben auch feiern
    const C0 = xCompute(XG), lt = C0.turns[C0.turns.length - 1];
    if (lt && !remotePl(XG.players[lt.pi])) XG.online.gezogen = { n: XG.turns.length };
  }
  const C = xCompute(XG); if (!C.over) { xRender(); return; }
  xClearDoubts();
  const { def, st, o } = C, rank = def.rank(st, o), party = def.group === "spiel" && XG.players.length > 1, g = XG;
  await xStore(C);
  if (XG !== g) return;
  // Wie bei 501: Spielende ins Testprotokoll, damit Licht und Erkennung ausgewertet werden koennen
  if (API.mode === "server" && !isPhone() && !g.logged) { g.logged = true; API.call("POST", "testlog/leg", { game_id: String(g.started || ""), leg: 1, gewinner: (XG.players[rank[0]] || {}).name || "", finish: 0 }).catch(() => {}); }
  xRender();
  if (party) {
    const w = XG.players[rank[0]];
    Sound.boom(); Sound.fanfare(); FX.confetti(320); FX.fireworks(6);
    // Am Ende die normalen Sieg-Videos wie bei 501, passend zum Gewinner. Die grosse Zahl: Elimination das Finish, sonst der Wert aus der Tafel
    // (Punkte), wo es keine Zahl gibt die Darts.
    const pw = st.ps[rank[0]] || {}, rv = def.row ? def.row(st, rank[0], o).v : pw.pts; // Cricket hat keine Tafelzeile
    const fopt = { score: XG.kind === "elim" ? pw.ts : typeof rv === "number" ? rv : pw.darts || 0, who: w };
    celebrate("matchwin", "Sieg!", `${w.name} gewinnt ${def.name}`, "dim", 2300, () => { if (XG === g) xEndModal(); }, fopt);
    Caller.call("x_win", { p: w });
  } else {
    Sound.fanfare(); FX.confetti(180);
    FX.banner(def.group === "training" ? "Training fertig" : "Geschafft", def.name, "", 2000);
    Caller.call(def.group === "training" ? "x_train_end" : "x_win", { p: XG.players[rank[0]] });
    setTimeout(() => { if (XG === g) xEndModal(); }, 1700);
  }
}
function xEndModal() {
  if (!XG || (location.hash || "") !== "#xspiel") return;
  const C = xCompute(XG), { def, st, o } = C, rank = def.rank(st, o), party = def.group === "spiel" && XG.players.length > 1;
  const recs = Object.fromEntries((XG.result || []).map((r) => [r.id, r]));
  const bg = openModal(`
    ${CROWN}
    <span class="eyebrow">${esc(def.name)}${xOptText(XG.kind, o).length ? " · " + esc(xOptText(XG.kind, o).join(" · ")) : ""}</span>
    ${party ? `<div style="display:grid;place-items:center">${avatar(XG.players[rank[0]].id, XG.players[rank[0]].name, "xl")}</div><h2>${esc(XG.players[rank[0]].name)} gewinnt</h2>` : `<h2>${def.group === "training" ? "Training fertig" : "Geschafft"}</h2>`}
    <div class="list xresult">${rank.map((i, k) => { const p = XG.players[i], rec = recs[p.id]; return `<div class="item"><span class="t"><b class="xplace">${k + 1}.</b>${avatar(p.id, p.name, "sm")}<b>${esc(p.name)}</b>${rec && rec.record ? ` <span class="tag gold">🏆 Neuer Bestwert</span>` : ""}</span>${def.ende ? `<span class="stack" style="gap:4px;align-items:flex-end;text-align:right">${def.ende(st, i, o)}</span>` : `<span class="muted">${esc(def.sum(st, i, o))}</span>`}</div>`; }).join("")}</div>
    <div class="actions"><button class="btn" data-a="back">Andere Spiele</button><button class="btn gold big" data-a="again">Nochmal</button></div>
    <span class="hint"><kbd>Enter</kbd> nochmal · Die Ergebnisse stehen unter „Spiele &amp; Training“ › Statistik</span>`,
    (k) => { if (k === "Enter") again(); if (k === "Escape") back(); });
  UI.modal.kind = "xend";
  const again = () => { closeModal(); xStart(XG.kind, XG.opts, [...XG.players.slice(1), XG.players[0]], !!XG.online); };
  const back = () => { closeModal(); XG = null; xSave(); location.hash = "#spiele/" + (def.group === "training" ? "training" : ""); };
  bg.querySelector('[data-a="again"]').onclick = again;
  bg.querySelector('[data-a="back"]').onclick = back;
  // Wie bei 501 ("Nächstes Leg"): bei Spielen mit mehreren Spielern startet die naechste Runde nach der eingestellten Zeit
  // von selbst (Optionen > Handy, 0 = aus). Nicht online, dort startet jedes Board sonst sein eigenes Spiel.
  const total = Math.max(0, Math.min(120, Math.round(+SETTINGS.leg_next_seconds || 0))), hint = bg.querySelector(".hint");
  if (total && party && !isOnlineX() && hint) {
    const bar = document.createElement("div"); bar.className = "legbar"; bar.innerHTML = `<i style="animation-duration:${total}s"></i>`; hint.before(bar);
    let n = total; const g = XG;
    const tick = () => {
      if (!UI.modal || UI.modal.kind !== "xend" || XG !== g) return;
      if (n <= 0) { again(); return; }
      hint.innerHTML = `Nochmal in <b class="legn">${n}</b> s · <kbd>Enter</kbd> oder Handy sofort`;
      n--; UI.xendTimer = setTimeout(tick, 1000);
    };
    clearTimeout(UI.xendTimer); tick();
  }
}
function xStart(kind, opts, players, online) {
  const def = XDEFS[kind], o = xOpts(kind, opts);
  if (def.prep) def.prep(o, players.length);
  XG = { kind, opts: o, players: players.map((p) => ({ id: p.id, name: p.name, ...(online && p.site ? { site: p.site, rid: p.rid } : {}) })), turns: [], started: Date.now(), saved: false };
  if (online) { // Online: neue Spiel-Id, ein laufendes Online-501 ist damit vorbei
    XG.online = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) };
    if (isOnlineGame()) { ONL.applying = true; GAME = null; saveCurrent(); ONL.applying = false; }
  }
  xBegin();
}
/** XG steht: anzeigen, Ansage und Intro. Auch fuer ein Online-Spiel, das am anderen Board gestartet wurde. */
function xBegin() {
  const def = XDEFS[XG.kind], o = XG.opts;
  if (XG.kind === "elim") Caller.prewarmElim(XG.players, o.start);
  XUI.hold = null; XUI.finPending = false; clearTimeout(XUI.holdTimer);
  HIST.load().catch(() => {}); // fuer die Abzeichen-Zaehlung
  xSave();
  if ((location.hash || "") === "#xspiel") VIEWS.xspiel(); else location.hash = "#xspiel";
  const C = xCompute(XG), say = () => { Caller.call("game_on", { p: XG.players[0] }); xSayTurn(C, true); };
  API.wled("start");
  if (!SETTINGS.effects_enabled) { say(); return; }
  FX.intro({ players: XG.players, title: def.name + (xOptText(XG.kind, o).length ? " · " + xOptText(XG.kind, o).join(" · ") : "") }, effectMs("start"), say);
}
/** Spiele & Training: Text der Rueckfrage. Speichern laesst sich nur ein angefangenes Training. */
function xAbbruchInfo(xg) {
  const training = XDEFS[xg.kind].group === "training" && xg.turns.length > 0 && !xg.saved;
  return { kannSpeichern: training, text: training ? "Mit Speichern zählt in der Statistik, was bisher geworfen wurde. Ohne Speichern zählt nichts davon." : "Das Spiel wird nicht gespeichert." };
}
/** Laufendes Spiel aus Spiele & Training beenden, am TV und auf Befehl vom Handy oder Tablet gleich */
async function xAbbrechen(speichern) {
  if (!XG) return;
  const g = XDEFS[XG.kind].group;
  if (speichern && xAbbruchInfo(XG).kannSpeichern) {
    const pay = xResultPayload(xCompute(XG)); pay.partial = true;
    try { await API.saveExtra(pay); XUI.hist = null; toast("Training gespeichert"); } catch (e) { toast("Konnte nicht speichern: " + e.message); return; }
    if (isOnlineX()) onlineAbort(XG); XG = null; xSave(); location.hash = "#spiele/statistik";
    return;
  }
  if (isOnlineX()) onlineAbort(XG); XG = null; xSave(); location.hash = "#spiele/" + (g === "training" ? "training" : "");
}
function xAbort() { abbruchFrage({ ...xAbbruchInfo(XG), los: xAbbrechen }); }
function xInfo(kind) {
  const def = XDEFS[kind];
  const bg = openModal(`<span class="eyebrow">${def.group === "training" ? "Training" : "Spiel"} · ${def.min > 1 ? `ab ${def.min} Spielern` : "ab 1 Spieler"}</span>
    <h2>${def.icon} ${esc(def.name)}</h2>
    <ul class="xrules">${def.rules.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
    <span class="hint">Kameras zählen wie gewohnt. Pfeile ziehen = nächster Spieler. Falsch erkannt? Pfeil antippen oder <kbd>K</kbd>.</span>
    <div class="actions"><button class="btn gold" data-a="ok" autofocus>Verstanden</button></div>`,
    (k) => { if (k === "Enter" || k === "Escape") closeModal(); });
  UI.modal.kind = "xinfo";
  bg.querySelector('[data-a="ok"]').onclick = closeModal;
}

// ------------------------------------------------------------ Korrigieren
function xFixer() {
  onlineKorr(true);
  if (!XG) return;
  const C = xCompute(XG), list = C.turns.filter((t) => t.darts.length).slice(-8).reverse();
  if (!list.length) { toast("Noch nichts geworfen."); return; }
  const bg = openModal(`<span class="eyebrow">Korrigieren</span><h2>Welcher Pfeil war falsch?</h2>
    <div class="list hrounds">${list.map((t) => `<div class="item"><span class="t"><b>${esc(XG.players[t.pi].name)}</b> <span class="muted">Runde ${t.round}</span></span><span class="row">${XG.turns[t.ti].map((d, di) => `<button class="chip ${d.doubt ? "doubt" : ""}" data-ti="${t.ti}" data-di="${di}">${label(d)}</button>`).join("")}</span></div>`).join("")}</div>
    <div class="actions"><button class="btn ghost" data-a="back">Fertig</button></div>`, (k) => { if (k === "Escape" || k === "Enter") closeModal(); });
  bg.querySelectorAll("[data-ti]").forEach((b) => b.onclick = () => xEditDart(+b.dataset.ti, +b.dataset.di, xFixer));
  bg.querySelector('[data-a="back"]').onclick = closeModal;
}
/** Korrektur eines Kamera-Pfeils als Lernbeispiel melden (wie bei X01). */
function xCamFix(old, nw) {
  if (old && old.cam && old.ev && API.mode === "server") API.call("POST", "camera/correction", { ev: old.ev, from: label(old), to: label(nw) }).catch(() => {});
}
function xEditDart(ti, di, back) {
  onlineKorr(true);
  const t = XG && XG.turns[ti]; if (!t || !t[di]) return;
  const old = t[di], C = xCompute(XG), info = C.turns.find((x) => x.ti === ti);
  const bg = openModal(`
    <span class="eyebrow">${esc(XG.players[info ? info.pi : 0].name)} · Dart ${di + 1}</span>
    <h2>${label(old)} ändern in …</h2>
    ${proofHTML(old, di)}
    ${doubtAlt(old) ? `<div class="pad"><button class="btn big wide maybe" data-alt="1">Vielleicht ${label(doubtAlt(old))}?</button></div>` : ""}
    <div class="boardwrap" style="max-width:min(360px,48vh);width:100%;margin-inline:auto" id="xedBoard">${boardSVG("xedMarks")}</div>
    <div class="pad"><button class="btn big wide" data-q="miss">Miss</button></div>
    <div class="actions"><button class="btn ghost" data-a="back">Abbrechen</button></div>
    <span class="hint" id="xedKbd">Auf das Feld tippen oder tippen: T20, D16, 7, B = 25, DB = Bull, M = Miss</span>`,
    (k) => {
      if (k === "Escape") return done();
      const key = k.toLowerCase(), b = buf;
      if (key === "t" || key === "d" || key === "s") { b.m = key === "t" ? 3 : key === "d" ? 2 : 1; b.n = ""; }
      else if (key === "m" || (key === "0" && !b.n)) return apply({ s: 0, m: 1 });
      else if (key === "b") return apply({ s: 25, m: b.m === 2 ? 2 : 1 });
      else if (/^[0-9]$/.test(key)) { b.n += key; const v = +b.n; if (b.n.length === 2 || v > 2) { if (v >= 1 && v <= 20) return apply({ s: v, m: b.m }); b.n = ""; } }
      else if (key === "enter" && b.n) { const v = +b.n; if (v >= 1 && v <= 20) return apply({ s: v, m: b.m }); }
      else return;
      const el = bg.querySelector("#xedKbd"); if (el) el.textContent = "Eingabe: " + (b.m === 3 ? "T" : b.m === 2 ? "D" : "") + b.n + " …";
    });
  const buf = { m: 1, n: "" };
  const done = () => (back ? back() : closeModal());
  const apply = (d) => { if (d.s === 25 && d.m === 3) d.m = 2; XG.turns[ti][di] = { s: d.s, m: d.s === 0 ? 1 : d.m, x: old.x, y: old.y, fixed: true, ...(old.cam && old.ev ? { cam: true, ev: old.ev, evt: old.evt } : {}) }; xCamFix(old, XG.turns[ti][di]); closeModal(); xAfterChange(); if (back) back(); };
  proofWire(bg, () => spitzeModal(old, { title: `Dart ${di + 1}`, back: () => xEditDart(ti, di, back),
    pick: (d) => { if (label(d) === label(old)) { toast("Stimmt, bleibt " + label(old)); return done(); } apply(d); } }));
  bg.querySelector("#xedBoard svg").addEventListener("click", (e) => { const el = e.target.closest("[data-s]"); if (el) apply({ s: +el.dataset.s, m: +el.dataset.m }); });
  { const ab = bg.querySelector("[data-alt]"); if (ab) ab.onclick = () => { const a = doubtAlt(old); apply({ s: a.s, m: a.m }); }; }
  bg.querySelector('[data-q="miss"]').onclick = () => apply({ s: 0, m: 1 });
  bg.querySelector('[data-a="back"]').onclick = done;
}

// ------------------------------------------------------------ Ansicht: Spiel laeuft
function xAim(t) {
  document.querySelectorAll("#board .aim").forEach((e) => e.classList.remove("aim"));
  if (!t || !SETTINGS.effects_enabled) return;
  const sel = t.any ? `#board [data-m="${t.m}"]${t.m === 2 ? "" : ""}` : t.m === 0 ? `#board [data-s="${t.s}"]` : `#board [data-s="${t.s}"][data-m="${t.m}"]`;
  document.querySelectorAll(sel).forEach((e) => { if (t.any && t.m === 3 && e.dataset.s === "25") return; e.classList.add("aim"); });
}
VIEWS.xspiel = function () {
  if (!XG || !XDEFS[XG.kind]) { location.hash = "#spiele"; return; }
  const view = $("#view");
  view.innerHTML = `
  <div class="game xgame">
    <div class="game-left">
      <div class="gamebar"><div class="meta" id="xmeta"></div><div class="row"><button class="iconbtn info" id="xInfo" aria-label="Spielregeln">i</button><button class="btn cam" id="camPill">Kamera …</button><button class="btn" id="xFix">Korrigieren <kbd>K</kbd></button><button class="btn ghost" id="xAbort">Spiel abbrechen</button></div></div>
      <section class="oche" id="xoche" aria-live="polite"></section>
      <div class="tafel-head" id="xhead"></div>
      <div class="tafel" id="xtafel"></div>
    </div>
    <div class="game-right">
      ${gameBoardHTML()}
      <div class="buffer" id="buffer" aria-live="polite"></div>
      <div class="pad">
        <button class="btn" id="xMiss">Miss</button>
        <button class="btn" id="xUndo">Rückgängig</button>
        <button class="btn" id="xEnd">Runde beenden</button>
      </div>
    </div>
  </div>`;
  kamLiveStart();
  if (isKamStyle()) pfLoad().then(() => { if ($("#xoche")) xRender(); });
  $("#board svg").addEventListener("click", (e) => {
    const t = e.target.closest("[data-s]"); if (!t) return;
    const svg = $("#board svg"), pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    xAddDart({ s: +t.dataset.s, m: +t.dataset.m, x: Math.round(p.x), y: Math.round(p.y) });
  });
  $("#xMiss").onclick = () => xAddDart({ s: 0, m: 1 });
  $("#xUndo").onclick = xUndo;
  $("#xEnd").onclick = xEndTurn;
  $("#xFix").onclick = xFixer;
  $("#xAbort").onclick = xAbort;
  $("#xInfo").onclick = () => xInfo(XG.kind);
  $("#camPill").onclick = openCamModal; updateCamPill();
  $("#xoche").addEventListener("click", (e) => { const b = e.target.closest("[data-slot]"); if (b) xEditDart(+b.dataset.turn, +b.dataset.slot, null); });
  xRender();
  if (XG.saved && !UI.modal) xEndModal();
};
/** Letzte Stufe, damit die Tafel bei jeder Bildschirmgroesse ganz zu sehen ist: reicht "kompakt"
 *  nicht (sehr flache Bildschirme, viele Spieler), wird der Inhalt so weit verkleinert, dass er ohne Scrollen passt. */
function tafelEinpassen(taf) {
  const kids = [...taf.children]; kids.forEach((c) => { c.style.zoom = ""; });
  for (let i = 0; i < 3 && taf.scrollHeight > taf.clientHeight + 1; i++) {
    const z = (parseFloat(kids[0] && kids[0].style.zoom) || 1) * taf.clientHeight / taf.scrollHeight * 0.98;
    kids.forEach((c) => { c.style.zoom = Math.max(0.4, z); });
  }
}
function xRender() {
  if (!XG || !$("#xoche")) return;
  const C = xCompute(XG), { def, st, turns, o } = C, N = XG.players.length;
  let info = null, pi, isHold = false;
  const last = turns[turns.length - 1];
  if (XUI.hold && turns[XUI.hold.ti]) { isHold = true; info = turns[XUI.hold.ti]; pi = info.pi; }
  else if (C.over) { info = last || null; pi = last ? last.pi : 0; }
  else { pi = C.cur; info = last && !last.complete && last.pi === pi ? last : null; }
  const p = XG.players[pi], big = def.big(st, pi, o, info);
  if (!isHold && !C.over) syncDartset(p.id);   // wie bei 501: die Kamera weiss, wer wirft (Meine Pfeile, Falscher Werfer?)
  const tags = [`<span class="tag gold">${def.icon} ${esc(def.name)}</span>`, ...xOptText(XG.kind, o).map((t) => `<span class="tag">${esc(t)}</span>`), def.group === "training" ? `<span class="tag">Training</span>` : ""];
  const rounds = +o.rounds || (XG.kind === "halveit" ? HALVE_SEQ.length : XG.kind === "bob27" ? 21 : 0);
  $("#xmeta").innerHTML = tags.join("");
  const darts = info ? XG.turns[info.ti] : [];
  const slot = (i) => {
    const d = darts[i]; if (!d) return `<div class="dslot">·</div>`;
    const r = info.res[i] || {}, a = doubtAlt(d), vd = i >= info.darts.length;
    return `<button type="button" class="dslot on ${d.m === 3 ? "t" : ""} ${d.s === 0 ? "miss" : ""} ${r.hit && !xPunkte(XG.kind) ? "hit" : ""} ${r.bust ? "bustd" : ""} ${vd ? "void" : ""} ${d.doubt ? "doubt" : ""}" data-slot="${i}" data-turn="${info.ti}" title="Antippen zum Korrigieren">${label(d)}${d.doubt ? `<span class="alt">${a ? "oder " + label(a) : "unsicher"}</span>` : ""}</button>`;
  };
  const nextName = !C.over ? XG.players[C.cur].name : "";
  const hitsNow = info ? info.res.filter((r) => r.hit).length : 0, punkte = xPunkte(XG.kind), quote = xQuote(C, pi);
  const wNow = info ? xRundeWert(info) : { score: 0, bust: false };
  const dartsNow = C.turns.reduce((a, t) => a + (t.pi === pi ? t.darts.length : 0), 0);
  const oche = $("#xoche");
  oche.innerHTML = `
    ${XUI.finPending ? `<span class="holdnote fin">Spiel vorbei? Pfeile ziehen, dann zählt es · falsch? K</span>` : ""}
    ${isHold && !XUI.finPending ? `<span class="holdnote">${camActive() ? "Pfeile ziehen · dann " : "Gleich: "}${esc(nextName)}</span>` : ""}
    <div class="who">
      <span class="eyebrow"><span>${XUI.finPending ? "Spiel vorbei?" : C.over ? "Spiel vorbei" : isHold ? "Runde fertig" : "An der Linie"}</span><span class="muted">· Runde ${info ? info.round : st.turnsOf[pi] + 1}${rounds ? " von " + rounds : ""} · ${quote.l} ${quote.v}</span></span>
      <div class="pname">${avatar(p.id, p.name, "lg")}<span>${esc(p.name)}${nickOf(p.id) ? `<small class="nick">„${esc(nickOf(p.id))}“</small>` : ""}</span>${honors(p.id, true)}</div>
    </div>
    <div class="rest xbig">${esc(String(big.v))}<small>${esc(big.l || "")}</small></div>
    <div class="stack" style="gap:10px">
      <div class="darts3">${slot(0)}${slot(1)}${slot(2)}</div>
      <div class="turnsum"><span>Diese Runde <b>${punkte ? (wNow.bust ? "Busted" : wNow.score) : hitsNow + " Treffer"}</b></span><span>Darts <b>${dartsNow}</b></span></div>
      <div class="turnsum xline"><span>${def.line(st, pi, o)}</span></div>
    </div>
    <div class="checkout">${!isHold && !C.over && def.extra ? def.extra(st, pi, info) : ""}</div>`;
  xAim(!isHold && !C.over ? (def.aim ? def.aim(st, pi, info) : def.tgt ? def.tgt(st, pi, o) : null) : null);
  zielSync(); // Ziel-Licht am Ring (Elimination: Checkout/Rueckwurf, sonst das Ziel der Runde)
  // Tafel
  const taf = $("#xtafel"), sp = XSPALTEN[XG.kind] || ["", ""], head = $("#xhead");
  if (head) { head.style.display = def.table ? "none" : ""; head.innerHTML = `<span>#</span><span>Spieler</span><span>${sp[0]}</span><span>${sp[1]}</span><span>${quote.l}</span>`; }
  if (def.table) { taf.innerHTML = def.table(st, o, C); taf.classList.remove("dense"); }
  else {
    const bigList = N > 6, focus = C.over ? 0 : C.cur;
    const show = bigList ? [-1, 0, 1, 2, 3].map((k) => (focus + k + N) % N).filter((v, i, a) => a.indexOf(v) === i) : XG.players.map((_, i) => i);
    let html = show.map((i) => {
      const q = XG.players[i], r = def.row(st, i, o);
      const qi = xQuote(C, i);
      return `<div class="trow ${i === C.cur && !C.over ? "cur" : ""} ${r.dim ? "prev" : ""} ${punkte && fireStreak(xNach(C), i) >= 3 ? "onfire" : ""}"><span class="pos">${i + 1}</span><span class="nm">${avatar(q.id, q.name, "sm")}${esc(q.name)}${honors(q.id)}<small>Letzte Runde: ${esc(xLetzte(C, i))}${r.sub ? " · " + r.sub : ""}</small></span><span class="xmid">${r.mid || ""}</span><span class="r">${esc(String(r.v))}</span><span class="avg"><b>${esc(qi.v)}</b>${qi.l}</span></div>`;
    }).join("");
    if (bigList) { const lead = def.rank(st, o)[0]; html += `<div class="tmore"><span>+ ${N - show.length} weitere Spieler</span><span>Vorne: <b>${esc(XG.players[lead].name)}</b></span></div>`; }
    taf.innerHTML = html; taf.classList.toggle("dense", N > 4);
  }
  // Alles ohne Scrollen zeigen, bei jeder Bildschirmgroesse, wie bei 501:
  // erst Tafel kompakter, dann die Anzeige oben schmaler
  const xo = $("#xoche"); taf.classList.remove("tight"); xo.classList.remove("slim", "slimmer");
  const over = () => taf.scrollHeight > taf.clientHeight + 1;
  if (over()) taf.classList.add("dense");
  if (over()) { taf.classList.add("tight"); xo.classList.add("slim"); }
  if (over()) xo.classList.add("slimmer");
  tafelEinpassen(taf);
  pushState();
  const marks = $("#marks");
  if (marks) marks.innerHTML = marksHTML(darts, p.id);   // wie bei 501: gelernte Pfeile des Werfers
  renderBuffer();
  liveBildTick();   // Online: Live-Bild sofort weg bzw. da, nicht erst beim naechsten Takt
}
/** Tastatur im Spiel (Rii-Fernbedienung), wie bei 501 */
function xKey(e) {
  const k = e.key.toLowerCase(), b = UI.buf;
  const commit = (s, m) => { UI.buf = { m: 1, digits: "" }; xAddDart({ s, m: s === 0 ? 1 : m }); };
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (k === "k") xFixer();
  else if (k === "i") xInfo(XG.kind);
  else if (k === "r") camReset();
  else if (k === "c") openCamModal();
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
  else if (k === "enter") { if (b.digits) commit(+b.digits, b.m); else if (b.m !== 1) { UI.buf = { m: 1, digits: "" }; renderBuffer(); } else xEndTurn(); }
  else if (k === "backspace") { if (b.digits || b.m !== 1) { UI.buf = { m: 1, digits: "" }; renderBuffer(); } else xUndo(); }
  else if (k === "escape") { UI.buf = { m: 1, digits: "" }; renderBuffer(); }
  else return false;
  return true;
}

// ------------------------------------------------------------ Ansicht: Spiele & Training (Auswahl + Statistik)
async function xHist() { if (!XUI.hist) XUI.hist = await API.extras(); return XUI.hist; }
VIEWS.spiele = async function (tab) {
  tab = ["training", "statistik"].includes(tab) ? tab : "spiele";
  const view = $("#view");
  const plist = await loadPlayers().then(() => PLAYERS);
  const s = XUI.setup;
  if (!Array.isArray(s.order)) s.order = (UI.setup.order || []).slice();
  s.order = s.order.filter((id) => plist[id]);
  const running = XG && XDEFS[XG.kind] && !XG.saved && XG.turns.length;
  const tabs = `<nav class="seg xtabs" aria-label="Bereich">${[["spiele", "🎯 Spiele"], ["training", "🏋️ Training"], ["statistik", "📊 Statistik"]].map(([k, l]) => `<a href="#spiele/${k === "spiele" ? "" : k}" class="${k === tab ? "on" : ""}" aria-current="${k === tab ? "page" : "false"}">${l}</a>`).join("")}</nav>`;
  const hero = `<div class="setup-hero"><div class="stack" style="gap:6px"><h1>Spiele <em>&amp; Training</em></h1></div>
    <div class="row">${running ? `<a class="btn" href="${isPhone() ? "#handy" : "#xspiel"}">${XDEFS[XG.kind].icon} ${esc(XDEFS[XG.kind].name)} fortsetzen</a>` : ""}${tabs}</div></div>`;
  if (tab === "statistik") return xStatsView(view, hero, plist);
  const group = tab === "training" ? "training" : "spiel";
  if (!XDEFS[s.kind] || XDEFS[s.kind].group !== group) s.kind = (s.last && s.last[group]) || XORDER[group][0];
  const def = XDEFS[s.kind];
  s.opts = s.opts || {}; const o = xOpts(s.kind, s.opts[s.kind]);
  // Wie bei 501: haeufige Spieler zuerst, gespeicherte Gruppen, "Wie letztes Mal"
  const xh = await xHist().catch(() => []), freq = {};
  xh.forEach((g) => (g.players || []).forEach((p) => { freq[p.id] = (freq[p.id] || 0) + 1; }));
  (HIST.games || []).forEach((g) => (g.players || []).forEach((p) => { freq[p.id] = (freq[p.id] || 0) + 1; }));
  const players = Object.values(plist).sort((a, b) => (freq[b.id] || 0) - (freq[a.id] || 0) || a.name.localeCompare(b.name, "de"));
  const lastX = xh.filter((g) => XDEFS[g.kind] && XDEFS[g.kind].group === group).pop();
  const lastIds = lastX ? [...new Set(lastX.players.map((p) => p.id))].filter((id) => plist[id]) : [];
  const groups = (SETTINGS.groups || []).map((g) => ({ ...g, ids: g.ids.filter((id) => plist[id]) }));
  const okN = s.order.length >= def.min;
  view.innerHTML = `<div class="setup xsetup">${hero}
    <section class="panel stack">
      <h2 class="h3">${group === "training" ? "Was willst du üben?" : "Welches Spiel?"}</h2>
      <div class="xcards">${XORDER[group].map((k) => { const d = XDEFS[k]; return `<div class="xcardw"><button type="button" class="xcard" data-kind="${k}" aria-pressed="${k === s.kind}"><span class="xi">${d.icon}</span><b>${esc(d.name)}</b><small>${esc(d.short)}</small></button><button type="button" class="iconbtn info" data-info="${k}" aria-label="Regeln ${esc(d.name)}">i</button></div>`; }).join("")}</div>
      ${def.opts.filter((x) => !x.when || x.when(o)).map((x) => `<div class="field"><span class="label">${esc(x.label)}</span><div class="seg">${Object.entries(x.choices).map(([v, l]) => `<button type="button" data-opt="${x.key}" data-val="${v}" aria-pressed="${o[x.key] === v}">${esc(l)}</button>`).join("")}</div></div>`).join("")}
    </section>
    <section class="panel stack">
      <div class="row" style="justify-content:space-between"><h2 class="h3">Wer ${group === "training" ? "trainiert" : "spielt"}?</h2><span class="hint">Antippen, Reihenfolge wie angetippt</span></div>
      ${groups.length || lastIds.length >= 2 ? `<div class="groups"><span class="label">Gruppen</span>
        ${groups.map((g, i) => `<button type="button" class="chip gchip" data-grp="${i}" aria-pressed="${g.ids.length > 0 && g.ids.length === s.order.length && g.ids.every((id) => s.order.includes(id))}">👥 ${esc(g.name)} <small>${g.ids.length}</small></button>`).join("")}
        ${lastIds.length >= 2 ? `<button type="button" class="chip gchip" id="lastPlayers">↺ Wie letztes Mal <small>${lastIds.length}</small></button>` : ""}
      </div>` : ""}
      ${lastIds.length >= 2 && !s.order.length && !isPhone() ? `<button type="button" class="btn gold big quickgo" id="xQuick"><span aria-hidden="true">▶</span><span>Los, wie letztes Mal<small>${lastIds.map((id) => esc(plist[id].name)).join(" · ")} · ${esc(def.name)}</small></span></button>` : ""}
      <div class="chips">${players.length ? players.map((p) => `<button type="button" class="chip" data-pick="${p.id}" aria-pressed="${s.order.includes(p.id)}">${avatar(p.id, p.name, "sm")}${esc(p.name)}${s.order.includes(p.id) ? ` <small>${s.order.indexOf(p.id) + 1}</small>` : ""}</button>`).join("") : `<div class="empty">Noch keine Spieler. Lege sie unter „Neues Spiel“ an.</div>`}</div>
      ${s.order.length >= 2 ? `<div class="row"><button class="btn ghost" type="button" id="xShuffle">Reihenfolge auslosen</button><button class="btn ghost" type="button" id="xClear">Alle abwählen</button></div>` : ""}
      ${XG && !XG.saved && XG.turns.length ? `<span class="hint">Ein neues Spiel ersetzt das laufende ${esc(XDEFS[XG.kind].name)}.</span>` : ""}
      <div class="gobar ${s.order.length ? "" : "empty"}"><button class="btn gold big" id="xGo" ${okN ? "" : "disabled"}>${!s.order.length ? "Erst Spieler antippen" : okN ? `${esc(def.name)} starten · ${s.order.length} Spieler` : `${esc(def.name)} braucht mindestens ${def.min} Spieler`}</button></div>
      ${API.mode === "server" && (!isPhone() || store("dartrunde.linie")) ? `<button class="btn ghost" type="button" id="freundEinl">🌐 Freund einladen</button>` : ""}
    </section>
  </div>`;
  const rerender = () => { xSaveSetup(); VIEWS.spiele(tab === "spiele" ? "" : tab); };
  view.querySelectorAll("[data-kind]").forEach((b) => b.onclick = () => { s.kind = b.dataset.kind; s.last = { ...(s.last || {}), [group]: s.kind }; rerender(); Sound.pop(); });
  view.querySelectorAll("[data-info]").forEach((b) => b.onclick = () => xInfo(b.dataset.info));
  view.querySelectorAll("[data-opt]").forEach((b) => b.onclick = () => { s.opts[s.kind] = { ...o, [b.dataset.opt]: b.dataset.val }; rerender(); });
  view.querySelectorAll("[data-pick]").forEach((b) => b.onclick = () => { const id = +b.dataset.pick; s.order = s.order.includes(id) ? s.order.filter((x) => x !== id) : [...s.order, id]; rerender(); });
  if ($("#xShuffle")) $("#xShuffle").onclick = () => { for (let i = s.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [s.order[i], s.order[j]] = [s.order[j], s.order[i]]; } rerender(); Sound.pop(); };
  if ($("#xClear")) $("#xClear").onclick = () => { s.order = []; rerender(); };
  if ($("#freundEinl")) $("#freundEinl").onclick = () => freundEinladen(s.kind, s.order);
  view.querySelectorAll("[data-grp]").forEach((b) => b.onclick = () => { s.order = groups[+b.dataset.grp].ids.slice(); rerender(); Sound.pop(); });
  if ($("#lastPlayers")) $("#lastPlayers").onclick = () => { s.order = lastIds.slice(); rerender(); Sound.pop(); };
  if ($("#xQuick")) $("#xQuick").onclick = () => { s.order = lastIds.slice(); xSaveSetup(); VIEWS.spiele(tab === "spiele" ? "" : tab).then(() => { const g = $("#xGo"); if (g && !g.disabled) g.click(); }); };
  $("#xGo").onclick = () => {
    if (!okN) return; xSaveSetup();
    if (isPhone()) { remoteSend({ type: "xstart", kind: s.kind, opts: o, ids: s.order.slice() }).then(() => { location.hash = "#handy"; }); return; } // das Handy startet am TV
    Sound.unlock(); xStart(s.kind, o, s.order.map((id) => ({ id, name: plist[id].name })));
  };
};

async function xStatsView(view, hero, plist) {
  view.innerHTML = `<div class="setup xsetup">${hero}<section class="panel" style="grid-column:1/-1"><div class="empty">Lade …</div></section></div>`;
  let hist = [];
  try { hist = await xHist(); } catch (e) { /* leer */ }
  xElimNachrechnen(hist);
  const by = {}; hist.forEach((g) => g.players.forEach((r) => { if (!plist[r.id]) return; (by[r.id] = by[r.id] || []).push({ g, r }); }));
  const ids = Object.keys(by).map(Number).sort((a, b) => by[b].length - by[a].length);
  if (!ids.length) {
    view.querySelector("section").innerHTML = `<div class="empty">Noch keine Trainings oder Spiele gespeichert. Unter „Training“ einfach loslegen, zum Beispiel mit Zielwurf auf Triple 20.</div>`;
    return;
  }
  const me = myId && myId();
  const rangElim = xElimRang(hist, plist);
  if (!ids.includes(XUI.statPid)) XUI.statPid = ids.includes(me) ? me : ids[0];
  const pid = XUI.statPid, mine = by[pid];
  const date = (ts) => new Date(ts * 1000).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" });
  const of = (k) => mine.filter((x) => x.g.kind === k);
  const avg = (a) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  let html = "";
  // Zielwurf je Ziel
  const zw = of("ziel");
  if (zw.length) {
    const tg = [...new Set(zw.map((x) => x.r.target))];
    const rows = tg.map((t) => { const L = zw.filter((x) => x.r.target === t), d = L.reduce((a, x) => a + x.r.darts, 0), h = L.reduce((a, x) => a + x.r.hits, 0), sg = L.reduce((a, x) => a + x.r.seg, 0), pts = L.reduce((a, x) => a + x.r.pts, 0), q = L.filter((x) => x.r.darts >= 15).map((x) => x.r.rate);
      return `<tr><td>${esc(ZIEL_NAME[t] || t)}</td><td>${L.length}</td><td>${d}</td><td><b>${pctTxt(h, d)}</b></td><td>${pctTxt(sg, d)}</td><td>${q.length ? fmtDe(Math.max(...q)) + " %" : "–"}</td><td>${fmtDe(L[L.length - 1].r.rate)} %</td><td>${d ? fmtDe(pts / d * 3) : "–"}</td></tr>`; }).join("");
    const main = tg.slice().sort((a, b) => zw.filter((x) => x.r.target === b).length - zw.filter((x) => x.r.target === a).length)[0];
    const pts = zw.filter((x) => x.r.target === main && x.r.darts >= 15).slice(-20).map((x) => ({ v: x.r.rate, label: date(x.g.started), sub: `${x.r.hits}/${x.r.darts}` }));
    html += `<section class="panel stack" style="grid-column:1/-1"><h2 class="h3"><span class="em" aria-hidden="true">🎯</span>Zielwurf</h2>
      <div class="tablewrap"><table><thead><tr><th>Ziel</th><th>Einheiten</th><th>Darts</th><th>Trefferquote</th><th>Segment</th><th>Beste</th><th>Letzte</th><th>Average</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h2 class="h3" style="margin-top:6px">Verlauf ${esc(ZIEL_NAME[main] || main)} <span class="muted" style="font-weight:500">· Trefferquote in %</span></h2>${pts.length >= 2 ? lineChartSVG(pts) : `<div class="empty">Ab zwei Einheiten (mit mindestens 15 Darts) steht hier der Verlauf.</div>`}</section>`;
  }
  const b27 = of("bob27");
  if (b27.length) {
    const sc = b27.map((x) => x.r.score), d = b27.reduce((a, x) => a + x.r.darts, 0), h = b27.reduce((a, x) => a + x.r.hits, 0);
    html += `<section class="panel stack"><h2 class="h3">🔢 Bob's 27</h2><div class="xkpis"><div><b>${b27.length}</b><small>Einheiten</small></div><div><b>${Math.max(...sc)}</b><small>Bester Stand</small></div><div><b>${Math.round(avg(sc))}</b><small>Ø Stand</small></div><div><b>${pctTxt(h, d)}</b><small>Doppelquote</small></div><div><b>${b27.filter((x) => x.r.done).length}</b><small>Ganz durch</small></div></div>
      ${b27.length >= 2 ? lineChartSVG(b27.slice(-20).map((x) => ({ v: Math.max(0, x.r.score), label: date(x.g.started), sub: "" }))) : ""}</section>`;
  }
  const c1 = of("c121");
  if (c1.length) {
    const att = c1.reduce((a, x) => a + x.r.att, 0), ok = c1.reduce((a, x) => a + x.r.ok, 0);
    html += `<section class="panel stack"><h2 class="h3">✅ Checkout 121</h2><div class="xkpis"><div><b>${c1.length}</b><small>Einheiten</small></div><div><b>${pctTxt(ok, att)}</b><small>Erfolgsquote</small></div><div><b>${ok}/${att}</b><small>Geschafft</small></div><div><b>${Math.max(0, ...c1.map((x) => x.r.best)) || "–"}</b><small>Höchstes Ziel</small></div></div></section>`;
  }
  const at = of("atc");
  if (at.length) {
    const fin = at.filter((x) => x.r.fin), d = at.reduce((a, x) => a + x.r.darts, 0), h = at.reduce((a, x) => a + x.r.hits, 0);
    html += `<section class="panel stack"><h2 class="h3">🕐 Around the Clock</h2><div class="xkpis"><div><b>${at.length}</b><small>Gespielt</small></div><div><b>${fin.length ? Math.min(...fin.map((x) => x.r.fin_darts)) : "–"}</b><small>Wenigste Darts</small></div><div><b>${pctTxt(h, d)}</b><small>Trefferquote</small></div><div><b>${at.filter((x) => x.r.place === 1 && x.g.players.length > 1).length}</b><small>Siege</small></div></div></section>`;
  }
  const cr = of("cricket");
  if (cr.length) {
    const mpr = cr.map((x) => x.r.mpr || 0);
    html += `<section class="panel stack"><h2 class="h3">🏏 Cricket</h2><div class="xkpis"><div><b>${cr.length}</b><small>Gespielt</small></div><div><b>${cr.filter((x) => x.r.place === 1 && x.g.players.length > 1).length}</b><small>Siege</small></div><div><b>${fmtDe(avg(mpr))}</b><small>Ø Treffer/Runde</small></div><div><b>${fmtDe(Math.max(...mpr))}</b><small>Beste Treffer/Runde</small></div></div></section>`;
  }
  const wins = (L) => L.filter((x) => x.r.place === 1 && x.g.players.length > 1).length;
  const multi = (L) => L.filter((x) => x.g.players.length > 1).length;
  const kpi = (k, cells) => `<section class="panel stack"><h2 class="h3">${XDEFS[k].icon} ${esc(XDEFS[k].name)}</h2><div class="xkpis">${cells.map(([v, l]) => `<div><b>${v}</b><small>${l}</small></div>`).join("")}</div></section>`;
  const sh = of("shanghai");
  if (sh.length) html += kpi("shanghai", [[sh.length, "Gespielt"], [`${wins(sh)}/${multi(sh)}`, "Siege"], [Math.max(...sh.map((x) => x.r.pts || 0)), "Beste Punkte"], [Math.round(avg(sh.map((x) => x.r.pts || 0))), "Ø Punkte"], [sh.filter((x) => x.r.shanghai).length, "Shanghais"]]);
  const ki = of("killer");
  if (ki.length) html += kpi("killer", [[ki.length, "Gespielt"], [`${wins(ki)}/${multi(ki)}`, "Siege"], [ki.reduce((a, x) => a + (x.r.kills || 0), 0), "Leben abgenommen"], [fmtDe(avg(ki.map((x) => x.r.place))), "Ø Platz"]]);
  const el = of("elim");
  if (el.length) html += kpi("elim", [[el.length, "Gespielt"], [`${wins(el)}/${multi(el)}`, "Siege"], [fmtDe(avg(el.map((x) => x.r.avg || 0))), "Average"], [el.reduce((a, x) => a + (x.r.kills || 0), 0), "Zurückgeworfen"], [el.reduce((a, x) => a + (x.r.zp || 0), 0), "Punkte zurückgesetzt"], [el.reduce((a, x) => a + (x.r.back || 0), 0), "Selbst zurück"]]);
  const hi = of("halveit");
  if (hi.length) html += kpi("halveit", [[hi.length, "Gespielt"], [`${wins(hi)}/${multi(hi)}`, "Siege"], [Math.max(...hi.map((x) => x.r.pts || 0)), "Beste Punkte"], [Math.round(avg(hi.map((x) => x.r.pts || 0))), "Ø Punkte"], [fmtDe(avg(hi.map((x) => x.r.halved || 0))), "Ø halbiert"]]);
  const hs = of("highscore");
  if (hs.length) html += kpi("highscore", [[hs.length, "Gespielt"], [`${wins(hs)}/${multi(hs)}`, "Siege"], [Math.max(...hs.map((x) => x.r.pts || 0)), "Beste Punkte"], [fmtDe(avg(hs.map((x) => x.r.avg || 0))), "Average"], [Math.max(...hs.map((x) => x.r.best || 0)), "Beste Runde"]]);
  const recent = mine.slice(-12).reverse();
  html += `<section class="panel stack" style="grid-column:1/-1"><h2 class="h3">Zuletzt</h2><div class="list">${recent.map(({ g, r }) => { const d = XDEFS[g.kind]; return `<div class="item"><span class="t">${d ? d.icon : ""} <b>${esc(g.name || (d && d.name) || g.kind)}</b> <span class="muted">${new Date(g.started * 1000).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" })}${g.players.length > 1 ? " · " + r.place + ". von " + g.players.length : ""}${g.partial ? " · vorzeitig beendet" : ""}</span></span><span class="row"><span class="muted">${esc(xSumSaved(g, r))}</span><button class="iconbtn sm" data-del="${g.id}" aria-label="Löschen">✕</button></span></div>`; }).join("")}</div></section>`;
  view.innerHTML = `<div class="setup xsetup">${hero}
    <section class="panel stack" style="grid-column:1/-1"><div class="row" style="justify-content:space-between"><h2 class="h3">Wessen Statistik?</h2><span class="hint">Zählt nicht in die 501-Statistik oder die Abendwertung</span></div>
      <div class="chips">${ids.map((id) => `<button type="button" class="chip" data-sp="${id}" aria-pressed="${id === pid}">${avatar(id, plist[id].name, "sm")}${esc(plist[id].name)} <small>${by[id].length}</small></button>`).join("")}</div></section>
    ${rangElim}${html}</div>`;
  view.querySelectorAll("[data-sp]").forEach((b) => b.onclick = () => { XUI.statPid = +b.dataset.sp; VIEWS.spiele("statistik"); });
  view.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("Diesen Eintrag wirklich löschen? Er verschwindet für alle Mitspieler aus der Statistik.")) return;
    try { await API.deleteExtra(+b.dataset.del); XUI.hist = null; VIEWS.spiele("statistik"); } catch (e) { toast(e.message); }
  });
}
/** Aeltere Elimination-Spiele (vor 28.11.2026) haben noch keine "Punkte zurueckgesetzt": aus den gespeicherten Pfeilen
 *  nachrechnen. Laeuft nur im Speicher, an der Datenbank aendert sich nichts. */
function xElimNachrechnen(hist) {
  hist.forEach((g) => {
    if (g.kind !== "elim" || !Array.isArray(g.turns) || g.players.every((r) => r.zp !== undefined)) return;
    const keep = XG;
    try {
      const pseudo = { kind: "elim", opts: xOpts("elim", g.opts || {}), players: g.players.map((r) => ({ id: r.id, name: r.name })), turns: g.turns };
      XG = pseudo; // die Spielregeln lesen Namen aus XG
      const C = xCompute(pseudo);
      g.players.forEach((r, i) => { if (C.st.ps[i]) { r.zp = C.st.ps[i].zp; r.vp = C.st.ps[i].vp; } });
    } catch (e) { /* dann eben ohne */ }
    finally { XG = keep; }
  });
}
/** Rangliste Elimination: wer hat den anderen die meisten Punkte zurueckgesetzt (alle Spiele mit mehreren Spielern) */
function xElimRang(hist, plist) {
  const R = {};
  hist.filter((g) => g.kind === "elim" && g.players.length > 1).forEach((g) => g.players.forEach((r) => {
    if (!plist[r.id]) return;
    const x = R[r.id] = R[r.id] || { id: r.id, n: 0, zp: 0, kills: 0, vp: 0 };
    x.n++; x.zp += r.zp || 0; x.kills += r.kills || 0; x.vp += r.vp || 0;
  }));
  const L = Object.values(R).sort((a, b) => b.zp - a.zp || b.kills - a.kills).slice(0, 10);
  if (!L.length) return "";
  const rows = L.map((x, i) => `<tr><td>${i + 1}.</td><td>${avatar(x.id, plist[x.id].name, "sm")} ${esc(plist[x.id].name)}</td><td><b>${x.zp}</b></td><td>${x.kills}×</td><td>${x.vp}</td><td>${x.n}</td></tr>`).join("");
  return `<section class="panel stack" style="grid-column:1/-1"><h2 class="h3"><span class="em" aria-hidden="true">💥</span>Elimination: Wer setzt am meisten zurück?</h2>
    <div class="tablewrap"><table><thead><tr><th></th><th>Spieler</th><th>Punkte zurückgesetzt</th><th>Eliminiert</th><th>Selbst verloren</th><th>Spiele</th></tr></thead><tbody>${rows}</tbody></table></div>
    <span class="hint">Punkte zurückgesetzt: wie weit die anderen schon waren, als du sie zurück auf Start geschickt hast.</span></section>`;
}
function xSumSaved(g, r) {
  switch (g.kind) {
    case "ziel": return `${ZIEL_NAME[r.target] || r.target}: ${r.hits}/${r.darts} (${fmtDe(r.rate)} %)`;
    case "bob27": return `Stand ${r.score}${r.out ? " (raus)" : ""}`;
    case "c121": return `${r.ok}/${r.att} geschafft${r.best ? " · bis " + r.best : ""}`;
    case "atc": return r.fin ? `durch mit ${r.fin_darts} Darts` : `bis ${r.reached === 20 ? "Bull" : r.reached + 1} gekommen`;
    case "cricket": return `${r.pts} Punkte · ${fmtDe(r.mpr || 0)} pro Runde`;
    case "killer": return r.out ? `raus · ${r.kills} abgenommen` : `${r.lives} Leben übrig`;
    case "elim": return `${r.fin ? "ausgecheckt" : "Rest " + r.rem} · Average ${fmtDe(r.avg || 0)} · ${r.kills || 0}× zurückgeworfen${r.zp ? ` (${r.zp} Punkte)` : ""}`;
    default: return `${r.pts || 0} Punkte`;
  }
}

// ------------------------------------------------------------ Handy: Spiele & Training fernsteuern und korrigieren
/** Stand eines Spiels aus "Spiele & Training" fuer Handy und Tablet (beide rechnen nur, gespeichert wird am TV) */
function xLage(xg, state, me) {
  XG = xg; // nur zum Rechnen, das Handy speichert nichts
  const C = xCompute(xg), { def, st, turns, o } = C, last = turns[turns.length - 1];
  let info = null, pi, hold = false;
  if (xg.hold != null && turns[xg.hold]) { hold = true; info = turns[xg.hold]; pi = info.pi; }
  else if (C.over) { info = last || null; pi = last ? last.pi : 0; }
  else { pi = C.cur; info = last && !last.complete && last.pi === pi ? last : null; }
  const p = xg.players[pi], big = def.big(st, pi, o, info), darts = info ? xg.turns[info.ti] : [];
  const canAdd = !C.over && !hold && !state.fin && darts.length < 3;
  let prev = null;
  if (!darts.length) for (let i = turns.length - 1; i >= 0; i--) if (turns[i].complete && turns[i].darts.length) { prev = turns[i]; break; }
  const tile = (i) => darts[i] ? `<button class="htile on ${darts[i].m === 3 ? "t" : ""} ${darts[i].s === 0 ? "miss" : ""} ${(info.res[i] || {}).hit ? "hit" : ""} ${darts[i].doubt ? "doubt" : ""}" data-xed="${info.ti}:${i}"><small>Pfeil ${i + 1}</small>${label(darts[i])}${darts[i].doubt ? `<span class="alt">${doubtAlt(darts[i]) ? "oder " + label(doubtAlt(darts[i])) : "unsicher"}</span>` : ""}</button>`
    : canAdd && i === darts.length ? `<button class="htile add" data-xadd="1"><small>Pfeil ${i + 1}</small>+ fehlt</button>` : `<span class="htile"><small>Pfeil ${i + 1}</small>·</span>`;
  const isMe = me && p.id === me;
  const ended = C.over && xg.saved;
  const status = ended ? "Spiel vorbei" : state.fin ? "Spiel vorbei? Pfeile ziehen, dann zählt es" : hold ? "Pfeile ziehen · dann " + esc(xg.players[C.cur].name) : isMe ? "Du bist dran" : "An der Linie";
  const rank = ended ? def.rank(st, o) : null;
  const rows = xg.players.map((q, i) => { const r = def.row ? def.row(st, i, o) : { v: st.ps[i].pts }; return `<span class="${i === C.cur && !C.over ? "cur" : ""} ${me && q.id === me ? "me" : ""}">${esc(q.name)} <b>${esc(String(r.v))}</b></span>`; }).join("");
  return { C, def, st, o, info, pi, hold, p, big, darts, prev, tile, isMe, ended, status, rank, rows };
}
function phoneX(xg, state, me) {
  const { C, def, st, o, info, pi, hold, p, big, darts, prev, tile, isMe, ended, status, rank, rows } = xLage(xg, state, me);
  return `
    <div class="panel stack hstat ${isMe ? "mine" : ""}">
      <span class="eyebrow">${def.icon} ${esc(def.name)} · ${status}</span>
      ${ended ? `<h2 style="margin:0">${def.group === "spiel" && xg.players.length > 1 ? esc(xg.players[rank[0]].name) + " gewinnt" : "Fertig"}</h2>
        <div class="list">${rank.map((i, k) => `<div class="item"><span class="t"><b>${k + 1}.</b> ${esc(xg.players[i].name)}</span><span class="muted">${esc(def.sum(st, i, o))}</span></div>`).join("")}</div>` : `
      <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap"><b class="hname">${avatar(p.id, p.name)} <span>${esc(p.name)}${honors(p.id)}</span></b><span class="hrest">${esc(String(big.v))}</span></div>
      <span class="hint">${esc(big.l || "")} · ${def.line(st, pi, o)}</span>
      ${!hold && !C.over && def.aim ? (() => { const w = def.extra(st, pi, info); return w ? `<div class="hway checkout">${w}</div>` : ""; })() : ""}
      <div class="htiles">${[0, 1, 2].map(tile).join("")}</div>
      ${prev ? `<div class="hprev"><span class="muted">Letzte Runde ${esc(xg.players[prev.pi].name)}:</span> ${xg.turns[prev.ti].map((d, i) => `<button class="chip" data-xed="${prev.ti}:${i}">${label(d)}</button>`).join("")}</div>` : ""}
      <span class="hint">${darts.length || prev ? "Falsch erkannt? Pfeil antippen." : "Die Kamera zählt. Fehlt ein Pfeil, tippe auf „+ fehlt“."}</span>`}
    </div>
    ${ended ? `<div class="hrow"><button class="btn gold big" id="xhAgain">Nochmal</button><button class="btn big" id="xhBack">Andere Spiele</button></div>`
      : `${state.fin ? `<button class="btn gold big hnext" id="xhEnd">Jetzt werten</button>` : `<div class="hrow"><button class="btn big" id="xhUndo">↶ Rückgängig</button><button class="btn gold big" id="xhEnd">Runde beenden</button></div>`}
      <button class="btn ghost" id="xhRounds">Ältere Runden korrigieren</button>`}
    <div class="panel hlist">${rows}</div>
    <div class="hrow"><button class="btn ghost" id="xhInfo">ⓘ Regeln</button><button class="btn ghost" id="xhCam"><span class="em" aria-hidden="true">📷</span>Kameras</button>${ended ? "" : `<button class="btn ghost danger" id="xhAbort">Abbrechen</button>`}</div>
    <a class="btn ghost" href="#spiele/statistik">📊 Statistik</a>
    ${H_MELDEN}`;
}
function bindPhoneX(box, xg) {
  const C = xCompute(xg), nameOf = (ti) => { const t = C.turns.find((x) => x.ti === ti); return t ? xg.players[t.pi].name : ""; };
  const ed = (ti, di) => phoneFix({ who: nameOf(ti), darts: xg.turns[ti] }, di, (d) => remoteSend({ type: "xedit", ti, di, ...d }));
  box.querySelectorAll("[data-xed]").forEach((b) => b.onclick = () => { const [ti, di] = b.dataset.xed.split(":").map(Number); ed(ti, di); });
  const add = box.querySelector("[data-xadd]");
  if (add) add.onclick = () => phoneFix({ who: xg.players[C.cur].name, darts: [] }, 0, (d) => remoteSend({ type: "xdart", ...d }));
  const on = (id, f) => { const el = box.querySelector(id); if (el) el.onclick = f; };
  on("#xhUndo", () => remoteSend({ type: "xundo" }));
  on("#xhEnd", () => remoteSend({ type: "xend" }));
  on("#xhAgain", () => remoteSend({ type: "xagain" }));
  on("#xhBack", () => remoteSend({ type: "xquit" }).then(() => { location.hash = "#spiele"; }));
  on("#xhInfo", () => { xInfo(xg.kind); UI.modal.el.classList.add("sheet"); });
  on("#xhCam", camFixFromPhone);   // wie bei 501
  on("#xhAbort", () => abbruchFrage({ ...xAbbruchInfo(xg), sheet: true, los: (speichern) => remoteSend({ type: "xquit", abort: true, save: speichern }) }));
  on("#xhRounds", () => {
    const list = C.turns.filter((t) => t.darts.length || xg.turns[t.ti].length).slice(-10).reverse();
    const bg = openModal(`<span class="eyebrow">${esc(C.def.name)}</span><h2>Runden korrigieren</h2>
      <div class="list hrounds">${list.map((t) => `<div class="item"><span class="t"><b>${esc(xg.players[t.pi].name)}</b> <span class="muted">R${t.round}</span></span><span class="row" style="gap:6px">${xg.turns[t.ti].map((d, di) => `<button class="chip" data-ed="${t.ti}:${di}">${label(d)}</button>`).join("")}</span></div>`).join("") || `<div class="empty">Noch nichts geworfen.</div>`}</div>
      <div class="actions"><button class="btn gold" data-a="x">Fertig</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.classList.add("sheet");
    bg.querySelector('[data-a="x"]').onclick = closeModal;
    bg.querySelectorAll("[data-ed]").forEach((b) => b.onclick = () => { const [ti, di] = b.dataset.ed.split(":").map(Number); closeModal(); ed(ti, di); });
  });
}

/** Reiterleiste am Handy. Das Tablet an der Linie hat "Optionen" statt "Ich", "Spiel" ist dort die Tablet-Ansicht. */
function phoneTabs() {
  const tb = document.querySelector(".tabbar"); if (!tb) return;
  const tabs = store("dartrunde.linie") ? [["linie", "🎯", "Spiel"], ["start", "＋", "Neu"], ["spieler", "📊", "Spieler"], ["abend", "🐷", "Abend"], ["optionen", "⚙", "Optionen"]]
    : [["handy", "🎯", "Spiel"], ["start", "＋", "Neu"], ["spieler", "📊", "Spieler"], ["abend", "🐷", "Abend"], ["ich", "🙂", "Ich"]];
  tb.innerHTML = tabs.map(([h, i, l]) => `<a href="#${h}" data-nav="${h}" class="ltab"><i aria-hidden="true">${i}</i>${l}</a>`).join("");
}
// Zeitgeber und Abfragen aus den anderen app-*.js: erst starten, wenn alle Dateien geladen sind (Reihenfolge wie vorher)
setInterval(einladungPruefen, 15000);
setInterval(camPoll, 150); // doppelt so oft nach neuen Pfeilen fragen: Anzeige im Schnitt 75 ms frueher
setTimeout(() => { if (API.mode === "server") flushSaves(); }, 3000);
stateSchleife(() => true, remotePoll);
setInterval(() => {
  const min = +SETTINGS.ruhe_minutes; if (!min || UI.ruhe || isPhone() || UI.showtime || UI.night || UI.camBusy) return;
  if (document.querySelector(".showtime")) return; // Kuerung oder Pokal laeuft
  if (Date.now() - RUHE.last > min * 60000) ruheOn();
}, 15000);
setTimeout(() => eingangFrage(), 8000);   // nach dem Start: wartet etwas im Eingang?
setInterval(versionPoll, 15000);
(async function boot() {
  linieAusAdresse();
  await API.init();
  try { SETTINGS = { ...DEFAULT_SETTINGS, ...(await API.settings()) }; } catch (e) { /* Standardwerte */ }
  applyScreen();
  await Promise.all([loadPlayers(), loadHonors()]);
  HIST.load();
  $("#modeNote").hidden = API.mode !== "local";
  if (isPhone()) { // Handy: keine Toene, keine Effekte, schlanke Navigation
    SETTINGS.sound_enabled = false; SETTINGS.caller_enabled = false; SETTINGS.effects_enabled = false;
    document.body.classList.add("on-phone"); $("#navHandy").hidden = false;
    const tb = document.createElement("nav"); tb.className = "tabbar"; tb.setAttribute("aria-label", "Bereiche");
    // Reiterleiste am Handy: Emoji gedaempft, das aktive in voller Farbe (Design-Runde 1b)
    document.body.appendChild(tb); phoneTabs();
    GAME = null;
  }
  navGameSync();
  if ("speechSynthesis" in window) speechSynthesis.getVoices();
  route();
  versionPoll();
  onlineLoop();
  setInterval(liveBildTick, 1000);
  if (!isPhone()) setTimeout(async () => { if (!(await resumeOffer())) startCheck(false); }, 1200);
  if (!isPhone() && API.mode === "server") { setTimeout(abzeichenMelden, 20000); setInterval(abzeichenMelden, 120000); }
})();
/** Abzeichen der Spieler mit Konto ans Board geben; das Board reicht sie an den Dartrunde-Server weiter
 *  (Gesamtuebersicht in der Konten-App). Abzeichen rechnet nur die App aus, deshalb laeuft das hier am TV. */
let ABZ_LETZT = "";
async function abzeichenMelden() {
  try {
    if (GAME && !GAME.saved) return;   // waehrend einer Partie nichts nebenbei rechnen
    await HIST.load(false); await loadPlayers();
    const c = HIST.counts(), z = {};
    for (const p of Object.values(PLAYERS)) if (p.konto) z[p.id] = c[p.id] || {};
    if (!Object.keys(z).length) return;
    const body = JSON.stringify(z);
    if (body === ABZ_LETZT) return;
    await API.call("POST", "konten/abzeichen", { zaehlung: z, defs: BADGES });
    ABZ_LETZT = body;
  } catch (e) { /* naechster Versuch in zwei Minuten */ }
}
// Design-Runde 2: Spalten, in denen nur Zahlen stehen, rechtsbuendig (Ziffer unter Ziffer), auf jeder Seite automatisch
function zahlenSpalten() {
  document.querySelectorAll("#view table, #modalRoot table").forEach((t) => {
    if (t.dataset.nk) return; t.dataset.nk = "1";
    const rows = [...t.tBodies].flatMap((b) => [...b.rows]); if (!rows.length) return;
    const n = Math.max(...rows.map((r) => r.cells.length));
    for (let c = 1; c < n; c++) {
      const cells = rows.map((r) => r.cells[c]).filter(Boolean);
      if (cells.length && cells.every((x) => /^[\s\d.,%:×x+–\-Ø↑↓]*$/.test(x.textContent.trim()) && /[\d–]/.test(x.textContent))) {
        cells.forEach((x) => x.classList.add("zr"));
        const h = t.tHead && t.tHead.rows[0] && t.tHead.rows[0].cells[c]; if (h) h.classList.add("zr");
      }
    }
  });
}
new MutationObserver(() => requestAnimationFrame(zahlenSpalten)).observe(document.body, { childList: true, subtree: true });
// Online-Ansicht: Freunde und Raumcode oben einbauen
{ const _onl = VIEWS.online; VIEWS.online = async function () { await _onl.apply(this, arguments); if ((location.hash || "") === "#online") freundeEinbauen($("#view")); }; }
// Handy des Besitzers: unter "Ich" die Liste "Gerade dabei" mit Gast hinzufuegen und Zulassen
{ const _ich = VIEWS.ich; VIEWS.ich = async function () { await _ich.apply(this, arguments); if (!isPhone() || (location.hash || "").split("/")[0] !== "#ich") return; let w; try { w = await API.call("GET", "remote/whoami"); } catch (e) { return; } if (!(w.rechte || {}).spieler) return; const box = document.createElement("div"); const top = $("#view").firstElementChild || $("#view"); top.appendChild(box); geradeDabeiPanel(box, true, w.rolle === "besitzer"); }; }
