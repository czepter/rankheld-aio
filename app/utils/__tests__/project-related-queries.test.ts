import { describe, expect, it } from "vitest";
import {
  getRelatedProjectQueries,
  type RelatedProjectQueryRow,
} from "../project-related-queries";

const queryRow = (
  overrides: Partial<RelatedProjectQueryRow> & {
    id: string;
    query: string;
  },
): RelatedProjectQueryRow => ({
  id: overrides.id,
  query: overrides.query,
  targetPage: overrides.targetPage ?? null,
  clicks: overrides.clicks ?? 0,
  impressions: overrides.impressions ?? 0,
  position: overrides.position ?? 0,
});

describe("getRelatedProjectQueries", () => {
  it("prefers queries for the same target page and excludes the current query", () => {
    const current = queryRow({
      id: "current",
      query: "hochzeitsfotografie jena",
      targetPage: {
        id: "page-a",
        url: "https://example.com/hochzeitsfotograf-jena/",
      },
      impressions: 50,
      position: 17.4,
    });

    const related = getRelatedProjectQueries(current, [
      current,
      queryRow({
        id: "same-page",
        query: "hochzeitsfotograf jena",
        targetPage: {
          id: "page-a",
          url: "https://example.com/hochzeitsfotograf-jena/",
        },
        impressions: 12,
        position: 8,
      }),
      queryRow({
        id: "lexical-only",
        query: "hochzeitsfotografie erfurt",
        targetPage: {
          id: "page-b",
          url: "https://example.com/hochzeitsfotograf-erfurt/",
        },
        impressions: 80,
        position: 6,
      }),
      queryRow({
        id: "unrelated",
        query: "familienfotos weimar",
        targetPage: {
          id: "page-c",
          url: "https://example.com/familienfotos-weimar/",
        },
        impressions: 200,
        position: 2,
      }),
    ]);

    expect(related.map((row) => row.id)).toEqual([
      "same-page",
      "lexical-only",
    ]);
  });

  it("matches target pages by URL when no page id exists", () => {
    const current = queryRow({
      id: "current",
      query: "hochzeitsfotografie jena",
      targetPage: {
        id: null,
        url: "https://example.com/",
      },
    });

    const related = getRelatedProjectQueries(current, [
      queryRow({
        id: "same-url",
        query: "hochzeitsfotograf in jena",
        targetPage: {
          id: null,
          url: "https://example.com/",
        },
        impressions: 4,
      }),
    ]);

    expect(related.map((row) => row.id)).toEqual(["same-url"]);
  });

  it("respects the requested limit", () => {
    const current = queryRow({
      id: "current",
      query: "hochzeitsfotografie jena",
    });

    const related = getRelatedProjectQueries(
      current,
      [
        queryRow({ id: "a", query: "hochzeitsfotografie jena preise" }),
        queryRow({ id: "b", query: "hochzeitsfotografie jena standesamt" }),
        queryRow({ id: "c", query: "hochzeitsfotografie jena portfolio" }),
      ],
      { limit: 2 },
    );

    expect(related).toHaveLength(2);
  });
});
