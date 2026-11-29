import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const projectPerformancePagePaths = [
  resolve(import.meta.dirname, "project/[project]/index.vue"),
  resolve(import.meta.dirname, "project/[project]/search-console/queries.vue"),
  resolve(import.meta.dirname, "project/[project]/onpage/pages/index.vue"),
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

  it("loads available GSC data start dates for annotation calendar bounds", () => {
    const chart = readFileSync(
      resolve(import.meta.dirname, "../components/app/PrototypeTrendChart.vue"),
      "utf8",
    );

    expect(chart).toContain("dataStartDate?: unknown");
    expect(chart).toContain("annotationDataStartDate.value");
  });

  it("opens the annotation detail modal from saved chart markers", () => {
    const chart = readFileSync(
      resolve(import.meta.dirname, "../components/app/PrototypeTrendChart.vue"),
      "utf8",
    );

    expect(chart).toContain("AppAnnotationDetailModal");
    expect(chart).toContain("openAnnotationMarkerModal");
    expect(chart).toContain(
      '@click.stop="openAnnotationMarkerModal(annotation)"',
    );
    expect(chart).toContain("selectedAnnotationDetailId");
  });

  it("persists the performance chart scale through user properties", () => {
    const board = readFileSync(
      resolve(
        import.meta.dirname,
        "project/[project]/search-console/index.vue",
      ),
      "utf8",
    );
    const preferences = readFileSync(
      resolve(
        import.meta.dirname,
        "../composables/useChartMetricPreferences.ts",
      ),
      "utf8",
    );
    const chart = readFileSync(
      resolve(import.meta.dirname, "../components/app/PrototypeTrendChart.vue"),
      "utf8",
    );

    expect(board).toContain(
      "chartScale: PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY",
    );
    expect(board).toContain(':model-value="chartScale"');
    expect(board).toContain('@update:model-value="setChartScale"');
    expect(preferences).toContain("await persist(keys.chartScale, scale)");
    expect(chart).toContain("modelValue?: PerformanceChartScale");
    expect(chart).toContain("update:modelValue");
    expect(chart).toContain("handleChartScaleUpdate");
  });

  it("rolls back optimistic chart annotations when persistence fails", () => {
    const chart = readFileSync(
      resolve(import.meta.dirname, "../components/app/PrototypeTrendChart.vue"),
      "utf8",
    );

    expect(chart).toContain("const previousAnnotations = annotations.value");
    expect(chart).toContain("annotations.value = previousAnnotations");
    expect(chart).toContain(
      'annotationCreateError.value = "Notiz konnte nicht gespeichert werden."',
    );
  });
});
