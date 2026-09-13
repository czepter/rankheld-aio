import { describe, expect, it } from "vitest";

import { buildCwvP75Series, p75, type CwvReading } from "./p75-series";

const run = (
  pageId: number,
  capturedAt: string,
  values: Partial<Pick<CwvReading, "lcp" | "inp" | "cls">>,
): CwvReading => ({
  pageId,
  capturedAt: new Date(capturedAt),
  lcp: values.lcp ?? null,
  inp: values.inp ?? null,
  cls: values.cls ?? null,
});

describe("p75", () => {
  it("uses nearest rank", () => {
    expect(p75([4, 1, 3, 2])).toBe(3);
    expect(p75([7])).toBe(7);
    expect(p75([])).toBeNull();
  });
});

describe("buildCwvP75Series", () => {
  it("holds a run's value until the next run, including runs before the window", () => {
    const series = buildCwvP75Series(
      [
        run(1, "2026-08-01T10:00:00Z", { lcp: 2.1, inp: 180, cls: 0.05 }),
        run(1, "2026-09-02T10:00:00Z", { lcp: 3.4, inp: 250, cls: 0.2 }),
      ],
      "2026-09-01",
      "2026-09-03",
    );

    expect(series).toEqual([
      { date: "2026-09-01", lcpP75: 2.1, inpP75: 180, clsP75: 0.05 },
      { date: "2026-09-02", lcpP75: 3.4, inpP75: 250, clsP75: 0.2 },
      { date: "2026-09-03", lcpP75: 3.4, inpP75: 250, clsP75: 0.2 },
    ]);
  });

  it("takes the p75 across each page's newest run", () => {
    const series = buildCwvP75Series(
      [
        run(1, "2026-09-01T00:00:00Z", { lcp: 1 }),
        run(2, "2026-09-01T00:00:00Z", { lcp: 2 }),
        run(3, "2026-09-01T00:00:00Z", { lcp: 3 }),
        run(4, "2026-09-01T00:00:00Z", { lcp: 9 }),
        run(4, "2026-09-01T12:00:00Z", { lcp: 4 }),
      ],
      "2026-09-01",
      "2026-09-01",
    );

    expect(series).toEqual([{ date: "2026-09-01", lcpP75: 3 }]);
  });

  it("leaves days without a reading out instead of drawing zero", () => {
    const series = buildCwvP75Series(
      [
        run(1, "2026-09-02T08:00:00Z", { cls: 0.1 }),
        run(2, "2026-09-01T08:00:00Z", {}),
      ],
      "2026-09-01",
      "2026-09-02",
    );

    expect(series).toEqual([{ date: "2026-09-02", clsP75: 0.1 }]);
  });

  it("drops a page once its newest run is stale", () => {
    const series = buildCwvP75Series(
      [run(1, "2026-06-01T08:00:00Z", { lcp: 2 })],
      "2026-08-29",
      "2026-08-31",
    );

    expect(series.map((point) => point.date)).toEqual([
      "2026-08-29",
      "2026-08-30",
    ]);
  });
});
