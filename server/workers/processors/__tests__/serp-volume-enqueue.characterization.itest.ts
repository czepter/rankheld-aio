import { afterAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { keywordSearchVolume } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeKeywordSearchVolume,
  makeMeasurableSerpKeyword,
} from "#server/test/factories";
import { processSerpVolumeEnqueue } from "../serp-volume-enqueue";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processSerpVolumeEnqueue before it is rewired onto the service layer.
 * Do not "fix" anything found here; a bug pinned as-is is reported
 * separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * NOTHING is `vi.mock`'d. This processor already takes its DataForSEO
 * client boundary as an explicit constructor argument
 * (`SerpVolumeEnqueueDeps.provider`, shape `{ enqueueVolume(inputs) =>
 * Promise<{providerTaskId:string}[]> }`) rather than constructing
 * `DataForSeoSerpProvider` unconditionally — so a plain object literal IS
 * the client boundary here, no module mock required. Every test below
 * passes `{ provider: { enqueueVolume: vi.fn() } }` as the second
 * argument, exactly the way this processor is designed to be tested.
 * `selectPendingVolumeUnits` (`#server/utils/serp-volume-pending.ts`) is
 * NOT stubbed in most tests — it is real and runs against the test
 * database, which is what lets these tests pin the month-boundary
 * dedup logic by seeding real `keyword_search_volume` rows. One test
 * injects a fake `selectPendingVolumeUnits` (also a documented
 * constructor seam) to isolate the batching behaviour from DB state.
 *
 * This processor makes no Redis or storage calls and writes NOTHING to
 * the database itself — it only reads pending units and calls the
 * provider. There is also NO status-code handling here at all: unlike
 * serp-reconcile (which processes DataForSEO's completed-task payloads),
 * this processor only POSTS tasks and records nothing about the
 * response beyond letting a rejected `enqueueVolume` propagate — see the
 * "provider failure" test below.
 *
 * Clock: NOT faked. `selectPendingVolumeUnits`'s month-guard is
 * `date_trunc('month', now())`, evaluated by POSTGRES using its own
 * server clock — `vi.useFakeTimers` only fakes the Node process's
 * `Date`, which the SQL server never sees. Tests that need "this month"
 * vs "last month" therefore use the real wall-clock instant captured at
 * test-run time.
 */

describeIntegration("processSerpVolumeEnqueue", () => {
  beforeEach(async () => {
    await truncateAll();
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("returns {enqueued:0} without calling the provider when nothing is pending", async () => {
    const enqueueVolume = vi.fn(async () => []);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).not.toHaveBeenCalled();
  });

  it("an active unit with no keyword_search_volume row at all is pending and gets enqueued", async () => {
    await makeMeasurableSerpKeyword({
      keyword: "seo tool",
      normalizedKeyword: "seo tool",
      active: true,
    });
    const enqueueVolume = vi.fn(async () => [{ providerTaskId: "vol-task-1" }]);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledWith([
      { keyword: "seo tool", locationCode: 2276, languageCode: "de" },
    ]);
  });

  it("month-boundary dedup: a unit with a keyword_search_volume row fetched THIS calendar month is excluded; one fetched last month is still pending", async () => {
    const now = new Date();
    const startOfThisMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );
    const endOfLastMonth = new Date(
      startOfThisMonth.getTime() - 24 * 60 * 60 * 1000,
    );

    await makeMeasurableSerpKeyword({
      keyword: "covered this month",
      normalizedKeyword: "covered this month",
      active: true,
    });
    await makeKeywordSearchVolume({
      normalizedKeyword: "covered this month",
      fetchedAt: now,
    });

    await makeMeasurableSerpKeyword({
      keyword: "stale from last month",
      normalizedKeyword: "stale from last month",
      active: true,
    });
    await makeKeywordSearchVolume({
      normalizedKeyword: "stale from last month",
      fetchedAt: endOfLastMonth,
    });

    const enqueueVolume = vi.fn(async () => [{ providerTaskId: "vol-task-1" }]);
    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledWith([
      {
        keyword: "stale from last month",
        locationCode: 2276,
        languageCode: "de",
      },
    ]);
  });

  it("an inactive unit is never pending, regardless of keyword_search_volume state", async () => {
    await makeMeasurableSerpKeyword({
      keyword: "paused kw",
      normalizedKeyword: "paused kw",
      active: false,
    });
    const enqueueVolume = vi.fn(async () => []);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).not.toHaveBeenCalled();
  });

  it("device-independent collapse: desktop + mobile rows for the same keyword/location/language triple produce ONE pending unit", async () => {
    await makeMeasurableSerpKeyword({
      keyword: "cross device",
      normalizedKeyword: "cross device",
      device: "desktop",
      active: true,
    });
    await makeMeasurableSerpKeyword({
      keyword: "cross device",
      normalizedKeyword: "cross device",
      device: "mobile",
      active: true,
    });
    const enqueueVolume = vi.fn(async () => [{ providerTaskId: "vol-task-1" }]);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledTimes(1);
    expect(enqueueVolume.mock.calls[0]![0]).toEqual([
      { keyword: "cross device", locationCode: 2276, languageCode: "de" },
    ]);
  });

  it("explicit serpKeywordIds restricts the pending selector to those ids only, even when other active units are also pending", async () => {
    const target = await makeMeasurableSerpKeyword({
      keyword: "explicit target",
      normalizedKeyword: "explicit target",
      active: true,
    });
    await makeMeasurableSerpKeyword({
      keyword: "other pending unit",
      normalizedKeyword: "other pending unit",
      active: true,
    });
    const enqueueVolume = vi.fn(async () => [{ providerTaskId: "vol-task-1" }]);

    const result = await processSerpVolumeEnqueue(
      { data: { serpKeywordIds: [target.id] } },
      { provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledWith([
      { keyword: "explicit target", locationCode: 2276, languageCode: "de" },
    ]);
  });

  it("batches provider.enqueueVolume() calls at BATCH_SIZE=1000, using an injected selectPendingVolumeUnits so the batching itself is isolated from DB state", async () => {
    const many = Array.from({ length: 1500 }, (_, i) => ({
      normalizedKeyword: `kw-${i}`,
      locationCode: 2276,
      languageCode: "de",
    }));
    const selectPendingVolumeUnits = vi.fn(async () => many);
    const enqueueVolume = vi.fn(async () => []);

    const result = await processSerpVolumeEnqueue(
      { data: {} },
      { selectPendingVolumeUnits, provider: { enqueueVolume } },
    );

    expect(result).toEqual({ enqueued: 1500, unconfirmed: 0, deferred: 0 });
    expect(enqueueVolume).toHaveBeenCalledTimes(2);
    expect(enqueueVolume.mock.calls[0]![0]).toHaveLength(1000);
    expect(enqueueVolume.mock.calls[1]![0]).toHaveLength(500);
  });

  it("(no DataForSEO status-code awareness in this processor) a provider failure propagates the ORIGINAL unwrapped error — no try/catch, so BullMQ retries; nothing is written to keyword_search_volume", async () => {
    await makeMeasurableSerpKeyword({
      keyword: "provider fails",
      normalizedKeyword: "provider fails",
      active: true,
    });
    const enqueueVolume = vi.fn(async () => {
      throw new Error("DataForSEO 500");
    });

    await expect(
      processSerpVolumeEnqueue({ data: {} }, { provider: { enqueueVolume } }),
    ).rejects.toThrow("DataForSEO 500");

    const rows = await db.select().from(keywordSearchVolume);
    expect(rows).toHaveLength(0);
  });

  it("a second batch failing after the first succeeded still throws unwrapped — the first batch's provider call already happened but this processor records nothing about it (no partial-progress bookkeeping)", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({
      normalizedKeyword: `kw-${i}`,
      locationCode: 2276,
      languageCode: "de",
    }));
    const selectPendingVolumeUnits = vi.fn(async () => many);
    const enqueueVolume = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error("second batch failed"));

    await expect(
      processSerpVolumeEnqueue(
        { data: {} },
        { selectPendingVolumeUnits, provider: { enqueueVolume } },
      ),
    ).rejects.toThrow("second batch failed");

    expect(enqueueVolume).toHaveBeenCalledTimes(2);
  });
});
