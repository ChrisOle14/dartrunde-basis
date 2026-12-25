"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Effekte, Klang, Ansager, Duell-Bilanz
// ------------------------------------------------------------ Effekte & Klang
const FX = (() => {
  const cv = $("#fx"), ctx = cv.getContext("2d");
  let parts = [], raf = null, W = 0, H = 0, DPR = 1, last = 0, slow = 0;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  function size() { DPR = Math.min(devicePixelRatio || 1, 2); W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; ctx.setTransform(DPR, 0, 0, DPR, 0, 0); }
  addEventListener("resize", size); size();
  const GOLD = ["#ff4fc0", "#ff9ad9", "#3fdcff", "#ffd84a", "#fdf0fb", "#b56cff"];
  const on = () => SETTINGS.effects_enabled && !reduce.matches;
  // Schwacher Rechner (Thin Client, alter Laptop): Bilder pro Sekunde messen und dann weniger Teilchen erzeugen,
  // statt dass alles ruckelt. 1 = volle Menge, runter bis 0,3.
  // Der gelernte Wert wird gemerkt, damit schon die naechste Show mit der passenden Menge anfaengt (sonst ruckelt
  // jeder Anfang, bis die App es wieder gemerkt hat).
  let density = (() => { try { const v = parseFloat(localStorage.getItem("dartrunde.fxDensity")); return v >= .3 && v <= 1 ? v : 1; } catch (e) { return 1; } })();
  const MAX_PARTS = 900;
  const n_ = (n) => Math.max(1, Math.round(n * density));
  function loop(now) {
    // Bewegung nach der echten Zeit statt pro Bild: faellt ein Bild aus, springt nichts, und alles laeuft gleich schnell
    const dt = last ? Math.min(3, Math.max(.5, (now - last) / 16.67)) : 1; last = now;
    if (dt > 1.4) {
      if (++slow > 4 && density > .3) { density = Math.max(.3, density * .7); slow = 0; try { localStorage.setItem("dartrunde.fxDensity", density.toFixed(2)); } catch (e) { /* egal */ } }
    } else slow = Math.max(0, slow - 1);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    parts = parts.filter((p) => p.life > 0);
    if (parts.length > MAX_PARTS) parts = parts.slice(parts.length - MAX_PARTS);
    const spawn = [], glow = parts.length < 300;
    for (const p of parts) {
      const dr = Math.pow(p.drag, dt);
      p.life -= dt; p.vx *= dr; p.vy = p.vy * dr + p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.kind === "rocket") {
        // Leuchtspur hinter der Rakete, oben angekommen: Explosion
        if (Math.random() < density) spawn.push({ kind: "spark", x: p.x, y: p.y, vx: (Math.random() - .5) * .8, vy: Math.random(), g: .03, drag: .94, r: 1.2, rot: 0, vr: 0, c: "#ffe9a8", life: 16 + Math.random() * 12 });
        if (p.vy > -1.5 || p.life <= 1) { p.life = 0; spawn.push(...sparks(p.x, p.y, n_(p.n), p.colors, p.power)); Sound.pop(); continue; }
      }
      if (p.x < -40 || p.x > W + 40 || p.y > H + 40) { if (p.kind !== "rocket") p.life = 0; continue; }
      const a = Math.min(1, p.life / 40);
      ctx.globalAlpha = a; ctx.fillStyle = p.c;
      if (p.kind === "spark") {
        // Funken als kleine Quadrate (Kreise kosten ein Vielfaches); Leuchtschein nur, solange es wenige sind
        ctx.setTransform(DPR, 0, 0, DPR, DPR * p.x, DPR * p.y);
        ctx.fillRect(-p.r, -p.r, p.r * 2, p.r * 2);
        if (glow) { ctx.globalAlpha = a * .3; ctx.fillRect(-p.r * 2.5, -p.r * 2.5, p.r * 5, p.r * 5); }
      } else {
        const c = Math.cos(p.rot), s = Math.sin(p.rot);
        ctx.setTransform(DPR * c, DPR * s, -DPR * s, DPR * c, DPR * p.x, DPR * p.y);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)));
      }
    }
    ctx.globalAlpha = 1; ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (spawn.length) parts.push(...spawn);
    if (parts.length) raf = requestAnimationFrame(loop); else { ctx.clearRect(0, 0, W, H); raf = null; last = 0; }
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };
  /** Effekt ist vorbei: keine neuen Raketen mehr, alles Uebrige in einer knappen halben Sekunde ausblenden. */
  function fadeOut() {
    parts = parts.filter((p) => p.kind !== "rocket");
    for (const p of parts) p.life = Math.min(p.life, 24);
  }
  function confetti(n = 160, colors = GOLD) {
    if (!on()) return;
    n = n_(n);
    for (let i = 0; i < n; i++) {
      const fromLeft = i % 2 === 0;
      parts.push({ kind: "conf", x: fromLeft ? -10 : W + 10, y: H * (.55 + Math.random() * .35), vx: (fromLeft ? 1 : -1) * (6 + Math.random() * 11), vy: -(9 + Math.random() * 12),
        g: .28, drag: .985, w: 6 + Math.random() * 7, h: 10 + Math.random() * 8, rot: Math.random() * 6, vr: (Math.random() - .5) * .3, c: colors[i % colors.length], life: 150 + Math.random() * 80 });
    }
    kick();
  }
  function sparks(x, y, n, colors, power) {
    const out = [], ring = Math.random() < .4; // manchmal ein sauberer Ring statt Kugel
    for (let i = 0; i < n; i++) {
      const a = ring ? (i / n) * Math.PI * 2 : Math.random() * Math.PI * 2, v = power * (ring ? .95 + Math.random() * .1 : .35 + Math.random() * .75);
      out.push({ kind: "spark", x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: .06, drag: .965, r: 1.4 + Math.random() * 1.8, rot: 0, vr: 0, c: colors[i % colors.length], life: 60 + Math.random() * 50 });
    }
    return out;
  }
  function burst(x, y, n = 70, colors = GOLD, power = 7) {
    if (!on()) return;
    parts.push(...sparks(x, y, n_(n), colors, power));
    kick();
  }
  /** Feuerwerksraketen vom unteren Bildrand, verteilt ueber spreadMs. */
  function rockets(count = 4, spreadMs = 1200, colors = GOLD) {
    if (!on()) return [];
    const ts = [];
    for (let i = 0; i < count; i++) ts.push(setTimeout(() => {
      const g = .2, top = H * (.12 + Math.random() * .3), v = Math.sqrt(2 * g * (H - top));
      const pal = [colors[i % colors.length], colors[(i + 2) % colors.length], "#fdf0fb"];
      parts.push({ kind: "rocket", x: W * (.1 + Math.random() * .8), y: H + 6, vx: (Math.random() - .5) * 1.6, vy: -v, g, drag: 1, r: 2.4, rot: 0, vr: 0, c: "#fff6d8", life: 400, n: 110, colors: pal, power: 7 + Math.random() * 4 });
      Sound.whoosh(); kick();
    }, (count > 1 ? i / (count - 1) : 0) * spreadMs + Math.random() * 120));
    return ts;
  }
  /** Raketen vom linken und rechten Rand unten, schraeg Richtung Mitte. */
  function sideRockets(count = 2, spreadMs = 500, colors = GOLD) {
    if (!on()) return [];
    const ts = [];
    for (let i = 0; i < count; i++) ts.push(setTimeout(() => {
      const left = i % 2 === 0, g = .2, top = H * (.1 + Math.random() * .25), v = Math.sqrt(2 * g * (H - top));
      const pal = [colors[(i + 1) % colors.length], colors[(i + 3) % colors.length], "#fdf0fb"];
      parts.push({ kind: "rocket", x: left ? W * .03 : W * .97, y: H + 6, vx: (left ? 1 : -1) * (W * .0035 + Math.random() * 1.5), vy: -v, g, drag: 1, r: 2.6, rot: 0, vr: 0, c: "#fff6d8", life: 400, n: 120, colors: pal, power: 8 + Math.random() * 4 });
      Sound.whoosh(); kick();
    }, (count > 1 ? i / (count - 1) : 0) * spreadMs + Math.random() * 100));
    return ts;
  }
  /** Finish: gezeichnete Showgirl-Taenzerin im Glitzer-Bikini mit Sarong, Sonnenbrille und Federboa. */
  function dancerSVG() {
    const glit = [[88, 110], [100, 108], [112, 111], [94, 116], [106, 117], [90, 182], [100, 184], [110, 182], [118, 198], [124, 214], [112, 226], [128, 236], [104, 206]]
      .map(([x, y], i) => `<circle class="gl" style="--g:${i}" cx="${x}" cy="${y}" r="${i % 3 ? 1.3 : 2}"/>`).join("");
    const boaPts = []; // Federboa: um den Nacken, Enden haengen links und rechts runter
    for (let t = 0; t <= 1.0001; t += .05) { const a = Math.PI * (1.05 + t * .9); boaPts.push([100 + Math.cos(a) * 30, 96 + Math.sin(a) * 12 + 6]); }
    const endL = [[70, 104], [64, 116], [60, 130], [58, 144], [60, 158], [64, 170]], endR = [[130, 104], [138, 114], [144, 126], [148, 138]];
    const fluff = (pts, cls) => `<g class="${cls}">${pts.map(([x, y], i) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${6 + (i % 2)}" fill="${i % 2 ? "#ff9ad9" : "#ff4fc0"}"/>`).join("")}</g>`;
    const skin = "#f1bf9c", shade = "#d99c7a";
    const pom = (cx, cy, c, c2) => `<g class="pom"><circle cx="${cx}" cy="${cy}" r="13" fill="${c}"/>${[0, 40, 80, 120, 160, 200, 240, 280, 320].map((a) => { const r = a * Math.PI / 180; return `<line x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(r) * 19).toFixed(1)}" y2="${(cy + Math.sin(r) * 19).toFixed(1)}" stroke="${c2}" stroke-width="3.5" stroke-linecap="round"/>`; }).join("")}<circle cx="${cx - 4}" cy="${cy - 4}" r="3" fill="#fff" opacity=".8"/></g>`;
    return `<svg class="dancer" viewBox="0 0 200 350" aria-hidden="true">
      <ellipse class="shadow" cx="102" cy="338" rx="44" ry="7" fill="#000" opacity=".35"/>
      <g class="body">
        <g class="hair"><path d="M80 40 Q70 80 74 112 Q66 140 76 158 Q84 132 90 112 L112 112 Q118 136 128 150 Q136 128 126 104 Q132 72 120 40 Z" fill="#6a2fe0"/></g>
        <g class="leg l"><path d="M92 184 Q86 222 89 252" stroke="${skin}" stroke-width="17" fill="none" stroke-linecap="round"/><path d="M89 252 Q91 286 86 316" stroke="${skin}" stroke-width="11" fill="none" stroke-linecap="round"/><path d="M78 322 L92 318 L94 326 L78 328 Z" fill="#ff4fc0"/><path d="M92 318 L92 330" stroke="#ff4fc0" stroke-width="2.5"/></g>
        <g class="leg r"><path d="M108 184 Q114 222 112 252" stroke="${skin}" stroke-width="17" fill="none" stroke-linecap="round"/><path d="M112 252 Q112 286 118 316" stroke="${skin}" stroke-width="11" fill="none" stroke-linecap="round"/><path d="M110 318 L124 316 L126 326 L110 326 Z" fill="#ff4fc0"/><path d="M110 318 L110 330" stroke="#ff4fc0" stroke-width="2.5"/></g>
        <g class="hips">
          <path d="M80 94 Q100 88 120 94 L116 146 Q124 164 122 188 L78 188 Q76 164 84 146 Z" fill="${skin}"/>
          <path d="M84 146 Q100 152 116 146" stroke="${shade}" stroke-width="1.5" fill="none" opacity=".6"/>
          <path d="M82 104 Q100 99 118 104 L117 118 Q100 123 83 118 Z" fill="#ff4fc0" stroke="#ffd84a" stroke-width="1.5"/>
          <path d="M79 174 Q100 180 121 174 L119 190 Q100 198 81 190 Z" fill="#ff4fc0" stroke="#ffd84a" stroke-width="1.5"/>
          <path class="sarong" d="M76 176 Q100 186 124 178 Q132 210 136 256 Q118 250 106 232 Q96 214 92 190 Z" fill="#3fdcff" opacity=".78"/>
          <circle cx="122" cy="180" r="4.5" fill="#ffd84a"/>
          <g fill="#fff">${glit}</g>
        </g>
        <g class="arm l"><path d="M82 98 Q62 84 54 64 Q48 50 46 40" stroke="${skin}" stroke-width="10" fill="none" stroke-linecap="round"/>${pom(44, 32, "#3fdcff", "#bff4ff")}</g>
        <g class="arm r"><path d="M118 98 Q136 76 142 54 Q146 36 150 22" stroke="${skin}" stroke-width="10" fill="none" stroke-linecap="round"/>${pom(152, 16, "#ff4fc0", "#ffc2ea")}</g>
        <rect x="95" y="68" width="10" height="20" rx="4" fill="${skin}"/>
        ${fluff(boaPts, "boa")}${fluff(endL, "boa endl")}${fluff(endR, "boa endr")}
        <g class="head">
          <ellipse cx="100" cy="50" rx="18" ry="22" fill="${skin}"/>
          <path d="M80 50 Q78 22 102 22 Q124 22 122 48 Q114 34 98 34 Q88 40 80 50 Z" fill="#7a3cff"/>
          <path d="M98 34 Q84 36 80 58 Q78 44 86 34 Z" fill="#8f55ff"/>
          <circle cx="82" cy="60" r="4" fill="none" stroke="#ffd84a" stroke-width="2"/><circle cx="118" cy="60" r="4" fill="none" stroke="#ffd84a" stroke-width="2"/>
          <g class="shades"><rect x="84" y="42" width="14" height="9" rx="4" fill="#1a0f2e" stroke="#ff4fc0" stroke-width="2"/><rect x="102" y="42" width="14" height="9" rx="4" fill="#1a0f2e" stroke="#ff4fc0" stroke-width="2"/><path d="M98 46 L102 46" stroke="#ff4fc0" stroke-width="2"/><path d="M87 45 L92 45" stroke="#3fdcff" stroke-width="2" stroke-linecap="round"/><path d="M105 45 L110 45" stroke="#3fdcff" stroke-width="2" stroke-linecap="round"/></g>
          <path d="M93 62 Q100 67 107 62" stroke="#c42a62" stroke-width="3" fill="none" stroke-linecap="round"/>
          <ellipse cx="89" cy="57" rx="4" ry="2.5" fill="#ff6fcd" opacity=".45"/><ellipse cx="111" cy="57" rx="4" ry="2.5" fill="#ff6fcd" opacity=".45"/>
          <g transform="translate(116 30)"><circle r="5" fill="#ff4fc0"/><circle cx="-5" cy="-3" r="4" fill="#ff9ad9"/><circle cx="4" cy="-4" r="4" fill="#ff9ad9"/><circle cx="-4" cy="5" r="4" fill="#ff9ad9"/><circle cx="5" cy="4" r="4" fill="#ff9ad9"/><circle r="2.2" fill="#ffd84a"/></g>
        </g>
      </g>
    </svg>`;
  }
  /** Konfetti-Regen von oben, ueber ms verteilt. */
  function rain(ms = 4000, colors = GOLD) {
    if (!on()) return [];
    const ts = [];
    for (let t = 0; t < ms; t += 250) ts.push(setTimeout(() => {
      for (let i = 0, k = n_(18); i < k; i++) parts.push({ kind: "conf", x: Math.random() * W, y: -12, vx: (Math.random() - .5) * 2, vy: 2 + Math.random() * 3, g: .04, drag: .995,
        w: 6 + Math.random() * 7, h: 10 + Math.random() * 8, rot: Math.random() * 6, vr: (Math.random() - .5) * .25, c: colors[i % colors.length], life: 260 });
      kick();
    }, t));
    return ts;
  }
  const letters = (text, d = 0) => `<span class="ltr" aria-label="${esc(text)}">${[...text].map((ch, i) => `<span aria-hidden="true" style="--i:${i};--d:${d}ms">${esc(ch)}</span>`).join("")}</span>`;
  /** Zahl hochzaehlen (Finish-Wert), mit Pling am Ende */
  function countUp(el, to, delay, dur) {
    if (!el) return [];
    if (!on()) { el.textContent = to; return []; }
    // Die Zahl ist riesig, mit Farbverlauf in der Schrift und Leuchtschatten: jede neue Ziffer musste komplett neu
    // gezeichnet werden, und die Show ruckelte, solange hochgezaehlt wurde. Waehrend des Zaehlens deshalb schlichte
    // Schrift in einer Farbe (schnell zu zeichnen), Verlauf und Schatten erst, wenn die Zahl steht. Gezaehlt wird
    // gleichmaessig Bild fuer Bild, ohne grosse Spruenge am Anfang.
    const t0 = performance.now() + delay;
    let shown = null;
    el.classList.add("counting");
    const step = (now) => {
      if (!el.isConnected) return;
      const k = Math.max(0, Math.min(1, (now - t0) / dur)), v = Math.round(to * (1 - Math.pow(1 - k, 1.6)));
      if (v !== shown) { el.textContent = v; shown = v; }
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    return [setTimeout(() => { el.textContent = to; el.classList.remove("count", "counting"); void el.offsetWidth; el.classList.add("count"); Sound.bull(); }, delay + dur)];
  }
  function fireworks(count = 5, colors = GOLD) {
    for (let i = 0; i < count; i++) setTimeout(() => { burst(W * (.15 + Math.random() * .7), H * (.15 + Math.random() * .4), 90, colors, 8); Sound.pop(); }, i * 320);
  }
  function banner(big, sub, kind = "", ms = 2100) {
    if (!SETTINGS.effects_enabled) return;
    document.querySelectorAll(".banner").forEach((b) => b.remove());
    const el = document.createElement("div");
    el.className = "banner show " + kind;
    el.innerHTML = `<div class="inner"><div class="big">${esc(big)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>`;
    document.body.appendChild(el); setTimeout(() => el.remove(), ms);
  }
  function shake() {
    const s = $("#shell"); s.classList.remove("shake"); void s.offsetWidth; if (on()) s.classList.add("shake");
    const f = document.createElement("div"); f.className = "redflash"; document.body.appendChild(f); setTimeout(() => f.remove(), 900);
  }
  function pigSVG(ev) {
    const shades = ev === "180" ? `<g><rect x="52" y="78" width="40" height="22" rx="8" fill="#0c0711"/><rect x="108" y="78" width="40" height="22" rx="8" fill="#0c0711"/><rect x="90" y="84" width="20" height="5" fill="#0c0711"/><rect x="58" y="82" width="12" height="5" rx="2" fill="#3fdcff" opacity=".8"/><rect x="114" y="82" width="12" height="5" rx="2" fill="#3fdcff" opacity=".8"/></g>` : "";
    const crown = ["checkout", "highfinish", "matchwin"].includes(ev) ? `<path d="M68 34 L74 8 L88 24 L100 2 L112 24 L126 8 L132 34 Z" fill="#ffd84a" stroke="#c99a1a" stroke-width="2"/><circle cx="100" cy="4" r="4" fill="#ff4fc0"/>` : "";
    const sad = ev === "bust";
    const eyes = shades ? "" : sad ? `<path d="M62 92 q10 -8 20 0 M118 92 q10 -8 20 0" stroke="#2a0420" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M70 100 q-4 10 0 14 q4 -4 0 -14" fill="#3fdcff"/>` : `<circle cx="72" cy="90" r="7" fill="#2a0420"/><circle cx="128" cy="90" r="7" fill="#2a0420"/><circle cx="74" cy="88" r="2" fill="#fff"/><circle cx="130" cy="88" r="2" fill="#fff"/>`;
    const mouth = sad ? `<path d="M82 160 q18 -12 36 0" stroke="#2a0420" stroke-width="5" fill="none" stroke-linecap="round"/>` : `<path d="M80 152 q20 18 40 0" stroke="#2a0420" stroke-width="5" fill="none" stroke-linecap="round"/>`;
    return `<svg class="pig" viewBox="0 0 220 210" aria-hidden="true">
      <path class="tail" d="M188 130 q14 -6 10 -18 q-4 -10 -12 -2 q-6 8 6 10" stroke="#ff4fc0" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path class="ear" d="M42 64 L30 18 L78 44 Z" fill="#ff4fc0"/><path class="ear r" d="M158 64 L170 18 L122 44 Z" fill="#ff4fc0"/>
      <ellipse cx="100" cy="112" rx="82" ry="78" fill="#ff9ad9" stroke="#ff4fc0" stroke-width="5"/>
      <ellipse cx="56" cy="128" rx="13" ry="8" fill="#ff6fcd" opacity=".6"/><ellipse cx="144" cy="128" rx="13" ry="8" fill="#ff6fcd" opacity=".6"/>
      ${eyes}${shades}${ev === "sau" ? `<g fill="#8a5a3c" opacity=".85"><ellipse cx="48" cy="160" rx="14" ry="9"/><ellipse cx="150" cy="70" rx="10" ry="6"/><ellipse cx="160" cy="165" rx="8" ry="5"/><circle cx="36" cy="140" r="4"/></g><path d="M40 196 L100 176 L160 196" stroke="#3fdcff" stroke-width="10" fill="none" stroke-linecap="round"/>` : ""}
      <ellipse cx="100" cy="128" rx="30" ry="21" fill="#ff4fc0"/><ellipse cx="90" cy="128" rx="5" ry="8" fill="#2a0420"/><ellipse cx="110" cy="128" rx="5" ry="8" fill="#2a0420"/>
      ${mouth}${crown}
    </svg>`;
  }
  /** Vollbild-Show. Blockiert die Eingabe, bis sie vorbei ist (oder Enter). */
  function showtime(big, sub, ev, ms, then, opt = {}) {
    endShowtime(false);
    const el = document.createElement("div");
    const fin = ["checkout", "highfinish", "matchwin"].includes(ev);
    if (fin && opt.score !== undefined) return finishShow(ev, ms, then, opt);
    if (ev === "bust") return bustShow(sub, ms, then);
    if (ev === "180" && FinishVid.has("180")) return vid180Show(sub, ms, then);
    el.className = "showtime" + (fin ? " finish" : "");
    el.setAttribute("role", "status");
    let next = "";
    let nextAv = "";
    try { const S = gameState(); if (S.cur.winner === null) { const nt = nextThrower(S.cur.cur, S); next = "Gleich wirft " + nt.name; nextAv = avatar(nt.id, nt.name, "sm"); } } catch (e) { /* kein Spiel */ }
    el.innerHTML = `${fin ? `<div class="rays"></div><div class="flash"></div><i class="wave"></i><i class="wave w2"></i><i class="wave w3"></i>` : ""}<div class="st">${pigSVG(ev)}<div class="big">${esc(big)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}
      <div class="next">${nextAv}${esc(next || "Kurze Pause")}</div><div class="bar"><i style="animation-duration:${ms}ms"></i></div></div>`;
    if (density < .8) el.classList.add("lite");
    document.body.appendChild(el); closeX(el);
    const timers = [];
    UI.showtime = { el, then, timer: setTimeout(() => endShowtime(true), ms), timers };
    confetti(200); if (["180", "highfinish", "matchwin", "checkout"].includes(ev)) fireworks(5);
    if (ev === "180") timers.push(...rockets(4, 1200), setTimeout(() => timers.push(...rockets(4, 1400)), 2200));
    if (fin && on()) {
      // Finish: Knall, Wackeln, dann Feuerwerk in Wellen ueber die ganze Show
      el.classList.add("quake");
      const waves = Math.max(2, Math.floor((ms - 800) / 1100));
      for (let i = 1; i <= waves; i++) timers.push(setTimeout(() => { fireworks(ev === "checkout" ? 3 : 5); if (i % 2) confetti(140); }, i * 1100));
      timers.push(setTimeout(() => { burst(W * .5, H * .42, 220, GOLD, 13); Sound.boom(); }, 120));
    }
  }
  /** Gemeinsamer Rahmen: Naechster Spieler + Restzeit-Balken */
  function nextLine(ms) {
    let next = "", nextAv = "";
    try { const S = gameState(); if (S.cur.winner === null) { const nt = nextThrower(S.cur.cur, S); next = "Gleich wirft " + nt.name; nextAv = avatar(nt.id, nt.name, "sm"); } } catch (e) { /* kein Spiel */ }
    return `<div class="next">${nextAv}${esc(next || "Kurze Pause")}</div><div class="bar"><i style="animation-duration:${ms}ms"></i></div>`;
  }
  /** Kleines X oben rechts: Show sofort beenden (wie Enter). */
  function closeX(el) {
    const b = document.createElement("button");
    b.className = "stx"; b.type = "button"; b.setAttribute("aria-label", "Schließen"); b.textContent = "×";
    b.onclick = (e) => { e.stopPropagation(); Caller.stop(); endShowtime(true); }; // Sprecher verstummt mit dem Bild
    el.appendChild(b);
  }
  function mount(el, ms, then) {
    if (density < .8) el.classList.add("lite");
    document.body.appendChild(el); closeX(el);
    const timers = [];
    UI.showtime = { el, then, timer: setTimeout(() => endShowtime(true), ms), timers };
    return timers;
  }
  /** Busted: Stempel, Riss, drei rote Blitze (wie das LED-Band), dann leises Gluehen. */
  function bustShow(sub, ms, then) {
    const el = document.createElement("div");
    el.className = "showtime bust"; el.setAttribute("role", "status");
    el.innerHTML = `<div class="blitz"></div>
      <div class="band"><div class="word"><span class="finger" aria-hidden="true">🖕</span>Busted<span class="finger r" aria-hidden="true">🖕</span></div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>
      <div class="foot">${nextLine(ms)}</div>`;
    mount(el, ms, then);
    if (on()) document.body.classList.add("busted");
    Sound.bustSting();
  }
  /** Finish: Blitz + Knall bei jedem Licht-Hoehepunkt, Raketen, Ansage, Zahl zaehlt hoch, Namensschild. */
  /** Video-Buehne: Hochkant-Clip im leuchtenden Rahmen links, unscharf und dunkel als Hintergrund,
   *  rechts Titel, Name und Zahl. Querformat-Clips fuellen das Bild. Clips laufen stumm; die Pause dauert genau zwei Durchlaeufe (180: einer). */
  function vidStage(el, url, kick, name, avHtml, sub, bigHtml, ms) {
    el.innerHTML = `<video class="fbg" src="${url}" muted loop playsinline aria-hidden="true"></video><i class="fshade"></i><div class="vspark">${Array.from({ length: 26 }, () => `<i style="left:${(Math.random() * 100).toFixed(1)}%;top:${(Math.random() * 100).toFixed(1)}%;--s:${(0.5 + Math.random()).toFixed(2)};animation-delay:${(Math.random() * 2.4).toFixed(2)}s"></i>`).join("")}</div>
      <div class="vframe"><video class="fvid" src="${url}" muted loop playsinline></video><i class="vglow"></i></div>
      <div class="vtext"><div class="kicker">${letters(kick, 230)}</div>
        ${name ? `<div class="vname">${avHtml || ""}<b>${esc(name)}</b></div>` : ""}
        ${sub ? `<div class="vsub">${esc(sub)}</div>` : ""}
        ${bigHtml}
        ${nextLine(ms)}</div>`;
    const v = el.querySelector(".fvid"), bg = el.querySelector(".fbg");
    v.addEventListener("loadedmetadata", () => { if (v.videoWidth >= v.videoHeight) el.classList.add("land"); });
    v.muted = true; // Clips ohne Ton, Finish-Musik kommt spaeter extra
    v.play().catch(() => {}); bg.play().catch(() => {});
    return v;
  }
  /** Finish-Musik unter dem Video: erst leise unter der Ansage, nach 3,5 s lauter, am Ende ausblenden. */
  function finishMusic(el, ms) {
    const url = FinishVid.music(); if (!url || !SETTINGS.sound_enabled) return;
    const a = new Audio(url); a.volume = .3; const t0 = Date.now();
    a.play().catch(() => {});
    const iv = setInterval(() => {
      const t = Date.now() - t0;
      if (!el.isConnected || t > ms + 300) { clearInterval(iv); a.pause(); a.removeAttribute("src"); return; }
      const up = Math.min(1, Math.max(0, (t - 3500) / 800)), down = Math.min(1, Math.max(0, (ms - t) / 1200));
      a.volume = Math.max(0, Math.min(1, (.3 + .45 * up) * down));
    }, 80);
  }
  /** 180 mit eigenem Video */
  function vid180Show(sub, ms, then) {
    const el = document.createElement("div");
    el.className = "showtime finish vid v180"; el.setAttribute("role", "status");
    const url = FinishVid.pick("180");
    ms = Math.max(ms, Math.round(FinishVid.dur(url) * 1000) + 250); // Clip einmal ganz
    const timers = mount(el, ms, then);
    vidStage(el, url, "One hundred and eighty", sub, "", "", `<div class="big">180</div>`, ms);
    timers.push(setTimeout(() => { const k = el.querySelector(".kicker"); if (k) k.classList.add("done"); }, 200 + 22 * 55 + 650));
  }
  /** Kurze Video-Show, Clip genau einmal: 69er und Elimination. Der Spruch laeuft gleichzeitig.
   *  Klasse "vonce": wirft der Naechste schon, geht die Show weg und der Pfeil zaehlt. */
  function vidOnceShow(kind, g, kick, name, sub, bigHtml, then, sound = false) {
    endShowtime(false);
    const el = document.createElement("div");
    el.className = "showtime finish vid vonce v" + kind; el.setAttribute("role", "status");
    const url = FinishVid.pick(kind, g);
    const ms = Math.round(FinishVid.dur(url) * 1000) + 250;
    const timers = mount(el, ms, then);
    const v = vidStage(el, url, kick, name, "", sub, bigHtml, ms);
    if (sound && SETTINGS.sound_enabled) {
      v.muted = false; v.volume = 1; // Elimination: mit eigenem Ton aus dem Video
      // Mit Ton ruckelte das Video auf dem Linux-Mini-PC (WebKit, 02.12.2026: vorne nur 8-19 statt 24 Bilder/s), solange dasselbe
      // Video zusaetzlich als unscharfer Hintergrund lief. Ohne das zweite Video: 24 Bilder/s.
      const bg = el.querySelector(".fbg"); if (bg) { bg.pause(); bg.removeAttribute("src"); bg.load(); bg.remove(); }
    }
    // Einmal-Video: keine Schleife (das TV-Fenster startete es sonst samt Ton neu), und die Show
    // endet, wenn das Video wirklich zu Ende ist. Startet es verzoegert, wurde es vorher am Ende abgeschnitten.
    // Sicherung: spaetestens 3 s nach der Videolaenge.
    v.loop = false; v.removeAttribute("loop");
    if (UI.showtime && UI.showtime.el === el) {
      clearTimeout(UI.showtime.timer);
      UI.showtime.timer = setTimeout(() => endShowtime(true), ms + 3000);
      v.addEventListener("ended", () => setTimeout(() => { if (UI.showtime && UI.showtime.el === el) endShowtime(true); }, 250));
    }
    timers.push(setTimeout(() => { const k = el.querySelector(".kicker"); if (k) k.classList.add("done"); }, 200 + kick.length * 55 + 650));
  }
  const vid69Show = (name, then) => vidOnceShow("69", "", "Neunundsechzig", name, "Trink den Saft einer Jungfrau!", `<div class="big">69</div>`, then);
  function finishShow(ev, ms, then, opt) {
    const el = document.createElement("div");
    const match = ev === "matchwin", high = ev === "highfinish" || opt.score >= 100;
    el.className = "showtime finish" + (match ? " match" : ""); el.setAttribute("role", "status");
    const kick1 = match ? "Game Shot & Match" : high ? "High Finish" : "Game Shot";
    const who = opt.who || { name: "" };
    // Finish mit 69: das 69er-Video, nur einmal
    const v69 = opt.score === 69 && API.mode === "server" && !isPhone() && FinishVid.has("69");
    const vid = v69 ? FinishVid.pick("69") : FinishVid.pick(match ? "match" : "finish", genderOf(who.id));
    if (vid) {
      el.className += " vid";
      ms = Math.round(FinishVid.dur(vid) * (v69 ? 1000 : 2000)) + 250; // Kurze Pause = Clip genau zweimal
      // WiZ-Lampe: Party so lange, wie die Show mit Video laeuft (gestartet hat sie celebrate mit der kurzen Dauer)
      if (API.mode === "server" && SETTINGS.wiz_enabled) API.call("POST", "wled/" + ev, { s: ms / 1000, nur_wiz: true }).catch(() => {});
      const timers = mount(el, ms, then);
      const stats = (opt.stats || []).map(([k, v], i) => `<div class="vst" style="--i:${i}"><small>${esc(k)}</small><b>${esc(String(v))}</b></div>`).join("");
      vidStage(el, vid, kick1, who.name, avatar(who.id, who.name, "sm"), match ? "gewinnt das Spiel!" : (opt.legLine || "holt das Leg") + "!", `<div class="big count">0</div>` + (stats ? `<div class="vstats">${stats}</div>` : ""), ms);
      timers.push(...countUp(el.querySelector(".big"), opt.score, 450, high ? 1300 : 900));
      finishMusic(el, ms);
      timers.push(setTimeout(() => { const k = el.querySelector(".kicker"); if (k) k.classList.add("done"); }, 250 + kick1.length * 55 + 650));
      return;
    }
    el.className += " dance";
    el.innerHTML = `<div class="spots"><i></i><i></i></div><div class="rays"></div><div class="flash"></div><i class="wave"></i><i class="wave w2"></i><i class="wave w3"></i>
      <div class="st"><div class="dcol">${match ? `<div class="crowndrop">👑</div>` : ""}${dancerSVG()}
          <div class="ribbon" style="--d:${match ? 1500 : 1200}ms"><span class="rb">${avatar(who.id, who.name, "sm")}<b>${esc(who.name)}</b></span><small>${match ? "gewinnt die Partie!" : esc(opt.legLine || "")}</small></div></div>
        <div class="tcol"><div class="kicker">${letters(kick1, 250)}</div>
        <div class="big count">0</div>
        ${nextLine(ms)}</div></div>`;
    const timers = mount(el, ms, then);
    const bigEl = el.querySelector(".big");
    timers.push(...countUp(bigEl, opt.score, 450, high ? 1300 : 900));
    timers.push(setTimeout(() => { const k = el.querySelector(".kicker"); if (k) k.classList.add("done"); }, 250 + kick1.length * 55 + 650));
    if (!on()) return;
    el.classList.add("quake");
    const hits = (EFFECTS[ev] && EFFECTS[ev].hits) || [0];
    hits.forEach((h, k) => timers.push(setTimeout(() => {
      if (k) { const f = document.createElement("div"); f.className = "hitflash"; el.appendChild(f); setTimeout(() => f.remove(), 700); el.classList.remove("quake"); void el.offsetWidth; el.classList.add("quake"); }
      Sound.boom(); burst(W * .5, H * .42, k ? 160 : 240, GOLD, k ? 11 : 14); confetti(k ? 140 : 220);
    }, h * 1000 + 100)));
    // Raketen in Wellen bis kurz vor Schluss
    const salvo = match ? 5 : high ? 4 : 3;
    for (let t = 700; t < ms - 1800; t += 1500) timers.push(setTimeout(() => timers.push(...rockets(salvo, 1100)), t));
    // Die Taenzerin feiert mit: Raketen schiessen von links und rechts unten zur Mitte hoch
    for (let t = 400; t < ms - 1600; t += 1300) timers.push(setTimeout(() => timers.push(...sideRockets(match ? 4 : 2, 500)), t));
    if (match) timers.push(...rain(ms - 1500));
  }
  function endShowtime(runThen = true) {
    const st = UI.showtime; if (!st) return;
    UI.showtime = null; clearTimeout(st.timer); (st.timers || []).forEach(clearTimeout);
    // Videos erst anhalten, dann entfernen: sonst lief ihr Ton (Elimination) im TV-Fenster weiter (Linux-Mini-PC 03.12.2026)
    st.el.querySelectorAll("video, audio").forEach((m) => { try { m.pause(); m.removeAttribute("src"); m.load(); } catch (e) { /* egal */ } });
    st.el.remove(); if (document.body.classList.contains("busted")) Sound.bustFade(); document.body.classList.remove("busted");
    fadeOut(); // Konfetti und Funken nicht noch sekundenlang ueber das Spiel fliegen lassen
    if (runThen && st.then) st.then();
  }
  /** Spielstart: Sequenz auf dem TV, so lange wie der Start-Effekt am LED-Ring laeuft. Wuerfe sind solange gesperrt. */
  function intro(game, ms, onSlam) {
    endShowtime(false);
    const st = game.settings || {}, ps = game.players, max = 8;
    const shown = ps.slice(0, max), more = ps.length - shown.length;
    const slam = Math.round(EFFECTS.start.hits[0] * 1000), t0 = Math.min(ms * .12, 800), step = Math.min(420, (slam - t0 - 500) / Math.max(1, shown.length));
    const el = document.createElement("div");
    el.className = "showtime intro"; el.setAttribute("role", "status");
    el.innerHTML = `<div class="spots"><i></i><i></i></div><div class="rays"></div><div class="st">
      <div class="ititle">${pigSVG("start")}<div><span class="eyebrow">Dartrunde</span><div class="iname">Dartrunde</div>
        <div class="imode">${game.title ? esc(game.title) : `${st.start} · ${esc((MODES[st.outMode] || "") + " Out")} · First to ${st.legsToWin}`}</div></div></div>
      <div class="ilineup">${shown.map((p, i) => `<span style="animation-delay:${Math.round(t0 + i * step)}ms">${avatar(p.id, p.name, "sm")}<b>${esc(p.name)}</b></span>`).join("")}${more > 0 ? `<span style="animation-delay:${Math.round(t0 + shown.length * step)}ms"><b>+${more}</b></span>` : ""}</div>
      <div class="islam" style="animation-delay:${slam}ms">Game on!</div>
      <div class="next" style="opacity:0;animation:rise .4s ${slam + 250}ms ease forwards">${esc((game === GAME ? nextThrower(0) : ps[0]).name)} beginnt</div>
      <div class="bar"><i style="animation-duration:${ms}ms"></i></div></div>`;
    if (density < .8) el.classList.add("lite");
    document.body.appendChild(el); closeX(el);
    const timers = [];
    UI.showtime = { el, then: null, timer: setTimeout(() => endShowtime(true), ms), timers };
    shown.forEach((_, i) => timers.push(setTimeout(() => Sound.pop(), t0 + i * step)));
    timers.push(setTimeout(() => {
      Sound.boom(); Sound.ton40(); confetti(220); fireworks(4); el.classList.add("quake"); if (onSlam) onSlam();
      const f = document.createElement("div"); f.className = "hitflash"; el.appendChild(f); setTimeout(() => f.remove(), 700);
    }, slam));
    timers.push(setTimeout(() => timers.push(...rockets(5, 1600)), slam + 300));
  }

  /** Zeitlupe vom Siegpfeil: Kamerabild ohne Pfeil, Einschlag, langsamer Zoom auf die Spitze, evtl. zweite Kamera. */
  function replay(z, then) {
    const c1 = z.cams[0], c2 = z.cams[1];
    const ms = c2 ? 8200 : 5600;
    const cam = (c, k) => `<div class="zl-cam c${k}${c.vorher ? "" : " novorher"}" style="--ox:${c.ox.toFixed(1)}%;--oy:${c.oy.toFixed(1)}%">${c.vorher ? `<img class="v" src="${esc(c.vorher)}" alt="">` : ""}<img class="j" src="${esc(c.jetzt)}" alt=""><i class="zl-ring"></i></div>`;
    const el = document.createElement("div");
    el.className = "showtime zeitlupe"; el.setAttribute("role", "status");
    el.innerHTML = `<div class="zl-stage"><div class="zl-box">${cam(c1, 1)}${c2 ? cam(c2, 2) : ""}<div class="zl-flash"></div><div class="zl-grain"></div><div class="zl-vig"></div></div></div>
      <div class="zl-bar top"></div><div class="zl-bar bot"></div>
      <div class="zl-head"><span class="rec">● Zeitlupe</span><span class="zl-cap">Der Siegpfeil von <b>${esc(z.name)}</b></span></div>
      <div class="zl-field">${esc(z.label)}</div>
      <div class="zl-foot"><span class="zl-camno">KAMERA ${c1.cam + 1}</span><span>×0,25</span></div>`;
    const timers = mount(el, ms, then);
    Sound.whoosh();
    timers.push(setTimeout(() => { el.classList.add("hit", "go"); Sound.boom(); }, c1.vorher ? 1000 : 300));
    timers.push(setTimeout(() => el.classList.add("ring"), c1.vorher ? 3300 : 2600));
    if (c2) timers.push(setTimeout(() => { el.classList.add("cut2"); const n = el.querySelector(".zl-camno"); if (n) n.textContent = "KAMERA " + (c2.cam + 1); Sound.whoosh(); }, 4900));
  }
  /** Gluecksrad: wer faengt an? names = Reihenfolge wie eingetragen, k = Gewinner (steht schon fest). */
  function wheel(names, k, then) {
    const n = names.length, seg = 360 / n, R = 470;
    const cols = ["#ff4fc0", "#3fdcff", "#7a3cff", "#ffd84a", "#ff7a45", "#35e0a1"];
    const col = (i) => cols[(n % cols.length === 1 && i === n - 1) ? 2 : i % cols.length];
    const pt = (a, r) => [Math.sin(a * Math.PI / 180) * r, -Math.cos(a * Math.PI / 180) * r];
    const fs = Math.max(22, Math.min(64, 900 / Math.max(n, 4)));
    const slices = names.map((nm, i) => {
      const a0 = i * seg, a1 = (i + 1) * seg, [x0, y0] = pt(a0, R), [x1, y1] = pt(a1, R), mid = a0 + seg / 2;
      const short = nm.length > 12 ? nm.slice(0, 11) + "…" : nm;
      const path = n === 1 ? `<circle r="${R}" fill="${col(i)}"/>` : `<path d="M0 0 L${x0.toFixed(1)} ${y0.toFixed(1)} A${R} ${R} 0 ${seg > 180 ? 1 : 0} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${col(i)}" stroke="#0c0711" stroke-width="6"/>`;
      return `<g class="${i === k ? "seg-win" : ""}">${path}<text transform="rotate(${mid - 90}) translate(${R * .58} 0)" text-anchor="middle" dominant-baseline="middle" font-size="${fs}" font-weight="800" font-family="var(--font-display)" fill="#0c0711">${esc(short)}</text></g>`;
    }).join("");
    const turns = 6, jit = (Math.random() - .5) * seg * .6;
    const rot = turns * 360 - (k + .5) * seg + jit;
    const el = document.createElement("div");
    el.className = "showtime rad"; el.setAttribute("role", "status");
    el.innerHTML = `<div class="st"><div class="radtitle">🍀 Wer fängt an?</div>
      <div class="radwrap" style="--r:${rot.toFixed(1)}deg"><div class="zeiger"></div><svg viewBox="-500 -500 1000 1000" aria-hidden="true"><circle r="492" fill="#0c0711" stroke="#ffd84a" stroke-width="10"/><g class="spin" style="--r:${rot.toFixed(1)}deg">${slices}</g><circle r="56" fill="#0c0711" stroke="#ffd84a" stroke-width="8"/><text text-anchor="middle" dominant-baseline="central" font-size="56">🐷</text></svg></div>
      <div class="radwin">${esc(names[k])} fängt an!</div></div>`;
    const ms = 8200;
    const timers = mount(el, ms, then);
    const spin = 5000, t0 = 350;
    timers.push(setTimeout(() => el.classList.add("go"), t0));
    // Ticken beim Ueberfahren jeder Grenze (Zeit aus der Abbremskurve)
    const ease = (t) => 1 - Math.pow(1 - t, 3.2);
    let last = 0;
    for (let s = 1; s <= 200; s++) { const a = ease(s / 200) * rot, c = Math.floor(a / seg); if (c !== last) { last = c; timers.push(setTimeout(() => Sound.tick(), t0 + s / 200 * spin)); } }
    timers.push(setTimeout(() => { el.classList.add("done"); Sound.ton(); confetti(220); fireworks(3); Caller.call("rad"); }, t0 + spin + 150));
  }
  return { confetti, burst, fireworks, rockets, rain, banner, shake, showtime, endShowtime, pigSVG, intro, replay, wheel, vid69Show, vidOnceShow };
})();

