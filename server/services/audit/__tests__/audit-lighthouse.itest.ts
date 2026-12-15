import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditLighthouseRuns,
  auditPages,
  auditRuns,
} from "#server/db/schema.postgres";
import * as lighthouseRepo from "#server/repositories/audit-lighthouse-run.repo";
import {
  makeDailyPage,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { compressPayload } from "#server/workers/lib/lighthouse-result";

const queue = vi.hoisted(() => ({
  enqueueRun: vi.fn(async () => {}),
  removeRunJob: vi.fn(async () => {}),
  hasRunJob: vi.fn(async () => false),
  enqueueLighthouse: vi.fn(async () => {}),
}));
vi.mock("#server/services/audit/queue", () => queue);

const lighthouse = await import("#server/services/audit/lighthouse");
const { removeRunData } = await import("#server/services/audit/finish");

const ORIGIN = "https://www.example.com";
const publish = vi.fn(async () => {});

let userId: string;
let projectId: number;
let projectCuid: string;
let runId: number;
let runCuid: string;
let propertyId: number;

type NewPage = typeof auditPages.$inferInsert;

/** `count` fetched pages below `/<segment>/`, the first of them the shortest URL. */
function pagesBelow(segment: string, count: number): NewPage[] {
  return Array.from({ length: count }, (_, index) => ({
    runId,
    url: `${ORIGIN}/${segment}/${"x".repeat(index)}p${index}`,
    source: "link" as const,
    crawlResult: "fetched" as const,
    statusCode: 200,
    clickDepth: 2,
    noindex: false,
  }));
}

const startPage = (): NewPage => ({
  runId,
  url: `${ORIGIN}/`,
  source: "start",
  crawlResult: "fetched",
  statusCode: 200,
  clickDepth: 0,
  noindex: false,
});

async function insertPages(rows: NewPage[]) {
  const inserted = await db.insert(auditPages).values(rows).returning();
  return new Map(inserted.map((row) => [row.url, row]));
}

async function setUp() {
  await truncateAll();
  vi.clearAllMocks();
  userId = (await makeUser()).id;
  const project = await makeProject({ userId, rootUrl: `${ORIGIN}/` });
  projectId = project.id;
  projectCuid = project.cuid;
  propertyId = (await makeGscProperty({ projectId, userId })).id;
  const [run] = await db
    .insert(auditRuns)
    .values({
      projectId,
      status: "completed",
      trigger: "manual",
      options: {
        startUrl: `${ORIGIN}/`,
        maxPages: 500,
        lighthouse: "auto",
        renderJavascript: false,
        excludePaths: [],
      },
      startUrl: `${ORIGIN}/`,
      startedAt: new Date("2026-07-15T10:00:00Z"),
      finishedAt: new Date("2026-07-15T10:30:00Z"),
    })
    .returning();
  runId = run!.id;
  runCuid = run!.cuid;
}

async function fullRun() {
  return (await db.select().from(auditRuns).where(eq(auditRuns.id, runId)))[0]!;
}

/** The result of a Lighthouse run, trimmed, with a screenshot audit in it. */
const lhr = {
  lighthouseVersion: "13.7.0",
  categories: {
    performance: {
      auditRefs: [{ id: "unused-javascript", group: "load-opportunities" }],
    },
    seo: { auditRefs: [{ id: "meta-description" }] },
  },
  audits: {
    "unused-javascript": {
      title: "Reduce unused JavaScript",
      score: 0.3,
      scoreDisplayMode: "metricSavings",
      details: { overallSavingsMs: 300 },
    },
    "meta-description": {
      title: "Document does not have a meta description",
      score: 0,
      scoreDisplayMode: "binary",
    },
    "screenshot-thumbnails": { details: { items: ["data:image/jpeg;base64"] } },
  },
};

const audit = (id: string, category: "performance" | "seo") => ({
  id,
  category,
  title: id,
  description: "",
  score: 0.3,
  displayValue: null,
  savingsMs: category === "performance" ? 300 : null,
  savingsBytes: null,
  metricSavings: null,
});

describeIntegration("audit Lighthouse", () => {
  beforeEach(setUp);

  it("measures at most 10 pages, the start page first, and says why", async () => {
    // 14 patterns with 20 down to 7 pages each: 200 pages with the start page.
    const patternRows = Array.from({ length: 14 }, (_, index) =>
      pagesBelow(`section-${String(index + 1).padStart(2, "0")}`, 20 - index),
    ).flat();
    const total = patternRows.length;
    await insertPages([
      {
        runId,
        url: `${ORIGIN}/`,
        source: "start",
        crawlResult: "fetched",
        statusCode: 200,
        clickDepth: 0,
        noindex: false,
      },
      ...patternRows,
    ]);
    expect(total).toBe(189);

    const planned = await lighthouse.planAuditLighthouse(
      await fullRun(),
      publish,
    );
    expect(planned).toEqual({ chosen: 10, queued: 20 });

    const rows = await lighthouseRepo.listByRun(runId);
    expect(rows).toHaveLength(20);
    expect(new Set(rows.map((row) => row.auditPageId)).size).toBe(10);
    expect(rows.map((row) => row.status)).toEqual(Array(20).fill("pending"));
    expect(queue.enqueueLighthouse).toHaveBeenCalledTimes(20);

    const [first, second] = rows;
    expect(first).toMatchObject({
      url: `${ORIGIN}/`,
      device: "mobile",
      reason: "start",
      pattern: null,
    });
    expect(second).toMatchObject({ url: `${ORIGIN}/`, device: "desktop" });

    // The nine patterns with the most crawled pages, most first.
    const patterns = rows
      .filter((row) => row.device === "mobile" && row.reason === "pattern")
      .map((row) => row.pattern);
    expect(patterns).toEqual(
      Array.from(
        { length: 9 },
        (_, index) => `/section-${String(index + 1).padStart(2, "0")}/*`,
      ),
    );

    const run = await fullRun();
    expect(run.summary?.lighthouse).toEqual({
      pending: 20,
      done: 0,
      failed: 0,
      averageScore: { mobile: null, desktop: null },
      averages: { mobile: null, desktop: null },
    });
  });

  it("stands a pattern up with its page of most clicks, then the nearest, then the shortest URL", async () => {
    const byClicks = pagesBelow("clicks", 3).map((page, index) => ({
      ...page,
      clickDepth: [1, 4, 2][index],
    }));
    const byDepth = pagesBelow("depth", 3).map((page, index) => ({
      ...page,
      clickDepth: [3, 1, 2][index],
    }));
    const byUrl = pagesBelow("short", 3);
    const unfit: NewPage[] = [
      // The page with the most clicks of "clicks" cannot be measured.
      {
        ...pagesBelow("clicks", 1)[0]!,
        url: `${ORIGIN}/clicks/noindex`,
        noindex: true,
      },
      {
        ...pagesBelow("clicks", 1)[0]!,
        url: `${ORIGIN}/clicks/gone`,
        statusCode: 404,
      },
    ];
    const stored = await insertPages([
      {
        runId,
        url: `${ORIGIN}/`,
        source: "start",
        crawlResult: "fetched",
        statusCode: 200,
        clickDepth: 0,
        noindex: false,
      },
      ...byClicks,
      ...byDepth,
      ...byUrl,
      ...unfit,
    ]);

    // Clicks are those of the project's own page of the URL.
    const date = new Date(Date.now() - 2 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    for (const [url, clicks] of [
      [byClicks[1]!.url, 40],
      [`${ORIGIN}/clicks/noindex`, 900],
      [`${ORIGIN}/clicks/gone`, 800],
    ] as const) {
      const own = await makePage({ projectId, url });
      await db
        .update(auditPages)
        .set({ pageId: own.id })
        .where(eq(auditPages.id, stored.get(url)!.id));
      await makeDailyPage({
        propertyId,
        date,
        pageUrl: url,
        pageId: own.id,
        clicks,
      });
    }

    const chosen = await lighthouse.chooseLighthousePages(await fullRun());
    const byPattern = Object.fromEntries(
      chosen.map((page) => [page.pattern ?? "start", page.url]),
    );
    expect(byPattern["/clicks/*"]).toBe(byClicks[1]!.url);
    expect(byPattern["/depth/*"]).toBe(byDepth[1]!.url);
    expect(byPattern["/short/*"]).toBe(byUrl[0]!.url);
    expect(chosen[0]).toMatchObject({ reason: "start", url: `${ORIGIN}/` });
  });

  it("makes no measurement twice", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 3)]);
    await lighthouse.planAuditLighthouse(await fullRun(), publish);
    queue.enqueueLighthouse.mockClear();

    const again = await lighthouse.planAuditLighthouse(
      await fullRun(),
      publish,
    );

    expect(again.queued).toBe(0);
    expect(queue.enqueueLighthouse).not.toHaveBeenCalled();
    expect(await lighthouseRepo.listByRun(runId)).toHaveLength(4);
  });

  it("counts finished and failed measurements into the run summary", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 2)]);
    await lighthouse.planAuditLighthouse(await fullRun(), publish);
    const [mobile, desktop] = await lighthouseRepo.listByRun(runId);

    await lighthouse.recordMeasurement(
      mobile!.id,
      runId,
      {
        performanceScore: 80,
        lcp: 2.1,
        tbt: 120,
        failedAudits: [audit("unused-javascript", "performance")],
        payloadGz: compressPayload(lhr),
        lighthouseVersion: "13.7.0",
        runDurationMs: 21_000,
      },
      publish,
    );
    await lighthouse.recordFailedMeasurement(
      desktop!.id,
      runId,
      {
        errorMessage: "Browserless request timeout (150s)",
        runDurationMs: 150_000,
      },
      publish,
    );

    const run = await fullRun();
    expect(run.summary?.lighthouse).toMatchObject({
      pending: 2,
      done: 1,
      failed: 1,
      averageScore: { mobile: 80, desktop: null },
      averages: {
        mobile: { performance: 80, lcp: 2.1, tbt: 120, good: 0, measured: 0 },
        desktop: null,
      },
    });
    expect(publish).toHaveBeenLastCalledWith(
      projectId,
      expect.objectContaining({
        type: "audit-lighthouse-progress",
        metadata: expect.objectContaining({
          run_cuid: runCuid,
          pending: 2,
          done: 1,
          failed: 1,
        }),
      }),
      { persist: false },
    );

    const view = await lighthouse.getAuditLighthouse(
      userId,
      projectCuid,
      runCuid,
    );
    expect(view.pages).toHaveLength(2);
    expect(view.pages[0]).toMatchObject({
      reason: "start",
      pattern: null,
      mobile: {
        status: "done",
        lighthouseVersion: "13.7.0",
        runDurationMs: 21_000,
        scores: { performance: 80 },
        failedAudits: [{ category: "performance" }],
      },
      desktop: {
        status: "failed",
        errorMessage: "Browserless request timeout (150s)",
        runDurationMs: 150_000,
        scores: null,
      },
    });
    expect(view.failures).toEqual([
      {
        url: view.pages[0]!.url,
        device: "desktop",
        errorMessage: "Browserless request timeout (150s)",
        runDurationMs: 150_000,
      },
    ]);

    // Not measured has no findings; measured without stored ones has none to
    // show, which is not the same.
    expect(view.pages[0]!.desktop!.failedAudits).toEqual([]);
    const third = (await lighthouseRepo.listByRun(runId))[2]!;
    await lighthouse.recordMeasurement(
      third.id,
      runId,
      { performanceScore: 70, lighthouseVersion: "13.7.0", runDurationMs: 1 },
      publish,
    );
    const again = await lighthouse.getAuditLighthouse(
      userId,
      projectCuid,
      runCuid,
    );
    const stored = again.pages
      .flatMap((page) => [page.mobile, page.desktop])
      .find((one) => one?.id === third.cuid);
    expect(stored).toMatchObject({ status: "done", failedAudits: null });
  });

  it("exports the failed audits of one category, and the payload without screenshots", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 1)]);
    await lighthouse.planAuditLighthouse(await fullRun(), publish);
    const [mobile] = await lighthouseRepo.listByRun(runId);
    await lighthouse.recordMeasurement(
      mobile!.id,
      runId,
      {
        performanceScore: 80,
        failedAudits: [
          audit("unused-javascript", "performance"),
          audit("meta-description", "seo"),
        ],
        payloadGz: compressPayload(lhr),
        lighthouseVersion: "13.7.0",
        runDurationMs: 1_000,
      },
      publish,
    );

    const performance = await lighthouse.exportAuditLighthouse(
      userId,
      projectCuid,
      runCuid,
      { category: "performance" },
    );
    const parsed = JSON.parse(performance.body) as {
      measurements: Array<{
        audits: Array<{ category: string }>;
        lighthouse?: unknown;
      }>;
    };
    expect(parsed.measurements).toHaveLength(1);
    expect(parsed.measurements[0]!.audits.map((a) => a.category)).toEqual([
      "performance",
    ]);
    expect(parsed.measurements[0]).not.toHaveProperty("lighthouse");
    expect(performance.fileName).toMatch(
      /-lighthouse-performance-2026-07-15\.json$/,
    );

    const full = await lighthouse.exportAuditLighthouse(
      userId,
      projectCuid,
      runCuid,
      { payload: true, device: "mobile", measurement: mobile!.cuid },
    );
    expect(full.fileName).toContain("-lighthouse-payload-mobile-");
    const text = full.body;
    const withPayload = JSON.parse(text) as {
      measurements: Array<{ lighthouse: { audits: Record<string, unknown> } }>;
    };
    expect(withPayload.measurements[0]!.lighthouse.audits).toHaveProperty(
      "unused-javascript",
    );
    expect(text).not.toContain("screenshot-thumbnails");
  });

  it("answers 404 for a project of another user", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 1)]);
    const stranger = (await makeUser()).id;

    await expect(
      lighthouse.getAuditLighthouse(stranger, projectCuid, runCuid),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      lighthouse.exportAuditLighthouse(stranger, projectCuid, runCuid, {}),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("removes its rows with the run's pages", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 1)]);
    await lighthouse.planAuditLighthouse(await fullRun(), publish);
    expect(await lighthouseRepo.listByRun(runId)).toHaveLength(4);

    await removeRunData(runId);

    expect(await lighthouseRepo.listByRun(runId)).toHaveLength(0);
  });

  it("fails measurements left pending for too long, and only those", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 1)]);
    await lighthouse.planAuditLighthouse(await fullRun(), publish);
    const rows = await lighthouseRepo.listByRun(runId);
    expect(rows).toHaveLength(4);

    // Two rows lost their job: one row of a page that was never queued, one
    // whose job was flushed. Two are recent and one of them is already done.
    const old = new Date(Date.now() - 7 * 3_600_000);
    for (const row of rows.slice(0, 2)) {
      await db
        .update(auditLighthouseRuns)
        .set({ createdAt: old })
        .where(eq(auditLighthouseRuns.id, row.id));
    }
    await lighthouse.recordMeasurement(
      rows[3]!.id,
      runId,
      { performanceScore: 90, runDurationMs: 1_000 },
      publish,
    );
    publish.mockClear();

    const failed = await lighthouse.sweepStaleLighthouse(new Date(), publish);

    expect(failed).toBe(2);
    const after = await lighthouseRepo.listByRun(runId);
    expect(after.map((row) => row.status)).toEqual([
      "failed",
      "failed",
      "pending",
      "done",
    ]);
    expect(after[0]).toMatchObject({
      errorMessage: "STALE_PENDING",
      runDurationMs: 0,
    });
    expect((await fullRun()).summary?.lighthouse).toMatchObject({
      pending: 1,
      done: 1,
      failed: 2,
    });
    expect(publish).toHaveBeenCalledTimes(1);

    // Nothing left to sweep.
    expect(await lighthouse.sweepStaleLighthouse(new Date(), publish)).toBe(0);
  });

  it("sweeps nothing when nothing is pending", async () => {
    expect(await lighthouse.sweepStaleLighthouse(new Date(), publish)).toBe(0);
  });

  it("plans nothing and leaves no summary when the Lighthouse service is not configured", async () => {
    await insertPages([startPage(), ...pagesBelow("blog", 3)]);

    const planned = await lighthouse.planAuditLighthouse(
      await fullRun(),
      publish,
      false,
    );

    expect(planned).toEqual({ chosen: 0, queued: 0, skipped: "unavailable" });
    expect(await lighthouseRepo.listByRun(runId)).toHaveLength(0);
    expect(queue.enqueueLighthouse).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
    expect((await fullRun()).summary?.lighthouse).toBeUndefined();
  });

  it("averages the finished measurements per device and counts the good ones", async () => {
    await insertPages([
      startPage(),
      ...pagesBelow("a", 1),
      ...pagesBelow("b", 1),
      ...pagesBelow("c", 1),
    ]);
    await lighthouse.planAuditLighthouse(await fullRun(), publish);
    const rows = await lighthouseRepo.listByRun(runId);
    const mobile = rows.filter((row) => row.device === "mobile");
    const desktop = rows.filter((row) => row.device === "desktop");
    const done = (id: number, values: Record<string, number>) =>
      lighthouse.recordMeasurement(
        id,
        runId,
        { runDurationMs: 1_000, ...values },
        publish,
      );

    // Good: LCP 2.5 s and TBT 200 ms are on the limit.
    await done(mobile[0]!.id, {
      performanceScore: 90,
      accessibilityScore: 100,
      bestPracticesScore: 80,
      seoScore: 90,
      lcp: 2.5,
      cls: 0.09,
      tbt: 200,
      fcp: 1.2,
      speedIndex: 2_000,
      ttfb: 300,
    });
    // Not good: the TBT is over.
    await done(mobile[1]!.id, {
      performanceScore: 71,
      accessibilityScore: 90,
      bestPracticesScore: 90,
      seoScore: 100,
      lcp: 2.0,
      cls: 0.0,
      tbt: 201,
      fcp: 1.0,
      speedIndex: 3_000,
      ttfb: 500,
    });
    // No CLS: neither measured nor good. A pending row counts for nothing.
    await done(mobile[2]!.id, { performanceScore: 50, lcp: 1, tbt: 10 });
    await lighthouse.recordFailedMeasurement(
      desktop[0]!.id,
      runId,
      { errorMessage: "x", runDurationMs: 1 },
      publish,
    );

    const counts = await lighthouse.countMeasurements(runId);
    expect(counts).toMatchObject({ pending: 4, done: 3, failed: 1 });
    const summary = lighthouse.summaryOf(counts);
    expect(summary.averages.desktop).toBeNull();
    expect(summary.averages.mobile).toEqual({
      performance: 70,
      accessibility: 95,
      bestPractices: 85,
      seo: 95,
      lcp: 1.83,
      cls: 0.045,
      tbt: 137,
      fcp: 1.1,
      speedIndex: 2_500,
      ttfb: 400,
      good: 1,
      measured: 2,
    });
    expect(summary.averageScore).toEqual({ mobile: 70, desktop: null });
    expect(summary.averages.mobile).not.toHaveProperty("inp");
    expect((await fullRun()).summary?.lighthouse).toEqual(summary);
  });
});
