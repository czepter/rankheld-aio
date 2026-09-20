// Emits the artboards for the "Seite als Anker" canvas.
//   node design/pages/build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { page, chip } from "../shell.mjs";
import { tile, seg, badge, table } from "../ui.mjs";
import { icon, caret } from "../icons.mjs";

const THEMES = ["dark", "light"];

const out = (name, opts) => {
  for (const theme of THEMES) {
    const file =
      theme === "light" ? name.replace(".dc.html", ".light.dc.html") : name;
    const html = page({ ...opts, theme });
    writeFileSync(new URL(`./${file}`, import.meta.url), html);
    console.log("wrote", file, html.length);
  }
};

const GSC = "var(--src-gsc)";
const SERP = "var(--src-serp)";
const ONPAGE = "var(--src-onpage)";
const OK = "var(--success)";
const WARN = "var(--warning)";
const BAD = "var(--destructive)";
const MUTED = "var(--muted-foreground)";

/* Proposed sidebar: "Seiten" leaves both source groups and becomes its own. */
const NAV = [
  {
    label: "DASHBOARD",
    items: [{ key: "overview", label: "Performance", icon: icon.chartLine }],
  },
  {
    label: "SEITEN",
    items: [
      { key: "pages", label: "Alle Seiten", icon: icon.fileText },
      { key: "page-groups", label: "Seitengruppen", icon: icon.folderTree },
    ],
  },
  {
    label: "SEARCH CONSOLE",
    items: [
      { key: "gsc", label: "Übersicht", icon: icon.layout },
      { key: "gsc-queries", label: "Suchanfragen", icon: icon.search },
      { key: "gsc-groups", label: "Keyword-Gruppen", icon: icon.tags },
    ],
  },
  {
    label: "SERP TRACKING",
    items: [
      { key: "serp", label: "Übersicht", icon: icon.layout },
      { key: "serp-keywords", label: "Keywords", icon: icon.keyRound },
      { key: "serp-groups", label: "Gruppen", icon: icon.folderTree },
      { key: "serp-competitors", label: "Competitors", icon: icon.swords },
      { key: "serp-settings", label: "Einstellungen", icon: icon.settings2 },
    ],
  },
  {
    label: "ONPAGE",
    items: [
      { key: "onpage", label: "Übersicht", icon: icon.layout },
      { key: "onpage-sitemaps", label: "Sitemaps", icon: icon.map },
    ],
  },
  {
    label: "ANNOTATIONEN",
    items: [{ key: "annotations", label: "Annotationen", icon: icon.note }],
  },
];

const dot = (color) => `<span class="dot" style="background:${color}"></span>`;
const dim = (t) => `<span style="color:var(--mutedfg)">${t}</span>`;
const mono = (t, extra = "") =>
  `<span style="font-family:var(--mono)${extra}">${t}</span>`;
const rank = (text, dir) =>
  `<span class="tiledelta ${dir}" style="justify-content:flex-end">${caret(dir)}<span>${text}</span></span>`;
const button = (label, primary = false) =>
  `<span class="btn btn-sm ${primary ? "btn-primary" : "btn-outline"}">${label}</span>`;

const head = ({ title, sub, actions }) => `    <div class="pagehead">
      <div style="min-width:0">
        <h1 class="pagetitle">${title}</h1>
        ${sub ?? ""}
      </div>
      <div class="headactions">
${actions.map((a) => `        ${a}`).join("\n")}
      </div>
    </div>`;

const cardhead = (title, right = "") => `<div class="cardhead">
          <h2 class="cardtitle">${title}</h2>
          ${right}
        </div>`;

/* ─────────────────────── Main.dc.html — Alle Seiten ─────────────────────── */

const signal = (color, label, count, active = false) =>
  `<span style="display:inline-flex;align-items:center;gap:8px;height:30px;padding:0 10px;border-radius:var(--radius-sm);border:1px solid ${active ? color : "var(--border)"};background:${active ? `color-mix(in srgb, ${color} 10%, transparent)` : "var(--surface-2)"};font-size:12px">
            ${dot(color)}<span>${label}</span><span style="font-variant-numeric:tabular-nums;font-weight:600;color:${color}">${count}</span>
          </span>`;

const pageCell = (title, path, group) =>
  `<div style="display:flex;flex-direction:column;gap:2px;min-width:0">
              <span class="trunc" style="max-width:300px;font-weight:500">${title}</span>
              <span class="trunc" style="max-width:300px;font-family:var(--mono);font-size:11px;color:var(--mutedfg)">${path}${group ? ` · ${group}` : ""}</span>
            </div>`;

const kwCell = (count, best) =>
  count === 0
    ? dim("—")
    : `<span style="font-family:var(--mono)">${count}</span> ${dim(`· best ${best}`)}`;

const flag = (color, text) =>
  `<span style="display:inline-flex;align-items:center;gap:6px;font-size:11px;color:${color}">${dot(color)}${text}</span>`;

