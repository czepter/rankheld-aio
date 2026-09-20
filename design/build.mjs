import { writeFileSync } from "node:fs";
import { page, pagehead, chip } from "./shell.mjs";
import { tile, band, seg, pills, badge, table } from "./ui.mjs";
import { icon, caret } from "./icons.mjs";
import { overviewChart } from "./chart.mjs";
import { serpChart, onpageChart } from "./chart2.mjs";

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

const legendChip = (label, value, color, axis) =>
  `<span style="display:inline-flex;align-items:center;gap:7px;padding:4px 10px;border:1px solid var(--border);border-radius:999px;background:var(--surface-2)">
            <span class="dot" style="background:${color}"></span>
            <span style="font-size:12px;color:var(--mutedfg)">${label}</span>
            <span style="font-variant-numeric:tabular-nums;font-size:12px;font-weight:600">${value}</span>
            ${axis ? `<span title="Achse ${axis}" style="display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;border-radius:var(--radius-sm);border:1px solid color-mix(in srgb, ${color} 40%, transparent);background:color-mix(in srgb, ${color} 12%, transparent);font-size:9px;font-weight:700;color:${color}">${axis}</span>` : ""}
          </span>`;

const srcTag = (label, color) =>
  `<span style="display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--mutedfg)"><span class="dot" style="background:${color}"></span>${label}</span>`;

const barRow = (
  label,
  value,
  pct,
  color,
) => `<div style="display:flex;align-items:center;gap:12px;padding:8px 16px;border-bottom:1px solid var(--border)">
            <span style="width:74px;flex:none;font-size:12px;color:var(--mutedfg)">${label}</span>
            <span style="flex:1;height:8px;border-radius:var(--radius-sm);background:#1e1e1e;overflow:hidden">
              <span style="display:block;height:8px;width:${pct}%;background:${color}"></span>
            </span>
            <span style="width:52px;flex:none;text-align:right;font-variant-numeric:tabular-nums;font-size:12px">${value}</span>
          </div>`;

const issueRow = (
  color,
  text,
  count,
  action,
) => `<div style="display:flex;align-items:center;gap:12px;padding:11px 16px;border-bottom:1px solid var(--border)">
            <span class="dot" style="background:${color}"></span>
            <span style="flex:1;min-width:0;font-size:13px">${text}</span>
            <span style="font-variant-numeric:tabular-nums;font-size:13px;font-weight:600;color:${color}">${count}</span>
            <a href="#" style="font-size:11px;font-weight:500">${action} ${icon.upRight}</a>
          </div>`;

/* ─────────────────────────── Main.dc.html — Overview ─────────────────────── */

const sourceCell = (
  name,
  color,
  status,
  statusColor,
  meta,
) => `<div style="display:flex;align-items:center;gap:12px;padding:11px 16px;background:var(--card);border-top:2px solid ${color}">
            <div style="flex:1;min-width:0">
              <p style="margin:0 0 3px;font-size:12px;font-weight:600">${name}</p>
              <p style="margin:0;font-size:11px;color:var(--mutedfg)">${meta}</p>
            </div>
            ${badge(status, statusColor)}
          </div>`;

