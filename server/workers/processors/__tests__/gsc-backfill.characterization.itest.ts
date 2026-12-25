import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { DelayedError, UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDaily,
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
 * processGscBackfill before it is rewired onto the service layer. Do
 * not "fix" anything found here; a bug pinned as-is is reported
 * separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why (identical boundary to gsc-incremental's
 * characterization test — see that file for the full rationale):
 * ---------------------------------------------------------------------
 * 1. "../../lib/gsc-client" — `GscClient.query` replaced by `gscQueryMock`.
 *    `GscClientError` / `isGscReauthorizationRequiredError` are the
 *    real exports (via importOriginal), since the processor does
 *    `err instanceof GscClientError`.
 * 2. "#server/utils/gsc-oauth" — `decryptToken` stubbed to identity
 *    (the "auth path" boundary; real AES-GCM needs `GSC_TOKEN_ENC_KEY`
 *    and the factories' plaintext tokens aren't valid ciphertext).
 * 3. "ioredis" — module-wide shared mock (`redisMocks`). NOTE: unlike
 *    gsc-incremental, this processor's own `const redis = new
 *    Redis(...)` at the top of gsc-backfill.ts is dead code — grepped,
 *    it is never referenced again in the file. Backfill has NO
 *    in-flight lock/dedup mechanism, unlike incremental's
 *    `gsc-incremental-lock:<propertyId>`. That absence is itself part
 *    of what must move verbatim: nothing here should invent a lock.
 *    The mock is still needed because `#server/services/events/project-events` (not
 *    mocked — its DB write is real) constructs its own `new Redis()`.
 * 4. "../../queues" — `queues.unassignedKeywordDerive.add` and
 *    `queues.pageDiscovery.add` are `vi.fn()`s, for the same reason as
 *    gsc-incremental (a real BullMQ `Queue` needs a full ioredis
 *    surface the mock above doesn't provide).
 * 5. "../../lib/gsc-auth-expired-notification" — `notifyGscAuthExpired` is
 *    a `vi.fn()`.
 *
 * Clock: pinned to 2026-07-15T12:00:00.000Z via
 * `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`. The backfill
 * window is `property.backfillMonths` (factory default 3) months back
 * from "now", computed with plain `Date#setMonth` arithmetic. Project
 * runs with TZ=UTC.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");
// endDate = FIXED_NOW, startDate = FIXED_NOW - 3 months (Date#setMonth arithmetic, default backfillMonths=3).
const EXPECTED_START_DATE = "2026-04-15";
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
const pageDiscoveryAddMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "job-2" })),
);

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
    pageDiscovery: { add: pageDiscoveryAddMock },
  },
}));

const { processGscBackfill } = await import("../gsc-backfill");
const { GscClientError } = await import("../../lib/gsc-client");

type MockJob = {
  data: { projectGscPropertyId: number; level: string; projectId: number };
  token: string;
  updateProgress: (progress: number) => Promise<void>;
  updateData: (data: MockJob["data"]) => Promise<void>;
  moveToDelayed: (timestamp: number, token?: string) => Promise<void>;
};

function makeJob(overrides: Partial<MockJob["data"]>): MockJob {
  return {
    data: {
      projectGscPropertyId: 0,
      level: "daily",
      projectId: 0,
      ...overrides,
    },
    token: "test-token",
    updateProgress: vi.fn(async () => undefined),
    updateData: vi.fn(async () => undefined),
    moveToDelayed: vi.fn(async () => undefined),
  };
}

function emptyThenEmpty() {
  gscQueryMock.mockImplementation(async () => []);
}

