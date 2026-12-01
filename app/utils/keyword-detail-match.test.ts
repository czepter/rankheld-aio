import { describe, expect, it } from "vitest";
import {
  competitorsAhead,
  findGscQuery,
  findTrackedVariants,
  keywordNoteKey,
  ownedSerpFeatures,
  ownSerpResults,
  topHistoryCompetitors,
} from "./keyword-detail-match";
import type {
  KeywordCompetitor,
  RankHistoryPoint,
  SerpFeatureItem,
} from "~~/shared/types/serp-rankings";

const tracked = (
  id: string,
  keyword: string,
  device: "desktop" | "mobile",
  active: boolean,
) => ({ id, keyword, device, active });

describe("matching a keyword across both sources", () => {
  it("prefers the active, then the desktop tracking", () => {
    const rows = [
      tracked("paused-desktop", "serp tool", "desktop", false),
      tracked("mobile", "SERP  Tool", "mobile", true),
      tracked("desktop", "serp tool", "desktop", true),
      tracked("other", "serp tools", "desktop", true),
    ];
    expect(findTrackedVariants(rows, "Serp Tool").map((r) => r.id)).toEqual([
      "desktop",
      "mobile",
      "paused-desktop",
    ]);
  });

  it("finds the query by its normalised text, or nothing", () => {
    const queries = [{ query: "serp  tool", id: "q1" }];
    expect(findGscQuery(queries, " SERP tool ")?.id).toBe("q1");
    expect(findGscQuery(queries, "serp tools")).toBeNull();
    expect(findGscQuery(queries, "")).toBeNull();
  });
});

const competitor = (domain: string, rank: number | null) =>
  ({
    domain,
    rank,
    label: null,
    avgPosition: null,
    placesAhead: null,
  }) satisfies KeywordCompetitor;

describe("SERP facts", () => {
  it("counts the competitors above the own result", () => {
    const rows = [
      competitor("a", 1),
      competitor("b", 9),
      competitor("c", null),
    ];
    expect(competitorsAhead(rows, 6)).toEqual({ ahead: 1, total: 3 });
    expect(competitorsAhead(rows, null)).toEqual({ ahead: 2, total: 3 });
    expect(competitorsAhead([], 6)).toBeNull();
  });

  it("lists every own URL once, www and subdomains included", () => {
    const item = (rank: number, domain: string, url: string) => ({
      rank,
      domain,
      url,
      title: url,
    });
    expect(
      ownSerpResults(
        [
          item(9, "blog.own.de", "b"),
          item(2, "www.own.de", "a"),
          item(3, "notown.de", "c"),
          item(11, "own.de", "a"),
        ],
        "own.de",
      ).map((row) => row.url),
    ).toEqual(["a", "b"]);
  });

  it("picks the best competitors of the newest day for the chart", () => {
    const point = (date: string, ranks: Array<[string, number]>) =>
      ({
        date,
        competitorRanks: ranks.map(([domain, rank]) => ({
          domain,
          rank,
          label: null,
        })),
      }) as RankHistoryPoint;
    expect(
      topHistoryCompetitors([
        point("2026-01-01", [
          ["old", 1],
          ["b", 2],
        ]),
        point("2026-01-02", [
          ["b", 8],
          ["c", 3],
          ["d", 12],
        ]),
      ]).map((row) => row.domain),
    ).toEqual(["c", "b"]);
    expect(topHistoryCompetitors([{ date: "x" } as RankHistoryPoint])).toEqual(
      [],
    );
  });

  it("uses the block's page position for an owned feature, not the item index", () => {
    const item = {
      type: "ai_overview",
      domain: "own.de",
      rank: 2,
      blockRankAbsolute: 7,
    } as SerpFeatureItem;
    expect(
      ownedSerpFeatures({
        ownDomain: "own.de",
        featureItems: [item],
        featureOwnership: { ai_overview: "owned" },
      }),
    ).toEqual([["ai_overview", 7]]);
  });
});

describe("the key notes are matched by", () => {
  it("ignores case, spacing and the Unicode form", () => {
    expect(keywordNoteKey(" Hochzeitsfotograf  JENA ")).toBe(
      "hochzeitsfotograf jena",
    );
    expect(keywordNoteKey("Fürth")).toBe(keywordNoteKey("fürth"));
    expect(keywordNoteKey("jena")).not.toBe(keywordNoteKey("jéna"));
  });
});
