import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "KeywordTrackingPanel.vue"),
  "utf8",
);

describe("KeywordTrackingPanel", () => {
  it("edits target page, group, frequency and active state", () => {
    expect(source).toContain("targetPageId");
    expect(source).toContain("groupId");
    expect(source).toContain("fetchFrequency");
    expect(source).toContain("active");
  });

  it("edits the measure mode and explains it", () => {
    expect(source).toContain("measureMode");
    expect(source).toContain("detail.measureMode");
    expect(source).toContain("measureMode.help.");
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

  it("marks a rule-matched (not manually pinned) group instead of letting the select silently revert", () => {
    // detail.groupId is the RESOLVED group (can come from a rule match, not
    // just a manual pin — see server/services/serp/detail.ts). Picking "Ohne
    // Gruppe" only clears the manual pin; a rule-matched keyword falls right
    // back to the same group on refresh. The fix: disable that option when
    // groupIsManual is false, and annotate the matched option, reusing the
    // same key/format the old listing select used.
    expect(source).toContain("detail.groupIsManual");
    expect(source).toContain("serp.keywordsPage.groupRuleMatched");
    expect(source).toMatch(
      /:disabled="detail\.groupId !== null && !detail\.groupIsManual"/,
    );
  });
});
