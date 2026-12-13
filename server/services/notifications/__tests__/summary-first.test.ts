import { describe, expect, it } from "vitest";

import type { RecommendationsResponse } from "~~/shared/types/recommendations";

import { pickFirstThisWeek } from "../summary-first";

const rule = (
  key: string,
  clicksAtStake: number | null,
  section: "fix" | "tidy" = "fix",
) => ({
  key,
  section,
  source: "onpage",
  count: 3,
  clicksAtStake,
  params: {},
  path: "/x",
});

const card = (url: string, possibleClicks: number, steps: string[][]) => ({
  id: url,
  pageUrl: url,
  pageId: null,
  possibleClicks,
  basis: "reach",
  signals: {},
  steps: steps.map(([key, status]) => ({ key, status })),
});

const report = (
  rules: unknown[],
  cards: unknown[],
): Pick<RecommendationsResponse, "rules" | "cards"> =>
  ({ rules: { fix: rules, tidy: [] }, cards }) as never;

describe("pickFirstThisWeek", () => {
  it("is null when there is nothing to say", () => {
    expect(pickFirstThisWeek(report([], []), "https://x")).toBeNull();
  });

  it("names the top fix row and the first two cards with their first open step", () => {
    const result = pickFirstThisWeek(
      report(
        [rule("fix-http-errors", 40), rule("fix-audit-critical", null)],
        [
          card("/a", 12, [
            ["shorten-title", "done"],
            ["expand-content", "open"],
          ]),
          card("/b", 8, [["track-top-query", "open"]]),
          card("/c", 5, [["fix-lcp", "open"]]),
        ],
      ),
      "https://link",
    );

    expect(result).toEqual({
      fix: { key: "fix-http-errors", count: 3, clicksAtStake: 40 },
      cards: [
        { url: "/a", possibleClicks: 12, step: "expand-content" },
        { url: "/b", possibleClicks: 8, step: "track-top-query" },
      ],
      link: "https://link",
    });
  });

  it("never names a retired step as the first one", () => {
    const result = pickFirstThisWeek(
      report(
        [],
        [
          card("/a", 3, [
            ["fix-inp", "open"],
            ["expand-content", "open"],
          ]),
          card("/b", 2, [["fix-inp", "open"]]),
        ],
      ),
      "l",
    );
    expect(result?.cards.map((entry) => entry.step)).toEqual([
      "expand-content",
      null,
    ]);
  });

  it("works with cards only and with a card without an open step", () => {
    const result = pickFirstThisWeek(
      report([], [card("/a", 3, [["shorten-title", "done"]])]),
      "l",
    );
    expect(result).toEqual({
      fix: null,
      cards: [{ url: "/a", possibleClicks: 3, step: null }],
      link: "l",
    });
  });

  it("works with a fix row only", () => {
    const result = pickFirstThisWeek(
      report([rule("fix-left-top-10", null)], []),
      "l",
    );
    expect(result?.fix).toMatchObject({
      key: "fix-left-top-10",
      clicksAtStake: null,
    });
    expect(result?.cards).toEqual([]);
  });
});
