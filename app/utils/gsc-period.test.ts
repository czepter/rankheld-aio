import { describe, expect, it } from "vitest";

import {
  activeGscPeriod,
  gscPeriodRange,
  periodText,
  stampText,
} from "./gsc-period";

const today = new Date("2026-12-09T12:00:00Z");

describe("gscPeriodRange", () => {
  it("counts days including today", () => {
    expect(gscPeriodRange("7d", today)).toEqual({
      startDate: "2026-12-03",
      endDate: "2026-12-09",
    });
    expect(gscPeriodRange("28d", today)).toEqual({
      startDate: "2026-11-12",
      endDate: "2026-12-09",
    });
  });

  it("is recognised again, and a custom range is none of them", () => {
    expect(activeGscPeriod(gscPeriodRange("3m", today), today)).toBe("3m");
    expect(
      activeGscPeriod(
        { startDate: "2026-01-01", endDate: "2026-01-31" },
        today,
      ),
    ).toBe("");
  });
});

describe("period texts", () => {
  it("names the year once inside a year and on both ends across two", () => {
    expect(
      periodText({ startDate: "2026-11-12", endDate: "2026-12-09" }, "de"),
    ).toBe("12. Nov. – 9. Dez. 2026");
    expect(
      periodText({ startDate: "2026-12-20", endDate: "2027-01-16" }, "de"),
    ).toBe("20. Dez. 2026 – 16. Jan. 2027");
  });

  it("prints a timestamp in German time", () => {
    expect(stampText("2026-12-10T05:52:00Z", "de")).toBe("10. Dez., 06:52");
  });
});
