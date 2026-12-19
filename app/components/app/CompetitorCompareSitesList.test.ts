import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as detailFormat from "~~/shared/utils/detail-format";
import { loadSfc, renderToString, vue } from "../../test/load-sfc";

const source = readFileSync(
  resolve(import.meta.dirname, "CompetitorCompareSitesList.vue"),
  "utf8",
);

describe("CompetitorCompareSitesList", () => {
  it("tells no measurement apart from never in the block", () => {
    expect(source).toContain('v-if="measuredDays === 0"');
    expect(source).toContain(
      "serp.competitors.detail.compareSites.noMeasurements",
    );
    expect(source).toContain('v-else-if="keywords.length === 0"');
    expect(source).toContain("serp.competitors.detail.compareSites.empty");
  });

  it("links each keyword to its ranking page", () => {
    expect(source).toContain("<NuxtLink");
    expect(source).toContain("localePath(");
    expect(source).toContain("/serp-tracking/rankings/${cuid}");
  });

  it("scrolls sideways and wraps long keywords instead of clipping them", () => {
    expect(source).toContain("overflow-x-auto");
    expect(source).toContain("break-words");
    expect(source).not.toContain("truncate");
  });

  it("shows a dash for an unknown position", () => {
    expect(source).toContain('entry.position ?? "—"');
  });

  it("uses i18n for all copy", () => {
    expect(source).toMatch(/\$t\(|t\(/);
  });

  it("never hardcodes German copy", () => {
    expect(source).not.toMatch(/[äöüßÄÖÜ]/);
  });

  it("prints the last-seen day like the app's other dates", async () => {
    const List = await loadSfc(
      "app/components/app/CompetitorCompareSitesList.vue",
      {
        modules: { "~~/shared/utils/detail-format": detailFormat },
        globals: { useLocalePath: () => (path: string) => path },
        render: true,
      },
    );
    const app = vue.createSSRApp(List, {
      keywords: [
        {
          cuid: "k",
          keyword: "hochzeitsfotograf jena",
          position: 1,
          lastSeenDate: "2026-12-01",
          compareSitesDays: 2,
          measuredDays: 3,
        },
      ],
      measuredDays: 3,
      projectId: "p",
    });
    app.config.globalProperties.$t = ((key: string) => key) as never;
    app.component("NuxtLink", {
      setup:
        (_props: object, { slots }: { slots: { default?: () => unknown } }) =>
        () =>
          vue.h("a", slots.default?.() as never),
    });
    const html = await renderToString(app);

    expect(html).toContain("01.12.2026");
    expect(html).not.toContain("2026-12-01");
  });
});
