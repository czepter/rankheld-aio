import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const projectPerformancePagePaths = [
  resolve(import.meta.dirname, "project/[project]/index.vue"),
  resolve(import.meta.dirname, "project/[project]/queries.vue"),
  resolve(import.meta.dirname, "project/[project]/pages/index.vue"),
];

const annotationChartPagePaths = [
  resolve(import.meta.dirname, "project/[project]/index.vue"),
  resolve(import.meta.dirname, "project/[project]/groups/[groupId].vue"),
  resolve(import.meta.dirname, "project/[project]/keywords/[query].vue"),
  resolve(import.meta.dirname, "project/[project]/pages/[slug].vue"),
  resolve(import.meta.dirname, "project/[project]/pages/groups/[groupId].vue"),
];

describe("project performance page controls", () => {
  it("does not render hidden search type, device, GSC, sync, or export controls", () => {
    const source = projectPerformancePagePaths
      .map((path) => readFileSync(path, "utf8"))
      .join("\n");

    expect(source).not.toContain('label="Suchtyp"');
    expect(source).not.toContain('label="Gerät"');
    expect(source).not.toContain('label: "Geräte"');
    expect(source).not.toContain("GSC verbinden");
    expect(source).not.toContain("Syncs verwalten");
    expect(source).not.toContain("Daten exportieren");
  });

  it("uses a shadcn-vue calendar date picker for chart annotations", () => {
    const chart = readFileSync(
      resolve(import.meta.dirname, "../components/app/PrototypeTrendChart.vue"),
      "utf8",
    );

    expect(chart).toContain('<Popover v-model:open="annotationDatePickerOpen"');
    expect(chart).toContain("<Calendar");
    expect(chart).not.toContain('type="date"');
  });

  it("bounds annotation calendars by the selected filters, not available GSC dates", () => {
    for (const path of annotationChartPagePaths) {
      const source = readFileSync(path, "utf8");
      const charts = source.match(
        /<AppPrototypeTrendChart[\s\S]*?:annotation-endpoint=[\s\S]*?\/>/g,
      );

      expect(charts, path).not.toBeNull();
      for (const chart of charts ?? []) {
        expect(chart, path).toContain(':date-range="performanceDateRange"');
      }
    }
  });
});
