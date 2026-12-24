import { describe, expect, it } from "vitest";

import { daySpan } from "../day-span";

describe("daySpan", () => {
  it("is null without a day", () => {
    expect(daySpan([])).toBeNull();
    expect(daySpan([null, null])).toBeNull();
  });

  it("is one day when all values name it", () => {
    expect(daySpan(["2026-12-24", null, "2026-12-24"])).toEqual({
      from: "2026-12-24",
      to: "2026-12-24",
    });
  });

  it("reaches from the oldest to the newest day, in any order", () => {
    expect(daySpan(["2026-12-21", "2027-01-02", "2026-11-30"])).toEqual({
      from: "2026-11-30",
      to: "2027-01-02",
    });
  });
});
