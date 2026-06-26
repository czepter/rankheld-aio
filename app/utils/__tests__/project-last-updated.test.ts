import { describe, expect, it } from "vitest";
import { formatProjectLastUpdatedText } from "../project-last-updated";

describe("formatProjectLastUpdatedText", () => {
  const now = new Date("2026-06-26T15:00:00.000Z");

  it("formats project sync timestamps as German relative hours", () => {
    expect(formatProjectLastUpdatedText("2026-06-26T10:00:00.000Z", now)).toBe(
      "Letzte Aktualisierung: vor 5 Stunden",
    );
  });

  it("formats singular hours correctly", () => {
    expect(formatProjectLastUpdatedText("2026-06-26T14:00:00.000Z", now)).toBe(
      "Letzte Aktualisierung: vor 1 Stunde",
    );
  });

  it("omits the label when no sync timestamp exists", () => {
    expect(formatProjectLastUpdatedText(null, now)).toBe("");
  });
});
