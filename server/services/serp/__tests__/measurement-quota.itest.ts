import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { accountQuotas, projects } from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { getAccountCostOverview } from "#server/services/account/tracking-costs";
import { deleteProjectForUser } from "#server/services/projects/delete";
import { withOwnerLock } from "#server/services/serp/budget";
import {
  estimateAddKeywords,
  estimateBulkKeywords,
  getProjectMonthlyForecast,
  withShownEstimate,
} from "#server/services/serp/cost-estimate";
import {
  createTrackedKeywords,
  updateTrackedKeywordActive,
} from "#server/services/serp/keyword-units";
import { setAccountMeasurementQuota } from "#server/services/serp/measurement-quota";
import { addSerpKeywordsForMcp } from "#server/services/serp/mcp-keywords";
import {
  bulkUpdateTrackedKeywordFetchFrequency,
  bulkUpdateTrackedKeywords,
  updateTrackedKeyword,
} from "#server/services/serp/writes";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { transferProject } from "#server/services/teams/members";
import { toSafeMcpServiceError } from "#server/utils/mcp/error-boundary";
import {
  makeDataforseoLanguage,
  makeDataforseoLocation,
  makeProject,
  makeProjectMember,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// The integration setup pins every file to one connection, which would queue
// the parallel writes below even without the owner lock.
vi.hoisted(() => {
  process.env.DB_POOL_MAX = "5";
});

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

let next = 0;

async function track(
  projectId: number,
  count: number,
  opts: { active?: boolean; fetchFrequency?: string } = {},
) {
  const cuids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const keyword = `quota kw ${(next += 1)}`;
    const unit = await makeSerpKeyword({ keyword, normalizedKeyword: keyword });
    const row = await makeTrackedKeyword({
      projectId,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
      ...opts,
    });
    cuids.push(row.cuid);
  }
  return cuids;
}

/** An owner with a quota and one project. */
async function world(limit: number | null, id = "quota-owner") {
  const owner = await makeUser({ id });
  const project = await makeProject({ userId: owner.id });
  if (limit !== null) {
    await quotaRepo.upsertWeeklyMeasurements(owner.id, limit, owner.id);
  }
  return { owner, project };
}

const words = (count: number) =>
  Array.from({ length: count }, () => `new kw ${(next += 1)}`);

const rows = (projectId: number) => trackedKeywordRepo.listByProject(projectId);

const refusal = (facts: Record<string, number>) => ({
  statusCode: 409,
  data: { code: "measurement_quota_exceeded", ...facts },
});

/**
 * Runs `start` while a second client holds what `take` locks, then commits it.
 * `waiting` resolves once that many backends queue behind a lock, so the order
 * of the writes is not left to chance.
 */