const inventoryRows = [
  [
    pageCell("Rank Tracking für Agenturen", "/features/rank-tracking", "Features"),
    "2.184",
    rank("14,2 %", "up"),
    "61.940",
    "7,2",
    kwCell(9, 3),
    mono("200"),
    badge("Verb. nötig", WARN),
    badge("Ja", OK),
    flag(WARN, "Fremde URL rankt"),
  ],
  [
    pageCell("rankheld — SEO-Monitoring", "/", "Landingpages"),
    "4.912",
    rank("6,1 %", "up"),
    "142.306",
    "4,1",
    kwCell(14, 1),
    mono("200"),
    badge("Gut", OK),
    badge("Ja", OK),
    dim("—"),
  ],
  [
    pageCell("API-Limits der Search Console", "/blog/gsc-api-limits", "Blog"),
    "1.206",
    rank("31,8 %", "down"),
    "38.120",
    "6,4",
    kwCell(3, 5),
    mono("500", ";color:var(--destructive)"),
    badge("Schlecht", BAD),
    badge("Ja", OK),
    flag(BAD, "Fehler mit Traffic"),
  ],
  [
    pageCell("Preise", "/pricing", "Landingpages"),
    "1.874",
    rank("2,3 %", "up"),
    "22.415",
    "3,2",
    kwCell(6, 1),
    mono("200"),
    badge("Gut", OK),
    badge("Ja", OK),
    dim("—"),
  ],
  [
    pageCell("SERP-Tracking: der Leitfaden", "/blog/serp-tracking-guide", "Blog"),
    "978",
    rank("4,0 %", "down"),
    "44.870",
    "9,8",
    kwCell(2, 6),
    mono("200"),
    badge("Verb. nötig", WARN),
    badge("Ja", OK),
    flag(WARN, "Kannibalisiert Features"),
  ],
  [
    pageCell("Setup (v1)", "/docs/legacy/setup-v1", "Docs"),
    "412",
    rank("12,6 %", "down"),
    "9.804",
    "8,9",
    kwCell(0),
    mono("404", ";color:var(--destructive)"),
    dim("—"),
    badge("verwaist", BAD),
    flag(BAD, "Fehler mit Traffic"),
  ],
  [
    pageCell("Kostenloser Position-Check", "/tools/position-check", "Tools"),
    "388",
    rank("22,4 %", "up"),
    "30.112",
    "11,7",
    kwCell(1, 14),
    mono("200"),
    badge("Gut", OK),
    badge("fehlt", WARN),
    flag(WARN, "Traffic ohne Sitemap"),
  ],
  [
    pageCell("Core Web Vitals 2026", "/blog/core-web-vitals-2026", "Blog"),
    "341",
    rank("0,0 %", "flat"),
    "18.260",
    "12,2",
    kwCell(0),
    mono("200"),
    badge("Verb. nötig", WARN),
    badge("Ja", OK),
    flag(MUTED, "Nicht getrackt"),
  ],
  [
    pageCell("Enterprise", "/pricing/enterprise", "Landingpages"),
    "96",
    rank("3,1 %", "up"),
    "2.940",
    "5,6",
    kwCell(1, 4),
    mono("302", ";color:var(--warning)"),
    badge("Gut", OK),
    badge("fehlt", WARN),
    dim("—"),
  ],
];

