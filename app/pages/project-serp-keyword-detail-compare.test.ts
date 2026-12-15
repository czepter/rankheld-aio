/* The keyword page only embeds the entry button of the comparison. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const view = readFileSync("app/components/app/KeywordDetailView.vue", "utf8");
const actions = view.slice(
  view.indexOf("<template #actions>"),
  view.indexOf("</RhDetailHeader>"),
);

describe("keyword detail page: Seiten vergleichen", () => {
  it("puts the entry button in the header actions, only for a tracked keyword", () => {
    expect(actions).toMatch(
      /<AppPageComparisonEntryButton[^>]*v-if="detail[^"]*"/,
    );
  });

  it("sits between the country filter and the tracking button", () => {
    const country = actions.indexOf("AppPrototypeSelectFilter");
    const entry = actions.indexOf("<AppPageComparisonEntryButton");
    const tracking = actions.indexOf("serp.detail.trackingButton");
    expect(country).toBeGreaterThan(-1);
    expect(entry).toBeGreaterThan(country);
    expect(tracking).toBeGreaterThan(entry);
  });

  it("passes the project and the tracked keyword id", () => {
    expect(actions).toContain(':project-id="projectId"');
    expect(actions).toContain(':tracked-id="page.trackedId.value"');
  });
});
