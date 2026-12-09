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
import { projectRenderingEvents, projects } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makePage, makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processRenderingDetection before it is rewired onto the service layer.
 * Do not "fix" anything found here; a bug pinned as-is is reported
 * separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * THE HEADLINE FINDING — sampleProjectUrls always throws, always caught
 * ---------------------------------------------------------------------
 * `sampleProjectUrls` runs:
 *   db.selectDistinct({ url: pages.url }).from(pages).where(...)
 *     .orderBy(() => Math.random()).limit(sampleSize)
 *
 * `.orderBy(() => Math.random())` compiles to `ORDER BY $n` with a bound
 * numeric literal parameter (NOT a SQL expression referencing a selected
 * column). Postgres rejects that outright for a `SELECT DISTINCT` query:
 *
 *   error: for SELECT DISTINCT, ORDER BY expressions must appear in select list
 *   (verified directly against this suite's own test database, see the
 *   probe run during authoring: DrizzleQueryError / Postgres code 42P10)
 *
 * `sampleProjectUrls` wraps its query in try/catch and on ANY error just
 * `console.error`s and returns `[]` — indistinguishable from "this project
 * genuinely has zero pages". Because the throw is unconditional (it does
 * not depend on row content, page count, or project state), this collapses
 * EVERY call to `processRenderingDetection` onto the `sampledUrls.length
 * === 0` branch, for every project, always — regardless of how many pages
 * exist. That branch:
 *   - never calls fetch/validateUrl/Browserless
 *   - never calls publishProjectEvent (no progress, no completion event)
 *   - never writes to `projects` (no renderingMode/renderingDetectedAt
 *     update — the `db.update(projects)...` call sits AFTER the early
 *     return, so it and the completion event below it are dead code today)
 *   - returns `{ success: true, detectedMode: "auto", confidence: 0,
 *     signals: [], sampledUrls: [], detectionTimestamp: new Date() }`
 *
 * This is pattern A from the task brief in its purest form: "worked" and
 * "threw" are the only two buckets, and the third outcome (query construction
 * bug swallowed by a catch-all) reports as indistinguishable from the
 * legitimate "no pages yet" case — `success: true` either way, nothing in
 * monitoring shows a project's rendering mode was never detected.
 *
 * A rewrite that "fixes" `.orderBy(() => Math.random())` without deliberate
 * sign-off would suddenly start running the fetch/analyze/classify/persist
 * pipeline that has NEVER run in production for this code path — exactly
 * the silent-behavior-change the characterization task exists to catch.
 * `detectRenderingMode`'s scoring thresholds and `analyzeUrl`'s signal
 * extraction are consequently untested here: neither is exported, and the
 * only importable entry point (`processRenderingDetection`) cannot reach
 * them while this bug stands. Reported separately, not fixed.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. `globalThis.fetch` — would be the network boundary for the direct
 *    crawl and Browserless calls inside `analyzeUrl`/`fetchUrl`, stubbed
 *    via `vi.stubGlobal("fetch", ...)` exactly like the page-status-check
 *    suite. Configured here to THROW on any call, so any test that
 *    unexpectedly reaches the fetch path (i.e. the sampling bug above gets
 *    "fixed" out from under this suite) fails loudly instead of silently
 *    exercising unpinned behaviour.
 * 2. "#server/infra/outbound/url-policy" — same rationale: not currently reachable
 *    from this entry point, stubbed defensively so a real DNS lookup can
 *    never fire even if that changes.
 * 3. "ioredis" — module-wide shared mock. `#server/services/events/project-events` (imported
 *    transitively by this processor for `publishProjectEvent`) constructs
 *    `new Redis()` at module load time; real ioredis would attempt a live
 *    connection. `#server/services/events/project-events` itself is NOT mocked.
 *
 * Nothing else is mocked: `db` and `#server/db/schema` run for real.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`, TZ=UTC.
 * The returned `detectionTimestamp` is `new Date()` and tracks the faked
 * clock even on the always-taken early-return path.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const validateUrlMock = vi.hoisted(() =>
  vi.fn(async (_url: string) => ({ valid: true, pinnedIp: "203.0.113.10" })),
);

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("#server/workers/lib/browser-render", async () => ({
  renderPage: (await import("#server/test/outbound")).renderViaGlobalFetch,
}));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => {
    await validateUrlMock(url);
    return { url: new URL(url), address: "93.184.216.34" };
  },
}));

vi.mock("#server/infra/outbound/safe-fetch", async (importActual) => {
  const actual =
    await importActual<typeof import("#server/infra/outbound/safe-fetch")>();
  const { connectViaGlobalFetch } = await import("#server/test/outbound");
  return {
    ...actual,
    safeFetch: actual.createSafeFetch({ connect: connectViaGlobalFetch }),
  };
});

const { processRenderingDetection } = await import("../rendering-detect");

describeIntegration("processRenderingDetection", () => {
  const testUserId = "test-user-rendering-detect";
  let projectId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.set.mockClear();
    redisMocks.del.mockClear();
    redisMocks.get.mockClear();
    redisMocks.publish.mockClear();
    validateUrlMock.mockReset().mockResolvedValue({
      valid: true,
      pinnedIp: "203.0.113.10",
    });
    process.env.BROWSERLESS_TOKEN = "test-token";
    delete process.env.BROWSERLESS_API_KEY;
    // Sampling works now (see the re-record note at the top of the sampling
    // block below), so analyzeUrl is reachable and fetch has to answer: the
    // static crawl and Browserless /content alike.
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            "<html><head><title>t</title></head><body><p>hello</p></body></html>",
            { status: 200, headers: { "content-type": "text/html" } },
          ),
      ),
    );

    const user = await makeUser({
      id: testUserId,
      email: "rendering-detect@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-rendering-detect-project",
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
  // The always-empty-sample bug, pinned at both "should differ" edges
  // -------------------------------------------------------------------

  // RE-RECORDED 2026-07-28, deliberately.
  //
  // These three tests previously pinned a bug: sampleProjectUrls built
  // `.selectDistinct(...).orderBy(() => Math.random())`, which Drizzle compiles
  // to `ORDER BY $1`. Postgres rejects that with 42P10 on every call, the
  // surrounding catch swallowed it, and sampling returned [] for every project
  // — so rendering detection never ran, on anything, ever.
  //
  // The query now resolves the DISTINCT in a subquery and orders the result by
  // `random()`, so sampling works and the processor reaches the code the
  // feature exists for. These assertions were rewritten to match, which is why
  // they are no longer labelled "pinned as-is".

  it("samples up to sampleSize distinct URLs and actually runs detection: fetch is called, the sample is capped, and the project's renderingDetectedAt is written", async () => {
    for (let i = 0; i < 6; i++) {
      await makePage({ projectId, url: `https://example.com/page-${i}` });
    }

    const result = await processRenderingDetection({ data: { projectId } });

    expect(result.success).toBe(true);
    // Six candidates, default sampleSize of 4.
    expect(result.sampledUrls.length).toBeGreaterThan(0);
    expect(result.sampledUrls.length).toBeLessThanOrEqual(4);
    // Every sampled URL is one this project actually has.
    for (const url of result.sampledUrls) {
      expect(url).toMatch(/^https:\/\/example\.com\/page-\d$/);
    }
    // The sampling query no longer throws, so analyzeUrl is reached.
    expect(fetch).toHaveBeenCalled();

    // The update that was previously unreachable now runs.
    const projectRows = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(projectRows[0]!.renderingDetectedAt).not.toBeNull();
  });

  it("appends the detected mode to the project's rendering history once, and again only when it changes", async () => {
    await makePage({ projectId, url: "https://example.com/page-0" });
    const history = () =>
      db
        .select()
        .from(projectRenderingEvents)
        .where(eq(projectRenderingEvents.projectId, projectId))
        .orderBy(projectRenderingEvents.id);

    await processRenderingDetection({ data: { projectId } });
    const [project] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    const first = await history();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      projectId,
      renderingMode: project!.renderingMode,
      previousMode: "auto", // what the project had before the first detection
    });
    expect(first[0]!.capturedAt).toEqual(FIXED_NOW);

    // The same page gives the same mode: nothing new to record.
    await processRenderingDetection({ data: { projectId } });
    expect(await history()).toHaveLength(1);

    // The project was switched by hand; the next detection puts it back.
    const other = project!.renderingMode === "static" ? "dynamic" : "static";
    await db
      .update(projects)
      .set({ renderingMode: other })
      .where(eq(projects.id, projectId));
    await processRenderingDetection({ data: { projectId } });
    const third = await history();
    expect(third).toHaveLength(2);
    expect(third[1]).toMatchObject({
      renderingMode: project!.renderingMode,
      previousMode: other,
    });
  });

  it("project with ZERO pages still yields an empty sample — but this is now genuinely 'nothing to sample', not a swallowed query error", async () => {
    const result = await processRenderingDetection({ data: { projectId } });

    expect(result).toEqual({
      projectId,
      detectedMode: "auto",
      confidence: 0,
      signals: [],
      sampledUrls: [],
      detectionTimestamp: FIXED_NOW,
      success: true,
    });
  });

  it("the sampleSize cap is observable now: 12 candidates still yield at most 4 sampled URLs, all distinct", async () => {
    for (let i = 0; i < 12; i++) {
      await makePage({ projectId, url: `https://example.com/many-${i}` });
    }

    const result = await processRenderingDetection({ data: { projectId } });

    expect(result.sampledUrls.length).toBeLessThanOrEqual(4);
    expect(result.sampledUrls.length).toBeGreaterThan(0);
    expect(new Set(result.sampledUrls).size).toBe(result.sampledUrls.length);
  });

  it("without Browserless the job is skipped and the stored mode stays", async () => {
    delete process.env.BROWSERLESS_TOKEN;
    await makePage({ projectId, url: "https://example.com/unconfigured" });
    const [before] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));

    const result = await processRenderingDetection({ data: { projectId } });

    expect(result.status).toBe("skipped");
    expect(fetch).not.toHaveBeenCalled();
    const [after] = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(after!.renderingMode).toBe(before!.renderingMode);
    expect(after!.renderingDetectedAt).toBeNull();
  });

  // -------------------------------------------------------------------
  // Idempotency
  // -------------------------------------------------------------------

  it("running twice over the same project is idempotent in effect: same single page sampled both times, and renderingDetectedAt is written (re-recorded — it used to stay null because detection never ran)", async () => {
    await makePage({ projectId, url: "https://example.com/repeat" });

    const first = await processRenderingDetection({ data: { projectId } });
    const second = await processRenderingDetection({ data: { projectId } });

    // One candidate page, so the random sample is deterministic here.
    expect(first.sampledUrls).toEqual(["https://example.com/repeat"]);
    expect(second.sampledUrls).toEqual(first.sampledUrls);
    expect(second.detectedMode).toBe(first.detectedMode);

    const projectRows = await db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(projectRows[0]!.renderingDetectedAt).not.toBeNull();
  });

  // -------------------------------------------------------------------
  // Job state: throw vs return
  // -------------------------------------------------------------------

  describe("job state", () => {
    // RE-RECORDED (spec 3.1). This pinned the defect, not a contract: a
    // deleted project never comes back, so BullMQ retried a job that was
    // guaranteed to fail identically every time. It now dead-letters via
    // `missingRow` (server/workers/lib/job-failures.ts). The message is
    // unchanged and `UnrecoverableError extends Error`, so only the retry
    // behaviour moved.
    it("project not found: throws UnrecoverableError so BullMQ dead-letters instead of retrying", async () => {
      const nonExistentProjectId = 987_654_321;

      await expect(
        processRenderingDetection({
          data: { projectId: nonExistentProjectId },
        }),
      ).rejects.toThrow(`Project ${nonExistentProjectId} not found`);

      try {
        await processRenderingDetection({
          data: { projectId: nonExistentProjectId },
        });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(UnrecoverableError);
      }
    });

    it("an existing project (with or without pages) never throws and always returns success:true — the only failure mode this processor has today is 'project row missing'", async () => {
      const result = await processRenderingDetection({ data: { projectId } });
      expect(result.success).toBe(true);
    });
  });
});
