import { describe, expect, it } from "vitest";

import {
  buildPageGroupDetail,
  toPageGroupRuleDtos,
  toPageGroupRuleNodeDtos,
  type PageGroupRecord,
} from "../page-groups";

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
});
