import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  pageComparisonBacklinkReads,
  providerCostEntries,
  user,
} from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import {
  clearProviderRedis,
  createFakeProvider,
} from "#server/test/backlinks-fake-provider";
import { makePageComparison, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { seedKeyword } from "#server/test/page-comparison-seed";

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const { estimateComparisonBacklinks, runComparisonBacklinks } =
  await import("../backlinks");

const fake = createFakeProvider();
const PER_PAGE_USD = 0.024036;
/** The caller agreed to pay up to this much. */
const AGREED = { maxCostUsd: 1 };

const URLS = [
  "https://meine-seite.example/hochzeit/",
  "https://rivale-beispiel.de/a/",
  "https://zweite-beispiel.de/b/",
];

async function setup(enabled = true) {
  await db
    .insert(user)
    .values({
      id: "admin-1",
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
  if (enabled)
    await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
  const seeded = await seedKeyword();
  const comparison = await makePageComparison({
    projectId: seeded.project.id,
    trackedKeywordId: seeded.tracked.id,
    status: "done",
    pages: URLS.map((url, slot) => ({
      slot: slot as 0 | 1 | 2,
      url,
      status: "done" as const,
    })),
  });
  return { ...seeded, comparison };
}

const ledgerSum = async () =>
  (await db.select().from(providerCostEntries)).reduce(
    (sum, row) => sum + Number(row.costUsd),
    0,
  );

const readRows = () => db.select().from(pageComparisonBacklinkReads);

beforeEach(async () => {
  fake.reset();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(fake.transport);
  await clearProviderRedis();
});

afterEach(() => {
  setDataForSeoTransport(null);
  Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
  Reflect.deleteProperty(process.env, "DATAFORSEO_PASSWORD");
});

describeIntegration("comparison backlinks", () => {
  it("estimates the sum of the three pages without sending anything", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();

      const estimate = await estimateComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        {},
      );

      expect(estimate.units).toBe(3);
      expect(estimate.cached).toBe(false);
      expect(estimate.expectedUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);
      expect(estimate.maxUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);
      expect(estimate.amountsVisible).toBe(true);
      expect(fake.sent).toHaveLength(0);

      const one = await estimateComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        { slots: [1] },
      );
      expect(one.units).toBe(1);
      expect(one.maxUsd).toBeCloseTo(PER_PAGE_USD, 8);
    }));

  it("appends one read per page and prices a second run at 0 and cached", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();

      const result = await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        AGREED,
      );

      expect(fake.sent).toHaveLength(3);
      expect(fake.sent.map((s) => s.body.target)).toEqual([
        "https://meine-seite.example/hochzeit/",
        "https://rivale-beispiel.de/a/",
        "https://zweite-beispiel.de/b/",
      ]);
      expect(result.pages.map((p) => p.slot)).toEqual([0, 1, 2]);
      expect(result.pages[0]!.backlinks).toMatchObject({
        backlinks: 1200,
        referringDomains: 80,
        referringPages: 400,
        rank: 41,
        spamScore: 12,
        found: true,
        cached: false,
        readCount: 1,
      });
      expect(result.pages.every((p) => p.failure === null)).toBe(true);
      expect(result.costUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);
      expect(await readRows()).toHaveLength(3);

      const again = await estimateComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        {},
      );
      expect(again.cached).toBe(true);
      expect(again.expectedUsd).toBe(0);
    }));

  it("reads again with refresh, prices it in full and counts two reads", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        AGREED,
      );

      const estimate = await estimateComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        { refresh: true },
      );
      expect(estimate.cached).toBe(false);
      expect(estimate.expectedUsd).toBeCloseTo(3 * PER_PAGE_USD, 8);

      const second = await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        { ...AGREED, refresh: true },
      );
      expect(fake.sent).toHaveLength(6);
      expect(second.pages[0]!.backlinks?.readCount).toBe(2);
      expect(await readRows()).toHaveLength(6);
    }));

  it("answers a cached page at no cost without counting a second read", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      await runComparisonBacklinks(owner.id, project.cuid, comparison.cuid, {
        ...AGREED,
        slots: [0],
      });
      const result = await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        AGREED,
      );
      expect(fake.sent).toHaveLength(3);
      // Served from the cache at $0; it is the first read's data, not a refresh.
      expect(result.pages[0]!.backlinks).toMatchObject({
        cached: false,
        readCount: 1,
      });
      expect(result.pages[1]!.backlinks).toMatchObject({ readCount: 1 });
      expect(result.costUsd).toBeCloseTo(2 * PER_PAGE_USD, 8);
      expect(await readRows()).toHaveLength(3);
    }));

  it("needs the caller's consent for a paid run and sends nothing without it", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      for (const input of [{}, { refresh: true }, { slots: [1] }]) {
        await expect(
          runComparisonBacklinks(
            owner.id,
            project.cuid,
            comparison.cuid,
            input,
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "confirm_required" },
        });
      }
      expect(fake.sent).toHaveLength(0);
      expect(await readRows()).toHaveLength(0);
    }));

  it("runs without consent when the cache answers every page", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        AGREED,
      );

      const again = await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        {},
      );

      expect(fake.sent).toHaveLength(3);
      expect(again.costUsd).toBe(0);
      expect(again.pages.every((p) => p.backlinks !== null)).toBe(true);
    }));

  it("refuses a ceiling below the estimate with 422 and sends nothing", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      await expect(
        runComparisonBacklinks(owner.id, project.cuid, comparison.cuid, {
          maxCostUsd: PER_PAGE_USD * 2,
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        data: { code: "cost_above_max" },
      });
      expect(fake.sent).toHaveLength(0);
      expect(await readRows()).toHaveLength(0);
    }));

  it("books a billed failure against the budget and writes no read for it", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      let answers = 0;
      fake.beforeAnswer = async () => {
        answers += 1;
        if (answers === 2) fake.failSummaryWith = 50000;
      };

      const result = await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        { maxCostUsd: 3 * PER_PAGE_USD },
      );

      expect(result.pages[0]!.backlinks).not.toBeNull();
      expect(result.pages[1]).toMatchObject({
        backlinks: null,
        failure: "provider_failed",
      });
      expect(result.pages[2]!.backlinks).toBeNull();
      expect(await readRows()).toHaveLength(1);
      expect(result.costUsd).toBeCloseTo(await ledgerSum(), 8);
      expect(result.costUsd).toBeLessThanOrEqual(3 * PER_PAGE_USD + 1e-9);
    }));

  it("answers 503 backlinks_not_enabled for estimate and run", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup(false);
      for (const call of [
        estimateComparisonBacklinks,
        runComparisonBacklinks,
      ]) {
        await expect(
          call(owner.id, project.cuid, comparison.cuid, {}),
        ).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "backlinks_not_enabled" },
        });
      }
      expect(fake.sent).toHaveLength(0);
    }));

  it("answers 503 backlinks_not_activated and writes no read", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      fake.notActivated = true;
      await expect(
        runComparisonBacklinks(owner.id, project.cuid, comparison.cuid, AGREED),
      ).rejects.toMatchObject({
        statusCode: 503,
        data: { code: "backlinks_not_activated" },
      });
      expect(fake.sent).toHaveLength(1);
      expect(await readRows()).toHaveLength(0);
    }));

  it("hides amounts from an owner who may not see them, and still runs on confirmed", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      await updateInstanceSettings("admin-1", {
        "spend.ownersSeeAmounts": false,
      });

      const estimate = await estimateComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        {},
      );
      expect(estimate).toMatchObject({
        expectedUsd: null,
        maxUsd: null,
        amountsVisible: false,
      });

      const result = await runComparisonBacklinks(
        owner.id,
        project.cuid,
        comparison.cuid,
        { confirmed: true },
      );
      expect(result.costUsd).toBeNull();
      expect(result.pages[0]!.backlinks?.costUsd).toBeNull();
      expect(fake.sent).toHaveLength(3);
      const [row] = await db
        .select()
        .from(pageComparisonBacklinkReads)
        .where(eq(pageComparisonBacklinkReads.cached, false))
        .limit(1);
      expect(Number(row!.costUsd)).toBeCloseTo(PER_PAGE_USD, 8);
    }));

  it("answers 404 for a stranger and 400 for slots that match no page", () =>
    withCleanDb(async () => {
      const { user: owner, project, comparison } = await setup();
      const stranger = await makeUser();
      for (const call of [
        estimateComparisonBacklinks,
        runComparisonBacklinks,
      ]) {
        await expect(
          call(stranger.id, project.cuid, comparison.cuid, {}),
        ).rejects.toMatchObject({ statusCode: 404 });
      }
      await expect(
        estimateComparisonBacklinks(owner.id, project.cuid, "unbekannt", {}),
      ).rejects.toMatchObject({ statusCode: 404 });
      await makePageComparison({
        projectId: project.id,
        trackedKeywordId: comparison.trackedKeywordId,
        status: "done",
        pages: [
          { slot: 0, url: URLS[0]! },
          { slot: 1, url: URLS[1]! },
        ],
      }).then((two) =>
        expect(
          estimateComparisonBacklinks(owner.id, project.cuid, two.cuid, {
            slots: [2],
          }),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_slots" },
        }),
      );
      expect(fake.sent).toHaveLength(0);
    }));
});
