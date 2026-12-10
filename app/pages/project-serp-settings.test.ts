import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const source = readFileSync(
  fileURLToPath(
    new URL("./project/[project]/settings/serp-tracking.vue", import.meta.url),
  ),
  "utf8",
);

describe("serp-tracking settings sub-page", () => {
  it("is an auth-guarded app-layout page", () => {
    expect(source).toContain('middleware: "auth"');
    expect(source).toContain('layout: "app"');
  });

  it("fetches and saves the project's SERP location/language defaults", () => {
    expect(source).toContain("/serp-defaults");
    expect(source).toContain('method: "PATCH"');
  });

  it("reuses the shared location/language picker instead of building a new one", () => {
    expect(source).toContain("AppSerpLocationPicker");
  });

  it("lays the picker out as one row and keeps existing keywords untouched", () => {
    expect(source).toContain('layout="row"');
    expect(source).toContain("serp.settings.saveHint");
  });

  it("does not invent depth or frequency controls (those live elsewhere)", () => {
    expect(source).not.toContain("depth");
    expect(source).not.toContain("fetchFrequency");
  });

  it("uses i18n for all page copy, not hardcoded German", () => {
    expect(source).toMatch(/\$t\(|t\(/);
    expect(source).not.toContain("folgt in Kürze");
    expect(source).not.toMatch(/kosten|cost/i);
  });
});