const inventoryContent = `    <section class="content">
      <div class="card hair" style="grid-template-columns:repeat(5,minmax(0,1fr))">
${tile({ label: "Seiten live", value: "1.284", note: "63 ausstehend · 21 nicht erreichbar" })}
${tile({ label: "Seiten mit Klicks", value: "742", deltaText: "+31", dir: "up" })}
${tile({ label: "Klicks", value: "34.686", deltaText: "+12,4 %", dir: "up" })}
${tile({ label: "Seiten mit Keyword-Tracking", value: "96", note: "312 Keywords zeigen auf 96 Seiten" })}
${tile({ label: "Seiten mit HTTP-Fehler", value: "37", deltaText: "+9", dir: "down" })}
      </div>

      <div class="card">
        <div class="cardhead">
          <div style="display:flex;align-items:center;gap:12px">
            <h2 class="cardtitle">Signale</h2>
            <span class="cardnote">nur sichtbar, wenn Traffic, Rankings und Technik zusammenliegen · Klick filtert die Tabelle</span>
          </div>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;padding:12px 16px">
          ${signal(BAD, "Fehler mit Traffic", "6")}
          ${signal(WARN, "Fremde URL rankt für Ziel-Keyword", "14")}
          ${signal(WARN, "Traffic ohne Sitemap", "9")}
          ${signal(WARN, "Top 10 mit schlechten CWV", "23")}
          ${signal(MUTED, "Impressionen ohne Tracking", "41")}
        </div>
      </div>

      <div class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid var(--border);padding-right:16px">
          ${seg(["Übersicht", "Performance", "Rankings", "Technik"], 0).replace('class="seg"', 'class="seg" style="border-bottom:0;align-self:stretch;align-items:flex-end"')}
          <div style="display:flex;align-items:center;gap:8px">
            <span style="display:inline-flex;align-items:center;gap:8px;width:240px;height:30px;padding:0 10px;border:1px solid var(--border);border-radius:var(--radius-sm);background:#1e1e1e;color:var(--mutedfg);font-size:12px">${icon.search} Seite filtern</span>
            ${chip("Gruppe", "Alle")}
            ${chip("Status", "Alle")}
            ${button("Spalten")}
            ${button("Export")}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:16px;padding:8px 16px;border-bottom:1px solid var(--border);background:var(--surface-2);font-size:11px;color:var(--mutedfg)">
          <span style="display:inline-flex;align-items:center;gap:6px">${dot(GSC)}Search Console</span>
          <span style="display:inline-flex;align-items:center;gap:6px">${dot(SERP)}SERP Tracking</span>
          <span style="display:inline-flex;align-items:center;gap:6px">${dot(ONPAGE)}OnPage</span>
          <span style="flex:1"></span>
          <span>Spaltenköpfe tragen die Quelle</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>Seite</th>
              <th style="text-align:right;box-shadow:inset 0 2px 0 ${GSC}">Klicks</th>
              <th style="text-align:right;box-shadow:inset 0 2px 0 ${GSC}">Δ</th>
              <th style="text-align:right;box-shadow:inset 0 2px 0 ${GSC}">Impr.</th>
              <th style="text-align:right;box-shadow:inset 0 2px 0 ${GSC}">Ø Pos.</th>
              <th style="text-align:right;box-shadow:inset 0 2px 0 ${SERP}">Keywords</th>
              <th style="text-align:right;box-shadow:inset 0 2px 0 ${ONPAGE}">HTTP</th>
              <th style="text-align:center;box-shadow:inset 0 2px 0 ${ONPAGE}">CWV</th>
              <th style="text-align:center;box-shadow:inset 0 2px 0 ${ONPAGE}">Sitemap</th>
              <th>Signal</th>
            </tr>
          </thead>
          <tbody>
${inventoryRows
  .map(
    (r) => `            <tr>
              <td>${r[0]}</td>
              <td class="num">${r[1]}</td>
              <td class="num">${r[2]}</td>
              <td class="num">${r[3]}</td>
              <td class="num">${r[4]}</td>
              <td class="num">${r[5]}</td>
              <td class="num">${r[6]}</td>
              <td style="text-align:center">${r[7]}</td>
              <td style="text-align:center">${r[8]}</td>
              <td>${r[9]}</td>
            </tr>`,
  )
  .join("\n")}
          </tbody>
        </table>
        <div style="padding:11px 16px;border-top:1px solid var(--border);font-size:11px;color:var(--mutedfg)">
          1.418 Klicks aus 212 Search-Console-Zeilen sind keiner erfassten Seite zugeordnet und fehlen in dieser Tabelle.
        </div>
      </div>

    </section>`;

out("Main.dc.html", {
    nav: NAV,
    active: "pages",
    width: 1440,
    height: 1160,
    crumb: "Alle Seiten",
    head: head({
      title: "Alle Seiten",
      actions: [chip("Zeitraum", "01.–28.08.2026 vs. Vorperiode"), chip("Land", "Alle")],
    }),
    content: inventoryContent,
});

/* ─────────────────────── Seite.dc.html — Seiten-Detail ──────────────────── */

const statusPill = (color, text) =>
  `<span style="display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border:1px solid var(--border);border-radius:999px;background:var(--surface-2);font-size:12px">${dot(color)}${text}</span>`;

/* deterministic sample series, 28 days */
const DAYS = 28;
const X0 = 56;
const X1 = 1102;
const xAt = (i) => X0 + ((X1 - X0) * i) / (DAYS - 1);
const wave = (i) => (i % 7 === 5 || i % 7 === 6 ? 0.62 : 1) * (1 + Math.sin(i * 1.7) * 0.07);
const clicks = Array.from({ length: DAYS }, (_, i) =>
  (62 + i * 0.9) * wave(i) * (i >= 18 && i <= 22 ? 0.84 : 1),
);
/* redirect variant: this page collapses on day 8, the target picks it up */
const clicksBefore = Array.from({ length: DAYS }, (_, i) =>
  (i < 8 ? 74 : i < 11 ? 74 - (i - 7) * 22 : 5 - Math.min(i - 11, 4) * 0.8) * wave(i),
);
const clicksTarget = Array.from({ length: DAYS }, (_, i) =>
  (i < 8 ? 2 : Math.min(8 + (i - 8) * 8, 68)) * wave(i),
);
const yClicks = (v) => 208 - (v / 100) * 192;
const yPos = (p) => 16 + ((p - 1) / 9) * 192; /* Rang 1 oben */
const serpPos = Array.from({ length: DAYS }, (_, i) =>
  i < 8 ? 6.9 : i < 18 ? 5.9 - (i - 8) * 0.06 : i < 23 ? 6.2 : 5.4,
);
const poly = (vals, y, step = false) =>
  vals
    .map((v, i) =>
      step && i > 0
        ? `${xAt(i).toFixed(1)},${y(vals[i - 1]).toFixed(1)} ${xAt(i).toFixed(1)},${y(v).toFixed(1)}`
        : `${xAt(i).toFixed(1)},${y(v).toFixed(1)}`,
    )
    .join(" ");

