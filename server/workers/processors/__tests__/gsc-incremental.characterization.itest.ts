import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  gscDailyQueryPage,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyPageCountry,
  keywordQueries,
  projectGscProperties,
  syncEvents,
  syncJobs,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processGscIncremental before it is rewired onto the service layer.
 * Do not "fix" anything found here; a bug pinned as-is is reported
 * separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "../../lib/gsc-client" — the ONLY network boundary. `GscClient` is
 *    replaced with a class whose `query()` is `gscQueryMock`, a
 *    `vi.fn()` configured per test. `GscClientError` and
 *    `isGscReauthorizationRequiredError` are re-exported from the real
 *    module untouched, because the processor does
 *    `err instanceof GscClientError` — swapping that class out from
 *    under the real one would break every error-classification branch.
 *    Shape returned by the mocked `query()`: `GscQueryRow[]`, i.e.
 *    `{ keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[]`.
 *
 * 2. "#server/utils/gsc-oauth" — `decryptToken` is stubbed to the
 *    identity function. This is "the auth path" the task brief calls
 *    out: real AES-GCM decryption requires `GSC_TOKEN_ENC_KEY`, which
 *    the factories' plaintext `"test-access"/"test-refresh"` values are
 *    not valid ciphertext for. The processor never inspects the
 *    decrypted value itself (it only forwards it into `GscClient`,
 *    which is also mocked), so identity is a faithful stand-in.
 *
 * 3. "ioredis" — replaced module-wide with a single shared mock object
 *    (`redisMocks`: `set`, `del`, `get`, `publish`, all `vi.fn()`).
 *    This covers BOTH `redis` instances that get constructed in this
 *    module graph: the processor's own lock client
 *    (`gsc-incremental-lock:<propertyId>`) and
 *    `#server/services/events/project-events`'s publish client — both call `new Redis()`
 *    from "ioredis", and the mock constructor returns the same
 *    function references every time, so `redisMocks.set`/`.del` proves
 *    lock behaviour and `redisMocks.publish` proves the pub/sub side of
 *    `publishProjectEvent`. `#server/services/events/project-events` itself is NOT
 *    mocked — `recordProjectSyncEvent`'s write to `sync_events` runs
 *    for real against the test database, which is what lets this test
 *    assert on persisted rows rather than a mock's call args.
 *
 * 4. "../../queues" — `queues.unassignedKeywordDerive.add` is a `vi.fn()`.
 *    Real BullMQ `Queue` objects need a working Redis connection with
 *    the full ioredis surface (duplicate(), etc.); the "ioredis" mock
 *    above does not provide that, so a real Queue would hang/throw if
 *    exercised through it. Mocking the queues module directly avoids
 *    that entirely and lets the test assert on job name/payload/opts.
 *
 * 5. "../../lib/gsc-auth-expired-notification" — `notifyGscAuthExpired` is
 *    a `vi.fn()`. It has its own (already covered elsewhere) dedupe +
 *    email-send behaviour; this test only needs to prove the processor
 *    calls it with the right arguments on the AUTH_ERROR path.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })` pins
 * `new Date()` to 2026-07-15T12:00:00.000Z, matching the rest of the
 * integration suite. The 5-day incremental window is computed from
 * this instant with plain `Date#setDate` arithmetic (not UTC-explicit
 * arithmetic), so pinning the clock is what makes the date strings
 * asserted below deterministic. The project runs with TZ=UTC.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");
// endDate = FIXED_NOW, startDate = FIXED_NOW - 5 days (Date#setDate arithmetic).
const EXPECTED_START_DATE = "2026-07-10";
const EXPECTED_END_DATE = "2026-07-15";

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const gscQueryMock = vi.hoisted(() => vi.fn());
const notifyGscAuthExpiredMock = vi.hoisted(() =>
  vi.fn(async () => ({ status: "sent" })),
);
const unassignedKeywordDeriveAddMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "job-1" })),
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

vi.mock("#server/utils/gsc-oauth", () => ({
  decryptToken: vi.fn(async (value: string) => value),
}));

vi.mock("../../lib/gsc-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/gsc-client")>();
  return {
    ...actual,
    GscClient: vi.fn(function () {
      return {
        query: gscQueryMock,
      };
    }),
  };
});

