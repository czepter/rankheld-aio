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
import { cwvRuns, syncEvents } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makePage, makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processCwvOnDiscovery before it is rewired onto the service layer. Do not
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
 *    calls (the stand-in's POST; `createBrowserlessRequest`/
 *    `createLighthouseConfig` are pure URL/body builders with
 *    no network call of their own and are NOT mocked). Stubbed via
 *    `vi.stubGlobal("fetch", ...)`, routed by URL. An unmatched URL throws
 *    loudly so a test can't silently pass on the wrong request.
 *
 * 2. "#server/infra/outbound/url-policy" — `checkUrl` does a real `dns/promises`
 *    lookup, a real network call under plain Node/Vitest (forbidden by the
 *    task brief). Replaced with a `vi.fn()` that resolves
 *    `{ valid: true, pinnedIp: "203.0.113.10" }` by default; individual
 *    tests reconfigure it to reject with the mocked `UrlValidationError`
 *    class (re-exported from this same mock, so the processor's
 *    `error instanceof UrlValidationError` check still matches) to exercise
 *    the SSRF-rejection branch without touching DNS.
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
 * insert never overrides — same split pinned in the page-status-check and
 * t2-derive suites for their own DEFAULT now() columns. `sync_events` rows
 * are stamped from `event.timestamp`, which the processor sets from
 * `new Date().toISOString()` — that one DOES follow the faked clock.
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

const { processCwvOnDiscovery } = await import("../cwv-on-discovery");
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
      finalUrl: "https://example.com/discovered",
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

