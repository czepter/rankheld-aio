import { describe, expect, it } from "vitest";

import { germanT } from "../../../app/test/locale-t";
import {
  comparisonOf,
  pageOf,
  scoreOf,
} from "../../../app/test/page-comparison-fixture";
import {
  buildContentRows,
  buildGapRows,
  buildHeadingRows,
  buildScoreRows,
  buildSearchRows,
  markWords,
} from "../page-comparison-rows-overview";
import type { CompareRow } from "../page-comparison-rows";

const byKey = (rows: CompareRow[], key: string) =>
  rows.find((r) => r.key === key)!;

const full = () =>
  comparisonOf(
    [
      pageOf(0, {
        signals: {
          search: {
            title: "Hochzeitsfotografie Jena | Studio",
            titleLength: 33,
            titleMatch: "exact",
            metaDescriptionLength: 0,
            urlMatch: "all_words",
            indexable: true,
          },
          content: {
            mainWordCount: 420,
            keywordHits: 3,
            keywordDensity: 0.007,
            keywordInH1: "all_words",
            keywordInFirst100Words: false,
            questionsAnswered: 0,
            paa: { total: 4, matched: 0 },
            lists: 1,
            tables: 0,
          },
          headings: { h1: 1, h2: 3, h3: 0 },
        },
      }),
      pageOf(1, {
        signals: {
          search: {
            title: "Rival",
            titleLength: 5,
            metaDescriptionLength: 148,
          },
          content: {
            mainWordCount: 1840,
            questionsAnswered: 6,
            lists: 3,
            tables: 2,
          },
          headings: { h1: 1, h2: 9, h3: 12 },
        },
        serp: {
          rank: 1,
          title: "x",
          description: null,
          citedInAiOverview: true,
          isFeaturedSnippet: false,
        },
      }),
    ],
    {
      best: { mainWordCount: [1], titleMatch: [0], h2: [1] },
      standings: {
        mainWordCount: "behind_both",
        hasMetaDescription: "behind_both",
        h2: "behind_both",
      },
    },
  );

describe("buildSearchRows", () => {
  const rows = buildSearchRows(full(), germanT);

  it("keeps the title with its length under it", () => {
    const [own, rival] = byKey(rows, "title").cells;
    expect(own).toMatchObject({
      text: "Hochzeitsfotografie Jena | Studio",
      sub: "33 Zeichen",
    });
    expect(rival!.sub).toBe("5 Zeichen");
  });

  it("shows the match with a tick and its word", () => {
    const [own] = byKey(rows, "titleMatch").cells;
    expect(own).toMatchObject({ kind: "yesno", yes: true, text: "genau" });
    expect(own!.tone.best).toBe(true);
    expect(byKey(rows, "urlMatch").cells[0]).toMatchObject({
      text: "alle Wörter",
    });
  });

  it("says keine for a missing description and reddens it", () => {
    const [own, rival] = byKey(rows, "hasMetaDescription").cells;
    expect(own).toMatchObject({ kind: "yesno", yes: false, text: "keine" });
    expect(own!.tone.bad).toBe(true);
    expect(rival).toMatchObject({ text: "148 Zeichen" });
  });

  it("reads the SERP facts and the indexing flag", () => {
    expect(byKey(rows, "citedInAiOverview").cells[1]).toMatchObject({
      yes: true,
      text: "ja",
    });
    expect(byKey(rows, "isFeaturedSnippet").cells[0]).toMatchObject({
      yes: false,
      text: "nein",
    });
    expect(byKey(rows, "indexable").cells[0]).toMatchObject({ yes: true });
  });

  it("derives the four kept rows for a blocked page", () => {
    const cmp = comparisonOf([
      pageOf(0),
      pageOf(1, {
        status: "blocked",
        signals: null,
        url: "https://rival.de/hochzeitsfotografie-jena/",
        serp: {
          rank: 1,
          title: "Hochzeitsfotografie Jena: Preise",
          description: "x".repeat(131),
          citedInAiOverview: true,
          isFeaturedSnippet: false,
        },
      }),
    ]);
    const blocked = (key: string) =>
      byKey(buildSearchRows(cmp, germanT), key).cells[1]!;
    expect(blocked("title")).toMatchObject({
      text: "Hochzeitsfotografie Jena: Preise",
      sub: "32 Zeichen",
    });
    expect(blocked("titleMatch")).toMatchObject({ text: "genau" });
    expect(blocked("hasMetaDescription")).toMatchObject({
      text: "131 Zeichen",
    });
    expect(blocked("urlMatch")).toMatchObject({ text: "genau" });
    expect(blocked("citedInAiOverview")).toMatchObject({ yes: true });
    expect(blocked("indexable").na).toBe(true);
  });

  it("gives a dash, not keine, when the SERP row had no snippet", () => {
    const cmp = comparisonOf([
      pageOf(0),
      pageOf(1, {
        status: "blocked",
        signals: null,
        serp: {
          rank: 1,
          title: "x",
          description: null,
          citedInAiOverview: false,
          isFeaturedSnippet: false,
        },
      }),
    ]);
    const cell = byKey(buildSearchRows(cmp, germanT), "hasMetaDescription")
      .cells[1]!;
    expect(cell.na).toBe(true);
  });

  it("says keiner for a read page without a title", () => {
    const base = pageOf(0);
    const own = pageOf(0, {
      signals: {
        ...base.signals!,
        search: { ...base.signals!.search, title: "", titleLength: 0 },
      },
    });
    const cell = byKey(
      buildSearchRows(comparisonOf([own, pageOf(1)]), germanT),
      "title",
    ).cells[0]!;
    expect(cell).toMatchObject({ kind: "yesno", yes: false, text: "kein" });
  });

  it("gives dashes when neither signals nor SERP facts exist", () => {
    const cmp = comparisonOf([
      pageOf(0),
      pageOf(1, { status: "failed", signals: null, serp: null }),
    ]);
    const search = buildSearchRows(cmp, germanT);
    expect(byKey(search, "title").cells[1]!.na).toBe(true);
    expect(byKey(search, "citedInAiOverview").cells[1]!.na).toBe(true);
    /* the address needs no page read */
    expect(byKey(search, "urlMatch").cells[1]!.na).toBe(false);
  });
});

