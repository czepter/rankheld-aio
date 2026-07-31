import { describe, expect, it } from "vitest";

// Moved from server/utils/__tests__/page-groups.test.ts when
// server/utils/page-groups.ts was split into the services layer. These are the
// same pure functions, relocated verbatim; the assertions are unchanged.
import {
  buildPageGroupDetail,
  toPageGroupRuleDtos,
  toPageGroupRuleNodeDtos,
} from "../page-group-presentation";
import type { PageGroupRecord } from "../page-group-metrics";

const group: PageGroupRecord = {
  id: 1,
  cuid: "group-blog",
  name: "Blog",
  rules: [
    {
      id: 10,
      cuid: "rule-tree",
      field: "url",
      mode: "expr",
      term: JSON.stringify({
        kind: "group",
        operator: "and",
        rules: [
          {
            kind: "rule",
            field: "url",
            mode: "contains",
            term: "/blog/",
            normalizedTerm: "/blog/",
          },
          {
            kind: "rule",
            field: "title",
            mode: "contains",
            term: "Archive",
            normalizedTerm: "archive",
            not: true,
          },
        ],
      }),
      normalizedTerm: "expr",
    },
  ],
};

describe("page groups", () => {
  it("converts stored rule trees into flat and structured DTOs", () => {
    expect(toPageGroupRuleDtos(group.rules)).toEqual([
      {
        id: "rule-tree-0",
        field: "url",
        mode: "contains",
        term: "/blog/",
        not: false,
      },
      {
        id: "rule-tree-1",
        field: "title",
        mode: "contains",
        term: "Archive",
        not: true,
      },
    ]);

    expect(toPageGroupRuleNodeDtos(group.rules)).toEqual([
      {
        kind: "group",
        id: "rule-tree-0",
        operator: "and",
        not: false,
        rules: [
          {
            id: "rule-tree-0-0",
            kind: "rule",
            field: "url",
            mode: "contains",
            term: "/blog/",
            not: false,
          },
          {
            id: "rule-tree-0-1",
            kind: "rule",
            field: "title",
            mode: "contains",
            term: "Archive",
            not: true,
          },
        ],
      },
    ]);
  });

  it("builds aggregate group details from canonical page rows", () => {
    const detail = buildPageGroupDetail({
      group,
      matched: [
        {
          id: "page-1",
          url: "https://example.com/blog/a/",
          title: "Guide A",
          clicks: 10,
          impressions: 100,
          ctr: 10,
          position: 2,
          change: 1,
        },
        {
          id: "page-2",
          url: "https://example.com/blog/b/",
          title: "Guide B",
          clicks: 5,
          impressions: 50,
          ctr: 10,
          position: 8,
          change: -2,
        },
      ],
      capped: false,
    });

    expect(detail).toMatchObject({
      id: "group-blog",
      name: "Blog",
      ruleCount: 2,
      matchedPageCount: 2,
      capped: false,
      clicks: 15,
      impressions: 150,
      ctr: 10,
      position: 4,
      change: -0.5,
    });
  });

  it("coerces string SQL aggregate values before summing group metrics", () => {
    const detail = buildPageGroupDetail({
      group,
      matched: [
        {
          id: "page-1",
          url: "https://example.com/blog/a/",
          title: "Guide A",
          clicks: "2" as unknown as number,
          impressions: "74" as unknown as number,
          ctr: 2.7,
          position: "6.7" as unknown as number,
          change: 0,
        },
        {
          id: "page-2",
          url: "https://example.com/blog/b/",
          title: "Guide B",
          clicks: "1" as unknown as number,
          impressions: "8" as unknown as number,
          ctr: 12.5,
          position: "7.8" as unknown as number,
          change: 0,
        },
      ],
      capped: false,
    });

    expect(detail).toMatchObject({
      clicks: 3,
      impressions: 82,
      ctr: 3.66,
      position: 6.81,
    });
  });

  it("builds detail trend, deltas, coverage, and best page", () => {
    const detail = buildPageGroupDetail({
      group,
      matched: [
        {
          id: "page-1",
          url: "https://example.com/blog/a/",
          title: "Guide A",
          clicks: 2,
          impressions: 74,
          ctr: 2.7,
          position: 6.7,
          change: 0,
        },
        {
          id: "page-2",
          url: "https://example.com/blog/b/",
          title: "Guide B",
          clicks: 1,
          impressions: 8,
          ctr: 12.5,
          position: 7.8,
          change: 0,
        },
      ],
      comparisonMatched: [
        {
          id: "page-1",
          url: "https://example.com/blog/a/",
          title: "Guide A",
          clicks: 1,
          impressions: 41,
          ctr: 2.44,
          position: 8.4,
          change: 0,
        },
      ],
      trend: [
        {
          date: "2026-04-01",
          clicks: 3,
          impressions: 82,
          position: 6.81,
        },
      ],
      capped: false,
    });

    expect(detail.trend).toEqual([
      {
        date: "2026-04-01",
        clicks: 3,
        impressions: 82,
        position: 6.81,
      },
    ]);
    expect(detail.deltas).toEqual({
      clicks: 200,
      impressions: 100,
      ctr: 1.22,
      position: -1.6,
    });
    expect(detail.coverage).toEqual({
      pageCount: 2,
      pageCountDelta: 1,
      bestPosition: 6.7,
      bestPositionDelta: -1.7,
      top3Count: 0,
      top3CountDelta: 0,
      top10Count: 2,
      top10CountDelta: 1,
    });
    expect(detail.bestPage?.id).toBe("page-1");
    expect(detail.lastDate).toBe("2026-04-01");
  });
});
