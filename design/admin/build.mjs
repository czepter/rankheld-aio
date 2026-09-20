// Emits the artboards for the admin control plane.
//   node design/admin/build.mjs
import { writeFileSync } from "node:fs";
import { page, pagehead } from "../shell.mjs";
import { badge, table } from "../ui.mjs";
import { icon } from "../icons.mjs";

const THEMES = ["dark", "light"];

const out = (name, build) => {
  for (const theme of THEMES) {
    const file = theme === "light" ? name.replace(".dc.html", ".light.dc.html") : name;
    const html = build(theme);
    writeFileSync(new URL(`./${file}`, import.meta.url), html);
    console.log("wrote", file, html.length);
  }
};

const NAV = [
  {
    label: "ADMINISTRATION",
    items: [
      { key: "admin", label: "Übersicht", icon: icon.layout },
      { key: "users", label: "Benutzer", icon: icon.users },
      { key: "workers", label: "Worker-Logs", icon: icon.history },
      { key: "dataforseo", label: "DataForSEO", icon: icon.banknote },
      { key: "settings", label: "Einstellungen", icon: icon.gear },
    ],
  },
];

const FOOT = [];

const BRAND = {
  icon: icon.shield,
  name: "Control Plane",
  sub: "Operations",
};

/* One height for the whole row: the app mixes sm and icon sizes here. */
const RIGHT = `<a href="#" class="btn btn-outline">${icon.arrowLeft}<span>Zurück zur App</span></a>
      <span class="vdiv"></span>
      <span class="btn btn-outline btn-icon">${icon.sun}</span>
      <span class="btn btn-outline btn-icon">${icon.globe}</span>
      <span class="btn btn-outline btn-icon" style="font-size:12px;font-weight:600">CZ</span>`;

const shell = (opts) => (theme) =>
  page({
    nav: NAV,
    foot: FOOT,
    brand: BRAND,
    project: null,
    right: RIGHT,
    note: "Build 2026.09.20 · commit 903a351",
    width: 1440,
    theme,
    ...opts,
  });

/* ── shared bits ────────────────────────────────────────────────── */

const cardhead = (title, note = "", right = "") => `<div class="cardhead">
          <div style="min-width:0">
            <h2 class="cardtitle">${title}</h2>
            ${note ? `<p class="cardnote" style="margin:2px 0 0">${note}</p>` : ""}
          </div>
          ${right}
        </div>`;

const statCard = (label, value, iconSvg, note) => `<div class="card">
          <div style="display:flex;flex-direction:column;gap:8px;padding:20px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px">
              <span style="font-size:13px;color:var(--muted-foreground)">${label}</span>
              <span style="color:var(--muted-foreground);display:inline-flex">${iconSvg}</span>
            </div>
            <p style="margin:0;font-size:30px;font-weight:600;letter-spacing:-0.02em;font-variant-numeric:tabular-nums">${value}</p>
            ${note ? `<p style="margin:0;font-size:12px;color:var(--muted-foreground)">${note}</p>` : ""}
          </div>
        </div>`;

const statusBadge = (status) => {
  const map = {
    success: ["Erfolgreich", "var(--success)"],
    running: ["Läuft", "var(--src-gsc)"],
    partial: ["Teilweise", "var(--warning)"],
    failure: ["Fehler", "var(--destructive)"],
    queued: ["queued", "var(--muted-foreground)"],
    completed: ["completed", "var(--success)"],
    started: ["started", "var(--src-gsc)"],
    failed: ["failed", "var(--destructive)"],
    scheduled: ["scheduled", "var(--muted-foreground)"],
  };
  const [text, color] = map[status] ?? [status, "var(--muted-foreground)"];
  return badge(text, color);
};

const select = (label, value, muted = false) => `<div class="field">
              <span class="label">${label}</span>
              <span class="input select${muted ? " is-placeholder" : ""}">${value}${icon.chevronDown}</span>
            </div>`;

const mono = (t) => `<span class="code">${t}</span>`;

/* ── Main.dc.html — Übersicht ───────────────────────────────────── */