describe("buildContentRows", () => {
  const rows = buildContentRows(full(), germanT);

  it("formats counts, density and PAA", () => {
    expect(byKey(rows, "mainWordCount").cells[1]!.text).toBe("1.840");
    expect(byKey(rows, "keywordDensityInRange").cells[0]!.text).toBe("0,7 %");
    expect(byKey(rows, "paaMatched").cells[0]!.text).toBe("0 von 4");
    expect(byKey(rows, "listsTables").cells[1]!.text).toBe("5");
  });

  it("applies bold and red from the standings", () => {
    const words = byKey(rows, "mainWordCount").cells;
    expect(words[0]!.tone).toEqual({ best: false, bad: true });
    expect(words[1]!.tone).toEqual({ best: true, bad: false });
  });

  it("shows zero answered questions as keine with a cross", () => {
    expect(byKey(rows, "questionsAnswered").cells[0]).toMatchObject({
      kind: "yesno",
      yes: false,
      text: "keine",
    });
    expect(byKey(rows, "questionsAnswered").cells[1]!.text).toBe("6");
  });

  it("shows the first-100-words flag as ja or nein", () => {
    expect(byKey(rows, "keywordInFirst100Words").cells[0]).toMatchObject({
      yes: false,
      text: "nein",
    });
  });

  it("dashes the cells of an unread page", () => {
    const cmp = comparisonOf([pageOf(0), pageOf(1, { signals: null })]);
    for (const row of buildContentRows(cmp, germanT)) {
      expect(row.cells[1]!.na).toBe(true);
    }
  });

  it("builds the rows for one rival", () => {
    expect(buildContentRows(full(), germanT)[0]!.cells).toHaveLength(2);
  });
});

describe("buildHeadingRows", () => {
  it("lists H1 to H3 with tone only for H2", () => {
    const rows = buildHeadingRows(full(), germanT);
    expect(rows.map((r) => r.label)).toEqual(["H1", "H2", "H3"]);
    expect(rows[1]!.cells[0]!.tone.bad).toBe(true);
    expect(rows[1]!.cells[1]!.tone.best).toBe(true);
    expect(rows[0]!.cells[0]!.tone).toEqual({ best: false, bad: false });
  });
});