/* annotations and crawl events share one marker style */
const MARKERS = [
  { i: 8, label: "301 → 200" },
  { i: 13, label: "Relaunch Features" },
  { i: 18, label: "LCP 2,9 s" },
];

const pageChart = (series, markers = MARKERS, rightAxis = []) => `<svg viewBox="0 0 1152 240" width="100%" role="img" aria-label="Klicks der Seite, 28 Tage, mit Ereignissen">
          <g stroke="rgba(65,65,65,.55)" stroke-width="1">
${[16, 64, 112, 160, 208].map((y) => `            <line x1="56" y1="${y}" x2="1102" y2="${y}"/>`).join("\n")}
          </g>
          <g fill="var(--muted-foreground)" font-size="10" font-family="ui-monospace, SFMono-Regular, Menlo, monospace">
${["100", "75", "50", "25", "0"].map((l, k) => `            <text x="48" y="${16 + k * 48 + 3}" text-anchor="end">${l}</text>`).join("\n")}
${rightAxis.map((l, k) => `            <text x="1110" y="${16 + k * 48 + 3}">${l}</text>`).join("\n")}
${[0, 4, 8, 12, 16, 20, 24]
  .map((i) => `            <text x="${xAt(i).toFixed(1)}" y="228" text-anchor="middle">${String(i + 1).padStart(2, "0")}.08</text>`)
  .join("\n")}
          </g>
${markers.map(
  (a) => `          <g>
            <line x1="${xAt(a.i).toFixed(1)}" y1="16" x2="${xAt(a.i).toFixed(1)}" y2="208" stroke="var(--accent-ink)" stroke-width="1" stroke-dasharray="3 3" opacity="0.5"/>
            <rect x="${(xAt(a.i) - 4).toFixed(1)}" y="6" width="8" height="8" rx="2" fill="var(--accent-ink)"/>
            <text x="${(xAt(a.i) + 8).toFixed(1)}" y="14" fill="var(--accent-ink)" font-size="10" font-weight="600">${a.label}</text>
          </g>`,
).join("\n")}
${series
  .map(
    (l) =>
      `          <polyline points="${poly(l.vals, l.axis === "R" ? yPos : yClicks, l.step)}" fill="none" stroke="${l.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${l.dashed ? ' stroke-dasharray="5 4"' : ""}/>`,
  )
  .join("\n")}
        </svg>`;

const legendChip = (label, value, color, axis) =>
  `<span style="display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border:1px solid var(--border);border-radius:999px;background:var(--surface-2)">
            ${dot(color)}
            <span style="font-size:12px;color:var(--mutedfg)">${label}</span>
            <span style="font-variant-numeric:tabular-nums;font-size:12px;font-weight:600">${value}</span>
            <span title="Achse ${axis}" style="display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:var(--radius-sm);border:1px solid color-mix(in srgb, ${color} 40%, transparent);background:color-mix(in srgb, ${color} 12%, transparent);font-size:9px;font-weight:700;color:${color}">${axis}</span>
          </span>`;

const srcLabel = (color, text) =>
  `<span style="display:inline-flex;align-items:center;gap:6px">${dot(color)}${text}</span>`;

const warnIcon = `<span title="rankt mit anderer URL" style="display:inline-flex;color:${WARN};margin-left:8px">${icon.alert}</span>`;
const track = `<a href="#" style="font-size:12px;font-weight:500">Tracken</a>`;

const keywordRows = [
  ["rank tracking agentur", "612", "14.200", "3,8", mono("3"), ""],
  ["rank tracker", "388", "18.940", "8,4", mono("7"), ""],
  ["keyword rankings überwachen", "201", "5.110", "5,1", mono("6"), warnIcon],
  ["serp tracking tool", "174", "6.320", "6,9", mono("5"), ""],
  ["rankings prüfen kostenlos", "96", "7.880", "11,3", track, ""],
  ["google position checker", "61", "4.050", "12,8", mono("14"), warnIcon],
];

const keywordCard = (rows, moreLabel, note = "", headNote = "") => `      <div class="card">
        <div class="cardhead">
          <div style="display:flex;align-items:center;gap:12px">
            <h2 class="cardtitle">Keywords</h2>
            ${headNote ? `<span class="cardnote">${headNote}</span>` : ""}
          </div>
          <a href="#" class="morelink">${moreLabel}</a>
        </div>
        <table>
          <thead>
            <tr>
              <th>Keyword</th>
              <th style="text-align:right">Klicks</th>
              <th style="text-align:right">Impr.</th>
              <th style="text-align:right">Ø Position</th>
              <th style="text-align:right">SERP-Rang</th>
            </tr>
          </thead>
          <tbody>