const QUEUES = [
  ["serp-tracking", 1240, 12, 0],
  ["onpage-crawl", 318, 6, 2],
  ["gsc-sync", 0, 0, 0],
  ["search-volume", 96, 1, 0],
];

const queueRow = ([name, waiting, active, failed]) =>
  `<div style="display:grid;grid-template-columns:minmax(0,1fr) 84px 84px 84px;align-items:center;gap:12px;padding:10px 20px;border-top:1px solid var(--border-subtle)">
            <span class="code">${name}</span>
            <span class="num" style="font-size:13px">${waiting.toLocaleString("de-DE")}</span>
            <span class="num" style="font-size:13px">${active}</span>
            <span class="num" style="font-size:13px;${failed ? "color:var(--destructive);font-weight:600" : "color:var(--muted-foreground)"}">${failed}</span>
          </div>`;

const overviewContent = `    <section class="content">

      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px">
${statCard("Benutzer gesamt", "1.284", icon.users, "+38 in den letzten 30 Tagen")}
${statCard("Bestätigte Benutzer", "1.109", icon.shield, "86,4 % der Konten")}
${statCard("Registrierungen heute", "7", icon.plus, "Durchschnitt 30 T.: 4,2")}
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:16px">

        <div class="card">
${cardhead("Queues", "BullMQ · Stand 06:14", `<span class="badge" style="background:color-mix(in srgb, var(--success) 12%, transparent);color:var(--success)">Worker verbunden</span>`)}
          <div style="display:grid;grid-template-columns:minmax(0,1fr) 84px 84px 84px;gap:12px;padding:4px 20px 8px;font-size:12px;color:var(--muted-foreground)">
            <span>Queue</span><span style="text-align:right">Wartend</span><span style="text-align:right">Aktiv</span><span style="text-align:right">Fehler</span>
          </div>
${QUEUES.map(queueRow).join("\n")}
          <div class="tablefoot"><span>2 fehlgeschlagene Jobs in onpage-crawl</span><span class="btn btn-outline btn-sm">Fehlerhafte Jobs ansehen</span></div>
        </div>

        <div class="card">
${cardhead("Nächste Läufe", "8 Zeitpläne aktiv", `<a href="#" class="morelink">Worker-Logs</a>`)}
          <div class="cardbody" style="display:flex;flex-direction:column;gap:10px">
            <dl class="kv"><dt>Tägliches SERP-Tracking</dt><dd>heute, 02:00</dd></dl>
            <dl class="kv"><dt>GSC-Freshness-Prüfung</dt><dd>heute, 07:00</dd></dl>
            <dl class="kv"><dt>Tägliche Page Discovery</dt><dd>heute, 03:30</dd></dl>
            <dl class="kv"><dt>Tägliches Suchvolumen</dt><dd>heute, 04:15</dd></dl>
            <div class="sep"></div>
            <dl class="kv"><dt>Wöchentliche Rendering-Erkennung</dt><dd>So, 01:00</dd></dl>
            <dl class="kv"><dt>Monatliche Cloud CWV</dt><dd>01.10., 01:30</dd></dl>
          </div>
        </div>

      </div>

      <div class="card">
${cardhead("Letzte Worker-Läufe", "Die zehn jüngsten Task-Ereignisse", `<a href="#" class="morelink">Alle Ereignisse</a>`)}
${table({
  head: [
    { label: "Zeit" },
    { label: "Task" },
    { label: "Event" },
    { label: "Status" },
    { label: "Dauer", align: "right" },
    { label: "Ergebnis", align: "right" },
  ],
  rows: [
    [mono("06:12:04"), "daily-serp-tracking", mono("completed"), statusBadge("success"), "4.812 ms", "312 gemessen"],
    [mono("06:05:41"), "gsc-freshness-probe", mono("completed"), statusBadge("success"), "1.204 ms", "4 Properties frisch"],
    [mono("05:58:10"), "onpage-crawl", mono("failed"), statusBadge("failure"), "62.004 ms", "2 Seiten Timeout"],
    [mono("05:40:22"), "daily-page-discovery", mono("completed"), statusBadge("partial"), "18.330 ms", "1.284 Seiten · 3 übersprungen"],
    [mono("04:15:00"), "daily-search-volume", mono("completed"), statusBadge("success"), "9.771 ms", "312 Einheiten"],
    [mono("03:30:00"), "daily-page-discovery", mono("started"), statusBadge("running"), "—", "läuft"],
  ],
})}
      </div>

    </section>`;

