import { describe, expect, it } from "vitest";
import { computeSerpMovement, matchKeywordCompetitors } from "#server/services/serp/keyword-competitors";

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

    expect(out.find((c) => c.domain === "sophie-zahn.com")?.placesAhead).toBeNull();
  });
});

describe("computeSerpMovement", () => {
  it("counts urls that entered and left since the previous day", () => {
    const current = [{ rank: 1, url: "a", domain: "a.de", title: "" }, { rank: 2, url: "b", domain: "b.de", title: "" }];
    const previous = [{ rank: 1, url: "a", domain: "a.de", title: "" }, { rank: 2, url: "c", domain: "c.de", title: "" }];

    expect(computeSerpMovement(current, previous)).toEqual({ entered: 1, left: 1 });
  });

  it("reports no movement when there is no previous measurement", () => {
    expect(computeSerpMovement([{ rank: 1, url: "a", domain: "a.de", title: "" }], [])).toEqual({
      entered: 0,
      left: 0,
    });
  });
});