/** "m" | "w" aus dem Spielerprofil, ohne Angabe "m"; gemischte Teams "" (dann nur Videos ohne Kennung) */
function genderOf(pid) {
  const map = (typeof SETTINGS !== "undefined" && SETTINGS.player_gender) || {}, p = PLAYERS[pid];
  if (p && p.members) { const gs = [...new Set(p.members.map((m) => map[m.id] || guessGender((PLAYERS[m.id] || m).name)))]; return gs.length === 1 ? gs[0] : ""; }
  return map[pid] || guessGender(p && p.name); // nichts eingestellt: am Vornamen erkennen, sonst Mann
}
/** Frauennamen automatisch erkennen. Der Eintrag im Profil geht immer vor. */
const FEMALE_NAMES = new Set(("julia jasmin nadine hannah hanna laura vivien bianca aileen monika viola silvia sylvia michelle iris diana claudia julie ramona nathalie natalie " +
  "lena anna lea leah lisa sarah sara maria marie mia emma sophie sofia sophia lina luisa louisa clara klara nina tina kathrin katrin katharina " +
  "christina kristina christine sabine susanne stefanie stephanie melanie daniela andrea nicole jessica jennifer vanessa jacqueline janine jana " +
  "jenny sandra petra heike anja tanja kerstin birgit ute gabi gabriele manuela martina nadja natascha simone yvonne carina karina franziska " +
  "johanna helena elena alina celina selina leonie emily emilia amelie charlotte annika anika lara lilly lilli ella ida greta frieda paula marina " +
  "miriam svenja sina sonja verena vera ines eva elisabeth tamara alexandra angelina melissa denise saskia sabrina kim jule maike meike nele " +
  "carolin caroline corinna cindy doreen mandy peggy steffi conny bettina regina renate rita ingrid ilse doris marion kirsten silke anke antje " +
  "chiara giulia larissa jasmina yasmin aylin ayla sevda fatma elif lea-sophie").split(" "));
