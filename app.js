// Videobot – Handy-App für den Weltschnipsel-Bot.
// Spricht direkt mit der GitHub-API. Der Zugangsschlüssel (Token) wird nur auf diesem Gerät gespeichert.
"use strict";

const API = "https://api.github.com";
const S = {
  token: localStorage.getItem("vb_token") || "",
  repo: localStorage.getItem("vb_repo") || "Julienhmnn/weltschnipsel",
  branch: "main",
  tab: localStorage.getItem("vb_tab") || "ideen",  // zuletzt offener Reiter: Neuladen bleibt auf dieser Seite
  ideenSha: null,
  ideen: [],
  plattform: "alle",
  ideenFilter: "Vorschlag",
  kanal: localStorage.getItem("vb_kanal") || "",  // "" = Weltschnipsel, sonst Kennung eines weiteren Kanals
  kanaele: [],
};
const $ = s => document.querySelector(s);
const esc = t => String(t ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- Hilfsfunktionen ----------
function toast(text, fehler = false, aktion = null) {  // aktion: {text, fn}, z. B. „Rückgängig“
  const t = $("#toast");
  t.textContent = text;
  t.className = fehler ? "fehler" : "";
  if (aktion) {
    const b = document.createElement("button");
    b.textContent = aktion.text;
    b.onclick = () => { t.hidden = true; aktion.fn(); };
    t.append(b);
  }
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), fehler ? 6000 : aktion ? 5000 : 2500);
}

// ---------- Kanäle ----------
// Weltschnipsel benutzt die Dateien wie bisher. Ein weiterer Kanal hat seine unter kanaele/<kennung>/ und eigene
// Branches vorschau-<kennung> (Videos). Die Laptop-Warteschlange (Branch "auftraege") teilen sich alle Kanäle.
const K = pfad => S.kanal ? `kanaele/${S.kanal}/${pfad}` : pfad;
const VB = () => S.kanal ? `vorschau-${S.kanal}` : "vorschau";
const meinAuftrag = a => (a.kanal || "") === S.kanal;
const mitKanal = inputs => S.kanal ? { ...inputs, kanal: S.kanal } : inputs;
const kanalName = () => (S.kanaele.find(x => x.id === S.kanal) || {}).name || (S.kanal || "Weltschnipsel");

// ---------- Zwischenspeicher ----------
// Jede GitHub-Antwort wird auf dem Handy gemerkt. Ein Reiter erscheint dadurch sofort mit dem letzten Stand,
// danach fragt die App bei GitHub nach, ob sich etwas geändert hat (mit ETag: kostet kaum Daten und kein Limit).
const ZS_KEY = "vb_zwischenspeicher";
const ZS = (() => { try { return JSON.parse(localStorage.getItem(ZS_KEY)) || {}; } catch (_) { return {}; } })();
let zsTimer;
function zsSpeichern() {
  clearTimeout(zsTimer);
  zsTimer = setTimeout(() => {
    try { localStorage.setItem(ZS_KEY, JSON.stringify(ZS)); }
    catch (_) { try { localStorage.removeItem(ZS_KEY); } catch (__) { /* egal */ } }
  }, 400);
}
// Wird geworfen, wenn eine Seite nicht (mehr) zeichnen soll: anderer Reiter gewählt, nichts geändert oder noch nichts gemerkt.
class Abbruch extends Error {}
const unterwegs = {};
function holen(pfad) {  // GET mit ETag; gleichzeitige Anfragen an dieselbe Adresse teilen sich eine
  if (!unterwegs[pfad]) unterwegs[pfad] = (async () => {
    const alt = ZS[pfad];
    const r = await fetch(API + pfad, {
      cache: "no-store",
      headers: {
        Authorization: "Bearer " + S.token,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        ...(alt && alt.etag ? { "If-None-Match": alt.etag } : {}),
      },
    });
    if (r.status === 304 && alt) return { eintrag: alt, neu: false };
    if (!r.ok && r.status !== 404) {
      let msg = r.status + "";
      try { msg += " " + (await r.json()).message; } catch (_) {}
      const e = new Error(msg);
      e.status = r.status;
      throw e;
    }
    const text = await r.text();
    const eintrag = r.ok ? { etag: r.headers.get("ETag") || "", text } : { status: 404, text };
    const neu = !alt || alt.status !== eintrag.status || alt.text !== text;
    ZS[pfad] = eintrag;
    zsSpeichern();
    return { eintrag, neu };
  })().finally(() => delete unterwegs[pfad]);
  return unterwegs[pfad];
}
function auspacken(eintrag) {
  if (eintrag.status === 404) {
    let msg = "404";
    try { msg += " " + JSON.parse(eintrag.text).message; } catch (_) {}
    const e = new Error(msg);
    e.status = 404;
    throw e;
  }
  return JSON.parse(eintrag.text);
}

// k = Lauf einer Seite (siehe zeige). k.nurCache: nur Gemerktes nehmen. Sonst live fragen und k.neu setzen, wenn sich etwas geändert hat.
async function gh(pfad, { methode = "GET", body, roh = false, k = null } = {}) {
  if (methode === "GET" && !roh) {
    if (k && k.nurCache) {
      if (!ZS[pfad]) throw new Abbruch("noch nichts gemerkt");
      return auspacken(ZS[pfad]);
    }
    const { eintrag, neu } = await holen(pfad);
    if (neu && k) k.neu = true;
    return auspacken(eintrag);
  }
  const r = await fetch(API + pfad, {
    method: methode,
    cache: "no-store",
    headers: {
      Authorization: "Bearer " + S.token,
      Accept: roh ? "application/vnd.github.raw" : "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) {
    let msg = r.status + "";
    try { msg += " " + (await r.json()).message; } catch (_) {}
    const e = new Error(msg);
    e.status = r.status;
    throw e;
  }
  if (roh) return r;
  return r.status === 204 ? null : r.json();
}

const b64zuText = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), c => c.charCodeAt(0)));
function textZuB64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function dateiLesen(pfad, ref = S.branch, k = null) {
  const d = await gh(`/repos/${S.repo}/contents/${pfad}?ref=${encodeURIComponent(ref)}`, { k });
  return { text: b64zuText(d.content), sha: d.sha };
}
async function dateiSchreiben(pfad, text, sha, nachricht, branch = S.branch) {
  const d = await gh(`/repos/${S.repo}/contents/${pfad}`, {
    methode: "PUT",
    body: { message: nachricht, content: textZuB64(text), sha, branch },
  });
  return d.content.sha;
}