out("Main.dc.html", shell({
  active: "admin",
  height: 1180,
  head: pagehead({ title: "Übersicht", eyebrow: "Schneller Überblick über deine Anwendung.", actions: [] }),
  content: overviewContent,
}));

/* ── Benutzer.dc.html ───────────────────────────────────────────── */

const userCell = (name, email) => `<div style="display:flex;flex-direction:column;gap:2px;min-width:0">
              <span class="trunc" style="font-weight:500">${name}</span>
              <span class="trunc" style="font-size:12px;color:var(--muted-foreground)">${email}</span>
            </div>`;

const USERS = [
  ["Mira Halbach", "mira@halbach-media.de", "admin", true, "Aktiv", "12.03.2025"],
  ["Jonas Reiter", "j.reiter@northbound.io", "user", true, "Aktiv", "04.04.2025"],
  ["Elif Kaya", "elif@kaya-seo.com", "user", true, "Aktiv", "19.04.2025"],
  ["Tobias Lang", "tobias.lang@werkraum.de", "user", false, "Aktiv", "02.05.2025"],
  ["Sara Brunner", "sara@brunner.agency", "user", true, "Gesperrt", "17.05.2025"],
  ["Nils Ottersbach", "nils@ottersbach.dev", "user", true, "Aktiv", "28.06.2025"],
  ["Hanna Vogt", "hanna.vogt@stadtwerke-ka.de", "user", false, "Aktiv", "09.08.2025"],
  ["Peer Simonsen", "peer@simonsen.no", "user", true, "Aktiv", "01.09.2025"],
];

const usersContent = `    <section class="content">
      <div class="card">
${table({
  head: [
    { label: "Benutzer" },
    { label: "Rolle" },
    { label: "Bestätigt" },
    { label: "Status" },
    { label: "Erstellt", align: "right" },
    { label: "Aktion", align: "right" },
  ],
  rows: USERS.map(([name, email, role, verified, status, created]) => [
    userCell(name, email),
    role === "admin" ? badge("admin", "var(--src-gsc)") : `<span class="badge badge-outline">user</span>`,
    verified ? badge("Ja", "var(--success)") : `<span class="badge badge-outline">Nein</span>`,
    status === "Gesperrt" ? badge("Gesperrt", "var(--destructive)") : `<span class="badge badge-secondary">Aktiv</span>`,
    created,
    `<a href="#" class="morelink">Bearbeiten</a>`,
  ]),
  foot: "Seite 1 von 5 · 94 gesamt",
})}
      </div>
    </section>`;

out("Benutzer.dc.html", shell({
  active: "users",
  height: 800,
  head: pagehead({
    title: "Benutzer",
    eyebrow: "Suche, sieh und verwalte Benutzer.",
    actions: [`<span class="input is-placeholder" style="width:280px;gap:8px">${icon.search}Name oder E-Mail suchen</span>`],
  }),
  content: usersContent,
}));

/* ── BenutzerDetail.dc.html ─────────────────────────────────────── */