/** Maennernamen, die wie Frauennamen enden (Micha, Sascha, Luca ...) */
const MALE_A = new Set("micha sascha luca luka nikita mika jona elia joshua andrea noah ilja kolja mischa jascha aljoscha juda ezra".split(" "));
function guessGender(name) {
  const first = String(name || "").trim().split(/[\s-]+/)[0].toLowerCase();
  if (!first) return "m";
  if (FEMALE_NAMES.has(first)) return "w";
  if (MALE_A.has(first)) return "m";
  return /(a|ine|ette|elle)$/.test(first) ? "w" : "m";
}
/** Welche eigene Stimme einen Spieler ansagt: Gegengeschlecht, im Profil aenderbar ("" = Standardstimme) */
function voiceFor(p) {
  if (!elevenOn() || !p) return "";
  const map = SETTINGS.player_voice || {};
  let want = p.id != null && map[p.id];
  if (!want) {
    const g = p.members ? (() => { const gs = [...new Set(p.members.map((m) => genderOf(m.id)))]; return gs.length === 1 ? gs[0] : ""; })() : genderOf(p.id);
    if (!g) return "";
    want = g === "w" ? "m" : "w";
  }
  return (want === "w" ? SETTINGS.eleven_voice_female : SETTINGS.eleven_voice_male) || "";
}
/** Finish-Videos vom Dart-PC (Ordner finish-videos). Werden vorab geladen, damit sie sofort laufen. */
const FinishVid = (() => {
  const urls = {}, durs = {}; let names = [], loaded = 0;
  function load() {
    if (API.mode !== "server" || (typeof isPhone === "function" && isPhone()) || Date.now() - loaded < 5 * 60 * 1000) return;
    loaded = Date.now();
    fetch("/api/finish/videos").then((r) => r.json()).then((d) => {
      names = (d.videos || []).slice(0, 16);
      Object.keys(urls).filter((n) => !names.includes(n)).forEach((n) => { URL.revokeObjectURL(urls[n]); delete urls[n]; });
      names.filter((n) => !urls[n]).forEach((n) => fetch("/api/finish/video?n=" + encodeURIComponent(n)).then((r) => (r.ok ? r.blob() : Promise.reject()))
        .then((b) => { const u = URL.createObjectURL(b); urls[n] = u;
          const m = document.createElement("video"); m.preload = "metadata"; m.muted = true;
          m.onloadedmetadata = () => { if (isFinite(m.duration) && m.duration > 0) durs[u] = m.duration; m.removeAttribute("src"); }; m.src = u; }).catch(() => {}));
    }).catch(() => {});
  }
  /** Art am Dateinamen: "180…" = bei 180, "69…" = bei 69 (geworfen, Rest oder Finish),
   *  "elim…" = Elimination, wenn jemand einen anderen zurueck auf Start wirft, "match…" = Matchgewinn, alles andere = Finish.
   *  Ohne eigenes Match-Video laeuft beim Matchgewinn ein Finish-Video. Zufaellig, nicht zweimal dasselbe hintereinander. */
  const kindOf = (n) => (/^musik/i.test(n) ? "musik" : /^180/.test(n) ? "180" : /^69/.test(n) ? "69" : /^elim/i.test(n) ? "elim" : /^match/i.test(n) ? "match" : "finish");
  /** "..._m.mp4" nur fuer Gewinner, "..._w.mp4" nur fuer Gewinnerinnen, ohne Kennung fuer alle */
  const forOf = (n) => { const m = /_([mw])\.[a-z0-9]+$/i.exec(n); return m ? m[1].toLowerCase() : ""; };
  const fits = (n, g) => { const f = forOf(n); return !f || f === g; };
  const ready = (kind, g) => names.filter((n) => urls[n] && kindOf(n) === kind && fits(n, g));
  let last = "";
  function pick(kind, g = "") {
    // erst passend zum Geschlecht (oder ohne Kennung), beim Matchgewinn notfalls ein Finish-Video
    const own = (k) => { const r = ready(k, g); const t = r.filter((n) => forOf(n)); return t.length ? t : r; };
    let pool = own(kind);
    if (!pool.length && kind === "match") pool = own("finish");
    if (!pool.length) return "";
    // Online (02.12.2026): auf allen Boards dasselbe Video. Das Board, an dem es passiert, legt es im gemeinsamen
    // Spielstand fest (online.vid); die anderen spielen genau diese Datei, wenn sie sie haben.
    const seed = onlineVidSeed(), key = seed && seed + "|" + kind, G = seed && onlG(), sent = G && G.online.vid;
    if (sent && sent.k === key && urls[sent.n]) { last = sent.n; return urls[last]; }
    // Sonst selbst waehlen: online mit dem Zufall aus dem Spielstand (Spiel-ID + Zahl der Pfeile), damit es auch ohne
    // die Angabe meist dasselbe ist
    const pick1 = (pool.length > 1 ? pool.filter((n) => n !== last) : pool).sort();
    last = pick1[seed ? hashStr(key) % pick1.length : Math.floor(Math.random() * pick1.length)];
    if (G && onlineLastDartMine()) { G.online.vid = { k: key, n: last }; onlineQueue(); }
    return urls[last];
  }
  /** Laenge eines Clips in Sekunden (5 s, falls noch unbekannt) */
  const dur = (u) => durs[u] || 5.1;
  /** Finish-Musik (Datei "musik….mp4" im selben Ordner), bei allen gleich */
  const music = () => { const n = names.find((x) => kindOf(x) === "musik" && urls[x]); return n ? urls[n] : ""; };
  return { load, pick, dur, music, has: (kind, g = "") => ready(kind, g).length > 0 || (kind === "match" && ready("finish", g).length > 0) };
})();

