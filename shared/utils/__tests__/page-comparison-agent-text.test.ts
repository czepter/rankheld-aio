import { describe, expect, it } from "vitest";

import type {
  ComparisonLighthouse,
  ComparisonPositionHistoryDto,
  PageComparisonDto,
  TermRowDto,
} from "../../types/page-comparison";
import {
  comparisonOf,
  pageOf,
  scoreOf,
} from "../../../app/test/page-comparison-fixture";
import { germanT, englishT } from "../../../app/test/locale-t";
import de from "../../../i18n/locales/de";
import en from "../../../i18n/locales/en";
import { translator } from "../messages";
import { buildAgentText } from "../page-comparison-agent-text";

const lab = (performance: number): ComparisonLighthouse => ({
  device: "desktop",
  runsRequested: 3,
  runsOk: 3,
  median: {
    performance,
    accessibility: 90,
    bestPractices: 100,
    seo: 92,
    lcpSeconds: 2.4,
    cls: 0.04,
    tbtMs: 410,
    ttfbMs: 600,
    fcpSeconds: 1.1,
    speedIndexMs: 2000,
    totalByteWeight: 1_500_000,
    requestCount: 48,
  },
  runs: [],
  lighthouseVersion: "12.1.0",
  error: null,
  measuredAt: "2026-12-14T09:50:00.000Z",
});

const termRow = (index: number): TermRowDto => ({
  term: `begriff${index}`,
  counts: [index === 0 ? 0 : index, 5, null],
  per1000: [index === 0 ? 0 : 1.4, 4.2, null],
  belowCutoff: [index === 1, false, false],
  missingForOwn: index % 2 === 0,
});
const manyWords = Array.from({ length: 130 }, (_, i) => termRow(i));

const own = pageOf(0, {
  score: scoreOf({ content: 9, search: 10 }),
  lighthouse: lab(71),
  signals: {
    search: {
      title: "Hochzeitsfotograf Jena | Studio",
      titleLength: 31,
      metaDescription: "Wir fotografieren Hochzeiten in Jena.",
      metaDescriptionLength: 38,
      canonical: "https://site-0.de/hochzeitsfotograf-jena/",
      indexable: true,
    },
    content: {
      mainWordCount: 420,
      paa: {
        total: 2,
        matched: 1,
        questions: [
          { question: "Was kostet ein Hochzeitsfotograf?", heading: "Kosten" },
          { question: "Wie lange dauert es?", heading: null },
        ],
      },
    },
    headings: {
      h1: 1,
      h2: 2,
      outline: [
        { level: 1, text: "Hochzeitsfotograf Jena" },
        { level: 2, text: "Kosten | Preise" },
      ],
    },
    terms: { wordTotal: 420 },
    links: { internal: 30, external: 4, internalInContent: 6 },
  },
});
const rivalA = pageOf(1, {
  score: scoreOf({ content: 26, search: 13 }),
  lighthouse: lab(88),
  backlinks: {
    referringDomains: 40,
    backlinks: 410,
    referringPages: 300,
    rank: 22,
    spamScore: 3,
    found: true,
    fetchedAt: "2026-12-14T10:00:00.000Z",
    cached: false,
    costUsd: 0.02,
    readCount: 1,
  },
  signals: {
    headings: { outline: [{ level: 2, text: "Ablauf" }] },
    terms: { wordTotal: 1800 },
  },
});
const blocked = pageOf(2, {
  status: "blocked",
  statusReason: "http_403",
  httpStatus: 403,
  signals: null,
  serp: null,
});

const positions: ComparisonPositionHistoryDto = {
  weeks: ["2026-12-01", "2026-12-08"],
  series: [
    { slot: 0, ranks: [12, null] },
    { slot: 1, ranks: [3, 2] },
  ],
};

const cmp: PageComparisonDto = comparisonOf([own, rivalA, blocked], {
  gaps: [
    {
      key: "wordCount",
      area: "content",
      pointsLost: 4,
      ownPoints: 2,
      bestRivalPoints: 6,
      ownWorseThanBoth: true,
      values: [420, 1800, null],
    },
  ],
  missingSections: [{ text: "Ablauf der Hochzeit", rivalSlots: [1] }],
  missingTermCounts: { words: 65, pairs: 0 },
  terms: {
    words: manyWords,
    pairs: [],
    totalTerms: { words: 130, pairs: 0 },
  },
});
cmp.serp = {
  paaQuestions: ["Was kostet ein Hochzeitsfotograf?", "Wer fotografiert gut?"],
  features: ["people_also_ask", "images"],
};