${rows
  .map(
    ([k, c, imp, pos, serp, warn]) => `            <tr>
              <td><span style="display:inline-flex;align-items:center">${k}${warn}</span></td>
              <td class="num">${c}</td>
              <td class="num">${imp}</td>
              <td class="num">${pos}</td>
              <td class="num">${serp}</td>
            </tr>`,
  )
  .join("\n")}
          </tbody>
        </table>
        ${note ? `<div style="padding:11px 16px;border-top:1px solid var(--border);font-size:11px;color:var(--mutedfg)">${note}</div>` : ""}
      </div>`;

const dl = (rows) => `<dl style="margin:0;padding:4px 16px 8px;display:grid;grid-template-columns:130px minmax(0,1fr)">
${rows
  .map(
    ([k, v]) => `            <dt style="padding:9px 0;font-size:12px;color:var(--mutedfg);border-bottom:1px solid rgba(65,65,65,.35)">${k}</dt>
            <dd style="margin:0;padding:9px 0;font-size:12px;display:flex;align-items:center;gap:8px;border-bottom:1px solid rgba(65,65,65,.35)">${v}</dd>`,
  )
  .join("\n")}
          </dl>`;

const detailContent = `    <section class="content">
      <div style="display:flex;align-items:center;gap:12px;padding:10px 16px;border:1px solid color-mix(in srgb, ${WARN} 40%, transparent);border-radius:var(--radius-md);background:color-mix(in srgb, ${WARN} 7%, transparent)">
        <span style="display:inline-flex;color:${WARN}">${icon.alert}</span>
        <span style="flex:1;font-size:13px">2 Keywords dieser Seite ranken mit einer anderen URL.</span>
        <a href="#" style="font-size:12px;font-weight:500">Anzeigen</a>
      </div>

      <div class="card hair" style="grid-template-columns:repeat(4,minmax(0,1fr))">
${tile({ label: srcLabel(GSC, "Klicks"), value: "2.184", deltaText: "+14,2 %", dir: "up", selectable: true, selected: true, color: GSC })}
${tile({ label: srcLabel(GSC, "Impressionen"), value: "61.940", deltaText: "+9,8 %", dir: "up", selectable: true, color: "var(--ser-violet)" })}
${tile({ label: srcLabel(GSC, "CTR"), value: "3,53", unit: "%", deltaText: "+0,14 pp", dir: "up", selectable: true, color: "#00acc1" })}
${tile({ label: srcLabel(GSC, "Ø Position"), value: "7,2", deltaText: "−0,9", dir: "up", selectable: true, color: "var(--ser-amber)" })}
${tile({ label: srcLabel(SERP, "SERP Ø Position"), value: "5,4", deltaText: "+1,2", dir: "up", selectable: true, selected: true, color: SERP })}
${tile({ label: srcLabel(SERP, "SERP Top 10"), value: "7", deltaText: "±0", dir: "flat", note: "von 9 getrackten", selectable: true, color: "#8bc34a" })}
${tile({ label: srcLabel(ONPAGE, "LCP"), value: "2,9", unit: "s", deltaText: "+0,6 s", dir: "down", selectable: true, color: ONPAGE })}
${tile({ label: srcLabel(ONPAGE, "CLS"), value: "0,04", deltaText: "±0", dir: "flat", selectable: true, color: "#ffa726" })}
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:16px;align-items:start">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
      <div class="card">
        ${cardhead("Verlauf", `<span class="cardnote">Kacheln oben wählen die Serien · Markierungen: Annotationen und Crawl-Ereignisse</span>`)}
        <div style="display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--border)">
          ${legendChip("Klicks", "2.184", GSC, "L")}
          ${legendChip("SERP Ø Position", "5,4", SERP, "R")}
          <span style="font-size:11px;color:var(--mutedfg)">weitere Serien zeichnen auf ihrer eigenen Skala</span>
        </div>
        <div style="padding:10px 16px 14px">
${pageChart(
  [
    { vals: serpPos, color: SERP, axis: "R", step: true },
    { vals: clicks, color: GSC },
  ],
  MARKERS,
  ["1", "3,3", "5,5", "7,8", "10"],
)}
        </div>
      </div>

${keywordCard(keywordRows, "Alle 186", "", "9 getrackt · 3 in den Top 3")}

      </div>

      </div>

      <div class="card">
        ${cardhead("Technik", `<a href="#" class="morelink">Status-Verlauf</a>`)}