const Sound = (() => {
  let ac = null;
  const ctx = () => { if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } } if (ac.state === "suspended") ac.resume(); return ac; };
  function tone(freq, start, dur, type = "sine", gain = .18) {
    const a = ctx(); if (!a || !SETTINGS.sound_enabled) return;
    const o = a.createOscillator(), g = a.createGain(); const t = a.currentTime + start;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .015); g.gain.exponentialRampToValueAtTime(.0008, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + .05);
  }
  const bell = (f, s, d = 1.2, g = .14) => { tone(f, s, d, "sine", g); tone(f * 2.01, s, d * .6, "sine", g * .35); tone(f * 3.02, s, d * .3, "triangle", g * .12); };
  /** Soundeffekte von ElevenLabs (vom Server einmal erzeugt). Fehlt die Datei, spielt der eingebaute Ersatzklang. */
  const sfxBuf = {}, sfxTry = {}, sfxLive = {};
  function sfxLoad(k) {
    if (sfxBuf[k] || API.mode !== "server" || Date.now() < (sfxTry[k] || 0)) return;
    sfxTry[k] = Date.now() + 10 * 60 * 1000;
    fetch("/api/sfx?k=" + k).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => { const a = ctx(); return a && a.decodeAudioData(b); })
      .then((d) => { if (d) sfxBuf[k] = d; }).catch(() => { /* Ersatzklang */ });
  }
  function sfx(k, vol, fallback) {
    const a = ctx(); if (!a || !SETTINGS.sound_enabled) return;
    if (!sfxBuf[k]) { sfxLoad(k); if (fallback) fallback(); return; }
    const n = a.createBufferSource(), g = a.createGain(); n.buffer = sfxBuf[k]; g.gain.value = vol;
    n.connect(g).connect(a.destination); n.start(); sfxLive[k] = g;
  }
  return {
    unlock: ctx,
    sfxLoad() { ["bust", "crowd"].forEach(sfxLoad); },
    /** Busted im Kino-Stil: Zeitlupen-Wusch, tiefer Schlag, dunkles Nachhallen */
    bustSting() { sfx("bust", .9, () => this.drone()); },
    /** Pfeile gezogen: Busted-Klang sanft ausblenden, damit der Naechste frei angesagt wird */
    bustFade() { const g = sfxLive.bust, a = ac; if (!g || !a) return; delete sfxLive.bust;
      g.gain.cancelScheduledValues(a.currentTime); g.gain.setValueAtTime(g.gain.value, a.currentTime); g.gain.linearRampToValueAtTime(0, a.currentTime + .6); },
    hit() { tone(1900, 0, .05, "square", .03); tone(320, 0, .09, "triangle", .1); },
    miss() { tone(140, 0, .12, "sine", .08); },
    /** Pfeil erkannt: ein satter Einschlag ins Sisal, danach ein kurzes "erkannt"-Pling.
     *  Ein Pling = Single, zwei = Doppel, drei = Triple. Miss nur ein dumpfes Plopp. */
    thud(d) {
      const a = ctx(); if (!a || !SETTINGS.sound_enabled) return;
      const t = a.currentTime;
      // Einschlag: kurzes gefiltertes Rauschen + tiefer Schlag mit fallender Tonhoehe
      const len = Math.floor(a.sampleRate * .08), buf = a.createBuffer(1, len, a.sampleRate), ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      const n = a.createBufferSource(), bp = a.createBiquadFilter(), ng = a.createGain();
      n.buffer = buf; bp.type = "bandpass"; bp.frequency.value = d.s === 0 ? 500 : 1100; bp.Q.value = 1.4; ng.gain.value = d.s === 0 ? .35 : .55;
      n.connect(bp).connect(ng).connect(a.destination); n.start(t);
      const o = a.createOscillator(), g = a.createGain();
      o.type = "sine"; o.frequency.setValueAtTime(d.s === 0 ? 120 : 190, t); o.frequency.exponentialRampToValueAtTime(55, t + .14);
      g.gain.setValueAtTime(.32, t); g.gain.exponentialRampToValueAtTime(.001, t + .18);
      o.connect(g).connect(a.destination); o.start(t); o.stop(t + .2);
      if (d.s === 0) return;
      const notes = d.s === 25 ? [1046, 1568] : d.m === 3 ? [1046, 1318, 1568] : d.m === 2 ? [1046, 1318] : [1175];
      notes.forEach((f, i) => { tone(f, .07 + i * .065, .28, "sine", .07); tone(f * 2, .07 + i * .065, .12, "sine", .015); });
    },
    ton() { [523, 659, 784].forEach((f, i) => bell(f, i * .09, .8)); },
    ton40() { [523, 659, 784, 1046].forEach((f, i) => bell(f, i * .09, 1)); },
    s180() {
      sfx("crowd", .55, null); // Jubel wie in der Halle, unter der Ansage
      [392, 523, 659, 784].forEach((f, i) => { tone(f, i * .13, .5, "sawtooth", .05); bell(f, i * .13, .8, .1); });
      [523, 659, 784, 1046].forEach((f) => { bell(f, .6, 2.2, .1); tone(f / 2, .6, 2, "triangle", .05); });
    },
    bull() { bell(1318, 0, 1.4, .16); bell(1975, .08, 1, .08); },
    bust() { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
      o.type = "sawtooth"; o.frequency.setValueAtTime(260, t); o.frequency.exponentialRampToValueAtTime(70, t + .6);
      g.gain.setValueAtTime(.12, t); g.gain.exponentialRampToValueAtTime(.001, t + .7); o.connect(g).connect(a.destination); o.start(t); o.stop(t + .75); },
    checkout() { [784, 988, 1175, 1568, 1976].forEach((f, i) => bell(f, i * .07, 1.6, .11)); },
    badge(isNew) { [1046, 1318, 1568, 2093].slice(0, isNew ? 4 : 2).forEach((f, i) => bell(f, i * .11, 1.3, .1)); },
    drum(sec = 2) { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; for (let t = 0; t < sec; t += .055) { const v = .03 + .09 * (t / sec); tone(110 + Math.random() * 30, t, .07, "triangle", v); tone(1800 + Math.random() * 600, t, .02, "square", v * .12); } tone(80, sec, .6, "sine", .25); bell(784, sec, 1.2, .12); },
    heart() { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; [[0, .16], [.26, .11]].forEach(([st, gn]) => { const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + st; o.type = "sine"; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(42, t + .16); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gn, t + .012); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.connect(g).connect(a.destination); o.start(t); o.stop(t + .25); }); },
    oink() { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; [0, .32].forEach((st) => { const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + st; o.type = "sawtooth"; o.frequency.setValueAtTime(260, t); o.frequency.linearRampToValueAtTime(420, t + .08); o.frequency.linearRampToValueAtTime(190, t + .22); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.09, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .25); o.connect(g).connect(a.destination); o.start(t); o.stop(t + .3); }); },
    /** Tiefer Knall fuers Finish */
    boom() {
      const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; const t = a.currentTime;
      const o = a.createOscillator(), g = a.createGain(); o.type = "sine"; o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(38, t + .55);
      g.gain.setValueAtTime(.55, t); g.gain.exponentialRampToValueAtTime(.001, t + .8); o.connect(g).connect(a.destination); o.start(t); o.stop(t + .85);
      const len = Math.floor(a.sampleRate * .35), buf = a.createBuffer(1, len, a.sampleRate), ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
      const n = a.createBufferSource(), lp = a.createBiquadFilter(), ng = a.createGain(); n.buffer = buf; lp.type = "lowpass"; lp.frequency.value = 900; ng.gain.value = .45;
      n.connect(lp).connect(ng).connect(a.destination); n.start(t);
    },
    pop() { tone(90 + Math.random() * 40, 0, .25, "sine", .12); tone(2400, 0, .04, "square", .015); },
    /** Rakete steigt auf: kurzes Pfeifen nach oben */
    whoosh() { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
      o.type = "sine"; o.frequency.setValueAtTime(700, t); o.frequency.exponentialRampToValueAtTime(2600, t + .55);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.025, t + .05); g.gain.exponentialRampToValueAtTime(.001, t + .6); o.connect(g).connect(a.destination); o.start(t); o.stop(t + .65); },
    /** Busted im Filmstil: dumpfer Schlag, dann ein tiefer, langsam absinkender Ton */
    drone() { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; const t = a.currentTime;
      tone(62, 0, .5, "sine", .34);
      [[110, .1], [164.8, .06], [55, .12]].forEach(([f, gn]) => { const o = a.createOscillator(), g = a.createGain(); o.type = "triangle";
        o.frequency.setValueAtTime(f, t + .15); o.frequency.exponentialRampToValueAtTime(f * .84, t + 2.6);
        g.gain.setValueAtTime(0, t + .15); g.gain.linearRampToValueAtTime(gn, t + .45); g.gain.exponentialRampToValueAtTime(.001, t + 2.7);
        o.connect(g).connect(a.destination); o.start(t + .15); o.stop(t + 2.8); }); },
    /** Stempel knallt aufs Bild */
    tick() { tone(1900, 0, .03, "square", .05); tone(950, 0, .05, "triangle", .06); },
    clink() { [[2637, 0], [3136, .07], [2093, .2], [2637, .26]].forEach(([f, s]) => bell(f, s, .5, .07)); },
    stamp() { const a = ctx(); if (!a || !SETTINGS.sound_enabled) return; const t = a.currentTime;
      const len = Math.floor(a.sampleRate * .12), buf = a.createBuffer(1, len, a.sampleRate), ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
      const n = a.createBufferSource(), lp = a.createBiquadFilter(), ng = a.createGain(); n.buffer = buf; lp.type = "lowpass"; lp.frequency.value = 600; ng.gain.value = .6;
      n.connect(lp).connect(ng).connect(a.destination); n.start(t); tone(70, 0, .25, "sine", .3); },
    fanfare() { [[523, 0], [523, .16], [523, .32], [698, .48], [880, .8], [1046, 1.12]].forEach(([f, s]) => { bell(f, s, 1.1, .12); tone(f, s, .3, "sawtooth", .03); }); },
  };
})();

