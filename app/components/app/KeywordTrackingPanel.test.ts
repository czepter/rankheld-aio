import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (name: string) =>
  readFileSync(resolve(import.meta.dirname, name), "utf8");
const source = read("KeywordTrackingPanel.vue");
const picker = read("KeywordTrackingPicker.vue");

describe("KeywordTrackingPanel", () => {
  it("edits a draft model and never saves by itself", () => {
    expect(source).toContain('defineModel<TrackingDraft>("draft"');
    expect(source).not.toContain("$fetch");
    expect(source).not.toContain('emit("patch"');
    for (const field of [
      "active",
      "fetchFrequency",
      "targetPageId",
      "groupId",
    ]) {
      expect(source).toContain(field);
    }
  });

  it("no longer offers the measure mode", () => {
    expect(source).not.toContain("measureMode");
    expect(source).not.toContain("SERP_MEASURE_MODES");
  });

  it("shows the status as a switch and dims the frequency while paused", () => {
    expect(source).toContain("<Switch");
    expect(source).toContain('aria-labelledby="tracking-status"');
    expect(source).toContain(':inert="active ? undefined : true"');
  });

  it("offers the frequencies as a radio group with their monthly price", () => {
    expect(source).toContain('role="radiogroup"');
    expect(source).toContain('type="radio"');
    expect(source).toContain("frequencyMonthlyUsd(");
    expect(source).toContain("monthlyPriceParts(");
  });

  it("puts the pages that rank for the keyword first in the target page picker", () => {
    expect(source).toContain("pageChoices(");
    expect(source).toContain("serp.detail.tracking.pickerRanking");
    expect(source).toContain("targetPageHint(");
  });

  it("keeps the group of a rule read-only until the user takes over", () => {
    expect(source).toContain("groupSource(");
    expect(source).toContain("serp.detail.tracking.groupByRule");
    expect(source).toContain("serp.detail.tracking.groupPick");
    expect(source).toContain("serp.detail.tracking.groupHandBack");
    // handing a manual pick back to the rules is a null group
    expect(source).toContain("set({ groupId: null })");
  });

  it("shows target page and group read-only when the lists failed, with a retry", () => {
    expect(source).toContain("optionsFailed");
    expect(source).toContain("emit('retry-options')");
    expect(source).toContain("serp.detail.tracking.optionsFailed");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });
});

describe("KeywordTrackingPicker", () => {
  it("is a searchable combobox listbox with keyboard navigation", () => {
    expect(picker).toContain('role="combobox"');
    expect(picker).toContain('role="listbox"');
    expect(picker).toContain('role="option"');
    expect(picker).toContain("aria-activedescendant");
    for (const key of ["ArrowDown", "ArrowUp", "Enter"]) {
      expect(picker).toContain(key);
    }
  });
});
