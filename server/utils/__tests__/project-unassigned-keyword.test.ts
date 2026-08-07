import { describe, expect, it } from "vitest";
import {
  buildUnassignedKeywordDailyRows,
  buildUnassignedKeywordPageDailyRows,
} from "../project-unassigned-keyword";
import * as serverUnassignedKeyword from "../project-unassigned-keyword";

describe("project-unassigned-keyword server utility exports", () => {
  it("does not duplicate shared unassigned keyword constants as server auto-imports", () => {
    expect("UNASSIGNED_KEYWORD_QUERY" in serverUnassignedKeyword).toBe(false);
    expect(
      "UNASSIGNED_KEYWORD_NORMALIZED_QUERY" in serverUnassignedKeyword,
    ).toBe(false);
    expect("UNASSIGNED_KEYWORD_COUNTRY_ALL" in serverUnassignedKeyword).toBe(
      false,
    );
  });
});

describe("buildUnassignedKeywordDailyRows", () => {
  it("materializes project/date anonymous query metrics from total minus assigned query rows", () => {
    expect(
      buildUnassignedKeywordDailyRows({
        projectId: 10,
        totalRows: [
          {
            projectGscPropertyId: 20,
            date: "2026-06-01",
            clicks: 47,
            impressions: 200,
          },
          {
            projectGscPropertyId: 20,
            date: "2026-06-02",
            clicks: 3,
            impressions: 10,
          },
        ],
        assignedRows: [
          {
            projectGscPropertyId: 20,
            date: "2026-06-01",
            clicks: 5,
            impressions: 80,
          },
          {
            projectGscPropertyId: 20,
            date: "2026-06-02",
            clicks: 7,
            impressions: 12,
          },
        ],
      }),
    ).toEqual([
      {
        projectId: 10,
        projectGscPropertyId: 20,
        date: "2026-06-01",
        country: "all",
        clicks: 42,
        impressions: 120,
        ctr: 0.35,
        position: null,
      },
    ]);
  });

  it("keeps country-specific rows independent from all-country rows", () => {
    expect(
      buildUnassignedKeywordDailyRows({
        projectId: 10,
        totalRows: [
          {
            projectGscPropertyId: 20,
            date: "2026-06-01",
            country: "deu",
            clicks: 9,
            impressions: 30,
          },
        ],
        assignedRows: [
          {
            projectGscPropertyId: 20,
            date: "2026-06-01",
            country: "deu",
            clicks: 4,
            impressions: 10,
          },
        ],
      }),
    ).toEqual([
      {
        projectId: 10,
        projectGscPropertyId: 20,
        date: "2026-06-01",
        country: "deu",
        clicks: 5,
        impressions: 20,
        ctr: 0.25,
        position: null,
      },
    ]);
  });
});

describe("buildUnassignedKeywordPageDailyRows", () => {
  it("materializes page/date anonymous query metrics from page totals minus page-query rows", () => {
    expect(
      buildUnassignedKeywordPageDailyRows({
        projectId: 10,
        totalRows: [
          {
            projectGscPropertyId: 20,
            date: "2026-06-01",
            pageId: 30,
            pageUrl: "https://example.com/a",
            clicks: 50,
            impressions: 240,
          },
          {
            projectGscPropertyId: 20,
            date: "2026-06-02",
            pageId: 30,
            pageUrl: "https://example.com/a",
            clicks: 2,
            impressions: 5,
          },
        ],
        assignedRows: [
          {
            projectGscPropertyId: 20,
            date: "2026-06-01",
            pageUrl: "https://example.com/a",
            clicks: 8,
            impressions: 40,
          },
          {
            projectGscPropertyId: 20,
            date: "2026-06-02",
            pageUrl: "https://example.com/a",
            clicks: 4,
            impressions: 10,
          },
        ],
      }),
    ).toEqual([
      {
        projectId: 10,
        projectGscPropertyId: 20,
        date: "2026-06-01",
        pageId: 30,
        pageUrl: "https://example.com/a",
        clicks: 42,
        impressions: 200,
        ctr: 0.21,
        position: null,
      },
    ]);
  });
});
