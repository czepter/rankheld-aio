import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages, projects, syncEvents } from "#server/db/schema.postgres";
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
 * 2. "../../lib/url-validator" — same rationale: not currently reachable
 *    from this entry point, stubbed defensively so a real DNS lookup can
 *    never fire even if that changes.
 * 3. "ioredis" — module-wide shared mock. `#server/utils/events` (imported
 *    transitively by this processor for `publishProjectEvent`) constructs
 *    `new Redis()` at module load time; real ioredis would attempt a live
 *    connection. `#server/utils/events` itself is NOT mocked.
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
  Redis: vi.fn(() => redisMocks),
}));

vi.mock("../../lib/url-validator", () => ({
  UrlValidationError: class UrlValidationError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.name = "UrlValidationError";
      this.code = code;
    }
  },
  validateUrl: validateUrlMock,
}));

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
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error(
          "fetch must not be called: sampleProjectUrls always throws internally " +
            "and returns [], so processRenderingDetection never reaches analyzeUrl",
        );
      }),
    );

    const user = await makeUser({ id: testUserId, email: "rendering-detect@example.com" });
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

  it("(pinned as-is, BUG) project with SIX candidate pages: sampleProjectUrls's DISTINCT+random-ORDER BY query throws (Postgres rejects an ORDER BY expression not in the DISTINCT select list); the error is swallowed and the run silently takes the 'no URLs' branch — no fetch, no project update, no events", async () => {
    for (let i = 0; i < 6; i++) {
      await makePage({ projectId, url: `https://example.com/page-${i}` });
    }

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

    // Dead code today: the db.update(projects)...renderingMode branch sits
    // after the early return, so it never runs.
    const projectRows = await db.select().from(projects).where(eq(projects.id, projectId));
    expect(projectRows[0]).toEqual(
      expect.objectContaining({ renderingMode: "auto", renderingDetectedAt: null }),
    );

    // No completion/progress event persisted or published.
    const eventsRows = await db.select().from(syncEvents).where(eq(syncEvents.projectId, projectId));
    expect(eventsRows).toHaveLength(0);
    expect(redisMocks.publish).not.toHaveBeenCalled();
  });

  it("(pinned as-is, BUG) project with ZERO pages produces the EXACT SAME result as the six-page project above — the sampling failure is indistinguishable from 'nothing to sample'", async () => {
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

  it("(pinned as-is) caps/sampling are unobservable: seeding pages well past the sampleSize=4 default changes nothing, because the query never returns rows to cap in the first place", async () => {
    for (let i = 0; i < 12; i++) {
      await makePage({ projectId, url: `https://example.com/many-${i}` });
    }

    const result = await processRenderingDetection({ data: { projectId } });
    expect(result.sampledUrls).toEqual([]);
    expect(result.signals).toEqual([]);
  });

  // -------------------------------------------------------------------
  // Idempotency
  // -------------------------------------------------------------------

  it("running twice over the same project is a no-op both times: no rows written, no events, same result shape", async () => {
    await makePage({ projectId, url: "https://example.com/repeat" });

    const first = await processRenderingDetection({ data: { projectId } });
    const second = await processRenderingDetection({ data: { projectId } });

    expect(first).toEqual(second);

    const projectRows = await db.select().from(projects).where(eq(projects.id, projectId));
    expect(projectRows[0]!.renderingDetectedAt).toBeNull();
  });

  // -------------------------------------------------------------------
  // Job state: throw vs return
  // -------------------------------------------------------------------

  describe("job state", () => {
    it("project not found: throws a plain Error (BullMQ retries) — never UnrecoverableError (no such import exists in this processor at all)", async () => {
      const nonExistentProjectId = 987_654_321;

      await expect(
        processRenderingDetection({ data: { projectId: nonExistentProjectId } }),
      ).rejects.toThrow(`Project ${nonExistentProjectId} not found`);

      try {
        await processRenderingDetection({ data: { projectId: nonExistentProjectId } });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).constructor.name).toBe("Error");
      }
    });

    it("an existing project (with or without pages) never throws and always returns success:true — the only failure mode this processor has today is 'project row missing'", async () => {
      const result = await processRenderingDetection({ data: { projectId } });
      expect(result.success).toBe(true);
    });
  });
});
