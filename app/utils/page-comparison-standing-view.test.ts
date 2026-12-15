import { describe, expect, it } from "vitest";

import type { PageComparisonDto } from "../../shared/types/page-comparison";
import { signalsOf } from "../../shared/utils/__helpers__/page-comparison";
import {
  BAD_CLASS,
  BEST_CLASS,
  cellTone,
  toneClass,
  valueTone,
} from "./page-comparison-standing-view";

const withWords = (counts: (number | null)[]) =>
  counts.map((count) => ({
    slot: 0,
    signals:
      count === null ? null : signalsOf({ content: { mainWordCount: count } }),
    lighthouse: null,
    serp: null,
    score: null,
    backlinks: null,
  }));

const cmp = (
  pages: unknown[],
  best: Record<string, number[]>,
  standings: Record<string, string>,
) =>
  ({
    pages,
    derived: { best, standings },
  }) as unknown as Pick<PageComparisonDto, "pages" | "derived">;

describe("cellTone", () => {
  const pages = withWords([420, 1840, 1260]);
  const full = cmp(pages, { mainWordCount: [1] }, { mainWordCount: "behind_both" });

  it("bolds the best and reddens the own cell behind both", () => {
    expect(cellTone({ cmp: full, key: "mainWordCount", slot: 1 })).toEqual({
      best: true,
      bad: false,
    });
    expect(cellTone({ cmp: full, key: "mainWordCount", slot: 0 })).toEqual({
      best: false,
      bad: true,
    });
    /* a rival is never red */
    expect(cellTone({ cmp: full, key: "mainWordCount", slot: 2 }).bad).toBe(
      false,
    );
  });

  it("gives no best when every page is best", () => {
    const tied = cmp(
      withWords([5, 5, 5]),
      { mainWordCount: [0, 1, 2] },
      { mainWordCount: "level" },
    );
    expect(cellTone({ cmp: tied, key: "mainWordCount", slot: 0 }).best).toBe(
      false,
    );
  });

  it("counts only pages that have a value", () => {
    const oneUnread = cmp(
      withWords([5, null, 5]),
      { mainWordCount: [0, 2] },
      { mainWordCount: "level" },
    );
    expect(
      cellTone({ cmp: oneUnread, key: "mainWordCount", slot: 0 }).best,
    ).toBe(false);
  });

  it("follows the per-row table: best only, bad only, none", () => {
    const view = cmp(
      pages,
      { titleMatch: [1], hasMetaDescription: [1], urlMatch: [1] },
      {
        titleMatch: "behind_both",
        hasMetaDescription: "behind_both",
        urlMatch: "behind_both",
      },
    );
    expect(cellTone({ cmp: view, key: "titleMatch", slot: 0 }).bad).toBe(false);
    expect(cellTone({ cmp: view, key: "hasMetaDescription", slot: 1 }).best).toBe(
      false,
    );
    expect(cellTone({ cmp: view, key: "hasMetaDescription", slot: 0 }).bad).toBe(
      true,
    );
    expect(cellTone({ cmp: view, key: "urlMatch", slot: 1 })).toEqual({
      best: false,
      bad: false,
    });
    expect(cellTone({ cmp: view, key: "unknownRow", slot: 0 }).bad).toBe(false);
  });

  it("computes backlink rows locally", () => {
    const backlinks = (n: number) => ({
      found: true,
      referringDomains: n,
      backlinks: n * 10,
    });
    const view = cmp(
      [31, 2410, 900].map((n) => ({
        signals: null,
        lighthouse: null,
        serp: null,
        score: null,
        backlinks: backlinks(n),
      })),
      {},
      {},
    );
    expect(cellTone({ cmp: view, key: "referringDomains", slot: 0 }).bad).toBe(
      true,
    );
    expect(cellTone({ cmp: view, key: "referringDomains", slot: 1 }).best).toBe(
      true,
    );
  });
});

describe("valueTone", () => {
  it("has no best when all values are equal", () => {
    expect(valueTone([3, 3, 3], 1).best).toBe(false);
  });
  it("ignores a page without a value", () => {
    expect(valueTone([null, 5, 2], 1)).toEqual({ best: true, bad: false });
    expect(valueTone([null, 5, 2], 0)).toEqual({ best: false, bad: false });
  });
  it("is red only when the own value is below every rival", () => {
    expect(valueTone([2, 5, 1], 0).bad).toBe(false);
    expect(valueTone([1, 5, 2], 0).bad).toBe(true);
  });
});

describe("toneClass", () => {
  it("maps tones to classes", () => {
    expect(toneClass({ best: true, bad: false })).toBe(BEST_CLASS);
    expect(toneClass({ best: false, bad: true })).toBe(BAD_CLASS);
    expect(toneClass({ best: false, bad: false })).toBe("");
    expect(BAD_CLASS).toBe("text-red");
  });
});
