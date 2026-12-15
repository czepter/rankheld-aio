import { describe, expect, it } from "vitest";

import {
  lighthouseOf,
  perfectSignals,
  signalsOf,
} from "../../shared/utils/__helpers__/page-comparison";
import type {
  PageComparisonDto,
  PageComparisonPageDto,
  TermRowDto,
} from "../../shared/types/page-comparison";
import { englishT, germanT } from "../test/locale-t";
import {
  backlinksFetchedAt,
  buildLighthouseRows,
  buildLinksRows,
  buildTermRows,
  buildTrustRows,
  hasBacklinkRead,
  lighthouseHint,
} from "./page-comparison-rows-details";

const page = (
  slot: number,
  over: Partial<PageComparisonPageDto> = {},
): PageComparisonPageDto =>
  ({
    id: `p${slot}`,
    slot,
    role: slot === 0 ? "own" : "rival",
    status: "done",
    signals: perfectSignals,
    lighthouse: lighthouseOf({}),
    backlinks: null,
    ...over,
  }) as PageComparisonPageDto;

const term = (over: Partial<TermRowDto> & { term: string }): TermRowDto => ({
  counts: [5, 8, 3],
  per1000: [3, 6, 2],
  belowCutoff: [false, false, false],
  missingForOwn: false,
  ...over,
});

const cmp = (
  pages: PageComparisonPageDto[],
  derived: Partial<PageComparisonDto["derived"]> = {},
): PageComparisonDto =>
  ({
    id: "c1",
    device: "mobile",
    pages,
    derived: {
      best: {},
      standings: {},
      terms: { words: [], pairs: [], totalTerms: { words: 0, pairs: 0 } },
      ...derived,
    },
  }) as unknown as PageComparisonDto;

const texts = (rows: ReturnType<typeof buildTrustRows>, key: string) =>
  rows.find((row) => row.key === key)!.cells.map((cell) => cell.text);

describe("buildLighthouseRows", () => {
  const rows = buildLighthouseRows(
    cmp([
      page(0, {
        lighthouse: lighthouseOf({
          performance: 62,
          lcpSeconds: 3.9,
          tbtMs: 410,
        }),
      }),
      page(1, { lighthouse: lighthouseOf(null) }),
      page(2, { lighthouse: null }),
    ]),
    germanT,
  );
  const row = (key: string) => rows.find((entry) => entry.key === key)!;

  it("lists the ten rows of the board in order", () => {
    expect(rows.map((entry) => entry.label)).toEqual([
      "Leistung",
      "LCP",
      "CLS",
      "TBT",
      "TTFB",
      "Seitengröße",
      "Anfragen",
      "Barrierefreiheit",
      "Empfohlene Verfahren",
      "SEO",
    ]);
    expect(row("lcp").sub).toBe("Largest Contentful Paint");
  });

  it("gives a dot to the scored and Web Vitals rows, not to TTFB, size and requests", () => {
    expect(row("lighthousePerformance").cells[0]!).toMatchObject({
      kind: "light",
      light: "y",
      text: "62",
    });
    expect(row("lcp").cells[0]!).toMatchObject({ light: "y", text: "3,9 s" });
    expect(row("tbt").cells[0]!).toMatchObject({ light: "y", text: "410 ms" });
    expect(row("ttfb").cells[0]!.kind).toBe("text");
    expect(row("totalByteWeight").cells[0]!.kind).toBe("text");
    expect(row("requestCount").cells[0]!.kind).toBe("text");
  });

  it("formats CLS and TBT with the locale it is given", () => {
    const english = buildLighthouseRows(
      cmp([
        page(0, {
          lighthouse: lighthouseOf({ cls: 0.04, tbtMs: 1200 }),
        }),
        page(1, { lighthouse: null }),
      ]),
      englishT,
      "en",
    );
    const cell = (key: string) =>
      english.find((entry) => entry.key === key)!.cells[0]!.text;
    expect(cell("cls")).toBe("0.04");
    expect(cell("tbt")).toBe("1,200 ms");
  });

  it("shows a dash for a failed run and for a missing measurement", () => {
    expect(row("lcp").cells[1]!.na).toBe(true);
    expect(row("lcp").cells[2]!.na).toBe(true);
  });
});

