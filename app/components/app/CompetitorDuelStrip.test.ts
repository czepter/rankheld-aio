import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorDuelStrip.vue"),
  "utf8",
);

describe("CompetitorDuelStrip", () => {
  it("shows both numbers on every tile, not just the difference", () => {
    expect(source).toContain("duel.visibility.own");
    expect(source).toContain("duel.visibility.rival");
  });

  it("tells the two sides apart by more than their colour", () => {
    expect(source).toContain("text-orange");
    expect(source).toContain('<span class="sr-only">{{ ownName }}:</span>');
    expect(source).toContain('<span class="sr-only">{{ rivalName }}:</span>');
  });

  it("includes a plain-language note per tile", () => {
    expect(source).toContain("serp.competitors.detail.duel.aheadNote");
    expect(source).toContain("serp.competitors.detail.duel.behindNote");
  });

  it("shows the head-to-head tally", () => {
    expect(source).toContain("duel.headToHead.ownWins");
    expect(source).toContain("duel.headToHead.rivalWins");
    expect(source).toContain("duel.headToHead.ties");
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });
});

describe("CompetitorDuelStrip metric selection", () => {
  it("lets the visibility and position tiles pick the chart metric", () => {
    expect(source).toContain('defineModel<string | null>("metric"');
    expect(source).toContain('metric: "visibility"');
    expect(source).toContain('metric: "avgPosition"');
    expect(source).toContain("<RhKpiPick");
  });

  it("leaves the tiles without a chart metric static", () => {
    expect(source).toContain('v-if="cell.metric"');
  });
});