const overviewContent = `    <section class="content">
      <div class="card hair" style="grid-template-columns:repeat(3,minmax(0,1fr))">
${sourceCell("Search Console", "var(--src-gsc)", "Aktuell", "var(--success)", "Sync 06:12 · Daten bis 26.08. (GSC-Verzug 2 Tage)")}
${sourceCell("SERP Tracking", "var(--src-serp)", "Aktuell", "var(--success)", "Sync 05:40 · 312 Keywords · Desktop + Mobile")}
${sourceCell("OnPage", "var(--src-onpage)", "Crawl läuft", "var(--warning)", "Gestartet 05:02 · 872 von 1.284 Seiten")}
      </div>

${band({
  name: "Search Console",
  color: "var(--src-gsc)",
  meta: "01.–28.08.2026 · vs. Vorperiode",
  cta: "GSC-Dashboard",
  cols: 4,
  tiles: [
    tile({
      label: "Klicks",
      value: "34.686",
      deltaText: "+12,4 %",
      dir: "up",
      selectable: true,
      selected: true,
      color: "var(--src-gsc)",
    }),
    tile({
      label: "Impressionen",
      value: "1.147.594",
      deltaText: "+8,1 %",
      dir: "up",
      selectable: true,
      selected: true,
      color: "var(--ser-violet)",
    }),
    tile({
      label: "CTR",
      value: "3,02",
      unit: "%",
      deltaText: "+0,11 pp",
      dir: "up",
      selectable: true,
      color: "#00acc1",
    }),
    tile({
      label: "Ø Position",
      value: "12,4",
      deltaText: "−0,8",
      dir: "up",
      selectable: true,
      color: "var(--ser-amber)",
    }),
  ],
})}

${band({
  name: "SERP Tracking",
  color: "var(--src-serp)",
  meta: "312 getrackte Keywords · Desktop",
  cta: "SERP-Dashboard",
  cols: 6,
  tiles: [
    tile({
      label: "Keywords Top 1",
      value: "14",
      deltaText: "+3",
      dir: "up",
      selectable: true,
      color: "var(--src-serp)",
    }),
    tile({
      label: "Keywords Top 3",
      value: "47",
      deltaText: "+6",
      dir: "up",
      selectable: true,
      color: "#1e8e3e",
    }),
    tile({
      label: "Keywords Top 10",
      value: "128",
      deltaText: "+11",
      dir: "up",
      selectable: true,
      color: "#66bb6a",
    }),
    tile({
      label: "Seiten Top 10",
      value: "62",
      deltaText: "+4",
      dir: "up",
      selectable: true,
      color: "#5c6bc0",
    }),
    tile({
      label: "Neue Keywords",
      value: "23",
      deltaText: "+9",
      dir: "up",
      selectable: true,
      color: "#d81b60",
    }),
    tile({
      label: "Neue Seiten",
      value: "6",
      deltaText: "−2",
      dir: "down",
      selectable: true,
      color: "#e91e63",
    }),
  ],
})}

${band({
  name: "OnPage",
  color: "var(--src-onpage)",
  meta: "Crawl 28.08.2026 · 1.284 Seiten",
  cta: "OnPage-Dashboard",
  cols: 4,
  tiles: [
    tile({
      label: "Seiten live",
      value: "1.284",
      deltaText: "+18",
      dir: "up",
      selectable: true,
      color: "var(--src-onpage)",
    }),
    tile({
      label: "HTTP-Fehler",
      value: "37",
      deltaText: "+11",
      dir: "down",
      note: "4xx + 5xx",
      selectable: true,
      color: "var(--ser-magenta)",
    }),
    tile({
      label: "CWV gut",
      value: "71",
      unit: "%",
      deltaText: "−4 pp",
      dir: "down",
      note: "Feldwerte, mobil",
      selectable: true,
      color: "#26a69a",
    }),
    tile({
      label: "Sitemap-Abdeckung",
      value: "96",
      unit: "%",
      deltaText: "+1 pp",
      dir: "up",
      note: "1.234 von 1.284",
      selectable: true,
      color: "#9ccc65",
    }),
  ],
})}

      <div class="card">
        <div class="cardhead">
          <div style="display:flex;align-items:center;gap:12px">
            <h2 class="cardtitle">Verlauf</h2>
            <span class="cardnote">28 Tage · ausgewählte Metriken aus allen Quellen</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            ${pills(["Tag", "Woche", "Monat"], 0)}
            <span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--mutedfg)">
              <span style="width:26px;height:15px;border-radius:999px;background:var(--primary);position:relative;display:inline-block">
                <span style="position:absolute;top:2px;right:2px;width:11px;height:11px;border-radius:999px;background:var(--primary-foreground)"></span>
              </span>
              Trendlinie
            </span>
            <a href="#" style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500">${icon.plus} Annotation</a>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--border)">
          ${legendChip("Klicks", "1.735", "var(--src-gsc)", "L")}
          ${legendChip("Impressionen", "53.314", "var(--ser-violet)", "R")}
          <span style="font-size:11px;color:var(--mutedfg);margin-left:4px">Klicks links, Impressionen rechts · Kacheln oben wählen die Serien</span>
        </div>
        <div style="padding:10px 16px 14px">
${overviewChart()}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Größte Bewegungen</h2>
            <a href="#" class="morelink">Alle Bewegungen</a>
          </div>
${table({
  head: [
    { label: "Objekt" },
    { label: "Quelle" },
    { label: "Veränderung", align: "right" },
    { label: "Stand", align: "right" },
  ],
  rows: [
    [
      `<span class="trunc">seo dashboard software</span>`,
      srcTag("SERP", "var(--src-serp)"),
      `<span class="up">${caret("up")} 14 Plätze</span>`,
      "Pos. 4",
    ],
    [
      `<span class="trunc">rankheld.com/pricing</span>`,
      srcTag("GSC", "var(--src-gsc)"),
      `<span class="up">${caret("up")} +842 Klicks</span>`,
      "2.913",
    ],
    [
      `<span class="trunc">google search console api</span>`,
      srcTag("GSC", "var(--src-gsc)"),
      `<span class="up">${caret("up")} +2,4 pp CTR</span>`,
      "6,8 %",
    ],
    [
      `<span class="trunc">core web vitals tracking</span>`,
      srcTag("SERP", "var(--src-serp)"),
      `<span class="down">${caret("down")} 9 Plätze</span>`,
      "Pos. 18",
    ],
    [
      `<span class="trunc">rankheld.com/blog/gsc-limits</span>`,
      srcTag("OnPage", "var(--src-onpage)"),
      `<span class="down">${caret("down")} LCP 2,1 → 4,3 s</span>`,
      "Schlecht",
    ],
    [
      `<span class="trunc">keyword cannibalization audit</span>`,
      srcTag("GSC", "var(--src-gsc)"),
      `<span class="down">${caret("down")} −318 Impr.</span>`,
      "9.204",
    ],
  ],
})}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Handlungsbedarf</h2>
            <span class="cardnote">quellenübergreifend, nach Schwere</span>
          </div>
${issueRow("var(--destructive)", "Seiten mit HTTP 4xx / 5xx", "37", "OnPage")}
${issueRow("var(--destructive)", "Keywords aus den Top 10 gefallen", "12", "SERP")}
${issueRow("var(--warning)", "Seiten mit CWV „Schlecht“ (LCP)", "41", "Core Web Vitals")}
${issueRow("var(--warning)", "Seiten nicht in der Sitemap", "18", "Sitemaps")}
${issueRow("var(--muted-foreground)", "Suchanfragen ohne Ziel-Seite", "9", "Suchanfragen")}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Suchanfragen mit Trend</h2>
            <a href="#" class="morelink">Mehr anzeigen</a>
          </div>
          ${seg(["Top", "Gewinner", "Verlierer"], 0)}
${table({
  head: [
    { label: "Suchanfrage" },
    { label: "Klicks", align: "right" },
    { label: "CTR", align: "right" },
    { label: "Position", align: "right" },
  ],
  rows: [
    [
      `<span class="trunc">rankheld seo dashboard</span>`,
      "3.738",
      "5,9 %",
      `5,7 <span class="up">${caret("up")}0,4</span>`,
    ],
    [
      `<span class="trunc">google search console api</span>`,
      "3.472",
      "6,8 %",
      `6,7 <span class="up">${caret("up")}1,1</span>`,
    ],
    [
      `<span class="trunc">technical seo monitoring</span>`,
      "3.206",
      "4,1 %",
      `7,7 <span class="flat">${caret("flat")}0,0</span>`,
    ],
    [
      `<span class="trunc">core web vitals tracking</span>`,
      "2.940",
      "3,4 %",
      `8,7 <span class="down">${caret("down")}1,6</span>`,
    ],
    [
      `<span class="trunc">sitemap indexing report</span>`,
      "2.674",
      "3,1 %",
      `9,7 <span class="up">${caret("up")}0,2</span>`,
    ],
    [
      `<span class="trunc">keyword cannibalization audit</span>`,
      "2.408",
      "2,6 %",
      `10,7 <span class="down">${caret("down")}0,9</span>`,
    ],
  ],
})}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Seiten mit Trend</h2>
            <a href="#" class="morelink">Mehr anzeigen</a>
          </div>
          ${seg(["Top", "Gewinner", "Verlierer"], 0)}
${table({
  head: [
    { label: "Seite" },
    { label: "Klicks", align: "right" },
    { label: "CTR", align: "right" },
    { label: "Position", align: "right" },
  ],
  rows: [
    [
      `<span class="trunc">/</span>`,
      "5.117",
      "3,2 %",
      `6,1 <span class="up">${caret("up")}0,5</span>`,
    ],
    [
      `<span class="trunc">/features/rank-tracking</span>`,
      "4.739",
      "2,9 %",
      `7,4 <span class="up">${caret("up")}0,8</span>`,
    ],
    [
      `<span class="trunc">/pricing</span>`,
      "4.361",
      "4,4 %",
      `5,2 <span class="up">${caret("up")}1,9</span>`,
    ],
    [
      `<span class="trunc">/blog/gsc-api-limits</span>`,
      "3.983",
      "2,4 %",
      `11,3 <span class="down">${caret("down")}2,1</span>`,
    ],
    [
      `<span class="trunc">/blog/core-web-vitals-2026</span>`,
      "3.605",
      "2,2 %",
      `12,8 <span class="down">${caret("down")}0,7</span>`,
    ],
    [
      `<span class="trunc">/docs/getting-started</span>`,
      "3.227",
      "5,1 %",
      `4,9 <span class="up">${caret("up")}0,3</span>`,
    ],
  ],
})}
        </div>
      </div>
    </section>`;

