import { describe, expect, it } from "vitest";
import { formatOutlookMonth, volumeOutlook } from "./volume-outlook";

/* December 2025 to November 2026. */
const history = [20, 20, 20, 10, 10, 10, 20, 10, 10, 10, 30, 10].map(
  (searchVolume, offset) => ({
    year: offset === 0 ? 2025 : 2026,
    month: offset === 0 ? 12 : offset,
    searchVolume,
  }),
);

describe("volumeOutlook", () => {
  it("follows the measured months with the same months a year later", () => {
    const { months } = volumeOutlook(history);
    expect(months).toHaveLength(24);
    expect(months[12]).toEqual({
      year: 2026,
      month: 12,
      value: 20,
      expected: true,
    });
    expect(months[23]).toEqual({
      year: 2027,
      month: 11,
      value: 10,
      expected: true,
    });
  });

  it("sums the next three months and names the strongest one", () => {
    const { nextThree, peak } = volumeOutlook(history);
    expect(nextThree).toBe(60);
    expect(peak).toMatchObject({ year: 2027, month: 10, value: 30 });
  });

  it("keeps an unmeasured month unknown instead of guessing it", () => {
    const gap = history.filter((entry) => entry.month !== 1);
    const { months, nextThree } = volumeOutlook(gap);
    expect(months.find((m) => m.expected && m.month === 1)!.value).toBeNull();
    expect(nextThree).toBeNull();
  });

  it("names no strongest month when all months are alike", () => {
    const flat = history.map((entry) => ({ ...entry, searchVolume: 10 }));
    expect(volumeOutlook(flat).peak).toBeNull();
  });

  it("is empty without history", () => {
    expect(volumeOutlook([])).toEqual({
      months: [],
      nextThree: null,
      peak: null,
    });
    expect(volumeOutlook(undefined).months).toEqual([]);
  });
});

describe("formatOutlookMonth", () => {
  it("writes the month in the page's language", () => {
    expect(formatOutlookMonth({ year: 2027, month: 10 }, "de")).toBe(
      "Okt. 2027",
    );
    expect(
      formatOutlookMonth({ year: 2027, month: 10 }, "en", { year: false }),
    ).toBe("Oct");
  });
});