describe("lighthouseHint", () => {
  it("counts the requested runs of any page with a measurement", () => {
    const own = page(0, { lighthouse: null });
    const rival = page(1, { lighthouse: lighthouseOf({}) });
    expect(lighthouseHint(cmp([own, rival]), germanT)).toBe(
      "Labor · Median aus 3 Läufen",
    );
  });

  it("is hidden when no page has one", () => {
    expect(
      lighthouseHint(cmp([page(0, { lighthouse: null })]), germanT),
    ).toBeNull();
  });
});

describe("buildTrustRows", () => {
  const own = signalsOf({
    trust: {
      authorName: "",
      dateModified: "",
      datePublished: "",
      reviews: { count: 0, ratingValue: null },
      structuredDataTypes: [],
    },
  });
  const rival = signalsOf({
    trust: {
      authorName: "Anna Muster",
      dateModified: "2026-11-03T10:00:00.000Z",
      reviews: { count: 47, ratingValue: 4.9 },
      structuredDataTypes: ["Person", "Review"],
      externalSources: 3,
    },
  });
  const old = signalsOf({
    trust: {
      authorName: "",
      dateModified: "",
      datePublished: "2023-04-12T00:00:00.000Z",
      aboutLinked: false,
    },
  });
  const rows = buildTrustRows(
    cmp([
      page(0, { signals: own }),
      page(1, { signals: rival }),
      page(2, { signals: old }),
    ]),
    germanT,
  );

  it("names the author or says no", () => {
    expect(texts(rows, "authorNamed")).toEqual(["nein", "Anna Muster", "nein"]);
  });

  it("prefers the update date, then the publish date, then says keins", () => {
    expect(texts(rows, "hasDate")).toEqual([
      "keins",
      "aktualisiert 03.11.2026",
      "veröffentlicht 12.04.2023",
    ]);
    expect(rows.find((row) => row.key === "hasDate")!.cells[0]!).toMatchObject({
      kind: "yesno",
      yes: false,
    });
  });

  it("formats reviews and says keine for none", () => {
    expect(texts(rows, "reviewsCount")).toEqual([
      "keine",
      "47 · Ø 4,9",
      "keine",
    ]);
  });

  it("joins the structured data types, with a dash for none", () => {
    expect(texts(rows, "structuredData")).toEqual(["–", "Person, Review", "–"]);
    expect(rows.find((row) => row.key === "structuredData")!.rowKind).toBe(
      "txt",
    );
  });

  it("needs both imprint and contact", () => {
    const half = buildTrustRows(
      cmp([
        page(0, {
          signals: signalsOf({
            trust: { imprintLinked: true, contactLinked: false },
          }),
        }),
        page(1),
      ]),
      germanT,
    );
    expect(
      half.find((row) => row.key === "imprintLinked")!.cells[0]!,
    ).toMatchObject({ yes: false, text: "nein" });
  });

  it("leaves a page that was not read at a dash", () => {
    const blocked = buildTrustRows(
      cmp([page(0), page(1, { signals: null })]),
      germanT,
    );
    expect(blocked.every((row) => row.cells[1]!.na)).toBe(true);
  });
});

describe("buildLinksRows", () => {
  const read = (
    referringDomains: number | null,
    backlinks: number | null,
    found = true,
  ) => ({
    referringDomains,
    backlinks,
    referringPages: null,
    rank: null,
    spamScore: null,
    found,
    fetchedAt: "2026-12-14T09:00:00.000Z",
    cached: false,
    costUsd: 0.01,
    readCount: 1,
  });

  it("shows one dash row for the domains before any read", () => {
    const before = cmp([page(0), page(1), page(2)]);
    const rows = buildLinksRows(before, germanT);
    expect(rows.map((row) => row.key)).toEqual([
      "internalLinks",
      "externalLinks",
      "referringDomains",
    ]);
    expect(rows[2]!.cells.every((cell) => cell.na)).toBe(true);
    expect(hasBacklinkRead(before)).toBe(false);
  });

  it("adds the backlinks row after a read and marks best and bad locally", () => {
    const after = cmp([
      page(0, { backlinks: read(12, 31) }),
      page(1, { backlinks: read(148, 2410) }),
      page(2, { backlinks: read(37, 390) }),
    ]);
    const rows = buildLinksRows(after, germanT);
    expect(rows.map((row) => row.key)).toEqual([
      "internalLinks",
      "externalLinks",
      "referringDomains",
      "backlinks",
    ]);
    const domains = rows[2]!;
    expect(domains.cells.map((cell) => cell.text)).toEqual(["12", "148", "37"]);
    expect(domains.cells[0]!.tone.bad).toBe(true);
    expect(domains.cells[1]!.tone.best).toBe(true);
    expect(domains.cells[2]!.tone).toEqual({ best: false, bad: false });
    expect(backlinksFetchedAt(after)).toBe("2026-12-14T09:00:00.000Z");
  });

  it("shows a dash, not 0, when the provider has no data for a page", () => {
    const after = cmp([
      page(0, { backlinks: read(0, 0, false) }),
      page(1, { backlinks: read(5, 9) }),
    ]);
    const domains = buildLinksRows(after, germanT)[2]!;
    expect(domains.cells[0]!.na).toBe(true);
    expect(domains.cells[1]!.tone.best).toBe(false);
  });
});