out("Main.dc.html", {
    projectOpen: true,
    title: "Performance",
    active: "overview",
    width: 1440,
    height: 1880,
    head: pagehead({
      eyebrow: "PROJEKT · rankheld.com",
      title: "Performance",
      actions: [
        chip("Zeitraum", "01.–28.08.2026 · vs. Vorperiode"),
        chip("Land", "Alle Länder"),
      ],
    }),
    content: overviewContent,
});

/* ───────────────────── SearchConsole.dc.html — GSC-Bereich ───────────────── */

const gscContent = `    <section class="content">
      <div class="card hair" style="grid-template-columns:repeat(5,minmax(0,1fr))">
${tile({ label: "Klicks", value: "34.686", deltaText: "+12,4 % vs. Vorperiode", dir: "up", selectable: true, selected: true, color: "var(--src-gsc)" })}
${tile({ label: "Impressionen", value: "1.147.594", deltaText: "+8,1 % vs. Vorperiode", dir: "up", selectable: true, selected: true, color: "var(--ser-violet)" })}
${tile({ label: "CTR", value: "3,02", unit: "%", deltaText: "+0,11 pp", dir: "up", selectable: true, color: "#00acc1" })}
${tile({ label: "Ø Position", value: "12,4", deltaText: "−0,8 (besser)", dir: "up", selectable: true, color: "var(--ser-amber)" })}
${tile({ label: "Keywords Top 1", value: "128", deltaText: "+11", dir: "up", note: "Aus GSC, nicht aus dem SERP-Tracking" })}
${tile({ label: "Keywords Top 3", value: "412", deltaText: "+24", dir: "up" })}
${tile({ label: "Keywords Top 10", value: "1.284", deltaText: "+96", dir: "up" })}
${tile({ label: "Seiten Top 10", value: "317", deltaText: "+12", dir: "up" })}
${tile({ label: "Neue Keywords", value: "204", deltaText: "−18", dir: "down" })}
${tile({ label: "Neue Seiten", value: "27", deltaText: "+4", dir: "up" })}
      </div>

      <div class="card">
        <div class="cardhead">
          <div style="display:flex;align-items:center;gap:12px">
            <h2 class="cardtitle">Verlauf</h2>
            <span class="cardnote">28 Tage · Google Search Console</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            ${pills(["Tag", "Woche", "Monat"], 0)}
            <a href="#" style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500">${icon.plus} Annotation</a>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--border)">
          ${legendChip("Klicks", "1.735", "var(--src-gsc)", "L")}
          ${legendChip("Impressionen", "53.314", "var(--ser-violet)", "R")}
          <span style="font-size:11px;color:var(--mutedfg);margin-left:4px">Klicks links, Impressionen rechts</span>
        </div>
        <div style="padding:10px 16px 14px">
${overviewChart()}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,0.85fr) minmax(0,1.15fr);gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Positionsverteilung</h2>
            <span class="cardnote">1.842 Suchanfragen mit Impressionen</span>
          </div>
${barRow("Top 3", "214", 12, "var(--src-serp)")}
${barRow("4 – 10", "397", 22, "#7cb342")}
${barRow("11 – 20", "512", 28, "#c0ca33")}
${barRow("21 – 50", "463", 25, "var(--ser-amber)")}
${barRow("51 +", "256", 14, "var(--muted-foreground)")}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Chancen: viele Impressionen, schwache CTR</h2>
            <a href="#" class="morelink">Alle anzeigen</a>
          </div>
${table({
  head: [
    { label: "Suchanfrage" },
    { label: "Impressionen", align: "right" },
    { label: "CTR", align: "right" },
    { label: "Position", align: "right" },
    { label: "Ziel-Seite" },
  ],
  rows: [
    [
      `<span class="trunc">seo reporting tool</span>`,
      "38.412",
      `<span class="down">0,4 %</span>`,
      "8,2",
      `<span class="trunc" style="max-width:150px">/features/reporting</span>`,
    ],
    [
      `<span class="trunc">search console alternative</span>`,
      "27.905",
      `<span class="down">0,6 %</span>`,
      "9,1",
      `<span class="trunc" style="max-width:150px">/vs/search-console</span>`,
    ],
    [
      `<span class="trunc">rank tracker deutschland</span>`,
      "24.130",
      `<span class="down">0,7 %</span>`,
      "7,8",
      `<span class="trunc" style="max-width:150px">/features/rank-tracking</span>`,
    ],
    [
      `<span class="trunc">core web vitals monitoring</span>`,
      "19.884",
      `<span class="down">0,9 %</span>`,
      "10,4",
      `<span style="color:var(--mutedfg)">— nicht gesetzt</span>`,
    ],
    [
      `<span class="trunc">gsc api limits</span>`,
      "17.226",
      `<span class="down">1,1 %</span>`,
      "6,9",
      `<span class="trunc" style="max-width:150px">/blog/gsc-api-limits</span>`,
    ],
  ],
})}
        </div>
      </div>

      <div class="card">
        <div class="cardhead">
          <h2 class="cardtitle">Suchanfragen</h2>
          <div style="display:flex;align-items:center;gap:10px">
            <span class="cardnote">1.842 Suchanfragen · 4.118 Klicks anonymisiert</span>
            <a href="#" class="morelink">Alle Suchanfragen</a>
          </div>
        </div>
        ${seg(["Top", "Gewinner", "Verlierer", "Neu"], 0)}
${table({
  head: [
    { label: "Suchanfrage" },
    { label: "Klicks", align: "right" },
    { label: "Impressionen", align: "right" },
    { label: "CTR", align: "right" },
    { label: "Ø Position", align: "right" },
    { label: "Ziel-Seite" },
    { label: "Zielstatus", align: "center" },
  ],
  rows: [
    [
      `rankheld seo dashboard`,
      "3.738",
      "63.412",
      "5,9 %",
      `5,7 <span class="up">${caret("up")}0,4</span>`,
      `<span class="trunc" style="max-width:180px">/</span>`,
      badge("Rankt", "var(--success)"),
    ],
    [
      `google search console api`,
      "3.472",
      "51.058",
      "6,8 %",
      `6,7 <span class="up">${caret("up")}1,1</span>`,
      `<span class="trunc" style="max-width:180px">/docs/gsc-api</span>`,
      badge("Rankt", "var(--success)"),
    ],
    [
      `technical seo monitoring`,
      "3.206",
      "78.190",
      "4,1 %",
      `7,7 <span class="flat">${caret("flat")}0,0</span>`,
      `<span class="trunc" style="max-width:180px">/features/monitoring</span>`,
      badge("Rankt", "var(--success)"),
    ],
    [
      `core web vitals tracking`,
      "2.940",
      "86.470",
      "3,4 %",
      `8,7 <span class="down">${caret("down")}1,6</span>`,
      `<span class="trunc" style="max-width:180px">/features/cwv</span>`,
      badge("Andere Seite", "var(--warning)"),
    ],
    [
      `sitemap indexing report`,
      "2.674",
      "86.258",
      "3,1 %",
      `9,7 <span class="up">${caret("up")}0,2</span>`,
      `<span class="trunc" style="max-width:180px">/features/sitemaps</span>`,
      badge("Rankt", "var(--success)"),
    ],
    [
      `keyword cannibalization audit`,
      "2.408",
      "92.615",
      "2,6 %",
      `10,7 <span class="down">${caret("down")}0,9</span>`,
      `<span style="color:var(--mutedfg)">— nicht gesetzt</span>`,
      badge("Offen", "var(--muted-foreground)"),
    ],
    [
      `organic visibility dashboard`,
      "2.142",
      "94.372",
      "2,3 %",
      `11,7 <span class="up">${caret("up")}0,6</span>`,
      `<span class="trunc" style="max-width:180px">/features/visibility</span>`,
      badge("Rankt", "var(--success)"),
    ],
    [
      `page status seo checker`,
      "1.876",
      "98.736",
      "1,9 %",
      `12,7 <span class="down">${caret("down")}0,3</span>`,
      `<span class="trunc" style="max-width:180px">/tools/status-check</span>`,
      badge("Nicht in Top 100", "var(--destructive)"),
    ],
  ],
})}
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Seiten</h2>
            <a href="#" class="morelink">Alle Seiten</a>
          </div>
${table({
  head: [
    { label: "Seite" },
    { label: "Klicks", align: "right" },
    { label: "Impressionen", align: "right" },
    { label: "CTR", align: "right" },
  ],
  rows: [
    [`<span class="trunc">/</span>`, "5.117", "159.906", "3,2 %"],
    [
      `<span class="trunc">/features/rank-tracking</span>`,
      "4.739",
      "163.413",
      "2,9 %",
    ],
    [`<span class="trunc">/pricing</span>`, "4.361", "99.113", "4,4 %"],
    [
      `<span class="trunc">/blog/gsc-api-limits</span>`,
      "3.983",
      "165.958",
      "2,4 %",
    ],
    [
      `<span class="trunc">/blog/core-web-vitals-2026</span>`,
      "3.605",
      "163.863",
      "2,2 %",
    ],
    [
      `<span class="trunc">/docs/getting-started</span>`,
      "3.227",
      "63.274",
      "5,1 %",
    ],
  ],
})}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Keyword-Gruppen</h2>
            <a href="#" class="morelink">Alle Gruppen</a>
          </div>
${table({
  head: [
    { label: "Gruppe" },
    { label: "Keywords", align: "right" },
    { label: "Klicks", align: "right" },
    { label: "Ø Position", align: "right" },
  ],
  rows: [
    [
      `Brand`,
      "38",
      `9.412 <span class="up" style="font-size:11px">+6,2 %</span>`,
      `2,1 <span class="up">${caret("up")}0,1</span>`,
    ],
    [
      `Rank Tracking`,
      "142",
      `8.877 <span class="up" style="font-size:11px">+19,4 %</span>`,
      `9,4 <span class="up">${caret("up")}1,3</span>`,
    ],
    [
      `Core Web Vitals`,
      "96",
      `5.431 <span class="down" style="font-size:11px">−4,1 %</span>`,
      `13,8 <span class="down">${caret("down")}0,9</span>`,
    ],
    [
      `Search Console`,
      "204",
      `5.109 <span class="up" style="font-size:11px">+11,0 %</span>`,
      `11,2 <span class="up">${caret("up")}0,7</span>`,
    ],
    [
      `Sitemaps`,
      "71",
      `3.284 <span class="up" style="font-size:11px">+2,8 %</span>`,
      `15,6 <span class="flat">${caret("flat")}0,0</span>`,
    ],
    [
      `Ohne Gruppe`,
      "1.291",
      `2.573 <span class="down" style="font-size:11px">−8,4 %</span>`,
      `24,9 <span class="down">${caret("down")}1,8</span>`,
    ],
  ],
})}
        </div>
      </div>
    </section>`;

