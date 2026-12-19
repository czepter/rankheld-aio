import { describe, expect, it } from "vitest";

import {
  formatUnitCount,
  formatUsd,
  formatUsdMax,
  formatUtcDay,
} from "../money";

/* Intl puts a no-break space before the sign. */
const plain = (value: string | null) => value?.replace(/\s/g, " ") ?? null;

describe("money", () => {
  it.each([
    [1.64, "1,64 $"],
    [0.1, "0,10 $"],
    [0.042, "0,042 $"],
    [0.05, "0,05 $"],
    [0.006, "0,006 $"],
    [0.0006, "0,0006 $"],
    [0, "0,00 $"],
    [1204.5, "1.204,50 $"],
  ])("writes %s the German way", (value, shown) => {
    expect(plain(formatUsd(value, "de"))).toBe(shown);
  });

  it("writes English amounts in English", () => {
    expect(formatUsd(1.64, "en")).toBe("$1.64");
  });

  it("rounds a ceiling up, never down", () => {
    expect(plain(formatUsdMax(0.1249, "de"))).toBe("0,13 $");
    expect(plain(formatUsdMax(0.12, "de"))).toBe("0,12 $");
    expect(plain(formatUsdMax(1.1, "de"))).toBe("1,10 $");
    expect(plain(formatUsdMax(0.012, "de"))).toBe("0,02 $");
    expect(plain(formatUsdMax(0.0006, "de"))).toBe("0,0006 $");
  });

  it("has nothing to write for a hidden amount", () => {
    expect(formatUsd(null, "de")).toBeNull();
    expect(formatUsdMax(undefined, "de")).toBeNull();
    expect(formatUnitCount(null, "de")).toBeNull();
  });

  it("writes counts and UTC days", () => {
    expect(formatUnitCount(1204, "de")).toBe("1.204");
    expect(formatUtcDay("2027-01-01", "de")).toBe("01.01.2027");
  });
});