async function withBlocker<T>(
  take: (tx: ReturnType<typeof drizzle>) => Promise<unknown>,
  start: (waiting: (count: number) => Promise<void>) => Promise<Promise<T>[]>,
): Promise<PromiseSettledResult<T>[]> {
  const client = postgres(process.env.DATABASE_URL!, { max: 2 });
  const blocker = drizzle(client);
  let taken!: () => void;
  let release!: () => void;
  const isTaken = new Promise<void>((resolve) => (taken = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const held = blocker.transaction(async (tx) => {
    await take(tx as never);
    taken();
    await released;
  });
  try {
    await isTaken;
    const waiting = async (count: number) => {
      for (let i = 0; i < 200; i += 1) {
        const [row] = await client`
          select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`;
        if (row!.n >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`never saw ${count} backends waiting`);
    };
    const settled = Promise.allSettled(await start(waiting));
    release();
    await held;
    return await settled;
  } finally {
    release();
    await held.catch(() => {});
    await client.end();
  }
}

/** Reads go through, writes to the trackings wait. */
const holdTrackingWrites = (tx: ReturnType<typeof drizzle>) =>
  tx.execute(sql`lock table tracked_keywords in share mode`);

describeIntegration("weekly measurement quota", () => {
  it("accepts exactly 70 and refuses 71, writing nothing", async () => {
    await withCleanDb(async () => {
      const { project } = await world(70);
      expect(
        (
          await createTrackedKeywords(project.id, words(10), {
            fetchFrequency: "high",
          })
        ).created,
      ).toBe(10);
      await expect(
        createTrackedKeywords(project.id, words(1)),
      ).rejects.toMatchObject(
        refusal({ used: 70, requested: 1, limit: 70, free: 0 }),
      );
      expect(await rows(project.id)).toHaveLength(10);
    });
  });

  it("weighs mixed cadences and counts all projects of the owner", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world(10);
      const second = await makeProject({ userId: owner.id });
      await track(project.id, 1, { fetchFrequency: "high" });
      await track(project.id, 1, { fetchFrequency: "low" });
      await track(second.id, 1, { fetchFrequency: "medium" });
      await track(second.id, 3, { fetchFrequency: "high", active: false });

      await expect(
        createTrackedKeywords(second.id, words(2)),
      ).rejects.toMatchObject(
        refusal({ used: 9, requested: 2, limit: 10, free: 1 }),
      );
      expect((await createTrackedKeywords(second.id, words(1))).created).toBe(
        1,
      );
    });
  });

  it("charges nothing for keywords already tracked, active or paused", async () => {
    await withCleanDb(async () => {
      const { project } = await world(2);
      await createTrackedKeywords(project.id, ["alpha", "beta"]);
      const [first] = await rows(project.id);
      await updateTrackedKeyword(project.id, first!.cuid, { active: false });
      await createTrackedKeywords(project.id, ["gamma"]);

      expect(
        await createTrackedKeywords(project.id, ["Alpha", "beta", "gamma"]),
      ).toMatchObject({ created: 0, skipped: 3 });
    });
  });

  it("leaves accounts without a quota unlimited", async () => {
    await withCleanDb(async () => {
      const bare = await world(null, "quota-none");
      const cleared = await world(5, "quota-null");
      await quotaRepo.removeWeeklyMeasurements(
        cleared.owner.id,
        cleared.owner.id,
      );
      for (const { project } of [bare, cleared]) {
        expect(
          (
            await createTrackedKeywords(project.id, words(3), {
              fetchFrequency: "high",
            })
          ).created,
        ).toBe(3);
      }
    });
  });

  it("applies the owner's quota, whoever acts", async () => {
    await withCleanDb(async () => {
      const limited = await world(1, "quota-limited");
      const free = await world(null, "quota-free");
      await makeProjectMember({
        projectId: limited.project.id,
        userId: free.owner.id,
        role: "editor",
      });
      await makeProjectMember({
        projectId: free.project.id,
        userId: limited.owner.id,
        role: "editor",
      });
      await expect(
        addSerpKeywordsForMcp({
          userId: free.owner.id,
          projectCuid: limited.project.cuid,
          keywords: words(2),
        }),
      ).rejects.toMatchObject(refusal({ used: 0, requested: 2 }));
      expect(
        await addSerpKeywordsForMcp({
          userId: limited.owner.id,
          projectCuid: free.project.cuid,
          keywords: words(2),
        }),
      ).toMatchObject({ status: "added" });
    });
  });

  it("tells an MCP client the numbers", async () => {
    await withCleanDb(async () => {
      await makeDataforseoLanguage({
        languageCode: "de",
        languageName: "German",
      });
      await makeDataforseoLocation({
        locationCode: 2276,
        locationName: "Germany",
        countryIsoCode: "DE",
        locationType: "Country",
        defaultLanguageCode: "de",
      });
      const { owner, project } = await world(8);
      await track(project.id, 1, { fetchFrequency: "high" });
      const error = await addSerpKeywordsForMcp({
        userId: owner.id,
        projectCuid: project.cuid,
        keywords: words(2),
      }).catch((thrown: unknown) => thrown);

      expect(toSafeMcpServiceError(error)).toEqual({
        statusCode: 409,
        message: expect.stringContaining(
          "In use: 7 of 8 measurements per week, requested: 2, free: 1",
        ),
      });
    });
  });

  it("changes nothing when a bulk change is too much, and reports free", async () => {
    await withCleanDb(async () => {
      const { project } = await world(10);
      const active = await track(project.id, 3);
      const paused = await track(project.id, 8, { active: false });

      await expect(
        bulkUpdateTrackedKeywordFetchFrequency(project.id, active, "high"),
      ).rejects.toMatchObject(
        refusal({ used: 3, requested: 18, limit: 10, free: 7 }),
      );
      await expect(
        bulkUpdateTrackedKeywords(project.id, paused, { active: true }),
      ).rejects.toMatchObject(
        refusal({ used: 3, requested: 8, limit: 10, free: 7 }),
      );
      await expect(
        updateTrackedKeyword(project.id, paused[0]!, {
          active: true,
          fetchFrequency: "high",
        }),
      ).resolves.toEqual({ ok: true });
      await expect(
        updateTrackedKeyword(project.id, paused[1]!, {
          active: true,
          fetchFrequency: "high",
        }),
      ).rejects.toMatchObject(refusal({ used: 10, requested: 7 }));
      const after = await rows(project.id);
      expect(after.filter((row) => row.active)).toHaveLength(4);
      expect(after.filter((row) => row.fetchFrequency === "high")).toHaveLength(
        1,
      );
    });
  });

  it("ignores foreign cuids and keeps the invalid cadence answer", async () => {
    await withCleanDb(async () => {
      const { project } = await world(0);
      const other = await world(null, "quota-other");
      const foreign = await track(other.project.id, 1, { active: false });
      const own = await track(project.id, 1, { active: false });

      expect(
        await bulkUpdateTrackedKeywords(project.id, foreign, { active: true }),
      ).toEqual({ updated: 0 });
      expect(
        await updateTrackedKeyword(project.id, own[0]!, {
          active: true,
          fetchFrequency: "hourly",
        }),
      ).toEqual({ ok: false, reason: "invalid_fetch_frequency" });
    });
  });

  it("frees at once on pausing and on deleting a project", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world(2);
      const second = await makeProject({ userId: owner.id });
      const [first] = await track(project.id, 1);
      await track(second.id, 1);
      await expect(
        createTrackedKeywords(project.id, words(1)),
      ).rejects.toMatchObject({ statusCode: 409 });

      await updateTrackedKeyword(project.id, first!, { active: false });
      await createTrackedKeywords(project.id, words(1));

      await deleteProjectForUser({
        userId: owner.id,
        projectCuid: second.cuid,
      });
      await createTrackedKeywords(project.id, words(1));
      expect((await getAccountCostOverview(owner.id)).quota).toEqual({
        used: 2,
        limit: 2,
      });
    });
  });

  it("keeps everything under a lowered limit and still allows lowering", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world(100);
      const cuids = await track(project.id, 3, { fetchFrequency: "high" });
      await setAccountMeasurementQuota(owner.id, owner.id, 5);

      expect((await rows(project.id)).every((row) => row.active)).toBe(true);
      await expect(
        createTrackedKeywords(project.id, words(1)),
      ).rejects.toMatchObject(refusal({ used: 21, limit: 5, free: 0 }));
      expect(
        await updateTrackedKeyword(project.id, cuids[0]!, { active: false }),
      ).toEqual({ ok: true });
      await bulkUpdateTrackedKeywordFetchFrequency(project.id, cuids, "low");
      // The paused one comes back only with room for it.
      await expect(
        updateTrackedKeyword(project.id, cuids[0]!, { active: true }),
      ).resolves.toEqual({ ok: true });
    });
  });

  it("checks the admin row patch when activating", async () => {
    await withCleanDb(async () => {
      const { project } = await world(0);
      await track(project.id, 1, { active: false });
      const [row] = await rows(project.id);
      await expect(
        updateTrackedKeywordActive(row!.id, true),
      ).rejects.toMatchObject(refusal({ requested: 1 }));
      expect((await rows(project.id))[0]!.active).toBe(false);
      expect(await updateTrackedKeywordActive(row!.id, false)).toMatchObject({
        id: row!.id,
      });
      expect(await updateTrackedKeywordActive(999_999, true)).toBeNull();
    });
  });

  it("keeps a later monthly spend limit when the quota changes", async () => {
    await withCleanDb(async () => {
      const { owner } = await world(5);
      await db.update(accountQuotas).set({ monthlySpendUsd: 12.5 });
      await setAccountMeasurementQuota(owner.id, owner.id, 9);
      await setAccountMeasurementQuota(owner.id, owner.id, null);
      const [row] = await db.select().from(accountQuotas);
      expect(row).toMatchObject({
        weeklyMeasurements: null,
        monthlySpendUsd: 12.5,
      });
    });
  });

  it("reports the quota in the estimates and hides it from viewers", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world(10);
      const viewer = await makeUser({ id: "quota-viewer" });
      await makeProjectMember({
        projectId: project.id,
        userId: viewer.id,
        role: "viewer",
      });
      const paused = await track(project.id, 2, { active: false });
      await track(project.id, 1, { fetchFrequency: "high" });

      const add = await withShownEstimate(
        owner.id,
        estimateAddKeywords(
          { ...project, userId: owner.id, ...noDefaults },
          { keywords: words(4) },
          { withQuota: true },
        ),
      );
      expect(add.quota).toMatchObject({
        used: 7,
        requested: 4,
        free: 3,
        exceeds: true,
      });
      expect(
        (
          await estimateBulkKeywords(project.id, paused, {
            active: true,
          })
        ).quota,
      ).toMatchObject({ requested: 2, after: 9, exceeds: false });
      expect((await estimateBulkKeywords(project.id, paused)).quota).toBeNull();

      const asked = (userId: string) =>
        getProjectMonthlyForecast(project.id, {
          userId,
          projectCuid: project.cuid,
        });
      expect((await asked(owner.id)).quota).toEqual({ used: 7, limit: 10 });
      expect((await asked(viewer.id)).quota).toBeNull();
    });
  });

  it("cannot be exceeded by two parallel adds", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world(3);
      const second = await makeProject({ userId: owner.id });
      const results = await withBlocker(holdTrackingWrites, async (waiting) => {
        const writes = [
          createTrackedKeywords(project.id, words(2)),
          createTrackedKeywords(second.id, words(2)),
        ];
        await waiting(2);
        return writes;
      });

      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      expect(
        await trackedKeywordRepo.listQuotaRowsByOwner(owner.id),
      ).toHaveLength(2);
    });
  });

  it("cannot be exceeded by an add next to a reactivation", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await world(1);
      const [paused] = await track(project.id, 1, { active: false });
      const results = await withBlocker(holdTrackingWrites, async (waiting) => {
        const writes: Promise<unknown>[] = [
          createTrackedKeywords(project.id, words(1)),
          updateTrackedKeyword(project.id, paused!, { active: true }),
        ];
        await waiting(2);
        return writes;
      });

      expect(results.map((r) => r.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      expect(
        (await trackedKeywordRepo.listQuotaRowsByOwner(owner.id)).filter(
          (row) => row.active,
        ),
      ).toHaveLength(1);
    });
  });

  it("locks the new owner when the project moved while it waited", async () => {
    await withCleanDb(async () => {
      const before = await world(null, "quota-before");
      const after = await world(null, "quota-after");
      const probe = postgres(process.env.DATABASE_URL!, { max: 1 });
      try {
        const [result] = await withBlocker(
          async (tx) => {
            await tx.execute(
              sql`select pg_advisory_xact_lock(hashtext(${before.owner.id}))`,
            );
            await tx
              .update(projects)
              .set({ userId: after.owner.id })
              .where(eq(projects.id, before.project.id));
          },
          async (waiting) => {
            const write = withOwnerLock(before.project.id, async () => {
              const [row] = await probe`
                select pg_try_advisory_xact_lock(hashtext(${after.owner.id})) as free`;
              return row!.free as boolean;
            });
            await waiting(1);
            return [write];
          },
        );
        // Not free to anyone else: the write holds the new owner's lock.
        expect(result).toEqual({ status: "fulfilled", value: false });
      } finally {
        await probe.end();
      }
    });
  });
});