out("SearchConsole.dc.html", {
    title: "Search Console",
    active: "gsc",
    width: 1440,
    height: 2020,
    head: pagehead({
      eyebrow: "SEARCH CONSOLE · rankheld.com",
      title: "Search Console",
      actions: [
        chip("Zeitraum", "01.–28.08.2026 · vs. Vorperiode"),
        chip("Land", "Alle Länder"),
      ],
    }),
    content: gscContent,
});

/* ────────────────────── SerpTracking.dc.html — SERP-Bereich ──────────────── */

const featureTile = (label, count, share) => `<div class="tile" style="gap:4px">
            <p class="tilelabel">${label}</p>
            <p class="tileval" style="font-size:20px">${count}</p>
            <p style="margin:0;font-size:11px;color:var(--mutedfg)">${share} der Keywords</p>
          </div>`;

const serpContent = `    <section class="content">
      <div class="card hair" style="grid-template-columns:repeat(5,minmax(0,1fr))">
${tile({ label: "Getrackt", value: "312", deltaText: "+14", dir: "up" })}
${tile({ label: "Rankend", value: "241", deltaText: "+9", dir: "up", selectable: true, color: "#00897b" })}
${tile({ label: "Ø Position", value: "12,0", deltaText: "−2,8 (besser)", dir: "up", selectable: true, selected: true, color: "var(--ser-amber)" })}
${tile({ label: "Sichtbarkeit", value: "46,8", deltaText: "+8,4", dir: "up", selectable: true, selected: true, color: "var(--src-serp)" })}
${tile({ label: "Volatilität", value: "3,1", deltaText: "−0,4", dir: "up", note: "Ø Rangänderung / Tag" })}
${tile({ label: "Keywords Top 3", value: "47", deltaText: "+6", dir: "up", selectable: true, color: "#1e8e3e" })}
${tile({ label: "Keywords Top 10", value: "128", deltaText: "+11", dir: "up", selectable: true, color: "#66bb6a" })}
${tile({ label: "Seiten Top 3", value: "29", deltaText: "+3", dir: "up", selectable: true, color: "#5c6bc0" })}
${tile({ label: "Seiten Top 10", value: "62", deltaText: "+4", dir: "up", selectable: true, color: "#7e57c2" })}
      </div>

      <div class="card">
        <div class="cardhead">
          <div style="display:flex;align-items:center;gap:12px">
            <h2 class="cardtitle">Verlauf</h2>
            <span class="cardnote">28 Tage · alle getrackten Keywords</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            ${pills(["Tag", "Woche", "Monat"], 0)}
            <a href="#" style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500">${icon.plus} Annotation</a>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--border)">
          ${legendChip("Sichtbarkeit", "46,8", "var(--src-serp)", "L")}
          ${legendChip("Ø Position", "12,0", "var(--ser-amber)", "R")}
          <span style="font-size:11px;color:var(--mutedfg);margin-left:4px">Sichtbarkeit links, Position rechts · Positionsachse invertiert, oben = besser</span>
        </div>
        <div style="padding:10px 16px 14px">
${serpChart()}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Rank-Verteilung</h2>
            <span class="cardnote">312 getrackte Keywords · gestern vs. heute</span>
          </div>
${barRow("1", "14", 4.5, "var(--src-serp)")}
${barRow("2 – 3", "33", 10.6, "#1e8e3e")}
${barRow("4 – 10", "81", 26.0, "#66bb6a")}
${barRow("11 – 20", "63", 20.2, "#c0ca33")}
${barRow("21 – 50", "34", 10.9, "var(--ser-amber)")}
${barRow("51 – 100", "16", 5.1, "var(--src-onpage)")}
${barRow("nicht rankend", "71", 22.8, "#5a5a5a")}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Competitor-Sichtbarkeit</h2>
            <a href="#" class="morelink">Competitors</a>
          </div>
${barRow("rankheld.com", "46,8", 46.8, "var(--primary)")}
${barRow("ahrefs.com", "61,2", 61.2, "#78909c")}
${barRow("semrush.com", "58,4", 58.4, "#78909c")}
${barRow("sistrix.de", "39,1", 39.1, "#78909c")}
${barRow("seobility.net", "24,6", 24.6, "#78909c")}
${barRow("xovi.de", "18,3", 18.3, "#78909c")}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Gewinner</h2>
            <a href="#" class="morelink">Rankings</a>
          </div>
${table({
  head: [
    { label: "Keyword" },
    { label: "Veränderung", align: "right" },
    { label: "Position", align: "right" },
    { label: "Volumen", align: "right" },
  ],
  rows: [
    [
      `<span class="trunc">seo dashboard software</span>`,
      `<span class="up">${caret("up")}14</span>`,
      "4",
      "2.400",
    ],
    [
      `<span class="trunc">rank tracker deutschland</span>`,
      `<span class="up">${caret("up")}9</span>`,
      "7",
      "1.900",
    ],
    [
      `<span class="trunc">gsc daten exportieren</span>`,
      `<span class="up">${caret("up")}7</span>`,
      "3",
      "880",
    ],
    [
      `<span class="trunc">seo monitoring tool</span>`,
      `<span class="up">${caret("up")}6</span>`,
      "11",
      "3.600",
    ],
    [
      `<span class="trunc">sichtbarkeitsindex berechnen</span>`,
      `<span class="up">${caret("up")}5</span>`,
      "9",
      "590",
    ],
    [
      `<span class="trunc">search console alternative</span>`,
      `<span class="up">${caret("up")}4</span>`,
      "6",
      "1.300",
    ],
  ],
})}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Verlierer</h2>
            <a href="#" class="morelink">Rankings</a>
          </div>
${table({
  head: [
    { label: "Keyword" },
    { label: "Veränderung", align: "right" },
    { label: "Position", align: "right" },
    { label: "Volumen", align: "right" },
  ],
  rows: [
    [
      `<span class="trunc">core web vitals tracking</span>`,
      `<span class="down">${caret("down")}9</span>`,
      "18",
      "2.900",
    ],
    [
      `<span class="trunc">lcp verbessern</span>`,
      `<span class="down">${caret("down")}8</span>`,
      "24",
      "1.600",
    ],
    [
      `<span class="trunc">keyword cannibalization tool</span>`,
      `<span class="down">${caret("down")}6</span>`,
      "16",
      "720",
    ],
    [
      `<span class="trunc">sitemap generator online</span>`,
      `<span class="down">${caret("down")}5</span>`,
      "31",
      "4.400",
    ],
    [
      `<span class="trunc">indexierung prüfen</span>`,
      `<span class="down">${caret("down")}4</span>`,
      "13",
      "1.100",
    ],
    [
      `<span class="trunc">seo report vorlage</span>`,
      `<span class="down">${caret("down")}3</span>`,
      "22",
      "2.100",
    ],
  ],
})}
        </div>
      </div>

      <div class="card">
        <div class="cardhead">
          <h2 class="cardtitle">SERP-Features</h2>
          <span class="cardnote">Anteil der getrackten Keywords, deren SERP das Feature zeigt</span>
        </div>
        <div class="hair" style="grid-template-columns:repeat(6,minmax(0,1fr))">
${featureTile("AI Overview", "148", "47 %")}
${featureTile("People also ask", "203", "65 %")}
${featureTile("Featured Snippet", "61", "20 %")}
${featureTile("Local Pack", "29", "9 %")}
${featureTile("Videos", "87", "28 %")}
${featureTile("Shopping", "12", "4 %")}
        </div>
      </div>
    </section>`;

