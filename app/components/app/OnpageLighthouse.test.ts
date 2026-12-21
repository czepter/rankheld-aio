import { describe, expect, it } from "vitest";

import type { AuditRunDto } from "../../../shared/types/audit";
import { renderPageComponent, textOf } from "../../test/render-page-component";

const averages = (performance: number) => ({
  performance,
  accessibility: 91,
  bestPractices: 78,
  seo: 92,
  lcp: 3.1,
  cls: 0.04,
  tbt: 410,
  fcp: 1,
  speedIndex: 2000,
  ttfb: 300,
  good: 4,
  measured: 9,
});

const run = {
  cuid: "r2",
  createdAt: "2026-12-18T05:00:00.000Z",
  status: "completed",
  summary: {
    lighthouse: {
      pending: 0,
      done: 18,
      failed: 2,
      averageScore: { mobile: 58, desktop: 84 },
      averages: { mobile: averages(58), desktop: averages(84) },
    },
  },
} as unknown as AuditRunDto;

const props = {
  projectId: "p",
  runs: [run],
  state: "ready",
  canMeasure: true,
  auditPath: "/project/p/onpage/audit",
};

const html = (extra: Record<string, unknown> = {}) =>
  renderPageComponent("app/components/app/OnpageLighthouse.vue", {
    ...props,
    ...extra,
  });
const render = async (extra: Record<string, unknown> = {}) =>
  textOf(await html(extra));

describe("OnpageLighthouse", () => {
  it("shows the scores without a click", async () => {
    const text = await render();
    expect(text).toContain(
      "Lighthouse Audit vom 18.12. · 9 von 10 Seiten gemessen Lauf öffnen Mobil Desktop",
    );
    expect(text).toContain("Leistung 58 Desktop 84");
    expect(text).toContain("Barrierefreiheit 91 Desktop 91");
    expect(text).toContain("Web Vitals (Labor) 4 von 9 Seiten gut");
    expect(text).not.toContain("Letzter Lauf");
    expect(await html()).toContain("/project/p/onpage/audit/r2");
  });

  it("opens Leistung with its three values", async () => {
    const text = await render({ initialTile: "performance" });
    expect(text).toContain("LCP 3,1 s CLS 0,04 TBT 410 ms");
    expect(text).toContain("Letzter Lauf Verlauf");
  });

  it("opens another category without them", async () => {
    const text = await render({ initialTile: "seo" });
    expect(text).not.toContain("LCP");
    expect(text).toContain("Letzter Lauf Verlauf");
  });

  it("names the course over the runs", async () => {
    const text = await render({
      initialTile: "performance",
      initialScope: "history",
    });
    expect(text).toContain("Leistung je Lauf");
  });

  it("offers an audit while nothing is measured", async () => {
    const text = await render({ runs: [] });
    expect(text).toContain(
      "Lighthouse Noch kein Audit mit Lighthouse. Audit mit Lighthouse starten",
    );
    expect(await html({ runs: [] })).toContain(
      "/project/p/onpage/audit?start=1",
    );
  });

  it("is gone when Lighthouse cannot run and never has", async () => {
    expect(await render({ runs: [], canMeasure: false })).toBe("");
  });

  it("says while the runs load or could not be loaded", async () => {
    expect(await render({ runs: [], state: "loading" })).toContain(
      "Lighthouse",
    );
    expect(await render({ runs: [], state: "failed" })).not.toContain(
      "Noch kein Audit",
    );
  });
});
