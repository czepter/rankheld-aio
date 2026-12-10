import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import { cwvRuns, projects, syncEvents } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makePage, makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processCwvScheduled before it is rewired onto the service layer. Do not
 * "fix" anything found here; a bug pinned as-is is reported separately for a
 * sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. The Lighthouse child process — replaced by `#server/test/lighthouse-fake`,
 *    which asks `globalThis.fetch` for each result.
 *
 *    `globalThis.fetch` — the ONLY network boundary the processor actually
 *    calls (the stand-in's POST, once per sampled page). Stubbed via
 *    `vi.stubGlobal("fetch", ...)`, routed by URL. An unmatched URL throws
 *    loudly so a test can't silently pass on the wrong request.
 *
 * 2. "#server/infra/outbound/url-policy" — `checkUrl` does a real `dns/promises`
 *    lookup, a real network call under plain Node/Vitest (forbidden by the
 *    task brief). Replaced with a `vi.fn()` that resolves
 *    `{ valid: true, pinnedIp: "203.0.113.10" }` by default; individual
 *    tests reconfigure it to reject with the mocked `UrlValidationError`
 *    class (re-exported from this same mock) to exercise the per-page
 *    failure-continues-the-loop branch without touching DNS.
 *
 * 3. "ioredis" — module-wide shared mock (`redisMocks`), same rationale as
 *    every other characterization suite in this directory:
 *    `#server/services/events/project-events` (`publishProjectEvent`, real, NOT mocked)
 *    constructs its own `new Redis()` at module load, and the mock
 *    constructor always returns this same object, so `redisMocks.publish`
 *    proves the pub/sub side. `#server/services/events/project-events` itself is deliberately
 *    NOT mocked — its write to `sync_events` runs for real against the test
 *    database, which is what lets these tests assert on persisted rows
 *    instead of a mock's call args.
 *
 * Nothing else is mocked: `db`, `#server/db/schema.postgres`, and
 * `#server/workers/lib/browserless` (pure, no I/O) all run for real.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`. TZ=UTC.
 * `cwv_runs.capturedAt` is a Postgres `DEFAULT now()` column the processor's
 * insert never overrides (real DB clock). `projects.updatedAt` IS set
 * explicitly from `new Date()` inside the processor, so it DOES follow the
 * faked clock — the opposite split from `cwv_runs.capturedAt`, in the same
 * processor, pinned side by side below.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

const redisMocks = vi.hoisted(() => ({
  publish: vi.fn(async () => 1),
}));

const validateUrlMock = vi.hoisted(() =>
  vi.fn(async (_url: string) => ({ valid: true, pinnedIp: "203.0.113.10" })),
);

vi.mock(
  "#server/workers/lib/lighthouse-process",
  () => import("#server/test/lighthouse-fake"),
);

vi.mock("#server/services/recommendations/enqueue", () => ({
  enqueueProjectRecommendations: vi.fn(),
  enqueueAllProjectRecommendations: vi.fn(),
}));
vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => {
    await validateUrlMock(url);
    return { url: new URL(url), address: "93.184.216.34" };
  },
}));

const { processCwvScheduled } = await import("../cwv-scheduled");
const { UrlValidationError: MockUrlValidationError } =
  await import("#server/infra/outbound/url-policy");

function browserlessResponse(body: unknown, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    statusText: status === 200 ? "OK" : "Error",
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

function fullMetricsBody(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      statusCode: 200,
      finalUrl: "https://example.com/page",
      lighthouse: {
        scores: {
          performance: 92,
          accessibility: 88,
          "best-practices": 97,
          seo: 100,
          pwa: 40,
        },
      },
      metrics: {
        lcp: 1200,
        fid: 12,
        cls: 0.02,
        inp: 80,
        ttfb: 200,
        fcp: 700,
        si: 1500,
      },
      ...overrides,
    },
  };
}

/** fetch stub that answers ANY browserless /performance POST identically. */
function stubBrowserlessAnyPage(body: unknown = fullMetricsBody()) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url.startsWith("http://browserless.test/performance"))
        return browserlessResponse(body);
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

describeIntegration("processCwvScheduled", () => {
  const testUserId = "test-user-cwv-scheduled";
  let projectId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.publish.mockClear();
    validateUrlMock.mockReset().mockResolvedValue({
      valid: true,
      pinnedIp: "203.0.113.10",
    });

    process.env.BROWSERLESS_URL = "http://browserless.test/";
    process.env.BROWSERLESS_TOKEN = "test-token";
    delete process.env.BROWSERLESS_API_KEY;

    const user = await makeUser({
      id: testUserId,
      email: "cwv-scheduled@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-cwv-scheduled-project",
    });
    projectId = project.id;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await truncateAll();
  });

  // -------------------------------------------------------------------
  // Rows written + events: happy path
  // -------------------------------------------------------------------

  it("happy path: samples pages, writes one cwv_runs row per page, publishes a cwv-run event per page plus one summary event, updates projects.updatedAt, returns a success summary", async () => {
    const p1 = await makePage({
      projectId,
      url: "https://example.com/p1",
      lastSeenDate: "2026-07-10",
    });
    const p2 = await makePage({
      projectId,
      url: "https://example.com/p2",
      lastSeenDate: "2026-07-09",
    });
    stubBrowserlessAnyPage();

    const result = await processCwvScheduled({
      data: { projectId, triggeredBy: "cron" },
    });

    expect(result).toEqual(
      expect.objectContaining({
        status: "success",
        projectId,
        pagesProcessed: 2,
      }),
    );

    const runs = await db
      .select()
      .from(cwvRuns)
      .where(eq(cwvRuns.projectId, projectId));
    expect(runs).toHaveLength(2);
    expect(runs.map((r) => r.pageId).sort()).toEqual([p1.id, p2.id].sort());
    expect(runs[0]).toEqual(
      expect.objectContaining({
        device: "mobile",
        lcp: 1200,
        performanceScore: 92,
      }),
    );

    const syncRows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId))
      .orderBy(syncEvents.id);
    // 2 per-page "cwv-run" events + 1 "cwv-scheduled-complete" summary event.
    expect(syncRows.map((r) => r.type)).toEqual([
      "cwv-run",
      "cwv-run",
      "cwv-scheduled-complete",
    ]);
    const summary = syncRows[2]!;
    expect(summary.metadata).toEqual(
      expect.objectContaining({ pages_sampled: 2, avg_performance_score: 92 }),
    );
    expect(redisMocks.publish).toHaveBeenCalledTimes(3);

    const projectRows = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(projectRows[0]!.updatedAt).toEqual(FIXED_NOW);
  });

  it("no pages in project: returns pagesProcessed:0/cwvRuns:[] and skips BOTH the projects.updatedAt touch and the summary event entirely (early return)", async () => {
    const before = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    const beforeUpdatedAt = before[0]!.updatedAt;

    const result = await processCwvScheduled({
      data: { projectId, triggeredBy: "cron" },
    });

    // RE-RECORDED (spec 3.3). "No pages to measure" is not a successful
    // measurement run, and calling it one is exactly the two-bucket
    // accounting the review found: the totals stayed internally consistent
    // and the outcome was invisible. `skipped` + a reason matches what
    // unassigned-keyword-derive already returns for its own no-op.
    expect(result).toEqual({
      status: "skipped",
      reason: "no-pages",
      projectId,
      pagesProcessed: 0,
      pagesFailed: 0,
      cwvRuns: [],
    });

    const syncRows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(syncRows).toHaveLength(0); // no "cwv-scheduled-complete" published on the empty-pages path

    const after = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(after[0]!.updatedAt).toEqual(beforeUpdatedAt); // NOT touched — early return skips the update block
  });

  // -------------------------------------------------------------------
  // Page selection: ordering + hard cap of 5, both edges
  // -------------------------------------------------------------------

  describe("page selection", () => {
    it("orders by lastSeenDate DESC with no staleness cutoff at all — a page last seen a year ago is still selected if it ranks in the top 5", async () => {
      const recent = await makePage({
        projectId,
        url: "https://example.com/recent",
        lastSeenDate: "2026-07-14",
      });
      const stale = await makePage({
        projectId,
        url: "https://example.com/stale",
        lastSeenDate: "2024-01-01",
      });
      stubBrowserlessAnyPage();

      const result = await processCwvScheduled({
        data: { projectId, triggeredBy: "cron" },
      });
      expect(result.pagesProcessed).toBe(2);

      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, projectId));
      expect(runs.map((r) => r.pageId).sort()).toEqual(
        [recent.id, stale.id].sort(),
      );
    });

    it("hard cap boundary: exactly 5 candidate pages -> all 5 processed; a 6th (oldest lastSeenDate) is silently dropped", async () => {
      const created: { id: number; url: string }[] = [];
      for (let i = 1; i <= 6; i++) {
        const page = await makePage({
          projectId,
          url: `https://example.com/cap-${i}`,
          // p1 is the most recent, p6 the oldest.
          lastSeenDate: `2026-07-${String(20 - i).padStart(2, "0")}`,
        });
        created.push({ id: page.id, url: page.url });
      }
      stubBrowserlessAnyPage();

      const result = await processCwvScheduled({
        data: { projectId, triggeredBy: "cron" },
      });
      expect(result.pagesProcessed).toBe(5);

      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, projectId));
      expect(runs).toHaveLength(5);
      const processedIds = new Set(runs.map((r) => r.pageId));
      expect(processedIds.has(created[5]!.id)).toBe(false); // cap-6, oldest, dropped
      for (let i = 0; i < 5; i++) {
        expect(processedIds.has(created[i]!.id)).toBe(true); // cap-1..cap-5 all kept
      }
    });

    it("(pinned as-is) NULL lastSeenDate pages sort FIRST under `desc(lastSeenDate)` (Postgres's default NULLS FIRST for DESC) — with a cap of 5, two undated pages push out the two OLDEST dated pages instead of being deprioritized as 'unknown recency'", async () => {
      const undated1 = await makePage({
        projectId,
        url: "https://example.com/undated-1",
        lastSeenDate: null,
      });
      const undated2 = await makePage({
        projectId,
        url: "https://example.com/undated-2",
        lastSeenDate: null,
      });
      const dates = [
        "2026-07-14",
        "2026-07-13",
        "2026-07-12",
        "2026-07-11",
        "2026-07-10",
      ];
      const datedPages = [];
      for (let i = 0; i < dates.length; i++) {
        datedPages.push(
          await makePage({
            projectId,
            url: `https://example.com/dated-${i}`,
            lastSeenDate: dates[i],
          }),
        );
      }
      stubBrowserlessAnyPage();

      const result = await processCwvScheduled({
        data: { projectId, triggeredBy: "cron" },
      });
      expect(result.pagesProcessed).toBe(5);

      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, projectId));
      const processedIds = new Set(runs.map((r) => r.pageId));
      // Both NULL-dated pages are selected...
      expect(processedIds.has(undated1.id)).toBe(true);
      expect(processedIds.has(undated2.id)).toBe(true);
      // ...at the expense of the two OLDEST dated pages (2026-07-11, 2026-07-10).
      expect(processedIds.has(datedPages[3]!.id)).toBe(false);
      expect(processedIds.has(datedPages[4]!.id)).toBe(false);
      // The 3 most-recent dated pages survive.
      expect(processedIds.has(datedPages[0]!.id)).toBe(true);
      expect(processedIds.has(datedPages[1]!.id)).toBe(true);
      expect(processedIds.has(datedPages[2]!.id)).toBe(true);
    });
  });

  // -------------------------------------------------------------------
  // Null vs zero vs undefined metrics (same `|| null` pattern as on-discovery)
  // -------------------------------------------------------------------

  describe("metric of exactly 0 vs a genuinely absent metric", () => {
    it("RE-RECORDED: a genuine metric of exactly 0 is stored as 0 in cwv_runs, distinguishable from a metric absent from the response", async () => {
      const pageZero = await makePage({
        projectId,
        url: "https://example.com/zero",
      });
      stubBrowserlessAnyPage(
        fullMetricsBody({
          metrics: { lcp: 0, fid: 0, cls: 0, inp: 0, fcp: 0 },
        }),
      );
      await processCwvScheduled({ data: { projectId, triggeredBy: "cron" } });
      const rowsZero = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, pageZero.id));
      // RE-RECORDED 2026-07-28: `?? null` replaced `|| null`, so a real 0
      // survives. The absent case below is still null — that contrast is the
      // whole point of the fix.
      expect(rowsZero[0]).toEqual(
        expect.objectContaining({ lcp: 0, fid: 0, cls: 0, inp: 0, fcp: 0 }),
      );

      await truncateAll();
      const user = await makeUser({
        id: testUserId,
        email: "cwv-scheduled@example.com",
      });
      const project = await makeProject({
        userId: user.id,
        cuid: "test-cwv-scheduled-project",
      });
      const pageAbsent = await makePage({
        projectId: project.id,
        url: "https://example.com/absent",
      });
      stubBrowserlessAnyPage(fullMetricsBody({ metrics: {} }));
      await processCwvScheduled({
        data: { projectId: project.id, triggeredBy: "cron" },
      });
      const rowsAbsent = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, pageAbsent.id));
      expect(rowsAbsent[0]).toEqual(
        expect.objectContaining({
          lcp: null,
          fid: null,
          cls: null,
          inp: null,
          fcp: null,
        }),
      );
    });
  });

  // -------------------------------------------------------------------
  // Per-page failure: accounting gap
  // -------------------------------------------------------------------

  describe("per-page failure does not abort the batch", () => {
    it("(pinned as-is/accounting gap) one page's Browserless call fails: loop continues to the next page; the failed page gets NO cwv_runs row and NO cwv-run event, yet is still counted in pagesProcessed and appears in the returned array with an `error` string — no separate failure count exists anywhere", async () => {
      const ok = await makePage({
        projectId,
        url: "https://example.com/ok",
        lastSeenDate: "2026-07-10",
      });
      const broken = await makePage({
        projectId,
        url: "https://example.com/broken",
        lastSeenDate: "2026-07-09",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (!url.startsWith("http://browserless.test/performance")) {
            throw new Error(`Unexpected fetch: ${url}`);
          }
          // Route by validateUrlMock's per-page override below instead of URL,
          // since both pages hit the identical Browserless endpoint.
          return browserlessResponse(fullMetricsBody());
        }),
      );
      validateUrlMock.mockImplementation(async (url: string) => {
        if (url === "https://example.com/broken") {
          throw new MockUrlValidationError("blocked", "PRIVATE_IP_DETECTED");
        }
        return { valid: true, pinnedIp: "203.0.113.10" };
      });

      const result = await processCwvScheduled({
        data: { projectId, triggeredBy: "cron" },
      });

      // Both pages counted in pagesProcessed, even though one failed outright.
      expect(result.pagesProcessed).toBe(2);
      const cwvRunResults = result.cwvRuns as Array<Record<string, unknown>>;
      const okEntry = cwvRunResults.find((r) => r.pageId === ok.id)!;
      const brokenEntry = cwvRunResults.find((r) => r.pageId === broken.id)!;
      expect(okEntry).toEqual(
        expect.objectContaining({
          pageId: ok.id,
          cwvRunId: expect.any(String),
        }),
      );
      expect(brokenEntry).toEqual(
        expect.objectContaining({
          pageId: broken.id,
          pageUrl: "https://example.com/broken",
          error: "blocked",
        }),
      );
      expect(brokenEntry.cwvRunId).toBeUndefined();

      // Re-recorded: the failed page used to exist only in the in-memory
      // result array, so a project whose every page failed wrote no cwv_runs
      // row at all and looked identical to one nobody had measured. It now
      // gets a row with null metrics, filtered out of the CWV report.
      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, projectId));
      expect(runs).toHaveLength(2);
      const okRun = runs.find((r) => r.pageId === ok.id)!;
      const brokenRun = runs.find((r) => r.pageId === broken.id)!;
      expect(okRun).toBeDefined();
      expect(brokenRun.errorMessage).toBe("blocked");

      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId))
        .orderBy(syncEvents.id);
      // Only ONE "cwv-run" event (for the ok page) + the summary — the
      // broken page's failure is not published as any kind of event.
      expect(syncRows.map((r) => r.type)).toEqual([
        "cwv-run",
        "cwv-scheduled-complete",
      ]);

      // avgPerformanceScore excludes the failed page entirely (divides by
      // successfulRuns.length, not pagesSampled.length).
      const summary = syncRows[1]!;
      expect(summary.metadata).toEqual(
        expect.objectContaining({
          pages_sampled: 2,
          avg_performance_score: 92,
        }),
      );
    });

    // RE-RECORDED (spec 3.2 + 3.3), and this one is the finding itself: a run
    // where every single page failed used to return `status: "success"` and
    // write no `cwv_runs` row at all. Both halves are fixed — the outcome is
    // now named `failed` with a `pagesFailed` count, and each failed page
    // leaves a null-metric row so the failure is in the database rather than
    // only in a rejected in-memory array. It still does not throw: one broken
    // page must not cost the other four their measurement.
    it("ALL sampled pages fail: status is 'failed' with a pagesFailed count, a failure row per page, avg_performance_score null, and still NO throw", async () => {
      await makePage({ projectId, url: "https://example.com/all-broken-1" });
      await makePage({ projectId, url: "https://example.com/all-broken-2" });
      validateUrlMock.mockRejectedValue(
        new MockUrlValidationError("blocked", "PRIVATE_IP_DETECTED"),
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("fetch must not be called");
        }),
      );

      const result = await processCwvScheduled({
        data: { projectId, triggeredBy: "cron" },
      });
      expect(result.status).toBe("failed");
      expect(result.pagesProcessed).toBe(2);
      expect(result.pagesFailed).toBe(2);

      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, projectId));
      expect(runs).toHaveLength(2);
      expect(runs.every((row) => row.errorMessage !== null)).toBe(true);
      // Null metrics, never zeroes: `getCwvReport` reads `row.lcp ?? 0` and
      // 0 scores "good" on every vital.
      expect(runs.every((row) => row.lcp === null)).toBe(true);

      // ...and none of them reaches the report.
      const reportRows =
        await cwvRunRepo.listByProjectIdOrderedByCapturedAtDesc(projectId);
      expect(reportRows).toHaveLength(0);

      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId));
      expect(syncRows).toHaveLength(1); // only the summary event, zero cwv-run events
      expect(syncRows[0]!.metadata).toEqual(
        expect.objectContaining({ avg_performance_score: null }),
      );
    });
  });

  // -------------------------------------------------------------------
  // Idempotency: append-only, no upsert
  // -------------------------------------------------------------------

  it("idempotency: running the same project twice appends a NEW cwv_runs row per page each time, never upserting", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/repeat",
    });
    stubBrowserlessAnyPage();

    await processCwvScheduled({ data: { projectId, triggeredBy: "cron" } });
    await processCwvScheduled({ data: { projectId, triggeredBy: "cron" } });

    const runs = await db
      .select()
      .from(cwvRuns)
      .where(eq(cwvRuns.pageId, page.id));
    expect(runs).toHaveLength(2);
  });

  // -------------------------------------------------------------------
  // Clock: JS fake-timer Date vs Postgres DEFAULT now(), pinned side by side
  // -------------------------------------------------------------------

  describe("clock", () => {
    it("cwv_runs.capturedAt tracks Postgres's real now(); projects.updatedAt tracks the faked JS clock exactly — same processor, opposite behaviour", async () => {
      await makePage({ projectId, url: "https://example.com/clock" });
      stubBrowserlessAnyPage();

      const realNowMs = performance.timeOrigin + performance.now();
      await processCwvScheduled({ data: { projectId, triggeredBy: "cron" } });

      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, projectId));
      const capturedAt = runs[0]!.capturedAt as unknown as Date;
      expect(capturedAt.getTime()).not.toBe(FIXED_NOW.getTime());
      expect(Math.abs(capturedAt.getTime() - realNowMs)).toBeLessThan(60_000);

      const projectRows = await db
        .select()
        .from(projects)
        .where(eq(projects.id, projectId));
      expect(projectRows[0]!.updatedAt).toEqual(FIXED_NOW);
    });
  });

  // -------------------------------------------------------------------
  // Job state: throw vs UnrecoverableError
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    // RE-RECORDED (spec 3.1). A deleted project never comes back. This runs
    // on a monthly cron, so a retrying job could outlive the project itself.
    // It now dead-letters via `missingRow` (server/workers/lib/job-failures.ts);
    // message unchanged, `UnrecoverableError extends Error`, only the retry
    // behaviour moved. The "writes no cwv_runs row" half is unchanged.
    it("project not found: throws UnrecoverableError so BullMQ dead-letters instead of retrying", async () => {
      const nonExistentProjectId = 999_888;
      await expect(
        processCwvScheduled({
          data: { projectId: nonExistentProjectId, triggeredBy: "cron" },
        }),
      ).rejects.toThrow(`Project ${nonExistentProjectId} not found`);

      try {
        await processCwvScheduled({
          data: { projectId: nonExistentProjectId, triggeredBy: "cron" },
        });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(UnrecoverableError);
      }

      const runs = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.projectId, nonExistentProjectId));
      expect(runs).toHaveLength(0);
    });
  });
});
