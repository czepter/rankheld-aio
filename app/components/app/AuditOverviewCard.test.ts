import { describe, expect, it } from "vitest";

import type { AuditRunDto } from "../../../shared/types/audit";
import type { AuditLighthouseData } from "../../utils/audit-lighthouse";
import { renderPageComponent, textOf } from "../../test/render-page-component";

const averages = (performance: number, good: number, measured: number) => ({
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
  good,
  measured,
});

const run = (
  cuid: string,
  createdAt: string,
  values: Partial<AuditRunDto["summary"] & object> = {},
  extra: Partial<AuditRunDto> = {},
): AuditRunDto => ({
  cuid,
  status: "completed",
  stopReason: "finished",
  trigger: "manual",
  options: {
    startUrl: "https://example.com/",
    maxPages: 100,
    lighthouse: "auto",
    renderJavascript: true,
    excludePaths: [],
  },
  startUrl: "https://example.com/",
  createdAt,
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
  pagesCrawled: 90,
  pagesFailed: 0,
  urlsSkippedRobots: 2,
  urlsSkippedExcluded: 0,
  urlsDropped: 0,
  frontierRemaining: 0,
  renderedPages: 0,
  isComplete: true,
  blockReason: null,
  errorMessage: null,
  prunedAt: null,
  summary: {
    pages: 90,
    pagesFailed: 0,
    byResult: {},
    byStatusClass: { "2xx": 81, "3xx": 6, "4xx": 3, "5xx": 0 },
    maxClickDepth: 5,
    renderedPages: 0,
    durationMs: 1000,
    avgResponseTimeMs: 240,
    findings: {
      total: 30,
      bySeverity: { critical: 0, warning: 2, info: 28 },
      byCheck: { "server-error": 9, "blocked-page": 6 },
    },
    lighthouse: {
      pending: 0,
      done: 9,
      failed: 1,
      averageScore: { mobile: 58, desktop: 84 },
      averages: {
        mobile: averages(58, 4, 9),
        desktop: averages(84, 8, 9),
      },
    },
    profile: {
      content: {
        thin: 12,
        missingAlt: 7,
        noindex: 3,
        missingTitle: 0,
        missingDescription: 5,
      },
      speed: {
        responseBuckets: {
          under200: 38,
          under500: 33,
          under1000: 8,
          atLeast1000: 2,
        },
        slow: 2,
        slowMs: 1000,
        avgBytes: 86_016,
      },
      structure: {
        depth: { d0: 1, d1: 14, d2: 41, d3: 26, d4: 6, d5plus: 2 },
        orphans: 4,
        inSitemap: 71,
        sitemapCompared: 90,
      },
    },
    ...values,
  },
  ...extra,
});

const latest = run("r2", "2026-12-11T05:25:00.000Z");
const before = run(
  "r1",
  "2026-12-04T05:00:00.000Z",
  {
    avgResponseTimeMs: 262,
    findings: {
      total: 33,
      bySeverity: { critical: 0, warning: 3, info: 30 },
      byCheck: {},
    },
    lighthouse: {
      pending: 0,
      done: 10,
      failed: 0,
      averageScore: { mobile: 52, desktop: 81 },
      averages: { mobile: averages(52, 3, 10), desktop: averages(81, 8, 10) },
    },
    profile: {
      ...latest.summary!.profile!,
      content: {
        thin: 14,
        missingAlt: 9,
        noindex: 3,
        missingTitle: 1,
        missingDescription: 6,
      },
    },
  },
  { pagesCrawled: 89 },
);

const measurement = (performance: number, lcp: number) => ({
  id: "m",
  status: "done" as const,
  measuredAt: null,
  lighthouseVersion: null,
  runDurationMs: null,
  errorMessage: null,
  hasPayload: false,
  scores: { performance, accessibility: 95, bestPractices: 60, seo: 40 },
  metrics: {
    lcp,
    cls: 0.05,
    tbt: 100,
    fcp: null,
    speedIndex: null,
    tti: null,
    ttfb: null,
  },
  ratings: {},
  failedAudits: null,
});