out("SerpTracking.dc.html", {
    title: "SERP Tracking",
    active: "serp",
    width: 1440,
    height: 1840,
    head: pagehead({
      eyebrow: "SERP TRACKING · rankheld.com",
      title: "SERP Tracking",
      actions: [
        chip("Zeitraum", "01.–28.08.2026 · vs. Vorperiode"),
      ],
    }),
    content: serpContent,
});

/* ────────────────────────── OnPage.dc.html — OnPage ──────────────────────── */

const cwvRow = (
  name,
  value,
  unit,
  status,
  statusColor,
  good,
  ni,
  poor,
) => `<div style="padding:12px 16px;border-bottom:1px solid var(--border)">
            <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:8px">
              <span style="font-size:13px;font-weight:600;width:44px">${name}</span>
              <span style="font-variant-numeric:tabular-nums;font-size:20px;font-weight:600;letter-spacing:-0.02em">${value}<span style="margin-left:3px;font-size:12px;font-weight:400;color:var(--mutedfg)">${unit}</span></span>
              ${badge(status, statusColor)}
              <span style="flex:1"></span>
              <span style="font-size:11px;color:var(--mutedfg)">p75 · mobil · 1.284 Seiten</span>
            </div>
            <div style="display:flex;height:8px;border-radius:var(--radius-sm);overflow:hidden;background:#1e1e1e">
              <span style="width:${good}%;background:var(--success)"></span>
              <span style="width:${ni}%;background:var(--warning)"></span>
              <span style="width:${poor}%;background:var(--destructive)"></span>
            </div>
            <div style="display:flex;gap:14px;margin-top:6px;font-size:11px;color:var(--mutedfg)">
              <span><span class="dot" style="display:inline-block;background:var(--success);margin-right:5px"></span>Gut ${good} %</span>
              <span><span class="dot" style="display:inline-block;background:var(--warning);margin-right:5px"></span>Verbesserung nötig ${ni} %</span>
              <span><span class="dot" style="display:inline-block;background:var(--destructive);margin-right:5px"></span>Schlecht ${poor} %</span>
            </div>
          </div>`;

