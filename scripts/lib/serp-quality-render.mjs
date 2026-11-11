// Markdown and JSON output of the SERP quality report. Pure: report object in,
// string out.

import { ERAS, THRESHOLDS } from "./serp-quality-metrics.mjs";

const pct = (value, digits = 2) =>
  value === null || value === undefined
    ? "–"
    : `${(value * 100).toFixed(digits).replace(".", ",")} %`;

function table(header, rows) {
  if (rows.length === 0) return "_keine Daten_\n";
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return (
    [
      line(header),
      line(header.map(() => "---")),
      ...rows.map((row) => line(row.map(String))),
    ].join("\n") + "\n"
  );
}

const RESULT_TEXT = {
  undecidable: "NICHT ENTSCHEIDBAR",
  build: "A1b BAUEN",
  no_build: "A1b NICHT BAUEN",
  observe: "BEOBACHTEN",
};

function describeEvent(event) {
  const where =
    event.kind === "anomalie"
      ? `${event.positions[0]} von ${event.positions[1]} Vergleichsdomains weichen ab`
      : `${event.domain}: ${event.positions.map((p) => p ?? "–").join(" → ")}`;
  const project = event.projectCuids[0]
    ? `project_cuid=${event.projectCuids[0]}`
    : "project_cuid=(beliebiges Projekt der Einheit, siehe Q2)";
  return `- ${event.date} · ${event.kind} · "${event.keyword}" · ${where} · \`admin_diagnose_serp_change\` ${project}, serp_keyword_id=${event.serpKeywordId}, from=${event.from}, to=${event.to}`;
}

export function renderJson(report) {
  return JSON.stringify(report, null, 2);
}

