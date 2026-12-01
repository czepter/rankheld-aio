import { describe, expect, it } from "vitest";

import { dataFreshnessPill } from "./data-freshness-pill";

describe("dataFreshnessPill", () => {
  it("formats the newest data day per locale", () => {
    expect(dataFreshnessPill("2026-11-27", "2026-11-29", "de")?.date).toBe(
      "27.11.",
    );
    expect(dataFreshnessPill("2026-11-27", "2026-11-29", "en")?.date).toBe(
      "Nov 27",
    );
    expect(dataFreshnessPill("2026-03-05", "2026-03-06", "de")?.date).toBe(
      "05.03.",
    );
  });

  it("is fresh up to four days behind today and stale beyond", () => {
    expect(dataFreshnessPill("2026-11-25", "2026-11-29", "de")?.fresh).toBe(
      true,
    );
    expect(dataFreshnessPill("2026-11-24", "2026-11-29", "de")?.fresh).toBe(
      false,
    );
  });

  it("shows nothing without a data day", () => {
    expect(dataFreshnessPill(null, "2026-11-29", "de")).toBeNull();
  });
});
