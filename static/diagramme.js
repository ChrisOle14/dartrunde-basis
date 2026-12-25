// Dartrunde: Diagramme fuer den TV (static/app.html) und die Konten-Web-App (vermittler/konten-web/app.html).
// Eine Datei fuer beide, damit jede Aenderung ueberall gleich ankommt. Die Seiten laden sie vor ihrem eigenen Skript:
//   TV:    <script src="/diagramme.js">    (server.py liefert static/ aus, Updates nehmen static/ ganz mit)
//   Handy: <script src="/k/diagramme.js">  (konten.py liefert sie aus konten-web/ oder, im Repository, aus ../static/;
//          auf dem Root-Server muss static/diagramme.js mit nach konten-web/ kopiert werden)
// Die Handy-Seite setzt danach DIAGRAMM_ART = "handy". Masse und Zahlenformat haengen davon ab, alles andere ist gleich.
// Farben: Pink/Gold ueber die Variablen der Seite (TV: --brass, Handy: --pink).

let DIAGRAMM_ART = "tv";
const DIAGRAMM_FORM = {
  //       Linie (Average je Abend)                                         Lernkurve        Nachkommastellen (Average, ueberall 2)
  tv: { linie: { W: 640, H: 230, L: 40, Rr: 56, T: 14, B: 30, strich: 2, xTexte: 7 }, set: { W: 640, H: 230 }, stellen: 2, leer: "div" },
  handy: { linie: { W: 360, H: 200, L: 30, Rr: 46, T: 12, B: 26, strich: 2.5, xTexte: 5 }, set: { W: 360, H: 210 }, stellen: 2, leer: "p" },
};
const DIAGRAMM_FARBE = { pink: "var(--pink, var(--brass))", pinkHell: "var(--pink-hi, var(--brass-hi))", gold: "var(--gold, #ffc94d)" };
const DIAGRAMM_SEGMENTE = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
const diagrammForm = () => DIAGRAMM_FORM[DIAGRAMM_ART] || DIAGRAMM_FORM.tv;
const diagrammEsc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const diagrammZahl = (n) => { const k = diagrammForm().stellen; return (n || 0).toLocaleString("de-DE", { minimumFractionDigits: k, maximumFractionDigits: k }); };
/** Hinweis statt Diagramm (TV: grauer Kasten, Handy: leiser Text). */
const diagrammLeer = (t) => (diagrammForm().leer === "p" ? `<p class="leise">${t}</p>` : `<div class="empty">${t}</div>`);

/** Einschlag-Farben: selten tuerkis, mittel hellgruen, haeufig gold. Dieselben Farben stehen in der Legende (.sw.e0-2). */
const EINSCHLAG_FARBEN = ["#1f8fa8", "#9fe3b0", "#ffd23f"];

/** Jeder Einschlag bekommt eine Stufe 0-2 nach der Zahl der Nachbarn (Abstand unter 14, Board-Radius 170).
 *  Haeufige zuletzt, damit sie oben liegen. */
function einschlagStufen(dots) {
  const n = dots.map(([x, y]) => dots.reduce((a, [u, v]) => a + ((u - x) ** 2 + (v - y) ** 2 < 196 ? 1 : 0), 0));
  const max = Math.max(1, ...n);
  return dots.map(([x, y], i) => [x, y, n[i] / max >= 2 / 3 ? 2 : n[i] / max >= 1 / 3 ? 1 : 0]).sort((a, b) => a[2] - b[2]);
}

/** Feld ausgeschrieben, ueberall gleich (TV, Handy, Tablet, Konten-App): "Triple 20", "Doppel 16", "Einfach 5", "Bull 25",
 *  "Bullseye", "Daneben". Die Kurzform (T20, D16, 25, Bull, Miss) steht nur auf den kleinen Pfeil-Knoepfen (label in app-grundlagen.js). */
