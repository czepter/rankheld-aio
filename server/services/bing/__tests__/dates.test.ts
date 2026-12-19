import { describe, expect, it } from "vitest";

import { bingLocalDay, parseBingDate, toLocalDay } from "../dates";

describe("parseBingDate", () => {
  it("reads the instant and the offset", () => {
    expect(parseBingDate("/Date(1316156400000-0700)/")).toEqual({
      instantMs: 1316156400000,
      offsetMinutes: -420,
    });
    expect(parseBingDate("/Date(1316156400000+0530)/")).toEqual({
      instantMs: 1316156400000,
      offsetMinutes: 330,
    });
  });

  it("uses offset 0 without a suffix", () => {
    expect(parseBingDate("/Date(1316156400000)/")).toEqual({
      instantMs: 1316156400000,
      offsetMinutes: 0,
    });
  });

  it("reads a negative instant", () => {
    expect(parseBingDate("/Date(-86400000)/")?.instantMs).toBe(-86400000);
  });

  it("accepts the escaped slashes of raw JSON and an ISO day", () => {
    expect(parseBingDate("\\/Date(1316156400000-0700)\\/")).not.toBeNull();
    expect(toLocalDay(parseBingDate("2026-03-07T00:00:00")!)).toBe(
      "2026-03-07",
    );
  });

  it("returns null for anything else", () => {
    for (const value of [
      "",
      "yesterday",
      "/Date(abc)/",
      "/Date(1316156400000-9999)/",
      null,
      undefined,
      42,
      {},
    ]) {
      expect(parseBingDate(value)).toBeNull();
    }
  });
});

describe("toLocalDay", () => {
  it("takes the day in the site's local time", () => {
    // 2011-09-16 07:00 UTC is 2011-09-16 00:00 at -0700.
    expect(bingLocalDay("/Date(1316156400000-0700)/")).toBe("2011-09-16");
    // The same instant seen from +0900 is still the 16th, 16:00.
    expect(bingLocalDay("/Date(1316156400000+0900)/")).toBe("2011-09-16");
  });

  it("moves across midnight with the offset", () => {
    // 2024-01-01 02:00 UTC.
    const instant = Date.UTC(2024, 0, 1, 2);
    expect(bingLocalDay(`/Date(${instant}-0700)/`)).toBe("2023-12-31");
    expect(bingLocalDay(`/Date(${instant}+0000)/`)).toBe("2024-01-01");
    expect(bingLocalDay(`/Date(${instant}+0300)/`)).toBe("2024-01-01");
  });

  it("is null for a bad value", () => {
    expect(bingLocalDay("nope")).toBeNull();
  });
});
