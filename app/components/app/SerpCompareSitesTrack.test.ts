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
      '<span v-else class="size-5 shrink-0" aria-hidden="true" />',
    );
  });
});
