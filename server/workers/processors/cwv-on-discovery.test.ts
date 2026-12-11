import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class MockUrlValidationError extends Error {
    code = "PRIVATE_IP";
  }
  const returning = vi.fn(async () => [
    { cuid: "cwv_123", capturedAt: new Date("2026-12-11T10:00:00.000Z") },
  ]);
  const onConflictDoUpdate = vi.fn(async () => undefined);
  const values = vi.fn(() => ({ returning, onConflictDoUpdate }));
  const insert = vi.fn(() => ({ values }));
  const publishProjectEvent = vi.fn(async () => undefined);
  const validateUrl = vi.fn(async () => undefined);
  const runInLighthouseProcess = vi.fn();

  // sub-project 5 (workers-onto-service-layer): the processor no longer
  // calls `db.query.pages.findFirst` itself — that moved to
  // `page.repo.ts#findByIdWithProjectId`, a plain `db.select(...).where(...)
  // .limit(1)` chain (the original's `with: { project: true }` join was
  // fetched but never read, so it was dropped rather than ported — see that
  // repo function's doc comment). This select-chain mock replaces the old
  // `db.query.pages.findFirst` mock below, which no code path reads anymore.
  const selectChain = {
    from: vi.fn(() => selectChain),
    where: vi.fn(() => selectChain),
    limit: vi.fn(async () => [
      { id: 42, url: "https://example.com/", projectId: 17 },
    ]),
  };
  const select = vi.fn(() => selectChain);

  return {
    db: {
      query: {
        pages: {
          findFirst: vi.fn(async () => ({
            id: 42,
            projectId: 17,
            project: { id: 17 },
          })),
        },
      },
      select,
      insert,
    },
    insert,
    onConflictDoUpdate,
    publishProjectEvent,
    returning,
    runInLighthouseProcess,
    select,
    selectChain,
    UrlValidationError: MockUrlValidationError,
    validateUrl,
    values,
  };
});

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

vi.mock("#server/db/schema.postgres", () => ({
  cwvRuns: {},
  cwvRunDetails: {
    pageId: "cwv_run_details.page_id",
    device: "cwv_run_details.device",
  },
  pages: {
    id: "pages.id",
  },
}));

vi.mock("#server/services/events/project-events", () => ({
  // `createErrorEvent` is a real export this processor now uses on its
  // failure path; a mock missing it makes the call throw inside the
  // best-effort try/catch and the event silently not happen.
  createErrorEvent: (message: string) => ({
    type: "error",
    timestamp: "2026-07-29T00:00:00.000Z",
    metadata: { message },
  }),
  publishProjectEvent: mocks.publishProjectEvent,
}));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  UrlValidationError: mocks.UrlValidationError,
  checkUrl: mocks.validateUrl,
}));

vi.mock("../lib/lighthouse-process", () => ({
  runInLighthouseProcess: mocks.runInLighthouseProcess,
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((left: unknown, value: unknown) => ({
    operator: "eq",
    left,
    value,
  })),
}));