describe("buildScoreRows", () => {
  const cmp = comparisonOf(
    [
      pageOf(0, { score: scoreOf({ content: 9, search: 10 }) }),
      pageOf(1, { score: scoreOf({ content: 26, search: 13, links: 8 }) }),
      pageOf(2),
    ],
    { standings: { "score.content": "behind_both" } },
  );
  const rows = buildScoreRows(cmp, germanT);

  it("has one bar row per area in order", () => {
    expect(rows.map((r) => r.label)).toEqual([
      "Inhalt",
      "Suchergebnis",
      "Überschriften",
      "Lighthouse",
      "Vertrauenssignale",
      "Links",
    ]);
    expect(rows[0]!.sub).toBe("bis 30 Punkte");
    expect(rows[0]!.rowKind).toBe("bar");
  });

  it("sets bar width from points over max and reddens the own bar", () => {
    const [own, rival] = rows[0]!.cells;
    expect(own).toMatchObject({ kind: "bar", text: "9", pct: 30 });
    expect(own!.tone.bad).toBe(true);
    expect(rival!.pct).toBeCloseTo((26 / 30) * 100);
  });

  it("dashes an area that was not measured and a page without a score", () => {
    expect(rows[2]!.cells[0]!.na).toBe(true);
    expect(rows[0]!.cells[2]!.na).toBe(true);
  });
});

describe("buildGapRows", () => {
  const cmp = comparisonOf([pageOf(0), pageOf(1), pageOf(2)], {
    gaps: [
      {
        key: "wordCount",
        area: "content",
        pointsLost: 5,
        ownPoints: 1,
        bestRivalPoints: 6,
        ownWorseThanBoth: true,
        values: [420, 1840, 1260],
      },
      {
        key: "authorDate",
        area: "trust",
        pointsLost: 3,
        ownPoints: 0,
        bestRivalPoints: 3,
        ownWorseThanBoth: false,
        values: ["none", "both", "date_only"],
      },
      {
        key: "lcp",
        area: "lighthouse",
        pointsLost: 2,
        ownPoints: 0,
        bestRivalPoints: 2,
        ownWorseThanBoth: true,
        values: [3.9, null, 5.2],
      },
    ],
  });
  const rows = buildGapRows(cmp, germanT);

  it("labels each gap with its title and area", () => {
    expect(rows[0]).toMatchObject({
      label: "Wörter im Hauptinhalt",
      sub: "Inhalt",
    });
    expect(rows[1]!.label).toBe("Autor und Datum");
  });

  it("formats the values and reddens only the own value", () => {
    expect(rows[0]!.cells.map((c) => c.text)).toEqual([
      "420",
      "1.840",
      "1.260",
    ]);
    expect(rows[0]!.cells[0]!.tone.bad).toBe(true);
    expect(rows[0]!.cells[1]!.tone.bad).toBe(false);
    expect(rows[1]!.cells.map((c) => c.text)).toEqual([
      "beides fehlt",
      "beides",
      "nur Datum",
    ]);
    expect(rows[1]!.cells[0]!.tone.bad).toBe(false);
  });

  it("dashes a missing value", () => {
    expect(rows[2]!.cells[1]!.na).toBe(true);
  });

  it("is empty without gaps", () => {
    expect(buildGapRows(comparisonOf([pageOf(0), pageOf(1)]), germanT)).toEqual(
      [],
    );
  });
});

describe("markWords", () => {
  it("marks the words that name the keyword, fuzzily", () => {
    expect(
      markWords("Hochzeitsfotografie in Jena", "hochzeitsfotograf jena"),
    ).toEqual([
      { text: "Hochzeitsfotografie", marked: true },
      { text: " ", marked: false },
      { text: "in", marked: false },
      { text: " ", marked: false },
      { text: "Jena", marked: true },
    ]);
  });

  it("keeps short words exact and marks nothing for an unrelated heading", () => {
    expect(markWords("Innenstadt", "in").some((p) => p.marked)).toBe(false);
    expect(
      markWords("Preise und Pakete", "hochzeitsfotograf").some((p) => p.marked),
    ).toBe(false);
  });

  it("gives back the text unchanged", () => {
    const text = "Orte: Schloss-Dornburg, 2027";
    expect(
      markWords(text, "x")
        .map((p) => p.text)
        .join(""),
    ).toBe(text);
  });
});