const lighthouse: AuditLighthouseData = {
  enabled: true,
  summary: {
    pending: 0,
    done: 2,
    failed: 0,
    averageScore: { mobile: 70, desktop: null },
  },
  failures: [],
  pages: [
    {
      mobile: measurement(95, 2),
      desktop: measurement(90, 2),
    },
    {
      mobile: measurement(30, 5),
      desktop: null,
    },
    {
      mobile: {
        ...measurement(0, 0),
        status: "failed" as const,
        scores: null,
        metrics: null,
      },
      desktop: measurement(70, 3),
    },
  ].map((one, index) => ({
    auditPageId: index,
    url: `https://example.com/${index}`,
    reason: "start" as const,
    pattern: null,
    ...one,
  })),
};

const props = {
  runs: [latest, before],
  run: latest,
  runPath: "/project/p/onpage/audit/r2",
  onpagePath: "/project/p/onpage/pages?problem=cwv",
  lighthouse: null,
  lighthouseStatus: "idle",
  checks: null,
  monitoring: null,
  canMeasure: true,
  busy: false,
};

const render = async (extra: Record<string, unknown> = {}) =>
  textOf(
    await renderPageComponent("app/components/app/AuditOverviewCard.vue", {
      ...props,
      ...extra,
    }),
  );

const raw = (extra: Record<string, unknown> = {}) =>
  renderPageComponent("app/components/app/AuditOverviewCard.vue", {
    ...props,
    ...extra,
  });

