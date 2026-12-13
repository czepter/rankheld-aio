import { describe, expect, it } from "vitest";

import {
  formatFigure,
  monthBars,
  noFilters,
  pageNumbers,
  paginate,
  seedTerms,
  toExportFilter,
} from "./research-keywords";

describe("research keyword helpers", () => {
  it("takes one term per line or comma, each once", () => {
    expect(seedTerms("a, b\nc\n\n a ")).toEqual(["a", "b", "c"]);
  });

  it("turns the filter row into the export's filter", () => {
    expect(
      toExportFilter({ ...noFilters(), include: " preis ", volume: "10:" }),
    ).toEqual({ q: "preis", volumeMin: 10 });
    expect(toExportFilter({ ...noFilters(), difficulty: "31:60" })).toEqual({
      difficultyMin: 31,
      difficultyMax: 60,
    });
  });

  it("keeps a real zero and leaves a missing figure empty", () => {
    expect(formatFigure(0, "de")).toBe("0");
    expect(formatFigure(null, "de")).toBe("");
  });

  it("puts the latest twelve months in calendar order", () => {
    const bars = monthBars(
      [
        { year: 2026, month: 2, searchVolume: 20 },
        { year: 2025, month: 2, searchVolume: 99 },
        { year: 2025, month: 12, searchVolume: 5 },
      ],
      "de",
    );
    expect(bars).toHaveLength(12);
    expect(bars[1]!.value).toBe(20);
    expect(bars[11]!.value).toBe(5);
    expect(bars[0]!.value).toBeNull();
  });

  it("slices pages and shortens the page numbers", () => {
    expect(paginate([1, 2, 3], 9, 2)).toMatchObject({
      rows: [3],
      page: 2,
      from: 3,
      to: 3,
    });
    expect(pageNumbers(1, 11)).toEqual([1, 2, 3, null, 11]);
  });
});
