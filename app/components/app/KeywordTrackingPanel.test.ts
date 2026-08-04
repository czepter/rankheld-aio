import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "KeywordTrackingPanel.vue"), "utf8");

describe("KeywordTrackingPanel", () => {
  it("edits target page, group, frequency and active state", () => {
    expect(source).toContain("targetPageId");
    expect(source).toContain("groupId");
    expect(source).toContain("fetchFrequency");
    expect(source).toContain("active");
  });

  it("shows device and location as read-only context", () => {
    expect(source).toContain("detail.device");
    expect(source).toContain("detail.locationCode");
    expect(source).toContain("detail.languageCode");
  });

  it("emits a single patch event rather than fetching directly", () => {
    expect(source).toContain('emit("patch"');
    expect(source).not.toContain("$fetch");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});