const onpageContent = `    <section class="content">
      <div class="card hair" style="grid-template-columns:repeat(3,minmax(0,1fr))">
${tile({ label: "Live", value: "1.284", deltaText: "+18 seit letztem Crawl", dir: "up", selectable: true, selected: true, color: "var(--src-onpage)" })}
${tile({ label: "Ausstehend", value: "63", deltaText: "+12", dir: "flat", note: "aus Sitemap, noch nicht gecrawlt", selectable: true, color: "#ffa726" })}
${tile({ label: "Nicht erreichbar", value: "21", deltaText: "+5", dir: "down", note: "3 Crawls in Folge fehlgeschlagen", selectable: true, color: "#ef5350" })}
      </div>

      <div class="card hair" style="grid-template-columns:repeat(5,minmax(0,1fr))">
${tile({ label: "HTTP 2xx", value: "1.247", deltaText: "+22", dir: "up", selectable: true, color: "#26a69a" })}
${tile({ label: "HTTP 3xx", value: "41", deltaText: "−6", dir: "up", selectable: true, color: "#29b6f6" })}
${tile({ label: "HTTP 4xx", value: "29", deltaText: "+9", dir: "down", selectable: true, selected: true, color: "var(--ser-magenta)" })}
${tile({ label: "HTTP 5xx", value: "8", deltaText: "+2", dir: "down", selectable: true, color: "#d81b60" })}
${tile({ label: "Unbekannt", value: "22", deltaText: "−1", dir: "flat", selectable: true, color: "#78909c" })}
      </div>

      <div class="card">
        <div class="cardhead">
          <div style="display:flex;align-items:center;gap:12px">
            <h2 class="cardtitle">Verlauf</h2>
            <span class="cardnote">28 Tage · ein Punkt je Crawl</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px">
            ${pills(["Tag", "Woche", "Monat"], 0)}
            <a href="#" style="display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:500">${icon.plus} Annotation</a>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid var(--border)">
          ${legendChip("Live", "1.284", "var(--src-onpage)", "L")}
          ${legendChip("HTTP 4xx", "29", "var(--ser-magenta)", "R")}
          <span style="font-size:11px;color:var(--mutedfg);margin-left:4px">Seiten links, Fehler rechts · Kacheln oben wählen die Serien</span>
        </div>
        <div style="padding:10px 16px 14px">
${onpageChart()}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,0.85fr);gap:16px">
        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Core Web Vitals</h2>
            <a href="#" class="morelink">Alle Messwerte</a>
          </div>
${cwvRow("LCP", "2,8", "s", "Verbesserung nötig", "var(--warning)", 58, 26, 16)}
${cwvRow("INP", "142", "ms", "Gut", "var(--success)", 81, 14, 5)}
${cwvRow("CLS", "0,21", "", "Schlecht", "var(--destructive)", 44, 21, 35)}
        </div>

        <div class="card">
          <div class="cardhead">
            <h2 class="cardtitle">Sitemap-Abdeckung</h2>
            <a href="#" class="morelink">Sitemaps</a>
          </div>
${barRow("gedeckt", "1.234", 96, "var(--success)")}
${barRow("fehlt", "50", 4, "var(--warning)")}
${barRow("verwaist", "37", 3, "var(--destructive)")}
${barRow("Sitemaps", "4", 100, "var(--src-onpage)")}
          <div style="padding:11px 16px;font-size:11px;color:var(--mutedfg);line-height:1.5">
            „verwaist“ = in der Sitemap gelistet, aber beim Crawl nicht erreichbar.
            Letzter Sitemap-Abruf: heute, 05:02.
          </div>
        </div>
      </div>

      <div class="card">
        <div class="cardhead">
          <h2 class="cardtitle">Seiten mit Problemen</h2>
          <div style="display:flex;align-items:center;gap:10px">
            <span class="cardnote">nach Schwere sortiert</span>
            <a href="#" class="morelink">Alle Seiten</a>
          </div>
        </div>
        ${seg(["Alle Probleme", "HTTP-Fehler", "Core Web Vitals", "Sitemap"], 0)}
${table({
  head: [
    { label: "Seite" },
    { label: "HTTP", align: "right" },
    { label: "Status", align: "center" },
    { label: "LCP", align: "right" },
    { label: "CLS", align: "right" },
    { label: "Core Web Vitals", align: "center" },
    { label: "Sitemap", align: "center" },
  ],
  rows: [
    [
      `<span class="trunc" style="max-width:340px">/blog/gsc-api-limits</span>`,
      "500",
      badge("Live", "var(--success)"),
      "4,3 s",
      "0,34",
      badge("Schlecht", "var(--destructive)"),
      badge("gedeckt", "var(--success)"),
    ],
    [
      `<span class="trunc" style="max-width:340px">/docs/legacy/setup-v1</span>`,
      "404",
      badge("Nicht erreichbar", "var(--destructive)"),
      "—",
      "—",
      `<span style="color:var(--mutedfg)">—</span>`,
      badge("verwaist", "var(--destructive)"),
    ],
    [
      `<span class="trunc" style="max-width:340px">/features/reporting</span>`,
      "200",
      badge("Live", "var(--success)"),
      "5,1 s",
      "0,28",
      badge("Schlecht", "var(--destructive)"),
      badge("gedeckt", "var(--success)"),
    ],
    [
      `<span class="trunc" style="max-width:340px">/blog/core-web-vitals-2026</span>`,
      "200",
      badge("Live", "var(--success)"),
      "3,6 s",
      "0,19",
      badge("Verbesserung nötig", "var(--warning)"),
      badge("gedeckt", "var(--success)"),
    ],
    [
      `<span class="trunc" style="max-width:340px">/pricing/enterprise</span>`,
      "302",
      badge("Live", "var(--success)"),
      "2,4 s",
      "0,06",
      badge("Gut", "var(--success)"),
      badge("fehlt", "var(--warning)"),
    ],
    [
      `<span class="trunc" style="max-width:340px">/tools/status-check</span>`,
      "403",
      badge("Nicht erreichbar", "var(--destructive)"),
      "—",
      "—",
      `<span style="color:var(--mutedfg)">—</span>`,
      badge("gedeckt", "var(--success)"),
    ],
    [
      `<span class="trunc" style="max-width:340px">/blog/sitemap-guide</span>`,
      "200",
      badge("Live", "var(--success)"),
      "3,2 s",
      "0,22",
      badge("Verbesserung nötig", "var(--warning)"),
      badge("fehlt", "var(--warning)"),
    ],
  ],
})}
      </div>

      <div class="card">
        <div class="cardhead">
          <h2 class="cardtitle">Seitengruppen</h2>
          <a href="#" class="morelink">Alle Gruppen</a>
        </div>
${table({
  head: [
    { label: "Gruppe" },
    { label: "Seiten", align: "right" },
    { label: "Klicks", align: "right" },
  ],
  rows: [
    [`Blog`, "612", "9.412"],
    [`Docs`, "284", "5.109"],
    [`Features`, "96", "4.877"],
    [`Landingpages`, "71", "3.284"],
    [`Ohne Gruppe`, "221", "2.573"],
  ],
})}
      </div>

    </section>`;

