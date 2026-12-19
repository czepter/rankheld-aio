import { describe, expect, it } from "vitest";

import type { PageLighthouseView } from "~~/shared/utils/lighthouse";
import {
  renderPageComponent,
  textOf,
  viewer,
} from "../../test/render-page-component";

const view = (
  device: "mobile" | "desktop",
  over: Partial<PageLighthouseView> = {},
): PageLighthouseView => ({
  device,
  page: { cuid: "p1", url: "https://beispiel-studio.de/" },
  measuredPage: { cuid: "p1", url: "https://beispiel-studio.de/" },
  measured: true,
  capturedAt: "2026-12-11T01:41:00.000Z",
  lighthouseVersion: "12.6.1",
  runDurationMs: 38_000,
  scores: {
    performance: device === "mobile" ? 62 : 91,
    accessibility: 95,
    bestPractices: 100,
    seo: 40,
  },
  metrics: {
    lcp: 3.9,
    cls: 0.02,
    tbt: 441,
    fcp: 1.8,
    speedIndex: 4200,
    tti: 5100,
    ttfb: 210,
  },
  ratings: { lcp: "needs-improvement", cls: "good" },
  failedAudits: [
    {
      category: "performance",
      audits: [
        {
          id: "unused-javascript",
          category: "performance",
          title: "Reduce unused JavaScript",
          description: "Remove it. [Learn more](https://example.com).",
          score: 0,
          displayValue: "Potential savings of 412 KiB",
          savingsMs: device === "mobile" ? 1200 : null,
          savingsBytes: 412 * 1024,
          metricSavings: null,
        },
      ],
    },
  ],
  error: null,
  history: [
    {
      at: "2026-12-11T01:41:00.000Z",
      performanceScore: 62,
      lcp: 3.9,
      errorMessage: null,
      runDurationMs: 38_000,
    },
  ],
  serviceConfigured: true,
  ...over,
});

const unmeasured = (
  device: "mobile" | "desktop",
  over: Partial<PageLighthouseView> = {},
) =>
  view(device, {
    measured: false,
    capturedAt: null,
    scores: null,
    metrics: null,
    ratings: {},
    failedAudits: null,
    history: [],
    ...over,
  });

const render = async (
  mobile: PageLighthouseView | null,
  desktop: PageLighthouseView | null,
  status: "loading" | "failed" | "ready" = "ready",
) =>
  textOf(
    await renderPageComponent("app/components/app/PageDetailPerformance.vue", {
      lighthouse: { mobile, desktop },
      status,
      exportUrl: "/export",
    }),
  );

describe("PageDetailPerformance", () => {
  it("shows both devices, the history and the findings", async () => {
    const text = await render(view("mobile"), view("desktop"));
    expect(text).toContain("62 Verbessern 91 Gut");
    expect(text).toContain("3,9 s Verbessern");
    expect(text).toContain("62 · LCP 3,9 s");
    expect(text).toContain("Reduce unused JavaScript");
    expect(text).toContain("ca. 1,2 s ca. 412 KB");
    expect(text).toContain("– bestanden");
  });

  it("says that desktop was not measured yet", async () => {
    const text = await render(view("mobile"), unmeasured("desktop"));
    expect(text).toContain("Noch nicht für Desktop gemessen.");
    expect(text).toContain("nicht verfügbar");
  });

  it("keeps the last measurement when a run fails", async () => {
    const at = "2026-12-12T01:44:00.000Z";
    const text = await render(
      view("mobile", {
        error: { message: "Navigation timeout", at },
        history: [
          {
            at,
            performanceScore: null,
            lcp: null,
            errorMessage: "Navigation timeout",
            runDurationMs: 150_000,
          },
        ],
      }),
      view("desktop"),
    );
    expect(text).toContain(
      "Mobil, 12.12., 02:44: Zeitüberschreitung nach 150 s. Gezeigt wird die Messung vom 11.12.",
    );
  });

  it("tells missing findings apart from none", async () => {
    const lost = await render(
      view("mobile", { failedAudits: null }),
      view("desktop", { failedAudits: null }),
    );
    expect(lost).toContain("Befunde nicht verfügbar");
    const none = await render(
      view("mobile", { failedAudits: [] }),
      view("desktop", { failedAudits: [] }),
    );
    expect(none).toContain("Keine Befunde.");
  });

  it("names the canonical page that was measured", async () => {
    const measuredPage = { cuid: "p2", url: "https://beispiel-studio.de/a" };
    const text = await render(
      view("mobile", { measuredPage }),
      view("desktop", { measuredPage }),
    );
    expect(text).toContain("Gemessen wurde die Canonical-Seite");
  });

  it("has a text for loading, never measured and no service", async () => {
    expect(await render(null, null, "loading")).toContain("Lädt …");
    expect(await render(unmeasured("mobile"), unmeasured("desktop"))).toContain(
      "Diese Seite wurde noch nicht gemessen.",
    );
    expect(
      await render(
        unmeasured("mobile", { serviceConfigured: false }),
        unmeasured("desktop", { serviceConfigured: false }),
      ),
    ).toContain("Messdienst nicht eingerichtet");
  });

  it("sends only admins to the setup of the measuring service", async () => {
    const off = () =>
      [
        unmeasured("mobile", { serviceConfigured: false }),
        unmeasured("desktop", { serviceConfigured: false }),
      ] as const;
    for (const path of [
      "app/components/app/PageDetailPerformance.vue",
      "app/components/app/PageDetailPerformanceSummary.vue",
    ]) {
      const [mobile, desktop] = off();
      const props = {
        lighthouse: { mobile, desktop },
        status: "ready",
        exportUrl: "/export",
      };
      expect(await renderPageComponent(path, props)).not.toContain(
        "Einrichtung ansehen",
      );
      viewer.isAdmin = true;
      const html = await renderPageComponent(path, props);
      viewer.isAdmin = false;
      expect(html).toContain('href="/admin/settings"');
      expect(textOf(html)).toContain("Einrichtung ansehen");
      expect(textOf(html)).not.toContain("Mehr dazu");
    }
  });
});
