import { describe, expect, it } from "vitest";
import {
  clickExtremes,
  groupDriversByPage,
  isEmptyDay,
  isIsoDay,
  type DayDriverRow,
} from "./day-detail-model";

const row = (
  query: string,
  pageUrl: string | null,
  clicksDelta7d: number,
  isAnonymized = false,
): DayDriverRow => ({
  query,
  pageUrl,
  pageId: null,
  clicks: 2,
  clicksDelta7d,
  impressions: 10,
  impressionsDelta7d: 1,
  ctr: 0.2,
  isAnonymized,
});

describe("day drivers", () => {
  it("accepts only real calendar days", () => {
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(isIsoDay("2026-02-30")).toBe(false);
    expect(isIsoDay("heute")).toBe(false);
  });

  it("groups by page and keeps anonymized rows apart", () => {
    const groups = groupDriversByPage([
      row("a", "u", 1),
      row("b", "u", 2),
      row("c", null, 0),
      row("d", null, 0, true),
    ]);
    expect(groups.map((g) => [g.key, g.queries.length, g.clicks])).toEqual([
      ["u", 2, 4],
      ["all-pages", 1, 2],
      ["anonymized", 1, 2],
    ]);
  });

  it("names a gain or loss only where there is one", () => {
    const { gain, loss } = clickExtremes([row("a", "u", 3), row("b", "u", 1)]);
    expect(gain?.query).toBe("a");
    expect(loss).toBeNull();
  });

  it("knows a day without any data", () => {
    expect(
      isEmptyDay({
        date: "2000-01-01",
        rows: [],
        summary: {
          clicks: 0,
          clicksDelta7d: 0,
          impressions: 0,
          impressionsDelta7d: 0,
          ctr: 0,
          position: null,
        },
      }),
    ).toBe(true);
  });
});