vi.mock("../../lib/gsc-auth-expired-notification", () => ({
  notifyGscAuthExpired: notifyGscAuthExpiredMock,
}));

vi.mock("../../queues", () => ({
  queues: {
    unassignedKeywordDerive: { add: unassignedKeywordDeriveAddMock },
    pageDiscovery: { add: vi.fn() },
  },
}));

// Imported AFTER the mocks above so the module graph picks them up.
const { processGscIncremental } = await import("../gsc-incremental");
const { GscClientError } = await import("../../lib/gsc-client");

type MockJob = {
  id: string;
  data: { projectGscPropertyId: number; projectId: number };
  updateProgress: (progress: number) => Promise<void>;
};

function makeJob(overrides: Partial<MockJob["data"]>, id = "job-1"): MockJob {
  return {
    id,
    data: { projectGscPropertyId: 0, projectId: 0, ...overrides },
    updateProgress: vi.fn(async () => undefined),
  };
}

/** One row per level, all dated inside the pinned 5-day window. */
function rowsForLevel(level: string) {
  const date = "2026-07-12";
  switch (level) {
    case "daily":
      return [
        { keys: [date], clicks: 10, impressions: 100, ctr: 0.1, position: 5.5 },
      ];
    case "daily_query":
      return [
        {
          keys: [date, "rankheld"],
          clicks: 3,
          impressions: 40,
          ctr: 0.075,
          position: 8.2,
        },
      ];
    case "daily_page":
      return [
        {
          keys: [date, "https://example.com/pricing"],
          clicks: 4,
          impressions: 50,
          ctr: 0.08,
          position: 6.1,
        },
      ];
    case "daily_query_page":
      return [
        {
          keys: [date, "rankheld", "https://example.com/pricing"],
          clicks: 2,
          impressions: 20,
          ctr: 0.1,
          position: 4.4,
        },
      ];
    case "daily_country":
      return [
        {
          keys: [date, "deu"],
          clicks: 5,
          impressions: 60,
          ctr: 0.083,
          position: 7.3,
        },
      ];
    case "daily_query_country":
      return [
        {
          keys: [date, "rankheld", "deu"],
          clicks: 1,
          impressions: 10,
          ctr: 0.1,
          position: 3.3,
        },
      ];
    case "daily_page_country":
      return [
        {
          keys: [date, "https://example.com/pricing", "deu"],
          clicks: 1,
          impressions: 15,
          ctr: 0.066,
          position: 9.9,
        },
      ];
    default:
      return [];
  }
}

/** Default happy-path stub: one page of rows per level, then empty. */
function stubHappyPath() {
  gscQueryMock.mockImplementation(
    async (
      _propertyUrl: string,
      level: string,
      _startDate: string,
      _endDate: string,
      startRow: number,
    ) => {
      if (startRow > 0) return [];
      return rowsForLevel(level);
    },
  );
}