const feldLang = (s, m) => s === 0 ? "Daneben" : s === 25 ? (m === 2 ? "Bullseye" : "Bull 25") : (m === 3 ? "Triple " : m === 2 ? "Doppel " : "Einfach ") + s;

/** Legende der Einschlaege, gleich am TV und in der Konten-App. */
const einschlagLegende = (cls = "") => `<span${cls ? ` class="${cls}"` : ""}>Einschläge <i class="sw e0"></i>selten <i class="sw e1"></i>mittel <i class="sw e2"></i>häufig</span>`;

/** Board als Trefferkarte: je oefter getroffen, desto heller das Pink. Punkte = echte Einschlaege (Kamera / Klick).
 *  worst (optional, TV-Abend): der wildeste Ausreisser, mit Schweinchen markiert. */
function heatBoardSVG(fields, dots, worst) {
  const R = { bull: 7, obull: 17, tin: 96, tout: 108, din: 158, dout: 170 };
  const P = (r, a) => [r * Math.sin(a * Math.PI / 180), -r * Math.cos(a * Math.PI / 180)];
  const f = (n) => n.toFixed(2);
  const arc = (r0, r1, a0, a1) => { const [x0, y0] = P(r1, a0), [x1, y1] = P(r1, a1), [x2, y2] = P(r0, a1), [x3, y3] = P(r0, a0); return `M${f(x0)},${f(y0)} A${r1},${r1} 0 0 1 ${f(x1)},${f(y1)} L${f(x2)},${f(y2)} A${r0},${r0} 0 0 0 ${f(x3)},${f(y3)}Z`; };
  const max = Math.max(1, ...Object.values(fields));
  const fill = (k) => { const v = fields[k] || 0; return v ? `fill="#ff4fc0" fill-opacity="${(.12 + .88 * Math.sqrt(v / max)).toFixed(2)}"` : `fill="#1d1224"`; };
  const tip = (k, l) => `<title>${l}: ${fields[k] || 0} Treffer</title>`;
  let s = `<svg viewBox="-232 -232 464 464" class="heat" role="img" aria-label="Trefferkarte"><circle r="226" fill="#0b0710"/>`;
  DIAGRAMM_SEGMENTE.forEach((n, i) => {
    const a0 = i * 18 - 9, a1 = i * 18 + 9;
    s += `<path d="${arc(R.obull, R.tin, a0, a1)}" ${fill(n + ":1")}>${tip(n + ":1", feldLang(n, 1))}</path>`;
    s += `<path d="${arc(R.tin, R.tout, a0, a1)}" ${fill(n + ":3")}>${tip(n + ":3", feldLang(n, 3))}</path>`;
    s += `<path d="${arc(R.tout, R.din, a0, a1)}" ${fill(n + ":1")}>${tip(n + ":1", feldLang(n, 1))}</path>`;
    s += `<path d="${arc(R.din, R.dout, a0, a1)}" ${fill(n + ":2")}>${tip(n + ":2", feldLang(n, 2))}</path>`;
    const [nx, ny] = P(196, i * 18);
    s += `<text x="${f(nx)}" y="${f(ny)}" text-anchor="middle" dominant-baseline="central" class="hn">${n}</text>`;
  });
  s += `<circle r="${R.obull}" ${fill("25:1")}>${tip("25:1", feldLang(25, 1))}</circle><circle r="${R.bull}" ${fill("25:2")}>${tip("25:2", feldLang(25, 2))}</circle>`;
  s += `<g fill="none" stroke="#0b0710" stroke-width="1.6" pointer-events="none">${[R.bull, R.obull, R.tin, R.tout, R.din, R.dout].map((r) => `<circle r="${r}"/>`).join("")}`;
  DIAGRAMM_SEGMENTE.forEach((_, i) => { const [x0, y0] = P(R.obull, i * 18 - 9), [x1, y1] = P(R.dout, i * 18 - 9); s += `<line x1="${f(x0)}" y1="${f(y0)}" x2="${f(x1)}" y2="${f(y1)}"/>`; });
  // Einschlaege in drei Stufen (tuerkis, gruen, gold): je mehr Pfeile in der Naehe, desto waermer
  s += `</g><g pointer-events="none">${einschlagStufen(dots).map(([x, y, k]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="${EINSCHLAG_FARBEN[k]}" stroke="#0b0710" stroke-width=".8"/>`).join("")}</g>`;
  if (worst) s += `<g pointer-events="none" transform="translate(${worst.x},${worst.y})"><circle r="13" fill="none" stroke="#ffd23f" stroke-width="2.5"><animate attributeName="r" values="11;17;11" dur="1.6s" repeatCount="indefinite"/></circle><text y="6" text-anchor="middle" font-size="18">🐽</text></g>`;
  return s + `</svg>`;
}

/** Average je Abend als Linie (eine Reihe: kein Legendenkasten noetig). pts: [{ v, label, sub }] */
function lineChartSVG(pts) {
  if (pts.length < 2) return diagrammLeer("Sobald an mindestens zwei Abenden gespielt wurde, steht hier der Verlauf.");
  const { W, H, L, Rr, T, B, strich, xTexte } = diagrammForm().linie, PINK = DIAGRAMM_FARBE.pink;
  const vs = pts.map((p) => p.v), lo = Math.max(0, Math.floor((Math.min(...vs) - 4) / 10) * 10), hi = Math.ceil((Math.max(...vs) + 4) / 10) * 10;
  const X = (i) => L + (W - L - Rr) * (i / (pts.length - 1)), Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
  const step = (hi - lo) / 10 > 4 ? 20 : 10;
  let g = "";
  for (let v = lo; v <= hi; v += step) g += `<line x1="${L}" x2="${W - Rr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 8}" y="${Y(v)}" text-anchor="end" dominant-baseline="central" class="ax">${v}</text>`;
  const every = Math.ceil(pts.length / xTexte);
  const xl = pts.map((p, i) => (i % every === 0 || i === pts.length - 1) ? `<text x="${X(i)}" y="${H - 8}" text-anchor="middle" class="ax">${p.label}</text>` : "").join("");
  const path = pts.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ");
  const last = pts[pts.length - 1];
  const marks = pts.map((p, i) => `<g class="pt"><circle cx="${X(i)}" cy="${Y(p.v)}" r="14" fill="transparent"/><circle cx="${X(i)}" cy="${Y(p.v)}" r="4" fill="${PINK}" stroke="var(--felt)" stroke-width="2"/><title>${p.label}: Ø ${diagrammZahl(p.v)}${p.sub ? " · " + p.sub : ""}</title></g>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="linechart" role="img" aria-label="Average je Abend">${g}${xl}<path d="${path}" fill="none" stroke="${PINK}" stroke-width="${strich}" stroke-linejoin="round" stroke-linecap="round"/>${marks}<text x="${X(pts.length - 1) + 10}" y="${Y(last.v)}" dominant-baseline="central" class="lbl">${diagrammZahl(last.v)}</text></svg>`;
}

/** Lernkurve am Anfang: die zwei Sets mit den meisten Pfeilen und dazu das zuletzt benutzte. */
function kurvenStart(sets) {
  const m = sets.map((s) => ({ set: s.set, p: (s.verlauf || []).filter((v) => v.darts >= 15) })).filter((r) => r.p.length >= 2)
    .map((r) => ({ set: r.set, darts: r.p.reduce((a, v) => a + v.darts, 0), zuletzt: r.p[r.p.length - 1].tag }));
  const grenze = new Date(Date.now() - 92 * 864e5).toISOString().slice(0, 10);   // zuerst Sets der letzten 3 Monate
  const meiste = [...m].sort((a, b) => (b.zuletzt >= grenze) - (a.zuletzt >= grenze) || b.darts - a.darts).slice(0, 2).map((r) => r.set);
  const neu = [...m].sort((a, b) => (a.zuletzt < b.zuletzt ? 1 : a.zuletzt > b.zuletzt ? -1 : b.darts - a.darts)).find((r) => !meiste.includes(r.set));
  return neu ? [...meiste, neu.set] : meiste;
}
/** Lernkurve: Set an- oder abwaehlen (hoechstens drei, mindestens eins). */
function kurvenWahlNeu(wahl, n, sets) {
  const da = sets.map((s) => s.set);
  const w = (wahl && wahl.some(Boolean) ? [...wahl] : kurvenStart(sets)).map((x) => (x && da.includes(x) ? x : null));
  const i = w.indexOf(n);
  if (i >= 0) { if (w.filter(Boolean).length > 1) w[i] = null; }       // abwaehlen, eins bleibt immer
  else { const frei = w.indexOf(null); if (frei >= 0) w[frei] = n; else if (w.length < 3) w.push(n); }   // freien Platz (= Farbe) nehmen
  return w;
}
/** Lernkurve: eine Linie je Set. zeit "3m" (je Abend), "1j" (je Woche), "alles" (je Monat).
 * Jedes Set zeigt seine eigenen letzten Monate, auch alte Sets. Liegt eins vor dem Zeitraum, zaehlt die Achse ab der letzten Benutzung. */
function setKurveSVG(sets, wahl, zeit) {
  const esc = diagrammEsc;
  zeit = zeit || "3m";
  const TAG = 864e5, SPANNE = { "3m": 92, "1j": 366 }[zeit] || 1e9, heute = Math.floor(Date.now() / TAG);
  const tagNr = (t) => Math.floor(Date.parse(t + "T12:00:00Z") / TAG), dat = (n) => new Date(n * TAG + 12 * 36e5);
  const MON = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];
  const z = (x) => (Math.round(x * 10) / 10).toFixed(1).replace(".", ",");
  const tm = (n, jahr) => { const d = dat(n); return String(d.getUTCDate()).padStart(2, "0") + "." + String(d.getUTCMonth() + 1).padStart(2, "0") + "." + (jahr ? String(d.getUTCFullYear()).slice(2) : ""); };
  const mj = (n) => { const d = dat(n); return MON[d.getUTCMonth()] + " " + d.getUTCFullYear(); };
  const kuebel = (n) => { const d = dat(n); return zeit === "3m" ? n : zeit === "1j" ? n - ((d.getUTCDay() + 6) % 7) : Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / TAG); };
  const zeitKn = `<label class="auswahl">Zeitraum <select data-kzeit-wahl>${[["3m", "3 Monate"], ["1j", "1 Jahr"], ["alles", "Alles"]].map(([k, l]) => `<option value="${k}"${k === zeit ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
  const moeglich = sets.map((s) => {
    const v = (s.verlauf || []).map((x) => ({ n: tagNr(x.tag), pts: x.average * x.darts / 3, darts: x.darts })).filter((x) => x.darts > 0).sort((a, b) => a.n - b.n);
    if (!v.length) return null;
    const ende = v[v.length - 1].n, k = new Map();
    for (const x of v) if (x.n > ende - SPANNE) { const b = kuebel(x.n), o = k.get(b) || { n: b, pts: 0, darts: 0, von: x.n, bis: x.n }; o.pts += x.pts; o.darts += x.darts; o.bis = x.n; k.set(b, o); }
    const p = [...k.values()].filter((o) => o.darts >= 15).sort((a, b) => a.n - b.n).map((o) => ({ n: o.n, von: o.von, bis: o.bis, average: o.pts / o.darts * 3, darts: o.darts }));
    return p.length >= 2 ? { set: s.set, p, ende } : null;
  }).filter(Boolean);
  if (!moeglich.length) return sets.some((s) => (s.verlauf || []).length) ? zeitKn + `<p class="kurvenhinweis">Für diesen Zeitraum gibt es noch zu wenige Abende mit einem Set (mindestens zwei mit je 15 Pfeilen).</p>` : "";
  const namen = moeglich.map((r) => r.set);
  let gew = (wahl || []).map((n) => (n && namen.includes(n) ? n : null));   // Platz = Farbe, bleibt beim Umschalten
  if (!gew.some(Boolean)) gew = kurvenStart(sets).filter((n) => namen.includes(n));
  if (!gew.length) gew = namen.slice(0, 3);
  const reihen = gew.map((n, platz) => { const r = n && moeglich.find((x) => x.set === n); return r && { ...r, platz }; }).filter(Boolean), voll = reihen.length >= 3;
  const { W, H } = diagrammForm().set, L = 34, Rr = 52, T = 14, B = 28, FARBEN = [DIAGRAMM_FARBE.pink, "var(--cream)", DIAGRAMM_FARBE.pinkHell];
  // Gold nur fuer das beste Set (hoechster Average, ab 30 Pfeilen mit Punkten, mindestens zwei Sets zum Vergleich)
  const gut = sets.filter((s) => (s.pdarts != null ? s.pdarts : s.darts) >= 30), bestes = gut.length > 1 ? gut.reduce((b, s) => (s.average > b.average ? s : b)).set : null;
  const farbe = (n, platz) => (n === bestes ? DIAGRAMM_FARBE.gold : FARBEN[platz]);
  // Achse: Kalender, oder (ein gewaehltes Set liegt vor dem Zeitraum) Tage vor der letzten Benutzung
  const relativ = zeit !== "alles" && reihen.some((r) => r.ende <= heute - SPANNE);
  const xw = (r, n) => (relativ ? n - r.ende : n);
  const xs = reihen.flatMap((r) => r.p.map((v) => xw(r, v.n)));
  const x0 = relativ ? -SPANNE + 1 : Math.min(...xs), x1 = relativ ? 0 : Math.max(...xs);
  const alle = reihen.flatMap((r) => r.p.map((v) => v.average));
  const lo = Math.max(0, Math.floor((Math.min(...alle) - 4) / 10) * 10), hi = Math.ceil((Math.max(...alle) + 4) / 10) * 10;
  const X = (x) => L + (W - L - Rr) * (x1 === x0 ? .5 : (x - x0) / (x1 - x0)), Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1));
  let g = "";
  for (let v = lo; v <= hi; v += (hi - lo) / 10 > 4 ? 20 : 10) g += `<line x1="${L}" x2="${W - Rr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 8}" y="${Y(v)}" text-anchor="end" dominant-baseline="central" class="ax">${v}</text>`;
  const ticks = relativ
    ? (zeit === "3m" ? [[-91, "vor 3 Mon."], [-61, "vor 2 Mon."], [-30, "vor 1 Mon."], [0, "zuletzt"]] : [[-365, "vor 1 Jahr"], [-274, "vor 9 Mon."], [-183, "vor 6 Mon."], [-91, "vor 3 Mon."], [0, "zuletzt"]])
    : ((anz) => Array.from({ length: anz }, (_, i) => { const n = Math.round(x0 + (x1 - x0) * i / (anz - 1)); return [n, zeit === "3m" || x1 - x0 < 75 ? tm(n, i === 0 || i === anz - 1) : mj(n)]; }))(x1 - x0 < 8 ? 2 : 4)
      .filter((t, i, a) => !i || t[1] !== a[i - 1][1]);   // kurzer Verlauf: Tage statt Monate, nichts doppelt
  g += ticks.map(([x, l], i) => `<text x="${X(x)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}" class="ax">${l}</text>`).join("");
  const enden = reihen.map((r, i) => ({ i, y: Y(r.p[r.p.length - 1].average) })).sort((a, b) => a.y - b.y);
  enden.forEach((e, k) => { if (k) e.y = Math.max(e.y, enden[k - 1].y + 16); });
  const wann = (v) => zeit === "3m" ? tm(v.n, true) : zeit === "1j" ? "Woche ab " + tm(v.n, true) : mj(v.n);
  const linien = reihen.map((r, i) => {
    const f = farbe(r.set, r.platz), d = r.p.map((v, k) => `${k ? "L" : "M"}${X(xw(r, v.n)).toFixed(1)},${Y(v.average).toFixed(1)}`).join(" "), last = r.p[r.p.length - 1];
    const ey = enden.find((e) => e.i === i).y;
    return `<path d="${d}" fill="none" stroke="${f}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"${r.platz === 2 ? ' stroke-dasharray="6 5"' : ""}/>`
      + r.p.map((v) => `<g><circle cx="${X(xw(r, v.n))}" cy="${Y(v.average)}" r="12" fill="transparent"/><circle cx="${X(xw(r, v.n))}" cy="${Y(v.average)}" r="3.5" fill="${f}" stroke="var(--felt)" stroke-width="2"/><title>${esc(r.set)}, ${wann(v)}: Ø ${z(v.average)} (${v.darts} Pfeile)</title></g>`).join("")
      + `<text x="${X(xw(r, last.n)) + 10}" y="${ey}" dominant-baseline="central" class="lbl" style="fill:${f}">${diagrammZahl(last.average)}</text>`;
  }).join("");
  const spanne = (r) => { const a = dat(r.p[0].von), b = dat(r.ende), ja = a.getUTCFullYear(), jb = b.getUTCFullYear();
    return zeit === "3m" ? tm(r.p[0].von, ja !== jb) + "–" + tm(r.ende, true).replace(/(\d\d)$/, "20$1") : (ja === jb && a.getUTCMonth() === b.getUTCMonth() ? "" : MON[a.getUTCMonth()] + (ja !== jb ? " " + ja : "") + " – ") + MON[b.getUTCMonth()] + " " + jb; };
  const legende = reihen.map((r) => {
    const d = r.p[r.p.length - 1].average - r.p[0].average;
    return `<li><i style="background:${farbe(r.set, r.platz)}"></i><b>${esc(r.set)}</b> <span>${d >= 0.05 ? "+" : d <= -0.05 ? "−" : "±"}${z(Math.abs(d))} · ${spanne(r)}</span></li>`;
  }).join("");
  const knoepfe = namen.length > 1 ? `<div class="kurvenwahl" role="group" aria-label="Welche Sets verglichen werden">${namen.map((n) => { const i = gew.indexOf(n);
    return `<button type="button" class="kchip" data-kurve="${esc(n)}" aria-pressed="${i >= 0}"${i < 0 && voll ? " disabled" : ""}>${i >= 0 ? `<i style="background:${farbe(n, i)}"></i>` : ""}${esc(n)}</button>`; }).join("")}</div>${namen.length > 3 ? `<p class="kurvenhinweis">${voll ? "Drei Sets gleichzeitig. Wähl eins ab, um ein anderes zu zeigen." : "Bis zu drei Sets gleichzeitig."}</p>` : ""}` : "";
  const hinweis = relativ ? `<p class="kurvenhinweis">Ein Set liegt länger zurück: Jede Linie zeigt die letzten ${zeit === "3m" ? "3 Monate" : "12 Monate"} dieses Sets, bis zu seiner letzten Benutzung.</p>`
    : zeit === "1j" ? `<p class="kurvenhinweis">Ein Punkt pro Woche.</p>` : zeit === "alles" ? `<p class="kurvenhinweis">Ein Punkt pro Monat.</p>` : "";
  return zeitKn + knoepfe + `<svg viewBox="0 0 ${W} ${H}" class="linechart setkurve" role="img" aria-label="Lernkurve je Set: ${reihen.map((r) => esc(r.set)).join(", ")}">${g}${linien}</svg><ul class="kurvenlegende">${legende}</ul>${hinweis}`;
}