${dl([
  ["Kanonisch", "diese URL"],
  ["Meta robots", "index, follow"],
  ["robots.txt", "nicht blockiert"],
  ["Weiterleitung", dim("keine")],
  ["Sitemap", mono("sitemap-pages.xml", ";font-size:12px")],
  ["LCP", `${mono("2,9 s")} ${badge("Verb. nötig", WARN)}`],
  ["INP", `${mono("138 ms")} ${badge("Gut", OK)}`],
  ["CLS", `${mono("0,04")} ${badge("Gut", OK)}`],
  ["Erstmals gefunden", "12.03.2025"],
  ["Zuletzt geprüft", "heute, 05:14"],
])}
      </div>
      </div>
    </section>`;

out("Seite.dc.html", {
    nav: NAV,
    active: "pages",
    width: 1440,
    height: 1660,
    crumb: "Rank Tracking für Agenturen",
    head: head({
      title: "Rank Tracking für Agenturen",
      sub: `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px">
          <span style="display:inline-flex;align-items:center;gap:6px;margin-right:4px;font-family:var(--mono);font-size:12px;color:var(--mutedfg)">/features/rank-tracking <a href="#">${icon.upRight}</a></span>
          ${statusPill(OK, "200")}
          ${statusPill(OK, "Indexierbar")}
          ${statusPill(OK, "In Sitemap")}
          ${statusPill(WARN, "CWV: Verbesserung nötig")}
        </div>`,
      actions: [chip("Zeitraum", "01.–28.08.2026 vs. Vorperiode"), chip("Land", "Alle")],
    }),
    content: detailContent,
});


/* ───────────── SeiteWeiterleitung.dc.html — Variante: Weiterleitung ─────── */

const chainStep = (url, code, codeColor, meta, last) => `<div style="display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;padding:0 16px">
            <span style="position:relative;display:flex;justify-content:center">
              <span style="position:absolute;top:0;bottom:0;width:1px;background:var(--border)${last ? ";bottom:auto;height:16px" : ""}"></span>
              <span style="position:relative;margin-top:12px;width:9px;height:9px;border-radius:999px;background:${codeColor};box-shadow:0 0 0 3px var(--card)"></span>
            </span>
            <div style="padding:9px 0;min-width:0">
              <div style="display:flex;align-items:center;gap:8px">
                ${badge(code, codeColor)}
                <span class="trunc" style="max-width:230px;font-family:var(--mono);font-size:12px">${url}</span>
              </div>
              ${meta ? `<p style="margin:4px 0 0;font-size:11px;color:var(--mutedfg)">${meta}</p>` : ""}
            </div>
          </div>`;

const redirectKeywordRows = [
  ["rank tracking agentur", "188", "4.120", "9,4", mono("3"), warnIcon],
  ["rank tracking für agenturen", "61", "2.240", "11,8", mono("6"), warnIcon],
  ["agentur rank tracker", "19", "1.870", "14,2", dim("—"), ""],
  ["white label rank tracking", dim("0"), "890", dim("—"), dim("—"), ""],
];

const redirectContent = `    <section class="content">
      <div style="display:flex;align-items:center;gap:12px;padding:10px 16px;border:1px solid color-mix(in srgb, ${BAD} 40%, transparent);border-radius:var(--radius-md);background:color-mix(in srgb, ${BAD} 7%, transparent)">
        <span style="display:inline-flex;color:${BAD}">${icon.alert}</span>
        <span style="flex:1;font-size:13px">Leitet seit 09.08. weiter auf <span style="font-family:var(--mono)">/features/rank-tracking</span>. 2 getrackte Keywords zeigen noch auf diese URL.</span>
        <a href="#" style="font-size:12px;font-weight:500">Zielseite umhängen</a>
      </div>

      <div class="card hair" style="grid-template-columns:repeat(4,minmax(0,1fr))">
${tile({ label: srcLabel(GSC, "Klicks"), value: "268", deltaText: "−78,4 %", dir: "down", note: "davon 246 vor dem 09.08.", selectable: true, selected: true, color: GSC })}
${tile({ label: srcLabel(GSC, "Impressionen"), value: "9.120", deltaText: "−71,2 %", dir: "down", selectable: true, color: "var(--ser-violet)" })}
${tile({ label: srcLabel(GSC, "CTR"), value: "2,94", unit: "%", deltaText: "−0,21 pp", dir: "down", selectable: true, color: "#00acc1" })}
${tile({ label: srcLabel(GSC, "Ø Position"), value: "11,4", deltaText: "+3,6", dir: "down", selectable: true, color: "var(--ser-amber)" })}
${tile({ label: srcLabel(SERP, "SERP Ø Position"), value: "7,8", deltaText: "+2,4", dir: "down", selectable: true, color: SERP })}
${tile({ label: srcLabel(SERP, "SERP Top 10"), value: "1", deltaText: "−1", dir: "down", note: "von 2 getrackten", selectable: true, color: "#8bc34a" })}
${tile({ label: srcLabel(ONPAGE, "LCP"), value: "—", note: "nicht gemessen · 301" })}
${tile({ label: srcLabel(ONPAGE, "CLS"), value: "—", note: "nicht gemessen · 301" })}
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:16px;align-items:start">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
      <div class="card">
        ${cardhead("Klicks", `<span class="cardnote">Markierungen: Annotationen und Crawl-Ereignisse</span>`)}
        <div style="display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--border);font-size:12px">
          <span style="display:inline-flex;align-items:center;gap:7px">${dot(GSC)}diese Seite</span>
          <span style="display:inline-flex;align-items:center;gap:7px;color:var(--mutedfg)">${dot(MUTED)}Ziel: /features/rank-tracking</span>
        </div>
        <div style="padding:10px 16px 14px">
