import { describe, expect, it } from "vitest";

import de from "../locales/de";
import en from "../locales/en";

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(
    ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key),
  );
}

describe("competitors locale keys", () => {
  it("keeps de and en in step", () => {
    expect(flatten(de.serp.competitors).sort()).toEqual(
      flatten(en.serp.competitors).sort(),
    );
  });

  it("no longer carries the removed suggestion-table keys", () => {
    const keys = flatten(de.serp.competitors);
    expect(keys).not.toContain("suggestionsTitle");
    expect(keys).not.toContain("suggestionsEmpty");
    expect(keys).not.toContain("suggestionsEmptyTitle");
    expect(keys).not.toContain("occurrenceCount");
    expect(keys).not.toContain("baselineLabel");
  });
});

describe("competitor detail locale keys", () => {
  it("keeps de and en in step under serp.competitors.detail", () => {
    expect(flatten(de.serp.competitors.detail).sort()).toEqual(
      flatten(en.serp.competitors.detail).sort(),
    );
  });
});