// ------------------------------------------------------------ Ansager (natuerliche Microsoft-Stimmen aus Edge)
/** Was der Ansager sagt. Florian (mehrsprachig) raet bei jedem Satz selbst, welche Sprache das ist.
 *  Kurze deutsche Brocken ("Sechzig", "du beginnst") liest er dann englisch oder franzoesisch vor.
 *  Darum: Deutsches immer als ganzer, eindeutig deutscher Satz ("Sechzig Punkte."),
 *  englische Dart-Begriffe ("Game shot", "Busted", "One hundred and eighty") als eigener englischer Satz.
 *  a.who = Name (Spitzname), a.team = Team (ihr/die beiden), a.n = Zahl. */
const sayDe = (t, rate) => ({ t, lang: "de", rate }), sayEn = (t, rate) => ({ t, lang: "en", rate });
/** Satz mit Name plus Ersatz ohne Name: fehlt die Datei (Name nicht vorbereitet), kommt der Ersatz. */
const sayDeN = (t, alt, rate) => ({ t, lang: "de", rate, alt });
/** Bei eigener Stimme (ElevenLabs) nur einmal erzeugt: haeufige Vornamen und Spitznamen, je 4 Saetze.
 *  Andere Namen bekommen den Satz ohne Namen. */
/** Namen, die die eigene Stimme vorab bekommt (dazu alle angelegten Spieler). */
const NAME_POOL = [];
const NAME_KEYS = ["turn", "game_on", "leg", "match"];
const elevenOn = () => typeof SETTINGS !== "undefined" && SETTINGS.voice_engine === "elevenlabs";
/** Stimmung je Ansage: Sprueche frech, 180/Game shot/Busted & Co. aufgeregt, der Rest ruhig */
const STYLE_FRECH = ["zero", "ones", "low", "hart", "bust1", "bust2", "bust3", "sau", "x_halved", "s69"];
const STYLE_ELAN = ["s180", "s180x", "ton", "busted", "leg", "match", "game_on", "pb", "badge", "koenig", "vernichter", "pokal", "onfire", "onfire_more", "schnaps", "schnaps_rest", "x_win", "x_shanghai", "x_killer", "bed", "revanche", "x_check"];
function callStyle(key, a = {}) {
  if (key === "s180") return "stadion"; // wie im Stadion
  if (key === "x_elim_spruch") return "asozial"; // Elimination-Sprueche: frech und asozial, richtig gehaessig
  if (STYLE_FRECH.includes(key)) return "frech";
  if (STYLE_ELAN.includes(key)) return "elan";
  if (key === "score" && a.n >= 100) return "elan";
  return "normal";
}
/** "X, du bist dran und fängst an." als eigener Satz, damit er in game_on, next_leg und revanche derselbe ist */
const startLine = (a) => sayDeN(`${a.who}, ${a.team ? "ihr seid dran und fangt an" : "du bist dran und fängst an"}.`, a.team ? "Ihr seid dran und fangt an." : "Du bist dran und fängst an.");
const bigFirst = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** Sprueche fuer schlechte Runden. Es kommt zufaellig einer, nie zweimal derselbe hintereinander. */
const SPRUECHE = {
  zero: ["Null Punkte. Die Scheibe hat sich gerade sehr sicher gefühlt.", "Kein einziger Punkt. Hast du auf die Wand gezielt?", "Null! Selbst die Sau hätte mehr getroffen.",
    "Null Punkte. Das Board hat dich nicht mal bemerkt.", "Kein Punkt. Brille vergessen?", "Null! Die Tapete bedankt sich.", "Kein Punkt. War das Absicht oder Kunst?",
    "Null Punkte. Vielleicht doch lieber Kegeln?"],
  ones: ["Drei Einsen. Treffsicher daneben.", "Drei Einsen! Die Zwanzig ist gleich nebenan, nur so als Tipp.", "Eins, eins, eins. Das ist ja fast schon ein Muster.", "Drei Punkte. Immerhin konsequent."],
  low: ["Mit so einer Runde gewinnt man keinen Blumentopf.", "Das zählt bestimmt als Aufwärmrunde.", "Hauptsache, die Pfeile stecken.", "Das schaffe ich mit verbundenen Augen auch."],
};
/** Elimination: wer zurueck auf Start muss, bekommt einen Spruch.
 *  {Opfer} = wer zurueck muss, {Täter} = wer geworfen hat, {Start} = 301 oder 501, {der} = der/die (nach Profil).
 *  Gemischt und ohne Wiederholung wie alle Sprueche. Eigene Stimme: jeder Satz wird erst erzeugt, wenn er wirklich
 *  faellt (mit den echten Namen), nicht vorab fuer alle Kombinationen: spart Credits. */
SPRUECHE.elim = [
  "{Opfer}, setz dich hin und trink ein Weizenbier, du hast eh noch Zeit.",
  "{Opfer}, das war kein Pech, das war eine Hinrichtung.",
  "{Täter} hat {Opfer} gerade eiskalt aus dem Leg geschossen. Ruhe in Frieden.",
  "{Opfer}, du kannst die Punkte gleich nochmal werfen. Viel Spaß, du Sau.",
  "Ganz von vorne, {Opfer}. Wie dein Liebesleben.",
  "{Opfer}, du warst so nah dran. Jetzt bist du so weit weg.",
  "Elimination! {Opfer}, geh schon mal Bier holen, du hast eh Zeit.",
  "{Täter} hat {Opfer} so hart resettet, da hat sogar das Board gezuckt.",
  "{Opfer}, deine Punkte sind weg. Deine Würde schon länger.",
  "Und tschüss, {Opfer}! Zurück in die Kreisliga.",
  "{Täter} kennt keine Gnade. {Opfer} kennt jetzt die {Start} wieder.",
  "{Opfer}, du hast die Punkte nur für {Täter} warmgehalten.",
  "{Opfer}, du wirst gerade öffentlich gedemütigt. Live und in Farbe.",
  "Abgeschossen wie ein Moorhuhn. {Opfer}, schön war's.",
  "{Opfer}, ab jetzt bist du offiziell nur noch Deko.",
  "{Täter} schickt {Opfer} zurück an die Linie. Mit Anlauf.",
  "{Opfer}, so schnell kann ein Abend kippen. Prost.",
  "{Täter} hat {Opfer} weggeräumt wie leeres Leergut.",
  "{Opfer}, alles auf Anfang. Das Leben ist kein Ponyhof, das Board auch nicht.",
  "Oink, oink, {Opfer}! Zurück in den Saustall.",
  "Heul leise, {Opfer}.",
  "Oh, ärgerst du dich jetzt etwa, {Opfer}?",
  "Oh, wie blöd für dich, {Opfer}.",
  "Ups. Das war wohl nix, {Opfer}.",
  "Ach komm, {Opfer}, nicht weinen.",
  "Na, {Opfer}, tut's weh?",
  "Schade, Schokolade, {Opfer}.",
  "Tja, {Opfer}. Pech gehabt.",
  "Och, {der} arme {Opfer}.",
  "Bitte lächeln, {Opfer}. Du bist wieder auf {Start}.",
  "Mimimi, {Opfer}.",
  "{Opfer}, kein Grund zur Panik. Doch, eigentlich schon.",
  // Fussball, bewusst allgemein
  "{Opfer}, beim Fußball hättest du jetzt wenigstens zehn Leute, die dir die Schuld abnehmen.",
  "{Opfer}, beim Fußball kann man sich wenigstens fallen lassen und auf einen Elfmeter hoffen.",
  "{Opfer}, du bist der Grund, warum es Auswechselspieler gibt."];