out("OnPage.dc.html", {
    title: "OnPage",
    active: "onpage",
    width: 1440,
    height: 2140,
    head: pagehead({
      eyebrow: "ONPAGE · rankheld.com",
      title: "OnPage",
      actions: [
        chip("Crawl", "28.08.2026, 05:02"),
        chip("Gerät", "Mobil"),
        chip("Gruppe", "Alle"),
      ],
    }),
    content: onpageContent,
});

/* ── Properties — /dashboard ────────────────────────────────────────────────
   The front door, so it gets its own rhythm: the domain is the headline and
   the numbers sit under it. Outside a project the sidebar drops the project
   groups and shows only the global nav, and there is no project to switch. */

const PROPERTY_NAV = [
  {
    label: "PROPERTIES",
    items: [{ key: "properties", label: "Properties", icon: icon.panelLeft }],
  },
];

const PROPERTY_FOOT = [
  { key: "account", label: "Settings", icon: icon.gear },
  { key: "admin", label: "Admin", icon: icon.shield },
];

const tint = (c, pct) => `color-mix(in srgb, ${c} ${pct}, transparent)`;

const flag = (count, label, color) =>
  `<span class="flag" style="border-color:${tint(color, "30%")};background:${tint(color, "10%")};color:${color}"><b>${count}</b> ${label}</span>`;