describe("AuditOverviewCard", () => {
  it("shows the six tiles with their changes", async () => {
    const text = await render();
    expect(text).toContain("Seiten geprüft 90 +1 Vollständig geprüft");
    expect(text).toContain("Befunde 30 −3");
    expect(text).toContain("0 kritisch · 2 Warnungen 28 Hinweise");
    expect(text).toContain("Lighthouse 58 mobil +6 Desktop 84");
    expect(text).toContain("Core Web Vitals 4 von 9 +1 Seiten gut, mobil");
    expect(text).toContain("Antwortzeit Ø 240 ms −22 ms Seiten mit 2xx");
    expect(text).toContain("Inhalt 27 −6 Auffälligkeiten");
  });

  it("says why a cancelled run has no changes (RANKH-155)", async () => {
    const cancelled: AuditRunDto = {
      ...run("r3", "2026-12-12T05:00:00.000Z", {
        skippedComparison: {
          previousRun: "r2",
          previousStartedAt: "2026-12-08T09:00:00.000Z",
        },
      }),
      status: "cancelled",
      pagesCrawled: 4,
      isComplete: false,
    };
    const text = await render({ run: cancelled, runs: [cancelled, latest] });
    expect(text).not.toMatch(/[+−]\d/);
    expect(text).toContain(
      "Nur 4 Seiten geprüft, deshalb kein Vergleich mit dem Lauf vom 08.12.2026.",
    );
    const one = await render({
      run: { ...cancelled, pagesCrawled: 1 },
      runs: [cancelled, latest],
    });
    expect(one).toContain("Nur 1 Seite geprüft, deshalb kein Vergleich");
  });

  it("opens Befunde with the most common checks and the one control row", async () => {
    const text = await render();
    expect(text).toContain(
      "Kritisch 0 Warnungen 2 Hinweise 28 Neu – Behoben –",
    );
    expect(text).toContain("Letzter Lauf Verlauf Seiten öffnen");
    expect(text).toContain("Häufigste Befunde Alle 2");
    expect(text).toContain("Server antwortet mit einem Fehler 9");
    expect(text).toContain("Seite weist den Audit ab 6");
  });

  it("has dashes for a run from before the profile and the averages", async () => {
    const old = run("r0", "2026-11-27T05:00:00.000Z", {
      lighthouse: undefined,
      profile: undefined,
    });
    const text = await render({ run: old, runs: [old] });
    expect(text).toContain("Lighthouse – ohne Lighthouse");
    expect(text).toContain("Core Web Vitals – ohne Lighthouse");
    expect(text).toContain("Inhalt – Auffälligkeiten");
    const content = await render({
      run: old,
      runs: [old],
      initialTile: "content",
    });
    expect(content).toContain("Probleme nach Art Letzter Lauf Verlauf –");
  });

  it("counts the pages by rating once the measurements are in", async () => {
    const text = await render({
      initialTile: "lighthouse",
      lighthouse,
      lighthouseStatus: "ready",
    });
    expect(text).toContain(
      "Leistung 58 Barrierefreiheit 91 Empfohlene Verfahren 78 SEO 92",
    );
    expect(text).toContain("Gemessen 2 von 3 1 fehlgeschlagen");
    expect(text).toContain("Mobil Desktop");
    expect(text).toContain("Seiten nach Bewertung gut verbessern schlecht");
    expect(text).toContain("Leistung 1 1");
    expect(text).toContain("Barrierefreiheit 2");
  });

  it("reads LCP, CLS and TBT for the Core Web Vitals, with the OnPage share", async () => {
    const text = await render({
      initialTile: "cwv",
      lighthouse,
      lighthouseStatus: "ready",
      monitoring: { percent: 89.1, pages: 64, asOf: "2026-12-14" },
    });
    expect(text).toContain("LCP mobil 3,1 s CLS mobil 0,04 TBT mobil 410 ms");
    expect(text).toContain("Desktop 8 von 9 gut");
    expect(text).toContain(
      "OnPage-Monitoring CWV gut 89,1 % 64 Seiten, mobil, Stand 14.12.2026",
    );
    expect(text).toContain("Seiten nach Bewertung, mobil");
    expect(text).toContain("LCP Largest Contentful Paint 1 1");
    expect(text).not.toContain("INP");
  });

  it("offers no list of pages for Core Web Vitals without Lighthouse", async () => {
    const without = run("r5", "2026-12-14T05:00:00.000Z", {
      lighthouse: undefined,
    });
    const off = await render({
      run: without,
      runs: [without, latest],
      initialTile: "cwv",
    });
    expect(off).toContain("Dieser Lauf hat Lighthouse nicht gemessen.");
    expect(off).not.toContain("Seiten öffnen");
    expect(
      await render({
        initialTile: "cwv",
        lighthouse,
        lighthouseStatus: "ready",
      }),
    ).toContain("Seiten öffnen");
  });

  it("writes the counts of the findings note like the tile value", async () => {
    const many = run("r5", "2026-12-14T05:00:00.000Z", {
      findings: {
        total: 1234,
        bySeverity: { critical: 0, warning: 0, info: 1234 },
        byCheck: {},
      },
    });
    const text = await render({ run: many, runs: [many] });
    expect(text).toContain("Befunde 1.234");
    expect(text).toContain("1.234 Hinweise");
  });

  it("says that a request is running or has failed, compactly", async () => {
    expect(
      await render({ initialTile: "lighthouse", lighthouseStatus: "loading" }),
    ).toContain("Lädt");
    const failed = await render({
      initialTile: "lighthouse",
      lighthouseStatus: "error",
    });
    expect(failed).toContain("Die Messwerte ließen sich nicht laden.");
    expect(failed).toContain("Erneut versuchen");
  });

  it("offers a run with Lighthouse and dims the last measured values", async () => {
    const without = run(
      "r3",
      "2026-12-12T05:00:00.000Z",
      { lighthouse: undefined },
      { options: { ...latest.options, lighthouse: "off" } },
    );
    const text = await render({
      run: without,
      runs: [without, latest],
      initialTile: "lighthouse",
    });
    expect(text).toContain("Dieser Lauf hat Lighthouse nicht gemessen.");
    expect(text).toContain("Erneut mit Lighthouse starten");
    expect(text).toContain("Zuletzt gemessen am 11.12., mobil");
    expect(text).toContain("Leistung 58 Barrierefreiheit 91");
    expect(
      await render({
        run: without,
        runs: [without, latest],
        initialTile: "lighthouse",
        canMeasure: false,
      }),
    ).not.toContain("Erneut mit Lighthouse starten");
  });

  it("shows how far Lighthouse is while it still measures", async () => {
    const measuring = run("r5", "2026-12-12T05:00:00.000Z", {
      lighthouse: {
        pending: 14,
        done: 4,
        failed: 2,
        averageScore: { mobile: null, desktop: null },
      },
    });
    const text = await render({
      run: measuring,
      runs: [measuring, latest],
      initialTile: "lighthouse",
      lighthouse,
      lighthouseStatus: "ready",
    });
    expect(text).toContain("Lighthouse – misst 6 von 20");
    expect(text).toContain("Lighthouse 6 von 20 Messungen");
  });

  it("lists the content problems with their change and a link each", async () => {
    const html = await raw({ initialTile: "content" });
    const text = textOf(html);
    expect(text).toContain("Probleme nach Art");
    expect(text).toContain("Dünne Seiten weniger als 150 Wörter 12 −2");
    expect(text).toContain("Title fehlt 0 −1");
    expect(html).not.toContain("Seiten öffnen");
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) =>
      m[1]?.replaceAll("&amp;", "&"),
    );
    expect(hrefs).toEqual([
      "/project/p/onpage/audit/r2?tab=pages&words=thin",
      "/project/p/onpage/audit/r2?tab=pages&missingAlt=true",
      "/project/p/onpage/audit/r2?tab=pages&noindex=true",
      "/project/p/onpage/audit/r2?tab=pages&missingTitle=true",
      "/project/p/onpage/audit/r2?tab=pages&missingDescription=true",
    ]);
  });

  it("shows the response times and status codes of the run", async () => {
    const response = await render({ initialTile: "response" });
    expect(response).toContain("Langsame Seiten 2 ±0 · über 1 s");
    expect(response).toContain("Ø Seitengröße 84 KB");
    expect(response).toContain("Verteilung 11.12.");
    expect(response).toContain("Unter 200 ms 38");
    const pages = await render({ initialTile: "pages" });
    expect(pages).toContain("Waisen 4 In der Sitemap 71 von 90");
    expect(pages).toContain("Statuscodes 11.12.");
    expect(pages).toContain("2xx 81");
    expect(pages).toContain("Klicktiefe 11.12.");
  });

  it("opens nothing when no tile is open and draws charts for the history", async () => {
    const none = await render({ initialTile: null });
    expect(none).not.toContain("Letzter Lauf Verlauf");
    const html = await raw({
      initialTile: "findings",
      initialScope: "history",
    });
    expect(textOf(html)).toContain("Befunde je Lauf");
    expect(html).not.toContain("Häufigste Befunde");
    expect(
      await render({
        run: oldest(),
        runs: [oldest()],
        initialScope: "history",
      }),
    ).toContain("Noch keine Werte.");
  });

  it("waits for Lighthouse instead of offering a second run right after the end", async () => {
    const fresh = run(
      "r6",
      "2026-12-14T09:50:00.000Z",
      { lighthouse: undefined },
      { finishedAt: "2026-12-14T10:00:00.000Z" },
    );
    const text = await render({
      run: fresh,
      runs: [fresh, latest],
      initialTile: "lighthouse",
      now: Date.parse("2026-12-14T10:00:10.000Z"),
    });
    expect(text).not.toContain("Erneut mit Lighthouse starten");
    expect(text).not.toContain("Dieser Lauf hat Lighthouse nicht gemessen.");
    expect(text).toContain("misst noch");
    const late = await render({
      run: fresh,
      runs: [fresh, latest],
      initialTile: "lighthouse",
      now: Date.parse("2026-12-14T10:05:00.000Z"),
    });
    expect(late).toContain("Erneut mit Lighthouse starten");
  });

  it("puts the caption of the history on the line of the controls", async () => {
    const text = await render({
      initialTile: "content",
      initialScope: "history",
    });
    expect(text).toContain("Auffälligkeiten je Lauf Letzter Lauf Verlauf");
    expect(text.match(/Auffälligkeiten je Lauf/g)).toHaveLength(1);
  });

  it("shows the chart toggle only from the small breakpoint up", async () => {
    const html = await raw({ initialScope: "history" });
    expect(html).toMatch(
      /class="hidden sm:block"[^>]*>\s*<div[^>]*role="group"/,
    );
  });
});

function oldest() {
  return run("r0", "2026-11-27T05:00:00.000Z", {
    findings: undefined,
    lighthouse: undefined,
    profile: undefined,
  });
}