export function renderMarkdown(report) {
  const { meta, decision: d } = report;
  const out = [];
  const add = (text = "") => out.push(text);

  add("# SERP-Messqualität");
  add();
  add(
    `Zeitraum: ${meta.from ?? "Beginn"} bis ${meta.to ?? meta.asOf ?? "–"} (UTC) · Datenbankrolle: \`${meta.role}\` (nur lesend, read-only-Transaktion)`,
  );
  add();
  add(
    `Ären: Messdiagnose ab ${ERAS.diagnosticsFrom} · Miss-Recheck ab ${ERAS.recheckFrom} · goto-Fix ab ${ERAS.gotoFixFrom}. Vor der Messdiagnose ist jeder Status \`unknown_legacy\`.`,
  );
  add(
    `Schwellen (vor dem ersten Lauf festgelegt): mindestens ${THRESHOLDS.minSamples} auswertbare Einheit-Tage und Keyword-Tage · Bauen bei L(S) ≥ ${pct(THRESHOLDS.buildLowerBound, 1)} oder (U ≥ ${pct(THRESHOLDS.uThreshold, 1)} und Vorzeichentest p < ${THRESHOLDS.signTestAlpha}) · Nicht bauen bei H(S) < ${pct(THRESHOLDS.noBuildUpperBound, 1)} und U < ${pct(THRESHOLDS.uThreshold, 1)} · Keyword zählt ab ${THRESHOLDS.minTriplesPerKeyword} auswertbaren Tripeln.`,
  );
  add();

  add("## M1 Status je Woche (Einheit-Tage)");
  add();
  add(
    table(
      [
        "Woche",
        "Ära",
        "Einheit-Tage",
        "ok",
        "partial",
        "failed",
        "davon ohne Lauf",
        "empty",
        "unknown_legacy",
      ],
      report.unitDayWeeks.map((w) => [
        w.week,
        w.era,
        w.total,
        w.status.ok,
        w.status.partial,
        w.status.failed,
        w.failedWithoutRun,
        w.status.empty,
        w.status.unknown_legacy,
      ]),
    ),
  );

  add("## M2 Tiefe unter Anforderung (Konsistenzprobe zu M1)");
  add();
  add(
    table(
      ["Woche", "gemessen", "Tiefe < angefordert", "Widerspruch zu „nicht ok“"],
      report.unitDayWeeks.map((w) => [
        w.week,
        w.measured,
        w.short,
        w.inconsistent,
      ]),
    ),
  );

  add("## M3 `ok` ohne Seite 2 (Indiz, kein Beweis)");
  add();
  add(
    "Gezählt: `ok`, angeforderte Tiefe ≥ 11, größter Rang ≤ 10. Eine SERP mit tatsächlich weniger als 11 organischen Treffern sieht gleich aus, ob DataForSEOs `depth` Nicht-Organik mitzählt, ist nicht verifiziert. Kandidaten sind manuell gegen die Roh-Payload zu prüfen.",
  );
  add();
  add(
    table(
      [
        "Woche",
        "Ära",
        "ok-Einheit-Tage (Tiefe ≥ 11)",
        "davon max(rank) ≤ 10",
        "Anteil",
      ],
      report.m3.weeks.map((w) => [
        w.week,
        w.era,
        w.total,
        w.noPageTwo,
        pct(w.total ? w.noPageTwo / w.total : null),
      ]),
    ),
  );
  add(
    `Verteilung von max(rank): ${Object.entries(report.m3.distribution)
      .map(([bucket, count]) => `${bucket}: ${count}`)
      .join(" · ")} · ohne Items: ${report.m3.noItems}`,
  );
  add();

  add("## M4 Wiederholungen (retry_count) je Endstatus");
  add();
  add(
    "Vermischt Fehlversuche und Miss-Rechecks, die Tabelle trennt beides nicht.",
  );
  add();
  add(
    table(
      ["Woche", "Status", "0", "1", "2", "3+"],
      report.unitDayWeeks.flatMap((w) =>
        Object.entries(w.retries).map(([status, buckets]) => [
          w.week,
          status,
          ...buckets,
        ]),
      ),
    ),
  );

  add("## M5 Zacken der Projekt-Domain, M6 SERP-Anomalien");
  add();
  add(
    "Zacke: Sprung ≥ 3 Plätze an D bei Rückkehr auf ±1 an D+1. N = Keyword-Tage mit Position an D−1 und D+1. U = (abwärts − aufwärts) / N und eine **Untergrenze**: Aufwärts-Zacken sind keine reine Kontrolle. S = SERP-Anomalien / auswertbare Einheit-Tage (mindestens 30 % der Vergleichsdomains fehlen oder weichen um ≥ 3 ab).",
  );
  add();
  add(
    table(
      [
        "Woche",
        "Ära",
        "Tripel",
        "N",
        "abwärts",
        "aufwärts",
        "Zackenrate",
        "U",
        "davon stabil",
        "URL-Wechsel",
        "Einheit-Tage (M6)",
        "Anomalien",
        "S",
      ],
      report.weekly.map((w) => [
        w.week,
        w.era,
        w.tripel,
        w.n,
        w.down,
        w.up,
        pct(w.n ? (w.down + w.up) / w.n : null),
        pct(w.n ? (w.down - w.up) / w.n : null),
        w.stable,
        w.urlChanged,
        w.m6Days,
        w.anomalies,
        pct(w.m6Days ? w.anomalies / w.m6Days : null),
      ]),
    ),
  );
  const c = report.controls;
  add(
    `Gesamt: ${c.zackenTotal} Zacken bei N = ${c.nTotal} (Rate ${pct(c.observationRate)}; ${pct(THRESHOLDS.observationRate, 0)} ist nur eine Beobachtungsmarke${c.observationRateAboveMark ? ", überschritten" : ""}, ohne Folge). Stabil (D−2 innerhalb ±1): ${pct(c.stableShare, 0)} · URL-Wechsel: ${pct(c.urlChangedShare, 0)}.`,
  );
  add();
  add(
    `Tage mit dem höchsten Zackenanteil (mindestens ${THRESHOLDS.minDayN} Keyword-Tage): ${c.topDays.map((t) => `${t.date} ${t.zacken}/${t.n}`).join(", ") || "–"}`,
  );
  add(
    `Zehn Keywords mit den meisten Zacken: Anteil ${pct(c.topKeywordShare, 0)} (${c.topKeywords.map((k) => `${k.keyword} ${k.zacken}`).join(", ") || "–"})`,
  );
  add();

  add("## Ausfall-Zacke (nur beschreibend)");
  add();
  add(
    `Eigene Domain an D−1 und D+1 gerankt, an D bei \`ok\` nicht. Gezählt nur für D vor ${report.ausfall.before}: Seit dem Miss-Recheck wird genau dieser Fall nachgemessen und überschrieben, ein Fehlen beweist dann nichts mehr. **Kein Auslöser** der Entscheidung. Ergebnis: ${report.ausfall.count} bei N = ${report.ausfall.n}.`,
  );
  add();

  add("## Ausschlüsse (je Tripel einmal, in dieser Reihenfolge)");
  add();
  const e = report.exclusions;
  add(
    table(
      ["Grund", "Tripel"],
      [
        ["Kandidaten (Tage mit gespeicherter SERP)", e.candidates],
        ["kein kalendarischer Nachbartag", e.gap],
        ["Status nicht ok / unknown_legacy", e.status],
        ["goto-Item in einer der Zeilen", e.goto],
        ["abweichende Task-ID zwischen Ranking und Messung", e.task_mismatch],
        [
          `Keyword mit weniger als ${THRESHOLDS.minTriplesPerKeyword} auswertbaren Tripeln`,
          e.too_few,
        ],
        [
          "M6 nicht auswertbar (weniger als 5 Vergleichsdomains, betrifft nur M6)",
          e.m6TooSmall,
        ],
      ],
    ),
  );

  add("## Entscheidung");
  add();
  add(
    `Fenster: ${d.window.length ? d.window.join(", ") : "keine vollständige Woche"} (vollständige ISO-Wochen ab ${d.decisionFrom} bis ${d.asOf}, höchstens ${THRESHOLDS.maxWindowWeeks}); nur Tripel mit dreimal \`ok\`.`,
  );
  add();
  add(
    table(
      ["Wert", "Messung"],
      [
        ["auswertbare Einheit-Tage (M6)", d.unitDays],
        ["Anomalien", d.anomalies],
        ["S", `${pct(d.s.rate)} [${pct(d.s.low)}; ${pct(d.s.high)}]`],
        ["Keyword-Tage N", d.n],
        ["abwärts / aufwärts", `${d.down} / ${d.up}`],
        ["U (Untergrenze)", pct(d.u)],
        ["Vorzeichentest p (einseitig)", d.p.toFixed(4)],
      ],
    ),
  );
  add(
    `**Ergebnis: ${RESULT_TEXT[d.result]}**${d.trigger ? ` (Auslöser: ${d.trigger})` : ""}`,
  );
  add();
  add(
    "Regel (erste zutreffende Zeile): weniger als 400 auswertbare Einheit-Tage oder Keyword-Tage → nicht entscheidbar · L(S) ≥ 0,5 % oder (U ≥ 1,0 % und p < 0,05) → bauen · H(S) < 1,0 % und U < 1,0 % → nicht bauen · sonst beobachten (Stichprobe prüfen, nach vier Wochen neu auswerten). Die Ausfall-Zacke ist kein Eingang: Der Miss-Recheck fängt sie seit dem 15.10. ab, sie wäre zirkulär.",
  );
  add();

  add("## Stichprobe");
  add();
  add(
    `Gestreut über einen Hash aus Einheit und Datum. Jede Zeile lässt sich mit \`admin_diagnose_serp_change\` (Zeitraum D−2 bis D+2) im Einzelfall prüfen.`,
  );
  add();
  add(`### ${report.samples.zacken.length} Zacken`);
  add();
  add(report.samples.zacken.map(describeEvent).join("\n") || "_keine_");
  add();
  add(`### ${report.samples.anomalies.length} SERP-Anomalien`);
  add();
  add(report.samples.anomalies.map(describeEvent).join("\n") || "_keine_");
  add();

  return out.join("\n");
}
