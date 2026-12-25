"use strict";
// Teil der TV-, Handy- und Tablet-App (static/app.html): Spieler & Statistik, Konten, Spielerprofil, Abendwertung
// ------------------------------------------------------------ Ansicht: Spieler & Statistik
VIEWS.spieler = async function () {
  const view = $("#view");
  const [stats, games] = await Promise.all([API.stats(), API.games(), loadPlayers()]);
  computeHonors(stats);
  if (isPhone()) return phonePlayers(view, stats);
  const rec = (r) => `<div class="record"><span class="eyebrow"><i class="ricon">${r.icon}</i> ${r.name}</span><span class="v">${r.v == null ? "–" : r.show ? r.show(r.v) : r.v}${r.v != null && r.unit ? `<small style="font-size:1rem"> ${r.unit}</small>` : ""}</span><span class="w">${r.who.length ? r.who.map((x) => esc(x.name)).join(" & ") : "Noch offen"}</span></div>`;
  const cols = [["name", "Spieler"], ["games", "Spiele"], ["wins", "Siege"], ["legs_won", "Legs"], ["average", "Average"], ["first9", "First 9"], ["s180", "180"], ["s140", "140+"], ["s100", "100+"], ["high_finish", "Höchstes Finish"], ["best_leg", "Bestes Leg"], ["checkout_rate", "Doppelquote"]];
  const { key, dir } = UI.sort;
  const sorted = stats.slice().sort((a, b) => {
    const x = a[key], y = b[key];
    if (key === "name") return dir * String(x).localeCompare(String(y), "de");
    const nx = x ?? (key === "best_leg" ? 999 : -1), ny = y ?? (key === "best_leg" ? 999 : -1);
    return key === "best_leg" ? -dir * (nx - ny) : dir * (nx - ny);
  });
  const cell = (s, k) => {
    const v = s[k];
    if (k === "name") return `<td class="n"><a class="plink" href="#profil/${s.id}">${avatar(s.id, v, "sm")}${esc(v)}${honors(s.id)}${s.online ? ` <span class="otag">Online</span>` : ""}</a></td>`;
    if (k === "average" || k === "first9") return `<td>${s.darts ? fmt1(v) : "–"}</td>`;
    if (k === "checkout_rate") return `<td>${s.dbl_attempts ? v.toLocaleString("de-DE") + " %" : "–"}</td>`;
    if (k === "best_leg") return `<td>${v ? v + " Darts" : "–"}</td>`;
    if (k === "high_finish") return `<td>${v || "–"}</td>`;
    return `<td>${v}</td>`;
  };
  const date = (ts) => new Date(ts * 1000).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
  view.innerHTML = `
  <div class="stack">
    <div class="stack" style="gap:6px"><span class="eyebrow">Ehrentafel</span><h1 class="vt">Die Rekorde des Clubs</h1><span class="hint">Wer einen Rekord hält, trägt das Symbol überall neben seinem Namen: am Start, im Spiel und hier.</span></div>
    <div class="records">
      ${RECORDS.map(rec).join("")}
    </div>
    <section class="stack" style="gap:10px" aria-labelledby="h-table">
      <div class="row" style="justify-content:space-between"><h2 class="h3" id="h-table">Statistik je Spieler</h2><span class="hint">Spaltenkopf anklicken zum Sortieren</span></div>
      ${stats.length ? `<div class="tablewrap"><table><thead><tr>${cols.map(([k, l]) => `<th class="${k === key ? "sorted" : ""}"><button data-sort="${k}">${l}${k === key ? (dir < 0 ? " ↓" : " ↑") : ""}</button></th>`).join("")}</tr></thead>
        <tbody>${sorted.map((s) => `<tr>${cols.map(([k]) => cell(s, k)).join("")}</tr>`).join("")}</tbody></table></div>` : `<div class="empty">Noch keine Spieler angelegt.</div>`}
    </section>
    <div class="split">
      <section class="panel stack" aria-labelledby="h-manage">
        <h2 class="h3" id="h-manage">Konten verwalten</h2>
        <form class="row" id="addP"><input type="text" id="addName" placeholder="Neuer Spieler" maxlength="30" style="flex:1" autocomplete="off"><button class="btn" type="submit">Anlegen</button></form>
        ${API.mode === "server" ? `<div class="row"><button class="btn gold" id="kNeu"><span class="em" aria-hidden="true">📱</span>Spieler mit Konto</button><button class="btn" id="kGast"><span class="em" aria-hidden="true">📱</span>Gast mit Konto anmelden</button></div><span class="hint">Mit Konto siehst du, welche Freunde gerade an ihrem Board sind, und kannst sie einladen. Angelegt wird es am Handy mit Fingerabdruck, ganz ohne Passwort.</span>` : ""}
        <div class="list">${stats.map((s) => `<div class="item"><span class="t row" style="gap:10px"><button class="avbtn" data-photo="${s.id}" title="Profilbild ändern">${avatar(s.id, s.name)}</button><a class="plink" href="#profil/${s.id}"><b>${esc(s.name)}</b>${honors(s.id)}</a> <span class="muted">· ${s.games} Spiele</span></span><span class="row"><span data-konto="${s.id}" class="pkonto"></span><button class="btn ghost" data-edit="${s.id}">Bearbeiten</button><span hidden><button data-photo="${s.id}">Foto</button><button data-ren="${s.id}">Umbenennen</button><button data-del="${s.id}">Entfernen</button></span></span></div>`).join("") || `<div class="empty">Noch niemand da.</div>`}</div>
        <span class="hint">Entfernte Spieler verschwinden aus der Auswahl, ihre alten Partien bleiben erhalten.</span>
      </section>
      <section class="panel stack" aria-labelledby="h-recent">
        <h2 class="h3" id="h-recent">Letzte Partien</h2>
        <div class="list plist" id="pList">${games.map((g, i) => `<div class="item${i >= 6 ? " mehr" : ""}"><span class="t"><b>${g.winner ? esc(g.winner) : "Ohne Sieger"}</b> gewinnt <span class="muted">· ${date(g.ended)} · ${g.settings.start} ${MODES[g.settings.outMode]} Out</span><br><span class="muted">${g.players.map((p) => `${esc(p.name)} ${p.legs_won}`).join(" · ")}</span></span>
          <span class="row">${g.settings.demo ? `<span class="pill">Beispiel</span>` : ""}<button class="btn ghost danger" data-gdel="${g.id}">Löschen</button></span></div>`).join("") || `<div class="empty">Noch keine Partie gespeichert. Nach dem ersten Spiel steht sie hier.</div>`}</div>
        ${games.length ? `<div class="row" style="justify-content:space-between">${games.length > 6 ? `<button class="btn ghost" id="pAlle" aria-expanded="false">Alle ${games.length} zeigen</button>` : "<span></span>"}<button class="btn ghost" id="pLoesch" aria-pressed="false">Partie löschen …</button></div>` : ""}
      </section>
    </div>
  </div>`;
  view.querySelectorAll("[data-sort]").forEach((b) => b.onclick = () => { const k = b.dataset.sort; UI.sort = { key: k, dir: UI.sort.key === k ? -UI.sort.dir : (k === "name" ? 1 : -1) }; VIEWS.spieler(); });
  view.querySelectorAll("[data-photo]").forEach((b) => b.onclick = () => openPhotoModal(+b.dataset.photo, () => VIEWS.spieler()));
  // Ein Knopf je Spieler: "Bearbeiten" oeffnet die Auswahl. Die Aktionen selbst haengen weiter an den (unsichtbaren) alten Knoepfen.
  view.querySelectorAll("[data-edit]").forEach((b) => b.onclick = () => {
    const s = stats.find((x) => x.id === +b.dataset.edit), it = b.closest(".item");
    const kv = it.querySelector("[data-kverb]"), kt = it.querySelector("[data-ktrenn]");
    const bg = openModal(`<span class="eyebrow">Spieler bearbeiten</span><h2>${esc(s.name)}</h2>
      <div class="stack pedit"><button class="btn" data-a="photo">Profilbild ändern</button><button class="btn" data-a="ren">Umbenennen</button>
        ${kv ? `<button class="btn" data-a="kverb"><span class="em" aria-hidden="true">📱</span>Mit Konto verbinden</button>` : ""}${kt ? `<button class="btn" data-a="ktrenn">Konto trennen</button>` : ""}
        <button class="btn danger" data-a="del">Entfernen</button></div>
      <div class="actions"><button class="btn ghost" data-a="x">Schließen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="x"]').onclick = closeModal;
    const weiter = (a, sel) => { const k = bg.querySelector(`[data-a="${a}"]`); if (k) k.onclick = () => { closeModal(); const z = it.querySelector(sel); if (z) z.click(); }; };
    weiter("photo", "button[data-photo]:not(.avbtn)"); weiter("ren", "[data-ren]"); weiter("kverb", "[data-kverb]"); weiter("ktrenn", "[data-ktrenn]"); weiter("del", "[data-del]");
  });
  if ($("#pAlle")) $("#pAlle").onclick = () => { $("#pList").classList.add("alle"); $("#pAlle").remove(); };
  if ($("#pLoesch")) $("#pLoesch").onclick = () => { const an = $("#pList").classList.toggle("loesch"); $("#pLoesch").setAttribute("aria-pressed", an); $("#pLoesch").textContent = an ? "Fertig" : "Partie löschen …"; };
  $("#addName").value = UI.draftAdd || ""; $("#addName").oninput = (e) => { UI.draftAdd = e.target.value; };
  $("#addP").onsubmit = async (e) => { e.preventDefault(); try { await API.createPlayer($("#addName").value); UI.draftAdd = ""; VIEWS.spieler(); } catch (err) { toast(err.message); } };
  view.querySelectorAll("[data-ren]").forEach((b) => b.onclick = () => {
    const s = stats.find((x) => x.id === +b.dataset.ren);
    const bg = openModal(`<span class="eyebrow">Umbenennen</span><h2>${esc(s.name)}</h2><form id="renF" class="row" style="justify-content:center"><input type="text" id="renName" value="${esc(s.name)}" maxlength="30" autofocus><button class="btn gold" type="submit">Speichern</button></form><div class="actions"><button class="btn ghost" data-a="no">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = closeModal;
    bg.querySelector("#renF").onsubmit = async (e) => { e.preventDefault(); try { await API.renamePlayer(s.id, bg.querySelector("#renName").value); closeModal(); VIEWS.spieler(); } catch (err) { toast(err.message); } };
  });
  view.querySelectorAll("[data-del]").forEach((b) => b.onclick = () => {
    const s = stats.find((x) => x.id === +b.dataset.del);
    const bg = openModal(`<span class="eyebrow">Spieler entfernen</span><h2>${esc(s.name)} entfernen?</h2><p class="muted">Gespielte Partien bleiben in der Statistik der anderen erhalten.</p><div class="actions"><button class="btn danger" data-a="yes">Entfernen</button><button class="btn gold" data-a="no">Behalten</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = closeModal;
    bg.querySelector('[data-a="yes"]').onclick = async () => { await API.archivePlayer(s.id); closeModal(); UI.setup.order = UI.setup.order.filter((x) => x !== s.id); saveSetup(); VIEWS.spieler(); };
  });
  view.querySelectorAll("[data-gdel]").forEach((b) => b.onclick = () => {
    const bg = openModal(`<span class="eyebrow">Partie löschen</span><h2>Partie löschen?</h2><p class="muted">Sie verschwindet auch aus allen Statistiken.</p><div class="actions"><button class="btn danger" data-a="yes">Löschen</button><button class="btn gold" data-a="no">Behalten</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    bg.querySelector('[data-a="no"]').onclick = closeModal;
    bg.querySelector('[data-a="yes"]').onclick = async () => { await API.deleteGame(+b.dataset.gdel); closeModal(); VIEWS.spieler(); };
  });
  if (API.mode === "server") bindKonten(view);
};

// ------------------------------------------------------------ Konten: Spieler mit Dartrunde-Konto
// Konto = Person (beim Dartrunde-Server, Passkey am Handy). Hier: QR zeigen, warten bis am Handy bestaetigt ist.
function kontoQR(art, pid, fertig, reihe) {
  // reihe (optional, "Alle in die App holen"): { schritt: "2 von 5", name, weiter } -> Name im Titel und Knopf "Ueberspringen"
  const titel = reihe ? esc(reihe.name) : { neu: "Spieler mit Konto", verbinden: "Konto verbinden", gast: "Gast mit Konto anmelden" }[art];
  const text = { neu: "Mit dem Handy scannen, Namen eingeben und mit Fingerabdruck bestätigen. Wer schon ein Konto hat, meldet sich dort einfach an.",
    verbinden: reihe ? "Mit dem Handy scannen und mit Fingerabdruck oder Gesicht bestätigen. Alle bisherigen Spiele und die Statistik kommen mit in die Dartrunde-App, hier bleibt alles erhalten."
      : "Mit dem Handy scannen und das Konto anlegen oder mit einem vorhandenen Konto anmelden. Danach gehört es zu diesem Spieler.",
    gast: "Für Besuch mit eigenem Konto: scannen und mit Fingerabdruck bestätigen. Der Gast ist dann 12 Stunden an diesem Board dabei." }[art];
  let aus = false;
  const bg = openModal(`<span class="eyebrow">${reihe ? `In die App holen · ${reihe.schritt}` : "Dartrunde-Konto"}</span><h2>${titel}</h2><div id="kqr" style="display:grid;place-items:center;min-height:240px">Einen Moment …</div>
    <p class="muted" style="margin:0">${text}</p><p class="hint" id="kst" style="margin:0"></p><div class="actions">${reihe ? `<button class="btn" data-a="skip">Überspringen</button>` : ""}<button class="btn ghost" data-a="x">${reihe ? "Aufhören" : "Schließen"}</button></div>`,
    (k) => { if (k === "Escape") { aus = true; closeModal(); if (reihe && reihe.ende) reihe.ende(); } });
  bg.querySelector('[data-a="x"]').onclick = () => { aus = true; closeModal(); if (reihe && reihe.ende) reihe.ende(); };
  if (reihe) bg.querySelector('[data-a="skip"]').onclick = () => { aus = true; closeModal(); reihe.weiter(); };
  (async () => {
    let r;
    try { r = await API.call("POST", "konten/qr", { art, pid }); } catch (e) { bg.querySelector("#kqr").textContent = "✕ " + e.message; return; }
    bg.querySelector("#kqr").innerHTML = await qrSVG(r.url, 240);
    for (let i = 0; i < 300 && !aus; i++) {
      await new Promise((ok) => setTimeout(ok, 2000));
      if (aus || !UI.modal || UI.modal.el !== bg) return;
      let s; try { s = await API.call("GET", "konten/qr/" + r.code); } catch (e) { bg.querySelector("#kst").textContent = "✕ " + e.message; return; }
      if (s.status === "fertig") { closeModal(); toast(`✓ ${s.name} ist ${art === "gast" ? "als Gast angemeldet" : "mit dem Konto verbunden"}`); if (fertig) fertig(); return; }
      if (s.status === "weg") { bg.querySelector("#kst").textContent = "Der Code ist abgelaufen. Bitte neu öffnen."; return; }
    }
  })();
}
async function bindKonten(view) {
  const neu = view.querySelector("#kNeu"); if (!neu) return;
  const neuLaden = () => VIEWS.spieler();
  neu.onclick = () => kontoQR("neu", null, neuLaden);
  view.querySelector("#kGast").onclick = () => kontoQR("gast", null, neuLaden);
  let st; try { st = await API.call("GET", "konten"); } catch (e) { return; }
  const mit = new Map((st.spieler || []).map((p) => [p.id, p]));
  view.querySelectorAll("[data-konto]").forEach((el) => {
    const pid = +el.dataset.konto, p = mit.get(pid);
    el.innerHTML = p ? `<span class="pill" title="Mit Dartrunde-Konto verbunden">🔗 ${p.konto_gast ? "Gast" : "Konto"}</span><button class="btn ghost" data-ktrenn="${pid}">Trennen</button>`
      : `<button class="btn ghost" data-kverb="${pid}"><span class="em" aria-hidden="true">📱</span>Konto</button>`;
  });
  { const box = document.createElement("div"); const pan = view.querySelector("#h-manage"); if (pan) { pan.parentElement.after(box); geradeDabeiPanel(box, false); } }
  view.querySelectorAll("[data-kverb]").forEach((b) => b.onclick = () => kontoQR("verbinden", +b.dataset.kverb, neuLaden));
  // Umzug in die Dartrunde-App: alle Spieler ohne Konto nacheinander, je ein Einmal-QR-Code
  const ohne = [...view.querySelectorAll("[data-kverb]")].map((b) => ({ id: +b.dataset.kverb, name: (b.closest(".item").querySelector(".plink b") || {}).textContent || "Spieler" }));
  if (ohne.length) {
    const knopf = document.createElement("button");
    knopf.className = "btn"; knopf.id = "kAlle";
    knopf.innerHTML = `<span class="em" aria-hidden="true">📲</span>Alle in die App holen (${ohne.length})`;
    neu.parentElement.appendChild(knopf);
    knopf.onclick = () => {
      let i = 0, fertig = 0;
      const ende = () => { toast(fertig ? `✓ ${fertig} von ${ohne.length} Spielern sind jetzt in der App. Ihre Statistik wird gerade hochgeladen.` : "Keiner verbunden. Geht jederzeit wieder über „Alle in die App holen“."); neuLaden(); };
      const zeig = () => {
        if (i >= ohne.length) return ende();
        const p = ohne[i];
        kontoQR("verbinden", p.id, () => { fertig++; i++; zeig(); }, { schritt: `${i + 1} von ${ohne.length}`, name: p.name, weiter: () => { i++; zeig(); }, ende });
      };
      zeig();
    };
  }
  view.querySelectorAll("[data-ktrenn]").forEach((b) => b.onclick = async () => {
    if (!confirm("Konto von diesem Spieler trennen? Spieler und Statistik bleiben hier erhalten.")) return;
    try { await API.call("POST", "konten/trennen", { pid: +b.dataset.ktrenn }); neuLaden(); } catch (e) { toast(e.message); }
  });
}
/** Online-Ansicht: Raumcode, Freunde an anderen Boards (beitreten/einladen), Raumcode eingeben. */
async function freundeEinbauen(view) {
  if (API.mode !== "server" || isPhone() || !view.firstElementChild) return;
  let st; try { st = await API.call("GET", "konten"); } catch (e) { return; }
  if ((location.hash || "") !== "#online") return;
  const alt = view.querySelector("#freunde"); if (alt) alt.remove();
  const sec = document.createElement("section");
  sec.className = "panel stack"; sec.id = "freunde";
  const keinKonto = !(st.spieler || []).some((p) => !p.konto_gast);
  const boards = (st.boards || []).map((b) => `<div class="item"><span class="t"><b>${esc(b.name)}</b> <span class="muted">· ${b.spieler.map((s) => esc(s.name)).join(", ")}</span><br>
      <span class="muted">${b.offen ? "● Online-Spiel offen" : "● da, aber kein Spiel offen"}</span></span>
      <span class="row">${b.offen && st.rolle !== "host" ? `<button class="btn gold" data-bei="${esc(b.board)}">Beitreten</button>` : ""}${st.rolle !== "guest" ? `<button class="btn" data-einl="${esc(b.board)}">Einladen</button>` : ""}</span></div>`).join("");
  sec.innerHTML = `<div class="row" style="justify-content:space-between"><h2 class="h3" style="margin:0">Freunde</h2>${st.raumcode ? `<span class="muted">Euer Raumcode: <b style="font-size:1.3em;letter-spacing:2px;color:var(--gold)">${esc(st.raumcode.slice(0, 3) + "-" + st.raumcode.slice(3))}</b></span>` : ""}</div>
    ${keinKonto ? `<p class="hint" style="margin:0">Noch kein Spieler mit Konto. Unter Spieler → „📱 Spieler mit Konto“ anlegen, dann siehst du hier, wer von deinen Freunden gerade an seinem Board ist.</p>` : ""}
    <div class="list">${boards || (keinKonto ? "" : `<div class="empty">Gerade ist kein Freund an seinem Board.</div>`)}</div>
    ${(st.freunde_weg || []).length ? `<span class="hint">Nicht da: ${st.freunde_weg.map((f) => esc(f.name)).join(", ")}</span>` : ""}
    <form class="row" id="rcF"><input type="text" id="rcIn" placeholder="Raumcode, z. B. K7M-Q2D" maxlength="8" style="flex:1" autocomplete="off" autocapitalize="characters"><button class="btn" type="submit">Beitreten</button></form>
    <form class="row" id="bnF"><span class="muted">Name eures Boards</span><input type="text" id="bnIn" maxlength="30" style="flex:1" value="${esc(SETTINGS.online_name || "Dartrunde")}"><button class="btn" type="submit">Speichern</button></form>
    <span class="hint">Der Raumcode bleibt immer gleich. Wer ihn hat, kann beitreten, sobald ihr ein Online-Spiel offen habt.${st.fehler ? " · " + esc(st.fehler) : ""}</span>`;
  const ziel = view.querySelector(".setup") || view;
  ziel.insertBefore(sec, ziel.children[1] || null);
  const tu = (p, ok) => p.then(() => { if (ok) toast(ok); VIEWS.online(); }).catch((e) => toast(e.message));
  sec.querySelectorAll("[data-bei]").forEach((b) => b.onclick = () => { b.disabled = true; tu(API.call("POST", "konten/beitreten", { board: b.dataset.bei }), "🌐 Verbunden"); });
  sec.querySelectorAll("[data-einl]").forEach((b) => b.onclick = () => { b.disabled = true; tu(API.call("POST", "konten/einladen", { board: b.dataset.einl }), "Einladung geschickt"); });
  sec.querySelector("#rcF").onsubmit = (e) => { e.preventDefault(); tu(API.call("POST", "konten/beitreten", { raumcode: sec.querySelector("#rcIn").value }), "🌐 Verbunden"); };
  sec.querySelector("#bnF").onsubmit = (e) => { e.preventDefault(); boardNameSpeichern(sec.querySelector("#bnIn").value).then(() => VIEWS.online()); };
}
/** Beim Spielstart direkt einen Freund einladen: Freund-Board waehlen, einladen, dann auf die
 *  Online-Seite mit dem gewaehlten Spiel und den angetippten Spielern. Starten geht dort wie gewohnt. */
async function freundEinladen(kind, ids) {
  let st; try { st = await API.call("GET", "konten"); } catch (e) { toast(e.message); return; }
  const boards = st.boards || [];
  const bg = openModal(`<span class="eyebrow">Online-Spiel</span><h2>🌐 Wen einladen?</h2>
    <div class="list">${boards.length ? boards.map((b) => `<div class="item"><span class="t"><b>${esc(b.name)}</b> <span class="muted">· ${b.spieler.map((x) => esc(x.name)).join(", ")}</span></span><button class="btn gold" data-einl="${esc(b.board)}">Einladen</button></div>`).join("")
      : `<div class="empty">Gerade ist kein Freund an seinem Board.</div>`}</div>
    <div class="actions"><button class="btn ghost" data-a="x">Abbrechen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.querySelector('[data-a="x"]').onclick = closeModal;
  bg.querySelectorAll("[data-einl]").forEach((b) => b.onclick = async () => {
    b.disabled = true;
    try {
      await API.call("POST", "konten/einladen", { board: b.dataset.einl });
      UI.setup.onlKind = kind; saveSetup();
      if (ids && ids.length) await API.call("POST", "online/players", { ids: ids.slice() });
      closeModal(); toast("Einladung geschickt"); location.hash = "#online";
      if (isPhone()) remoteSend({ type: "nav", hash: "#online" });   // Tablet: der TV zeigt die Online-Seite mit
    } catch (e) { b.disabled = false; toast(e.message); }
  });
}
/** Board-Namen speichern (bisher nur beim Oeffnen eines Online-Spiels uebernommen) und gleich den Freunden melden. */
async function boardNameSpeichern(name) {
  name = String(name || "").trim().slice(0, 30);
  if (!name) { toast("Bitte einen Namen eingeben."); return; }
  try { const st = await API.saveSettings({ online_name: name }); SETTINGS = { ...SETTINGS, ...st, online_name: name }; API.call("POST", "konten/melden").catch(() => {}); toast("✓ Board heißt jetzt „" + name + "“"); }
  catch (e) { toast("Speichern fehlgeschlagen: " + e.message); }
}
/** TV: Einladung von einem Freund-Board? Dann fragen, egal auf welcher Seite. Laeuft ein eigenes Spiel, kein Fenster,
 *  nur die Glocke oben leuchtet; dort steht, wer eingeladen hat. */
const KEINL = { gesehen: new Set(), verlauf: [] };
function glockeZeigen(neu) {
  const g = $("#navGlocke"); if (!g) return;
  g.hidden = !KEINL.verlauf.length;
  if (neu !== undefined) g.classList.toggle("neu", neu);
  g.onclick = (ev) => { ev.preventDefault(); glockeOeffnen(); };
}
async function glockeOeffnen() {
  glockeZeigen(false);
  let offen = []; try { offen = ((await API.call("GET", "konten")).einladungen || []).map((x) => x.id); } catch (e) { /* dann ohne Annehmen */ }
  const uhr = (t) => new Date(t).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  const bg = openModal(`<span class="eyebrow">Benachrichtigungen</span><h2>🔔 Einladungen</h2>
    <div class="list">${KEINL.verlauf.slice().reverse().map(({ e, t }) => `<div class="item"><span class="t"><b>${esc(e.von_name)}</b> <span class="muted">· ${uhr(t)}${e.von_spieler.length ? " · " + esc(e.von_spieler.join(", ")) : ""}</span></span>
      ${offen.includes(e.id) ? `<button class="btn gold" data-an="${esc(e.id)}">Annehmen</button>` : `<span class="muted">abgelaufen</span>`}</div>`).join("")}</div>
    <div class="actions"><button class="btn ghost" data-a="leer">Leeren</button><button class="btn ghost" data-a="x">Schließen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.querySelector('[data-a="x"]').onclick = closeModal;
  bg.querySelector('[data-a="leer"]').onclick = () => { KEINL.verlauf = []; glockeZeigen(false); closeModal(); };
  bg.querySelectorAll("[data-an]").forEach((b) => b.onclick = () => einladungAnnehmen(KEINL.verlauf.find((v) => v.e.id === b.dataset.an).e));
}
async function einladungAnnehmen(e) {
  try { await API.call("POST", "konten/beitreten", { einladung: e.id }); closeModal(); location.hash = "#online"; toast("🌐 Verbunden mit " + e.von_name); if (isPhone()) remoteSend({ type: "nav", hash: "#online" }); }
  catch (err) { closeModal(); toast(err.message); }
}
async function einladungPruefen() {
  if (API.mode !== "server" || (isPhone() && !store("dartrunde.linie")) || UI.modal) return;
  if (isPhone() && (location.hash || "") === "#linie" && LINIE.st && LINIE.st.game) return;   // Tablet: nicht mitten im Spiel
  let st; try { st = await API.call("GET", "konten"); } catch (e) { return; }
  const a = (st.anfragen || []).find((x) => !KEINL.gesehen.has("a" + x.id));
  if (a) {   // jemand will sich am Handy als Gast anmelden
    KEINL.gesehen.add("a" + a.id);
    if (Sound.ton) Sound.ton();
    const bg = openModal(`<span class="eyebrow">Dartrunde-Konto</span><h2><span class="em" aria-hidden="true">📱</span>${esc(a.name)} möchte mitspielen</h2>
      <p class="muted" style="margin:0">Als Gast für ${st.gast_h} Stunden: mitspielen ja, Einstellungen nein.</p>
      <div class="actions"><button class="btn gold" data-a="ja">Zulassen</button><button class="btn ghost" data-a="nein">Ablehnen</button></div>`, (k) => { if (k === "Escape") closeModal(); });
    const antw = (ja) => API.call("POST", "konten/zulassen", { id: a.id, ja }).then(() => { closeModal(); if (ja) toast(`✓ ${a.name} spielt als Gast mit`); }).catch((err) => { closeModal(); toast(err.message); });
    bg.querySelector('[data-a="ja"]').onclick = () => antw(true);
    bg.querySelector('[data-a="nein"]').onclick = () => antw(false);
    return;
  }
  const e = (st.einladungen || []).find((x) => !KEINL.gesehen.has(x.id)); if (!e) return;
  KEINL.gesehen.add(e.id);
  KEINL.verlauf = KEINL.verlauf.filter((v) => v.e.id !== e.id).concat({ e, t: Date.now() }).slice(-10);
  if ((GAME && !GAME.saved) || (XG && !XG.saved && XG.turns.length)) { glockeZeigen(true); return; }   // eigenes Spiel laeuft (auch Spiele & Training): nicht dazwischenfunken
  glockeZeigen();
  if (Sound.ton) Sound.ton();
  const bg = openModal(`<span class="eyebrow">Einladung</span><h2><span class="em" aria-hidden="true">🌐</span>${esc(e.von_name)} lädt euch ein</h2>
    <p class="muted" style="margin:0">${e.von_spieler.length ? esc(e.von_spieler.join(", ")) + " " + (e.von_spieler.length > 1 ? "wollen" : "will") + " online gegen euch spielen." : "Online-Spiel Board gegen Board."}</p>
    <div class="actions"><button class="btn gold" data-a="ja">Annehmen</button><button class="btn ghost" data-a="nein">Nicht jetzt</button></div>`, (k) => { if (k === "Escape") closeModal(); });
  bg.querySelector('[data-a="nein"]').onclick = closeModal;
  bg.querySelector('[data-a="ja"]').onclick = () => einladungAnnehmen(e);
}

// ------------------------------------------------------------ Ansicht: Spielerprofil
VIEWS.profil = async function (arg) {
  const view = $("#view");
  const pid = +arg;
  if (API.mode === "server" && ((await loadPlayers())[pid] || {}).kref) return onlineProfil(view, pid);
  // Immer frisch laden: auf dem Handy (oder nach einer Partie am anderen Geraet) ist der Zwischenspeicher sonst veraltet
  const [games, stats, live] = await Promise.all([HIST.load(true), API.stats(), isPhone() ? API.call("GET", "remote/state").then((r) => r && r.game).catch(() => null) : GAME, loadPlayers()]);
  const p = PLAYERS[pid], s = stats.find((x) => x.id === pid);
  if (!p || !s) { location.hash = "#spieler"; return; }
  const counts = liveBadgeCounts(live)[pid] || {};
  const mine = games.filter((g) => g.players.some((q) => q.id === pid));
  const ds = dartStats(mine, pid, HIST.xg);
  const ev = evenings(games).filter((e) => e.pl[pid] && e.pl[pid].darts).reverse().slice(-20);
  const pts = ev.map((e) => { const x = e.pl[pid]; return { label: new Date(e.ts * 1000).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" }), v: x.pts / x.darts * 3, sub: `${x.games} Spiele` }; });
  const top = Object.entries(ds.fields).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const fname = (k) => { const [a, m] = k.split(":").map(Number); return feldLang(a, m); };
  const others = Object.values(PLAYERS).filter((q) => q.id !== pid && games.some((g) => g.players.some((x) => x.id === pid) && g.players.some((x) => x.id === q.id)));
  const opp = others.find((q) => q.id === UI.duel) || others[0];
  let hl = []; try { hl = await API.highlights(pid); } catch (e) { /* egal */ }
  const pct = (a, b) => b ? Math.round(a / b * 100) + " %" : "–";
  // Reiter wie die Statistik in der Handy-App (#199): Ueberblick, Wuerfe, Erfolge, Pfeile. Der gewaehlte Reiter bleibt,
  // wenn die Seite sich neu zeichnet (Duell-Gegner, Foto), und springt bei einem anderen Spieler auf den Ueberblick.
  if (UI.profilPid !== pid) { UI.profilPid = pid; UI.profilTeil = "ueberblick"; }
  const teile = [["ueberblick", "Überblick"], ["wuerfe", "Würfe"], ["erfolge", "Erfolge"], ["pfeile", "Pfeile"]];
  const hat = BADGES.filter((b) => counts[b.id]).length, dz = opp ? duel(games, pid, opp.id) : null;
  const kz = [["Average", s.darts ? fmt1(s.average) : "–"], ["First 9", s.darts ? fmt1(s.first9) : "–"], ["Siege", `${s.wins} von ${s.games}`],
    ["Doppelquote", s.dbl_attempts ? s.checkout_rate.toLocaleString("de-DE") + " %" : "–"], ["180er", s.s180], ["140+", s.s140],
    ["Höchstes Finish", s.high_finish || "–", 1], ["Bestes Leg", s.best_leg ? s.best_leg + " Darts" : "–", 1]];
  // Kurze Zeile im Ueberblick: ein Wert, antippen springt zum Reiter
  const kurz = (zu, name, was, wert) => `<button type="button" class="pkurz" data-zu="${zu}"><span class="kn">${name}</span><span class="kw">${was}${wert !== "" ? ` <b>${wert}</b>` : ""}</span><span class="kp" aria-hidden="true">›</span></button>`;
  const kurzListe = [
    top.length ? kurz("wuerfe", "Trefferkarte", fname(top[0][0]), pct(top[0][1], ds.total)) : "",
    ds.dbl.length ? kurz("wuerfe", "Doppel", feldLang(ds.dbl[0].n, 2), pct(ds.dbl[0].hit, ds.dbl[0].att)) : "",
    kurz("erfolge", "Abzeichen", "", `${hat} von ${BADGES.length}`),
    dz && dz.games ? kurz("erfolge", "Duell-Bilanz", "gegen " + esc(opp.name), `${dz.wa} : ${dz.wb}`) : "",
    hl.length ? kurz("erfolge", "Highlights", "", hl.length) : "",
    API.mode === "server" ? kurz("pfeile", "Meine Pfeile", "Sets und Automatik", "") : "",
    kurz("pfeile", "Spitzname und Stimme", esc(nickOf(pid)) || "richtiger Name", "")].join("");
  view.innerHTML = `
  <div class="stack profil" data-teil="${UI.profilTeil}">
    <div class="profilehead">
      <button class="avbtn" id="pPhoto" title="Profilbild ändern">${avatar(pid, p.name, "xl")}</button>
      <div class="stack" style="gap:6px"><a href="#spieler" class="back">← Alle Spieler</a><h1 class="pname">${esc(p.name)}${honors(pid, true)}</h1>
        ${(HONORS[pid] || []).length ? `<span class="hint">Rekordhalter: ${HONORS[pid].map((x) => x.icon + " " + esc(x.text)).join(" · ")}</span>` : ""}
        <span class="muted">${s.games} Spiele · ${s.wins} Siege · Ø ${s.darts ? fmt1(s.average) : "–"} · ${counts["koenig-des-abends"] || 0}× König, ${counts["sau-des-abends"] || 0}× Sau des Abends</span></div>
    </div>
    <div class="preiter" role="tablist" aria-label="Bereiche des Profils">${teile.map(([k, t]) => `<button type="button" role="tab" data-reiter="${k}" aria-selected="${k === UI.profilTeil}" tabindex="${k === UI.profilTeil ? 0 : -1}">${t}</button>`).join("")}</div>
    ${API.mode === "server" ? `<section class="stack" id="gesamtBox" data-pt="ueberblick" hidden aria-labelledby="h-gesamt"></section>` : ""}
    <section class="panel stack" data-pt="ueberblick"><h2 class="h3">Kennzahlen</h2>
      <dl class="pkz">${kz.map(([n, w, gold]) => `<div><dt>${n}</dt><dd${gold ? ' class="gold"' : ""}>${w}</dd></div>`).join("")}</dl></section>
    <section class="panel stack" data-pt="ueberblick"><h2 class="h3">Average je Abend</h2>${lineChartSVG(pts)}
      ${pts.length >= 2 ? `<details><summary class="hint">Als Tabelle</summary><table class="mini"><tbody>${pts.map((x) => `<tr><td>${x.label}</td><td>Ø ${fmt1(x.v)}</td><td class="muted">${x.sub}</td></tr>`).join("")}</tbody></table></details>` : ""}</section>
    <section class="panel pkurzliste" data-pt="ueberblick">${kurzListe}</section>
    <section class="panel stack" data-pt="erfolge"><h2 class="h3">Abzeichen <span class="muted" style="font-weight:500">· ${hat} von ${BADGES.length}</span></h2>
      ${hat ? badgeShelf(counts, false, "hat") : `<div class="empty">Noch kein Abzeichen.</div>`}
      ${hat < BADGES.length ? `<details class="pmehr"><summary>${BADGES.length - hat} weitere Abzeichen, die noch fehlen</summary>${badgeShelf(counts, false, "fehlt")}</details>` : ""}</section>
    ${API.mode === "server" ? `<section class="panel stack" id="dsBox" data-pt="pfeile"></section>` : ""}
    <section class="panel stack" id="pcBox" data-pt="pfeile"></section>
    <div class="split" data-pt="wuerfe">
      <section class="panel stack"><h2 class="h3">Wohin die Pfeile fliegen</h2>
        ${ds.total ? `<div class="heatwrap">${heatBoardSVG(ds.fields, ds.dots)}</div>
        <div class="row" style="justify-content:center;gap:14px"><span class="hint"><i class="sw lo"></i>selten</span><span class="hint"><i class="sw hi"></i>oft</span>${ds.dots.length ? einschlagLegende("hint") : ""}<span class="hint">${ds.total} Pfeile · ${pct(ds.miss, ds.total)} daneben</span></div>` : `<div class="empty">Noch keine Pfeile gespeichert.</div>`}
      </section>
      <div class="stack">
        <section class="panel stack"><h2 class="h3">Lieblingsfelder</h2>
          ${top.length ? `<table class="mini"><tbody>${top.map(([k, v]) => `<tr><td>${fname(k)}</td><td>${v}×</td><td class="muted">${pct(v, ds.total)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">Noch nichts.</div>`}
        </section>
        <section class="panel stack"><h2 class="h3">Doppelquote je Feld</h2>
          ${ds.dbl.length ? `<table class="mini"><thead><tr><th>Doppel</th><th>Versuche</th><th>Treffer</th><th>Quote</th></tr></thead><tbody>${ds.dbl.slice(0, 8).map((d) => `<tr><td>${feldLang(d.n, 2)}</td><td>${d.att}</td><td>${d.hit}</td><td><b>${pct(d.hit, d.att)}</b></td></tr>`).join("")}</tbody></table><span class="hint">Ein Versuch ist jeder Pfeil, mit dem man hätte auschecken können.</span>` : `<div class="empty">Noch keine Doppel-Versuche.</div>`}
        </section>
      </div>
    </div>
    <section class="panel stack" data-pt="erfolge"><h2 class="h3">Duell-Bilanz</h2>
      ${opp ? `<div class="chips">${others.map((q) => `<button class="chip" data-opp="${q.id}" aria-pressed="${q.id === opp.id}">${avatar(q.id, q.name, "sm")}${esc(q.name)}</button>`).join("")}</div>${duelCard(duel(games, pid, opp.id), p, opp)}` : `<div class="empty">Noch gegen niemanden gespielt.</div>`}
    </section>
    <section class="panel stack" data-pt="erfolge"><h2 class="h3">Highlights</h2>${hl.length ? `<div class="hlgrid">${hl.map(highlightCard).join("")}</div>` : `<div class="empty">Bei jeder 180 und jedem Finish ab 100 landet hier automatisch ein Foto.</div>`}</section>
  </div>`;
  $("#pPhoto").onclick = () => openPhotoModal(pid, () => VIEWS.profil(pid));
  const reiter = [...view.querySelectorAll(".preiter [data-reiter]")];
  const zeig = (teil, hoch) => {
    UI.profilTeil = teil; view.querySelector(".profil").dataset.teil = teil;
    reiter.forEach((r) => { const an = r.dataset.reiter === teil; r.setAttribute("aria-selected", an); r.tabIndex = an ? 0 : -1; });
    if (hoch) { const l = view.querySelector(".preiter"); if (l) l.scrollIntoView({ block: "start" }); }
  };
  reiter.forEach((r, i) => {
    r.onclick = () => zeig(r.dataset.reiter);
    r.onkeydown = (e) => { const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (!d) return; e.preventDefault(); const n = reiter[(i + d + reiter.length) % reiter.length]; zeig(n.dataset.reiter); n.focus(); };
  });
  view.querySelectorAll(".pkurz[data-zu]").forEach((b) => b.onclick = () => zeig(b.dataset.zu, true));
  dartsetBox(pid, $("#dsBox")); colorBox(pid, $("#pcBox")); gesamtBox(pid, $("#gesamtBox"));
  view.querySelectorAll("[data-opp]").forEach((b) => b.onclick = () => { UI.duel = +b.dataset.opp; VIEWS.profil(pid); });
  bindHighlights(view, hl, () => VIEWS.profil(pid));
};
// Gesamtstatistik ueber alle Boards (nur Spieler mit Konto; kommt vom Dartrunde-Server)
async function gesamtBox(pid, box) {
  if (!box) return;
  let g; try { g = await API.call("GET", "konten/gesamt/" + pid); } catch (e) { return; }
  if (!g || !g.ok || !box.isConnected) return;
  box.hidden = false;
  if (!g.spiele) {
    box.innerHTML = `<h2 class="h3" id="h-gesamt">Über alle Boards</h2><div class="empty">Noch keine Partie mit Konto gespeichert. Nach dem nächsten Spiel steht hier alles, egal an welchem Board.</div>`;
    return;
  }
  const k = (icon, name, v) => `<div class="record"><span class="eyebrow"><i class="ricon">${icon}</i> ${name}</span><span class="v">${v}</span></div>`;
  const tag = (ts) => new Date(ts * 1000).toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" });
  box.innerHTML = `<h2 class="h3" id="h-gesamt">Über alle Boards <span class="muted" style="font-weight:500">· ${g.spiele} ${g.spiele === 1 ? "Spiel" : "Spiele"} an ${g.boards.length} ${g.boards.length === 1 ? "Board" : "Boards"}</span></h2>
    <div class="records">
      ${k("📈", "Average", g.darts ? fmt1(g.average) : "–")}
      ${k("🏆", "Siege", g.siege)}
      ${k("🚀", "180er", g.s180)}
      ${k("🔥", "Höchstes Finish", g.high_finish || "–")}
      ${k("⚡", "Bestes Leg", g.best_leg ? g.best_leg + "<small style=\"font-size:1rem\"> Darts</small>" : "–")}
      ${k("🎯", "Doppelquote", g.checkout_rate ? fmt1(g.checkout_rate) + " %" : "–")}
    </div>
    <div class="panel stack">
    ${g.boards.length > 1 ? `<div class="list">${g.boards.map((b) => `<div class="item"><span class="t"><b>${esc(b.name)}</b> <span class="muted">· ${b.spiele} Spiele · ${b.siege} Siege</span></span><span class="num">Ø ${fmt1(b.average)}</span></div>`).join("")}</div>` : ""}
    <details><summary class="hint">Letzte Partien überall</summary><div class="list">${g.letzte.map((x) => `<div class="item"><span class="t"><b>${x.solo ? "Allein" : x.gewonnen ? "Gewonnen" : "Verloren"}</b> <span class="muted">· ${tag(x.ende)} · ${esc(x.board)}${x.gegner.length ? " · gegen " + x.gegner.map(esc).join(", ") : ""}</span></span><span class="num">Ø ${fmt1(x.average)}</span></div>`).join("")}</div></details></div>`;
}
function duelCard(d, a, b) {
  if (!d.games) return `<div class="empty">Noch kein direktes Duell.</div>`;
  const avA = d.da ? d.pa / d.da * 3 : 0, avB = d.db ? d.pb / d.db * 3 : 0;
  const row = (l, x, y, f = (v) => v) => `<div class="drow"><b class="${x > y ? "lead" : ""}">${f(x)}</b><span>${l}</span><b class="${y > x ? "lead" : ""}">${f(y)}</b></div>`;
  return `<div class="duel"><div class="dhead"><span>${avatar(a.id, a.name, "lg")}${esc(a.name)}</span><span class="vs">gegen</span><span>${esc(b.name)}${avatar(b.id, b.name, "lg")}</span></div>
    ${row("Siege", d.wa, d.wb)}${row("Legs", d.la, d.lb)}${row("Average", avA, avB, fmt1)}
    <div class="dform"><span class="hint">Letzte Duelle</span>${d.last.map((x) => `<i class="${x}">${x === "a" ? esc(a.name[0]) : x === "b" ? esc(b.name[0]) : "–"}</i>`).join("")}</div>
    <span class="hint">${d.games} gemeinsame ${d.games === 1 ? "Partie" : "Partien"}</span></div>`;
}

// ------------------------------------------------------------ Ansicht: Abendwertung (König + Sau des Abends)
VIEWS.abend = async function () {
  const view = $("#view");
  const [games] = await Promise.all([HIST.load(true), loadPlayers()]);
  const list = evenings(games);
  const e = list[0];
  const nm = (id) => (PLAYERS[id] && PLAYERS[id].name) || "?";
  const day = (x) => new Date(x.ts * 1000).toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit" });
  const today = e && e.key === eveningKey(Date.now() / 1000);
  view.innerHTML = `
  <div class="stack">
    <div class="setup-hero"><div class="stack" style="gap:6px"><span class="eyebrow">Abendwertung · ${e ? (today ? "heute" : day(e)) : "noch kein Abend"}</span><h1>König und <em>Sau des Abends</em></h1></div>
      <div class="row">${e && (e.sau || e.vernichter.length) ? `<button class="btn gold big" id="crown">${e.sau ? "🐷" : "🦾"} Jetzt küren</button>` : ""}${e && e.ranked.length ? `<button class="btn big" id="shareEv">Als Bild teilen</button>` : ""}</div></div>
    ${e ? `
    <div class="evtop">
      ${e.king ? `<div class="evcard king">${avatar(e.king.id, nm(e.king.id), "xl")}<span class="eyebrow">👑 König des Abends</span><b>${esc(nm(e.king.id))}</b><span class="muted">Ø ${fmt1(e.king.avg)}</span></div>` : ""}
      ${e.sau ? `<div class="evcard sau">${avatar(e.sau.id, nm(e.sau.id), "xl")}<span class="eyebrow">🐖 Sau des Abends</span><b>${esc(nm(e.sau.id))}</b><span class="muted">Ø ${fmt1(e.sau.avg)}</span></div>` : ""}
      ${!e.sau ? `<div class="empty">Für die Sau des Abends braucht es mindestens drei Spieler mit je ${EVENING_MIN_DARTS} Pfeilen an einem Abend.</div>` : ""}
    </div>
    <section class="panel stack"><h2 class="h3">Tabelle des Abends <span class="muted" style="font-weight:500">· ${e.games} ${e.games === 1 ? "Spiel" : "Spiele"}</span></h2>
      <div class="tablewrap"><table class="evtab"><thead><tr><th>#</th><th class="l">Spieler</th><th>Spiele</th><th>Siege</th><th>Average</th><th>180</th><th>100+</th><th>Höchstes Finish</th></tr></thead><tbody>
      ${e.ranked.map((x, i) => `<tr class="${e.king && x.id === e.king.id ? "is-king" : e.sau && x.id === e.sau.id ? "is-sau" : ""}"><td>${i + 1}</td><td class="n">${avatar(x.id, nm(x.id), "sm")}${esc(nm(x.id))}${e.king && x.id === e.king.id ? " 👑" : ""}${e.sau && x.id === e.sau.id ? " 🐖" : ""}${x.darts < EVENING_MIN_DARTS ? ` <span class="pill">zu wenig Pfeile</span>` : ""}</td><td>${x.games}</td><td>${x.wins}</td><td>${x.darts ? fmt1(x.avg) : "–"}</td><td>${x.s180}</td><td>${x.s100}</td><td>${x.hf || "–"}</td></tr>`).join("")}
      </tbody></table></div></section>` : `<div class="empty">Noch keine Partie gespeichert. Nach dem ersten Spiel des Abends geht es hier los.</div>`}
    ${e && e.elim.length ? `<section class="panel stack"><h2 class="h3"><span class="em" aria-hidden="true">💥</span>Elimination des Abends${e.vernichter.length ? ` <span class="muted" style="font-weight:500">· 🦾 Der Vernichter: ${e.vernichter.map((x) => esc(nm(x.id))).join(" und ")}</span>` : ""}</h2>
      <div class="tablewrap"><table class="evtab evelim"><thead><tr><th>#</th><th class="l">Spieler</th><th>Rück&shy;würfe</th><th>Punkte weg</th><th>Siege</th><th>Selbst zurück</th></tr></thead><tbody>
      ${e.elim.map((x, i) => `<tr class="${e.vernichter.includes(x) ? "is-king" : ""}"><td>${i + 1}</td><td class="n">${avatar(x.id, nm(x.id), "sm")}${esc(nm(x.id))}${e.vernichter.includes(x) ? " 🦾" : ""}</td><td><b>${x.ek}×</b></td><td>${x.ezp}</td><td>${x.ew}/${x.eg}</td><td>${x.eback}×</td></tr>`).join("")}
      </tbody></table></div><span class="hint">Nur Elimination-Spiele mit mehreren Spielern. Rückwürfe: wie oft du jemanden zurück auf Start geschickt hast.</span></section>` : ""}
    ${e ? `<section class="panel stack" id="evHeat"></section>` : ""}
    <section class="panel stack" id="cupBox"></section>
    ${list.length > 1 ? `<section class="panel stack"><h2 class="h3">Frühere Abende</h2><div class="list">${list.slice(1, 13).map((x) => `<div class="item"><span class="t"><b>${day(x)}</b> <span class="muted">· ${x.games} ${x.games === 1 ? "Spiel" : "Spiele"}</span></span><span class="row" style="gap:14px">${x.king ? `<span>👑 ${esc(nm(x.king.id))}</span>` : ""}${x.sau ? `<span>🐖 ${esc(nm(x.sau.id))}</span>` : ""}</span></div>`).join("")}</div></section>` : ""}
  </div>`;
  if ($("#shareEv")) $("#shareEv").onclick = () => shareEvening(e, nm);
  // Treffer-Heatmap des Abends, umschaltbar je Spieler
  const heat = (pid) => {
    const box = $("#evHeat"); if (!box) return;
    const h = eveningHeat(e, pid);
    box.innerHTML = `<h2 class="h3">Wohin geworfen wurde</h2>
      <div class="chips"><button class="chip" data-hp="" aria-pressed="${pid == null}">Alle</button>${e.ranked.map((x) => `<button class="chip" data-hp="${x.id}" aria-pressed="${pid === x.id}">${avatar(x.id, nm(x.id), "sm")}${esc(nm(x.id))}</button>`).join("")}</div>
      ${h.total ? `<div class="heatwrap" style="max-width:min(460px,60vh);margin-inline:auto">${heatBoardSVG(h.fields, h.dots, h.worst)}</div>
      <span class="hint" style="text-align:center">${h.total} Pfeile · je kräftiger das Pink, desto öfter getroffen${h.worst ? ` · 🐽 Ausreißer des Abends: <b>${esc(nm(h.worst.id))}</b>` : ""}</span>` : `<div class="empty">Keine Pfeile.</div>`}`;
    box.querySelectorAll("[data-hp]").forEach((b) => b.onclick = () => heat(b.dataset.hp ? +b.dataset.hp : null));
  };
  heat(null);
  // Quartalspokal
  const curQ = quarterOfKey(eveningKey(Date.now() / 1000));
  const cup = (q) => {
    const box = $("#cupBox"); if (!box) return;
    const t = cupTable(list, q), done = q !== curQ;
    box.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center"><h2 class="h3">🥇 Goldenes Schweinchen <span class="muted" style="font-weight:500">· ${quarterLabel(q)}${done ? "" : " · läuft"}</span></h2>
      <div class="row"><button class="btn ghost" data-q="${prevQuarter(q)}">◀</button>${done ? `<button class="btn ghost" data-q="${q.slice(0, 4) + "-Q" + (+q.slice(6) % 4 + 1)}" ${q.slice(6) === "4" ? `data-q2="${+q.slice(0, 4) + 1}-Q1"` : ""}>▶</button>` : ""}${t.winner ? `<button class="btn gold" id="cupShow">${done ? "Pokalübergabe" : "Zwischenstand zeigen"}</button>` : ""}</div></div>
      ${t.rows.length ? `<div class="tablewrap"><table class="cuptab"><thead><tr><th>#</th><th class="l">Spieler</th><th>Punkte</th><th>Abende</th><th>Siege</th><th>👑</th><th>Ø</th></tr></thead><tbody>
      ${t.rows.map((r, i) => `<tr class="${i === 0 && t.winner ? "is-king" : ""}"><td>${i + 1}</td><td class="n">${avatar(r.id, nm(r.id), "sm")}${esc(nm(r.id))}${i === 0 && t.winner ? (done ? " 🥇" : `<span class="cupvorn"> · vorne</span>`) : ""}</td><td><b>${r.pts}</b></td><td>${r.abende}</td><td>${r.siege}</td><td>${r.koenig}</td><td>${fmt1(r.avg)}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">In diesem Quartal wurde noch nicht gespielt.</div>`}
      <span class="hint">Punkte pro Abend: dabei ${CUP_PTS.abend} · jeder Sieg ${CUP_PTS.sieg} · König des Abends ${CUP_PTS.koenig}. Bei Gleichstand zählt der Average. Der Sieger trägt das 🥇 ein Quartal lang neben seinem Namen.</span>`;
    box.querySelectorAll("[data-q]").forEach((b) => b.onclick = () => cup(b.dataset.q2 || b.dataset.q));
    const cs = box.querySelector("#cupShow");
    if (cs) cs.onclick = () => { if (isPhone()) { remoteSend({ type: "cup", q }).then(() => toast("Die Show läuft auf dem TV")); return; } cupCeremony(t, nm, done); };
  };
  // Neues Quartal und der Pokal wurde noch nicht uebergeben: direkt das alte Quartal zeigen
  const pq = prevQuarter(curQ), shown = store("dartrunde.cupShown");
  cup(cupTable(list, pq).winner && shown !== pq ? pq : curQ);
  if ($("#crown")) $("#crown").onclick = () => {
    if (isPhone()) { remoteSend({ type: "ceremony" }).then(() => toast("Die Show läuft auf dem TV")); return; }
    ceremony(e, nm);
  };
};

/** Pokaluebergabe Goldenes Schweinchen: Platz 3, Platz 2, Trommelwirbel, Sieger. */
function cupCeremony(t, nm, done) {
  closeModal();
  if (done) store("dartrunde.cupShown", t.q);
  const el = document.createElement("div");
  el.className = "showtime ceremony cup"; el.setAttribute("role", "status");
  document.body.appendChild(el);
  const timers = [];
  const close = () => { timers.forEach(clearTimeout); el.remove(); removeEventListener("keydown", onKey, true); };
  const onKey = (ev) => { if (["Escape", "Enter", " "].includes(ev.key)) { ev.preventDefault(); ev.stopPropagation(); close(); } };
  addEventListener("keydown", onKey, true); el.onclick = close;
  const stage = (html) => { el.innerHTML = `<div class="st">${html}</div>`; };
  const at = (ms, f) => timers.push(setTimeout(f, ms));
  const r = t.rows;
  stage(`<div class="sub">${done ? "Pokalübergabe" : "Zwischenstand"} · ${quarterLabel(t.q)}</div><div class="big">Das Goldene Schweinchen</div><div class="sub">${t.evenings} ${t.evenings === 1 ? "Abend" : "Abende"} · ${r.length} Spieler</div>`); Sound.drum(2);
  let ms = 3200;
  for (const i of [2, 1]) if (r[i]) {
    const x = r[i];
    at(ms, () => { stage(`<span class="eyebrow">Platz ${i + 1}</span>${avatar(x.id, nm(x.id), "xl")}<div class="big">${esc(nm(x.id))}</div><div class="sub">${x.pts} Punkte</div>`); Sound.pop(); FX.confetti(60); });
    ms += 3400;
  }
  at(ms, () => { stage(`<div class="sub">Und ${done ? "das Goldene Schweinchen geht an" : "vorne liegt"} …</div><div class="big">🐽</div>`); Sound.drum(2.6); });
  ms += 3000;
  const w = r[0];
  at(ms, () => {
    stage(`<div class="cupicon">🏆</div><span class="eyebrow">${done ? "Goldenes Schweinchen" : "Vorne im Quartal"}</span>${avatar(w.id, nm(w.id), "xl")}<div class="big">${esc(nm(w.id))}</div><div class="sub">${w.pts} Punkte · ${w.siege} Siege · ${w.koenig}× König des Abends</div><span class="hint">Antippen oder Enter zum Schließen</span>`);
    Sound.fanfare(); FX.confetti(360, ["#ffd23f", "#ffe58a", "#ff9ad9", "#ffffff"]); FX.fireworks(6); API.wled("matchwin");
    Caller.call(done ? "pokal" : "pokal_vorne", { p: { id: w.id, name: nm(w.id) } });
  });
  at(ms + 16000, close);
}
/** Die grosse Kuerung auf dem TV: erst der Koenig, dann (Trommelwirbel) die Sau. */
function ceremony(e, nm, then) {
  closeModal();
  const el = document.createElement("div");
  el.className = "showtime ceremony"; el.setAttribute("role", "status");
  document.body.appendChild(el);
  let timers = [];
  let done = false;
  const close = () => { if (done) return; done = true; timers.forEach(clearTimeout); el.remove(); removeEventListener("keydown", onKey, true); if (then) then(); };
  const onKey = (ev) => { if (["Escape", "Enter", " "].includes(ev.key)) { ev.preventDefault(); ev.stopPropagation(); close(); } };
  addEventListener("keydown", onKey, true); el.onclick = close;
  const stage = (html) => { el.innerHTML = `<div class="st">${html}</div>`; };
  const at = (ms, f) => timers.push(setTimeout(f, ms));
  stage(`<div class="sub">Die Abendwertung</div><div class="big">Trommelwirbel …</div>`); Sound.drum(2.2);
  let ms = 2400;
  if (e.king) {
    at(ms, () => {
      stage(`${FX.pigSVG("checkout")}<span class="eyebrow">König des Abends</span>${avatar(e.king.id, nm(e.king.id), "xl")}<div class="big">${esc(nm(e.king.id))}</div><div class="sub">Ø ${fmt1(e.king.avg)} · Hut ab!</div>`);
      Sound.fanfare(); FX.confetti(240); FX.fireworks(4); Caller.call("koenig", { p: { id: e.king.id, name: nm(e.king.id) } });
    });
    ms += 5000;
  }
  const vern = e.vernichter || [];
  if (e.sau) {
    at(ms, () => { stage(`<div class="sub">Und die Sau des Abends ist …</div><div class="big">🐽</div>`); Sound.drum(2.4); });
    ms += 2600;
    at(ms, () => {
      stage(`${FX.pigSVG("sau")}<span class="eyebrow">Sau des Abends</span>${avatar(e.sau.id, nm(e.sau.id), "xl")}<div class="big">${esc(nm(e.sau.id))}</div><div class="sub">Ø ${fmt1(e.sau.avg)} · Oink! Nächstes Mal wird alles besser.</div>${vern.length ? "" : `<span class="hint">Antippen oder Enter zum Schließen</span>`}`);
      Sound.oink(); FX.confetti(320, ["#ff9ad9", "#ff4fc0", "#ffc4e8", "#8a5a3c"]); Caller.call("sau", { p: { id: e.sau.id, name: nm(e.sau.id) } });
    });
    ms += 6000;
  }
  // Elimination: Der Vernichter (meiste Rueckwuerfe des Abends)
  if (vern.length) {
    at(ms, () => { stage(`<div class="sub">Und jetzt zur Elimination …</div><div class="big">🦾</div>`); Sound.drum(2.4); });
    ms += 2600;
    at(ms, () => {
      const w = vern[0], names = vern.map((x) => esc(nm(x.id))).join(" und ");
      stage(`<span class="eyebrow">🦾 Der Vernichter</span>${vern.map((x) => avatar(x.id, nm(x.id), "xl")).join("")}<div class="big">${names}</div><div class="sub">${w.ek}× zurück auf Start geschickt · ${w.ezp} Punkte weggenommen · Keiner war sicher.</div><span class="hint">Antippen oder Enter zum Schließen</span>`);
      Sound.fanfare(); FX.confetti(300, ["#ff3b3b", "#ff9a3b", "#c0c8d0", "#ffffff"]); FX.fireworks(5);
      Caller.call("vernichter", { p: { id: w.id, name: vern.map((x) => nm(x.id)).join(" und ") } });
    });
    ms += 6500;
  }
  at(ms + 4000, close);
}

