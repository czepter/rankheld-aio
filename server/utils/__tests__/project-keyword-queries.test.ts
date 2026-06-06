import { describe, expect, it } from "vitest";
import {
  buildProjectKeywordQueryMetadata,
} from "../project-keyword-queries";
import { normalizeProjectKeywordQuery } from "../../../shared/utils/keyword-query-normalize";

describe("normalizeProjectKeywordQuery", () => {
  it("normalizes whitespace and casing for stable keyword query identity", () => {
    expect(
      normalizeProjectKeywordQuery(
        "  Kreuzgewölbe   Schöngleina \n Hochzeit  ",
      ),
    ).toBe("kreuzgewölbe schöngleina hochzeit");
  });
});

describe("buildProjectKeywordQueryMetadata", () => {
  it("derives first and last seen dates plus the strongest target page from GSC rows", () => {
    const metadata = buildProjectKeywordQueryMetadata({
      queryRows: [
        {
          query: "Kreuzgewölbe Schöngleina",
          date: "2026-03-01",
        },
        {
          query: " kreuzgewölbe   schöngleina ",
          date: "2026-03-10",
        },
      ],
      queryPageRows: [
        {
          query: "Kreuzgewölbe Schöngleina",
          date: "2026-03-03",
          pageId: 10,
          pageUrl: "https://example.com/a",
          clicks: 4,
          impressions: 20,
          position: 2,
        },
        {
          query: "kreuzgewölbe schöngleina",
          date: "2026-03-09",
          pageId: 11,
          pageUrl: "https://example.com/b",
          clicks: 4,
          impressions: 50,
          position: 8,
        },
        {
          query: "kreuzgewölbe schöngleina",
          date: "2026-03-08",
          pageId: 12,
          pageUrl: "https://example.com/c",
          clicks: 3,
          impressions: 80,
          position: 1,
        },
      ],
    });

    expect(metadata).toEqual([
      {
        query: "Kreuzgewölbe Schöngleina",
        normalizedQuery: "kreuzgewölbe schöngleina",
        firstSeenDate: "2026-03-01",
        lastSeenDate: "2026-03-10",
        targetPageId: 11,
        targetPageUrl: "https://example.com/b",
      },
    ]);
  });
});
