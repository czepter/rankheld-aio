import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "SerpCompareSitesTrack.vue"),
  "utf8",
);
const template = source.slice(source.indexOf("<template>"));

describe("SerpCompareSitesTrack", () => {
  it("builds its slots with the tested helper, which classifies presence", () => {
    expect(source).toContain("buildCompareSitesTrack(props.history)");
  });

  it("is not rendered without a measured day", () => {
    expect(template).toContain('v-if="slots.length > 0"');
  });

  it("has a title and a legend for the three states", () => {
    expect(source).toContain("serp.compareSites.track.title");
    expect(source).toContain("serp.compareSites.track.legendOwn");
    expect(source).toContain("serp.compareSites.track.legendWithout");
    expect(source).toContain("serp.compareSites.track.legendAbsent");
  });

  it("gives every measured cell a text alternative", () => {
    expect(source).toContain("serp.compareSites.track.dayLabel");
    expect(template).toContain(':aria-label="dayText(slot)"');
    expect(template).toContain(':title="dayText(slot)"');
    expect(source).toContain('timeZone: "UTC"');
    expect(source).toContain("locale.value");
  });

  it("spells out the selected day in a visible readout", () => {
    expect(template).toContain("{{ dayText(selected) }}");
  });

  it("is one tab stop with arrow keys and tap, hover and focus selection", () => {
    expect(template).toContain(
      ':tabindex="slot.date === selected?.date ? 0 : -1"',
    );
    expect(template).toContain(
      '@keydown.left.prevent="moveSelection(slot.date, -1)"',
    );
    expect(template).toContain(
      '@keydown.right.prevent="moveSelection(slot.date, 1)"',
    );
    for (const event of ["@click", "@mouseenter", "@focus"]) {
      expect(template).toContain(`${event}="pickedDate = slot.date"`);
    }
  });

  it("falls back to the latest day when the series changes", () => {
    expect(source).toMatch(
      /watch\(\s*\(\) => props\.history,[\s\S]*?pickedDate\.value = null/,
    );
    expect(source).toContain("measuredSlots.value.at(-1)");
  });

  it("wraps fixed-size cells and keeps gaps non-interactive", () => {
    expect(template).toContain('class="flex flex-wrap"');
    expect(template).toContain(
      '<span v-else class="size-6 shrink-0" aria-hidden="true" />',
    );
  });

  it("gives each measured cell a 24px target", () => {
    const button = template.match(/<button\b[\s\S]*?<\/button>/)?.[0];
    expect(button).toContain('class="flex size-6 shrink-0 ');
  });

  it("names the cells as one group after the track title", () => {
    expect(template).toMatch(
      /ref="cells"\s+class="flex flex-wrap"\s+role="group"\s+:aria-label="t\('serp\.compareSites\.track\.title'\)"/,
    );
  });

  it("shows first and last date as one range, not pinned to the card edges", () => {
    expect(template).toMatch(
      /\{\{ formatDate\(slots\[0\]!\.date\) \}\} – \{\{ formatDate\(slots\.at\(-1\)!\.date\) \}\}/,
    );
    const range = template.match(/<p[^>]*>\s*\{\{ formatDate\(slots\[0\]/)?.[0];
    expect(range).toBeDefined();
    expect(range).not.toContain("justify-between");
  });

  it("never fades a state mark: the dot alone tells a measured day from a gap", () => {
    const marks = source.match(/const MARK_CLASSES[\s\S]*?\n};/)?.[0];
    expect(marks).toContain(
      'absent: "size-1.5 rounded-full bg-muted-foreground"',
    );
    expect(marks).not.toMatch(/\/\d|opacity/);
    // The legend draws the same marks.
    expect(template).toContain(':class="MARK_CLASSES[entry.state]"');
  });
});
