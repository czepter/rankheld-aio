import { describe, expect, it } from "vitest";

import {
  comparisonRange,
  segmentTotals,
  splitRows,
  weekPlotDay,
} from "./brand-split";
import { germanT } from "../test/locale-t";

const day = (date: string, clicks: number, position: number | null) => ({
  date,
  brand: { clicks, impressions: clicks * 5, position },
  nonBrand: { clicks: clicks * 3, impressions: clicks * 100, position },
});

describe("comparisonRange", () => {
  it("takes the window of the same length before", () => {
    expect(
      comparisonRange(
        { startDate: "2026-11-12", endDate: "2026-12-09" },
        "previous",
      ),
    ).toEqual({ startDate: "2026-10-15", endDate: "2026-11-11" });
  });

  it("takes the same days a year before, also across a leap day", () => {
    expect(
      comparisonRange(
        { startDate: "2028-02-01", endDate: "2028-02-29" },
        "year",
      ),
    ).toEqual({ startDate: "2027-02-01", endDate: "2027-02-28" });
  });
});

describe("brand split table", () => {
  it("weights the position by impressions", () => {
    expect(
      segmentTotals(
        [day("2026-12-01", 10, 2), day("2026-12-02", 30, 4)],
        "brand",
      ),
    ).toEqual({ clicks: 40, impressions: 200, ctr: 20, position: 3.5 });
  });

  it("shares the clicks and compares both sides", () => {
    const rows = splitRows(
      germanT,
      [day("2026-12-01", 20, 2)],
      [day("2026-11-01", 10, 3)],
    );

    expect(rows[0]).toMatchObject({
      key: "share",
      brand: { value: "25 %", change: null },
      nonBrand: { value: "75 %" },
    });
    expect(rows[1]!.brand).toEqual({
      value: "20",
      change: "+100,0 %",
      tone: "better",
    });
    expect(rows[4]!.brand).toMatchObject({
      change: "1,0 besser",
      tone: "better",
    });
  });

  it("claims no change without a comparison", () => {
    const rows = splitRows(germanT, [day("2026-12-01", 20, null)], null);

    expect(rows.every((row) => row.brand.change === null)).toBe(true);
    expect(rows[4]!.brand.value).toBe("—");
  });
});

describe("weekPlotDay", () => {
  it("puts a week on its last day", () => {
    expect(weekPlotDay("2026-12-08", "2026-12-22")).toBe("2026-12-14");
  });

  it("stops a week that runs past the window at the window's end", () => {
    expect(weekPlotDay("2026-12-21", "2026-12-22")).toBe("2026-12-22");
  });
});