describe("buildTermRows", () => {
  const words = [
    term({ term: "hochzeit", counts: [14, 17, 17], per1000: [14, 17, 17] }),
    term({
      term: "location",
      counts: [0, 6, 5],
      per1000: [0, 6, 5],
      missingForOwn: true,
    }),
    term({
      term: "album",
      counts: [null, 2, 4],
      per1000: [null, 2, 4],
      belowCutoff: [false, true, false],
    }),
  ];
  const base = cmp([page(0), page(1), page(2)], {
    terms: { words, pairs: [], totalTerms: { words: 140, pairs: 0 } },
  });
  const options = {
    mode: "words" as const,
    unit: "per1000" as const,
    filter: "all" as const,
    expanded: false,
  };

  it("draws bars scaled to the largest visible value", () => {
    const { rows, shown, total, hasMore } = buildTermRows(base, options);
    expect(rows[0]!.cells[0]!).toMatchObject({ kind: "bar", text: "14" });
    expect(rows[0]!.cells[1]!.pct).toBe(100);
    expect(rows[0]!.cells[0]!.pct).toBeCloseTo((14 / 17) * 100);
    expect([shown, total, hasMore]).toEqual([3, 140, true]);
  });

  it("marks the own cell red when the term is missing for the own page", () => {
    const { rows } = buildTermRows(base, options);
    expect(rows[1]!.cells[0]!.tone.bad).toBe(true);
    expect(rows[1]!.cells[1]!.tone.bad).toBe(false);
  });

  it("shows the cutoff in count mode, a dash in per-1000 mode, a dash when not read", () => {
    const count = buildTermRows(base, { ...options, unit: "count" }).rows[2];
    const per = buildTermRows(base, options).rows[2];
    expect(count!.cells[0]!.na).toBe(true);
    expect(count!.cells[1]!.text).toBe("< 2");
    expect(per!.cells[1]!.text).toBe("–");
  });

  it("filters to the terms missing for the own page, total unchanged", () => {
    const view = buildTermRows(base, { ...options, filter: "missing" });
    expect(view.rows.map((row) => row.label)).toEqual(["location"]);
    expect([view.shown, view.total]).toEqual([1, 140]);
  });

  it("cuts to twelve rows until expanded, and has no more once all are loaded", () => {
    const many = Array.from({ length: 20 }, (_, index) =>
      term({ term: `t${index}` }),
    );
    const loaded = cmp([page(0), page(1), page(2)], {
      terms: { words: many, pairs: [], totalTerms: { words: 20, pairs: 0 } },
    });
    const cut = buildTermRows(loaded, options);
    expect([cut.shown, cut.hasMore]).toEqual([12, true]);
    const all = buildTermRows(loaded, { ...options, expanded: true });
    expect([all.shown, all.hasMore]).toEqual([20, false]);
  });

  it("uses the pair cutoff for pairs", () => {
    const pairs = [
      term({
        term: "a b",
        counts: [0, 3, 3],
        per1000: [0, 1, 1],
        belowCutoff: [true, false, false],
      }),
    ];
    const own = page(0, { signals: signalsOf({ terms: { pairsCutoff: 4 } }) });
    const view = buildTermRows(
      cmp([own, page(1), page(2)], {
        terms: { words: [], pairs, totalTerms: { words: 0, pairs: 1 } },
      }),
      { ...options, mode: "pairs", unit: "count" },
    );
    expect(view.rows[0]!.cells[0]!.text).toBe("< 4");
  });
});