describe("processCwvOnDiscovery", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;
    mocks.validateUrl.mockResolvedValue(undefined);

    mocks.runInLighthouseProcess.mockResolvedValue({
      data: {
        metrics: { lcp: 1200, cls: 0.02, inp: 80, fcp: 700 },
        lighthouse: {
          scores: {
            performance: 0.92,
            accessibility: 0.88,
            "best-practices": 0.97,
            seo: 1,
          },
        },
      },
    });
  });

  it("runs Lighthouse with ghost blocking", async () => {
    const { processCwvOnDiscovery } = await import("./cwv-on-discovery");

    await processCwvOnDiscovery({
      data: {
        pageId: 42,
        pageUrl: "https://example.com/",
      },
    });

    expect(mocks.runInLighthouseProcess).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: "ws://browserless:3000/?stealth=true&blockAds=true",
        headers: { Authorization: "Bearer local-token" },
        url: "https://example.com/",
        config: expect.objectContaining({
          settings: {
            formFactor: "mobile",
            blockedUrlPatterns: expect.arrayContaining([
              "*.google-analytics.com/*",
              "*.googletagmanager.com/*",
            ]),
          },
        }),
      }),
      expect.any(AbortSignal),
    );
  });

  it("stores the failed audits of a run in the detail row of its device", async () => {
    mocks.runInLighthouseProcess.mockResolvedValue({
      data: {
        metrics: { lcp: 1200, cls: 0.02, inp: 80, fcp: 700 },
        lighthouseVersion: "13.7.0",
        categories: {
          performance: { auditRefs: [{ id: "unused-javascript" }] },
        },
        audits: {
          "unused-javascript": {
            title: "Reduce unused JavaScript",
            score: 0.3,
            scoreDisplayMode: "metricSavings",
            details: { overallSavingsMs: 300 },
          },
        },
        lighthouse: { scores: { performance: 0.9 } },
      },
    });
    const { processCwvOnDiscovery } = await import("./cwv-on-discovery");

    await processCwvOnDiscovery({
      data: { pageId: 42, pageUrl: "https://example.com/", device: "desktop" },
    });

    // The run row, then its detail row.
    expect(mocks.values).toHaveBeenCalledTimes(2);
    expect(mocks.values.mock.calls[0]?.[0]).toMatchObject({
      pageId: 42,
      device: "desktop",
      lighthouseVersion: "13.7.0",
    });
    expect(mocks.values.mock.calls[1]?.[0]).toMatchObject({
      pageId: 42,
      projectId: 17,
      device: "desktop",
      runCuid: "cwv_123",
      failedAudits: [expect.objectContaining({ id: "unused-javascript" })],
    });
    expect(mocks.onConflictDoUpdate).toHaveBeenCalledTimes(1);
    // The published event carries no lab INP.
    const event = mocks.publishProjectEvent.mock.calls.at(-1)?.[1] as {
      metadata: { device: string; metrics: Record<string, unknown> };
    };
    expect(event.metadata.device).toBe("desktop");
    expect(event.metadata.metrics).not.toHaveProperty("inp");
  });

  // RE-RECORDED (spec 3.2). This used to assert that a rejected URL wrote
  // NOTHING — no row, no event — and that was the defect, not the contract: a
  // page whose every CWV run has failed looked exactly like a page that had
  // never been measured, so no dashboard could show the difference and the
  // failures stayed invisible.
  //
  // What must still hold, and is what this test now pins: no *measurement* is
  // stored. The row written carries `errorMessage` and no metrics at all, so
  // it cannot be mistaken for a reading of zero — and the report query filters
  // `error_message IS NOT NULL` out, so it never reaches the dashboard as a
  // page scoring "good" on every vital.
  it("records a failed run for an invalid CWV URL, with no metrics on it", async () => {
    mocks.validateUrl.mockRejectedValueOnce(
      new mocks.UrlValidationError("blocked"),
    );
    const { processCwvOnDiscovery } = await import("./cwv-on-discovery");

    await expect(
      processCwvOnDiscovery({
        data: {
          pageId: 42,
          pageUrl: "http://127.0.0.1/",
        },
      }),
    ).rejects.toThrow("blocked");

    expect(mocks.values).toHaveBeenCalledTimes(1);
    const written = mocks.values.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(written).toMatchObject({
      pageId: 42,
      projectId: 17,
      errorMessage: "blocked",
    });
    // Not "lcp: 0" — absent. A stored zero would render as a perfect score.
    for (const metric of ["lcp", "fid", "inp", "cls", "fcp"]) {
      expect(written).not.toHaveProperty(metric);
    }

    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      17,
      expect.objectContaining({ type: "error" }),
    );
  });

  // Four `it.skip` stubs whose bodies were `expect(true).toBe(true)` used to
  // sit here. Each subject is covered for real elsewhere, so they are deleted
  // rather than left reading as passing tests:
  //
  // - "fetch Browserless performance metrics and store CWV run" and "extract
  //   Core Web Vitals and Lighthouse scores correctly" — the characterization
  //   suite asserts the stored `cwv_runs` row's metric and score columns
  //   against a database, which is the extraction's only observable effect.
  // - "handle SSRF protection via URL validation" — the SSRF test directly
  //   above, plus server/workers/lib/__tests__/url-validator.test.ts, which
  //   covers rejection, TOCTOU pinning and per-hop redirect re-validation
  //   without a real DNS lookup. This stub was the one the review singled
  //   out: it claimed to cover the exact hole that was open in production.
  // - "retry on Browserless timeout with exponential backoff" — the retry
  //   policy is enqueue configuration, not processor logic, and
  //   page-discovery.characterization.itest.ts pins it where it is actually
  //   set (`attempts: 3`, `backoff: { type: "exponential", delay: 2000 }`).
});