/** 50 weitere freche Sprueche: gelten fuer Null, drei Einsen und Runden unter 15. */
const BELEIDIGUNGEN = [
  "Das war keine Runde, das war ein Spendenaufruf an die Gegner.",
  "Wow. Die Pfeile haben sich gerade beim Hersteller beschwert.",
  "Selbst ein Blinder mit Schluckauf trifft da mehr.",
  "Die Scheibe hat kurz gelacht. Ich hab's genau gehört.",
  "Wenn Wegschauen ein Sport wäre, wärst du jetzt Weltmeister.",
  "Das sah aus wie Darts, war aber nur Wurfgymnastik.",
  "Mutig, so wenig Punkte vor Publikum.",
  "Hast du heute schon mal ein Dartboard gesehen? Das Runde da vorne.",
  "Ich hab schon Tauben gesehen, die besser zielen.",
  "Glückwunsch, du hast die Wand erfolgreich verfehlt. Immerhin.",
  "Das war so schlecht, die Kameras wollten kurz wegschauen.",
  "Deine Pfeile fliegen wie ein Einkaufswagen mit kaputtem Rad.",
  "Mach ruhig weiter so, die anderen freuen sich riesig.",
  "Das nennt man dann wohl kreatives Werfen.",
  "Ein Glück, dass Punkte nicht weh tun. Deine schon gar nicht.",
  "Da war mehr Zufall als Absicht. Und der Zufall war auch schlecht.",
  "Respekt. So konsequent daneben muss man erst mal sein.",
  "Selbst die Sau des Abends schämt sich gerade für dich.",
  "Wirf doch mal mit der anderen Hand. Schlimmer wird es nicht.",
  "Das war ein Wurf zum Vergessen. Bitte sofort vergessen.",
  "Ich glaube, die Zwanzig hat dich blockiert.",
  "Deine Pfeile haben heute wohl frei.",
  "Wenn das Training war, dann bitte mehr Training.",
  "Da hat der Hefeweizen mitgeworfen, oder?",
  "So viel Leerlauf hat nicht mal ein Rasenmäher im Winter.",
  "Das Board ruft gleich die Polizei wegen Belästigung.",
  "Keine Sorge, irgendwann triffst du auch mal was. Vielleicht.",
  "Das war ja fast schon Kunst. Moderne Kunst. Die keiner versteht.",
  "Hast du die Pfeile vorher geölt? Die rutschen dir ja überall hin.",
  "Ich würde ja klatschen, aber wofür?",
  "Vielleicht hilft es, die Augen aufzumachen.",
  "Das war der schwächste Moment des Abends. Bis jetzt.",
  "Deine Gegner sagen danke und lassen schön grüßen.",
  "So wirft man, wenn man heimlich verlieren will.",
  "Selbst der Kühlschrank hätte da mehr Punkte geholt.",
  "Die Linie ist da vorne. Das Board auch. Nur so zur Info.",
  "Gut, dass hier keiner zuschaut. Ach nee, doch, alle.",
  "Das war wohl ein Aufwärmwurf. Für nächste Woche.",
  "Du spielst Darts wie andere Leute Lotto.",
  "Ich hab mal nachgerechnet: Das war richtig schlecht.",
  "Bitte nicht nachmachen. Das war ein Profi im Verlieren.",
  "Da wackelt nicht der Pfeil, da wackelt die ganze Hoffnung.",
  "Für so eine Runde gibt es nicht mal einen Trostpreis.",
  "Wenn du so weiter machst, wird der Feierabend sehr lang.",
  "Na, heute mal Topfschlagen statt Darts?",
  "Die Doppel lachen, die Triple weinen, und du wirfst daneben.",
  "Die Pfeile kommen gleich mit einer Beschwerde zurück.",
  "So ein Wurf, und die Pommes werden auch noch kalt.",
  "Das war so wenig, das zählt kaum als Anwesenheit.",
  "Nächste Runde wird besser. Schlechter geht ja auch kaum."];
["zero", "ones", "low"].forEach((k) => { SPRUECHE[k] = SPRUECHE[k].concat(BELEIDIGUNGEN); });
/** Harte Sprueche fuer Runden unter 25 Punkten, nur fuer bestimmte Spieler.
 *  Wer und welche Sprueche steht in lokal.json auf dem Dart-PC (hart_spieler, hart_sprueche), nicht im Repository.
 *  Ohne eigene Sprueche gelten diese allgemeinen. */