describeIntegration("processGscIncremental", () => {
  const testUserId = "test-user-gsc-incremental";
  let projectId: number;
  let propertyId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.set.mockReset().mockResolvedValue("OK");
    redisMocks.del.mockReset().mockResolvedValue(1);
    redisMocks.get.mockReset().mockResolvedValue(null);
    redisMocks.publish.mockReset().mockResolvedValue(1);
    gscQueryMock.mockReset();
    notifyGscAuthExpiredMock.mockClear();
    unassignedKeywordDeriveAddMock.mockClear();

    await makeUser({ id: testUserId, email: "gsc-incremental@example.com" });
    const project = await makeProject({
      userId: testUserId,
      cuid: "test-gsc-incremental-project",
      rootUrl: "https://example.com",
    });
    projectId = project.id;
    const property = await makeGscProperty({
      projectId,
      userId: testUserId,
      propertyUrl: "sc-domain:example.com",
    });
    propertyId = property.id;

    await db.insert(syncJobs).values({
      cuid: "test-gsc-incremental-job",
      projectId,
      projectGscPropertyId: propertyId,
      kind: "gsc-incremental",
      status: "queued",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("writes one row per hypertable level, requests the pinned 5-day UTC window, refreshes keyword queries, enqueues unassigned-keyword-derive, marks the property/job completed, releases the lock, and returns {success:true} without throwing (BullMQ will NOT retry)", async () => {
    stubHappyPath();
    const job = makeJob({ projectGscPropertyId: propertyId, projectId });

    const result = await processGscIncremental(job as never);

    expect(result).toEqual({ success: true });

    // Every query() call requested exactly the pinned 5-day window.
    for (const call of gscQueryMock.mock.calls) {
      const [propertyUrl, , startDate, endDate] = call;
      expect(propertyUrl).toBe("sc-domain:example.com");
      expect(startDate).toBe(EXPECTED_START_DATE);
      expect(endDate).toBe(EXPECTED_END_DATE);
    }
    const levelsQueried = gscQueryMock.mock.calls
      .filter((call) => call[4] === 0)
      .map((call) => call[1]);
    expect(new Set(levelsQueried)).toEqual(
      new Set([
        "daily",
        "daily_query",
        "daily_page",
        "daily_query_page",
        "daily_country",
        "daily_query_country",
        "daily_page_country",
      ]),
    );

    const daily = await db
      .select()
      .from(gscDaily)
      .where(eq(gscDaily.projectGscPropertyId, propertyId));
    expect(daily).toEqual([
      expect.objectContaining({
        date: "2026-07-12",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 5.5,
      }),
    ]);

    const dailyQuery = await db
      .select()
      .from(gscDailyQuery)
      .where(eq(gscDailyQuery.projectGscPropertyId, propertyId));
    expect(dailyQuery).toEqual([
      expect.objectContaining({
        date: "2026-07-12",
        query: "rankheld",
        clicks: 3,
      }),
    ]);

    const dailyPage = await db
      .select()
      .from(gscDailyPage)
      .where(eq(gscDailyPage.projectGscPropertyId, propertyId));
    expect(dailyPage).toEqual([
      expect.objectContaining({
        date: "2026-07-12",
        pageUrl: "https://example.com/pricing",
        pageId: null,
        clicks: 4,
      }),
    ]);

    const dailyQueryPage = await db
      .select()
      .from(gscDailyQueryPage)
      .where(eq(gscDailyQueryPage.projectGscPropertyId, propertyId));
    expect(dailyQueryPage).toHaveLength(1);

    const dailyCountry = await db
      .select()
      .from(gscDailyCountry)
      .where(eq(gscDailyCountry.projectGscPropertyId, propertyId));
    expect(dailyCountry).toEqual([
      expect.objectContaining({
        date: "2026-07-12",
        country: "deu",
        clicks: 5,
      }),
    ]);

    const dailyQueryCountry = await db
      .select()
      .from(gscDailyQueryCountry)
      .where(eq(gscDailyQueryCountry.projectGscPropertyId, propertyId));
    expect(dailyQueryCountry).toHaveLength(1);

    const dailyPageCountry = await db
      .select()
      .from(gscDailyPageCountry)
      .where(eq(gscDailyPageCountry.projectGscPropertyId, propertyId));
    expect(dailyPageCountry).toHaveLength(1);

    // refreshProjectKeywordQueriesForProject ran for real against the rows
    // this run just wrote (daily_query + daily_query_page both feed it).
    const keywordQueryRows = await db
      .select()
      .from(keywordQueries)
      .where(eq(keywordQueries.projectId, projectId));
    // NOTE (pinned as-is, not a bug in either processor under test):
    // refreshProjectKeywordQueriesFromGsc's INSERT only ever writes
    // query/normalizedQuery/firstSeenDate/lastSeenDate — the target-page
    // fields buildProjectKeywordQueryMetadata computes are silently
    // dropped, so targetPageId/targetPageUrl stay null even though a page
    // match existed in gsc_daily_query_page. This lives in
    // #server/utils/project-keyword-queries.ts, a shared helper outside
    // this task's two-file scope, so it is recorded here rather than fixed.
    expect(keywordQueryRows).toEqual([
      expect.objectContaining({
        query: "rankheld",
        normalizedQuery: "rankheld",
        targetPageId: null,
        targetPageUrl: null,
      }),
    ]);

    // Job state: syncJobs row for kind "gsc-incremental" is completed.
    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows).toHaveLength(1);
    expect(jobRows[0]).toEqual(
      expect.objectContaining({
        kind: "gsc-incremental",
        status: "completed",
        payload: expect.objectContaining({
          windowDays: 5,
          percentComplete: 100,
          totalRowsWritten: 7,
        }),
      }),
    );

    const propertyRow = await db
      .select()
      .from(projectGscProperties)
      .where(eq(projectGscProperties.id, propertyId));
    expect(propertyRow[0]).toEqual(
      expect.objectContaining({ lastSyncStatus: "completed" }),
    );
    expect(propertyRow[0]!.lastSyncAt).not.toBeNull();

    // Completion event persisted to sync_events.
    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    const completeEvent = events.find(
      (e) => e.type === "gsc-incremental-complete",
    );
    expect(completeEvent).toBeDefined();
    expect(completeEvent!.metadata).toEqual(
      expect.objectContaining({ rows_written: 7, property_id: propertyId }),
    );
    // publishProjectEvent also published to Redis for every progress + completion event.
    expect(redisMocks.publish).toHaveBeenCalled();

    // unassigned-keyword-derive enqueued with the same pinned window.
    expect(unassignedKeywordDeriveAddMock).toHaveBeenCalledWith(
      `unassigned-keyword-derive-${propertyId}`,
      {
        projectId,
        projectGscPropertyId: propertyId,
        startDate: EXPECTED_START_DATE,
        endDate: EXPECTED_END_DATE,
        triggeredBy: "gsc-incremental",
      },
      // RE-RECORDED: the fan-out no longer restates retry/retention. Both are
      // the target queue's defaultJobOptions now (server/workers/queues.ts),
      // which is also where the fan-out's retry semantics are now asserted.
    );

    // Lock acquired and released.
    expect(redisMocks.set).toHaveBeenCalledWith(
      `gsc-incremental-lock:${propertyId}`,
      job.id,
      "NX",
      "EX",
      900,
    );
    expect(redisMocks.del).toHaveBeenCalledWith(
      `gsc-incremental-lock:${propertyId}`,
    );
  });

  it("upserts gsc_daily on re-run instead of inserting a duplicate row (dedup path)", async () => {
    gscQueryMock.mockImplementation(
      async (
        _url: string,
        level: string,
        _s: string,
        _e: string,
        startRow: number,
      ) => {
        if (startRow > 0) return [];
        if (level !== "daily") return [];
        return [
          {
            keys: ["2026-07-12"],
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 5.5,
          },
        ];
      },
    );

    await processGscIncremental(
      makeJob(
        { projectGscPropertyId: propertyId, projectId },
        "job-1",
      ) as never,
    );

    // Second run reports different metrics for the SAME date.
    gscQueryMock.mockImplementation(
      async (
        _url: string,
        level: string,
        _s: string,
        _e: string,
        startRow: number,
      ) => {
        if (startRow > 0) return [];
        if (level !== "daily") return [];
        return [
          {
            keys: ["2026-07-12"],
            clicks: 25,
            impressions: 250,
            ctr: 0.1,
            position: 3.1,
          },
        ];
      },
    );
    await processGscIncremental(
      makeJob(
        { projectGscPropertyId: propertyId, projectId },
        "job-2",
      ) as never,
    );

    const rows = await db
      .select()
      .from(gscDaily)
      .where(eq(gscDaily.projectGscPropertyId, propertyId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        date: "2026-07-12",
        clicks: 25,
        impressions: 250,
        position: 3.1,
      }),
    );
  });

  it("RE-RECORDED: returns {status:'skipped', reason:'lock_exists'} without calling the GSC client, and no longer deletes the lock key it never acquired", async () => {
    redisMocks.set.mockResolvedValueOnce(null); // NX fails: lock already held by another job
    const job = makeJob({ projectGscPropertyId: propertyId, projectId });

    const result = await processGscIncremental(job as never);

    expect(result).toEqual({ status: "skipped", reason: "lock_exists" });
    expect(gscQueryMock).not.toHaveBeenCalled();
    // RE-RECORDED 2026-07-28: the finally block used to DEL unconditionally,
    // so the job that FAILED to acquire released the lock the running job was
    // still holding — the dedup did not dedup. It is now guarded on having
    // actually taken the lock.
    expect(redisMocks.del).not.toHaveBeenCalledWith(
      `gsc-incremental-lock:${propertyId}`,
    );

    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    // Status update never ran — the seeded row is still "queued".
    expect(jobRows[0]!.status).toBe("queued");
  });

  it("on a RATE_LIMIT GscClientError: persists a failed job + error event, then rethrows a wrapped Error so BullMQ retries with backoff", async () => {
    const { GscClientError: RealGscClientError } =
      await import("../../lib/gsc-client");
    gscQueryMock.mockRejectedValueOnce(
      new RealGscClientError("quota exhausted", "RATE_LIMIT"),
    );
    const job = makeJob({ projectGscPropertyId: propertyId, projectId });

    await expect(processGscIncremental(job as never)).rejects.toThrow(
      "RATE_LIMIT: quota exhausted",
    );

    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows[0]).toEqual(
      expect.objectContaining({
        status: "failed",
        errorMessage: "quota exhausted",
      }),
    );

    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent!.detail).toContain(
      "GSC rate limit exceeded: quota exhausted. Sync paused.",
    );

    expect(redisMocks.del).toHaveBeenCalledWith(
      `gsc-incremental-lock:${propertyId}`,
    );
  });

  it("on an AUTH_ERROR GscClientError (reauthorization required): notifies once, persists a failed job + error event, and throws UnrecoverableError so BullMQ dead-letters instead of retrying", async () => {
    gscQueryMock.mockRejectedValueOnce(
      new GscClientError(
        "Google authorization expired or was revoked. Reconnect Google Search Console.",
        "AUTH_ERROR",
      ),
    );
    const job = makeJob({ projectGscPropertyId: propertyId, projectId });

    await expect(processGscIncremental(job as never)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    expect(notifyGscAuthExpiredMock).toHaveBeenCalledWith({
      projectId,
      projectGscPropertyId: propertyId,
      trigger: "gsc-incremental",
    });

    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows[0]!.status).toBe("failed");
    expect(jobRows[0]!.errorMessage).toContain(
      "Incremental sync stopped until the connection is refreshed.",
    );
  });

  it("on a non-auth, non-rate-limit GscClientError: rethrows the ORIGINAL error unwrapped (BullMQ retries) and persists the classified message", async () => {
    gscQueryMock.mockRejectedValueOnce(
      new GscClientError("Property not found", "PROPERTY_NOT_FOUND"),
    );
    const job = makeJob({ projectGscPropertyId: propertyId, projectId });

    await expect(processGscIncremental(job as never)).rejects.toMatchObject({
      code: "PROPERTY_NOT_FOUND",
      message: "Property not found",
    });

    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent!.detail).toBe(
      "GSC error (PROPERTY_NOT_FOUND): Property not found",
    );
  });

  it("when the property row does not exist: rethrows the plain Error (retries) and never calls the GSC client", async () => {
    const job = makeJob({ projectGscPropertyId: 999_999, projectId });

    await expect(processGscIncremental(job as never)).rejects.toThrow(
      "Property 999999 not found",
    );
    expect(gscQueryMock).not.toHaveBeenCalled();
    // Lock is still acquired+released even though the property lookup failed.
    expect(redisMocks.del).toHaveBeenCalledWith("gsc-incremental-lock:999999");
  });

  it("when the property has no GSC connection: rethrows the plain Error (retries) and never calls the GSC client", async () => {
    // project_gsc_properties has a unique index on project_id ALONE, so the
    // disconnected property needs its own project.
    const otherProject = await makeProject({
      userId: testUserId,
      cuid: "test-gsc-incremental-project-no-connection",
      rootUrl: "https://no-connection.example.com",
    });
    const disconnectedProperty = await makeGscProperty({
      projectId: otherProject.id,
      propertyUrl: "sc-domain:no-connection.example.com",
      // no userId -> factory creates the property without a gsc_connections row
    });
    const job = makeJob({
      projectGscPropertyId: disconnectedProperty.id,
      projectId: otherProject.id,
    });

    await expect(processGscIncremental(job as never)).rejects.toThrow(
      `No GSC connection for property ${disconnectedProperty.id}`,
    );
    expect(gscQueryMock).not.toHaveBeenCalled();
  });
});