describeIntegration("processCwvOnDiscovery", () => {
  const testUserId = "test-user-cwv-on-discovery";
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
      email: "cwv-on-discovery@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-cwv-on-discovery-project",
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

  it("happy path: writes one cwv_runs row, publishes+persists a cwv-run event, and returns status/metrics/scores", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/discovered",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url.startsWith("http://browserless.test/performance")) {
          return browserlessResponse(fullMetricsBody());
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const result = await processCwvOnDiscovery({
      data: { pageId: page.id, pageUrl: "https://example.com/discovered" },
    });

    expect(result).toEqual(
      expect.objectContaining({
        status: "success",
        pageId: page.id,
        pageUrl: "https://example.com/discovered",
      }),
    );

    const rows = await db
      .select()
      .from(cwvRuns)
      .where(eq(cwvRuns.pageId, page.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        pageId: page.id,
        projectId,
        device: "mobile",
        lcp: 1200,
        fid: 12,
        cls: 0.02,
        inp: 80,
        fcp: 700,
        performanceScore: 92,
        accessibilityScore: 88,
        bestPracticesScore: 97,
        seoScore: 100,
      }),
    );
    // The run row also keeps ttfb, speed index, tbt and tti (RANKH-61); the
    // pwa score is extracted but not stored.
    expect(rows[0]).toMatchObject({ ttfb: 200, speedIndex: 1500 });

    const syncRows = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(syncRows).toHaveLength(1);
    expect(syncRows[0]).toEqual(
      expect.objectContaining({
        type: "cwv-run",
        metadata: expect.objectContaining({
          page_url: "https://example.com/discovered",
          device: "mobile",
          metrics: expect.objectContaining({
            lcp: 1200,
            fid: 12,
            cls: 0.02,
          }),
        }),
      }),
    );
    // The lab INP of 80 is stored on the run but never published.
    const published = syncRows[0]?.metadata as {
      metrics: Record<string, unknown>;
    };
    expect(published.metrics).not.toHaveProperty("inp");
    expect(redisMocks.publish).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      expect.stringContaining("cwv-run"),
    );
  });

  // -------------------------------------------------------------------
  // Null vs zero vs undefined: the `|| null` metric-extraction bug
  // -------------------------------------------------------------------

  describe("metric of exactly 0 vs a genuinely absent metric", () => {
    it("RE-RECORDED: a genuine LCP/CLS measurement of exactly 0 is stored as 0, distinguishable from a metric that was never in the response at all", async () => {
      const pageZero = await makePage({
        projectId,
        url: "https://example.com/zero-metrics",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          browserlessResponse(
            fullMetricsBody({
              metrics: { lcp: 0, fid: 0, cls: 0, inp: 0, fcp: 0 },
            }),
          ),
        ),
      );

      const result = await processCwvOnDiscovery({
        data: {
          pageId: pageZero.id,
          pageUrl: "https://example.com/zero-metrics",
        },
      });
      // RE-RECORDED 2026-07-28: `?? null` replaced `|| null`, so a genuine
      // measurement of 0 survives instead of being discarded as falsy.
      expect(result.metrics).toEqual(
        expect.objectContaining({ lcp: 0, fid: 0, cls: 0, inp: 0 }),
      );

      const rowsZero = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, pageZero.id));
      expect(rowsZero[0]).toEqual(
        expect.objectContaining({ lcp: 0, fid: 0, cls: 0, inp: 0, fcp: 0 }),
      );

      const pageAbsent = await makePage({
        projectId,
        url: "https://example.com/absent-metrics",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          browserlessResponse(fullMetricsBody({ metrics: {} })),
        ),
      );
      // RE-RECORDED 2026-08-26: a response carrying no metric at all is a
      // FAILED run, not a successful run of nulls. Storing it as success is
      // what produced 7000+ `cwv_runs` rows in production with every metric
      // and every score column NULL — which the CWV report then read as 0,
      // and 0 scores "good" on all three vitals, so 155 pages that had never
      // been measured rendered as "LCP 0.0s · Gut · 100 %".
      await expect(
        processCwvOnDiscovery({
          data: {
            pageId: pageAbsent.id,
            pageUrl: "https://example.com/absent-metrics",
          },
        }),
      ).rejects.toThrow("Lighthouse returned no metrics");

      const rowsAbsent = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, pageAbsent.id));
      // Still null metrics, and now with the reason on the row, so the report
      // (which filters `error_message IS NOT NULL`) drops it instead of
      // scoring it.
      expect(rowsAbsent[0]).toEqual(
        expect.objectContaining({
          lcp: null,
          fid: null,
          cls: null,
          inp: null,
          fcp: null,
          errorMessage: "Lighthouse returned no metrics",
        }),
      );
    });

    it("RE-RECORDED: a lighthouse performanceScore of exactly 0 is stored as 0, not collapsed to NULL", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/zero-score",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          browserlessResponse(
            fullMetricsBody({ lighthouse: { scores: { performance: 0 } } }),
          ),
        ),
      );

      await processCwvOnDiscovery({
        data: { pageId: page.id, pageUrl: "https://example.com/zero-score" },
      });

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      expect(rows[0]!.performanceScore).toBe(0);
    });
  });

  // -------------------------------------------------------------------
  // Idempotency: append-only, no upsert
  // -------------------------------------------------------------------

  it("idempotency: running the same page/job twice appends TWO cwv_runs rows, never upserting", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/repeat",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => browserlessResponse(fullMetricsBody())),
    );

    await processCwvOnDiscovery({
      data: { pageId: page.id, pageUrl: "https://example.com/repeat" },
    });
    await processCwvOnDiscovery({
      data: { pageId: page.id, pageUrl: "https://example.com/repeat" },
    });

    const rows = await db
      .select()
      .from(cwvRuns)
      .where(eq(cwvRuns.pageId, page.id));
    expect(rows).toHaveLength(2);
  });

  // -------------------------------------------------------------------
  // Clock: JS fake-timer Date vs Postgres DEFAULT now()
  // -------------------------------------------------------------------

  describe("clock", () => {
    it("cwv_runs.capturedAt is stamped by Postgres's real now(), NOT the faked JS clock; sync_events.createdAt DOES follow the faked clock", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/clock",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => browserlessResponse(fullMetricsBody())),
      );

      const realNowMs = performance.timeOrigin + performance.now();
      await processCwvOnDiscovery({
        data: { pageId: page.id, pageUrl: "https://example.com/clock" },
      });

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      const capturedAt = rows[0]!.capturedAt as unknown as Date;
      expect(capturedAt.getTime()).not.toBe(FIXED_NOW.getTime());
      expect(Math.abs(capturedAt.getTime() - realNowMs)).toBeLessThan(60_000);

      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId));
      expect((syncRows[0]!.createdAt as unknown as Date).getTime()).toBe(
        FIXED_NOW.getTime(),
      );
    });
  });

  // -------------------------------------------------------------------
  // Job state: throw vs UnrecoverableError, per error class
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    // RE-RECORDED (spec 3.1). page-discovery enqueues one CWV job per
    // discovered page, so a page deleted in between is routine -- and it can
    // never be found by trying again. `missingRow`
    // (server/workers/lib/job-failures.ts) dead-letters it now; the message is
    // unchanged and `UnrecoverableError extends Error`.
    //
    // Still no rows, and that part is NOT incidental: this is the one failure
    // path where the projectId was never resolved, so there is nothing to
    // hang a failure row on. The failure-row work of spec 3.2 covers every
    // path where the page (and therefore its project) did resolve.
    it("page not found: throws UnrecoverableError, and writes nothing — the projectId a failure row needs was never resolved", async () => {
      const nonExistentPageId = 987_654_331;
      await expect(
        processCwvOnDiscovery({
          data: {
            pageId: nonExistentPageId,
            pageUrl: "https://example.com/gone",
          },
        }),
      ).rejects.toThrow(`Page ${nonExistentPageId} not found`);

      try {
        await processCwvOnDiscovery({
          data: {
            pageId: nonExistentPageId,
            pageUrl: "https://example.com/gone",
          },
        });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(UnrecoverableError);
      }

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, nonExistentPageId));
      expect(rows).toHaveLength(0);
      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId));
      expect(syncRows).toHaveLength(0);
    });

    // RE-RECORDED (spec 3.1 + 3.2). Two changes, both deliberate. A
    // PRIVATE_IP_DETECTED validation failure describes the URL itself, not
    // the network, so it can never come good and now dead-letters
    // (`toJobError`); and the run is recorded as a FAILED cwv_runs row
    // instead of vanishing, so a page whose measurements always fail stops
    // being indistinguishable from one nobody has ever measured. The row
    // carries error_message and no metrics, and the report filters it out.
    it("SSRF URL validation rejection: dead-letters, attempts no fetch, and records a failed run rather than nothing", async () => {
      const page = await makePage({
        projectId,
        url: "http://169.254.169.254/latest/meta-data",
      });
      validateUrlMock.mockRejectedValueOnce(
        new MockUrlValidationError(
          "Resolved IP is in a private or reserved range",
          "PRIVATE_IP_DETECTED",
        ),
      );
      const fetchSpy = vi.fn(async () => {
        throw new Error("fetch must not be called");
      });
      vi.stubGlobal("fetch", fetchSpy);

      await expect(
        processCwvOnDiscovery({
          data: {
            pageId: page.id,
            pageUrl: "http://169.254.169.254/latest/meta-data",
          },
        }),
      ).rejects.toThrow("Resolved IP is in a private or reserved range");
      expect(fetchSpy).not.toHaveBeenCalled();

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.errorMessage).toContain(
        "Resolved IP is in a private or reserved range",
      );
      expect(rows[0]!.lcp).toBeNull();
      expect(rows[0]!.performanceScore).toBeNull();
    });

    // RE-RECORDED (spec 3.2): the failure is recorded rather than dropped.
    // The error class is deliberately unchanged -- a missing BROWSERLESS_TOKEN
    // is a deployment condition, not a statement about this job's input, so
    // it stays retryable.
    it("Browserless not configured: plain Error rethrown with the missing-config message, no fetch attempted, failure recorded", async () => {
      delete process.env.BROWSERLESS_TOKEN;
      delete process.env.BROWSERLESS_API_KEY;
      const page = await makePage({
        projectId,
        url: "https://example.com/no-config",
      });
      const fetchSpy = vi.fn(async () => {
        throw new Error("fetch must not be called");
      });
      vi.stubGlobal("fetch", fetchSpy);

      await expect(
        processCwvOnDiscovery({
          data: { pageId: page.id, pageUrl: "https://example.com/no-config" },
        }),
      ).rejects.toThrow(
        "BROWSERLESS_TOKEN or BROWSERLESS_API_KEY not configured",
      );
      expect(fetchSpy).not.toHaveBeenCalled();

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.errorMessage).toContain("not configured");
    });

    // RE-RECORDED (spec 3.2): failure recorded. Still a plain throw and still
    // retried -- a timeout is exactly the kind of failure a retry can win.
    it("Browserless timeout (AbortError): still a plain retryable throw, now with a failure row", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/timeout",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          const err = new Error("The operation was aborted");
          err.name = "AbortError";
          throw err;
        }),
      );

      await expect(
        processCwvOnDiscovery({
          data: { pageId: page.id, pageUrl: "https://example.com/timeout" },
        }),
      ).rejects.toThrow("Browserless request timeout (150s)");

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.errorMessage).toContain("Browserless request timeout");
      expect(rows[0]!.lcp).toBeNull();
    });

    // RE-RECORDED (spec 3.2): failure recorded, class unchanged (retryable).
    it("Browserless non-ok HTTP response: rethrown as a plain Error carrying the status/statusText, failure row written", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/browserless-error",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => browserlessResponse({ error: "boom" }, 503)),
      );

      await expect(
        processCwvOnDiscovery({
          data: {
            pageId: page.id,
            pageUrl: "https://example.com/browserless-error",
          },
        }),
      ).rejects.toThrow("Browserless error: 503 Error");

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.errorMessage).toContain("Browserless error: 503");
    });

    // RE-RECORDED (spec 3.2) -- this is the finding itself. The old title
    // named it an accounting gap and then pinned it, which is how it survived:
    // a failed run wrote no row, no event and no counter, so "never measured"
    // and "every measurement failed" were the same state in the database and
    // no dashboard could tell them apart.
    it("a failed CWV run now leaves an audit trail: a failure row, a sync_events row and a published error event", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/silent-failure",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("connect ECONNREFUSED");
        }),
      );

      await expect(
        processCwvOnDiscovery({
          data: {
            pageId: page.id,
            pageUrl: "https://example.com/silent-failure",
          },
        }),
      ).rejects.toThrow("connect ECONNREFUSED");

      const rows = await db
        .select()
        .from(cwvRuns)
        .where(eq(cwvRuns.pageId, page.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.errorMessage).toContain("connect ECONNREFUSED");
      // Null metrics, not zeroes: a stored 0 reads as a perfect Core Web
      // Vital, and `getCwvReport` maps `row.lcp ?? 0`.
      expect(rows[0]!.lcp).toBeNull();
      expect(rows[0]!.inp).toBeNull();
      expect(rows[0]!.cls).toBeNull();

      const syncRows = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId));
      expect(syncRows).toHaveLength(1);
      expect(syncRows[0]!.type).toBe("error");
      expect(redisMocks.publish).toHaveBeenCalled();
    });

    // The failure row must not reach the CWV report: its metrics are null,
    // `getCwvReport` reads `row.lcp ?? 0`, and 0 scores "good" on every
    // vital -- so an unfiltered failure row would render a page nobody could
    // measure as a perfect one. The repository filters `error_message IS NOT
    // NULL`, and this is the assertion that would catch that filter being
    // dropped.
    it("the failure row is invisible to the CWV report", async () => {
      const page = await makePage({
        projectId,
        url: "https://example.com/report-hidden",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("connect ECONNREFUSED");
        }),
      );

      await expect(
        processCwvOnDiscovery({
          data: {
            pageId: page.id,
            pageUrl: "https://example.com/report-hidden",
          },
        }),
      ).rejects.toThrow("connect ECONNREFUSED");

      const reportRows =
        await cwvRunRepo.listByProjectIdOrderedByCapturedAtDesc(projectId);
      expect(reportRows.map((row) => row.pageId)).not.toContain(page.id);
    });
  });
});
