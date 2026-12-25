import { describe, expect, it } from "vitest";

import {
  completeDayPair,
  isCompleteTrendDay,
  lastCompleteDay,
} from "../complete-day";

const day = (date: string, unknownCount = 0) => ({ date, unknownCount });

describe("lastCompleteDay", () => {
  it("takes the newest complete day, whatever the order", () => {
    expect(
      lastCompleteDay(
        [day("2026-12-23"), day("2026-12-24", 1), day("2026-12-22")],
        isCompleteTrendDay,
      ),
    ).toEqual(day("2026-12-23"));
  });

  it("is null without a complete day", () => {
    expect(
      lastCompleteDay([day("2026-12-24", 1)], isCompleteTrendDay),
    ).toBeNull();
    expect(lastCompleteDay([], isCompleteTrendDay)).toBeNull();
  });
});

describe("completeDayPair", () => {
  it("picks the newest complete day of both windows", () => {
    expect(
      completeDayPair(
        [day("2026-12-23"), day("2026-12-24", 1)],
        [day("2026-11-20"), day("2026-11-21", 2)],
        isCompleteTrendDay,
      ),
    ).toEqual({ day: day("2026-12-23"), before: day("2026-11-20") });
  });
});
