/* RANKH-123 / RANKH-137: text in SERP tracking, the share pages and the
   measures page keeps 4.5:1 in light and dark. fg-3 (#8a8a84 / #85857f) and a
   faded muted-foreground fall below that on a card and on the shell (#ededea);
   fg-2 and muted-foreground reach at least 5.1:1 there. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { DELTA_TONE_CLASS } from "../../../shared/utils/rh-delta";

const FILES = [
  "app/components/app/KeywordRankCell.vue",
  "app/components/app/KeywordSerpFeatureCell.vue",
  "app/components/app/RankingPageCell.vue",
  "app/components/app/KeywordCompetitorCell.vue",
  "app/components/app/CompetitorMatrix.vue",
  "app/components/app/SerpResultRow.vue",
  "app/components/app/SerpSnapshotList.vue",
  "app/components/app/KeywordDetailBlocks.vue",
  "app/components/app/MeasureList.vue",
  "app/components/app/MeasureDone.vue",
  "app/components/app/MeasurePanel.vue",
  "app/components/app/FilterSelect.vue",
  "app/components/rh/RhFacts.vue",
  "app/components/share/ShareKeywordView.vue",
  "app/components/share/ShareOverviewView.vue",
];

describe("text contrast", () => {
  it.each(FILES)("%s draws no text in fg-3 or faded grey", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).not.toMatch(/\btext-fg-3\b/);
    expect(source).not.toMatch(/\btext-muted-foreground\/\d+/);
  });

  it("draws an unchanged value in fg-2", () => {
    expect(DELTA_TONE_CLASS.neutral).toBe("text-fg-2");
  });

  it("draws the sidebar's counts and headings on the shell in fg-2", () => {
    const sidebar = readFileSync("app/components/app/AppSidebar.vue", "utf8");
    /* Only icons, which need 3:1, stay in fg-3. */
    for (const line of sidebar.split("\n")) {
      if (line.includes("text-fg-3")) expect(line).toMatch(/size-\d/);
    }
  });
});