${pageChart(
  [
    { vals: clicksTarget, color: MUTED, dashed: true },
    { vals: clicksBefore, color: GSC },
  ],
  [{ i: 8, label: "301 → /features/rank-tracking" }],
)}
        </div>
      </div>

${keywordCard(
  redirectKeywordRows,
  "Alle 34",
  "Klicks und Impressionen stammen überwiegend aus der Zeit vor der Weiterleitung. Das Warn-Icon heißt: Google zeigt für dieses Keyword inzwischen die Ziel-URL.",
)}

      </div>

      <div style="display:flex;flex-direction:column;gap:16px">
      <div class="card">
        ${cardhead("Weiterleitung", `<span class="cardnote">1 Sprung</span>`)}
        <div style="padding:4px 0 8px">
${chainStep("/features/rank-tracking-agenturen", "301", WARN, "seit 09.08.2026 · 31 Checks bestätigt", false)}
${chainStep("/features/rank-tracking", "200", OK, "Zielseite öffnen", true)}
        </div>
      </div>

      <div class="card">
        ${cardhead("Technik", `<a href="#" class="morelink">Status-Verlauf</a>`)}
${dl([
  ["Kanonisch", mono("/features/rank-tracking", ";font-size:12px")],
  ["Meta robots", dim("entfällt bei 301")],
  ["robots.txt", "nicht blockiert"],
  ["Sitemap", dim("nicht gelistet")],
  ["Core Web Vitals", dim("nicht gemessen")],
  ["Erstmals gefunden", "04.11.2024"],
  ["Zuletzt geprüft", "heute, 05:14"],
])}
      </div>
      </div>
      </div>
    </section>`;

out("SeiteWeiterleitung.dc.html", {
    nav: NAV,
    active: "pages",
    width: 1440,
    height: 1190,
    crumb: "Rank Tracking für Agenturen (alt)",
    head: head({
      title: "Rank Tracking für Agenturen (alt)",
      sub: `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px">
          <span style="display:inline-flex;align-items:center;gap:6px;margin-right:4px;font-family:var(--mono);font-size:12px;color:var(--mutedfg)">/features/rank-tracking-agenturen <a href="#">${icon.upRight}</a></span>
          ${statusPill(WARN, "301 → /features/rank-tracking")}
          ${statusPill(MUTED, "Nicht in Sitemap")}
          ${statusPill(MUTED, "CWV: nicht gemessen")}
        </div>`,
      actions: [chip("Zeitraum", "01.–28.08.2026 vs. Vorperiode"), chip("Land", "Alle")],
    }),
    content: redirectContent,
});

/* ─────────────────────── Struktur.dc.html — Heute vs. Vorschlag ─────────── */

const node = (label, path, color, note, strong = false) => `<div style="display:flex;flex-direction:column;gap:4px;padding:12px 14px;border:1px solid ${strong ? "var(--primary)" : "var(--border)"};border-radius:var(--radius-md);background:${strong ? "rgba(250,255,105,.06)" : "var(--surface-2)"}">
            <div style="display:flex;align-items:center;gap:8px">${color ? dot(color) : ""}<span style="font-size:13px;font-weight:600">${label}</span></div>
            <span style="font-family:var(--mono);font-size:11px;color:var(--mutedfg)">${path}</span>
            ${note ? `<span style="font-size:12px;color:var(--mutedfg);line-height:1.45">${note}</span>` : ""}
          </div>`;

const down = `<div style="display:flex;justify-content:center;color:var(--mutedfg)"><svg width="16" height="22" viewBox="0 0 16 22" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1v19"/><path d="m3 15 5 5 5-5"/></svg></div>`;

const problem = (n, text) => `<div style="display:grid;grid-template-columns:22px minmax(0,1fr);gap:8px;padding:10px 16px;border-bottom:1px solid var(--border)">
            <span style="font-variant-numeric:tabular-nums;font-size:12px;font-weight:600;color:${BAD}">${n}</span>
            <span style="font-size:13px;line-height:1.5">${text}</span>
          </div>`;

const entryPoint = (from) => `<span style="display:inline-flex;align-items:center;height:26px;padding:0 9px;border:1px solid var(--border);border-radius:var(--radius-sm);background:var(--surface-2);font-size:12px;color:var(--mutedfg)">${from}</span>`;

