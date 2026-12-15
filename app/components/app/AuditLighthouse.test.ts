import { describe, expect, it } from "vitest";

import type {
  AuditLighthouseData,
  AuditMeasurement,
} from "../../utils/audit-lighthouse";
import { renderPageComponent, textOf } from "../../test/render-page-component";

const measurement: AuditMeasurement = {
  id: "m1",
  status: "done",
  measuredAt: "2026-12-11T01:41:00.000Z",
  lighthouseVersion: "12.6.1",
  runDurationMs: 38_000,
  errorMessage: null,
  hasPayload: true,
  scores: {
    performance: 62,
    accessibility: 95,
    bestPractices: 100,
    seo: 90,
  },
  metrics: {
    lcp: 4.1,
    cls: 0,
    tbt: 441,
    fcp: 1,
    speedIndex: 1000,
    tti: 1000,
    ttfb: 100,
  },
  ratings: {},
  failedAudits: [
    {
      category: "performance",
      audits: [
        {
          id: "unused-javascript",
          category: "performance",
          title: "Reduce unused JavaScript",
          description: "",
          score: 0,
          displayValue: null,
          savingsMs: 1200,
          savingsBytes: null,
          metricSavings: null,
        },
      ],
    },
  ],
};

const data: AuditLighthouseData = {
  enabled: true,
  summary: {
    pending: 0,
    done: 1,
    failed: 1,
    averageScore: { mobile: 62, desktop: null },
    averages: { mobile: null, desktop: null },
  },
  pages: [
    {
      auditPageId: 1,
      url: "https://beispiel-studio.de/",
      reason: "start",
      pattern: null,
      mobile: measurement,
      desktop: {
        ...measurement,
        status: "failed",
        scores: null,
        metrics: null,
        failedAudits: [],
      },
    },
  ],
  failures: [
    {
      url: "https://beispiel-studio.de/",
      device: "desktop",
      errorMessage: "timed out",
      runDurationMs: 150_000,
    },
  ],
};

const render = async (props: Record<string, unknown>) =>
  textOf(
    await renderPageComponent("app/components/app/AuditLighthouse.vue", {
      data,
      failed: false,
      exportUrl: "/export",
      busy: false,
      ...props,
    }),
  );

describe("AuditLighthouse", () => {
  it("counts the findings over the pages and lists the failures", async () => {
    const text = await render({});
    expect(text).toContain("Gemessene Seiten | 1 von 1");
    expect(text).toContain("Ø LCP mobil | 4,1 s | Ø TBT 441 ms");
    expect(text).toContain("Fehlgeschlagen | 1 | Zeitüberschreitung");
    expect(text).toContain("Reduce unused JavaScript Leistung 1 von 1");
    expect(text).toContain("ca. 1,2 s nicht verfügbar");
    expect(text).toContain(
      "Zeitüberschreitung nach 150 s. Die Messung wird nicht wiederholt, bis der nächste Audit läuft.",
    );
  });

  it("offers a new run when Lighthouse was off", async () => {
    const text = await render({ data: { ...data, enabled: false } });
    expect(text).toContain("Lighthouse war für diesen Lauf aus");
    expect(text).toContain("Audit mit Lighthouse starten");
  });

  it("has a text for loading, failed and empty", async () => {
    expect(await render({ data: null })).toContain("Lädt …");
    expect(await render({ data: null, failed: true })).not.toContain("Lädt …");
    expect(await render({ data: { ...data, pages: [] } })).toContain(
      "Noch keine Messungen.",
    );
  });
});
