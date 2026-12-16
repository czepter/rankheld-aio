import { describe, expect, it } from "vitest";

import type { AnnotationTimelineDailyRow } from "#server/services/annotations/types";
import { shiftIsoDate } from "#server/services/annotations/window";

import { computeMeasureEffect, effectBasis } from "../effect";

const DONE = "2026-06-20";

/** The property's stored days, `from` to `to` as offsets of the done day. */
const property = (from: number, to: number, clicks = 1000) =>
  new Map(
    Array.from({ length: to - from + 1 }, (_, i) => [
      shiftIsoDate(DONE, from + i),
      clicks,
    ]),
  );

const row = (
  offset: number,
  clicks: number,
  extra: Partial<AnnotationTimelineDailyRow> = {},
): AnnotationTimelineDailyRow => ({
  target: "/seite/",
  date: shiftIsoDate(DONE, offset),
  clicks,
  impressions: 100,
  position: 8,
  ...extra,
});

/** `clicks` a day for the offsets `from..to`, the done day left out. */
const rows = (from: number, to: number, clicks: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)
    .filter((offset) => offset !== 0)
    .map((offset) => row(offset, clicks));

const compute = (
  overrides: Partial<Parameters<typeof computeMeasureEffect>[0]> = {},
) =>
  computeMeasureEffect({
    doneOn: DONE,
    basis: "pages",
    propertyClicks: property(-14, 17),
    clickRows: [],
    positionRows: [],
    ...overrides,
  });

describe("effectBasis", () => {
  it("takes the pages, then the keywords, then nothing", () => {
    expect(effectBasis({ pages: ["/a"], keywords: ["k"] })).toBe("pages");
    expect(effectBasis({ pages: [], keywords: ["k"] })).toBe("keywords");
    expect(effectBasis({ pages: [], keywords: [] })).toBeNull();
  });
});

describe("computeMeasureEffect", () => {
  it("names the day the 14 days after are complete", () => {
    expect(compute().completeFrom).toBe("2026-07-05");
  });

  it("is no-property without a property", () => {
    expect(
      compute({ propertyClicks: null, clickRows: rows(-14, 14, 5) }),
    ).toMatchObject({
      clicks: { status: "no-property", before: null, after: null },
      position: { before: null, after: null },
    });
  });

  it("is no-data when the targets have no row in the whole window", () => {
    expect(
      compute({ clickRows: [row(-40, 5), row(30, 5)] }).clicks,
    ).toMatchObject({ status: "no-data", before: null, after: null });
  });

  it("sums the targets per day and counts a stored day without a row as 0", () => {
    const clickRows = [
      ...rows(-14, 14, 10),
      /* A second target on the same days. */
      ...rows(-14, 14, 5).map((r) => ({ ...r, target: "/andere/" })),
    ].filter(
      /* The first target has no row on day -3. */
      (r) => !(r.target === "/seite/" && r.date === shiftIsoDate(DONE, -3)),
    );
    const effect = compute({ clickRows });

    expect(effect.basis).toBe("pages");
    expect(effect.clicks).toEqual({
      status: "complete",
      before: 13 * 10 + 14 * 5,
      after: 14 * 15,
      deltaPercent: Math.round(((210 - 200) / 200) * 100),
    });
  });

  it("ignores a day the property has no row for", () => {
    const stored = property(-14, 17);
    stored.delete(shiftIsoDate(DONE, 3));
    const effect = compute({
      propertyClicks: stored,
      clickRows: rows(-14, 14, 10),
    });
    /* One missing day after the done day: it can never be compared. */
    expect(effect.clicks.status).toBe("incomplete");
  });

  it("is pending while the 14 days after are not final", () => {
    const effect = compute({
      propertyClicks: property(-14, 1),
      clickRows: rows(-14, 1, 10),
      positionRows: rows(-14, 1, 10),
    });
    expect(effect.clicks).toMatchObject({
      status: "pending",
      before: null,
      after: null,
    });
    expect(effect.position).toEqual({ before: null, after: null });
  });

  it("compares as many days as are final while the window is partial", () => {
    /* Newest stored day D+8, final up to D+5. */
    const effect = compute({
      propertyClicks: property(-14, 8),
      clickRows: rows(-14, 8, 10),
      positionRows: [
        ...rows(-14, -6, 20).map((r) => ({ ...r, position: 20 })),
        ...rows(-5, -1, 20).map((r) => ({ ...r, position: 10 })),
        ...rows(1, 5, 20).map((r) => ({ ...r, position: 4 })),
        ...rows(6, 8, 20).map((r) => ({ ...r, position: 1 })),
      ],
    });

    expect(effect.clicks).toMatchObject({
      status: "partial",
      before: 50,
      after: 50,
    });
    /* Five days each side: the older and the not yet final days stay out. */
    expect(effect.position).toEqual({ before: 10, after: 4 });
  });

  it("averages the position weighted by impressions and rounds to one digit", () => {
    const effect = compute({
      clickRows: rows(-14, 14, 1),
      positionRows: [
        row(-2, 1, { impressions: 300, position: 10 }),
        row(-1, 1, { impressions: 100, position: 6 }),
        row(1, 1, { impressions: 1, position: 3 }),
        row(2, 1, { impressions: 2, position: 4 }),
        /* No impressions: no weight. */
        row(3, 1, { impressions: 0, position: 1 }),
        /* Outside the 14 days. */
        row(20, 1, { impressions: 500, position: 50 }),
      ],
    });
    expect(effect.position).toEqual({ before: 9, after: 3.7 });
  });

  it("has no position without rows", () => {
    expect(compute({ clickRows: rows(-14, 14, 1) }).position).toEqual({
      before: null,
      after: null,
    });
  });
});
