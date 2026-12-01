import { describe, expect, it } from "vitest";
import { pageGroupsContaining } from "./page-group-membership";

const groups = [
  {
    name: "Blog",
    rules: [],
    ruleTree: [
      {
        id: "1",
        field: "url" as const,
        mode: "contains" as const,
        term: "/Blog/",
      },
    ],
  },
  {
    name: "Ohne Preise",
    ruleTree: [],
    rules: [
      {
        id: "2",
        field: "title" as const,
        mode: "contains" as const,
        term: "preis",
        not: true,
      },
    ],
  },
];

describe("page group membership", () => {
  it("evaluates the rule tree, or the flat rules without one", () => {
    expect(
      pageGroupsContaining(groups, {
        id: "p",
        url: "https://a.de/blog/x",
        title: "Preise",
      }).map((group) => group.name),
    ).toEqual(["Blog"]);
    expect(
      pageGroupsContaining(groups, {
        id: "q",
        url: "https://a.de/x",
        title: "Start",
      }).map((group) => group.name),
    ).toEqual(["Ohne Preise"]);
  });
});
