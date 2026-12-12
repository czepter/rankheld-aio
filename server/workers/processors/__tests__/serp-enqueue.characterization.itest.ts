import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

import { db } from "#server/db";
import { serpKeywords, serpTaskLog } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeMeasurableSerpKeyword,
  makeSerpKeyword,
} from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processSerpEnqueue before it is rewired onto the service layer. Do not
 * "fix" anything found here; a bug pinned as-is is reported separately for
 * a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "../../lib/serp/dataforseo" — the ONLY network boundary. The whole
 *    module is replaced; `DataForSeoSerpProvider` is a `vi.fn()` class
 *    whose `enqueue()` is `enqueueMock`, configured per test. Nothing else
 *    is exported from the real module because processSerpEnqueue only ever
 *    imports `DataForSeoSerpProvider` from it (grepped). Shape returned by
 *    `enqueue()`: `{ providerTaskId: string | null }[]`, one entry PER
 *    INPUT IN ORDER (DataForSEO's task_post response, aligned).
 *
 * This processor does not touch Redis, `sync_events`, or any storage
 * mount — unlike serp-reconcile, it only posts tasks and logs
 * `serp_task_log` rows, so no other module needs stubbing.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })` pins
 * `new Date()` for the cadence check (`isSerpKeywordDue`, plain elapsed-ms
 * arithmetic off `lastEnqueuedAt`) and for the `lastEnqueuedAt` stamp this
 * processor writes back. TZ=UTC.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

const enqueueMock = vi.hoisted(() => vi.fn());

vi.mock("../../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return {
      enqueue: enqueueMock,
    };
  }),
}));

const { processSerpEnqueue } = await import("../serp-enqueue");

async function openTaskLogRows(serpKeywordId: number) {
  return db
    .select()
    .from(serpTaskLog)
    .where(
      and(
        eq(serpTaskLog.serpKeywordId, serpKeywordId),
        isNull(serpTaskLog.retrievedAt),
        isNull(serpTaskLog.abandonedAt),
      ),
    );
}

describeIntegration("processSerpEnqueue", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    enqueueMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("returns {enqueued:0, skippedInFlight:0} without calling the provider when nothing matches", async () => {
    const result = await processSerpEnqueue({ data: {} });
    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("explicit serpKeywordIds: bypasses the cadence filter entirely — a unit that is NOT due still gets posted", async () => {
    const unit = await makeMeasurableSerpKeyword({
      keyword: "seo tool",
      normalizedKeyword: "seo tool",
      fetchFrequency: "low", // 30-day staleness window
      lastEnqueuedAt: FIXED_NOW, // enqueued this instant -> nowhere near due
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: "task-1" }]);

    const result = await processSerpEnqueue({
      data: { serpKeywordIds: [unit.id] },
    });

    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    const [batch] = enqueueMock.mock.calls[0]!;
    expect(batch).toEqual([
      {
        keyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        device: "desktop",
        depth: 20, // DEFAULT_DEPTH, DATAFORSEO_SERP_DEPTH unset in test env
        tag: expect.stringMatching(new RegExp(`^[a-z0-9]+:${unit.id}$`)),
      },
    ]);

    const logRows = await db
      .select()
      .from(serpTaskLog)
      .where(eq(serpTaskLog.serpKeywordId, unit.id));
    expect(logRows).toEqual([
      expect.objectContaining({
        providerTaskId: "task-1",
        retrievedAt: null,
        abandonedAt: null,
      }),
    ]);

    const [row] = await db
      .select()
      .from(serpKeywords)
      .where(eq(serpKeywords.id, unit.id));
    expect(row!.lastEnqueuedAt).toEqual(FIXED_NOW);
  });

  it("daily-cron branch (no explicit ids): filters to active=true AND due-per-frequency; inactive and not-yet-due units are silently skipped", async () => {
    const due = await makeMeasurableSerpKeyword({
      keyword: "due keyword",
      normalizedKeyword: "due keyword",
      fetchFrequency: "high", // always due
      active: true,
    });
    const notDue = await makeMeasurableSerpKeyword({
      keyword: "not due",
      normalizedKeyword: "not due",
      fetchFrequency: "medium", // 7-day window
      active: true,
      lastEnqueuedAt: new Date(FIXED_NOW.getTime() - 2 * 24 * 60 * 60 * 1000), // 2 days ago
    });
    const inactive = await makeMeasurableSerpKeyword({
      keyword: "paused",
      normalizedKeyword: "paused",
      fetchFrequency: "high",
      active: false,
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: "task-due" }]);

    const result = await processSerpEnqueue({ data: {} });

    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    const [batch] = enqueueMock.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].keyword).toBe("due keyword");

    const [dueRow] = await db
      .select()
      .from(serpKeywords)
      .where(eq(serpKeywords.id, due.id));
    expect(dueRow!.lastEnqueuedAt).toEqual(FIXED_NOW);
    const [notDueRow] = await db
      .select()
      .from(serpKeywords)
      .where(eq(serpKeywords.id, notDue.id));
    expect(notDueRow!.lastEnqueuedAt).not.toEqual(FIXED_NOW); // untouched
    const [inactiveRow] = await db
      .select()
      .from(serpKeywords)
      .where(eq(serpKeywords.id, inactive.id));
    expect(inactiveRow!.lastEnqueuedAt).toBeNull();
  });

  it("medium-frequency staleness boundary: counted in UTC calendar days, not hours", async () => {
    // FIXED_NOW is 2026-07-15T12:00Z.
    const justInside = await makeMeasurableSerpKeyword({
      keyword: "just inside",
      normalizedKeyword: "just inside",
      fetchFrequency: "medium",
      active: true,
      // seven calendar days back, though less than 7 * 24 hours -> due
      lastEnqueuedAt: new Date("2026-07-08T23:59:00Z"),
    });
    const justOutside = await makeMeasurableSerpKeyword({
      keyword: "just outside",
      normalizedKeyword: "just outside",
      fetchFrequency: "medium",
      active: true,
      lastEnqueuedAt: new Date("2026-07-09T00:01:00Z"), // six days -> not due
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: "task-1" }]);

    const result = await processSerpEnqueue({ data: {} });

    expect(result.enqueued).toBe(1);
    const [batch] = enqueueMock.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].keyword).toBe("just inside");
    void justInside;
    void justOutside;
  });

  it("in-flight dedup: a unit with an open (unretrieved, non-abandoned) serp_task_log row is skipped and reported in skippedInFlight", async () => {
    const inFlight = await makeMeasurableSerpKeyword({
      keyword: "in flight",
      normalizedKeyword: "in flight",
      fetchFrequency: "high",
      active: true,
    });
    const free = await makeMeasurableSerpKeyword({
      keyword: "free",
      normalizedKeyword: "free",
      fetchFrequency: "high",
      active: true,
    });
    await db.insert(serpTaskLog).values({
      serpKeywordId: inFlight.id,
      providerTaskId: "existing-open-task",
      enqueuedAt: FIXED_NOW,
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: "task-free" }]);

    const result = await processSerpEnqueue({ data: {} });

    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 1,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    const [batch] = enqueueMock.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].keyword).toBe("free");
    // The in-flight unit's open row is untouched; still exactly one open row.
    const stillOpen = await openTaskLogRows(inFlight.id);
    expect(stillOpen).toHaveLength(1);
    void free;
  });

  it("a RETRIEVED task_log row does not count as in-flight — the unit is eligible again", async () => {
    const unit = await makeMeasurableSerpKeyword({
      keyword: "retrieved already",
      normalizedKeyword: "retrieved already",
      fetchFrequency: "high",
      active: true,
    });
    await db.insert(serpTaskLog).values({
      serpKeywordId: unit.id,
      providerTaskId: "old-retrieved-task",
      enqueuedAt: new Date(FIXED_NOW.getTime() - 60_000),
      retrievedAt: FIXED_NOW,
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: "task-new" }]);

    const result = await processSerpEnqueue({ data: {} });
    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
  });

  it("an ABANDONED task_log row does not count as in-flight — the unit is eligible again", async () => {
    const unit = await makeMeasurableSerpKeyword({
      keyword: "abandoned already",
      normalizedKeyword: "abandoned already",
      fetchFrequency: "high",
      active: true,
    });
    await db.insert(serpTaskLog).values({
      serpKeywordId: unit.id,
      providerTaskId: "old-abandoned-task",
      enqueuedAt: new Date(FIXED_NOW.getTime() - 4 * 24 * 60 * 60 * 1000),
      abandonedAt: FIXED_NOW,
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: "task-new" }]);

    const result = await processSerpEnqueue({ data: {} });
    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
  });

  it("returns {enqueued:0, skippedInFlight:N} without calling the provider when EVERY matched unit is in flight", async () => {
    const unit = await makeMeasurableSerpKeyword({
      keyword: "all in flight",
      normalizedKeyword: "all in flight",
      fetchFrequency: "high",
      active: true,
    });
    await db.insert(serpTaskLog).values({
      serpKeywordId: unit.id,
      providerTaskId: "open-task",
      enqueuedAt: FIXED_NOW,
    });

    const result = await processSerpEnqueue({ data: {} });

    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 1,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("batches provider.enqueue() calls at BATCH_SIZE=100 and dispatches every unit across the batches", async () => {
    const units = await Promise.all(
      Array.from({ length: 205 }, (_, i) =>
        makeMeasurableSerpKeyword({
          keyword: `batch kw ${i}`,
          normalizedKeyword: `batch kw ${i}`,
          fetchFrequency: "high",
          active: true,
        }),
      ),
    );
    enqueueMock.mockImplementation(async (batch: { tag: string }[]) =>
      batch.map(() => ({ providerTaskId: `t-${Math.random()}` })),
    );

    const result = await processSerpEnqueue({ data: {} });

    expect(result.enqueued).toBe(205);
    expect(enqueueMock).toHaveBeenCalledTimes(3); // 100 + 100 + 5
    expect(enqueueMock.mock.calls[0]![0]).toHaveLength(100);
    expect(enqueueMock.mock.calls[1]![0]).toHaveLength(100);
    expect(enqueueMock.mock.calls[2]![0]).toHaveLength(5);
    void units;
    // 205 units are about 4 s of inserts alone; the default 5 s is too close.
  }, 30_000);

  // Re-recorded. This used to pin the silent-loss behaviour: a unit the
  // provider accepted but returned no task id for was counted as enqueued and
  // stamped with lastEnqueuedAt, which left it invisible to the reconcile
  // sweep (no serp_task_log row to find) and ineligible for re-enqueue until
  // its next staleness window — the keyword just stopped being measured while
  // every counter still added up. It is now reported separately as
  // droppedNoTaskId and deliberately left un-stamped so the next run retries
  // it.
  it("a row where the provider returned a NULL providerTaskId is NOT logged in serp_task_log, is reported as droppedNoTaskId, and is left un-stamped so it is retried", async () => {
    const unit = await makeMeasurableSerpKeyword({
      keyword: "lost task",
      normalizedKeyword: "lost task",
      fetchFrequency: "high",
      active: true,
    });
    enqueueMock.mockResolvedValueOnce([{ providerTaskId: null }]);

    const result = await processSerpEnqueue({ data: {} });

    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 1,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    const logRows = await db
      .select()
      .from(serpTaskLog)
      .where(eq(serpTaskLog.serpKeywordId, unit.id));
    expect(logRows).toHaveLength(0);
    const [row] = await db
      .select()
      .from(serpKeywords)
      .where(eq(serpKeywords.id, unit.id));
    // Un-stamped: lastEnqueuedAt is the cadence gate, so leaving it null is
    // what makes the next run pick this unit up again.
    expect(row!.lastEnqueuedAt).toBeNull();
  });

  it("(pinned as-is) a duplicate providerTaskId within the same run is silently dropped by onConflictDoNothing rather than throwing", async () => {
    const a = await makeMeasurableSerpKeyword({
      keyword: "dup a",
      normalizedKeyword: "dup a",
      fetchFrequency: "high",
      active: true,
    });
    const b = await makeMeasurableSerpKeyword({
      keyword: "dup b",
      normalizedKeyword: "dup b",
      fetchFrequency: "high",
      active: true,
    });
    // DataForSEO should never do this in practice, but the processor has no
    // guard against it — pin the resulting behaviour verbatim.
    enqueueMock.mockResolvedValueOnce([
      { providerTaskId: "same-id" },
      { providerTaskId: "same-id" },
    ]);

    const result = await processSerpEnqueue({
      data: { serpKeywordIds: [a.id, b.id] },
    });

    expect(result).toEqual({
      enqueued: 2,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
    const rows = await db
      .select()
      .from(serpTaskLog)
      .where(eq(serpTaskLog.providerTaskId, "same-id"));
    // Only ONE of the two rows survives; the second insert conflicts on the
    // provider_task_id unique index and onConflictDoNothing swallows it.
    expect(rows).toHaveLength(1);
  });

  it("a provider failure propagates the ORIGINAL unwrapped error (BullMQ retries) — no try/catch anywhere in this processor", async () => {
    const unit = await makeMeasurableSerpKeyword({
      keyword: "provider fails",
      normalizedKeyword: "provider fails",
      fetchFrequency: "high",
      active: true,
    });
    enqueueMock.mockRejectedValueOnce(new Error("DataForSEO 500"));

    await expect(
      processSerpEnqueue({ data: { serpKeywordIds: [unit.id] } }),
    ).rejects.toThrow("DataForSEO 500");

    // Nothing was written — the throw happened before the update/insert step.
    const [row] = await db
      .select()
      .from(serpKeywords)
      .where(eq(serpKeywords.id, unit.id));
    expect(row!.lastEnqueuedAt).toBeNull();
  });

  it("a unit without an active tracking is not queried, by the cron or by an explicit id (retry)", async () => {
    const onlyPaused = await makeMeasurableSerpKeyword({
      keyword: "only paused",
      normalizedKeyword: "only paused",
      fetchFrequency: "high",
      trackingActive: false,
    });
    const orphan = await makeSerpKeyword({
      keyword: "orphan",
      normalizedKeyword: "orphan",
      fetchFrequency: "high",
    });

    const cron = await processSerpEnqueue({ data: {} });
    const retry = await processSerpEnqueue({
      data: { serpKeywordIds: [onlyPaused.id, orphan.id] },
    });

    const none = {
      enqueued: 0,
      skippedInFlight: 0,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    };
    expect(cron).toEqual(none);
    expect(retry).toEqual(none);
    expect(enqueueMock).not.toHaveBeenCalled();
    const rows = await db.select().from(serpKeywords);
    expect(rows.every((row) => row.lastEnqueuedAt === null)).toBe(true);
  });
});
