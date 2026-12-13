import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import { cwvRunDetails, cwvRuns, pages } from "#server/db/schema.postgres";
import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import {
  exportPageLighthouse,
  getPageLighthouse,
} from "#server/services/cwv/lighthouse-detail";
import { getCwvReport } from "#server/services/cwv/report";
import {
  CWV_DESKTOP_DAILY_CAP,
  pagesDueForDesktop,
  recordCwvRun,
  recordFailedCwvRun,
} from "#server/services/cwv/runs";
import {
  makeCwvRun,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

import type { LighthouseFailedAudit } from "~~/shared/types/lighthouse";

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

let userId: string;
let projectId: number;
let projectCuid: string;
let pageId: number;
let pageCuid: string;

const emptyMetrics = {
  lcp: null,
  fid: null,
  inp: null,
  cls: null,
  fcp: null,
  ttfb: null,
  si: null,
  tbt: null,
  tti: null,
};
const emptyScores = {
  performanceScore: null,
  accessibilityScore: null,
  bestPracticesScore: null,
  seoScore: null,
};

const audit = (
  id: string,
  category: LighthouseFailedAudit["category"],
  savingsMs: number | null,
): LighthouseFailedAudit => ({
  id,
  category,
  title: id,
  description: "",
  score: 0.4,
  displayValue: null,
  savingsMs,
  savingsBytes: null,
  metricSavings: null,
});

async function setUp() {
  await truncateAll();
  userId = (await makeUser()).id;
  const project = await makeProject({ userId });
  projectId = project.id;
  projectCuid = project.cuid;
  const page = await makePage({
    projectId,
    url: "https://example.com/blog/post",
  });
  pageId = page.id;
  pageCuid = page.cuid;
}

describeIntegration("Lighthouse detail", () => {
  beforeEach(setUp);

  it("keeps the desktop rows out of every mobile reader", async () => {
    const capturedAt = daysAgo(2);
    await makeCwvRun({
      pageId,
      projectId,
      capturedAt,
      device: "mobile",
      lcp: 2,
      cls: 0.05,
      performanceScore: 80,
    });
    const before = {
      report: await getCwvReport(userId, projectCuid),
      averages: await cwvRunRepo.averagesByProjectAndWindow(
        projectId,
        daysAgo(7),
        new Date(),
      ),
      vitals: await cwvRunRepo.listVitalsByProjectInRange(
        projectId,
        daysAgo(7),
        new Date(),
      ),
    };

    await makeCwvRun({
      pageId,
      projectId,
      capturedAt: daysAgo(1),
      device: "desktop",
      lcp: 9,
      cls: 0.9,
      performanceScore: 10,
    });

    expect(await getCwvReport(userId, projectCuid)).toEqual(before.report);
    expect(
      await cwvRunRepo.averagesByProjectAndWindow(
        projectId,
        daysAgo(7),
        new Date(),
      ),
    ).toEqual(before.averages);
    expect(
      await cwvRunRepo.listVitalsByProjectInRange(
        projectId,
        daysAgo(7),
        new Date(),
      ),
    ).toEqual(before.vitals);
    expect(before.report.cwvData).toHaveLength(1);
    expect(before.report.cwvData[0]).toMatchObject({ lcp: 2, cls: 0.05 });
  });

  it("never reports a lab INP", async () => {
    await makeCwvRun({
      pageId,
      projectId,
      capturedAt: daysAgo(1),
      lcp: 2,
      inp: 180,
      cls: 0.05,
    });

    const report = await getCwvReport(userId, projectCuid);
    expect(report.cwvData[0]).toMatchObject({ inp: null, inpStatus: null });

    const [vital] = await cwvRunRepo.listVitalsByProjectInRange(
      projectId,
      daysAgo(7),
      new Date(),
    );
    expect(vital!.inp).toBeNull();

    const latest = await cwvRunRepo.latestMobileByPageIds(projectId, [pageId]);
    expect([...latest.values()].every((row) => row.inp === null)).toBe(true);

    const averages = await cwvRunRepo.averagesByProjectAndWindow(
      projectId,
      daysAgo(7),
      new Date(),
    );
    expect(averages).not.toHaveProperty("avgInp");

    // The column keeps what was measured.
    const [stored] = await db.select().from(cwvRuns);
    expect(stored!.inp).toBe(180);
  });

  it("keeps one detail row per page and device across runs", async () => {
    const run = (device: "mobile" | "desktop", id: string) =>
      recordCwvRun({
        pageId,
        projectId,
        device,
        metrics: {
          ...emptyMetrics,
          lcp: 2.1,
          tbt: 150,
          tti: 3.9,
          ttfb: 0.4,
          si: 2.8,
        },
        scores: { ...emptyScores, performanceScore: 71 },
        failedAudits: [audit(id, "performance", 200)],
        lighthouseVersion: "13.7.0",
        runDurationMs: 18_000,
      });

    await run("desktop", "a");
    await run("desktop", "b");
    const last = await run("desktop", "c");
    await run("mobile", "m");

    const details = await db.select().from(cwvRunDetails);
    expect(details).toHaveLength(2);
    const desktop = details.find((row) => row.device === "desktop")!;
    expect(desktop.runCuid).toBe(last.cuid);
    expect(desktop.failedAudits.map((a) => a.id)).toEqual(["c"]);
    expect(last).toMatchObject({
      lighthouseVersion: "13.7.0",
      runDurationMs: 18_000,
      tbt: 150,
      tti: 3.9,
      ttfb: 0.4,
      speedIndex: 2.8,
      device: "desktop",
    });
  });

  it("records a failed run with its error and duration", async () => {
    const [failed] = await recordFailedCwvRun({
      pageId,
      projectId,
      device: "desktop",
      errorMessage: "Browserless request timeout (150s)",
      runDurationMs: 150_000,
    });
    expect(failed).toMatchObject({
      device: "desktop",
      errorMessage: "Browserless request timeout (150s)",
      runDurationMs: 150_000,
      lcp: null,
    });
  });

  it("finds the pages whose desktop run is older than 28 days or missing", async () => {
    const fresh = pageId;
    const stale = (await makePage({ projectId, url: "https://example.com/a" }))
      .id;
    const never = (await makePage({ projectId, url: "https://example.com/b" }))
      .id;
    const failedOnly = (
      await makePage({ projectId, url: "https://example.com/c" })
    ).id;
    await makeCwvRun({
      pageId: fresh,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(3),
      lcp: 2,
    });
    await makeCwvRun({
      pageId: stale,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(40),
      lcp: 2,
    });
    await makeCwvRun({
      pageId: failedOnly,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(1),
      errorMessage: "boom",
    });
    // A mobile run does not count for desktop.
    await makeCwvRun({
      pageId: never,
      projectId,
      device: "mobile",
      capturedAt: daysAgo(1),
      lcp: 2,
    });

    const due = await pagesDueForDesktop(projectId, [
      fresh,
      stale,
      never,
      failedOnly,
    ]);

    expect(new Set(due)).toEqual(new Set([stale, never, failedOnly]));
  });

  it("answers per device, empty for one that was never measured", async () => {
    await recordCwvRun({
      pageId,
      projectId,
      device: "mobile",
      metrics: { ...emptyMetrics, lcp: 3.1, cls: 0.02, inp: 180, tbt: 300 },
      scores: { ...emptyScores, performanceScore: 55, seoScore: 90 },
      failedAudits: [
        audit("unused-javascript", "performance", 300),
        audit("render-blocking", "performance", 900),
        audit("meta-description", "seo", null),
      ],
      lighthouseVersion: "13.7.0",
      runDurationMs: 20_000,
    });

    const mobile = await getPageLighthouse(
      userId,
      projectCuid,
      pageCuid,
      "mobile",
    );
    expect(mobile).toMatchObject({
      device: "mobile",
      measured: true,
      lighthouseVersion: "13.7.0",
      runDurationMs: 20_000,
      scores: { performance: 55, seo: 90 },
      metrics: { lcp: 3.1, cls: 0.02, tbt: 300 },
      ratings: { lcp: "needs-improvement", cls: "good" },
      inp: { available: false, reason: "lab-only" },
      error: null,
    });
    expect(mobile.metrics).not.toHaveProperty("inp");
    expect(mobile.failedAudits.map((g) => g.category)).toEqual([
      "performance",
      "seo",
    ]);
    // The largest saving first.
    expect(mobile.failedAudits[0]!.audits.map((a) => a.id)).toEqual([
      "render-blocking",
      "unused-javascript",
    ]);

    const desktop = await getPageLighthouse(
      userId,
      projectCuid,
      pageCuid,
      "desktop",
    );
    expect(desktop).toMatchObject({
      measured: false,
      scores: null,
      metrics: null,
      failedAudits: null,
      error: null,
    });
  });

  it("shows a failure only while it is newer than the last success", async () => {
    await makeCwvRun({
      pageId,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(5),
      lcp: 2,
      performanceScore: 90,
    });
    await makeCwvRun({
      pageId,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(1),
      errorMessage: "timeout",
    });

    const failed = await getPageLighthouse(
      userId,
      projectCuid,
      pageCuid,
      "desktop",
    );
    expect(failed.measured).toBe(true);
    expect(failed.error).toMatchObject({ message: "timeout" });

    await makeCwvRun({
      pageId,
      projectId,
      device: "desktop",
      capturedAt: new Date(),
      lcp: 2,
      performanceScore: 91,
    });
    const recovered = await getPageLighthouse(
      userId,
      projectCuid,
      pageCuid,
      "desktop",
    );
    expect(recovered.error).toBeNull();
  });

  it("exports the audits of one category only", async () => {
    await recordCwvRun({
      pageId,
      projectId,
      device: "mobile",
      metrics: { ...emptyMetrics, lcp: 2 },
      scores: { ...emptyScores, performanceScore: 60 },
      failedAudits: [
        audit("unused-javascript", "performance", 300),
        audit("meta-description", "seo", null),
      ],
      lighthouseVersion: "13.7.0",
      runDurationMs: 1_000,
    });

    const result = await exportPageLighthouse(userId, projectCuid, pageCuid, {
      device: "mobile",
      category: "performance",
    });
    const parsed = JSON.parse(result.body) as {
      audits: Array<{ id: string }>;
      category: string;
    };
    expect(parsed.category).toBe("performance");
    expect(parsed.audits.map((a) => a.id)).toEqual(["unused-javascript"]);
    expect(result.fileName).toMatch(
      /lighthouse-blog-post-mobile-performance-\d{4}-\d{2}-\d{2}\.json$/,
    );
  });

  it("answers 404 for a foreign project or page, and 400 for a bad device", async () => {
    const stranger = (await makeUser()).id;
    await expect(
      getPageLighthouse(stranger, projectCuid, pageCuid, "mobile"),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      getPageLighthouse(userId, projectCuid, "no-such-page", "mobile"),
    ).rejects.toMatchObject({ statusCode: 404 });

    const other = await makeProject({ userId });
    await expect(
      getPageLighthouse(userId, other.cuid, pageCuid, "mobile"),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      getPageLighthouse(userId, projectCuid, pageCuid, "tablet"),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      exportPageLighthouse(stranger, projectCuid, pageCuid, {
        device: "mobile",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("gives no audits when the stored ones belong to an older run", async () => {
    await recordCwvRun({
      pageId,
      projectId,
      device: "mobile",
      metrics: { ...emptyMetrics, lcp: 2 },
      scores: { ...emptyScores, performanceScore: 60 },
      failedAudits: [audit("unused-javascript", "performance", 300)],
      lighthouseVersion: "13.7.0",
      runDurationMs: 1_000,
    });
    // A newer run whose audits were not stored: the detail row stays behind.
    await makeCwvRun({
      pageId,
      projectId,
      device: "mobile",
      capturedAt: new Date(Date.now() + 1_000),
      lcp: 2.2,
      performanceScore: 61,
    });

    const detail = await getPageLighthouse(
      userId,
      projectCuid,
      pageCuid,
      "mobile",
    );
    expect(detail.measured).toBe(true);
    expect(detail.scores).toMatchObject({ performance: 61 });
    expect(detail.failedAudits).toBeNull();

    const exported = await exportPageLighthouse(userId, projectCuid, pageCuid, {
      device: "mobile",
    });
    expect(JSON.parse(exported.body)).toMatchObject({
      auditsAvailable: false,
      audits: [],
    });
  });

  it("describes a page by its canonical page, like the page detail", async () => {
    const canonical = await makePage({
      projectId,
      url: "https://example.com/blog/canonical",
    });
    const duplicate = await makePage({
      projectId,
      url: "https://example.com/blog/post?utm=1",
      canonicalUrl: canonical.url,
      statusCode: 200,
    });
    await recordCwvRun({
      pageId: canonical.id,
      projectId,
      device: "mobile",
      metrics: { ...emptyMetrics, lcp: 2 },
      scores: { ...emptyScores, performanceScore: 66 },
      failedAudits: [audit("unused-javascript", "performance", 300)],
      lighthouseVersion: "13.7.0",
      runDurationMs: 1_000,
    });

    const detail = await getPageLighthouse(
      userId,
      projectCuid,
      duplicate.cuid,
      "mobile",
    );

    expect(detail.page).toEqual({ cuid: duplicate.cuid, url: duplicate.url });
    expect(detail.measuredPage).toEqual({
      cuid: canonical.cuid,
      url: canonical.url,
    });
    expect(detail.scores).toMatchObject({ performance: 66 });
    expect(detail.failedAudits?.[0]?.audits[0]?.id).toBe("unused-javascript");
  });

  it("asks about any number of pages with the same query, up to the daily cap", async () => {
    // One bind parameter per page would fail above about 65,000.
    const many = Array.from(
      { length: 70_000 },
      (_, index) => index + 1_000_000,
    );

    const due = await pagesDueForDesktop(projectId, many);

    expect(due).toHaveLength(CWV_DESKTOP_DAILY_CAP);
    expect(due).toEqual(many.slice(0, CWV_DESKTOP_DAILY_CAP));
  });

  it("gives a project no desktop job once the day's cap is spent", async () => {
    const inserted = await db
      .insert(pages)
      .values(
        Array.from({ length: CWV_DESKTOP_DAILY_CAP }, (_, index) => ({
          projectId,
          url: `https://example.com/cap/${index}`,
        })),
      )
      .returning({ id: pages.id });
    await db.insert(cwvRuns).values(
      inserted.map((page) => ({
        pageId: page.id,
        projectId,
        device: "desktop",
        capturedAt: daysAgo(0.1),
        errorMessage: "timeout",
      })),
    );
    const other = (await makePage({ projectId, url: "https://example.com/z" }))
      .id;

    expect(await pagesDueForDesktop(projectId, [other])).toEqual([]);
    // Another project is not held back by it.
    const second = await makeProject({ userId });
    const foreign = (
      await makePage({ projectId: second.id, url: "https://other.example/" })
    ).id;
    expect(await pagesDueForDesktop(second.id, [foreign])).toEqual([foreign]);
  });
  it("lists the latest runs, failed ones included", async () => {
    await makeCwvRun({
      pageId,
      projectId,
      device: "mobile",
      capturedAt: daysAgo(5),
      lcp: 2,
      performanceScore: 90,
    });
    await makeCwvRun({
      pageId,
      projectId,
      device: "mobile",
      capturedAt: daysAgo(1),
      errorMessage: "timeout",
      runDurationMs: 150_000,
    });

    const { history } = await getPageLighthouse(
      userId,
      projectCuid,
      pageCuid,
      "mobile",
    );

    expect(history).toMatchObject([
      {
        performanceScore: null,
        errorMessage: "timeout",
        runDurationMs: 150_000,
      },
      { performanceScore: 90, lcp: 2, errorMessage: null },
    ]);
  });

  it("exports both devices in one file, each finding once", async () => {
    for (const device of ["mobile", "desktop"] as const) {
      await recordCwvRun({
        pageId,
        projectId,
        device,
        metrics: { ...emptyMetrics, lcp: 2 },
        scores: { ...emptyScores, performanceScore: 60 },
        failedAudits: [
          audit("unused-javascript", "performance", 300),
          ...(device === "mobile"
            ? [audit("meta-description", "seo", null)]
            : []),
        ],
        lighthouseVersion: "13.7.0",
        runDurationMs: 1_000,
      });
    }

    const result = await exportPageLighthouse(userId, projectCuid, pageCuid, {
      device: "both",
    });
    const file = JSON.parse(result.body);

    expect(result.fileName).not.toContain("mobile");
    expect(Object.keys(file.devices)).toEqual(["mobile", "desktop"]);
    expect(file.devices.desktop).toMatchObject({
      lighthouseVersion: "13.7.0",
      auditsAvailable: true,
    });
    expect(file.audits).toMatchObject([
      {
        id: "unused-javascript",
        mobile: { savingsMs: 300 },
        desktop: { savingsMs: 300 },
      },
      { id: "meta-description", desktop: null },
    ]);
  });
});