const detailContent = `    <section class="content">
      <div style="display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:16px;align-items:start">

        <div class="card">
${cardhead("Profil", "Benutzerprofil und Rolle bearbeiten.")}
          <div class="cardbody" style="display:flex;flex-direction:column;gap:16px">
            <div class="field">
              <label class="label" for="u-name">Name</label>
              <span class="input" id="u-name">Mira Halbach</span>
            </div>
            <div class="field">
              <label class="label" for="u-mail">E-Mail</label>
              <span class="input" id="u-mail">mira@halbach-media.de</span>
            </div>
${select("Rolle", "admin")}
            <div class="sep"></div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:16px">
              <div style="min-width:0">
                <span class="label">E-Mail bestätigt</span>
                <p class="hint">Bestätigt am 12.03.2025 über den Anmeldelink.</p>
              </div>
              <span class="switch is-on"></span>
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px">
              <span class="btn btn-ghost">Abbrechen</span>
              <span class="btn btn-primary">Speichern</span>
            </div>
          </div>
        </div>

        <div style="display:flex;flex-direction:column;gap:16px">
          <div class="card">
${cardhead("Konto")}
            <div class="cardbody" style="display:flex;flex-direction:column;gap:10px">
              <dl class="kv"><dt>ID</dt><dd>${mono("usr_8f21c4")}</dd></dl>
              <dl class="kv"><dt>Erstellt</dt><dd>12.03.2025</dd></dl>
              <dl class="kv"><dt>Letzte Anmeldung</dt><dd>heute, 05:48</dd></dl>
              <dl class="kv"><dt>Projekte</dt><dd>3</dd></dl>
              <dl class="kv"><dt>Getrackte Keywords</dt><dd>312</dd></dl>
            </div>
          </div>

          <div class="card" style="border-color:color-mix(in srgb, var(--destructive) 40%, transparent)">
${cardhead("Gefährliche Aktionen", "Vorsicht — diese Aktionen sind sofort wirksam.")}
            <div class="cardbody" style="display:flex;flex-direction:column;gap:14px">
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
                <div style="min-width:0">
                  <span class="label">Benutzer sperren</span>
                  <p class="hint">Gesperrte Benutzer können sich nicht anmelden oder neue Sitzungen erstellen.</p>
                </div>
                <span class="btn btn-outline">Sperren</span>
              </div>
              <div class="sep"></div>
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
                <div style="min-width:0">
                  <span class="label">Benutzer löschen</span>
                  <p class="hint">Entfernt den Benutzer, Sitzungen und Konten dauerhaft.</p>
                </div>
                <span class="btn btn-outline" style="border-color:color-mix(in srgb, var(--destructive) 50%, transparent);color:var(--destructive)">Löschen</span>
              </div>
            </div>
          </div>
        </div>

      </div>
    </section>`;

out("BenutzerDetail.dc.html", shell({
  active: "users",
  crumb: "Mira Halbach",
  height: 760,
  head: pagehead({
    title: "Mira Halbach",
    eyebrow: "mira@halbach-media.de · seit 12.03.2025",
    actions: [`<span class="btn btn-outline">${icon.arrowLeft}<span>Zur Liste</span></span>`],
  }),
  content: detailContent,
}));

/* ── Worker.dc.html — Worker-Logs ───────────────────────────────── */

const SCHEDULES = [
  ["Tägliches SERP-Tracking", "0 2 * * *", "heute, 02:00", "success", "312 erfolgreich", "serp.trackAll"],
  ["Tägliche Page Discovery", "30 3 * * *", "heute, 03:30", "running", "läuft seit 06:11", "onpage.discoverPages"],
  ["Tägliches Suchvolumen", "15 4 * * *", "heute, 04:15", "success", "312 Einheiten", "dataforseo.searchVolume"],
  ["GSC-Freshness-Prüfung", "0 7 * * *", "heute, 07:00", "success", "4 Properties frisch", "gsc.freshnessProbe"],
  ["Wöchentliche Rendering-Erkennung", "0 1 * * 0", "So, 01:00", "partial", "1.284 geprüft · 3 übersprungen", "onpage.detectRendering"],
  ["Monatliche Cloud CWV", "30 1 1 * *", "01.10., 01:30", "success", "412 gemessen", "onpage.cloudCwv"],
  ["Monatliche T2-Derivation", "0 2 1 * *", "01.10., 02:00", "failure", "abgebrochen: 53200", "gsc.deriveT2"],
  ["Monatlicher Standort-Sync", "0 3 1 * *", "01.10., 03:00", "success", "1 Katalog", "dataforseo.syncLocations"],
];

