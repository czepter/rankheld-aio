import { describe, expect, it } from "vitest";
import {
  aheadDomains,
  computeSerpMovement,
  matchKeywordCompetitors,
  summarizeKeywordCompetitors,
} from "#server/services/serp/keyword-competitors";

describe("matchKeywordCompetitors", () => {
  const tracked = [
    { domain: "sophie-zahn.com", label: "Hauptkonkurrent" },
    { domain: "elisafoto.de", label: null },
  ];
  const items = [
    { rank: 2, domain: "www.sophie-zahn.com", url: "", title: "" },
    { rank: 18, domain: "example.com", url: "", title: "" },
  ];

  it("matches tracked competitors on the SERP, normalizing www", () => {
    const out = matchKeywordCompetitors(tracked, items, 18, new Map());
    const sophie = out.find((c) => c.domain === "sophie-zahn.com");

    expect(sophie?.rank).toBe(2);
    expect(sophie?.label).toBe("Hauptkonkurrent");
    expect(sophie?.placesAhead).toBe(16);
  });

  it("keeps a tracked competitor absent from this SERP, with null rank", () => {
    const out = matchKeywordCompetitors(tracked, items, 18, new Map());
    const elisa = out.find((c) => c.domain === "elisafoto.de");

    expect(elisa?.rank).toBeNull();
    expect(elisa?.placesAhead).toBeNull();
  });

  it("reports null placesAhead when the own domain does not rank", () => {
    const out = matchKeywordCompetitors(tracked, items, null, new Map());

    expect(
      out.find((c) => c.domain === "sophie-zahn.com")?.placesAhead,
    ).toBeNull();
  });
});

describe("computeSerpMovement", () => {
  it("counts urls that entered and left since the previous day", () => {
    const current = [
      { rank: 1, url: "a", domain: "a.de", title: "" },
      { rank: 2, url: "b", domain: "b.de", title: "" },
    ];
    const previous = [
      { rank: 1, url: "a", domain: "a.de", title: "" },
      { rank: 2, url: "c", domain: "c.de", title: "" },
    ];

    expect(computeSerpMovement(current, previous)).toEqual({
      entered: 1,
      left: 1,
    });
  });

  it("reports no movement when there is no previous measurement", () => {
    expect(
      computeSerpMovement(
        [{ rank: 1, url: "a", domain: "a.de", title: "" }],
        [],
      ),
    ).toEqual({
      entered: 0,
      left: 0,
    });
  });
});

describe("aheadDomains", () => {
  it("cannot state who was ahead without a measured own rank", () => {
    expect(aheadDomains([{ rank: 3, domain: "a.de" }], null)).toBeNull();
    expect(aheadDomains(null, 4)).toBeNull();
  });

  it("distinguishes 'measured, nobody ahead' from 'cannot say'", () => {
    expect(aheadDomains([{ rank: 9, domain: "a.de" }], 4)).toEqual(new Set());
  });
});

describe("summarizeKeywordCompetitors", () => {
  const competitor = (
    domain: string,
    rank: number | null,
    placesAhead: number | null,
  ) => ({ domain, label: null, rank, avgPosition: null, placesAhead });

  it("picks the best-ranking listed competitor as the top entry", () => {
    const summary = summarizeKeywordCompetitors(
      [
        competitor("sophie-zahn.com", 4, 14),
        competitor("rubenventuro.de", 31, -13),
        competitor("foto-knipper.de", null, null),
      ],
      18,
    );

    expect(summary.top).toEqual({
      domain: "sophie-zahn.com",
      label: null,
      rank: 4,
      placesAhead: 14,
      wasAhead: null,
    });
  });

  it("marks the top competitor as freshly ahead when it was behind yesterday", () => {
    const summary = summarizeKeywordCompetitors(
      [competitor("sophie-zahn.com", 5, 8)],
      13,
      aheadDomains([{ rank: 20, domain: "sophie-zahn.com" }], 13),
    );

    expect(summary.top?.wasAhead).toBe(false);
  });

  it("marks a competitor that already stood ahead yesterday", () => {
    const summary = summarizeKeywordCompetitors(
      [competitor("sophie-zahn.com", 5, 8)],
      13,
      aheadDomains([{ rank: 6, domain: "www.sophie-zahn.com" }], 14),
    );

    expect(summary.top?.wasAhead).toBe(true);
  });

  it("counts only competitors ranking above the own position as ahead", () => {
    const summary = summarizeKeywordCompetitors(
      [
        competitor("a.de", 4, 14),
        competitor("b.de", 9, 9),
        competitor("c.de", 31, -13),
        competitor("d.de", null, null),
      ],
      18,
    );

    expect(summary.ahead).toBe(2);
    expect(summary.onSerp).toBe(3);
  });

  it("treats every listed competitor as ahead when the own result is unranked", () => {
    const summary = summarizeKeywordCompetitors(
      [
        competitor("a.de", 2, null),
        competitor("b.de", 40, null),
        competitor("c.de", null, null),
      ],
      null,
    );

    expect(summary.ahead).toBe(2);
    expect(summary.onSerp).toBe(2);
    expect(summary.top?.domain).toBe("a.de");
  });

  it("returns a null top entry when no tracked competitor is listed", () => {
    const summary = summarizeKeywordCompetitors(
      [competitor("a.de", null, null), competitor("b.de", null, null)],
      18,
    );

    expect(summary.top).toBeNull();
    expect(summary.ahead).toBe(0);
    expect(summary.onSerp).toBe(0);
  });

  it("separates 'tracks none' from 'tracks some, none listed here'", () => {
    // The page decides whether to render the column at all from this. Without
    // it, a project that tracks five competitors none of which rank anywhere
    // would lose the column and read as a missing feature.
    expect(
      summarizeKeywordCompetitors(
        [competitor("a.de", null, null), competitor("b.de", null, null)],
        18,
      ).tracked,
    ).toBe(2);

    expect(summarizeKeywordCompetitors([], 18).tracked).toBe(0);
  });

  it("returns an empty summary when the project tracks no competitors", () => {
    expect(summarizeKeywordCompetitors([], 18)).toEqual({
      top: null,
      ahead: 0,
      onSerp: 0,
      tracked: 0,
    });
  });
});
