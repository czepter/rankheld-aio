import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const componentPath = resolve(import.meta.dirname, "KeywordFilterBar.vue");
const source = () => readFileSync(componentPath, "utf8");

describe("KeywordFilterBar", () => {
  it("keeps status as a permanently visible segmented control", () => {
    // statusFilter defaults to "active", so the page filters on first load.
    // Hiding that control turns a silent default into "my keywords are gone".
    expect(source()).toContain("statusOptions");
    expect(source()).toContain("update:status");
    expect(source()).not.toContain("PopoverTrigger>Status");
  });

  it("moves group and frequency into a popover", () => {
    const text = source();
    expect(text).toContain("PopoverContent");
    expect(text).toContain("update:group");
    expect(text).not.toContain("update:device");
    expect(text).toContain("update:frequency");
  });

  it("badges the popover trigger with the number of active filters", () => {
    expect(source()).toContain("activeFilterCount");
  });

  it("renders a removable chip per active popover filter", () => {
    expect(source()).toContain("filterBar.chipGroup");
    expect(source()).not.toContain("chipDevice");
    expect(source()).toContain("filterBar.chipFrequency");
    expect(source()).toContain("filterBar.removeFilter");
  });

  it("does not render a chip for status", () => {
    // Status already has a permanently visible control; a chip would be a
    // second representation of the same state.
    expect(source()).not.toContain("chipStatus");
  });

  it("surfaces the filtered count and the measurement age", () => {
    expect(source()).toContain("filterBar.countOfTotal");
    expect(source()).toContain("filterBar.lastMeasured");
  });

  it("names the day by calendar and the page language, not by hours", () => {
    const text = source();
    expect(text).toContain("relativeDayLabel");
    // A fixed German formatter printed "gestern" on the English page, and
    // rounding elapsed hours called 17 hours ago "yesterday".
    expect(text).not.toContain("RelativeTimeFormat");
    expect(text).not.toContain("de-DE");
    expect(text).not.toContain("86_400_000");
  });

  it("computes the day label in the browser only, so hydration agrees", () => {
    // The server runs in UTC and cannot know the reader's midnight.
    expect(source()).toMatch(/onMounted\(/);
    expect(source()).toContain("resolvedOptions().timeZone");
  });

  it("offers a reset for all popover filters at once", () => {
    expect(source()).toContain("filterBar.resetAll");
    // Quote-agnostic: prettier swaps the inner and outer quotes of a Vue
    // attribute binding depending on what else is in the file, so pinning one
    // spelling makes this test a formatting tripwire rather than a behaviour
    // check.
    expect(source()).toMatch(/emit\(\s*["']reset["']\s*\)/);
  });
});