const scheduleCard = ([name, cron, next, status, summary, task]) =>
  `<div style="display:flex;flex-direction:column;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--background);padding:16px">
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px">
              <div style="min-width:0">
                <h3 class="trunc" style="margin:0;font-size:13px;font-weight:600">${name}</h3>
                <p style="margin:4px 0 0" class="code">${cron}</p>
              </div>
              <span style="color:var(--muted-foreground);display:inline-flex">${icon.calendarClock}</span>
            </div>
            <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px;font-size:12px">
              <dl class="kv" style="font-size:12px"><dt>Nächster Lauf</dt><dd>${next}</dd></dl>
              <div class="sep"></div>
              <dl class="kv" style="font-size:12px"><dt>Letzter Lauf</dt><dd>${statusBadge(status)}</dd></dl>
              <p style="margin:0;color:var(--muted-foreground)">${summary}</p>
              <dl class="kv" style="font-size:12px"><dt>Task</dt><dd><span class="code">${task}</span></dd></dl>
            </div>
            <span class="btn btn-outline" style="margin-top:14px;justify-content:center">${icon.play}<span>Jetzt starten</span></span>
          </div>`;

const ctx = (lines) =>
  `<div style="display:flex;flex-direction:column;gap:2px;font-size:12px;color:var(--muted-foreground)">${lines
    .map((l) => `<span class="trunc" style="max-width:220px">${l}</span>`)
    .join("")}</div>`;

const workersContent = `    <section class="content">

      <div class="card">
${cardhead("Geplante Läufe", "Cron-Auslöser und ihr jüngstes Ergebnis")}
        <div class="cardbody">
          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px">
${SCHEDULES.map(scheduleCard).join("\n")}
          </div>
        </div>
      </div>

      <div class="card">
${cardhead("Filter", "", `<span class="btn btn-ghost btn-sm">${icon.x}<span>Zurücksetzen</span></span>`)}
        <div class="cardbody">
          <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px">
${select("Event", "Alle Events", true)}
${select("Status", "failure")}
${select("Quelle", "Alle Quellen", true)}
${select("Task", "Alle Tasks", true)}
          </div>
        </div>
      </div>

      <div class="card">
${cardhead("Task-Ereignisse", "Auditfähiger Verlauf von Cron-Auslösern, eingereihten Jobs und Worker-Ergebnissen")}
${table({
  head: [
    { label: "Zeit" },
    { label: "Task" },
    { label: "Event" },
    { label: "Status" },
    { label: "Kontext" },
    { label: "Dauer", align: "right" },
    { label: "Details", align: "right" },
  ],
  rows: [
    [
      mono("20.09. 06:12:04"),
      userCell("daily-serp-tracking", "serp-tracking"),
      mono("completed"),
      statusBadge("completed"),
      ctx(["trigger: cron", "project: prj_4c19", "job: serp:312:2026-09-20"]),
      "4.812 ms",
      `<a href="#" class="morelink">Anzeigen</a>`,
    ],
    [
      mono("20.09. 05:58:10"),
      userCell("onpage-crawl", "onpage-crawl"),
      mono("failed"),
      statusBadge("failed"),
      ctx(["trigger: queue", "page: pg_88f0", "job: crawl:88f0"]),
      "62.004 ms",
      `<a href="#" class="morelink">Anzeigen</a>`,
    ],
    [
      mono("20.09. 05:40:22"),
      userCell("daily-page-discovery", "onpage-crawl"),
      mono("completed"),
      statusBadge("success"),
      ctx(["trigger: cron", "0 3 * * *"]),
      "18.330 ms",
      `<a href="#" class="morelink">Anzeigen</a>`,
    ],
    [
      mono("20.09. 04:15:00"),
      userCell("daily-search-volume", "search-volume"),
      mono("completed"),
      statusBadge("success"),
      ctx(["trigger: cron", "property: gsc_1a77"]),
      "9.771 ms",
      `<a href="#" class="morelink">Anzeigen</a>`,
    ],
    [
      mono("20.09. 03:30:00"),
      userCell("daily-page-discovery", "onpage-crawl"),
      mono("started"),
      statusBadge("started"),
      ctx(["trigger: cron", "project: prj_4c19"]),
      "—",
      `<a href="#" class="morelink">Anzeigen</a>`,
    ],
    [
      mono("20.09. 02:00:00"),
      userCell("daily-serp-tracking", "serp-tracking"),
      mono("scheduled"),
      statusBadge("scheduled"),
      ctx(["trigger: cron", "0 2 * * *"]),
      "—",
      `<span style="color:var(--muted-foreground)">—</span>`,
    ],
    [
      mono("19.09. 23:14:52"),
      userCell("monthly-t2-derivation", "gsc-sync"),
      mono("failed"),
      statusBadge("failed"),
      ctx(["trigger: admin", "53200 Out of memory"]),
      "128.402 ms",
      `<a href="#" class="morelink">Anzeigen</a>`,
    ],
  ],
  foot: "Seite 1 · 2.418 Ereignisse in den letzten 30 Tagen",
})}
      </div>

    </section>`;

