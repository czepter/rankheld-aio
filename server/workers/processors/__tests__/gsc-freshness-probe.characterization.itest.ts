import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { gscDaily, syncEvents } from "#server/db/schema.postgres";
import { UnrecoverableError } from "bullmq";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeDaily,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processGscFreshnessProbe before it is rewired onto the service layer.
 * Do not "fix" anything found here; a bug pinned as-is is reported
 * separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "../../lib/gsc-client" — the ONLY network boundary. `GscClient` is
 *    replaced with a class whose `query()` is `gscQueryMock`, a `vi.fn()`
 *    configured per test. `GscClientError` and
 *    `isGscReauthorizationRequiredError` are re-exported from the real
 *    module untouched, because the processor does
 *    `isGscReauthorizationRequiredError(error)` internally — swapping the
 *    error class out from under the real one would break that check.
 *    Shape returned by the mocked `query()`: `GscQueryRow[]`, i.e.
 *    `{ keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[]`.
 *
 * 2. "#server/utils/gsc-oauth" — `decryptToken` is stubbed to the identity
 *    function, same rationale as the gsc-incremental suite: real AES-GCM
 *    decryption needs `GSC_TOKEN_ENC_KEY`, which the factories' plaintext
 *    "test-access"/"test-refresh" values aren't valid ciphertext for. The
 *    processor never inspects the decrypted value itself — it only forwards
 *    it into the (also mocked) `GscClient` constructor.
 *
 * 3. "ioredis" — module-wide shared mock. Two independent call sites
 *    construct their own `new Redis()`: this module's own `getRedis()`
 *    (passed into `GscClient`, itself mocked and never actually used) and
 *    `../lib/gsc-auth-expired-notification`'s dedupe lock — except that
 *    whole module is ALSO mocked below (see 5), so in practice only the
 *    mock constructor itself needs to exist so neither call site attempts
 *    a real connection.
 *
 * 4. "../../queues" — `queues.gscIncremental.add` is a `vi.fn()`. This
 *    processor's default dependency resolution does
 *    `const { queues } = await import("../queues"); return { gscIncremental: queues.gscIncremental }`,
 *    so mocking the module (rather than passing `dependencies.queues`)
 *    exercises that exact default-resolution path, matching what
 *    `server/workers/index.ts` calls in production (no second argument).
 *
 * 5. "../../lib/gsc-auth-expired-notification" — `notifyGscAuthExpired` is
 *    a `vi.fn()`. Its own dedupe + email-send behaviour is out of this
 *    task's two-file scope; these tests only assert the processor calls it
 *    with the right arguments on the AUTH_ERROR path.
 *
 * All happy-path/error-path tests below call `processGscFreshnessProbe(job)`
 * with NO second argument, so `defaultLoadProperty` and
 * `defaultLoadLocalDailyRows` run for real against the test database —
 * that's what lets these tests assert on rows read back from Postgres
 * (`gsc_daily`) rather than a mock's call args, and what makes the
 * `gte`/`lte` date-window boundary on that read observable at all.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })` pins
 * `new Date()` (the default `now` dependency) to 2026-07-15T12:00:00.000Z,
 * matching the rest of the integration suite. TZ=UTC. The 5-day freshness
 * window is computed from this instant with plain `Date#setDate`
 * arithmetic (not UTC-explicit), same as gsc-incremental's window.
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
const gscIncrementalAddMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "job-1" })),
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
    gscIncremental: { add: gscIncrementalAddMock },
  },
}));

const { processGscFreshnessProbe, detectDailyFreshnessChange } =
  await import("../gsc-freshness-probe");
const { GscClientError } = await import("../../lib/gsc-client");