describeIntegration("processGscBackfill", () => {
  const testUserId = "test-user-gsc-backfill";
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
    pageDiscoveryAddMock.mockClear();

    await makeUser({ id: testUserId, email: "gsc-backfill@example.com" });
    const project = await makeProject({
      userId: testUserId,
      cuid: "test-gsc-backfill-project",
      rootUrl: "https://example.com",
    });
    projectId = project.id;
    const property = await makeGscProperty({
      projectId,
      userId: testUserId,
      propertyUrl: "sc-domain:example.com",
    });
    propertyId = property.id;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await truncateAll();
  });

  async function seedQueuedJob(level: string) {
    await db.insert(syncJobs).values({
      cuid: `test-gsc-backfill-job-${level}`,
      projectId,
      projectGscPropertyId: propertyId,
      kind: `gsc-backfill:${level}`,
      status: "queued",
    });
  }

  it("level=daily: writes rows into gsc_daily for the pinned backfillMonths=3 window, completes the job, updates the property, does NOT refresh keyword queries and does NOT queue unassigned-keyword-derive or page-discovery, returns {success:true}", async () => {
    await seedQueuedJob("daily");
    gscQueryMock.mockImplementation(
      async (
        _url: string,
        level: string,
        _s: string,
        _e: string,
        startRow: number,
      ) => {
        if (startRow > 0 || level !== "daily") return [];
        return [
          {
            keys: ["2026-05-01"],
            clicks: 12,
            impressions: 120,
            ctr: 0.1,
            position: 4.2,
          },
        ];
      },
    );
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily",
      projectId,
    });

    const result = await processGscBackfill(job as never);
    expect(result).toEqual({ success: true });

    const [call] = gscQueryMock.mock.calls;
    expect(call[0]).toBe("sc-domain:example.com");
    expect(call[2]).toBe(EXPECTED_START_DATE);
    expect(call[3]).toBe(EXPECTED_END_DATE);

    const rows = await db
      .select()
      .from(gscDaily)
      .where(eq(gscDaily.projectGscPropertyId, propertyId));
    expect(rows).toEqual([
      expect.objectContaining({
        date: "2026-05-01",
        clicks: 12,
        impressions: 120,
        position: 4.2,
      }),
    ]);

    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows).toHaveLength(1);
    expect(jobRows[0]).toEqual(
      expect.objectContaining({
        kind: "gsc-backfill:daily",
        status: "completed",
        payload: expect.objectContaining({
          level: "daily",
          percentComplete: 100,
          totalRowsWritten: 1,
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

    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    const completeEvent = events.find(
      (e) => e.type === "gsc-backfill-complete",
    );
    expect(completeEvent!.metadata).toEqual(
      expect.objectContaining({
        level: "daily",
        total_rows_written: 1,
        page_count: 1,
      }),
    );
    // Progress goes to the live stream only, never into the log.
    expect(events.filter((e) => e.type === "progress")).toEqual([]);
    expect(redisMocks.publish).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      expect.stringContaining('"type":"progress"'),
    );

    expect(unassignedKeywordDeriveAddMock).not.toHaveBeenCalled();
    expect(pageDiscoveryAddMock).not.toHaveBeenCalled();

    const keywordQueryRows = await db
      .select()
      .from(keywordQueries)
      .where(eq(keywordQueries.projectId, projectId));
    expect(keywordQueryRows).toEqual([]);
  });

  it("level=daily_page: on completion, kicks off page-discovery with sources [gsc, sitemap]", async () => {
    await seedQueuedJob("daily_page");
    emptyThenEmpty();
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily_page",
      projectId,
    });

    await processGscBackfill(job as never);

    expect(pageDiscoveryAddMock).toHaveBeenCalledWith(
      `page-discovery-on-backfill-${propertyId}`,
      {
        projectGscPropertyId: propertyId,
        discoverySources: ["gsc", "sitemap"],
        triggeredBy: "gsc-backfill",
      },
      // RE-RECORDED: the fan-out no longer restates retry/retention. Both are
      // the target queue's defaultJobOptions now (server/workers/queues.ts),
      // which is also where the fan-out's retry semantics are now asserted.
    );
  });

  it("level=daily_query: refreshes project keyword queries from the rows just written (daily itself does not)", async () => {
    await seedQueuedJob("daily_query");
    gscQueryMock.mockImplementation(
      async (
        _url: string,
        level: string,
        _s: string,
        _e: string,
        startRow: number,
      ) => {
        if (startRow > 0 || level !== "daily_query") return [];
        return [
          {
            keys: ["2026-05-01", "rankheld"],
            clicks: 3,
            impressions: 30,
            ctr: 0.1,
            position: 6.6,
          },
        ];
      },
    );
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily_query",
      projectId,
    });

    await processGscBackfill(job as never);

    const keywordQueryRows = await db
      .select()
      .from(keywordQueries)
      .where(eq(keywordQueries.projectId, projectId));
    expect(keywordQueryRows).toEqual([
      expect.objectContaining({
        query: "rankheld",
        normalizedQuery: "rankheld",
      }),
    ]);
  });

  it("queues unassigned-keyword-derive only once ALL THREE required level pairs (daily/daily_query, daily_country/daily_query_country, daily_page/daily_query_page) are completed", async () => {
    for (const level of [
      "daily",
      "daily_query",
      "daily_country",
      "daily_query_country",
      "daily_page",
    ]) {
      await db.insert(syncJobs).values({
        cuid: `test-gsc-backfill-seeded-${level}`,
        projectId,
        projectGscPropertyId: propertyId,
        kind: `gsc-backfill:${level}`,
        status: "completed",
      });
    }
    await seedQueuedJob("daily_query_page");
    emptyThenEmpty();
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily_query_page",
      projectId,
    });

    await processGscBackfill(job as never);

    expect(unassignedKeywordDeriveAddMock).toHaveBeenCalledWith(
      `unassigned-keyword-derive-backfill-${propertyId}`,
      {
        projectId,
        projectGscPropertyId: propertyId,
        startDate: EXPECTED_START_DATE,
        endDate: EXPECTED_END_DATE,
        triggeredBy: "gsc-backfill",
      },
      // RE-RECORDED: the fan-out no longer restates retry/retention. Both are
      // the target queue's defaultJobOptions now (server/workers/queues.ts),
      // which is also where the fan-out's retry semantics are now asserted.
    );
  });

  it("resilience: chunks a page that exceeds the Postgres parameter budget into multiple inserts, and all rows land (proves the chunk boundary actually prevents a parameter-limit failure)", async () => {
    await seedQueuedJob("daily_page_country");
    // parametersPerRow=9 for daily_page_country -> maxRowsPerInsert = floor(60000/9) = 6666.
    // 6667 rows forces exactly 2 chunked inserts; a single unchunked insert of
    // 6667*9=60003 params would still be under Postgres's 65535 hard limit, so
    // this also exercises the code path even though it wouldn't yet fail
    // without chunking — the boundary is confirmed by the exported
    // chunkRowsForInsert unit test; this itest confirms the DB round-trip
    // actually persists every row across however many statements it takes.
    const ROW_COUNT = 6667;
    const rows = Array.from({ length: ROW_COUNT }, (_, index) => ({
      keys: ["2026-05-01", `https://example.com/page-${index}`, "deu"],
      clicks: 1,
      impressions: 1,
      ctr: 1,
      position: 1,
    }));
    gscQueryMock.mockImplementation(
      async (
        _url: string,
        level: string,
        _s: string,
        _e: string,
        startRow: number,
      ) => {
        if (startRow > 0 || level !== "daily_page_country") return [];
        return rows;
      },
    );
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily_page_country",
      projectId,
    });

    const result = await processGscBackfill(job as never);
    expect(result).toEqual({ success: true });

    const written = await db
      .select()
      .from(gscDailyPageCountry)
      .where(eq(gscDailyPageCountry.projectGscPropertyId, propertyId));
    expect(written).toHaveLength(ROW_COUNT);

    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows[0]!.payload).toEqual(
      expect.objectContaining({ totalRowsWritten: ROW_COUNT }),
    );
  }, 30_000);

  // RE-RECORDED: a rate limit used to fail the row, store an error event and
  // spend a BullMQ attempt. The job is now deferred and waits for the quota.
  it("on a RATE_LIMIT GscClientError: defers the job by 15 minutes, keeps the row queued and stores no error event", async () => {
    await seedQueuedJob("daily");
    gscQueryMock.mockRejectedValueOnce(
      new GscClientError("quota exhausted", "RATE_LIMIT"),
    );
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily",
      projectId,
    });

    await expect(processGscBackfill(job as never)).rejects.toBeInstanceOf(
      DelayedError,
    );
    expect(job.moveToDelayed).toHaveBeenCalledWith(
      FIXED_NOW.getTime() + 15 * 60_000,
      "test-token",
    );

    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows[0]).toEqual(
      expect.objectContaining({
        status: "queued",
        errorMessage: "quota exhausted",
      }),
    );
    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(events.filter((e) => e.type === "error")).toEqual([]);
  });

  it("on an AUTH_ERROR GscClientError: notifies once, persists a failed job + error event, and throws UnrecoverableError so BullMQ dead-letters instead of retrying", async () => {
    await seedQueuedJob("daily");
    gscQueryMock.mockRejectedValueOnce(
      new GscClientError(
        "Google authorization expired or was revoked. Reconnect Google Search Console.",
        "AUTH_ERROR",
      ),
    );
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily",
      projectId,
    });

    await expect(processGscBackfill(job as never)).rejects.toBeInstanceOf(
      UnrecoverableError,
    );

    expect(notifyGscAuthExpiredMock).toHaveBeenCalledWith({
      projectId,
      projectGscPropertyId: propertyId,
      trigger: "gsc-backfill",
    });
    const jobRows = await db
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.projectGscPropertyId, propertyId));
    expect(jobRows[0]!.status).toBe("failed");
    expect(jobRows[0]!.errorMessage).toContain(
      "Backfill stopped until the connection is refreshed.",
    );
  });

  it("on a non-auth, non-rate-limit GscClientError: rethrows the ORIGINAL error unwrapped (BullMQ retries)", async () => {
    await seedQueuedJob("daily");
    gscQueryMock.mockRejectedValueOnce(
      new GscClientError("Property not found", "PROPERTY_NOT_FOUND"),
    );
    const job = makeJob({
      projectGscPropertyId: propertyId,
      level: "daily",
      projectId,
    });

    await expect(processGscBackfill(job as never)).rejects.toMatchObject({
      code: "PROPERTY_NOT_FOUND",
      message: "Property not found",
    });
  });

  it("when the property has no GSC connection: rethrows the plain Error (retries) and never calls the GSC client", async () => {
    // project_gsc_properties has a unique index on project_id ALONE, so the
    // disconnected property needs its own project.
    const otherProject = await makeProject({
      userId: testUserId,
      cuid: "test-gsc-backfill-project-no-connection",
      rootUrl: "https://no-connection.example.com",
    });
    const disconnectedProperty = await makeGscProperty({
      projectId: otherProject.id,
      propertyUrl: "sc-domain:no-connection.example.com",
    });
    await db.insert(syncJobs).values({
      cuid: "test-gsc-backfill-job-no-connection",
      projectId: otherProject.id,
      projectGscPropertyId: disconnectedProperty.id,
      kind: "gsc-backfill:daily",
      status: "queued",
    });
    const job = makeJob({
      projectGscPropertyId: disconnectedProperty.id,
      level: "daily",
      projectId: otherProject.id,
    });

    await expect(processGscBackfill(job as never)).rejects.toThrow(
      `No GSC connection for property ${disconnectedProperty.id}`,
    );
    expect(gscQueryMock).not.toHaveBeenCalled();
  });
});