out("Worker.dc.html", shell({
  active: "workers",
  height: 1820,
  head: pagehead({
    title: "Worker-Logs",
    eyebrow: "Auditfähiger Verlauf von Cron-Auslösern, eingereihten Jobs und Worker-Ergebnissen.",
    actions: [
      `<span class="statuspill" style="border-color:color-mix(in srgb, var(--success) 40%, transparent);background:color-mix(in srgb, var(--success) 10%, transparent);color:var(--success)"><span class="dot" style="background:currentColor"></span>Live-Aktualisierung aktiv</span>`,
      `<span class="btn btn-outline">${icon.refresh}<span>Aktualisieren</span></span>`,
    ],
  }),
  content: workersContent,
}));

/* ── DataForSEO.dc.html ─────────────────────────────────────────── */

const UNITS = [
  ["rankheld seo dashboard", "Deutschland", "Mobil", true, "heute, 02:04", "4,82 $", 3],
  ["google search console api", "Deutschland", "Mobil", true, "heute, 02:04", "4,82 $", 2],
  ["rank tracking agentur", "Deutschland", "Desktop", true, "heute, 02:05", "4,80 $", 1],
  ["technical seo monitoring", "Österreich", "Mobil", true, "heute, 02:05", "4,80 $", 1],
  ["core web vitals tracking", "Deutschland", "Mobil", false, "12.09., 02:03", "3,10 $", 1],
  ["sitemap indexing report", "Schweiz", "Desktop", true, "heute, 02:06", "4,78 $", 1],
];

const dfsContent = `    <section class="content">

      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px">
${statCard("Ausgaben heute", "18,42 $", icon.banknote, "312 Einheiten gemessen")}
${statCard("Ausgaben diesen Monat", "421,08 $", icon.chartLine, "Budget 600 $ · 70 % verbraucht")}
${statCard("Aktive Einheiten", "312", icon.keyRound, "davon 4 pausiert")}
      </div>

      <div class="card">
${cardhead("Nach Task-ID wiederherstellen", "Für Messungen, die bei DataForSEO fertig sind, aber nie zurückgeschrieben wurden.")}
        <div class="cardbody" style="display:flex;flex-direction:column;gap:12px">
          <span class="input textarea is-placeholder">Eine Task-ID pro Zeile (oder durch Komma getrennt) — Stapel klein halten (≤10), um Timeouts zu vermeiden</span>
          <div style="display:flex;justify-content:flex-end">
            <span class="btn btn-primary">Wiederherstellen</span>
          </div>
        </div>
      </div>

      <div class="card">
${cardhead("Keyword-Einheiten", "Eine Einheit ist Keyword × Standort × Gerät — mehrere Projekte teilen sie sich.", `<span class="btn btn-outline btn-sm">${icon.refresh}<span>Jetzt abgleichen</span></span>`)}
${table({
  head: [
    { label: "Keyword" },
    { label: "Standort" },
    { label: "Gerät" },
    { label: "Aktiv" },
    { label: "Zuletzt gemessen" },
    { label: "Kosten (90 T.)", align: "right" },
    { label: "Projekte", align: "right" },
    { label: "", align: "right" },
  ],
  rows: UNITS.map(([kw, loc, dev, active, last, cost, projects]) => [
    `<span class="trunc" style="max-width:260px;font-weight:500">${kw}</span>`,
    loc,
    dev,
    active ? badge("Aktiv", "var(--success)") : `<span class="badge badge-outline">Pausiert</span>`,
    last,
    cost,
    String(projects),
    `<span class="btn btn-outline btn-sm">${active ? "Pausieren" : "Fortsetzen"}</span>`,
  ]),
  foot: "312 Einheiten · 4 pausiert",
})}
      </div>

    </section>`;