// CSV (wie Pythons csv-Modul)
function csvLesen(text) {
  const zeilen = []; let feld = "", zeile = [], inQ = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') { feld += '"'; i++; }
      else if (c === '"') inQ = false;
      else feld += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { zeile.push(feld); feld = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      zeile.push(feld); zeilen.push(zeile); zeile = []; feld = "";
    } else feld += c;
  }
  if (feld !== "" || zeile.length) { zeile.push(feld); zeilen.push(zeile); }
  const kopf = zeilen.shift() || [];
  return zeilen.filter(z => z.some(x => x !== "")).map(z => Object.fromEntries(kopf.map((k, i) => [k, z[i] ?? ""])));
}
const SPALTEN = ["id", "idee", "status", "erstellt", "produziert", "notiz", "serie"];
function csvSchreiben(liste) {
  const f = v => (/[",\r\n]/.test(v = String(v ?? "")) ? '"' + v.replace(/"/g, '""') + '"' : v);
  return [SPALTEN.join(","), ...liste.map(i => SPALTEN.map(s => f(i[s])).join(","))].join("\r\n") + "\r\n";
}

const datumDe = iso => iso ? new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
const zahl = v => v == null ? "–" : Number(v) >= 10000 ? (Number(v) / 1000).toFixed(1).replace(".", ",") + " Tsd." : Number(v).toLocaleString("de-DE", { maximumFractionDigits: 1 });

// ---------- Anmeldung ----------
function anmeldeSeite(fehler = "") {
  $("#titel").textContent = "Willkommen";
  $("#tabs").hidden = true;
  $("#inhalt").innerHTML = `
    <div class="karte">
      <p><b>Willkommen!</b> Verbinde die App einmalig mit deinem GitHub-Projekt.</p>
      ${fehler ? `<p style="color:var(--rot)">${esc(fehler)}</p>` : ""}
      <label>Repository (benutzername/weltschnipsel)</label>
      <input id="repo" placeholder="Julienhmnn/weltschnipsel" autocapitalize="off" autocorrect="off" value="${esc(S.repo)}">
      <label>GitHub-Token (beginnt mit github_pat_)</label>
      <input id="token" type="password" placeholder="github_pat_…" autocapitalize="off" autocorrect="off">
      <p class="klein">Der Token wird nur auf diesem Handy gespeichert und nur an GitHub gesendet.
      Wie du ihn erstellst, steht in der Anleitung (Abschnitt „Handy-App“).</p>
      <button class="b haupt" id="anmelden">Verbinden</button>
    </div>`;
  $("#anmelden").onclick = async () => {
    S.repo = $("#repo").value.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
    S.token = $("#token").value.trim();
    try {
      await start(true);
      localStorage.setItem("vb_repo", S.repo);
      localStorage.setItem("vb_token", S.token);
    } catch (e) {
      anmeldeSeite("Verbindung fehlgeschlagen: " + e.message + ". Stimmen Repository-Name und Token?");
    }
  };
}

async function start(live = false) {
  const pfad = `/repos/${S.repo}`;
  const setzen = repo => { S.branch = repo.default_branch; kanaeleLaden().catch(() => {}); };
  kanalAnzeigen();
  if (!live && ZS[pfad] && !ZS[pfad].status) {
    // Gemerkten Stand sofort nehmen, im Hintergrund prüfen, ob der Token noch gilt
    setzen(auspacken(ZS[pfad]));
    gh(pfad).then(setzen).catch(e => { if (e.status === 401) anmeldeSeite("Der Token ist ungültig oder abgelaufen."); });
  } else setzen(await gh(pfad));
  $("#tabs").hidden = false;
  if (!SEITEN[S.tab]) S.tab = "ideen";
  await zeige(S.tab);
  scrollWiederherstellen();
  setTimeout(vorladen, 300);
}

// ---------- Kanal wählen ----------
// Kanäle = Weltschnipsel + jeder Ordner kanaele/<kennung>/ mit config.yaml (Name steht dort unter kanal_name)
async function kanaeleLaden() {
  let ordner = [];
  try { ordner = (await gh(`/repos/${S.repo}/contents/kanaele?ref=${S.branch}`)).filter(d => d.type === "dir" && /^[a-z][a-z0-9_]{1,29}$/.test(d.name)); }
  catch (e) { if (e.status !== 404) throw e; }
  const weitere = await Promise.all(ordner.map(async d => {
    try {
      const c = await dateiLesen(`kanaele/${d.name}/config.yaml`);
      const name = (c.text.match(/^kanal_name:\s*"?([^"\n#]*?)"?\s*(#.*)?$/m) || [])[1] || d.name;
      return { id: d.name, name };
    } catch (e) { return { id: d.name, name: d.name }; }  // Name gerade nicht lesbar: Kanal trotzdem behalten
  }));
  S.kanaele = [{ id: "", name: "Weltschnipsel" }, ...weitere.filter(Boolean)];
  if (S.kanal && !S.kanaele.some(x => x.id === S.kanal)) kanalWechseln("");
  else kanalAnzeigen();
}
// Kopf und Farben passend zum Kanal: Weltschnipsel mit Schnipp, jeder weitere Kanal mit eigenem Buchstaben und Farbe
function kanalAnzeigen() {
  const name = kanalName();
  $("#marke").innerHTML = `${esc(name)} <span aria-hidden="true">▾</span>`;
  document.documentElement.classList.toggle("zweitkanal", !!S.kanal);
  $("#logoBuchstabe").textContent = name.trim().charAt(0).toUpperCase() || "?";
  logoZeigen(S.kanal ? localStorage.getItem("vb_logo_" + S.kanal) : "schnipp-kopf.jpg");
  document.title = S.kanal ? `Videobot · ${name}` : "Videobot";
  if (S.kanal) logoLaden(S.kanal);
}
// Kanalbild: kanaele/<kennung>/logo.png im Repo (gemerkt auf dem Handy), sonst der Anfangsbuchstabe
function logoZeigen(src) {
  if (src) $("#logoBild").src = src;
  $("#logoBild").hidden = !src;
  $("#logoBuchstabe").hidden = !!src;
}
async function logoLaden(k) {
  try {
    const r = await fetch(`${API}/repos/${S.repo}/contents/kanaele/${k}/logo.png?ref=${encodeURIComponent(S.branch)}`, {
      cache: "no-store", headers: { Authorization: "Bearer " + S.token, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" } });
    if (r.status === 404) { localStorage.removeItem("vb_logo_" + k); if (S.kanal === k) logoZeigen(null); return; }
    if (!r.ok) return;
    const blob = await r.blob();
    const url = await new Promise((fertig, fehler) => {
      const l = new FileReader(); l.onload = () => fertig(l.result); l.onerror = fehler; l.readAsDataURL(new Blob([blob], { type: "image/png" }));
    });
    try { localStorage.setItem("vb_logo_" + k, url); } catch (e) { /* Speicher voll: nur jetzt zeigen */ }
    if (S.kanal === k) logoZeigen(url);
  } catch (e) { /* offline: gemerktes Bild bleibt */ }
}
function kanalWechseln(id) {
  if (id === S.kanal) return;
  S.kanal = id;
  if (id) localStorage.setItem("vb_kanal", id); else localStorage.removeItem("vb_kanal");
  Object.assign(S, { ideen: [], ideenSha: null, ideenFilter: "Vorschlag", ideenLaeuft: false, statistik: null, hookGedaechtnis: undefined, beispiele: [], videotyp: null, format: null, videotypLaeuft: false });
  zuletztVorgeladen = 0;
  kanalAnzeigen();
  if (!$("#tabs").hidden) { zeige(S.tab); setTimeout(vorladen, 300); }
}
function kanalWahlZeigen() {
  if ($("#kanalWahl")) return $("#kanalWahl").remove();
  if (!S.kanaele.length) S.kanaele = [{ id: "", name: "Weltschnipsel" }];
  const box = document.createElement("div");
  box.id = "kanalWahl";
  box.innerHTML = S.kanaele.map(x => `<button class="b ${x.id === S.kanal ? "ok" : ""}" data-kanal="${esc(x.id)}">${x.id ? "🎬" : "🌍"} ${esc(x.name)}</button>`).join("")
    + `<details><summary>＋ Neuen Kanal anlegen</summary>
        <label>Name (so heißt er in der App)</label><input id="nkName" placeholder="z. B. Fakt-Fabrik">
        <label>Kennung (klein, ohne Leerzeichen, auch für die Schlüssel)</label><input id="nkId" placeholder="faktfabrik" autocapitalize="off" autocorrect="off">
        <div class="zeile"><button class="b haupt" id="nkAnlegen">Kanal anlegen</button></div></details>`;
  $("header").after(box);
  box.querySelectorAll("[data-kanal]").forEach(b => b.onclick = () => { box.remove(); kanalWechseln(b.dataset.kanal); });
  $("#nkName").oninput = () => { if (!$("#nkId").dataset.selbst) $("#nkId").value = $("#nkName").value.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "").slice(0, 30); };
  $("#nkId").oninput = () => { $("#nkId").dataset.selbst = "1"; };
  $("#nkAnlegen").onclick = async e => {
    const name = $("#nkName").value.trim(), id = $("#nkId").value.trim().toLowerCase();
    if (!name) return toast("Bitte einen Namen eingeben.", true);
    if (!/^[a-z][a-z0-9_]{1,29}$/.test(id) || id === "weltschnipsel") return toast("Kennung: nur Kleinbuchstaben, Ziffern und _, 2 bis 30 Zeichen.", true);
    if (S.kanaele.some(x => x.id === id)) return toast("Diesen Kanal gibt es schon.", true);
    e.target.disabled = true; e.target.textContent = "Wird angelegt …";
    try {
      await kanalAnlegen(id, name);
      box.remove();
      await kanaeleLaden();
      kanalWechseln(id);
      toast(`Kanal „${name}“ angelegt. Trag als Nächstes BUFFER_API_KEY_${id.toUpperCase()} bei GitHub ein.`);
    } catch (err) { toast("Anlegen fehlgeschlagen: " + err.message, true); e.target.disabled = false; e.target.textContent = "Kanal anlegen"; }
  };
}
async function kanalAnlegen(id, name) {
  let vorlage;
  try { vorlage = (await dateiLesen("kanaele/vorlage.yaml")).text; }
  catch (e) { throw new Error("Die Kanal-Vorlage fehlt im Repo (kanaele/vorlage.yaml). Ist das Kanal-Update schon übernommen?"); }
  const ordner = `kanaele/${id}`;
  await dateiSchreiben(`${ordner}/ideen.csv`, SPALTEN.join(",") + "\r\n", undefined, `App: Kanal ${name} angelegt (Ideen)`);
  await dateiSchreiben(`${ordner}/beispiele.json`, "[]\n", undefined, `App: Kanal ${name} angelegt (Beispiele)`);
  await dateiSchreiben(`${ordner}/daten/.gitkeep`, "", undefined, `App: Kanal ${name} angelegt (Daten)`);
  // config.yaml zuletzt: erst damit zählt der Ordner als Kanal
  await dateiSchreiben(`${ordner}/config.yaml`, vorlage.replace(/^kanal_name:.*$/m, `kanal_name: ${JSON.stringify(name)}`), undefined, `App: Kanal ${name} angelegt`);
}
document.addEventListener("click", e => {
  if (e.target.closest(".marke") && S.token && !$("#tabs").hidden) kanalWahlZeigen();
  else if ($("#kanalWahl") && !e.target.closest("#kanalWahl")) $("#kanalWahl").remove();
});

// Daten aller Reiter im Hintergrund holen, damit sie beim Wechseln sofort da sind
let zuletztVorgeladen = 0;
function vorladen() {
  if (!S.token || Date.now() - zuletztVorgeladen < 60000) return;
  zuletztVorgeladen = Date.now();
  const leise = p => p.catch(() => {});
  leise(dateiLesen(K("ideen.csv")));
  leise(gh(`/repos/${S.repo}/actions/runs?per_page=15`));
  leise(dateiLesen("laptop.json", "auftraege"));
  leise(dateiLesen("auftraege.json", "auftraege"));
  leise(dateiLesen("index.json", VB()));
  leise(dateiLesen(K("config.yaml")));
  leise(neuesteAuswertung().then(d => d && dateiLesen(d.path)));
}

// Kommt die App aus dem Hintergrund zurück: aktuellen Reiter still prüfen und den Rest vorladen
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !S.token || $("#tabs").hidden) return;
  if (Date.now() - zuletztVorgeladen > 60000) { zeige(S.tab, { still: true }); vorladen(); }
});

// Beim Neuladen (Ziehen nach unten) auch die Scroll-Position auf der Seite behalten
addEventListener("pagehide", () => {
  try { sessionStorage.setItem("vb_scroll", JSON.stringify({ tab: S.tab, kanal: S.kanal, y: window.scrollY })); } catch (_) { /* egal */ }
});
function scrollWiederherstellen() {
  try {
    const g = JSON.parse(sessionStorage.getItem("vb_scroll") || "null");
    sessionStorage.removeItem("vb_scroll");
    if (g && g.tab === S.tab && g.kanal === S.kanal && g.y > 0) requestAnimationFrame(() => window.scrollTo(0, g.y));
  } catch (_) { /* egal */ }
}

// ---------- Tabs ----------
// Nutzer tippt gerade, schaut ein Video oder hat etwas aufgeklappt: dann nicht unter ihm neu zeichnen
const beschaeftigt = () => {
  const a = document.activeElement;
  return !!(a && a.matches && a.matches("#inhalt input, #inhalt textarea, #inhalt select"))
    || !!document.querySelector("#inhalt video, #inhalt img:not(.deko), #inhalt details[open]");
};

S.zeigeNr = 0;
function lauf(tab, nr, nurCache, nurBeiAenderung) {
  return {
    tab, nr, nurCache, nurBeiAenderung, neu: false, scroll: null,
    // vor jedem Zeichnen von #inhalt aufrufen: bricht ab, wenn inzwischen ein anderer Reiter gewählt ist
    zeichnen() {
      if (S.tab !== this.tab || S.zeigeNr !== this.nr) throw new Abbruch("veraltet");
      if (this.nurBeiAenderung) {
        if (!this.neu || beschaeftigt()) throw new Abbruch("unverändert");
        this.scroll = window.scrollY;
      }
    },
  };
}

// Reiter anzeigen. Ablauf: 1. sofort mit gemerkten Daten zeichnen, 2. live nachfragen und nur bei Änderungen neu zeichnen.
// frisch: gemerkte Daten überspringen (nach eigenen Änderungen). still: nur prüfen, „Lädt …“ nie zeigen.
async function zeige(tab, { frisch = false, still = false } = {}) {
  const nr = ++S.zeigeNr;
  const tabs = [...document.querySelectorAll("nav button")].map(b => b.dataset.tab);
  const richtung = still || tab === S.tab ? 0 : Math.sign(tabs.indexOf(tab) - tabs.indexOf(S.tab));
  S.tab = tab;
  try { localStorage.setItem("vb_tab", tab); } catch (_) { /* egal */ }
  document.querySelectorAll("nav button").forEach(b => b.classList.toggle("aktiv", b.dataset.tab === tab));
  $("#titel").textContent = $(`nav button[data-tab="${tab}"]`)?.textContent.trim() || "Videobot";
  let sichtbar = still;
  if (!frisch && !still) {
    try { await SEITEN[tab](lauf(tab, nr, true, false)); sichtbar = true; }
    catch (e) { /* nichts gemerkt oder Fehler: live laden */ }
    if (nr !== S.zeigeNr) return;
  }
  if (!sichtbar) $("#inhalt").innerHTML = `<p class="leer">Lädt …</p>`;
  if (!still) window.scrollTo(0, 0);
  // erst wenn der neue Inhalt steht, sanft hineingleiten (vorher würde der alte Inhalt animiert und dann ersetzt)
  if (richtung) {
    const m = $("main");
    m.classList.remove("rein-links", "rein-rechts"); void m.offsetWidth;
    m.classList.add(richtung > 0 ? "rein-links" : "rein-rechts");
  }
  const k = lauf(tab, nr, false, sichtbar);
  try {
    await SEITEN[tab](k);
    if (k.scroll !== null) window.scrollTo(0, k.scroll);
  } catch (e) {
    if (e instanceof Abbruch || nr !== S.zeigeNr) return;
    if (e.status === 401) return anmeldeSeite("Der Token ist ungültig oder abgelaufen.");
    if (sichtbar) return still ? undefined : toast("Keine Verbindung, du siehst den letzten Stand.", true);
    $("#inhalt").innerHTML = `<div class="karte">Fehler: ${esc(e.message)}</div>`;
  }
}

const SEITEN = {
  // ----- Ideen -----
  async ideen(k) {
    const leise = p => p.catch(e => { if (e instanceof Abbruch) throw e; return null; });
    const [d, b, v, f] = await Promise.all([
      dateiLesen(K("ideen.csv"), S.branch, k),
      S.kanal ? leise(dateiLesen(K("beispiele.json"), S.branch, k)) : null,
      S.kanal ? leise(dateiLesen(K("daten/wissen/videotyp.json"), S.branch, k)) : null,
      S.kanal ? leise(dateiLesen(K("daten/wissen/format.json"), S.branch, k)) : null,
    ]);
    k.zeichnen();
    S.ideen = csvLesen(d.text);
    S.ideenSha = d.sha;
    try { S.beispiele = b ? JSON.parse(b.text) : []; } catch (e) { S.beispiele = []; }
    try { S.videotyp = v ? JSON.parse(v.text) : null; } catch (e) { S.videotyp = null; }
    try { S.format = f ? JSON.parse(f.text) : null; } catch (e) { S.format = null; }
    const gemerkt = vtGemerkt();
    S.videotypLaeuft = gemerkt && Date.now() - gemerkt.start < VT_MAX ? gemerkt : false;
    ideenZeichnen();
    if (S.kanal) videotypPruefen().then(lauf => {
      const neu = lauf && lauf !== "fertig" ? lauf : false;
      if (!!neu !== !!S.videotypLaeuft || lauf === "fertig") { S.videotypLaeuft = neu; if (S.tab === "ideen") zeige("ideen", { frisch: true }); }
    }).catch(() => {});
  },

  // ----- Läufe -----
  async laeufe(k) {
    // alles gleichzeitig holen statt nacheinander
    const [runsAntwort, , auftraegeDatei] = await Promise.all([
      gh(`/repos/${S.repo}/actions/workflows/woechentlich.yml/runs?per_page=1`, { k }).catch(e => { if (e instanceof Abbruch) throw e; return { workflow_runs: [] }; }),
      laptopLaden(k),
      dateiLesen("auftraege.json", "auftraege", k).catch(() => null),
    ]);
    const letzte = runsAntwort.workflow_runs[0];
    const auswertungStatus = !letzte ? ""
      : letzte.status !== "completed" ? `<span class="status s-laeuft">läuft …</span>`
      : letzte.conclusion === "success" ? `<span class="status s-freigegeben">${datumDe(letzte.created_at)} ✓</span>`
      : `<a class="status s-fehler" href="${esc(letzte.html_url)}" target="_blank" rel="noopener">Fehler ${datumDe(letzte.created_at)}</a>`;
    let auftraege = [];
    try { auftraege = JSON.parse(auftraegeDatei.text).filter(meinAuftrag).slice(-5).reverse(); } catch (e) { /* noch keine */ }
    const freigegeben = (S.ideen || []).filter(i => i.status.toLowerCase() === "freigegeben").length;
    const lapStatus = !S.laptop ? `<span class="status s-produziert">noch nie gestartet</span>`
      : laptopOnline() ? `<span class="status s-freigegeben">${S.laptop.status === "arbeitet" ? "arbeitet …" : "online"}</span>`
      : `<span class="status s-fehler">offline</span>`;
    const aStatus = { neu: ["produziert", "wartet"], laeuft: ["laeuft", "läuft …"], fertig: ["freigegeben", "fertig ✓"], fehler: ["fehler", "Fehler ✕"] };
    k.zeichnen();
    $("#inhalt").innerHTML = `
      <div class="karte">
        <div class="schalter"><b>💻 Laptop</b>${lapStatus}</div>
        <div id="lapFortschritt">${laptopFortschritt()}</div>
        <div class="klein" style="margin:6px 0">Der Laptop baut die animierten Rohschnitte im Hintergrund. Starte dort „Videobot starten“. Aufträge warten, bis er online ist.</div>
        <label>Wie viele freigegebene Ideen? (${freigegeben} bereit)</label>
        <select id="lapAnzahl">${[1, 2, 3, 5].map(n => `<option>${n}</option>`).join("")}</select>
        <div class="zeile"><button class="b haupt" id="lapStart">▶ Auf dem Laptop vorproduzieren</button></div>
        <details><summary>Testvideo mit eigener Idee (Laptop)</summary>
          <input id="lapTestIdee" placeholder="z. B. Warum ist der Himmel blau?">
          <div class="zeile"><button class="b" id="lapTest">Testvideo auf dem Laptop</button></div>
        </details>
        ${auftraege.length ? `<h2 style="margin-top:10px">Letzte Aufträge</h2>` + auftraege.map(a => `<div class="schalter klein"><span>${esc(AUFTRAG_NAMEN[a.art] || a.art)}${a.anzahl ? " ×" + esc(a.anzahl) : ""}${a.idee ? ": " + esc(a.idee) : ""} · ${datumDe(a.erstellt)}</span><span class="status s-${(aStatus[a.status] || aStatus.neu)[0]}">${(aStatus[a.status] || aStatus.neu)[1]}</span></div>${a.meldung ? `<div class="klein">⚠️ ${esc(a.meldung)}</div>` : ""}`).join("") : ""}
      </div>
      <h2>Auswertung</h2>
      <div class="karte">
        <div class="schalter"><b>📊 Statistik und Helfer</b>${auswertungStatus}</div>
        <div class="klein" style="margin-top:4px">Holt die Aufrufe von YouTube und schreibt Wochenplan, Profil-Tipps und Antwort-Entwürfe. Läuft von selbst montags und donnerstags.</div>
        <div class="zeile"><button class="b" id="jetztAuswertung" ${letzte && letzte.status !== "completed" ? "disabled" : ""}>Auswertung jetzt starten</button></div>
      </div>`;
    const starte = async (datei, inputs, btn) => {
      btn.disabled = true;
      try {
        await gh(`/repos/${S.repo}/actions/workflows/${datei}/dispatches`, { methode: "POST", body: { ref: S.branch, inputs } });
        toast("Auswertung gestartet. Dauert ein paar Minuten.");
        setTimeout(() => S.tab === "laeufe" && zeige("laeufe", { frisch: true }), 4000);
      } catch (e) { toast("Start fehlgeschlagen: " + e.message, true); btn.disabled = false; }
    };
    $("#jetztAuswertung").onclick = e => starte("woechentlich.yml", {}, e.target);
    const auftrag = async (a, btn, text) => {
      btn.disabled = true;
      try { await laptopAuftrag(a); toast(text); setTimeout(() => S.tab === "laeufe" && zeige("laeufe", { frisch: true }), 1500); }
      catch (e) { toast("Auftrag fehlgeschlagen: " + e.message, true); btn.disabled = false; }
    };
    $("#lapStart").onclick = e => auftrag({ art: "rohschnitt", anzahl: Number($("#lapAnzahl").value) }, e.target,
      laptopOnline() ? "Auftrag ist beim Laptop. Rohschnitte erscheinen unter „Videos“." : "Auftrag gespeichert. Der Laptop legt los, sobald er online ist.");
    $("#lapTest").onclick = e => {
      const idee = $("#lapTestIdee").value.trim();
      if (!idee) return toast("Bitte eine Idee eingeben.", true);
      auftrag({ art: "rohschnitt", idee }, e.target, "Testvideo-Auftrag ist beim Laptop.");
    };
  },

  // ----- Videos -----
  async videos(k) {
    const [index, , auftraegeDatei] = await Promise.all([
      dateiLesen("index.json", VB(), k).catch(e => { if (e.status === 404) return null; throw e; }),
      laptopLaden(k),
      dateiLesen("auftraege.json", "auftraege", k).catch(() => null),
    ]);
    const liste = index ? JSON.parse(index.text).filter(v => !IM_BEREIT_REITER.includes(v.status) && v.status !== "verworfen") : [];
    k.zeichnen();
    if (!liste.length) {
      $("#inhalt").innerHTML = `<p class="leer">Keine Rohschnitte, die auf dich warten. Freigegebene Videos findest du unter „Bereit“.</p>`;
      return;
    }
    // laufende/wartende „Auf neuesten Stand“-Aufträge, damit der Knopf nicht doppelt gedrückt wird
    const frischt = new Set();
    try { JSON.parse(auftraegeDatei.text).filter(meinAuftrag).filter(a => a.art === "auffrischen" && ["neu", "laeuft"].includes(a.status)).forEach(a => frischt.add(a.projekt)); } catch (e) { /* noch keine */ }
    const kannFrischen = v => S.laptop && v.status === "rohschnitt" && v.projekt;
    const frischKnopf = (v, i) => !kannFrischen(v) ? ""
      : frischt.has(v.projekt) ? `<div class="zeile"><button class="b" disabled>⏳ Wird auf den neuesten Stand gebracht …</button></div>`
      : `<div class="zeile"><button class="b" data-frisch="${i}">🔄 Auf neuesten Stand bringen</button></div>`;
    const offen = liste.filter(v => kannFrischen(v) && !frischt.has(v.projekt));
    const statusText = v => v.status === "rohschnitt" ? `<span class="status s-laeuft">Rohschnitt – wartet auf dich</span>`
      : v.status === "final" ? `<span class="status s-freigegeben">${v.hochgeladen ? "fertig & eingeplant" : "fertig (nicht hochgeladen)"}</span>`
      : `<span class="status s-produziert">${v.idee_id === "test" ? "Testvideo" : v.hochgeladen ? "eingeplant" : "nicht hochgeladen"}</span>`;
    const kritik = k => k && k.punkte ? `<details><summary>Kritiker-Agent: ${esc(k.punkte)}/10 ${k.genehmigt === true ? "✅ genehmigt" : k.genehmigt === false ? "⚠️ nicht genehmigt (braucht mindestens " + esc(k.ziel || 8) + ", wird so nicht hochgeladen)" : ""}</summary>
        ${k.kriterien && Object.keys(k.kriterien).length ? `<div class="klein">${Object.entries(k.kriterien).map(([n, v]) => `${esc(n)}: <b>${esc(v && v.note != null ? v.note : v)}</b>`).join(" · ")}</div>` : ""}
        ${(k.staerken || []).length ? `<div class="klein">👍 ${k.staerken.map(esc).join(" · ")}</div>` : ""}
        ${(k.verbesserungen || []).length ? `<div class="klein">🔧 ${k.verbesserungen.map(esc).join(" · ")}</div>` : ""}</details>` : "";
    $("#inhalt").innerHTML = (offen.length > 1 ? `<div class="karte"><div class="klein">Ältere Rohschnitte mit dem aktuellen Bot kurz überarbeiten und neu rendern lassen (alte Effekte und Stile fliegen raus, der Sprechtext bleibt).</div>
        <div class="zeile"><button class="b ok" id="alleFrisch">🔄 Alle auf neuesten Stand bringen (${offen.length})</button></div></div>` : "") + liste.map((v, i) => `
      <div class="karte">
        <div class="kopf">${miniHtml(v, i)}<div>
        <b>${esc(v.titel)}</b>
        ${v.serie ? `<div><span class="status s-vorschlag">📺 ${esc(v.serie)}${v.folge ? " #" + esc(v.folge) : ""}</span></div>` : ""}
        <div class="klein" style="margin:4px 0">${esc(v.datum)} · ${v.sekunden ? zahl(v.sekunden) + " s" : ""} · ${statusText(v)}</div>
        </div></div>
        ${v.bild ? `<div id="cover${i}" class="zeile"><button class="b" data-cover="${i}">🖼 Vorschaubild ansehen</button></div>` : ""}
        ${v.aufgefrischt ? `<div class="klein">🔄 Auf neuesten Stand gebracht am ${esc(v.aufgefrischt.split("-").reverse().join("."))}</div>` : ""}
        ${v.wunsch && !v.wunsch.startsWith("auffrischen:") ? `<div class="klein">Dein letzter Wunsch: „${esc(v.wunsch)}“</div>` : ""}
        <div id="player${i}" class="zeile"><button class="b" data-i="${i}">▶ Video laden</button></div>
        ${kritik(v.kritik)}
        ${v.status === "rohschnitt" && v.projekt ? `
          ${v.kritik && v.kritik.genehmigt === false
            ? `<div class="klein">⚠️ Unter ${esc(v.kritik.ziel || 8)}/10: wird nicht hochgeladen. Lass es unten überarbeiten.</div>`
            : `<div class="zeile"><button class="b ok" data-frei="${i}">✓ Freigeben</button></div>`}
          <details><summary>✎ Änderung wünschen</summary>
            <textarea id="wunsch${i}" placeholder="z. B. Hook spannender, Szene 3 anderes Bild, schneller sprechen"></textarea>
            <div class="zeile"><button class="b" data-wunsch="${i}">Überarbeiten lassen</button></div>
          </details>` : ""}
        ${frischKnopf(v, i)}
        <div class="zeile"><button class="b nein" data-weg="${i}">✕ ${v.status === "rohschnitt" ? "Verwerfen" : "Löschen"}</button></div>
        <details><summary>Sprechtext anzeigen</summary><p class="klein">${esc(v.text)}</p></details>
      </div>`).join("");
    const starte = async (datei, inputs, text) => {
      if (S.laptop) {  // Laptop ist eingerichtet: dort rendern (mit echten Animationen)
        const a = datei === "final.yml" ? { art: "final", projekt: inputs.projekt_id }
          : { art: "ueberarbeiten", projekt: inputs.projekt_id, wunsch: inputs.feedback };
        await laptopAuftrag(a);
        return toast(laptopOnline() ? "Auftrag ist beim Laptop." : "Gespeichert. Der Laptop erledigt das, sobald er online ist.");
      }
      await gh(`/repos/${S.repo}/actions/workflows/${datei}/dispatches`, { methode: "POST", body: { ref: S.branch, inputs: mitKanal(inputs) } });
      toast(text);
    };
    medienAktivieren(liste);
    document.querySelectorAll("[data-frei]").forEach(b => b.onclick = async () => {
      const v = liste[b.dataset.frei];
      b.disabled = true;
      try {
        await vorschauSetzen(v.datei, e => { e.status = "bereit"; e.freigegeben = new Date().toISOString(); }, `App: ${v.titel} freigegeben`);
        b.closest(".karte").remove();
        toast("Freigegeben! Du findest es jetzt unter „Bereit“, dort startest du das Rendern.");
      } catch (e) { toast("Fehler: " + e.message, true); b.disabled = false; }
    });
    const frischAuftrag = v => ({ art: "auffrischen", projekt: v.projekt, idee: v.titel, wunsch: "auffrischen:" + v.projekt });
    const frischHinweis = () => laptopOnline() ? "Der Laptop bringt es auf den neuesten Stand. Das neue Video erscheint hier in ca. 10 Minuten."
      : "Gespeichert. Der Laptop erledigt das, sobald er online ist.";
    document.querySelectorAll("[data-frisch]").forEach(b => b.onclick = async () => {
      const v = liste[b.dataset.frisch];
      b.disabled = true;
      try { await laptopAuftrag(frischAuftrag(v)); b.textContent = "⏳ Wird auf den neuesten Stand gebracht …"; toast(frischHinweis()); }
      catch (e) { toast("Fehler: " + e.message, true); b.disabled = false; }
    });
    const alle = $("#alleFrisch");
    if (alle) alle.onclick = async () => {
      if (!confirm(`${offen.length} Rohschnitte auf den neuesten Stand bringen?\n\nDer Laptop überarbeitet sie nacheinander kurz und rendert sie neu (je ca. 10 Minuten).`)) return;
      alle.disabled = true;
      try {
        await laptopAuftrag(offen.map(frischAuftrag));
        document.querySelectorAll("[data-frisch]").forEach(b => { b.disabled = true; b.textContent = "⏳ Wird auf den neuesten Stand gebracht …"; });
        alle.textContent = "⏳ Alle in der Warteschlange";
        toast(laptopOnline() ? `${offen.length} Aufträge sind beim Laptop.` : "Gespeichert. Der Laptop erledigt das, sobald er online ist.");
      } catch (e) { toast("Fehler: " + e.message, true); alle.disabled = false; }
    };
    document.querySelectorAll("[data-wunsch]").forEach(b => b.onclick = async () => {
      const v = liste[b.dataset.wunsch], wunsch = $("#wunsch" + b.dataset.wunsch).value.trim();
      if (!wunsch) return toast("Bitte schreib kurz, was anders werden soll.", true);
      b.disabled = true;
      try { await starte("taeglich.yml", { projekt_id: v.projekt, feedback: wunsch, test_idee: "" }, "Wird überarbeitet. Der neue Rohschnitt kommt in ca. 10 Minuten."); }
      catch (e) { toast("Fehler: " + e.message, true); b.disabled = false; }
    });
    document.querySelectorAll("[data-weg]").forEach(b => b.onclick = async () => {
      const v = liste[b.dataset.weg];
      const istIdee = /^\d+$/.test(v.idee_id) && v.status === "rohschnitt";
      const warnung = "Video, Bilder, Stimme und Projektdateien werden komplett gelöscht (App, GitHub und Laptop)."
        + (v.hochgeladen ? "\nAchtung: Bei Buffer schon eingeplante Posts bleiben dort eingeplant." : "");
      let grund = "";
      if (istIdee) {  // ein Fenster: Grund (freiwillig) + Bestätigung. Der Hook-Agent lernt aus dem Grund.
        const g = prompt("Diesen Rohschnitt verwerfen? Die Idee wird auf „abgelehnt“ gesetzt.\n" + warnung
          + "\n\nWarum? (freiwillig, hilft dem Bot beim Lernen, z. B. „Hook langweilig“, „Thema schwach“)", "");
        if (g === null) return;
        grund = g.trim().replace(/[\r\n]+/g, " ").slice(0, 200);
      } else if (!confirm("Dieses Video endgültig löschen?\n\n" + warnung)) return;
      b.disabled = true; b.textContent = "Wird gelöscht …";
      try {
        // 1. aus der Vorschau-Liste entfernen
        for (let versuch = 0; versuch < 3; versuch++) {
          const d = await dateiLesen("index.json", VB());
          // nur ein kleiner Merker bleibt (ohne Video), damit der Laptop es nicht wieder hochlädt
          const alle = JSON.parse(d.text).map(x => x.datei === v.datei ? { datei: x.datei, projekt: x.projekt, datum: x.datum, status: "verworfen" } : x);
          try { await dateiSchreiben("index.json", JSON.stringify(alle, null, 2), d.sha, `App: ${v.titel} gelöscht`, VB()); break; }
          catch (err) { if ((err.status !== 409 && err.status !== 422) || versuch === 2) throw err; }
        }
        // 2. die Videodatei selbst löschen
        try {
          const f = await gh(`/repos/${S.repo}/contents/${encodeURIComponent(v.datei)}?ref=${VB()}`);
          await gh(`/repos/${S.repo}/contents/${encodeURIComponent(v.datei)}`, { methode: "DELETE", body: { message: `App: ${v.datei} gelöscht`, sha: f.sha, branch: VB() } });
        } catch (err) { if (err.status !== 404) console.warn(err); }
        // 3. Projektdateien (GitHub-Branch "projekte" und Laptop) löscht der Laptop
        if (v.projekt) { try { await laptopAuftrag({ art: "loeschen", projekt: v.projekt, idee: v.titel }); } catch (err) { console.warn(err); } }
        if (istIdee) ideenAendern(l => { const i = l.find(x => x.id === v.idee_id); if (i) { i.status = "abgelehnt"; i.notiz = "Rohschnitt verworfen und gelöscht" + (grund ? ": " + grund : ""); } }, `App: Rohschnitt ${v.idee_id} verworfen`);
        b.closest(".karte").remove();
        toast(v.projekt ? "Gelöscht. Die Projektdateien entfernt der Laptop gleich." : "Gelöscht.");
      } catch (e) { toast("Löschen fehlgeschlagen: " + e.message, true); b.disabled = false; b.textContent = "✕ Verwerfen"; }
    });
  },

  // ----- Bereit (freigegebene Videos: rendern & einplanen) -----
  async bereit(k) {
    const [index, , auftraegeDatei] = await Promise.all([
      dateiLesen("index.json", VB(), k).catch(e => { if (e.status === 404) return null; throw e; }),
      laptopLaden(k),
      dateiLesen("auftraege.json", "auftraege", k).catch(() => null),
    ]);
    const alle = index ? JSON.parse(index.text) : [];
    // Laptop-Aufträge mitlesen: hat ein Video schon einen Render-Auftrag, gehört es nach „Wird gerendert“
    let auftraege = [];
    try { auftraege = JSON.parse(auftraegeDatei.text).filter(meinAuftrag); } catch (e) { /* noch keine */ }
    const renderAuftrag = {};
    for (const a of auftraege) if (a.art === "final" && a.projekt && ["neu", "laeuft"].includes(a.status)) renderAuftrag[a.projekt] = a;
    const liste = alle.filter(v => IM_BEREIT_REITER.includes(v.status)).map(v =>
      v.status === "bereit" && renderAuftrag[v.projekt] ? { ...v, status: "rendert", render_start: v.render_start || renderAuftrag[v.projekt].erstellt } : v);
    const gruppe = st => liste.map((v, i) => [v, i]).filter(([v]) => v.status === st);
    const karte = ([v, i]) => `
      <div class="karte">
        <div class="kopf">${miniHtml(v, i)}<div>
        <b>${esc(v.titel)}</b>
        ${v.serie ? `<div><span class="status s-vorschlag">📺 ${esc(v.serie)}${v.folge ? " #" + esc(v.folge) : ""}</span></div>` : ""}
        <div class="klein" style="margin:4px 0">${v.sekunden ? zahl(v.sekunden) + " s" : ""}${v.freigegeben ? " · freigegeben " + datumDe(v.freigegeben) : ""}${v.status === "final" ? " · " + (v.hochgeladen ? "eingeplant ✓" : "nicht hochgeladen") : ""}</div>
        </div></div>
        ${v.bild ? `<div id="cover${i}" class="zeile"><button class="b" data-cover="${i}">🖼 Vorschaubild ansehen</button></div>` : ""}
        <div id="player${i}" class="zeile"><button class="b" data-i="${i}">▶ Video ansehen</button></div>
        ${v.status === "bereit" ? `<div class="zeile"><button class="b haupt" data-render="${i}">🎬 Rendern & einplanen</button>
          <button class="b" data-zurueck="${i}">↩ Zurück zu Videos</button></div>` : ""}
        ${v.status === "rendert" ? `<div class="klein"><span class="status ${renderAuftrag[v.projekt]?.status === "neu" ? "s-produziert\">⏳ wartet auf den Laptop" : "s-laeuft\">🎬 wird gerendert"}</span>${v.render_start ? " · seit " + datumDe(v.render_start) : ""}</div>
          ${renderAuftrag[v.projekt] ? "" : `<details><summary class="klein">Hängt es?</summary><div class="zeile"><button class="b" data-neu="${i}">↻ Zurück auf „Bereit“</button></div></details>`}` : ""}
      </div>`;
    const bereit = gruppe("bereit"), rendert = gruppe("rendert"), fertig = gruppe("final").slice(0, 10);
    k.zeichnen();
    $("#inhalt").innerHTML = `
      <h2 style="margin-top:4px">Bereit zum Rendern (${bereit.length})</h2>
      ${bereit.length > 1 ? `<div class="zeile"><button class="b haupt" id="alleRendern">🎬 Alle ${bereit.length} rendern & einplanen</button></div>` : ""}
      ${bereit.map(karte).join("") || `<p class="leer">Nichts zu rendern. Gib unter „Videos“ einen Rohschnitt frei.</p>`}
      <h2>Wird gerendert (${rendert.length})</h2>
      ${rendert.length ? `<div id="lapFortschritt">${(S.laptop?.aktuell || "").startsWith("Finales") ? laptopFortschritt() : ""}</div>` + rendert.map(karte).join("") : `<p class="leer">Gerade wird nichts gerendert.</p>`}
      ${fertig.length ? `<h2>Fertig</h2>` + fertig.map(karte).join("") : ""}
      <p class="klein">Rendern = Video in voller Qualität bauen und (wenn Veröffentlichen an ist) am nächsten freien Tag zur besten Uhrzeit einplanen.</p>`;
    medienAktivieren(liste);
    const rendern = async v => {
      if (renderAuftrag[v.projekt]) return;  // hat schon einen Render-Auftrag
      if (S.laptop) await laptopAuftrag({ art: "final", projekt: v.projekt, idee: v.titel });
      else await gh(`/repos/${S.repo}/actions/workflows/final.yml/dispatches`, { methode: "POST", body: { ref: S.branch, inputs: mitKanal({ projekt_id: v.projekt }) } });
      await vorschauSetzen(v.datei, e => { e.status = "rendert"; e.render_start = new Date().toISOString(); }, `App: ${v.titel} wird gerendert`);
    };
    document.querySelectorAll("[data-render]").forEach(b => b.onclick = async () => {
      b.disabled = true; b.textContent = "Wird gestartet …";
      try { await rendern(liste[b.dataset.render]); toast(S.laptop && !laptopOnline() ? "Gespeichert. Der Laptop rendert, sobald er online ist." : "Rendern gestartet!"); zeige("bereit", { frisch: true }); }
      catch (e) { toast("Fehler: " + e.message, true); b.disabled = false; b.textContent = "🎬 Rendern & einplanen"; }
    });
    if ($("#alleRendern")) $("#alleRendern").onclick = async e => {
      e.target.disabled = true;
      try { for (const [v] of bereit) await rendern(v); toast(`${bereit.length} Videos zum Rendern geschickt.`); zeige("bereit", { frisch: true }); }
      catch (err) { toast("Fehler: " + err.message, true); e.target.disabled = false; }
    };
    document.querySelectorAll("[data-neu]").forEach(b => b.onclick = async () => {
      const v = liste[b.dataset.neu];
      b.disabled = true;
      try { await vorschauSetzen(v.datei, e => { e.status = "bereit"; delete e.render_start; }, `App: ${v.titel} wieder bereit`); zeige("bereit", { frisch: true }); }
      catch (e) { toast("Fehler: " + e.message, true); b.disabled = false; }
    });
    document.querySelectorAll("[data-zurueck]").forEach(b => b.onclick = async () => {
      const v = liste[b.dataset.zurueck];
      b.disabled = true;
      try { await vorschauSetzen(v.datei, e => { e.status = "rohschnitt"; delete e.freigegeben; }, `App: ${v.titel} zurück zu Videos`); b.closest(".karte").remove(); toast("Liegt wieder unter „Videos“."); }
      catch (e) { toast("Fehler: " + e.message, true); b.disabled = false; }
    });
  },

  // ----- Statistik -----
  async statistik(k) {
    S.hookGedaechtnis = undefined;  // beim Öffnen neu laden: der Hook-Agent lernt nach jedem Rohschnitt
    if (!(await auswertungLaden(k))) return;
    k.zeichnen();
    statistikZeichnen();
  },

  // ----- Helfer -----
  async helfer(k) {
    if (!(await auswertungLaden(k))) return;
    k.zeichnen();
    helferZeichnen();
  },

  // ----- Einstellungen -----
  async einstellungen(k) {
    const [d] = await Promise.all([dateiLesen(K("config.yaml"), S.branch, k), laptopLaden(k)]);
    const wert = (k) => (d.text.match(new RegExp(`^${k}:\\s*"?([^"\\n#]*?)"?\\s*(#.*)?$`, "m")) || [])[1] || "";
    const hochladen = wert("hochladen") === "true", automatisch = wert("automatisch") === "true";
    const plattBlock = (d.text.match(/^plattformen:[^\n]*\n((?:[ \t]+-[^\n]*\n?)*)/m) || [])[1] || "";
    const plattformen = plattBlock.split("\n").map(z => z.replace(/^[\s-]+|["'\s]+$/g, "").replace(/^["']/, "").toLowerCase()).filter(Boolean);
    const ntfy = S.laptop && S.laptop.ntfy;
    const schluessel = S.kanal ? `BUFFER_API_KEY_${S.kanal.toUpperCase()}` : "BUFFER_API_KEY";
    k.zeichnen();
    $("#inhalt").innerHTML = `
      <div class="karte">
        <div class="schalter"><div><b>Videos veröffentlichen</b>
          <div class="klein">Aus = nur Testvideos, nichts geht online</div></div>
          <input type="checkbox" id="hochladen" ${hochladen ? "checked" : ""}></div>
        ${S.kanal ? `<div class="klein" style="margin-top:8px">Hochgeladen wird über den eigenen Buffer-Zugang von „${esc(kanalName())}“.
          Dafür muss der Schlüssel <b>${esc(schluessel)}</b> bei GitHub (Settings → Secrets → Actions) und in <b>schluessel.env</b> auf dem Laptop stehen.
          Fehlt er, lädt der Bot für diesen Kanal nichts hoch.</div>` : ""}
      </div>
      ${S.kanal ? `<div class="karte">
        <label>Sprache der Videos</label>
        <select id="sprache">${["Deutsch", "Englisch"].map(s => `<option ${(wert("sprache") || "Deutsch") === s ? "selected" : ""}>${s}</option>`).join("")}</select>
        <div class="klein">Gilt für neue Ideen, Sprechtext, Untertitel, Titel und Hashtags. Schon fertige Rohschnitte bleiben, wie sie sind.</div>
      </div>` : ""}
      <div class="karte">
        <b>Wo veröffentlichen?</b>
        ${[["tiktok", "TikTok"], ["instagram", "Instagram"], ["youtube", "YouTube"]].map(([id, n]) =>
          `<div class="schalter" style="margin-top:8px"><span>${n}</span><input type="checkbox" data-platt="${id}" ${plattformen.includes(id) ? "checked" : ""}></div>`).join("")}
      </div>
      <div class="karte">
        <div class="schalter"><div><b>🤖 Automatisieren</b>
          <div class="klein">An = keine Freigabe mehr für Ideen, Läufe und Rohschnitte. Der Laptop baut selbst nach,
          wenn der Vorrat knapp wird. Was der Kritiker genehmigt, wird direkt fertig gerendert und nach dem Wochenplan hochgeladen.</div></div>
          <input type="checkbox" id="automatisch" ${automatisch ? "checked" : ""}></div>
        ${automatisch ? `<div class="klein" style="margin-top:6px">✅ Läuft automatisch. Videos unter der Kritiker-Latte werden nie hochgeladen.</div>` : ""}
      </div>
      <div class="karte">
        <b>🔔 Handy-Benachrichtigung</b>
        ${ntfy ? `<div class="klein">Meldet sich, wenn ein Video fertig ist oder etwas schiefgeht.<br>
          1. App <b>ntfy</b> installieren (App Store / Play Store, kostenlos).<br>
          2. In ntfy auf <b>+</b> tippen und dieses Thema eintragen:</div>
          <input id="ntfy_thema" readonly value="${esc(ntfy)}">
          <div class="zeile"><button class="b" id="ntfy_kopieren">Thema kopieren</button>
          <a class="b" href="https://ntfy.sh/${encodeURIComponent(ntfy)}" target="_blank" rel="noopener">Test im Browser</a></div>`
        : `<div class="klein">Erscheint hier, sobald der Videobot auf dem Laptop einmal neu gestartet wurde.</div>`}
      </div>
      <div class="karte">
        <label>Thema des Kanals</label><textarea id="thema">${esc(wert("thema"))}</textarea>
        <label>Uhrzeit fürs Posten (z. B. 18:00 oder warteschlange)</label><input id="posten_um" value="${esc(wert("posten_um"))}">
        <label>Videos pro Tag</label><input id="videos_pro_lauf" type="number" min="1" max="3" value="${esc(wert("videos_pro_lauf"))}">
        <label>Nische: Instagram-Konten (mit Komma trennen)</label><input id="nische_instagram" placeholder="konto1, konto2" autocapitalize="off" value="${esc(wert("nische_instagram"))}">
        <label>Nische: YouTube-Kanäle (mit Komma trennen)</label><input id="nische_youtube" placeholder="@kanal1, @kanal2" autocapitalize="off" value="${esc(wert("nische_youtube"))}">
        <label>Dein eigener YouTube-Kanal (für Antwort-Entwürfe)</label><input id="mein_youtube" placeholder="@deinkanal" autocapitalize="off" value="${esc(wert("mein_youtube"))}">
        <div class="zeile"><button class="b ok" id="speichern">Speichern</button></div>
        <p class="klein">Weitere Einstellungen (Stimme, Länge, Plattformen …) findest du in ${esc(K("config.yaml"))} auf GitHub.</p>
      </div>
      <div class="karte">
        <div class="klein">Verbunden mit <b>${esc(S.repo)}</b></div>
        <div class="zeile"><button class="b nein" id="abmelden">Abmelden (Token von diesem Handy löschen)</button></div>
      </div>`;
    const ersetze = (text, k, v, zitat) => {
      const neu = zitat ? `"${v.replace(/"/g, "'")}"` : v;
      const muster = new RegExp(`^(${k}:\\s*)("?)[^"\\n#]*?("?)(\\s*#.*)?$`, "m");
      if (!muster.test(text)) return text.replace(/\n*$/, "\n") + `${k}: ${neu}\n`;  // Schlüssel fehlt noch: unten anhängen
      return text.replace(muster, (_, a, _q1, _q2, kommentar = "") => `${a}${neu}${kommentar}`);
    };
    const speichere = async (aenderungen, msg) => {
      const frisch = await dateiLesen(K("config.yaml"));
      let t = frisch.text;
      for (const [k, v, z] of aenderungen) t = ersetze(t, k, v, z);
      await dateiSchreiben(K("config.yaml"), t, frisch.sha, msg);
      toast("Gespeichert ✓");
    };
    $("#hochladen").onchange = async e => {
      const an = e.target.checked;
      if (an && !confirm(`Ab jetzt werden Videos von „${kanalName()}“ wirklich auf den gewählten Plattformen eingeplant. Einschalten?`)) { e.target.checked = false; return; }
      try {
        // Veröffentlichen aus = Automatik auch aus (sonst würde fertig gerendert, aber nie hochgeladen)
        await speichere([["hochladen", String(an), false], ...(!an && $("#automatisch").checked ? [["automatisch", "false", false]] : [])], `App: hochladen = ${an}`);
        if (!an && $("#automatisch").checked) zeige("einstellungen", { frisch: true });
      }
      catch (err) { toast("Fehler: " + err.message, true); e.target.checked = !an; }
    };
    document.querySelectorAll("[data-platt]").forEach(c => c.onchange = async () => {
      const gewaehlt = [...document.querySelectorAll("[data-platt]")].filter(x => x.checked).map(x => x.dataset.platt);
      if (!gewaehlt.length) { c.checked = true; return toast("Mindestens eine Plattform muss bleiben.", true); }
      try {
        const frisch = await dateiLesen(K("config.yaml"));
        const block = "plattformen:\n" + gewaehlt.map(x => `  - ${x}`).join("\n") + "\n";
        const muster = /^plattformen:[^\n]*\n(?:[ \t]+-[^\n]*\n?)*/m;
        const text = muster.test(frisch.text) ? frisch.text.replace(muster, block) : frisch.text.replace(/\n*$/, "\n") + block;
        await dateiSchreiben(K("config.yaml"), text, frisch.sha, `App: Plattformen = ${gewaehlt.join(", ")}`);
        toast("Gespeichert ✓");
      } catch (err) { toast("Fehler: " + err.message, true); c.checked = !c.checked; }
    });
    if ($("#sprache")) $("#sprache").onchange = async e => {
      const s = e.target.value;
      try { await speichere([["sprache", s, true], ["trend_sprache", s === "Englisch" ? "en" : "de", true]], `App: Sprache = ${s}`); }
      catch (err) { toast("Fehler: " + err.message, true); zeige("einstellungen", { frisch: true }); }
    };
    $("#automatisch").onchange = async e => {
      const an = e.target.checked;
      if (an && !$("#hochladen").checked) { e.target.checked = false; return toast("Schalte zuerst „Videos veröffentlichen“ ein.", true); }
      if (an && !confirm(`„${kanalName()}“ automatisieren?\n\nAb jetzt baut der Laptop selbst Videos, rendert genehmigte Rohschnitte ohne deine Freigabe fertig und plant sie auf den gewählten Plattformen ein.`)) { e.target.checked = false; return; }
      try { await speichere([["automatisch", String(an), false]], `App: automatisch = ${an}`); zeige("einstellungen", { frisch: true }); }
      catch (err) { toast("Fehler: " + err.message, true); e.target.checked = !an; }
    };
    $("#speichern").onclick = async e => {
      e.target.disabled = true;
      try {
        const uhr = $("#posten_um").value.trim();
        if (!/^(\d{1,2}:\d{2}|warteschlange)$/.test(uhr)) throw new Error("Uhrzeit bitte wie 18:00 oder 'warteschlange'");
        const anzahl = Math.max(1, Math.min(3, parseInt($("#videos_pro_lauf").value) || 1));
        await speichere([["thema", $("#thema").value.trim().replace(/\n/g, " "), true], ["posten_um", uhr, true],
          ["videos_pro_lauf", String(anzahl), false],
          ["nische_instagram", $("#nische_instagram").value.trim(), true],
          ["nische_youtube", $("#nische_youtube").value.trim(), true],
          ["mein_youtube", $("#mein_youtube").value.trim(), true]], "App: Einstellungen geändert");
      } catch (err) { toast(err.message, true); }
      e.target.disabled = false;
    };
    if ($("#ntfy_kopieren")) $("#ntfy_kopieren").onclick = async () => {
      try { await navigator.clipboard.writeText(ntfy); toast("Kopiert ✓"); }
      catch (e) { $("#ntfy_thema").select(); toast("Bitte lang drücken und kopieren", true); }
    };
    $("#abmelden").onclick = () => {
      localStorage.removeItem("vb_token");
      S.token = "";
      anmeldeSeite();
    };
  },
};

// ---------- Ideen zeichnen und ändern ----------
const STATUS_TEXT = { Vorschlag: "Vorschläge", freigegeben: "Freigegeben", Rohschnitt: "Rohschnitt", produziert: "Fertig", Fehler: "Fehler", abgelehnt: "Abgelehnt" };
function statusKlasse(s) {
  return { vorschlag: "vorschlag", freigegeben: "freigegeben", rohschnitt: "laeuft", produziert: "produziert", fehler: "fehler", abgelehnt: "produziert" }[s.toLowerCase()] || "produziert";
}
function ideenZeichnen() {
  const anzahl = s => S.ideen.filter(i => i.status.toLowerCase() === s.toLowerCase()).length;
  const filter = S.ideenFilter;
  const liste = S.ideen.filter(i => i.status.toLowerCase() === filter.toLowerCase());
  if (filter === "produziert" || filter === "abgelehnt") liste.reverse();
  const knoepfe = i => {
    const s = i.status.toLowerCase();
    if (s === "vorschlag") return `<button class="b ok" data-id="${i.id}" data-s="freigegeben">✓ Freigeben</button>
      <button class="b nein" data-id="${i.id}" data-s="abgelehnt">✕ Ablehnen</button>`;
    if (s === "freigegeben") return `<button class="b" data-id="${i.id}" data-s="Vorschlag">↩ Zurückziehen</button>`;
    if (s === "rohschnitt") return `<button class="b" data-gehe="videos">🎬 Rohschnitt ansehen</button>`;
    if (s === "fehler") return `<button class="b ok" data-id="${i.id}" data-s="freigegeben">↻ Nochmal versuchen</button>`;
    if (s === "abgelehnt") return `<button class="b" data-id="${i.id}" data-s="Vorschlag">↩ Wiederherstellen</button>`;
    return "";
  };
  const offen = anzahl("Vorschlag");
  const gruss = S.ideenLaeuft ? "Ich denke mir gerade neue Ideen aus …"
    : offen ? `${offen === 1 ? "Eine neue Idee wartet" : offen + " neue Ideen warten"} auf dich.` : "Gerade ist alles erledigt. Lust auf neue Ideen?";
  $("#inhalt").innerHTML = `
    ${S.kanal ? beispieleHtml() : `<div class="hallo"><img class="deko" src="schnipp.jpg" alt=""><div class="blase"><b>Hallo!</b><br>${gruss}</div></div>`}
    <div class="karte">
      <div class="zeile" style="margin-top:0"><button class="b haupt" id="ideenErstellen" ${S.ideenLaeuft ? "disabled" : ""}>${S.ideenLaeuft ? "⏳ Ideen werden erstellt …" : "✨ Neue Ideen erstellen"}</button>
      <select id="ideenAnzahl" style="width:auto">${[3, 5, 10].map(n => `<option ${n === 5 ? "selected" : ""}>${n}</option>`).join("")}</select></div>
      <div class="klein">${S.ideenLaeuft ? "Dauert ca. 1–2 Minuten. Die neuen Ideen erscheinen dann unter „Vorschläge“." : "Die KI schlägt neue Ideen vor. Du kannst sie danach freigeben oder ablehnen."}</div>
    </div>
    <div class="segment">${["Vorschlag", "freigegeben", "Rohschnitt", "produziert", "Fehler"].map(s =>
      `<button data-f="${s}" class="${s === filter ? "aktiv" : ""}">${STATUS_TEXT[s]}${anzahl(s) ? ` <em>${anzahl(s)}</em>` : ""}</button>`).join("")}</div>
    ${filter === "freigegeben" ? `<p class="klein">Diese Ideen werden der Reihe nach produziert (oben zuerst).</p>` : ""}
    ${filter === "Vorschlag" && liste.length ? `<p class="klein wisch-tipp">👉 Karte nach rechts wischen = freigeben, nach links = ablehnen.</p>` : ""}
    ${liste.map(i => `
      <div class="karte"${i.status.toLowerCase() === "vorschlag" ? ` data-wisch="${esc(i.id)}"` : ""}>
        ${i.status.toLowerCase() === "vorschlag" ? `<div class="stempel ja">Freigeben ✓</div><div class="stempel nein">✕ Ablehnen</div>` : ""}
        <div class="idee-titel">${esc(i.idee)}</div>
        <div class="klein" style="margin-top:4px"><span class="status s-${statusKlasse(i.status)}">${esc(i.status)}</span>
          ${i.serie ? ` · 📺 ${esc(i.serie)}` : ""}
          ${i.produziert ? " · " + esc(i.produziert) : i.erstellt ? " · " + esc(i.erstellt) : ""}</div>
        ${i.notiz ? `<div class="klein" style="margin-top:4px">${esc(i.notiz)}</div>` : ""}
        <div class="zeile">${knoepfe(i)}</div>
      </div>`).join("") || `<p class="leer">Hier ist gerade nichts.</p>`}
    <h2>Eigene Idee</h2>
    <div class="karte">
      <textarea id="neueIdee" placeholder="${S.kanal ? "Deine Idee für diesen Kanal" : "z. B. Warum Gähnen ansteckend ist"}"></textarea>
      <div class="zeile"><button class="b ok" id="neuFrei">Hinzufügen und freigeben</button>
      <button class="b" id="neuVorschlag">Nur als Vorschlag</button></div>
    </div>
    <div class="zeile"><button class="b" id="alleFrei" ${anzahl("Vorschlag") ? "" : "hidden"}>Alle Vorschläge freigeben</button></div>`;
  document.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { S.ideenFilter = b.dataset.f; ideenZeichnen(); });
  if (S.kanal) beispieleAktivieren();
  document.querySelectorAll("[data-wisch]").forEach(wischKarte);
  $("#ideenErstellen").onclick = () => neueIdeenErstellen($("#ideenAnzahl").value);
  document.querySelectorAll("[data-gehe]").forEach(b => b.onclick = () => zeige(b.dataset.gehe));
  document.querySelectorAll("[data-id]").forEach(b => b.onclick = () =>
    ideenAendern(l => { const i = l.find(x => x.id === b.dataset.id); if (i) { i.status = b.dataset.s; if (b.dataset.s === "freigegeben") i.notiz = ""; } },
      `App: Idee ${b.dataset.id} → ${b.dataset.s}`));
  const neu = status => {
    const text = $("#neueIdee").value.trim().replace(/\s+/g, " ");
    if (!text) return toast("Bitte erst eine Idee eintippen.", true);
    ideenAendern(l => {
      const id = Math.max(0, ...l.map(i => parseInt(i.id) || 0)) + 1;
      l.push({ id: String(id), idee: text, status, erstellt: new Date().toISOString().slice(0, 10), produziert: "", notiz: "" });
    }, "App: neue Idee");
  };
  $("#neuFrei").onclick = () => neu("freigegeben");
  $("#neuVorschlag").onclick = () => neu("Vorschlag");
  $("#alleFrei").onclick = () => confirm("Wirklich alle Vorschläge freigeben?") &&
    ideenAendern(l => l.forEach(i => { if (i.status.toLowerCase() === "vorschlag") i.status = "freigegeben"; }), "App: alle Vorschläge freigegeben");
}

// ---------- Beispielvideos (nur weitere Kanäle): Links sammeln, ab 5 erkennt der Bot den Videotyp ----------
const BEISPIELE_MINDESTENS = 5;
function plattformVon(link) {
  try {
    const h = new URL(link).hostname.replace(/^www\.|^m\.|^vm\./, "");
    return /youtube\.com$|youtu\.be$/.test(h) ? "youtube" : /tiktok\.com$/.test(h) ? "tiktok" : /instagram\.com$/.test(h) ? "instagram" : "";
  } catch (e) { return null; }
}
function beispieleHtml() {
  const liste = S.beispiele || [];
  const n = liste.length, fehlen = Math.max(0, BEISPIELE_MINDESTENS - n);
  const marke = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };
  const st = { analysiert: ["freigegeben", "angesehen ✓"], "nicht lesbar": ["fehler", "nicht lesbar"] };
  return `
    <div class="karte beispiele">
      <div class="schalter"><b>🎞 Beispielvideos</b><span class="status ${fehlen ? "s-laeuft" : "s-freigegeben"}">${n} von ${BEISPIELE_MINDESTENS}</span></div>
      <div class="klein" style="margin-top:4px">${fehlen
        ? `Füge Links zu Videos ein, die so sind, wie deine werden sollen. Noch ${fehlen === 1 ? "ein Beispiel" : fehlen + " Beispiele"}, dann erkennt der Bot den Videotyp.`
        : "Genug Beispiele. Der Bot kann daraus den Videotyp erkennen. Mehr Beispiele machen das Bild genauer."}</div>
      ${S.format && S.format.mehr_beispiele ? `<div class="mehr-beispiele"><b>📣 Bitte mehr Beispiele schicken</b><br>
        <span class="klein">${esc(S.format.grund || "Mit diesen Beispielen trifft der Bot dein Format noch nicht sicher.")}</span><br>
        <span class="klein">Füge unten noch ein paar Links im selben Stil ein und tippe dann auf „Videotyp neu erkennen“.</span></div>` : ""}
      <div class="balken klein-balken"><div style="width:${Math.min(100, n / BEISPIELE_MINDESTENS * 100)}%"></div></div>
      <div class="zeile"><input id="beispielLink" type="url" inputmode="url" placeholder="https://www.youtube.com/shorts/…" autocapitalize="off" autocorrect="off" style="flex:1;min-width:0">
        <button class="b ok" id="beispielDazu">＋</button></div>
      ${!fehlen ? (S.videotypLaeuft ? videotypLaeuftHtml() : `<div class="zeile"><button class="b haupt" id="videotypStart">${S.videotyp ? "🔍 Videotyp neu erkennen" : "🔍 Videotyp erkennen"}</button></div>`) : ""}
      ${liste.map((x, i) => `<div class="beispiel">
          <a href="${esc(x.link)}" target="_blank" rel="noopener">${esc(marke[x.plattform] || "Link")}</a>
          <span class="klein">${esc(x.link.replace(/^https?:\/\/(www\.)?/, "").slice(0, 46))}</span>
          ${st[x.status] ? `<span class="status s-${st[x.status][0]}"${x.grund ? ` title="${esc(x.grund)}"` : ""}>${st[x.status][1]}</span>` : ""}
          ${x.status === "nicht lesbar" && x.grund ? `<div class="klein" style="flex-basis:100%">${esc(x.grund)}</div>` : ""}
          <button class="b nein klein-b" data-bweg="${i}" aria-label="Entfernen">✕</button>
        </div>`).join("")}
    </div>
    ${S.videotyp ? videotypHtml(S.videotyp) : ""}`;
}
// Stimmen-ids wie in bot/kanalstimme.py liste()
function stimmenListe(p) {
  const ids = new Set();
  return ((p.stimmen || {}).liste || []).filter(s => String(s.design_en || "").trim()).slice(0, 4).map(s => {
    let id = String(s.id || s.name || "stimme").toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "stimme";
    while (ids.has(id)) id += "_2";
    ids.add(id);
    return { id, name: s.name || id, rolle: s.rolle || "" };
  });
}
function stimmenHtml(p) {
  const liste = stimmenListe(p);
  if (!liste.length) return "";
  const erkl = (p.stimmen || {}).erklaerung;
  return `<label>${liste.length > 1 ? "Stimmen der Figuren" : "Stimme"}</label>
    ${erkl ? `<div class="klein">${esc(erkl)}</div>` : ""}
    ${liste.map(s => `<div class="schalter" style="margin-top:6px"><span class="klein"><b>${esc(s.name)}</b>${s.rolle ? " · " + esc(s.rolle) : ""}</span>
      <button class="b" data-hoer="${esc(s.id)}">▶ Anhören</button></div>`).join("")}
    <div class="klein">Neu erfunden, ähnlich wie in deinen Beispielen (keine echte Stimme kopiert). Entsteht auf dem Laptop.</div>`;
}
async function stimmeAnhoeren(b) {
  const alt = b.textContent;
  b.disabled = true; b.textContent = "⏳";
  try {
    const r = await fetch(`${API}/repos/${S.repo}/contents/${K(`stimmen/${b.dataset.hoer}.wav`)}?ref=${encodeURIComponent(S.branch)}`, {
      cache: "no-store", headers: { Authorization: "Bearer " + S.token, Accept: "application/vnd.github.raw", "X-GitHub-Api-Version": "2022-11-28" } });
    if (r.status === 404) throw new Error("Die Stimme entsteht beim nächsten Lauf auf dem Laptop.");
    if (!r.ok) throw new Error("Fehler " + r.status);
    const ton = new Audio(URL.createObjectURL(await r.blob()));
    ton.onended = () => { b.textContent = alt; b.disabled = false; };
    await ton.play();
    b.textContent = "🔊";
  } catch (e) { toast(e.message, true); b.textContent = alt; b.disabled = false; }
}
function videotypHtml(p) {
  const u = p.umsetzbarkeit || {}, st = p.stimme || {}, eigene = stimmenListe(p).length > 0;
  return `<div class="karte">
      <div class="schalter"><b>🎯 ${esc(p.name || "Videotyp")}</b><span class="klein">${esc(p.aktualisiert || "")}</span></div>
      <p style="margin:6px 0">${esc(p.kurz || "")}</p>
      ${u.note ? `<div class="klein">So nah kommt der Bot heran: <b>${esc(u.note)}/10</b></div>` : ""}
      ${stimmenHtml(p)}
      <details><summary>Mehr dazu</summary>
        ${p.thema ? `<label>Thema</label><div class="klein">${esc(p.thema)}</div>` : ""}
        ${p.zielgruppe ? `<label>Zielgruppe</label><div class="klein">${esc(p.zielgruppe)}</div>` : ""}
        ${p.aufbau ? `<label>Aufbau</label><div class="klein">${esc(p.aufbau)}</div>` : ""}
        ${(p.hook_regeln || []).length ? `<label>Hooks</label><ul class="klein">${p.hook_regeln.map(h => `<li>${esc(h)}</li>`).join("")}</ul>` : ""}
        ${st.openai_stimme && !eigene ? `<label>Stimme</label><div class="klein">${esc(st.openai_stimme)}${st.anweisung ? ": " + esc(st.anweisung) : ""}</div>` : ""}
        ${u.passt ? `<label>Was gut klappt</label><div class="klein">${esc(u.passt)}</div>` : ""}
        ${u.fehlt ? `<label>Was nicht geht</label><div class="klein">${esc(u.fehlt)}</div>` : ""}
        <p class="klein">Was du unter „Mehr“ selbst einstellst (Thema, Stimme …), hat immer Vorrang.</p>
      </details>
    </div>`;
}
function beispieleAktivieren() {
  const dazu = async () => {
    const link = $("#beispielLink").value.trim();
    const plattform = plattformVon(link);
    if (plattform === null || !/^https:\/\//.test(link)) return toast("Bitte einen ganzen Link einfügen (beginnt mit https://).", true);
    if (!plattform) toast("Am besten klappen Links von YouTube, TikTok oder Instagram.", true);
    if ((S.beispiele || []).some(x => x.link === link)) return toast("Diesen Link hast du schon eingefügt.", true);
    beispieleAendern(l => l.push({ link, plattform, hinzugefuegt: new Date().toISOString().slice(0, 10), status: "neu" }), "App: Beispielvideo hinzugefügt");
  };
  $("#beispielDazu").onclick = dazu;
  if ($("#videotypStart")) $("#videotypStart").onclick = videotypStarten;
  document.querySelectorAll("[data-hoer]").forEach(b => b.onclick = () => stimmeAnhoeren(b));
  $("#beispielLink").onkeydown = e => { if (e.key === "Enter") dazu(); };
  document.querySelectorAll("[data-bweg]").forEach(b => b.onclick = () => {
    const link = S.beispiele[b.dataset.bweg].link;
    beispieleAendern(l => { const i = l.findIndex(x => x.link === link); if (i >= 0) l.splice(i, 1); }, "App: Beispielvideo entfernt");
  });
}
// Laptop online: dort (kann auch TikTok/Instagram laden). Sonst bei GitHub (YouTube klappt sicher).
// „Videotyp erkennen“ läuft: auf dem Handy gemerkt (übersteht Neuladen) und am Auftrag bzw. GitHub-Lauf geprüft
const VT_KEY = () => "vb_videotyp_" + (S.kanal || "");
const VT_MAX = 25 * 60 * 1000;
function vtGemerkt() { try { return JSON.parse(localStorage.getItem(VT_KEY())); } catch (e) { return null; } }
function vtDauer() { return (60 + 50 * Math.max(5, (S.beispiele || []).length)) * 1000; }  // grobe Schätzung
function videotypLaeuftHtml() {
  const l = S.videotypLaeuft, seit = Date.now() - l.start;
  const prozent = Math.max(4, Math.min(95, Math.round(100 * (1 - Math.exp(-seit / vtDauer())))));
  const min = Math.floor(seit / 60000);
  return `<div class="zeile"><button class="b haupt laedt" id="videotypStart" disabled>
      <span class="ladebalken" id="vtBalken" style="width:${prozent}%"></span>
      <span class="ladetext">⏳ Der Bot schaut sich die Beispiele an …</span></button></div>
    <div class="klein" id="vtInfo">${l.weg === "github" ? "Läuft bei GitHub" : "Läuft auf dem Laptop"} · seit ${min < 1 ? "weniger als 1 Minute" : min + " Min."}. Du bekommst eine Meldung, wenn es fertig ist.</div>`;
}
async function videotypStarten() {
  const lauf = { start: Date.now() };
  S.videotypLaeuft = lauf;
  ideenZeichnen();
  try {
    await laptopLaden();
    if (laptopOnline()) {
      lauf.weg = "laptop";
      lauf.id = ((await laptopAuftrag({ art: "videotyp" })) || [])[0];
      toast("Der Laptop schaut sich die Beispiele an. Dauert ein paar Minuten, du bekommst eine Meldung.");
    } else {
      lauf.weg = "github";
      await gh(`/repos/${S.repo}/actions/workflows/videotyp.yml/dispatches`, { methode: "POST", body: { ref: S.branch, inputs: mitKanal({}) } });
      toast("Läuft bei GitHub (Laptop ist offline). Dauert ein paar Minuten.");
    }
    localStorage.setItem(VT_KEY(), JSON.stringify(lauf));
  } catch (e) {
    S.videotypLaeuft = false;
    toast("Start fehlgeschlagen: " + e.message, true);
  }
  if (S.tab === "ideen") ideenZeichnen();
}
// Prüft, ob die Erkennung noch läuft. Gibt den Lauf zurück oder null (fertig / nichts gestartet).
async function videotypPruefen() {
  if (!S.kanal) return null;
  let lauf = vtGemerkt();
  try {
    if (!lauf || lauf.weg === "laptop") {
      const d = await dateiLesen("auftraege.json", "auftraege");
      const offen = JSON.parse(d.text).filter(a => a.art === "videotyp" && meinAuftrag(a));
      const meiner = lauf && lauf.id ? offen.find(a => a.id === lauf.id) : offen.filter(a => a.status === "neu" || a.status === "laeuft").pop();
      if (meiner && (meiner.status === "neu" || meiner.status === "laeuft")) {
        lauf = lauf || { start: new Date(meiner.erstellt).getTime(), weg: "laptop", id: meiner.id };
      } else if (meiner && meiner.status === "fehler") {
        if (lauf) toast("Videotyp erkennen ist fehlgeschlagen: " + (meiner.meldung || "unbekannter Fehler"), true);
        lauf = null;
      } else if (lauf && lauf.id && !meiner && Date.now() - lauf.start < 2 * 60 * 1000) {
        // Auftrag ist gerade erst geschrieben: noch nicht sichtbar
      } else if (lauf) {
        lauf.fertig = true;
      }
    } else if (lauf.weg === "github") {
      const r = await gh(`/repos/${S.repo}/actions/workflows/videotyp.yml/runs?per_page=5`, { roh: false });
      const run = (r.workflow_runs || []).find(x => new Date(x.created_at).getTime() >= lauf.start - 60000);
      if (run && run.status === "completed") {
        if (run.conclusion !== "success") toast("Videotyp erkennen bei GitHub ist fehlgeschlagen.", true);
        else lauf.fertig = true;
        if (run.conclusion !== "success") lauf = null;
      }
    }
  } catch (e) { if (e instanceof Abbruch) throw e; /* offline: Stand behalten */ }
  if (lauf && Date.now() - lauf.start > VT_MAX) lauf = null;
  if (!lauf || lauf.fertig) {
    if (lauf && lauf.fertig) toast("Videotyp erkannt ✓");
    localStorage.removeItem(VT_KEY());
    return lauf && lauf.fertig ? "fertig" : null;
  }
  localStorage.setItem(VT_KEY(), JSON.stringify(lauf));
  return lauf;
}
// Balken und Text weiterlaufen lassen, alle 20 s nachsehen, ob es fertig ist
setInterval(() => {
  if (S.tab !== "ideen" || !S.videotypLaeuft || !$("#vtBalken")) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = videotypLaeuftHtml();
  $("#vtBalken").style.width = tmp.querySelector("#vtBalken").style.width;
  $("#vtInfo").innerHTML = tmp.querySelector("#vtInfo").innerHTML;
}, 1000);
setInterval(async () => {
  if (S.tab !== "ideen" || !S.videotypLaeuft || document.hidden) return;
  const lauf = await videotypPruefen().catch(() => S.videotypLaeuft);
  if (lauf === "fertig" || !lauf) { S.videotypLaeuft = false; zeige("ideen", { frisch: true }); }
  else S.videotypLaeuft = lauf;
}, 20000);
function beispieleAendern(aenderung, nachricht) {
  // wie bei den Ideen: sofort anzeigen, dann speichern (bei Konflikt frisch laden und nochmal anwenden)
  aenderung(S.beispiele = S.beispiele || []);
  if (S.tab === "ideen") ideenZeichnen();
  const pfad = K("beispiele.json");
  speichertGerade = speichertGerade.then(async () => {
    for (let versuch = 0; versuch < 3; versuch++) {
      try {
        let liste = [], sha;
        try { const d = await dateiLesen(pfad); liste = JSON.parse(d.text); sha = d.sha; }
        catch (e) { if (e.status !== 404) throw e; }
        aenderung(liste);
        await dateiSchreiben(pfad, JSON.stringify(liste, null, 2) + "\n", sha, nachricht);
        if (pfad === K("beispiele.json")) { S.beispiele = liste; if (S.tab === "ideen") ideenZeichnen(); }
        toast("Gespeichert ✓");
        return;
      } catch (e) {
        if (e.status !== 409 && e.status !== 422) { toast("Speichern fehlgeschlagen: " + e.message, true); return; }
      }
    }
    toast("Speichern fehlgeschlagen, bitte neu laden.", true);
  });
}

let speichertGerade = Promise.resolve();
// Knopf „Neue Ideen erstellen“: startet den Workflow ideen.yml und wartet, bis ideen.csv sich ändert.
async function neueIdeenErstellen(anzahl) {
  if (S.ideenLaeuft) return;
  const vorher = S.ideenSha, kanalVorher = S.kanal;
  S.ideenLaeuft = true;
  if (S.tab === "ideen") ideenZeichnen();
  try {
    await gh(`/repos/${S.repo}/actions/workflows/ideen.yml/dispatches`, { methode: "POST", body: { ref: S.branch, inputs: mitKanal({ anzahl: String(anzahl || 5) }) } });
    toast("Ideen werden erstellt. Dauert ca. 1–2 Minuten.");
  } catch (e) {
    S.ideenLaeuft = false;
    if (S.tab === "ideen") ideenZeichnen();
    return toast("Start fehlgeschlagen: " + e.message, true);
  }
  const ende = Date.now() + 5 * 60 * 1000;
  while (Date.now() < ende) {
    await new Promise(r => setTimeout(r, 15000));
    if (S.kanal !== kanalVorher) { S.ideenLaeuft = false; return; }  // inzwischen anderer Kanal gewählt
    try {
      const d = await dateiLesen(K("ideen.csv"));
      if (d.sha !== vorher) {
        const alteIds = new Set((S.ideen || []).map(i => i.id));
        S.ideen = csvLesen(d.text); S.ideenSha = d.sha;
        const neu = S.ideen.filter(i => !alteIds.has(i.id) && i.status.toLowerCase() === "vorschlag").length;
        S.ideenLaeuft = false; S.ideenFilter = "Vorschlag";
        if (S.tab === "ideen") ideenZeichnen();
        return toast(neu ? `${neu} neue Ideen sind da!` : "Fertig, aber keine neuen Ideen (vielleicht doppelt).");
      }
    } catch (e) { /* nochmal versuchen */ }
  }
  S.ideenLaeuft = false;
  if (S.tab === "ideen") ideenZeichnen();
  toast("Das dauert länger als gedacht. Schau gleich unter „Läufe“ nach.", true);
}

// Ideen-Karte zur Seite wischen: rechts = freigeben, links = ablehnen (abgelehnte Ideen merkt sich das Ideen-Gedächtnis).
// Die Karte reagiert nur auf waagerechtes Ziehen; senkrecht scrollt die Seite wie immer. Auf der Karte wechselt
// Wischen deshalb nicht den Reiter (siehe [data-wisch] beim Reiter-Wischen unten).
function wischKarte(karte) {
  let start = null, dx = 0, modus = "", letzte = [];
  const id = karte.dataset.wisch;
  const ja = karte.querySelector(".stempel.ja"), nein = karte.querySelector(".stempel.nein");
  const setzen = (x, animiert) => {
    karte.style.transition = animiert ? "transform .25s ease, opacity .25s ease" : "none";
    karte.style.transform = x ? `translateX(${x}px) rotate(${x / 22}deg)` : "";
    const anteil = Math.min(1, Math.abs(x) / (karte.offsetWidth * 0.3));
    ja.style.opacity = x > 0 ? anteil : 0;
    nein.style.opacity = x < 0 ? anteil : 0;
  };
  karte.addEventListener("pointerdown", e => {
    if (e.button || e.target.closest("textarea, input, select, details")) return;
    start = { x: e.clientX, y: e.clientY }; dx = 0; modus = ""; letzte = [[e.clientX, e.timeStamp]];
  });
  karte.addEventListener("pointermove", e => {
    if (!start) return;
    const x = e.clientX - start.x, y = e.clientY - start.y;
    if (!modus) {
      if (Math.abs(x) > 10 && Math.abs(x) > Math.abs(y) * 1.2) { modus = "wischen"; karte.setPointerCapture(e.pointerId); karte.classList.add("wischt"); }
      else if (Math.abs(y) > 10) { start = null; return; }  // senkrecht: Seite scrollen
      else return;
    }
    dx = x;
    letzte.push([e.clientX, e.timeStamp]); if (letzte.length > 5) letzte.shift();
    setzen(dx, false);
  });
  const ende = (e, abgebrochen) => {
    if (!start) return;
    start = null;
    if (modus !== "wischen") return;
    karte.classList.remove("wischt");
    // Tempo nur aus den letzten 120 ms: wer erst anhält und dann loslässt, hat nicht geschnippt
    letzte.push([e.clientX, e.timeStamp]);
    const frisch = letzte.filter(([, t]) => e.timeStamp - t <= 120);
    const [[x1, t1]] = frisch, [x2, t2] = frisch[frisch.length - 1];
    const tempo = t2 > t1 ? (x2 - x1) / (t2 - t1) : 0;  // px/ms
    const weit = Math.abs(dx) > Math.max(90, karte.offsetWidth * 0.33);
    const schnell = Math.abs(tempo) > 0.6 && Math.abs(dx) > 40 && Math.sign(tempo) === Math.sign(dx);
    if (abgebrochen || !(weit || schnell)) return setzen(0, true);
    const rechts = dx > 0;
    karte.style.pointerEvents = "none";
    setzen((rechts ? 1 : -1) * (window.innerWidth + 80), true);
    karte.style.opacity = "0";
    if (navigator.vibrate) navigator.vibrate(12);
    setTimeout(() => ideeEntscheiden(id, rechts ? "freigegeben" : "abgelehnt"), 230);
  };
  karte.addEventListener("pointerup", e => ende(e, false));
  karte.addEventListener("pointercancel", e => ende(e, true));
  // nach dem Wischen keinen Knopf auf der Karte auslösen
  karte.addEventListener("click", e => { if (karte.style.pointerEvents === "none" || Math.abs(dx) > 10) { e.stopPropagation(); e.preventDefault(); dx = 0; } }, true);
}

function ideeEntscheiden(id, status) {
  const alt = (S.ideen.find(x => x.id === id) || {}).notiz || "";
  ideenAendern(l => { const i = l.find(x => x.id === id); if (i) { i.status = status; if (status === "freigegeben") i.notiz = ""; } },
    `App: Idee ${id} → ${status} (gewischt)`, true);
  toast(status === "freigegeben" ? "Freigegeben ✓" : "Abgelehnt. Der Bot merkt sich das.", false, {
    text: "Rückgängig",
    fn: () => ideenAendern(l => { const i = l.find(x => x.id === id); if (i) { i.status = "Vorschlag"; i.notiz = alt; } }, `App: Idee ${id} zurück zu Vorschlag`),
  });
}

function ideenAendern(aenderung, nachricht, leise = false) {
  // Änderung sofort anzeigen, dann bei GitHub speichern (bei Konflikt neu laden und nochmal anwenden)
  if (S.ideen) aenderung(S.ideen);
  if (S.tab === "ideen" && S.ideen) ideenZeichnen();
  const pfad = K("ideen.csv");  // jetzt festhalten: wird inzwischen der Kanal gewechselt, landet es trotzdem im richtigen
  speichertGerade = speichertGerade.then(async () => {
    for (let versuch = 0; versuch < 3; versuch++) {
      try {
        const frisch = await dateiLesen(pfad);
        const liste = csvLesen(frisch.text);
        aenderung(liste);
        const sha = await dateiSchreiben(pfad, csvSchreiben(liste), frisch.sha, nachricht);
        if (pfad !== K("ideen.csv")) { if (!leise) toast("Gespeichert ✓"); return; }
        S.ideenSha = sha;
        S.ideen = liste;
        if (S.tab === "ideen") ideenZeichnen();
        if (!leise) toast("Gespeichert ✓");
        return;
      } catch (e) {
        if (e.status !== 409 && e.status !== 422) { toast("Speichern fehlgeschlagen: " + e.message, true); return; }
      }
    }
    toast("Speichern fehlgeschlagen, bitte neu laden.", true);
  });
}

// ---------- Laptop (Aufträge im Branch "auftraege", erledigt vom Laptop-Wächter) ----------
async function laptopLaden(k = null) {
  try { const d = await dateiLesen("laptop.json", "auftraege", k); S.laptop = JSON.parse(d.text); }
  catch (e) { if (e instanceof Abbruch) throw e; S.laptop = null; }
  return S.laptop;
}
const IM_BEREIT_REITER = ["bereit", "rendert", "final"];

// Einen Eintrag in vorschau/index.json ändern (mit Wiederholung, falls gleichzeitig jemand anderes schreibt)
async function vorschauSetzen(datei, aenderung, nachricht) {
  for (let versuch = 0; versuch < 3; versuch++) {
    const d = await dateiLesen("index.json", VB());
    const alle = JSON.parse(d.text);
    const e = alle.find(x => x.datei === datei);
    if (!e) throw new Error("Video nicht mehr in der Liste");
    aenderung(e);
    try { await dateiSchreiben("index.json", JSON.stringify(alle, null, 2), d.sha, nachricht, VB()); return; }
    catch (err) { if ((err.status !== 409 && err.status !== 422) || versuch === 2) throw err; }
  }
}

// ---------- Mini-Vorschaubilder in den Listen ----------
// Der Bot legt pro Video ein kleines Standbild (v.mini, ca. 10 KB) in den Vorschau-Branch. Fehlt es (ältere Videos),
// wird das große Vorschaubild (v.bild) verkleinert. Einmal geladen, liegt es im Cache „vb-minis“ und kommt sofort.
const MINI_CACHE = "vb-minis";
function miniHtml(v, i) {
  return `<button class="mini" data-mini="${i}" aria-label="Video abspielen">▶</button>`;
}
async function miniHolen(v, branch) {
  const quelle = v.mini || v.bild;
  if (!quelle) return null;
  const schluessel = `https://minis.videobot/${branch}/${encodeURIComponent(quelle)}?${v.sekunden || ""}-${v.aufgefrischt || ""}`;
  const cache = "caches" in window ? await caches.open(MINI_CACHE).catch(() => null) : null;
  const gemerkt = cache && await cache.match(schluessel);
  if (gemerkt) return gemerkt.blob();
  const r = await gh(`/repos/${S.repo}/contents/${encodeURIComponent(quelle)}?ref=${branch}`, { roh: true });
  let blob = await r.blob();
  if (!v.mini) {  // großes Cover: auf Listen-Größe verkleinern, damit der Cache klein bleibt
    try {
      const bild = await createImageBitmap(blob), breite = 180, hoehe = Math.round(bild.height * breite / bild.width);
      const c = document.createElement("canvas"); c.width = breite; c.height = hoehe;
      c.getContext("2d").drawImage(bild, 0, 0, breite, hoehe);
      blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.8)) || blob;
    } catch (e) { /* dann eben das große Bild */ }
  }
  if (cache) cache.put(schluessel, new Response(blob, { headers: { "Content-Type": blob.type || "image/jpeg" } })).catch(() => {});
  return blob;
}
function minisAktivieren(liste) {
  const branch = VB();
  const laden = async knopf => {
    const v = liste[knopf.dataset.mini];
    try {
      const blob = await miniHolen(v, branch);
      if (!blob || !knopf.isConnected) return;
      knopf.style.backgroundImage = `url(${URL.createObjectURL(blob)})`;
      knopf.classList.add("geladen");
    } catch (e) { /* Platzhalter bleibt */ }
  };
  const beobachter = "IntersectionObserver" in window
    ? new IntersectionObserver(eintraege => eintraege.forEach(e => { if (e.isIntersecting) { beobachter.unobserve(e.target); laden(e.target); } }), { rootMargin: "300px" })
    : null;
  document.querySelectorAll("[data-mini]").forEach(knopf => {
    if (beobachter) beobachter.observe(knopf); else laden(knopf);
    // Antippen spielt das Video ab (wie „Video laden“)
    knopf.onclick = () => {
      const p = $("#player" + knopf.dataset.mini);
      const b = p && p.querySelector("button[data-i]");
      if (b && !b.disabled) b.click();
      if (p) p.scrollIntoView({ behavior: "smooth", block: "center" });
    };
  });
}

// „Video ansehen“ und „Vorschaubild“ für eine Liste aktivieren
function medienAktivieren(liste) {
  minisAktivieren(liste);
  document.querySelectorAll("[data-i]").forEach(btn => btn.onclick = async () => {
    const v = liste[btn.dataset.i];
    btn.disabled = true; btn.textContent = "Lädt …";
    try {
      const r = await gh(`/repos/${S.repo}/contents/${encodeURIComponent(v.datei)}?ref=${VB()}`, { roh: true });
      const url = URL.createObjectURL(await r.blob());
      $("#player" + btn.dataset.i).innerHTML = `<video src="${url}" controls playsinline autoplay></video>`;
    } catch (e) { toast("Video konnte nicht geladen werden: " + e.message, true); btn.disabled = false; btn.textContent = "▶ Video laden"; }
  });
  document.querySelectorAll("[data-cover]").forEach(btn => btn.onclick = async () => {
    const v = liste[btn.dataset.cover];
    btn.disabled = true; btn.textContent = "Lädt …";
    try {
      const r = await gh(`/repos/${S.repo}/contents/${encodeURIComponent(v.bild)}?ref=${VB()}`, { roh: true });
      const url = URL.createObjectURL(await r.blob());
      $("#cover" + btn.dataset.cover).innerHTML = `<a href="${url}" download="${esc(v.bild)}"><img src="${url}" alt="Vorschaubild" style="width:100%;max-width:270px;border-radius:12px"></a>
        <div class="klein">Antippen zum Speichern, z. B. für YouTube.</div>`;
    } catch (e) { toast("Bild konnte nicht geladen werden: " + e.message, true); btn.disabled = false; btn.textContent = "🖼 Vorschaubild ansehen"; }
  });
}

function laptopFortschritt() {
  const l = S.laptop;
  if (!l || !laptopOnline() || l.status !== "arbeitet") return "";
  const f = l.fortschritt || {};
  const minuten = l.start ? Math.max(0, Math.round((Date.now() - new Date(l.start).getTime()) / 60000)) : null;
  if (!f.titel) return `<div class="klein">Gerade: ${esc(l.aktuell || "Auftrag")}${minuten !== null ? ` · seit ${minuten} Min.` : ""}</div>
    <div class="balken"><div style="width:3%"></div></div><div class="klein">Startet … (Programme werden geladen)</div>`;
  const p = Math.max(0, Math.min(100, Number(f.prozent) || 0));
  const von = Number(f.von) || 1, nr = Number(f.nr) || 1;
  const gesamt = Math.round(((nr - 1) + p / 100) / von * 100);
  return `<div class="fortschritt">
      <div class="klein">${von > 1 ? `Video ${nr} von ${von}` : "Video"}${minuten !== null ? ` · läuft seit ${minuten} Min.` : ""}</div>
      <div style="margin:2px 0 4px"><b>${esc(f.titel)}</b></div>
      <div class="balken"><div style="width:${p}%"></div></div>
      <div class="schalter klein"><span>${esc(f.text || "")}${f.detail ? " · " + esc(f.detail) : ""}</span><span>${p} %</span></div>
      ${von > 1 ? `<div class="klein" style="margin-top:6px">Gesamt</div><div class="balken klein-balken"><div style="width:${gesamt}%"></div></div>` : ""}
      <div class="klein" style="opacity:.7">Aktualisiert ${datumDe(l.zeit)}</div>
    </div>`;
}
// Live nachladen: „Läufe“ ganz (Aufträge, Auswertung; neu gezeichnet nur bei Änderungen), bei „Bereit“ nur der Fortschritt
setInterval(async () => {
  if (S.tab === "laeufe" && !document.hidden && !$("#tabs").hidden) return zeige("laeufe", { still: true });
  if (S.tab !== "bereit" || document.hidden || !$("#lapFortschritt")) return;
  try { await laptopLaden(); const el = $("#lapFortschritt"); if (el) el.innerHTML = S.tab === "bereit" && !(S.laptop?.aktuell || "").startsWith("Finales") ? "" : laptopFortschritt(); } catch (e) { /* egal */ }
}, 30000);
function laptopOnline() {
  return S.laptop && (Date.now() - new Date(S.laptop.zeit).getTime()) < 12 * 60 * 1000;
}
async function laptopAuftrag(auftrag) {  // ein Auftrag oder eine Liste (wird in einem Rutsch gespeichert)
  const neue = Array.isArray(auftrag) ? auftrag : [auftrag];
  for (let versuch = 0; versuch < 3; versuch++) {
    let liste = [], sha;
    try { const d = await dateiLesen("auftraege.json", "auftraege"); liste = JSON.parse(d.text); sha = d.sha; }
    catch (e) { if (e.status === 404) throw new Error("Der Laptop-Wächter wurde noch nie gestartet."); throw e; }
    const eintraege = neue.map((a, n) => ({ id: Date.now().toString(36) + (n ? "-" + n : ""), status: "neu", erstellt: new Date().toISOString(),
      ...(S.kanal ? { kanal: S.kanal } : {}), ...a }));
    liste.push(...eintraege);
    liste = liste.slice(-Math.max(30, neue.length + 10));
    try { await dateiSchreiben("auftraege.json", JSON.stringify(liste, null, 2), sha, `App: Auftrag ${neue[0].art}${neue.length > 1 ? " ×" + neue.length : ""}`, "auftraege"); return eintraege.map(e => e.id); }
    catch (e) { if ((e.status !== 409 && e.status !== 422) || versuch === 2) throw e; }
  }
}
const AUFTRAG_NAMEN = { videotyp: "Videotyp erkennen", loeschen: "Löschen", aufraeumen: "Aufräumen", stile_loeschen: "Neon/Karte löschen", rohschnitt: "Rohschnitte", final: "Finales Video", ueberarbeiten: "Überarbeitung", auffrischen: "Auf neuesten Stand" };

// ---------- Auswertung laden (gemeinsam für Statistik und Helfer) ----------
async function neuesteAuswertung(k = null) {
  let dateien = [];
  try { dateien = await gh(`/repos/${S.repo}/contents/${K("daten/statistiken")}?ref=${S.branch}`, { k }); }
  catch (e) { if (e.status !== 404) throw e; }
  return dateien.filter(d => /^\d{4}-\d{2}-\d{2}\.json$/.test(d.name)).sort((a, b) => b.name.localeCompare(a.name))[0] || null;
}
async function auswertungLaden(k) {
  const neueste = await neuesteAuswertung(k);
  if (!neueste) {
    k.zeichnen();
    $("#inhalt").innerHTML = `<p class="leer">Noch keine Auswertung. Sie läuft montags und donnerstags, oder starte sie unter „Läufe“.</p>`;
    return false;
  }
  S.statistik = JSON.parse((await dateiLesen(neueste.path, S.branch, k)).text);
  return true;
}

// ---------- Helfer zeichnen ----------
function helferZeichnen() {
  const st = S.statistik, plan = st.wochenplan || {}, profil = st.profil || {}, antworten = st.antworten || [];
  const bio = profil.neue_bio || {};
  const kopieren = (text) => `<button class="b" data-kopie="${esc(text)}">📋 Kopieren</button>`;
  $("#inhalt").innerHTML = `
    <p class="klein">Stand: ${esc(st.datum || "")}. Die Helfer machen nur Vorschläge, abschicken tust du selbst.</p>

    <h2>📅 Wochenplan</h2>
    ${plan.tipp ? `<div class="karte"><b>Tipp der Woche:</b> ${esc(plan.tipp)}</div>` : ""}
    ${(plan.tage || []).map(t => `<div class="karte">
        <b>${esc(t.datum)}</b> · <span class="klein">TikTok ${esc(t.tiktok || "–")} · Insta ${esc(t.instagram || "–")} · YouTube ${esc(t.youtube || "–")}</span>
        <div style="margin-top:4px">${esc(t.idee)}</div>
        <div class="klein">${esc(t.warum || "")}</div></div>`).join("") || `<p class="leer">Noch kein Wochenplan.</p>`}

    <h2>👤 Profil-Check</h2>
    ${profil.punkte ? `<div class="karte">
        <div class="schalter"><div>Dein Profil</div><div class="punkte">${esc(profil.punkte)}/10</div></div>
        ${(profil.staerken || []).length ? `<div class="klein" style="margin-top:6px">👍 ${profil.staerken.map(esc).join(" · ")}</div>` : ""}
        ${(profil.schwaechen || []).length ? `<div class="klein" style="margin-top:4px">👎 ${profil.schwaechen.map(esc).join(" · ")}</div>` : ""}
        ${profil.neuer_name ? `<label>Vorschlag Name</label><div class="zitat">${esc(profil.neuer_name)}</div><div class="zeile">${kopieren(profil.neuer_name)}</div>` : ""}
        ${Object.entries(bio).map(([p, t]) => `<label>Neue Bio für ${esc(NAMEN[p] || p)}</label><div class="zitat">${esc(t)}</div><div class="zeile">${kopieren(t)}</div>`).join("")}
        ${(profil.tipps || []).length ? `<label>Tipps</label><ul class="klein">${profil.tipps.map(t => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
      </div>` : `<p class="leer">Noch kein Profil-Check. Trag dein Profil in config.yaml unter „mein_profil“ ein oder richte den Instagram-Zugang ein.</p>`}

    <h2>💬 Antworten auf Kommentare</h2>
    ${antworten.map(a => `<div class="karte">
        <div class="klein">${esc(NAMEN[a.plattform] || a.plattform)} · ${esc(a.von)} · ${esc(a.datum)} · <a href="${esc(a.link)}" target="_blank" rel="noopener">Video öffnen</a></div>
        <div style="margin-top:4px">„${esc(a.text)}“</div>
        <div class="zitat">${esc(a.antwort)}</div>
        <div class="zeile">${kopieren(a.antwort)}${a.idee ? `<button class="b ok" data-idee="${esc(a.idee)}">💡 Als Idee merken</button>` : ""}</div>
      </div>`).join("") || `<p class="leer">Keine neuen Kommentare gefunden (oder Zugang noch nicht eingerichtet).</p>`}`;
  document.querySelectorAll("[data-kopie]").forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.kopie); toast("Kopiert ✓"); }
    catch (_) { toast("Kopieren nicht möglich, bitte Text gedrückt halten.", true); }
  });
  document.querySelectorAll("[data-idee]").forEach(b => b.onclick = () => {
    b.disabled = true;
    ideenAendern(l => {
      const id = Math.max(0, ...l.map(i => parseInt(i.id) || 0)) + 1;
      l.push({ id: String(id), idee: b.dataset.idee, status: "Vorschlag", erstellt: new Date().toISOString().slice(0, 10), produziert: "", notiz: "Aus einem Kommentar" });
    }, "App: Idee aus Kommentar");
  });
}

// ---------- Statistik zeichnen ----------
const NAMEN = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
const PLATTFORMEN = [["alle", "Alle"], ["tiktok", "TikTok"], ["instagram", "Insta"], ["youtube", "YouTube"], ["nische", "🔥 Nische"], ["tests", "🧪 Tests"], ["hook", "🎣 Hook"]];
// Hook-Agent: was er aus Kritik, deinen Entscheidungen und echten Zahlen gelernt hat (daten/hook_gedaechtnis.json)
const QUELLE_NAMEN = { zahlen: "📈 echte Zahlen", julien: "👤 deine Entscheidung", kritiker: "🤖 Kritiker" };
function hookZeichnen(g) {
  if (!g) return `<p class="leer">Der Hook-Agent hat noch nichts gelernt. Nach den ersten Rohschnitten steht hier, welche Fehler er nicht mehr macht und was funktioniert.</p>`;
  const lekt = g.lektionen || [], hooks = (g.hooks || []).slice(-12).reverse();
  const zeile = l => `<div class="lektion"><span>${l.art === "vermeiden" ? "❌" : "✅"}</span><div>${esc(l.regel)}<div class="klein">${esc(QUELLE_NAMEN[l.quelle] || l.quelle)}${l.belege > 1 ? ` · ${l.belege} Videos` : ""}</div></div></div>`;
  const signale = h => [
    h.kritiker ? `🤖 ${zahl(h.kritiker.note)}/10` : "",
    h.umgeschrieben ? "✎ umgeschrieben" : "",
    h.julien === "verworfen" ? `👎 verworfen${h.julien_grund ? ": " + esc(h.julien_grund) : ""}` : h.julien === "freigegeben" ? "👍 fertig" : "",
    (h.wuensche || []).some(w => w.hook) ? "💬 Wunsch zum Anfang" : "",
    h.zahlen && h.zahlen.aufrufe_faktor != null ? `📈 ${String(h.zahlen.aufrufe_faktor).replace(".", ",")}x Aufrufe` : "",
    h.zahlen && h.zahlen.halten_3s != null ? `⏱ ${Math.round(h.zahlen.halten_3s * 100)} % nach 3 s` : "",
  ].filter(Boolean).join(" · ");
  return `
    <p class="klein">Ein eigener Agent kümmert sich nur um die ersten 2 Sekunden: den ersten Satz und den Text im Bild. Er lernt aus dem Kritiker, aus deinen Entscheidungen hier in der App und aus echten Zuschauerzahlen.${g.gelernt_am ? " Zuletzt gelernt: " + esc(g.gelernt_am.split("-").reverse().join(".")) : ""}</p>
    ${g.zusammenfassung ? `<div class="karte">${esc(g.zusammenfassung)}</div>` : ""}
    ${lekt.length ? `<h2>Lektionen</h2><div class="karte">${lekt.filter(l => l.art === "vermeiden").map(zeile).join("")}${lekt.filter(l => l.art !== "vermeiden").map(zeile).join("")}</div>` : `<p class="leer">Noch keine Lektionen. Sie entstehen nach ein paar Rohschnitten.</p>`}
    ${hooks.length ? `<h2>Letzte Hooks</h2>${hooks.map(h => `<div class="karte">
      <div>„${esc(h.hook_final || h.hook)}“</div>
      ${h.hook_text_final ? `<div class="klein">Text im Bild: <b>${esc(h.hook_text_final)}</b></div>` : ""}
      ${h.umgeschrieben && h.hook ? `<div class="klein">Agent hatte: „${esc(h.hook)}“</div>` : ""}
      <div class="klein" style="margin-top:4px">${signale(h) || "noch keine Rückmeldung"}</div></div>`).join("")}` : ""}`;
}
function nischeZeichnen(st) {
  const liste = st.nische || [];
  return `
    <p class="klein">Videos aus deiner Nische, die viel besser liefen als der Durchschnitt ihres Kontos. Stand: ${esc(st.datum || "")}</p>
    ${st.nische_muster ? `<h2>Was gerade funktioniert</h2><div class="karte">${esc(st.nische_muster)}</div>` : ""}
    ${(st.nische_hinweise || []).map(h => `<div class="karte klein">⚠️ ${esc(h)}</div>`).join("")}
    <h2>Ausreißer</h2>
    ${liste.map(v => `<div class="karte">
        <div class="schalter"><span class="klein">${esc(NAMEN[v.plattform] || v.plattform)} · ${esc(v.konto)} · ${esc(v.datum)}</span><span class="faktor">${esc(v.faktor)}x</span></div>
        ${v.thema ? `<div style="margin-top:4px"><b>${esc(v.thema)}</b></div>` : ""}
        ${v.hook_formel ? `<div class="klein">Hook: ${esc(v.hook_formel)}</div>` : ""}
        ${v.warum ? `<div class="klein">${esc(v.warum)}</div>` : ""}
        <div class="metriken">${v.aufrufe != null ? `<span>Aufrufe <b>${zahl(v.aufrufe)}</b></span>` : ""}<span>Likes <b>${zahl(v.likes)}</b></span><span>Kommentare <b>${zahl(v.kommentare)}</b></span></div>
        <a class="klein" href="${esc(v.link)}" target="_blank" rel="noopener">Original ansehen</a>
      </div>`).join("") || `<p class="leer">Noch keine Ausreißer. Trag unter „Mehr“ Konten aus deiner Nische ein.</p>`}`;
}
const DIM_NAMEN = { serie: "📺 Serien", stil: "Bildstil", stimme: "Stimme", tempo: "Schnitt-Tempo", hook: "Hook-Art" };
const WERT_NAMEN = { keine: "ohne Serie", figur: "Schnipp", neon: "Neon-Linien (alt)", karte: "Karten & Doku (alt)", schnell: "schnell (2 s)", mittel: "mittel (3 s)" };
function testsZeichnen(st) {
  const t = st.tests || {};
  const werte = t.werte || {};
  const dims = Object.keys(werte);
  return `
    <p class="klein">Jedes Video bekommt eine andere Mischung aus Stil, Stimme, Tempo und Hook. 1,0 = so gut wie dein Durchschnitt, 2,0 = doppelt so viele Aufrufe. Gewinner werden künftig öfter genommen. Stand: ${esc(st.datum || "")}</p>
    ${dims.map(d => {
      const liste = Object.entries(werte[d]).sort((a, b) => b[1].schnitt - a[1].schnitt);
      const max = Math.max(...liste.map(([, v]) => v.schnitt), 1);
      return `<h2>${esc(DIM_NAMEN[d] || d)}</h2><div class="karte">${liste.map(([w, v], i) => `
        <div class="schalter"><span>${i === 0 && liste.length > 1 ? "🏆 " : ""}${esc(WERT_NAMEN[w] || w)} <span class="klein">(${v.n} Videos)</span></span><b>${String(v.schnitt).replace(".", ",")}</b></div>
        <div class="testbalken"><div style="width:${Math.round(v.schnitt / max * 100)}%"></div></div>`).join("")}</div>`;
    }).join("") || `<p class="leer">Noch keine Testergebnisse. Sie erscheinen, sobald die ersten Videos online sind und Zahlen haben.</p>`}
    ${(t.videos || []).length ? `<h2>Videos im Test</h2>${t.videos.slice(-15).reverse().map(v => `<div class="karte">
      <div class="schalter"><b>${esc(v.titel || "")}</b><span class="faktor">${String(v.score).replace(".", ",")}x</span></div>
      <div class="klein">${Object.entries(v.variante || {}).map(([d, w]) => `${esc(DIM_NAMEN[d] || d)}: ${esc(WERT_NAMEN[w] || w)}`).join(" · ")}</div></div>`).join("")}` : ""}`;
}
function statistikZeichnen() {
  const st = S.statistik;
  const p = S.plattform;
  if (p === "hook" && S.hookGedaechtnis === undefined) {
    $("#inhalt").innerHTML = `<p class="leer">Lade, was der Hook-Agent gelernt hat …</p>`;
    dateiLesen(K("daten/hook_gedaechtnis.json")).then(d => JSON.parse(d.text)).catch(() => null)
      .then(g => { S.hookGedaechtnis = g; if (S.plattform === "hook") statistikZeichnen(); });
    return;
  }
  if (p === "nische" || p === "tests" || p === "hook") {
    $("#inhalt").innerHTML = `<div class="segment">${PLATTFORMEN.map(([k, n]) => `<button data-p="${k}" class="${k === p ? "aktiv" : ""}">${n}</button>`).join("")}</div>` + (p === "nische" ? nischeZeichnen(st) : p === "tests" ? testsZeichnen(st) : hookZeichnen(S.hookGedaechtnis));
    document.querySelectorAll("[data-p]").forEach(b => b.onclick = () => { S.plattform = b.dataset.p; statistikZeichnen(); });
    return;
  }
  const posts = (st.buffer || []).filter(x => p === "alle" || (x.plattform || "").toLowerCase().includes(p));
  const summe = k => posts.reduce((s, x) => s + (Number(x.metriken?.[k]) || 0), 0);
  const views = summe("views");
  const analyse = p === "alle" ? st.analyse : (st.analyse_plattformen || {})[p];
  const sortiert = [...posts].sort((a, b) => (b.datum || "").localeCompare(a.datum || ""));
  const metrik = (m, k, name) => m?.[k] != null ? `<span>${name} <b>${zahl(m[k])}</b></span>` : "";
  const ytExtra = p === "youtube" && (st.youtube || []).length ? `
    <h2>YouTube Analytics (28 Tage)</h2>
    ${st.youtube.slice(0, 10).map(v => `<div class="karte"><b>${esc(v.titel || v.video)}</b><div class="metriken">
      <span>Aufrufe <b>${zahl(v.views)}</b></span><span>Likes <b>${zahl(v.likes)}</b></span>
      <span>Ø gesehen <b>${zahl(v.averageViewPercentage)} %</b></span><span>Abos <b>+${zahl(v.subscribersGained)}</b></span></div></div>`).join("")}` : "";
  $("#inhalt").innerHTML = `
    <div class="segment">${PLATTFORMEN.map(([k, n]) => `<button data-p="${k}" class="${k === p ? "aktiv" : ""}">${n}</button>`).join("")}</div>
    <p class="klein">Stand der Auswertung: ${esc(st.datum || "")}</p>
    <div class="kacheln">
      <div class="kachel"><b>${posts.length}</b><span>Videos</span></div>
      <div class="kachel"><b>${zahl(views)}</b><span>Aufrufe</span></div>
      <div class="kachel"><b>${posts.length ? zahl(views / posts.length) : "–"}</b><span>Ø Aufrufe</span></div>
      <div class="kachel"><b>${zahl(summe("likes"))}</b><span>Likes</span></div>
      <div class="kachel"><b>${zahl(summe("comments"))}</b><span>Kommentare</span></div>
      <div class="kachel"><b>${zahl(summe("shares"))}</b><span>Geteilt</span></div>
    </div>
    ${analyse ? `<h2>Einschätzung der KI</h2><div class="karte">${esc(analyse)}</div>` : ""}
    <h2>Letzte Videos</h2>
    ${sortiert.slice(0, 30).map(x => `
      <div class="karte">
        <div class="klein">${esc(NAMEN[(x.plattform || "").toLowerCase()] || x.plattform)} · ${esc(x.datum)}</div>
        <div>${esc((x.text || "").split("\n")[0].slice(0, 120))}</div>
        <div class="metriken">${metrik(x.metriken, "views", "Aufrufe")}${metrik(x.metriken, "likes", "Likes")}${metrik(x.metriken, "comments", "Kommentare")}
          ${metrik(x.metriken, "shares", "Geteilt")}${metrik(x.metriken, "saves", "Gespeichert")}${metrik(x.metriken, "reach", "Reichweite")}
          ${Object.keys(x.metriken || {}).length ? "" : "<span>noch keine Zahlen</span>"}</div>
      </div>`).join("") || `<p class="leer">Für diese Plattform gibt es noch keine Videos.</p>`}
    ${ytExtra}`;
  document.querySelectorAll("[data-p]").forEach(b => b.onclick = () => { S.plattform = b.dataset.p; statistikZeichnen(); });
}

// ---------- Start ----------
document.querySelectorAll("nav button").forEach(b => (b.onclick = () => zeige(b.dataset.tab)));

// Wischen nach links/rechts wechselt den Reiter
(() => {
  let x0 = null, y0 = 0, t0 = 0;
  const ignorieren = el => el.closest("input, textarea, select, video, .segment, [data-kein-wischen], [data-wisch]");
  document.addEventListener("touchstart", e => {
    if (e.touches.length !== 1 || $("#tabs").hidden || ignorieren(e.target)) { x0 = null; return; }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now();
  }, { passive: true });
  document.addEventListener("touchend", e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8 || Date.now() - t0 > 700) return;
    const tabs = [...document.querySelectorAll("nav button")].map(b => b.dataset.tab);
    const neu = tabs[tabs.indexOf(S.tab) + (dx < 0 ? 1 : -1)];
    if (!neu) return;
    zeige(neu);
  }, { passive: true });
})();
$("#neuLaden").onclick = () => (S.token ? zeige(S.tab, { frisch: true }) : anmeldeSeite());
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
if (S.token && S.repo) start().catch(e => anmeldeSeite(e.status === 401 ? "Der Token ist ungültig oder abgelaufen." : "Verbindung fehlgeschlagen: " + e.message));
else anmeldeSeite();