const text = (over: object = {}, t = germanT) =>
  buildAgentText(
    {
      cmp,
      positions,
      market: "Deutschland",
      appUrl: "https://app.example/project/p1/serp-tracking",
      measures: {
        wordCount: { id: "m1", title: "Text ausbauen", status: "planned" },
      },
      ...over,
    },
    t,
  );

describe("buildAgentText", () => {
  const out = text();

  it("opens with a context block the AI can read alone", () => {
    expect(out).toMatch(/^# Seitenvergleich: hochzeitsfotografie jena/);
    expect(out).toContain("die eigene Seite gegen 2 Wettbewerberseiten");
    expect(out).toContain("von 0 bis 100");
    expect(out).toContain("Quelle: https://app.example/project/p1");
  });

  it("states the key facts and every page, own and rivals", () => {
    expect(out).toContain("- Keyword: hochzeitsfotografie jena");
    expect(out).toContain("- Markt: Deutschland");
    expect(out).toContain("- Gerät: Desktop");
    expect(out).toContain("- SERP-Stand: 14.12.2026");
    expect(out).toContain("Eigene Seite (site-0.de)");
    expect(out).toContain("Wettbewerber 1 (site-1.de)");
    expect(out).toContain("Wettbewerber 2 (site-2.de)");
    expect(out).toContain("https://site-1.de/hochzeitsfotograf-jena/");
  });

  it("says why a page could not be read", () => {
    expect(out).toContain("Abruf blockiert (Grund: http_403)");
    expect(out).toContain("site-2.de hat den Abruf der Seite blockiert.");
  });

  it("has a section for everything the page draws", () => {
    for (const heading of [
      "Score",
      "Größte Abstände",
      "Position",
      "Suchergebnis",
      "Inhalt",
      "Überschriften",
      "Worthäufigkeit",
      "Lighthouse",
      "Vertrauenssignale",
      "Links",
    ]) {
      expect(out, heading).toContain(`\n## ${heading}\n`);
    }
  });

  it("draws the score with the maxima of the areas", () => {
    expect(out).toContain("Inhalt (bis 30 Punkte)");
    expect(out).toContain("| Score gesamt (von 100) | 50 | 50 | – |");
  });

  it("lists the gaps with the values per page and the measure", () => {
    expect(out).toContain("Wörter im Hauptinhalt");
    expect(out).toContain("Text ausbauen (Offen)");
  });

  it("gives raw points out of the possible, so areas add up to the total", () => {
    expect(out).toContain(
      "| Punkte (erreicht/möglich) | 50/100 | 50/100 | – |",
    );
    const scaled = buildAgentText(
      {
        cmp: comparisonOf([
          pageOf(0, { score: { ...scoreOf({}), rawPoints: 60, max: 85 } }),
          pageOf(1),
        ]),
        positions,
      },
      germanT,
    );
    expect(scaled).toContain("| Punkte (erreicht/möglich) | 60/85 |");
  });

  it("keeps a word that reads like a missing value", () => {
    const odd = buildAgentText(
      {
        cmp: comparisonOf([pageOf(0), pageOf(1)], {
          terms: {
            words: [
              {
                term: "null",
                counts: [4, 2],
                per1000: [3, 1],
                belowCutoff: [false, false],
                missingForOwn: false,
              },
              {
                term: "undefined",
                counts: [1, 2],
                per1000: [1, 1],
                belowCutoff: [false, false],
                missingForOwn: false,
              },
            ],
            pairs: [],
            totalTerms: { words: 2, pairs: 0 },
          },
        }),
        positions: null,
      },
      germanT,
    );
    expect(odd).toContain("| null | 4 (3) | 2 (1) | nein |");
    expect(odd).toContain("| undefined | 1 (1) | 2 (1) | nein |");
  });

  it("says that positions are not loaded instead of dropping the section", () => {
    const none = text({ positions: null });
    expect(none).toContain("\n## Position\n\nNicht geladen");
  });

  it("tabulates the weekly positions", () => {
    expect(out).toContain("| 01.12.2026 | 12 | 3 |");
    expect(out).toContain("| 08.12.2026 | – | 2 |");
  });

  it("gives the search texts, the features and the questions", () => {
    expect(out).toContain("Hochzeitsfotograf Jena \\| Studio");
    expect(out).toContain("Wir fotografieren Hochzeiten in Jena.");
    expect(out).toContain("people_also_ask, images");
    expect(out).toContain("Wer fotografiert gut?");
    expect(out).toContain(
      "| Was kostet ein Hochzeitsfotograf? | Kosten | – | – |",
    );
  });

  it("writes the full outline and the missing sections", () => {
    expect(out).toContain("- H1: Hochzeitsfotograf Jena");
    expect(out).toContain("  - H2: Kosten \\| Preise");
    expect(out).toContain("- Ablauf der Hochzeit (site-1.de)");
  });

  it("writes every term, not the first hundred", () => {
    expect(out).toContain("| begriff129 |");
    expect(out).toContain("| begriff0 | 0 (0) | 5 (4) | – | ja |");
    expect(out).toContain("unter 2");
    expect(out).toContain("130 Begriffe, 65 fehlen bei dir");
  });

  it("covers lighthouse, trust and links with the backlink read", () => {
    expect(out).toContain("Labor · Median aus 3 Läufen · Desktop");
    expect(out).toContain("12.1.0");
    expect(out).toContain("Interne Links im Hauptinhalt");
    expect(out).toMatch(/Gelesen am \| – \| 14\.12\.2026/);
    expect(out).toMatch(/Kosten \| – \| 0,02\s\$/);
  });

  it("escapes a pipe once", () => {
    expect(out).not.toContain("\\\\|");
    expect(out).toContain(
      "| Title der Seite | Hochzeitsfotograf Jena \\| Studio |",
    );
  });

  it("never prints a raw missing value", () => {
    for (const bad of ["null", "undefined", "NaN", "[object Object]"]) {
      expect(out, bad).not.toContain(bad);
    }
  });

  it("keeps every table row on one line", () => {
    const rows = out.split("\n").filter((line) => line.startsWith("|"));
    expect(rows.length).toBeGreaterThan(40);
    for (const row of rows) expect(row.endsWith("|")).toBe(true);
  });

  it("works without positions, measures and market", () => {
    const bare = text({
      positions: null,
      measures: undefined,
      market: undefined,
    });
    expect(bare).toContain("\n## Position\n\nNicht geladen");
    expect(bare).toContain("keine");
    expect(bare).not.toMatch(/null|undefined|NaN|\[object Object\]/);
  });

  it("says that backlinks were not loaded when no page has a read", () => {
    const none = buildAgentText(
      { cmp: comparisonOf([pageOf(0), pageOf(1)]), positions: null },
      germanT,
    );
    expect(none).toContain("Noch nicht geladen");
    expect(none).toContain("gegen 1 Wettbewerberseite aus");
  });

  it("leaves the sections out of a failed analysis", () => {
    const failed = buildAgentText(
      {
        cmp: {
          ...comparisonOf([
            pageOf(0, { signals: null }),
            pageOf(1, { signals: null }),
          ]),
          status: "failed",
        },
        positions: null,
      },
      germanT,
    );
    expect(failed).toContain("Fehlgeschlagen");
    expect(failed).not.toContain("\n## Score\n");
  });

  it("follows the language of the translator", () => {
    const en = text({ locale: "en" }, englishT);
    expect(en).toContain("\n## Content\n");
    expect(en).toContain("Own page (site-0.de)");
    expect(en).not.toMatch(/null|undefined|NaN|\[object Object\]/);
  });
});

/* The server writes the same text with `translator`; the page with vue-i18n. */
describe("buildAgentText on the server's translator", () => {
  const rivalsOne = comparisonOf([own, rivalA], {
    terms: {
      words: manyWords,
      pairs: [],
      totalTerms: { words: 130, pairs: 0 },
    },
  });

  for (const [name, messages, appT, locale] of [
    ["German", de, germanT, "de"],
    ["English", en, englishT, "en"],
  ] as const) {
    it(`is the same text as the page's in ${name}`, () => {
      for (const over of [
        {},
        { cmp: rivalsOne },
        { cmp: { ...cmp, device: "mobile" as const }, positions: null },
        { measures: undefined, market: undefined, appUrl: undefined },
      ]) {
        const input = { locale, ...over };
        const page = text(input, appT);
        const server = text(input, translator(messages));
        expect(server).toBe(page);
      }
    });
  }

  it("has no message key left over in the server's text", () => {
    const server = text({ locale: "de" }, translator(de));
    expect(server).not.toMatch(/pageComparison\.|measures\.|serp\.device/);
  });
});