/* Real counters, so the list answers "where do I have to go first?" */
const PROPERTIES = [
  {
    domain: "rankheld.com",
    type: "Domain",
    clicks: "34.686",
    impressions: "1.147.594",
    crawled: "28.08.2026",
    flags: [
      [29, "HTTP-Fehler", "var(--destructive)"],
      [41, "CWV schlecht", "var(--warning)"],
      [12, "nicht in Sitemap", "var(--src-gsc)"],
    ],
  },
  {
    domain: "kundenprojekt-a.de",
    type: "Domain",
    clicks: "12.408",
    impressions: "486.220",
    crawled: "28.08.2026",
    flags: [
      [4, "HTTP-Fehler", "var(--destructive)"],
      [31, "nicht in Sitemap", "var(--src-gsc)"],
    ],
  },
  {
    domain: "shop.beispiel.at",
    type: "URL-Präfix",
    clicks: "8.114",
    impressions: "301.977",
    crawled: "27.08.2026",
    flags: [],
  },
  {
    domain: "neu.beispiel.de",
    type: "Domain",
    pending: true,
    crawled: "noch nicht gecrawlt",
  },
];

const propCard = (p) => `          <a href="#" class="propcard${p.pending ? " is-pending" : ""}">
            <span class="propcard-top">
              <span class="propname">${p.domain}</span>
              <span class="propmeta">
                <span>${p.type}</span><span class="sep">·</span>
                <span>${p.pending ? "noch nicht gecrawlt" : `gecrawlt ${p.crawled}`}</span>
              </span>
            </span>
${
  p.pending
    ? `            <span class="propcard-top" style="padding-top:0">
              <span class="hint">Verifizierung offen. Sobald die Domain in der Search Console bestätigt ist, startet der erste Crawl.</span>
            </span>`
    : `            <span class="propstats">
              <span class="propstat"><b>${p.clicks}</b><span>Klicks · 30 Tage</span></span>
              <span class="propstat"><b>${p.impressions}</b><span>Impressionen · 30 Tage</span></span>
            </span>`
}
            <span class="propfoot">
              <span class="propflags">
${
  p.pending
    ? `                <span class="btn btn-sm btn-outline">Verifizieren</span>`
    : p.flags.length
      ? p.flags.map(([c, l, color]) => `                ${flag(c, l, color)}`).join("\n")
      : `                <span class="flag flag-clear">Keine offenen Punkte</span>`
}
              </span>
              ${p.pending ? "" : `<span class="propopen">Öffnen ${icon.chevronRight}</span>`}
            </span>
          </a>`;

const propHead = `    <div class="leadhead">
      <div style="min-width:0">
        <h1 class="leadtitle">Properties</h1>
        <p class="leadcount">4 Properties · 3 verifiziert · 1 wartet auf Bestätigung</p>
      </div>
      <span class="btn btn-primary">${icon.plus}<span>Property hinzufügen</span></span>
    </div>`;

const propTools = (view) => `    <div class="toolrow">
      <span class="input input-sm is-placeholder" style="width:280px;gap:8px">${icon.search}Domain suchen</span>
      <span style="flex:1"></span>
${pills(["Karten", "Tabelle"], view)}
    </div>`;

const propCards = `    <section class="content" style="padding-top:16px">
        <div class="propgrid">
${PROPERTIES.map(propCard).join("\n")}
        </div>
    </section>`;

const propTable = `    <section class="content" style="padding-top:16px">
      <div class="card">
${table({
  head: [
    { label: "Domain" },
    { label: "Typ" },
    { label: "Status" },
    { label: "Klicks (30 Tage)", align: "right" },
    { label: "Impressionen (30 Tage)", align: "right" },
    { label: "Offene Punkte", align: "right" },
    { label: "Zuletzt gecrawlt" },
  ],
  rows: PROPERTIES.map((p) => [
    `<span style="font-weight:500">${p.domain}</span>`,
    `<span style="color:var(--muted-foreground)">${p.type}</span>`,
    p.pending
      ? `<span class="badge" style="border-color:${tint("var(--warning)", "30%")};background:${tint("var(--warning)", "10%")};color:var(--warning)">Ausstehend</span>`
      : `<span class="badge" style="border-color:${tint("var(--success)", "30%")};background:${tint("var(--success)", "10%")};color:var(--success)">Verifiziert</span>`,
    p.pending ? "—" : p.clicks,
    p.pending ? "—" : p.impressions,
    p.pending
      ? `<a href="#" class="morelink">Verifizieren</a>`
      : p.flags.length
        ? `<span style="color:var(--destructive);font-weight:600">${p.flags.reduce((n, [c]) => n + c, 0)}</span>`
        : `<span style="color:var(--muted-foreground)">—</span>`,
    p.pending ? "noch nicht gecrawlt" : p.crawled,
  ]),
})}
      </div>
    </section>`;

/* One way in, drawn open on the board that documents it. */
const addDialog = `
  <div class="overlay">
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="add-prop">
      <div class="dialoghead">
        <div>
          <h2 class="dialogtitle" id="add-prop">Property hinzufügen</h2>
          <p class="hint" style="margin-top:4px">Die Domain muss in der Search Console dieses Kontos bestätigt sein.</p>
        </div>
        <span class="btn btn-ghost btn-sm btn-icon">${icon.x}</span>
      </div>
      <div class="dialogbody">
        <div class="field">
          <label class="label" for="d-url">Property-URL</label>
          <span class="input is-placeholder" id="d-url">https://example.com</span>
        </div>
        <div class="field">
          <label class="label" for="d-name">Anzeigename</label>
          <span class="input is-placeholder" id="d-name">Optional — sonst die Domain</span>
        </div>
      </div>
      <div class="dialogfoot">
        <span class="btn btn-ghost">Abbrechen</span>
        <span class="btn btn-primary">Hinzufügen</span>
      </div>
    </div>
  </div>`;

out("Properties.dc.html", {
  active: "properties",
  nav: PROPERTY_NAV,
  foot: PROPERTY_FOOT,
  project: null,
  width: 1440,
  height: 800,
  head: propHead + "\n" + propTools(0),
  content: propCards,
});

out("PropertiesTabelle.dc.html", {
  active: "properties",
  nav: PROPERTY_NAV,
  foot: PROPERTY_FOOT,
  project: null,
  width: 1440,
  height: 700,
  head: propHead + "\n" + propTools(1),
  content: propTable + addDialog,
});