const noDefaults = {
  defaultSerpLocationCode: null,
  defaultSerpLanguageCode: null,
};

describeIntegration("quota on project transfer", () => {
  async function handover(limit: number | null, tracked: number) {
    const from = await world(null, "quota-from");
    const to = await world(limit, "quota-to");
    await track(to.project.id, 1);
    await track(from.project.id, tracked);
    const member = await makeProjectMember({
      projectId: from.project.id,
      userId: to.owner.id,
      role: "editor",
    });
    await updateInstanceSettings(from.owner.id, { "teams.enabled": true });
    const transfer = () =>
      transferProject(from.owner.id, from.project.cuid, member.cuid, {
        publishRevoked: async () => {},
      });
    const ownerNow = async () =>
      (
        await db
          .select({ userId: projects.userId })
          .from(projects)
          .where(eq(projects.id, from.project.id))
      )[0]!.userId;
    return { from, to, transfer, ownerNow };
  }

  it("refuses without numbers when the recipient has no room", async () => {
    await withCleanDb(async () => {
      const w = await handover(2, 2);
      const error = await w.transfer().catch((thrown: unknown) => thrown);
      expect(error).toMatchObject({ statusCode: 409 });
      expect((error as { data: unknown }).data).toEqual({
        code: "transfer_quota_exceeded",
      });
      expect(await w.ownerNow()).toBe(w.from.owner.id);
    });
  });

  it("allows a project that fits", async () => {
    await withCleanDb(async () => {
      const w = await handover(3, 2);
      await w.transfer();
      expect(await w.ownerNow()).toBe(w.to.owner.id);
    });
  });

  it("allows a project without usage into a full account", async () => {
    await withCleanDb(async () => {
      const w = await handover(0, 0);
      await w.transfer();
      expect(await w.ownerNow()).toBe(w.to.owner.id);
    });
  });

  it("counts an add of the recipient that is still being written", async () => {
    await withCleanDb(async () => {
      const w = await handover(3, 2);
      const [add, transfer] = await withBlocker<unknown>(
        holdTrackingWrites,
        async (waiting) => {
          const adding = createTrackedKeywords(w.to.project.id, words(1));
          await waiting(1);
          const transferring = w.transfer();
          await waiting(2);
          return [adding, transferring];
        },
      );
      expect(add!.status).toBe("fulfilled");
      expect(transfer).toMatchObject({
        status: "rejected",
        reason: { data: { code: "transfer_quota_exceeded" } },
      });
    });
  });
});