describeIntegration("processGscFreshnessProbe", () => {
  const testUserId = "test-user-gsc-freshness-probe";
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
    gscIncrementalAddMock.mockClear();

    await makeUser({
      id: testUserId,
      email: "gsc-freshness-probe@example.com",
    });
    const project = await makeProject({
      userId: testUserId,
      cuid: "test-gsc-freshness-probe-project",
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

  function makeJob(triggeredBy?: string) {
    return {
      id: "probe-job-1",
      data: { projectGscPropertyId: propertyId, projectId, triggeredBy },
    };
  }

  // -------------------------------------------------------------------
  // Rows written (and NOT written)
  // -------------------------------------------------------------------

  it("queues an incremental sync when a new remote date appears, requests the pinned 5-day UTC window, and writes NOTHING to gsc_daily or sync_events itself", async () => {
    gscQueryMock.mockResolvedValueOnce([
      {
        keys: ["2026-07-12"],
        clicks: 12,
        impressions: 130,
        ctr: 0.0923,
        position: 2.8,
      },
    ]);

    const result = await processGscFreshnessProbe(makeJob("three-hour-cron"));

    expect(result).toEqual({
      status: "queued",
      reason: "new_date",
      latestRemoteDate: "2026-07-12",
      changedDates: ["2026-07-12"],
      checkedDates: 1,
      queued: 1,
    });

    // Requested exactly the pinned 5-day window.
    expect(gscQueryMock).toHaveBeenCalledWith(
      "sc-domain:example.com",
      "daily",
      EXPECTED_START_DATE,
      EXPECTED_END_DATE,
      0,
      propertyId,
    );

    // This processor is read-only against gsc_daily: it never writes there
    // itself (that's gsc-incremental's job, which it only enqueues).
    const dailyRows = await db
      .select()
      .from(gscDaily)
      .where(eq(gscDaily.projectGscPropertyId, propertyId));
    expect(dailyRows).toHaveLength(0);

    // (pinned as-is) No sync_events row and no publishProjectEvent call —
    // this processor has NO event-emission path at all, unlike
    // page-status-check/gsc-incremental. A freshness probe run that finds
    // (or doesn't find) changes leaves zero trace in the project's event
    // timeline; the only observable side effect is the queued job (or lack
    // of one).
    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(events).toHaveLength(0);
    expect(redisMocks.publish).not.toHaveBeenCalled();

    expect(gscIncrementalAddMock).toHaveBeenCalledWith(
      expect.stringMatching(/^gsc-incremental-probe-\d+-2026-07-12-\d+$/),
      {
        projectGscPropertyId: propertyId,
        projectId,
        triggeredBy: "three-hour-cron",
      },
      // RE-RECORDED: retry + retention are the gsc-incremental queue's
      // defaultJobOptions now (server/workers/queues.ts), and are asserted
      // there for all 16 queues at once. `priority` is ordering rather than
      // durability policy, so it remains a per-call-site override.
      { priority: 5 },
    );
  });

  it("defaults triggeredBy to 'gsc-freshness-probe' when the job payload omits it", async () => {
    gscQueryMock.mockResolvedValueOnce([
      {
        keys: ["2026-07-12"],
        clicks: 1,
        impressions: 10,
        ctr: 0.1,
        position: 5,
      },
    ]);

    await processGscFreshnessProbe({
      id: "probe-job-2",
      data: { projectGscPropertyId: propertyId, projectId },
    });

    expect(gscIncrementalAddMock).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ triggeredBy: "gsc-freshness-probe" }),
      expect.anything(),
    );
  });

  it("skips (status:'skipped', reason:'no_new_or_changed_daily_data') when local gsc_daily already matches the remote row exactly, and never calls the incremental queue", async () => {
    await makeDaily({
      propertyId,
      date: "2026-07-12",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 3,
    });
    gscQueryMock.mockResolvedValueOnce([
      {
        keys: ["2026-07-12"],
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 3,
      },
    ]);

    const result = await processGscFreshnessProbe(makeJob());

    expect(result).toEqual({
      status: "skipped",
      reason: "no_new_or_changed_daily_data",
      latestRemoteDate: "2026-07-12",
      checkedDates: 1,
      queued: 0,
    });
    expect(gscIncrementalAddMock).not.toHaveBeenCalled();
  });

  it("skips with reason:'no_remote_daily_data' and latestRemoteDate:null when the remote query returns zero rows", async () => {
    gscQueryMock.mockResolvedValueOnce([]);

    const result = await processGscFreshnessProbe(makeJob());

    expect(result).toEqual({
      status: "skipped",
      reason: "no_remote_daily_data",
      latestRemoteDate: null,
      checkedDates: 0,
      queued: 0,
    });
  });

  // -------------------------------------------------------------------
  // Freshness/change detection rule — pinned at the float-tolerance edge
  // -------------------------------------------------------------------

  describe("detectDailyFreshnessChange float-tolerance boundary (comparison is `Math.abs(diff) > 0.0001`, strict greater-than)", () => {
    it("ctr/position diff of 0.00009 (just BELOW tolerance): not reported as changed", () => {
      // Chosen so the actual IEEE-754 subtraction stays under 0.0001 with
      // margin (0.00008999999999999286 / 0.00009000000000014552 measured) —
      // landing exactly ON 0.0001 isn't reliably representable in floating
      // point, so this pins the tolerance's "below" edge instead.
      const change = detectDailyFreshnessChange({
        remoteRows: [
          {
            date: "2026-07-12",
            clicks: 10,
            impressions: 100,
            ctr: 0.10009,
            position: 3.00009,
          },
        ],
        localRows: [
          {
            date: "2026-07-12",
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 3.0,
          },
        ],
      });
      expect(change).toBeNull();
    });

    it("ctr/position diff just ABOVE tolerance (0.00011): reported as changed_data", () => {
      const change = detectDailyFreshnessChange({
        remoteRows: [
          {
            date: "2026-07-12",
            clicks: 10,
            impressions: 100,
            ctr: 0.10011,
            position: 3.0,
          },
        ],
        localRows: [
          {
            date: "2026-07-12",
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 3.0,
          },
        ],
      });
      expect(change).toMatchObject({
        reason: "changed_data",
        changedDates: ["2026-07-12"],
      });
    });

    it("clicks/impressions use exact integer equality (no tolerance): a diff of 1 is always a change", () => {
      const change = detectDailyFreshnessChange({
        remoteRows: [
          {
            date: "2026-07-12",
            clicks: 11,
            impressions: 100,
            ctr: 0.1,
            position: 3.0,
          },
        ],
        localRows: [
          {
            date: "2026-07-12",
            clicks: 10,
            impressions: 100,
            ctr: 0.1,
            position: 3.0,
          },
        ],
      });
      expect(change).toMatchObject({ reason: "changed_data" });
    });
  });

  // -------------------------------------------------------------------
  // Date bounds on the local gsc_daily read — pinned inclusive at BOTH
  // edges (gte/lte), and bounded (not the unbounded-scan hazard).
  // -------------------------------------------------------------------

  describe("local gsc_daily read window (bounded, both edges inclusive)", () => {
    it("a local row exactly ON the window's start date IS read; one day before it is NOT", async () => {
      // Window is [2026-07-10, 2026-07-15]. Seed one row on the boundary and
      // one row one day outside it — both dated so they'd be the "latest"
      // if included, making inclusion/exclusion directly observable via the
      // skip/queue decision.
      await makeDaily({
        propertyId,
        date: EXPECTED_START_DATE,
        clicks: 5,
        impressions: 50,
        ctr: 0.1,
        position: 4,
      });
      await makeDaily({
        propertyId,
        date: "2026-07-09",
        clicks: 999,
        impressions: 999,
        ctr: 0.5,
        position: 1,
      });

      // Remote reports the SAME value as the in-window local row -> should
      // read as "no change" if (and only if) the in-window row was loaded.
      gscQueryMock.mockResolvedValueOnce([
        {
          keys: [EXPECTED_START_DATE],
          clicks: 5,
          impressions: 50,
          ctr: 0.1,
          position: 4,
        },
      ]);

      const result = await processGscFreshnessProbe(makeJob());
      expect(result).toMatchObject({
        status: "skipped",
        reason: "no_new_or_changed_daily_data",
      });
    });

    it("a local row exactly ON the window's end date (today) IS read", async () => {
      await makeDaily({
        propertyId,
        date: EXPECTED_END_DATE,
        clicks: 7,
        impressions: 70,
        ctr: 0.2,
        position: 2,
      });
      gscQueryMock.mockResolvedValueOnce([
        {
          keys: [EXPECTED_END_DATE],
          clicks: 7,
          impressions: 70,
          ctr: 0.2,
          position: 2,
        },
      ]);

      const result = await processGscFreshnessProbe(makeJob());
      expect(result).toMatchObject({
        status: "skipped",
        reason: "no_new_or_changed_daily_data",
      });
    });
  });

  // -------------------------------------------------------------------
  // Idempotency
  // -------------------------------------------------------------------

  it("running twice with unchanged remote data both times: both runs report skipped, incremental queue never called", async () => {
    await makeDaily({
      propertyId,
      date: "2026-07-12",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 3,
    });
    gscQueryMock.mockResolvedValue([
      {
        keys: ["2026-07-12"],
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 3,
      },
    ]);

    const first = await processGscFreshnessProbe(makeJob());
    const second = await processGscFreshnessProbe(makeJob());

    expect(first).toMatchObject({ status: "skipped" });
    expect(second).toMatchObject({ status: "skipped" });
    expect(gscIncrementalAddMock).not.toHaveBeenCalled();
  });

  it("(pinned as-is) running twice with the SAME changed data under a frozen clock queues the SAME jobId both times — Date.now() alone does not guarantee uniqueness when the clock doesn't advance between calls", async () => {
    gscQueryMock.mockResolvedValue([
      {
        keys: ["2026-07-12"],
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 3,
      },
    ]);

    await processGscFreshnessProbe(makeJob());
    await processGscFreshnessProbe(makeJob());

    expect(gscIncrementalAddMock).toHaveBeenCalledTimes(2);
    const [firstJobId] = gscIncrementalAddMock.mock.calls[0]!;
    const [secondJobId] = gscIncrementalAddMock.mock.calls[1]!;
    expect(secondJobId).toBe(firstJobId);
  });

  // -------------------------------------------------------------------
  // Job state: throw vs return, per error class
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    it("(pinned as-is) on a RATE_LIMIT GscClientError: rethrows the ORIGINAL error unwrapped (no UnrecoverableError, no notify call) — BullMQ retries", async () => {
      gscQueryMock.mockRejectedValueOnce(
        new GscClientError("quota exhausted", "RATE_LIMIT"),
      );

      await expect(processGscFreshnessProbe(makeJob())).rejects.toMatchObject({
        code: "RATE_LIMIT",
        message: "quota exhausted",
      });
      expect(notifyGscAuthExpiredMock).not.toHaveBeenCalled();
    });

    it("RE-RECORDED: on an AUTH_ERROR GscClientError, notifies once and throws UnrecoverableError so BullMQ dead-letters it — matching gsc-incremental's equivalent branch", async () => {
      const authError = new GscClientError(
        "Google authorization expired or was revoked. Reconnect Google Search Console.",
        "AUTH_ERROR",
      );
      gscQueryMock.mockRejectedValueOnce(authError);

      // RE-RECORDED 2026-07-28: this used to rethrow the original error, so
      // BullMQ retried a three-hourly job that could not succeed until someone
      // reconnected the account by hand. The message is preserved.
      await expect(processGscFreshnessProbe(makeJob())).rejects.toMatchObject({
        constructor: UnrecoverableError,
        message: authError.message,
      });

      expect(notifyGscAuthExpiredMock).toHaveBeenCalledWith({
        projectId,
        projectGscPropertyId: propertyId,
        trigger: "gsc-freshness-probe",
      });
    });

    it("on a non-auth, non-rate-limit GscClientError: rethrows the original error unwrapped, no notify call", async () => {
      gscQueryMock.mockRejectedValueOnce(
        new GscClientError("Property not found", "PROPERTY_NOT_FOUND"),
      );

      await expect(processGscFreshnessProbe(makeJob())).rejects.toMatchObject({
        code: "PROPERTY_NOT_FOUND",
        message: "Property not found",
      });
      expect(notifyGscAuthExpiredMock).not.toHaveBeenCalled();
    });

    it("when the property row does not exist: throws a plain Error (retries) and never calls the GSC client", async () => {
      const nonExistentPropertyId = 987_654_321;

      await expect(
        processGscFreshnessProbe({
          id: "probe-job-missing",
          data: { projectGscPropertyId: nonExistentPropertyId, projectId },
        }),
      ).rejects.toThrow(`Property ${nonExistentPropertyId} not found`);
      expect(gscQueryMock).not.toHaveBeenCalled();
    });

    it("when the property has no GSC connection: throws a plain Error (retries) and never calls the GSC client", async () => {
      const otherProject = await makeProject({
        userId: testUserId,
        cuid: "test-gsc-freshness-probe-no-connection",
        rootUrl: "https://no-connection.example.com",
      });
      const disconnectedProperty = await makeGscProperty({
        projectId: otherProject.id,
        propertyUrl: "sc-domain:no-connection.example.com",
        // no userId -> factory creates the property without a gsc_connections row
      });

      await expect(
        processGscFreshnessProbe({
          id: "probe-job-no-conn",
          data: {
            projectGscPropertyId: disconnectedProperty.id,
            projectId: otherProject.id,
          },
        }),
      ).rejects.toThrow(
        `No GSC connection for property ${disconnectedProperty.id}`,
      );
      expect(gscQueryMock).not.toHaveBeenCalled();
    });

    it("RE-RECORDED: an AUTH_ERROR now throws UnrecoverableError; every other path still throws a plain error and retries", async () => {
      gscQueryMock.mockRejectedValueOnce(
        new GscClientError(
          "Google authorization expired or was revoked. Reconnect Google Search Console.",
          "AUTH_ERROR",
        ),
      );

      try {
        await processGscFreshnessProbe(makeJob());
        expect.unreachable();
      } catch (err) {
        expect((err as Error).constructor.name).toBe("UnrecoverableError");
      }
    });
  });
});