const strukturContent = `  <div style="display:flex;flex-direction:column;gap:16px;padding:24px">
    <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:24px">
      <div>
        <p class="eyebrow">INFORMATIONSARCHITEKTUR</p>
        <h1 class="pagetitle">Seiten: heute zwei Listen, künftig ein Anker</h1>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start">
      <div class="card">
        <div class="cardhead"><h2 class="cardtitle">Heute</h2><span class="cardnote">zwei Einstiege, ein Detail</span></div>
        <div style="display:flex;flex-direction:column;gap:10px;padding:16px">
          <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
            ${node("Search Console › Seiten", "/search-console/pages", GSC, "Klicks, Impr., CTR, Position + 7 Kacheln inkl. HTTP 2xx–5xx")}
            ${node("OnPage › Seiten", "/onpage/pages", ONPAGE, "HTTP, Lebenszyklus, CWV, Sitemap + 8 Kacheln inkl. HTTP 2xx–5xx")}
          </div>
          ${down}
          ${node("Seiten-Detail", "/onpage/pages/[id]", ONPAGE, "Trend, CWV, Suchanfragen, SERP-Rankings, Index-Status, Weiterleitungen, Status-Verlauf, Ziel-Suchanfrage — acht gleichrangige Karten")}
        </div>
${problem("1", "Zwei Menüpunkte heißen „Seiten“, beide mit Breadcrumb „Performance › Seiten“. Man sieht nicht, in welcher Liste man steht.")}
${problem("2", "Die HTTP-Status-Kacheln stehen in beiden Listen. Die GSC-Liste verlinkt obendrein auf die OnPage-Seitengruppen.")}
${problem("3", "Das Detail liegt unter /onpage/, zeigt aber überwiegend Search Console und SERP. „Zurück“ führt immer in die OnPage-Liste, auch aus der GSC-Liste kommend.")}
${problem("4", "Keine Liste zeigt Traffic und Technik nebeneinander — dabei ist genau die Kombination („404 mit Klicks“) die wertvollste Frage.")}
${problem("5", "Suchanfragen, SERP-Rankings und Ziel-Suchanfrage derselben Seite stehen in drei getrennten Karten; ob die Zielseite tatsächlich rankt, muss man selbst abgleichen.")}
      </div>

      <div class="card">
        <div class="cardhead"><h2 class="cardtitle">Vorschlag</h2><span class="cardnote">Seite als eigene Entität</span></div>
        <div style="display:flex;flex-direction:column;gap:10px;padding:16px">
          ${node("Seiten › Alle Seiten", "/pages?view=übersicht|performance|rankings|technik", null, "Eine Liste, vier Spalten-Ansichten statt zwei Menüpunkte. Signale filtern quer über alle Quellen.", true)}
          ${down}
          ${node("Seiten-Detail", "/pages/[id]", null, "Status-Zeile → 4 Kacheln → Klick-Verlauf mit Ereignissen → Keywords (GSC + SERP in einer Tabelle) → Technik kompakt", true)}
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:6px">
            <p class="tilelabel">Führen künftig alle hierher (heute 11 Stellen)</p>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              ${["Performance", "GSC Übersicht", "GSC Suchanfrage-Detail", "SERP Übersicht", "SERP Keywords", "SERP-Gruppe", "Competitor-Duell", "Rival-Seiten", "OnPage Übersicht", "Seitengruppe"].map(entryPoint).join("\n              ")}
            </div>
          </div>
        </div>
        <div style="border-top:1px solid var(--border)">
${table({
  head: [{ label: "Alte Route" }, { label: "Weiterleitung auf" }],
  rows: [
    [mono("/search-console/pages", ";font-size:12px"), mono("/pages?view=performance", ";font-size:12px")],
    [mono("/onpage/pages", ";font-size:12px"), mono("/pages?view=technik", ";font-size:12px")],
    [mono("/onpage/pages/[id]", ";font-size:12px"), mono("/pages/[id]", ";font-size:12px")],
    [mono("/onpage/pages/groups[/id]", ";font-size:12px"), mono("/pages/groups[/id]", ";font-size:12px")],
  ],
})}
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;padding:12px 16px;border-top:1px solid var(--border);font-size:12px;color:var(--mutedfg);line-height:1.5">
          <span>Sidebar: „Seiten“ verlässt Search Console und OnPage und wird eine eigene Gruppe direkt unter Dashboard.</span>
          <span>Quellen-Farben bleiben die Orientierung: Spaltenköpfe und Bänder tragen Blau / Grün / Orange.</span>
        </div>
      </div>
    </div>
  </div>`;

/* Struktur is a diagram board, not an app screen: its own envelope. */
const SHELL_CSS = readFileSync(new URL("../_shell.css", import.meta.url), "utf8");
const LIGHT_CSS = readFileSync(new URL("../_light.css", import.meta.url), "utf8");

for (const theme of THEMES) {
  const file = theme === "light" ? "Struktur.light.dc.html" : "Struktur.dc.html";
  const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <title>rankheld — Struktur</title>
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700&family=DM+Mono:wght@400;500&display=swap">
  <style>
${SHELL_CSS}${theme === "light" ? LIGHT_CSS : ""}
  </style>
</helmet>
<div style="width:1440px;min-height:880px;background:var(--background)">
${strukturContent}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":1440,"height":880}}'>
class Component extends DCLogic {
  renderVals() {
    return {};
  }
}
</script>
</body>
</html>
`;
  writeFileSync(new URL(`./${file}`, import.meta.url), html);
  console.log("wrote", file, html.length);
}