const HART_ALLGEMEIN = [
  "Das war keine Runde, das war ein Hilfeschrei.",
  "Die Pfeile wollten offenbar nicht mit dir gesehen werden.",
  "Respekt, so wenig Punkte muss man sich erst mal trauen.",
  "Das war so schwach, sogar die Sau schaut weg.",
  "Wenn das dein Ernst war, möchte ich deinen Spaß lieber nicht sehen.",
];
const LOW_UNTER = 15; // freche Sprueche fuer Runden unter 15 Punkten
const HART_UNTER = 15; // erst unter 15 Punkten (vorher 25)
const isHart = (p) => { const hs = (SETTINGS.hart_spieler || []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  return !!p && hs.length > 0 && (p.members || [p]).some((m) => hs.includes(((PLAYERS[m.id] || {}).name || m.name || "").trim().toLowerCase())); };
// eigene Sprueche aus lokal.json, sonst die allgemeinen
Object.defineProperty(SPRUECHE, "hart", { enumerable: true, get() {
  const l = (typeof SETTINGS !== "undefined" && SETTINGS.hart_sprueche || []).filter((x) => typeof x === "string" && x.trim());
  return l.length ? l : HART_ALLGEMEIN; } });
/** Ab dem zweiten Busted in Folge (eigene Runden) kommt nach "Busted!" ein Spruch. */
SPRUECHE.bust2 = ["Vielleicht schaffst du es ja nächste Runde.",
  "Wenn du nicht fertig werden willst, sag es einfach.",
  "Schon wieder drüber. Rechnen ist auch eine Sportart.",
  "Kleiner Tipp: Man muss nicht alles auf einmal wegwerfen.",
  "Du weißt schon, dass man genau auf null kommen muss?",
  "Langsam glaube ich, du willst gar nicht gewinnen.",
  "Die anderen bedanken sich für die Extrarunde.",
  "Zu viel ist auch daneben.",
  "Weniger ist manchmal mehr. Heute sogar immer.",
  "Das Ziel ist null, nicht minus irgendwas.",
  "Schon wieder überworfen. Du hast echt Ausdauer.",
  "So wird das nichts mit dem Feierabend.",
  "Vielleicht doch mal den Taschenrechner fragen?",
  "Hier gibt es keine Punkte für Übermut.",
  "Ganz knapp. Also knapp vorbei an der Vernunft.",
  "Noch eine Runde, die keiner sehen wollte.",
  "Mit Gewalt geht es auch nicht.",
  "Ruhig bleiben, tief durchatmen und diesmal weniger."];
/** Busted in Stufen: je oefter jemand hintereinander ueberwirft, desto fieser.
 *  Erstes Mal bust1, zweites Mal bust2 (oben), ab dem dritten Mal bust3. */
SPRUECHE.bust1 = ["Drüber! Rechnen war wohl nicht dein Lieblingsfach.",
  "Überworfen. Mathe sechs, setzen.",
  "Zu viel des Guten. Und des Schlechten auch.",
  "Die Punkte darfst du gleich wieder abgeben.",
  "Glückwunsch, du hast die Null verfehlt. Von oben.",
  "Drüber geworfen. Die Gier frisst Hirn.",
  "Das war wohl ein bisschen zu ehrgeizig.",
  "Überworfen! Erst denken, dann werfen.",
  "Schön geworfen, nur leider völlig falsch gerechnet.",
  "Die ganze Runde für die Katz. Peinlich.",
  "Da wollte wohl jemand zu schnell nach Hause.",
  "Überworfen. Die Rechnung geht auf deine Kappe."];
SPRUECHE.bust3 = ["Schon wieder! Ich glaube, du wohnst jetzt hier.",
  "Schon wieder drüber. Selbst die Sau schämt sich für dich.",
  "Hör auf zu werfen und fang endlich an zu rechnen.",
  "Du bist offiziell das Problem des Abends.",
  "Noch einmal, und wir schicken dich zum Kegeln.",
  "Das ist kein Pech mehr, das ist Talent.",
  "Die anderen sind schon eingeschlafen. Danke dafür.",
  "Jemand sollte dir sofort die Pfeile wegnehmen.",
  "Wir rufen dir schon mal ein Taxi. Gewinnen wirst du heute nicht mehr.",
  "Überworfen. Wieder. Ich habe aufgehört mitzuzählen.",
  "So viel Unvermögen auf einem Haufen sieht man selten.",
  "Selbst dein Hefeweizen hätte das besser hinbekommen."];
/** Nach "One hundred and eighty!" */
SPRUECHE.s180x = ["Was für eine Granate!",
  "Das Maximum! Mehr geht nicht!",
  "Dreimal die dreifache Zwanzig! Wahnsinn!",
  "Da steht die ganze Kneipe Kopf!",
  "Unglaublich! Das gibt eine Runde aufs Haus!",
  "Perfekt geworfen! Hier brennt die Luft!",
  "Jetzt wird es laut in der Dartrunde!",
  "Ganz großes Kino!",
  "Das war die Höchststrafe!",
  "Alle drei in der Kiste! Der Wahnsinn!"];
/** Nach einer Runde mit 100 bis 179 Punkten */
SPRUECHE.ton = ["Starke Runde!",
  "So sieht das aus!",
  "Da ist die Tonne!",
  "Sauber geworfen!",
  "Jetzt geht es los!",
  "Das kann sich sehen lassen!",
  "Hier wird nicht lange gefackelt!",
  "Ordentlich abgeräumt!",
  "Mit Ansage!",
  "Das tut den anderen richtig weh!"];
/** Wie oft hat dieser Spieler zuletzt hintereinander ueberworfen (die aktuelle Runde mitgezaehlt)? */
function bustStreak(info, after) {
  let n = 0; const ts = (after && after.turns) || [];
  for (let i = ts.length - 1; i >= 0; i--) { const t = ts[i]; if (t.pi !== info.pi || !t.complete) continue; if (!t.bust) break; n++; }
  return n;
}
const _spruchLast = {};
/** Schon gehoerte Sprueche (Text), damit sich keiner wiederholt, bis alle einer Art durch sind.
 *  Bleibt im Browser des TV gespeichert, auch ueber Neustart und mehrere Abende. */
const SPRUCH_KEY = "dartrunde.sprueche.gehoert";
let _spruchHeard = null;
function spruchHeard() {
  if (!_spruchHeard) { try { _spruchHeard = new Set(JSON.parse(localStorage.getItem(SPRUCH_KEY) || "[]")); } catch (e) { _spruchHeard = new Set(); } }
  return _spruchHeard;
}
function spruchSave() { try { localStorage.setItem(SPRUCH_KEY, JSON.stringify([...spruchHeard()].slice(-400))); } catch (e) { /* egal */ } }
/** Zufallszahl 0 .. n-1 (crypto, sonst Math.random) */
function zufall(n) {
  try { const u = new Uint32Array(1); crypto.getRandomValues(u); return u[0] % n; } catch (e) { return Math.floor(Math.random() * n); }
}
/** Gemischte Reihenfolge je Art.
 *  Jede Art bekommt eine frisch gemischte Liste, die einmal ganz durchlaeuft; danach wird neu gemischt.
 *  Gespeichert im Browser des TV (wie die gehoerten Sprueche), damit es ueber Neustarts weiterlaeuft. */
const SPRUCH_REIHE_KEY = "dartrunde.sprueche.reihe";
let _spruchReihe = null;
function spruchReihe() {
  if (!_spruchReihe) { try { _spruchReihe = JSON.parse(localStorage.getItem(SPRUCH_REIHE_KEY) || "{}") || {}; } catch (e) { _spruchReihe = {}; } }
  return _spruchReihe;
}
function mischen(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = zufall(i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }
/** Index des naechsten Spruchs: gemischt, keiner doppelt, bis alle dieser Art dran waren */
function spruch(kind) {
  const list = SPRUECHE[kind], n = list.length, heard = spruchHeard(), reihe = spruchReihe();
  if (!n) return 0;
  // noch offene Sprueche dieser Runde (schon bei einer anderen Art gehoerte fallen raus, die 50 gemeinsamen zaehlen nur einmal)
  let bag = (Array.isArray(reihe[kind]) ? reihe[kind] : []).filter((t) => list.includes(t) && !heard.has(t));
  if (!bag.length) bag = list.filter((t) => !heard.has(t));   // erste Runde nach dem Update: erst die noch nie gehoerten
  if (!bag.length) { // alle dieser Art gehoert: neu mischen, nur nicht mit dem zuletzt gehoerten anfangen
    list.forEach((t) => heard.delete(t));
    bag = list.slice();
  }
  if (reihe[kind] === undefined || !reihe[kind].length || bag.length !== reihe[kind].length) {
    mischen(bag);
    const last = _spruchLast[kind] != null ? list[_spruchLast[kind]] : null;
    if (bag.length > 1 && bag[0] === last) [bag[0], bag[1]] = [bag[1], bag[0]];
  }
  const t = bag.shift(), i = list.indexOf(t);
  reihe[kind] = bag; heard.add(t); spruchSave();
  try { localStorage.setItem(SPRUCH_REIHE_KEY, JSON.stringify(reihe)); } catch (e) { /* egal */ }
  _spruchLast[kind] = i; return i;
}
// "Leg" liest Florian in deutschen Saetzen komisch vor, "Läg" klingt richtig. Nur gesprochen, angezeigt wird weiter "Leg".
const LEG_SAY = "Läg";
/** Namen, die Florian sonst falsch (z. B. franzoesisch) ausspricht: so geschrieben klingen sie normal deutsch.
 *  "Andre"/"André" -> "Andree", klingt deutsch. Nur fuer die Ansage, angezeigt wird der echte Name. */
const SAY_NAMES = [];
const sayName = (n) => SAY_NAMES.reduce((t, [re, to]) => t.replace(re, to), String(n || ""));
const CALLS = {
  game_on: (a) => [sayEn("Game on!"), startLine(a)],
  score: (a) => [sayDe(a.n === 1 ? "Ein Punkt." : `${bigFirst(deNum(a.n))} Punkte.`)],
  zero: (a) => [sayDe(SPRUECHE.zero[a.i ?? spruch("zero")])],
  ones: (a) => [sayDe(SPRUECHE.ones[a.i ?? spruch("ones")])],
  low: (a) => [sayDe(a.n === 1 ? "Ein Punkt." : `${bigFirst(deNum(a.n))} Punkte.`), sayDe(SPRUECHE.low[a.i ?? spruch("low")])],
  hart: (a) => [sayDe(a.n === 0 ? "Null Punkte." : a.n === 1 ? "Ein Punkt." : `${bigFirst(deNum(a.n))} Punkte.`), sayDe(SPRUECHE.hart[a.i ?? spruch("hart")])],
  s180: () => [sayEn(elevenOn() ? "One hundred... and eighty!" : "One hundred and eighty!", 0.85)],
  bed: () => [sayDe("Sechsundzwanzig Punkte."), sayEn("Bed and breakfast!")],
  busted: () => [sayEn("Busted!", 0.85)],
  bust1: (a) => [sayDe(SPRUECHE.bust1[a.i ?? spruch("bust1")])],
  bust3: (a) => [sayDe(SPRUECHE.bust3[a.i ?? spruch("bust3")])],
  s180x: (a) => [sayDe(SPRUECHE.s180x[a.i ?? spruch("s180x")])],
  ton: (a) => [sayDe(SPRUECHE.ton[a.i ?? spruch("ton")])],
  bust2: (a) => [sayDe(SPRUECHE.bust2[a.i ?? spruch("bust2")])], // langsamer und deutlich, damit es ueber dem Brummen gut zu hoeren ist
  // zwei Saetze: so gibt es pro Spieler nur einen Satz und die Zahlen nur einmal fuer alle (weniger Dateien)
  // "Jetzt ist X dran." statt "X, du bist dran.": beginnt der kurze Satz mit dem Namen, haelt Florian ihn oft
  // fuer franzoesisch/spanisch (Test 18.11.2026 mit Spracherkennung). So erkennt er ihn sicher als deutsch.
  need: (a) => [CALLS.turn(a)[0], sayDe(`Noch ${deNum(a.n)}.`)],
  turn: (a) => [sayDeN(`Jetzt ${a.team ? "sind" : "ist"} ${a.who} dran.`, a.team ? "Ihr seid dran." : "Der Nächste ist dran.")],
  leg: (a) => [sayEn("Game shot, and the leg!"), sayDeN(`${a.who} ${a.team ? "holen" : "holt"} sich das ${LEG_SAY}!`, `Das ${LEG_SAY} ist entschieden!`)],
  match: (a) => [sayEn("Game shot, and the match!"), sayDeN(`${a.who} ${a.team ? "gewinnen" : "gewinnt"} das Spiel!`, "Das Spiel ist entschieden!")],
  // Bei eigener Stimme in zwei Saetzen: der Satz mit Namen ist derselbe wie bei game_on (eine Datei pro Name)
  next_leg: (a) => elevenOn() ? [sayDe(`Neues ${LEG_SAY}, neues Glück!`), startLine(a)] : [sayDe(`Neues ${LEG_SAY}, neues Glück! ${a.who}, ${a.team ? "ihr seid dran und fangt an" : "du bist dran und fängst an"}.`)],
  revanche: (a) => elevenOn() ? [sayDe("Revanche!"), startLine(a)] : [sayDe(`Revanche! ${a.who}, ${a.team ? "ihr seid dran und fangt an" : "du bist dran und fängst an"}.`)],
  resume: (a) => elevenOn() ? [sayDe("Weiter geht's!"), CALLS.turn(a)[0]] : [sayDe(`Weiter geht's, ${a.who} ${a.team ? "sind" : "ist"} dran.`)],
  pb: (a) => [sayDeN(a.team ? `${a.who}, das war ein neuer persönlicher Rekord für euch!` : `${a.who}, das war ein neuer persönlicher Rekord!`, "Das war ein neuer persönlicher Rekord!")],
  badge: (a) => [sayDeN(`Neues Abzeichen für ${a.who}!`, "Neues Abzeichen!")],
  pokal: (a) => [sayDeN(`Das Goldene Schweinchen geht an ${a.who}!`, "Das Goldene Schweinchen ist vergeben!")],
  pokal_vorne: (a) => [sayDeN(`Vorne im Quartal liegt ${a.who}!`, "Neue Führung im Quartal!")],
  koenig: (a) => [sayDeN(`König des Abends ist ${a.who}!`, "Hier kommt der König des Abends!")],
  vernichter: (a) => [sayDeN(`Der Vernichter des Abends ist ${a.who}! Niemand war sicher.`, "Hier kommt der Vernichter des Abends! Niemand war sicher.")],
  sau: (a) => [sayDeN(`Die Sau des Abends ist ${a.who}! Oink!`, "Hier kommt die Sau des Abends! Oink!")],
  feierabend: () => [sayDe("Feierabend! Gute Nacht, Dartrunde!")],
  onfire: (a) => [sayEn("On fire!"), sayDeN(`${a.who} ${a.team ? "sind" : "ist"} heiß gelaufen! Dreimal in Folge hundert oder mehr.`, "Heiß gelaufen! Dreimal in Folge hundert oder mehr.")],
  onfire_more: (a) => [sayDe(`Schon ${deNum(a.n)}mal in Folge hundert oder mehr!`)],
  schnaps: () => [sayDe("Schnapszahl!")],
  schnaps_rest: () => [sayDe("Schnapszahl!")],
  s69: () => [sayDe("Neunundsechzig! Trink den Saft einer Jungfrau!")], // bei 69 geworfen oder 69 Rest
  rad: () => [sayDe("Das Glücksrad hat entschieden!")],
  // Spiele & Training
  x_target: (a) => [sayDe(`Ziel: ${a.t}.`)],
  x_hits: (a) => [sayDe(a.n === 0 ? "Kein Treffer." : a.n === 1 ? "Ein Treffer." : a.n === 3 ? "Drei Treffer!" : `${bigFirst(deNum(a.n))} Treffer.`)],
  x_rest: (a) => [sayDe(`Noch ${deNum(a.n)}.`)],
  x_win: (a) => [CALLS.match(a)[1]],
  x_train_end: () => [sayDe("Training beendet. Gut geworfen!")],
  x_shanghai: () => [sayEn("Shanghai!")],
  x_halved: () => [sayDe("Halbiert! Das tut weh.")],
  x_killer: (a) => [sayDeN(`${a.who} ist jetzt Killer!`, "Neuer Killer!")],
  x_out: (a) => [sayDeN(`${a.who} ist raus!`, "Raus!")],
  x_check: () => [sayDe("Geschafft! Sauber gecheckt.")],
  x_nocheck: () => [sayDe("Leider nicht geschafft.")],
  x_elim: (a) => [sayDeN(`${a.who} muss zurück auf ${deNum(a.n || 501)}!`, "Zurück auf Start!")],
  // "Du kannst Tobi eliminieren!" + "Zweiunddreißig Punkte." (dieselbe Datei wie bei der Punkte-Ansage)
  // Elimination-Spruch: p = wer zurueck muss, t = Name des Werfers, n = Start (301/501)
  x_elim_spruch: (a) => {
    const tpl = SPRUECHE.elim[a.i ?? spruch("elim")], w = a.p && a.p.id != null && genderOf(a.p.id) === "w";
    const txt = tpl.replace(/\{Opfer\}/g, a.who || "du").replace(/\{Täter\}/g, a.t || "Der Werfer").replace(/\{Start\}/g, deNum(a.n || 501)).replace(/\{der\}/g, w ? "die" : "der");
    return [sayDeN(txt, "Zurück auf Start!")];
  },
  x_elimkann: (a) => [sayDeN(`Du kannst ${a.who} eliminieren!`, "Du kannst jemanden eliminieren!"), ...(a.n > 0 ? CALLS.score(a) : [])],
};
/** Zahl als deutsches Wort (0 bis 999), wie man es sagt: "hundertvierzig", nicht "einhundertvierzig". */
function deNum(n) {
  const E = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
  const Z = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];
  const two = (x) => x < 20 ? E[x] : (x % 10 ? (x % 10 === 1 ? "ein" : E[x % 10]) + "und" : "") + Z[Math.floor(x / 10)];
  if (!(n >= 0 && n < 1000)) return String(n);
  if (n < 100) return two(n);
  const h = Math.floor(n / 100), r = n % 100;
  return (h === 1 ? "hundert" : E[h] + "hundert") + (r ? two(r) : "");
}
/** Alle Ansagen einmal zum Durchhoeren (Optionen) */
const CALL_DEMO = [["game_on"], ["score", 45], ["score", 60], ["score", 1], ["zero"], ["ones"], ["low", 7], ["score", 140], ["s180"], ["bed"], ["busted"], ["turn"], ["need", 32],
  ["leg"], ["next_leg"], ["match"], ["revanche"], ["resume"], ["pb"], ["badge"], ["koenig"], ["vernichter"], ["sau"], ["pokal_vorne"], ["pokal"], ["feierabend"], ["onfire"], ["onfire_more", 4], ["schnaps", 77], ["schnaps_rest", 333], ["rad"],
  ["x_target", 0, "Triple zwanzig"], ["x_hits", 2], ["x_rest", 121], ["x_check"], ["x_nocheck"], ["x_shanghai"], ["x_halved"], ["x_killer"], ["x_out"], ["x_elim", 501], ["x_elim_spruch", 501, "Kevin"], ["x_elimkann", 32], ["x_win"], ["x_train_end"]];
// Ansager: IMMER Florian. Nie auf eine andere Stimme ausweichen,
// auch nicht ohne Internet oder fuer Englisches: lieber eine Ansage auslassen.
const CALLER_VOICE = /Florian/i;
const Caller = {
  voices() { try { return speechSynthesis.getVoices(); } catch (e) { return []; } },
  /** Florian-Stimmen, beste zuerst (Mehrsprachig > Natuerlich) */
  germanVoices() {
    const score = (v) => (/Multilingual/i.test(v.name) ? 4 : 0) + (/Natural|Online/i.test(v.name) ? 2 : 0);
    return this.voices().filter((v) => CALLER_VOICE.test(v.name)).sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name));
  },
  pick() { const all = this.germanVoices(); return all.find((x) => x.name === SETTINGS.caller_voice_name) || all[0] || null; },
  /** Name fuer die Ansage: Spitzname, sonst Name; Teams "A und B" */
  who(p) {
    if (!p) return { who: "", team: false };
    const nm = (m) => sayName(nickOf(m.id) || m.name || (PLAYERS[m.id] || {}).name || "");
    if (p.members) { const names = p.members.map(nm).filter(Boolean); return { who: names.join(" und "), team: names.length > 1 }; }
    return { who: nm(p), team: false };
  },
  /** Ansage nach Schluessel aus CALLS. args: p (Spieler/Team), n (Zahl). */
  lines(key, args = {}) {
    const f = CALLS[key]; if (!f) return [];
    const ls = f({ ...this.who(args.p), n: args.n, t: args.t, i: args.i, p: args.p }).filter((x) => x.t && !/^[\s,.!]*$/.test(x.t));
    // Eigene Stimme: Stimmung pro Satz ("de-frech", "en-elan"); Florian bleibt wie er ist
    const st = elevenOn() ? callStyle(key, args) : "normal";
    return st === "normal" ? ls : ls.map((x) => ({ ...x, lang: (x.lang || "de") + "-" + st }));
  },
  call(key, args = {}) {
    if (!SETTINGS.caller_enabled) return;
    // Wer angesagt wird, bestimmt die Stimme: Spieler hoeren die Frau, Spielerinnen den Mann.
    // Ansagen ohne Spieler (Punkte, Rest) bleiben bei der Stimme des Werfers, der zuletzt genannt wurde.
    if (args.p) this.lastP = args.p;
    this.speak(this.lines(key, args), { vid: voiceFor(this.lastP) });
  },
  /** Punkte einer Runde ansagen (ohne Besonderheiten) */
  score(n) { this.call(n === 0 ? "zero" : "score", { n }); },
  // Am Dart-PC spricht Florian aus MP3-Dateien, die der Server einmal erzeugt und speichert (geht auch ohne Internet).
  // Fehlt eine Datei und es gibt kein Internet, spricht Florian direkt aus Edge; ist auch der nicht da, bleibt es still.
  q: [], playing: null,
  stop() { this.q = []; this.duck(false); const a = this.playing; this.playing = null; if (a && a.pause) { try { a.pause(); } catch (e) { /* egal */ } } try { speechSynthesis.cancel(); } catch (e) { /* egal */ } },
  speak(segs, opts = {}) {
    if (!segs || !segs.length) return;
    if (API.mode !== "server") { segs.forEach((s) => this.q.push({ s })); if (!this.playing) this.next(); return; }
    const au = (t, s) => { const a = new Audio(`/api/voice?t=${encodeURIComponent(t)}&r=${s.rate || opts.rate || 1}${s.lang && s.lang !== "de" ? "&l=" + s.lang : ""}${opts.vid ? "&v=" + encodeURIComponent(opts.vid) : ""}`); a.preload = "auto"; return a; };
    segs.forEach((s) => this.q.push({ s, a: au(s.t, s), alt: s.alt && elevenOn() ? au(s.alt, s) : null }));
    if (!this.playing) this.next();
  },
  /** Musik (Spotify auf der Box) leiser, solange der Ansager spricht. Aus kommt erst nach kurzer Pause, damit sie zwischen zwei Saetzen nicht pumpt. */
  duck(an) {
    if (!SETTINGS.box_ducken || API.mode !== "server" || (typeof isPhone === "function" && isPhone())) return;
    clearTimeout(this.duckT);
    const senden = () => { if (this.duckAn === an) return; this.duckAn = an; API.call("POST", "musik/ducken", { an }).catch(() => { /* egal */ }); };
    if (an) senden(); else this.duckT = setTimeout(senden, 700);
  },
  next() {
    const it = this.q.shift(); if (!it) { this.playing = null; this.duck(false); return; }
    this.duck(true);
    let done = false;
    const fin = () => { if (done) return; done = true; if (this.playing === tok) { this.playing = null; this.next(); } };
    const tok = it.a || { tts: true }; this.playing = tok;
    const viaTts = () => { if (done) return; this.speakTts(it.s, fin); };
    if (!it.a) return viaTts();
    // Satz mit Namen fehlt (Name nicht vorbereitet): den Satz ohne Namen spielen
    const fail = () => { if (done) return; if (it.alt) { const b = it.alt; it.alt = null; b.onended = fin; b.onerror = viaTts; b.play().catch(viaTts); } else viaTts(); };
    it.a.onended = fin; it.a.onerror = fail;
    it.a.play().catch(fail);
  },
  /** Ein Satz direkt ueber Edge, nur mit Florian. done() kommt immer (auch wenn nichts gesprochen wird). */
  speakTts(s, done) {
    let called = false; const end = () => { if (!called) { called = true; done(); } };
    try {
      if (SETTINGS.voice_engine === "elevenlabs") return end(); // eigene Stimme gewaehlt: nie Florian dazwischen, lieber still
      const v = this.pick(); if (!v || !("speechSynthesis" in window)) return end();
      const u = new SpeechSynthesisUtterance(s.t);
      u.voice = v; u.lang = s.lang === "en" ? "en-US" : "de-DE"; u.rate = s.rate || 1;
      u.onend = end; u.onerror = end; setTimeout(end, 9000); // haengt Edge, geht es trotzdem weiter
      speechSynthesis.speak(u);
    } catch (e) { end(); }
  },
  /** Alle festen Saetze (und die aller Spieler) einmal vom Server erzeugen lassen, damit sie offline da sind. */
  prewarm() {
    if (API.mode !== "server" || (typeof isPhone === "function" && isPhone())) return;
    Sound.sfxLoad(); FinishVid.load();
    clearTimeout(this.prewarmT);
    // Eigene Stimme: erst alles erzeugen, wenn die Proben freigegeben sind (spart Credits)
    if (elevenOn() && !SETTINGS.eleven_all_ok) return;
    this.prewarmT = setTimeout(() => {
      const items = new Map(), add1 = (t, x) => items.set(t + "|" + (x.rate || 1) + "|" + (x.lang || "de"), [t, x.rate || 1, x.lang || "de"]);
      const add = (ls) => ls.forEach((x) => { add1(x.t, x); if (x.alt && elevenOn()) add1(x.alt, x); });
      ["zero", "ones", "low", "hart", "bust1", "bust2", "bust3", "s180x", "ton"].forEach((k) => SPRUECHE[k].forEach((_, i) => add(this.lines(k, { i, n: 1 }))));
      for (let n = 0; n < HART_UNTER; n++) add(this.lines("hart", { n, i: 0 }).slice(0, 1));
      for (let n = 2; n < LOW_UNTER; n++) add(this.lines("low", { n, i: 0 }).slice(0, 1));
      ["s180", "bed", "busted", "feierabend", "rad", "x_train_end", "x_shanghai", "x_halved", "x_check", "x_nocheck"].forEach((k) => add(this.lines(k)));
      for (let n = 0; n <= 3; n++) add(this.lines("x_hits", { n }));
      [11, 22, 33, 44, 55, 66, 77, 88, 99, 111].forEach((n) => add(this.lines("schnaps", { n })));
      [111, 222, 333, 444].forEach((n) => add(this.lines("schnaps_rest", { n })));
      add(this.lines("s69"));
      for (let n = 4; n <= 9; n++) add(this.lines("onfire_more", { n }));
      { const ts = [{ s: 25, m: 0 }, { s: 0, m: 2, any: true }, { s: 0, m: 3, any: true }]; // Spiele & Training: alle Ziele
        for (let s = 1; s <= 20; s++) [0, 2, 3].forEach((m) => ts.push({ s, m }));
        ts.forEach((t) => add(this.lines("x_target", { t: tSay(t) }))); }
      for (let n = 1; n <= 180; n++) add(this.lines("score", { n }));
      const ps = Object.values(PLAYERS || {}).filter((p) => p && !p.archived);
      ps.forEach((p) => ["game_on", "turn", "leg", "match", "next_leg", "revanche", "resume", "pb", "badge", "koenig", "vernichter", "sau", "pokal", "pokal_vorne", "x_win", "x_killer", "x_out", "x_elimkann", "onfire"].forEach((k) => add(this.lines(k, { p }))));
      for (let n = 2; n <= 170; n++) add(this.lines("need", { p: { name: "x" }, n }).slice(1)); // "Noch zweiunddreißig." gilt fuer alle
      // Eigene Stimme: haeufige Namen vorbereiten (nach allem anderen, damit das Kontingent zuerst fuer die festen Ansagen reicht)
      if (elevenOn()) NAME_POOL.forEach((name) => NAME_KEYS.forEach((k) => add(this.lines(k, { p: { name } }).filter((x) => x.alt))));
      API.call("POST", "voice/prewarm", { items: [...items.values()] }).catch(() => { /* egal */ });
    }, 4000);
  },
  /** Elimination-Sprueche vorab: nur fuer die Spieler eines gerade gestarteten Elimination-Spiels,
   *  nur mit dem Start dieses Spiels und nur in der Stimme, die den Spieler ansagt. Die 6 Sprueche mit Werfer-Namen kommen
   *  erst beim ersten Mal. Der Server haelt eine Reserve frei (eleven_reserve), damit die Credits nie leer werden. */
  prewarmElim(players, start) {
    if (API.mode !== "server" || isPhone() || (elevenOn() && !SETTINGS.eleven_all_ok)) return;
    const items = [], nur = SPRUECHE.elim.map((t, i) => ({ t, i })).filter((x) => !x.t.includes("{Täter}"));
    players.forEach((p) => { const vid = voiceFor(p);
      nur.forEach(({ i }) => this.lines("x_elim_spruch", { p, i, n: +start || 501 }).forEach((x) => items.push([x.t, x.rate || 1, x.lang || "de", vid]))); });
    if (items.length) API.call("POST", "voice/prewarm", { items }).catch(() => { /* egal */ });
  },
  sample() { const p = { name: "Alex" }; this.speak([...this.lines("game_on", { p }), ...this.lines("score", { n: 45 }), ...this.lines("s180"), ...this.lines("need", { p, n: 32 }), ...this.lines("leg", { p })]); },
  /** Proben je Stimmung (fuer ElevenLabs vor dem Erzeugen aller Ansagen) */
  sampleKind(kind) {
    const p = { name: "Alex" }, L = (k, a = {}) => this.lines(k, a);
    const sets = {
      normal: () => [...L("turn", { p }), ...L("score", { n: 45 }), ...L("need", { p: { name: "Robin" }, n: 32 }).slice(1)],
      frech: () => [...L("zero", { i: 1 }), ...L("bust2", { i: 1 }), ...L("hart", { n: 12, i: 6 })],
      elan: () => [...L("s180"), ...L("leg", { p }), ...L("busted")],
    };
    this.speak((sets[kind] || sets.normal)());
  },
  /** Jede Ansage einmal, zum Pruefen der Aussprache */
  sampleAll() { const p = { name: "Alex" }; this.speak(CALL_DEMO.flatMap(([k, n, t]) => this.lines(k, { p, n, t }))); },
};