out("DataForSEO.dc.html", shell({
  active: "dataforseo",
  height: 1080,
  head: pagehead({
    title: "DataForSEO",
    eyebrow: "Ausgaben und getrackte Keyword-Einheiten im Blick behalten.",
    actions: [`<span class="btn btn-outline">${icon.refresh}<span>Jetzt abgleichen</span></span>`],
  }),
  content: dfsContent,
}));

/* ── Einstellungen.dc.html ──────────────────────────────────────── */

const TOOLS = [
  ["admin_get_stats", false],
  ["admin_list_schedules", false],
  ["admin_trigger_schedule", true],
  ["admin_list_queues", false],
  ["admin_inspect_failed_jobs", false],
  ["admin_retry_failed_jobs", true],
  ["admin_drain_queue", true],
  ["admin_query_task_events", false],
  ["admin_list_users", true],
  ["admin_dataforseo_status", false],
  ["admin_recover_serp_tasks", true],
];

const toolChip = ([name, destructive]) =>
  `<span style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--background)">
              <span class="code trunc">${name}</span>
              ${destructive ? badge("Bestätigung nötig", "var(--warning)") : ""}
            </span>`;

const settingsContent = `    <section class="content">

      <div class="card">
${cardhead("Seiten-Basischecks", "Stellt Status-, Redirect- und Canonical-Checks für alle bekannten Seiten in die Queue. Core Web Vitals werden dabei nicht ausgeführt.")}
        <div class="cardbody" style="display:flex;align-items:center;justify-content:space-between;gap:16px">
          <p class="hint">Zuletzt gestartet am 14.09.2026 · 1.284 Seiten eingereiht.</p>
          <span class="btn btn-primary">Basischecks starten</span>
        </div>
      </div>

      <div class="card">
${cardhead("Admin-MCP", "Operator-MCP-Server für Zeitpläne, Task-Logs, Queues und Systemstatistiken.", badge("Aktiv", "var(--success)"))}
        <div class="cardbody" style="display:flex;flex-direction:column;gap:16px">

          <div class="field">
            <span class="label">Server-URL</span>
            <div style="display:flex;gap:8px">
              <span class="input code" style="flex:1">https://app.rankheld.de/api/admin/mcp</span>
              <span class="btn btn-outline">${icon.copy}<span>Kopieren</span></span>
            </div>
            <p class="hint">Authentifizierung über den Header <span class="code">Authorization: Bearer ADMIN_MCP_TOKEN</span> — nicht über OAuth.</p>
          </div>

          <div class="sep"></div>

          <div>
            <span class="label">Verfügbare Tools (${TOOLS.length})</span>
            <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:10px">
${TOOLS.map(toolChip).join("\n")}
            </div>
          </div>

        </div>
      </div>

      <div class="alert">
        ${icon.alert}
        <div>
          <p style="margin:0;font-weight:500">Destruktive Tools brauchen zwei Aufrufe.</p>
          <p class="hint" style="margin-top:3px">Der erste Aufruf liefert einen <span class="code">confirmToken</span>, erst der zweite führt aus. E-Mail-Adressen werden nie unmaskiert zurückgegeben.</p>
        </div>
      </div>

    </section>`;

out("Einstellungen.dc.html", shell({
  active: "settings",
  height: 900,
  head: pagehead({
    title: "Einstellungen",
    eyebrow: "Anwendungsweite Konfiguration.",
    actions: [],
  }),
  content: settingsContent,
}));
