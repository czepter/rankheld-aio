import { describe, expect, it } from "vitest";
import {
  formatDateTime,
  formatIsoDay,
  formatPercentValue,
  formatRankChange,
  formatTimestampDay,
  timestampIsoDay,
  urlPath,
} from "../detail-format";
import { englishT, germanT } from "../../../app/test/locale-t";

describe("detail formatting", () => {
  it("prints a calendar day without shifting it", () => {
    expect(formatIsoDay("2026-11-29")).toBe("29.11.2026");
    expect(formatIsoDay("not a day")).toBe("not a day");
  });

  it("pins timestamps to one zone, so server and browser agree", () => {
    expect(formatDateTime("2026-11-29T04:14:00.000Z")).toBe(
      "29.11.2026, 05:14",
    );
    expect(formatTimestampDay("2026-11-28T23:30:00.000Z")).toBe("29.11.2026");
  });

  it("gives a date field the day the page prints", () => {
    expect(timestampIsoDay("2026-11-28T23:30:00.000Z")).toBe("2026-11-29");
    expect(timestampIsoDay("2026-07-01T12:00:00.000Z")).toBe("2026-07-01");
  });

  it("keeps percentages below one", () => {
    expect(formatPercentValue(0.35)).toBe("0,35 %");
  });

  it("reads an improvement-signed rank change without inverting it twice", () => {
    expect(formatRankChange(germanT, 8)).toBe("8 besser");
    expect(formatRankChange(germanT, -4)).toBe("4 schlechter");
    expect(formatRankChange(germanT, 0)).toBe("±0");
    expect(formatRankChange(germanT, null)).toBeNull();
    expect(formatRankChange(englishT, 8)).toBe("8 better");
  });

  it("shortens a URL to its path", () => {
    expect(urlPath("https://example.com/a/b?c=1")).toBe("/a/b?c=1");
    expect(urlPath("/already/a/path")).toBe("/already/a/path");
  });
});