// Licht + Bild zusammen: laeuft ein WLED-Effekt, zeigt der TV so lange die Show.
// Laenge (s) und Hoehepunkte (s ab Start) passen zu den mitgelieferten Presets (dartrunde-wled-presets.json):
// bei jedem Hoehepunkt blitzt das LED-Band weiss, der TV blitzt und knallt im selben Moment.
const EFFECTS = {
  start: { s: 7, hits: [4.3] }, bust: { s: .8, hits: [0, .3, .6] }, bull: { s: 2.5, hits: [0] }, ton: { s: 2.5, hits: [0] }, ton40: { s: 3.5, hits: [0] },
  "180": { s: 6, hits: [0] }, checkout: { s: 7, hits: [0] }, highfinish: { s: 9, hits: [0, 5] }, matchwin: { s: 12, hits: [0, 4.6, 8.6] },
};
// Busted: das Licht blitzt nur 0,8 s (danach sehen die Kameras wieder), das Bild steht hoechstens so lange.
// Sobald die Pfeile gezogen sind, ist es sofort weg und der Naechste ist dran.
const BUST_SHOW_MS = 2400;
const effectMs = (ev) => ((EFFECTS[ev] && EFFECTS[ev].s) || +SETTINGS.wled_revert_seconds || 6) * 1000 + 600;
const wledRuns = (ev) => API.mode === "server" && SETTINGS.wled_enabled && SETTINGS.wled_ip && +SETTINGS["wled_preset_" + ev] > 0;
/** WiZ-Lampe zeigt das Ereignis (gleiche Schalter wie unter Optionen > Licht) */
const wizRuns = (ev) => API.mode === "server" && SETTINGS.wiz_enabled && SETTINGS.wiz_ip && SETTINGS["wiz_ev_" + ev] !== false;
/** Grosse Show (Vollbild, mit Video wenn eins da ist): haengt nur am Ereignis und am Schalter "Effekte", nicht am Licht.
 *  Vorher kam sie nur, wenn WLED fuer das Ereignis ein Preset hatte; mit WiZ-Lampe oder ohne Licht gab es nur das Banner. */
const SHOW_EV = ["180", "highfinish", "checkout", "matchwin", "bust"];
const SHOWTIME_DEMO = ["180", "ton40", "highfinish", "checkout", "matchwin", "bust"];
/** Spielstart: LED-Starteffekt und die TV-Sequenz laufen gleich lang, "Game on" kommt am Hoehepunkt. */
// ---------- Duell-Bilanz: bei zwei Spielern (ohne Teams) die bisherigen direkten Duelle
function duelInfo() {
  if (!GAME || GAME.players.length !== 2 || GAME.players.some((p) => p.members || p.guest || p.id == null) || !HIST.games) return null;
  const [A, B] = GAME.players, key = A.id + ":" + B.id + ":" + HIST.games.length;
  if (UI.duelKey !== key) { UI.duelKey = key; UI.duelRec = duel(HIST.games, A.id, B.id); }
  return UI.duelRec && UI.duelRec.games ? { a: A, b: B, d: UI.duelRec } : null;
}
function showDuelBanner(delay = 0) {
  const x = duelInfo(); if (!x) return;
  const { a, b, d } = x;
  const lead = d.wa > d.wb ? a.name + " führt" : d.wb > d.wa ? b.name + " führt" : "Ausgeglichen";
  setTimeout(() => FX.banner(`${d.wa} : ${d.wb}`, `Duell-Bilanz ${a.name} gegen ${b.name} · ${lead}`, "small", 3600), delay);
}
function gameIntro() {
  // Anwurf per Gluecksrad (in den Spielregeln einschaltbar, standardmaessig aus). Die Reihenfolge bleibt, sie wird nur gedreht.
  if (GAME && GAME.settings && GAME.settings.wheel && !GAME.wheeled && !GAME.online && GAME.players.length > 1 && !isPhone() && !GAME.legs.some((l) => l.turns.length)) {
    const n = GAME.players.length, k = Math.floor(Math.random() * n), names = GAME.players.map((p) => p.name);
    GAME.players = GAME.players.slice(k).concat(GAME.players.slice(0, k)); GAME.wheeled = true;
    saveCurrent(); renderGame();
    if (SETTINGS.effects_enabled) { FX.wheel(names, k, () => { if (GAME) gameIntro(); }); return; }
    toast(`🍀 Glücksrad: ${names[k]} fängt an`);
  }
  // Online: ausgelost hat der Gastgeber, hier nur das Rad zeigen (einmal je Spiel)
  if (GAME && GAME.online && GAME.wheel && store("dartrunde.rad") !== GAME.online.id && !isPhone() && !GAME.legs.some((l) => l.turns.length)) {
    store("dartrunde.rad", GAME.online.id);
    const { names, k } = GAME.wheel;
    if (SETTINGS.effects_enabled) { FX.wheel(names, k, () => { if (GAME) gameIntro(); }); return; }
    toast(`🍀 Glücksrad: ${names[k]} fängt an`);
  }
  API.wled("start");
  showDuelBanner(SETTINGS.effects_enabled ? effectMs("start") + 400 : 1200);
  const first = nextThrower(0);
  const say = () => Caller.call("game_on", { p: first });
  if (!SETTINGS.effects_enabled) { say(); return; }
  const ms = effectMs("start");
  FX.intro(GAME, ms, say);
}
/** Gibt es fuer dieses Ereignis ein eigenes Video (Ordner finish-videos)? */
function hasOwnVideo(ev, opt) {
  if (API.mode !== "server" || isPhone()) return false;
  if (ev === "180") return FinishVid.has("180");
  if (!["checkout", "highfinish", "matchwin"].includes(ev) || !opt || opt.score === undefined) return false;
  if (opt.score === 69 && FinishVid.has("69")) return true;
  const g = genderOf((opt.who || {}).id); // gleich wie in der Finish-Show
  return FinishVid.has(ev === "matchwin" ? "match" : "finish", g);
}
function celebrate(ev, big, sub, kind, ms, then, opt) {
  const runs = ev && (wledRuns(ev) || wizRuns(ev));   // Licht laeuft: Matchdart-Herzschlag wartet so lange
  if (ev) API.wled(ev);
  if (runs) UI.fxUntil = Date.now() + effectMs(ev);
  // Eigene Videos laufen immer, auch mit ausgeschalteten Bildschirm-Effekten und ohne WLED
  if ((SETTINGS.effects_enabled && SHOW_EV.includes(ev)) || hasOwnVideo(ev, opt) || (API.mode === "local" && SHOWTIME_DEMO.includes(ev))) {
    FX.showtime(big, sub, ev, ev === "bust" ? BUST_SHOW_MS : effectMs(ev), then, opt);
  } else {
    FX.banner(big, sub, kind, ms);
    if (then) setTimeout(then, 1700);
  }
}

