/**
 * The monthly spend cap of an account (RANKH-106): planned rankings may use the
 * whole cap, everything else only what they leave free.
 */
import { readFileSync } from "node:fs";

import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  accountSpendDaily,
  projects,
  serpKeywords,
  serpTaskLog,
  spendReservations,
  trackedKeywords,
  user,
} from "#server/db/schema.postgres";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { getAccountCostOverview } from "#server/services/account/tracking-costs";
import {
  requestAccountDeletion,
  runAccountDeletion,
} from "#server/services/admin/account-deletion";
import { deleteProjectForUser } from "#server/services/projects/delete";
import { fetchPaaLive } from "#server/services/provider/calls/serp";
import {
  recordPostedVolumeTasks,
  type VolumeGroupPlan,
} from "#server/services/provider/task-ledger";
import { createTrackedKeywords } from "#server/services/serp/keyword-units";
import {
  bulkUpdateTrackedKeywordFetchFrequency,
  bulkUpdateTrackedKeywords,
  updateTrackedKeyword,
} from "#server/services/serp/writes";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { transferProject } from "#server/services/teams/members";
import {
  makeProject,
  makeProjectMember,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { queues } from "#server/workers/queues";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#server/workers/lib/serp/dataforseo")
  >()),
  DataForSeoSerpProvider: vi.fn(function () {
    return { enqueue: enqueueMock };
  }),
}));
vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

vi.setConfig({ testTimeout: 120_000 });

const { spendGuard } = await import("../guard");
const { getAccountStanding, setAccountSpendLimit } =
  await import("../account-spend");
const { getProjectSpend } = await import("../project-spend");
const { enqueueSerpTasks } = await import("../../serp/enqueue");

/** 2026-07-12: a daily unit has 20 runs left in July. */
const NOW = new Date("2026-07-12T10:00:00.000Z");
/** One SERP task at the default depth. */
const TASK = 0.0018;
const DAILY_REST = 20 * TASK;
const ADMIN_ID = "admin-1";
const round = (value: number) => Math.round(value * 1e8) / 1e8;

let taskCounter = 0;
let keywordCounter = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  taskCounter = 0;
  enqueueMock.mockReset();
  enqueueMock.mockImplementation(async (inputs: unknown[]) =>
    inputs.map(() => ({
      providerTaskId: `task-${(taskCounter += 1)}`,
      costUsd: 0.0006,
    })),
  );
});
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await queues.serpEnqueue.close();
});

async function ensureAdmin() {
  await db
    .insert(user)
    .values({
      id: ADMIN_ID,
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
}

async function cap(userId: string, usd: number | null) {
  await ensureAdmin();
  await setAccountSpendLimit(ADMIN_ID, userId, usd);
}

async function account(id?: string) {
  const owner = await makeUser(id ? { id } : {});
  const project = await makeProject({ userId: owner.id });
  return { owner, project };
}

/** An active tracking on its own unit (or on `unitId`). */
async function track(
  projectId: number,
  options: { frequency?: string; active?: boolean; unitId?: number } = {},
) {
  const { frequency = "high", active = true } = options;
  const keyword = `account kw ${(keywordCounter += 1)}`;
  const unitId =
    options.unitId ??
    (
      await makeSerpKeyword({
        keyword,
        normalizedKeyword: keyword,
        fetchFrequency: frequency,
      })
    ).id;
  const row = await makeTrackedKeyword({
    projectId,
    serpKeywordId: unitId,
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency: frequency,
    active,
  });
  return { unitId, cuid: row.cuid };
}

async function seedSpent(userId: string, usd: number, day = "2026-07-02") {
  await db
    .insert(accountSpendDaily)
    .values({ day, userId, chargedUsd: round(usd) });
}

async function spentBy(userId: string) {
  const rows = await db
    .select()
    .from(accountSpendDaily)
    .where(eq(accountSpendDaily.userId, userId));
  return round(rows.reduce((sum, row) => sum + row.chargedUsd, 0));
}

const context = (
  projectId: number,
  ownerId: string,
  feature: "paa_live" | "backlink_archive" | "domain_watch" = "paa_live",
) => ({ projectId, ownerId, userId: ownerId, actorReason: null, feature });

const estimate = (maxUsd: number) => ({
  expectedUsd: maxUsd,
  maxUsd,
  units: 1,
  assumptions: [],
});

/** Holds `usd` and gives it straight back, so the next check starts clean. */
async function tryReserve(
  ctx: ReturnType<typeof context>,
  usd: number,
  klass: "scheduled" | "adhoc" = "adhoc",
) {
  const held = await spendGuard.reserve(ctx, estimate(usd), { class: klass });
  await spendGuard.release(held);
  return held;
}

const rankCheck = (
  unitId: number,
  ...payers: { projectId: number; ownerId: string }[]
) => ({
  unitId,
  actualUsd: TASK,
  charges: payers.map((payer) => ({ ...payer, chargedUsd: TASK })),
});

const refusedBy = (resumesOn: string | null) => ({
  statusCode: 402,
  data: { code: "spend_limit_reached", scope: "account_month", resumesOn },
});

describeIntegration("account spend cap", () => {
  it("holds a request at exactly the cap and refuses just above, without the ad-hoc ceiling", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 1);
      await seedSpent(owner.id, 0.9);
      const ctx = context(project.id, owner.id);

      await expect(tryReserve(ctx, 0.1)).resolves.toMatchObject({
        projectId: project.id,
      });
      await expect(tryReserve(ctx, 0.10000001)).rejects.toMatchObject(
        refusedBy("2026-08-01"),
      );
      await expect(
        spendGuard.check(ctx, estimate(0.2), "adhoc"),
      ).rejects.toMatchObject(refusedBy("2026-08-01"));
    });
  });

  it("shares the cap between the projects of one owner, held reservations included", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const second = await makeProject({ userId: owner.id });
      await cap(owner.id, 1);

      await spendGuard.reserve(context(project.id, owner.id), estimate(0.6), {
        class: "adhoc",
      });

      await expect(
        tryReserve(context(second.id, owner.id), 0.5),
      ).rejects.toMatchObject(refusedBy("2026-08-01"));
      await expect(
        tryReserve(context(second.id, owner.id), 0.4),
      ).resolves.toBeDefined();
    });
  });

  it("leaves an account without a cap alone: nothing is held", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await seedSpent(owner.id, 1000);

      const held = await spendGuard.reserve(
        context(project.id, owner.id),
        estimate(500),
        { class: "adhoc" },
      );

      expect(held.id).toBeNull();
      expect(await db.select().from(spendReservations)).toHaveLength(0);
    });
  });

  it("keeps the planned rankings' part from everything else", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const first = await track(project.id);
      await track(project.id);
      await cap(owner.id, 1);
      // Exactly the planned rankings are left.
      await seedSpent(owner.id, 1 - 2 * DAILY_REST);

      await expect(
        tryReserve(context(project.id, owner.id), 0.001),
      ).rejects.toMatchObject(refusedBy("2026-08-01"));
      for (const feature of ["backlink_archive", "domain_watch"] as const) {
        await expect(
          tryReserve(
            context(project.id, owner.id, feature),
            0.001,
            "scheduled",
          ),
        ).rejects.toMatchObject(refusedBy("2026-08-01"));
      }
      const payer = { projectId: project.id, ownerId: owner.id };
      const volume = await spendGuard.reserveRankChecks(
        [rankCheck(first.unitId, payer)],
        NOW,
        { feature: "search_volume" },
      );
      expect(volume.decisions.get(first.unitId)?.refused).toEqual([
        { projectId: project.id, scope: "account_month" },
      ]);

      const planned = await spendGuard.reserveRankChecks(
        [rankCheck(first.unitId, payer)],
        NOW,
      );
      expect(planned.decisions.get(first.unitId)?.payers).toEqual([project.id]);
    });
  });

  it("gives no date when waiting cannot help", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await track(project.id);
      await cap(owner.id, 0.06);

      // A daily keyword plans 0.0548 a month: 0.03 never fits beside it.
      await expect(
        tryReserve(context(project.id, owner.id), 0.03),
      ).rejects.toMatchObject(refusedBy(null));
    });
  });

  it("lets a first measurement replace today's planned one, and no more", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const tracked = await track(project.id);
      await cap(owner.id, 1);
      await seedSpent(owner.id, 1 - DAILY_REST);
      const item = rankCheck(tracked.unitId, {
        projectId: project.id,
        ownerId: owner.id,
      });
      const requested = () =>
        spendGuard.reserveRankChecks([item], NOW, { requested: true });

      const first = await requested();
      expect(first.decisions.get(tracked.unitId)?.payers).toEqual([project.id]);
      await spendGuard.releaseRankChecks(first);

      // Posted today: another measurement would come out of the planned runs.
      await db.update(serpKeywords).set({ lastEnqueuedAt: NOW });
      await seedSpent(owner.id, TASK, "2026-07-12");
      const second = await requested();
      expect(second.decisions.get(tracked.unitId)?.refused).toEqual([
        { projectId: project.id, scope: "account_month" },
      ]);
    });
  });

  it("ends at the cap when keywords are added, measured and deleted over and over", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 0.06);
      let refused = 0;
      for (let turn = 0; turn < 20; turn += 1) {
        const { serpKeywordIds } = await createTrackedKeywords(
          project.id,
          ["loop keyword"],
          { fetchFrequency: "high" },
        );
        const result = await enqueueSerpTasks(serpKeywordIds);
        refused += result.skippedSpendLimit;
        await db.update(serpTaskLog).set({ retrievedAt: new Date() });
        if (turn < 19) await db.delete(trackedKeywords);
      }

      // The last tracking keeps 19 runs planned; 14 posts fit beside them.
      expect(await spentBy(owner.id)).toBe(round(14 * TASK));
      expect(refused).toBe(6);
    });
  });

  it("starts anew with the next UTC month", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 1);
      await seedSpent(owner.id, 1);
      const ctx = context(project.id, owner.id);
      await expect(tryReserve(ctx, 0.5)).rejects.toMatchObject(
        refusedBy("2026-08-01"),
      );

      vi.setSystemTime(new Date("2026-08-01T00:00:00.000Z"));
      await expect(tryReserve(ctx, 0.5)).resolves.toBeDefined();
    });
  });

  it("leaves a capped tracker of a shared unit out while the other pays", async () => {
    await withCleanDb(async () => {
      const capped = await account("cap-owner");
      const free = await account("free-owner");
      const { unitId } = await track(capped.project.id);
      await track(free.project.id, { unitId });
      await cap(capped.owner.id, 0);

      const reservation = await spendGuard.reserveRankChecks(
        [
          rankCheck(
            unitId,
            { projectId: capped.project.id, ownerId: capped.owner.id },
            { projectId: free.project.id, ownerId: free.owner.id },
          ),
        ],
        NOW,
      );

      expect(reservation.decisions.get(unitId)).toMatchObject({
        admitted: true,
        payers: [free.project.id],
        refused: [{ projectId: capped.project.id, scope: "account_month" }],
      });
    });
  });

  it("adds up two projects of one owner on the same unit", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const second = await makeProject({ userId: owner.id });
      const { unitId } = await track(project.id);
      await track(second.id, { unitId });
      await cap(owner.id, 1);
      await seedSpent(owner.id, 1 - TASK);

      const reservation = await spendGuard.reserveRankChecks(
        [
          rankCheck(
            unitId,
            { projectId: project.id, ownerId: owner.id },
            { projectId: second.id, ownerId: owner.id },
          ),
        ],
        NOW,
      );

      expect(reservation.decisions.get(unitId)?.payers).toEqual([project.id]);
    });
  });

  it("keeps what a deleted or handed over project cost, open reservations included", async () => {
    await withCleanDb(async () => {
      const from = await account("from-owner");
      const to = await makeUser({ id: "to-owner" });
      const other = await makeProject({ userId: from.owner.id });
      const member = await makeProjectMember({
        projectId: other.id,
        userId: to.id,
        role: "editor",
      });
      await updateInstanceSettings(from.owner.id, { "teams.enabled": true });
      await cap(from.owner.id, 1);
      await seedSpent(from.owner.id, 0.3);
      for (const project of [from.project, other]) {
        await spendGuard.reserve(
          context(project.id, from.owner.id),
          estimate(0.3),
          { class: "adhoc" },
        );
      }

      await deleteProjectForUser({
        userId: from.owner.id,
        projectCuid: from.project.cuid,
      });
      await transferProject(from.owner.id, other.cuid, member.cuid, {
        publishRevoked: async () => {},
      });

      const rows = await db.select().from(spendReservations);
      expect(rows.map((row) => [row.projectId, row.ownerId]).sort()).toEqual(
        expect.arrayContaining([
          [null, from.owner.id],
          [other.id, from.owner.id],
        ]),
      );
      const next = await makeProject({ userId: from.owner.id });
      await expect(
        tryReserve(context(next.id, from.owner.id), 0.2),
      ).rejects.toMatchObject(refusedBy("2026-08-01"));
      // The new owner starts with nothing of it.
      await cap(to.id, 1);
      await expect(
        tryReserve(context(other.id, to.id), 1),
      ).resolves.toBeDefined();
    });
  });

  it("charges a volume task to the owner the plan captured", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const plan: VolumeGroupPlan = {
        trackedKeywords: new Set(["gone"]),
        payers: [
          {
            projectId: project.id,
            ownerId: owner.id,
            keywords: new Set(["gone"]),
          },
        ],
      };
      await db.delete(projects).where(eq(projects.id, project.id));

      await recordPostedVolumeTasks(
        [
          {
            providerTaskId: "volume-1",
            costUsd: 0.06,
            keywords: ["gone"],
            locationCode: 2276,
            languageCode: "de",
          },
        ],
        undefined,
        new Map([["2276:de", plan]]),
      );

      expect(await spentBy(owner.id)).toBe(0.06);
    });
  });

  it("applies the migration's backfill to the running month, twice without harm", async () => {
    await withCleanDb(async () => {
      vi.useRealTimers();
      const { owner, project } = await account();
      await db.execute(sql`
        insert into provider_cost_daily (day, project_id, provider, feature, charged_usd, calls)
        values
          ((now() at time zone 'utc')::date, ${project.id}, 'dataforseo', 'paa_live', 0.25, 1),
          ((now() at time zone 'utc')::date, ${project.id}, 'dataforseo', 'rank_tracking', 0.5, 1),
          (date_trunc('month', now() at time zone 'utc')::date - 1, ${project.id}, 'dataforseo', 'paa_live', 9, 1)
      `);
      const statements = readFileSync(
        new URL(
          "../../../db/migrations/postgres/0113_account_spend.sql",
          import.meta.url,
        ),
        "utf8",
      ).split("--> statement-breakpoint");

      for (let run = 0; run < 2; run += 1) {
        for (const statement of statements) {
          await db.execute(sql.raw(statement));
        }
      }

      expect(await spentBy(owner.id)).toBe(0.75);
    });
  });

  it("lets an account with spend rows be deleted", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 1);
      await seedSpent(owner.id, 0.5);
      await spendGuard.reserve(context(project.id, owner.id), estimate(0.1), {
        class: "adhoc",
      });
      await deleteProjectForUser({
        userId: owner.id,
        projectCuid: project.cuid,
      });

      const [{ email }] = (await db
        .select({ email: user.email })
        .from(user)
        .where(eq(user.id, owner.id))) as [{ email: string }];
      await requestAccountDeletion({
        userId: owner.id,
        requestedBy: ADMIN_ID,
        confirmEmail: email,
      });
      await expect(runAccountDeletion(owner.id)).resolves.toEqual({
        status: "done",
      });
      expect(await spentBy(owner.id)).toBe(0.5);
    });
  });
});

describeIntegration("account spend cap: a request in flight", () => {
  const saved = {
    login: process.env.DATAFORSEO_LOGIN,
    password: process.env.DATAFORSEO_PASSWORD,
  };
  let during: () => Promise<unknown> = async () => {};
  const transport: DataForSeoTransport = async () => {
    await during();
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.004,
        tasks: [
          {
            id: `live-${(taskCounter += 1)}`,
            status_code: 20000,
            status_message: "Ok.",
            cost: 0.004,
            result: [{ items: [] }],
          },
        ],
      },
    };
  };

  beforeEach(() => {
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    setDataForSeoTransport(transport);
  });
  afterEach(() => {
    setDataForSeoTransport(null);
    for (const [name, value] of [
      ["DATAFORSEO_LOGIN", saved.login],
      ["DATAFORSEO_PASSWORD", saved.password],
    ] as const) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  });

  const call = (actor: string, projectCuid: string, keyword: string) =>
    fetchPaaLive(
      { actor, projectCuid, feature: "paa_live" },
      { keyword, locationCode: 2276, languageCode: "de", clickDepth: 0 },
    );

  it("charges the owner it started with when the project is deleted meanwhile", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 1);
      during = () =>
        deleteProjectForUser({ userId: owner.id, projectCuid: project.cuid });

      await call(owner.id, project.cuid, "deleted in flight");

      expect(await spentBy(owner.id)).toBe(0.004);
    });
  });

  it("charges the owner it started with when the project changes hands meanwhile", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account("flight-from");
      const to = await makeUser({ id: "flight-to" });
      const member = await makeProjectMember({
        projectId: project.id,
        userId: to.id,
        role: "editor",
      });
      await updateInstanceSettings(owner.id, { "teams.enabled": true });
      await cap(owner.id, 1);
      during = () =>
        transferProject(owner.id, project.cuid, member.cuid, {
          publishRevoked: async () => {},
        });

      await call(owner.id, project.cuid, "moved in flight");

      expect(await spentBy(owner.id)).toBe(0.004);
      expect(await spentBy(to.id)).toBe(0);
    });
  });
});

describeIntegration("account spend cap: settings that raise the plan", () => {
  const overLimit = {
    statusCode: 409,
    data: { code: "planned_rankings_over_limit" },
  };
  const rows = (projectId: number) =>
    trackedKeywordRepo.listByProject(projectId);

  it("refuses new keywords that would plan more than the cap, creating nothing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 0.06);
      await createTrackedKeywords(project.id, ["one"], {
        fetchFrequency: "high",
      });

      await expect(
        createTrackedKeywords(project.id, ["two"], { fetchFrequency: "high" }),
      ).rejects.toMatchObject(overLimit);
      expect(await rows(project.id)).toHaveLength(1);
    });
  });

  it("reactivates and speeds up all of a selection or none of it", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const paused = [
        await track(project.id, { active: false }),
        await track(project.id, { active: false }),
      ];
      const slow = [
        await track(project.id, { frequency: "low" }),
        await track(project.id, { frequency: "low" }),
      ];
      await cap(owner.id, 0.06);

      await expect(
        bulkUpdateTrackedKeywords(
          project.id,
          paused.map((row) => row.cuid),
          { active: true },
        ),
      ).rejects.toMatchObject(overLimit);
      await expect(
        bulkUpdateTrackedKeywordFetchFrequency(
          project.id,
          slow.map((row) => row.cuid),
          "high",
        ),
      ).rejects.toMatchObject(overLimit);

      const stored = await rows(project.id);
      expect(stored.filter((row) => row.active)).toHaveLength(2);
      expect(stored.filter((row) => row.fetchFrequency === "low")).toHaveLength(
        2,
      );
    });
  });

  it("plans nothing for a paused keyword that keeps its cadence, and checks it on reactivation", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 0.06);
      await createTrackedKeywords(project.id, ["one"], {
        fetchFrequency: "high",
      });
      const [one] = await rows(project.id);
      const setActive = (cuid: string, active: boolean) =>
        updateTrackedKeyword(project.id, cuid, { active });
      expect(await getAccountStanding(owner.id)).toMatchObject({
        remainingPlannedUsd: round(DAILY_REST),
      });

      await setActive(one!.cuid, false);
      const [unit] = await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.id, one!.serpKeywordId));
      expect(unit!.fetchFrequency).toBe("high");
      expect(await getAccountStanding(owner.id)).toMatchObject({
        remainingPlannedUsd: 0,
        monthPlanUsd: 0,
      });

      // The room it left is taken, so it cannot come back at its old cadence.
      await createTrackedKeywords(project.id, ["two"], {
        fetchFrequency: "high",
      });
      await expect(setActive(one!.cuid, true)).rejects.toMatchObject(overLimit);
      const stored = await rows(project.id);
      expect(stored.find((row) => row.cuid === one!.cuid)!.active).toBe(false);

      const two = stored.find((row) => row.cuid !== one!.cuid)!;
      await setActive(two.cuid, false);
      await expect(setActive(one!.cuid, true)).resolves.toEqual({ ok: true });
      expect(await getAccountStanding(owner.id)).toMatchObject({
        remainingPlannedUsd: round(DAILY_REST),
      });
    });
  });

  it("allows pausing and slowing down while the plan is above a lowered cap", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const first = await track(project.id);
      const second = await track(project.id);
      await cap(owner.id, 0.01);

      await updateTrackedKeyword(project.id, first.cuid, { active: false });
      await updateTrackedKeyword(project.id, second.cuid, {
        fetchFrequency: "low",
      });

      expect((await rows(project.id)).filter((row) => row.active)).toHaveLength(
        1,
      );
    });
  });

  it("refuses a transfer the recipient's cap cannot take, without numbers", async () => {
    await withCleanDb(async () => {
      const from = await account("plan-from");
      const to = await makeUser({ id: "plan-to" });
      await track(from.project.id);
      const member = await makeProjectMember({
        projectId: from.project.id,
        userId: to.id,
        role: "editor",
      });
      await updateInstanceSettings(from.owner.id, { "teams.enabled": true });
      await cap(to.id, 0.01);
      const transfer = () =>
        transferProject(from.owner.id, from.project.cuid, member.cuid, {
          publishRevoked: async () => {},
        });

      const error = await transfer().catch((thrown: unknown) => thrown);
      expect((error as { data: unknown }).data).toEqual({
        code: "transfer_spend_exceeded",
      });
      expect(
        (
          await db
            .select()
            .from(projects)
            .where(eq(projects.id, from.project.id))
        )[0]!.userId,
      ).toBe(from.owner.id);

      await cap(to.id, 1);
      await expect(transfer()).resolves.toMatchObject({ transferred: true });
    });
  });
});

describeIntegration("account spend cap: what is shown", () => {
  it("says the free part is used up while planned rankings go on", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await track(project.id);
      await cap(owner.id, 1);
      await seedSpent(owner.id, 1 - DAILY_REST);

      expect(await getProjectSpend(owner.id, project.cuid)).toMatchObject({
        state: "ok",
        accountFreeUsedUp: { resumesOn: "2026-08-01" },
      });
      const shown = async () =>
        (await getAccountCostOverview(owner.id)).accountSpend;
      /* Planned full, not too small: pausing keywords still frees budget. */
      const state = {
        freeUsedUp: true,
        resumesOn: "2026-08-01",
        tooSmall: false,
      };
      // The harness lets owners see amounts; the instance default hides them.
      expect(await shown()).toEqual({
        ...state,
        limitUsd: 1,
        spentUsd: round(1 - DAILY_REST),
        plannedUsd: round(DAILY_REST),
        freeUsd: 0,
      });
      await updateInstanceSettings(ADMIN_ID, {
        "spend.ownersSeeAmounts": false,
      });
      // The cap is the owner's own: it and the spend stay, planned and free
      // would give the prices away.
      expect(await shown()).toEqual({
        ...state,
        limitUsd: 1,
        spentUsd: round(1 - DAILY_REST),
        plannedUsd: null,
        freeUsd: null,
      });
    });
  });

  it("shows the cap and its spend with hidden amounts, the projects' amounts not", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 2.5);
      await seedSpent(owner.id, 0.4);
      await updateInstanceSettings(ADMIN_ID, {
        "spend.ownersSeeAmounts": false,
      });

      const overview = await getAccountCostOverview(owner.id);
      expect(overview.accountSpend).toEqual({
        limitUsd: 2.5,
        spentUsd: 0.4,
        plannedUsd: null,
        freeUsd: null,
        freeUsedUp: false,
        resumesOn: null,
        tooSmall: false,
      });
      expect(overview).toMatchObject({ budgetUsd: null, total: null });
      expect(overview.projects).toEqual([
        expect.objectContaining({
          cuid: project.cuid,
          total: null,
          month: expect.objectContaining({
            spentUsd: null,
            limitUsd: null,
            limitSource: "none",
          }),
        }),
      ]);
      expect(await getProjectSpend(owner.id, project.cuid)).toMatchObject({
        monthSpentUsd: null,
        monthLimitUsd: null,
      });
    });
  });

  it("has no cap to show without one", async () => {
    await withCleanDb(async () => {
      const { owner } = await account();

      expect((await getAccountCostOverview(owner.id)).accountSpend).toBeNull();
    });
  });

  it("shows a cap of 0 $ as used up", async () => {
    await withCleanDb(async () => {
      const { owner } = await account();
      await cap(owner.id, 0);
      await updateInstanceSettings(ADMIN_ID, {
        "spend.ownersSeeAmounts": false,
      });

      expect((await getAccountCostOverview(owner.id)).accountSpend).toEqual({
        limitUsd: 0,
        spentUsd: 0,
        plannedUsd: null,
        freeUsd: null,
        freeUsedUp: true,
        resumesOn: null,
        tooSmall: true,
      });
    });
  });

  /* RANKH-133 (11b): the header names the cap's size as the reason, so it can
     agree with the notice under the table. A cap that is only planned full is
     not too small: pausing keywords still frees budget there. */
  it("tells a cap that is too small from one that is planned full", async () => {
    await withCleanDb(async () => {
      const { owner } = await account();
      const tooSmall = async (usd: number, spent = 0) => {
        await cap(owner.id, usd);
        if (spent > 0) await seedSpent(owner.id, spent);
        return (await getAccountCostOverview(owner.id)).accountSpend;
      };

      expect(await tooSmall(0)).toMatchObject({
        freeUsedUp: true,
        tooSmall: true,
      });
      /* The cap's size alone decides, not what was spent against it. */
      expect(await tooSmall(0, 0.5)).toMatchObject({ tooSmall: true });
      expect(await tooSmall(2.5)).toMatchObject({
        freeUsedUp: false,
        tooSmall: false,
      });
    });
  });

  it("shows a used up cap with its amounts", async () => {
    await withCleanDb(async () => {
      const { owner } = await account();
      await cap(owner.id, 1);
      await seedSpent(owner.id, 1);

      const overview = await getAccountCostOverview(owner.id);
      expect(overview.accountSpend).toMatchObject({
        limitUsd: 1,
        spentUsd: 1,
        freeUsedUp: true,
      });
      expect(overview.projects[0]!.month).toMatchObject({
        limitSource: "none",
        reached: true,
        reachedScope: "account_month",
      });
    });
  });

  it("never shows a member the owner's cap", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      const member = await makeUser();
      await makeProjectMember({
        projectId: project.id,
        userId: member.id,
        role: "editor",
      });
      await updateInstanceSettings(owner.id, { "teams.enabled": true });
      await cap(owner.id, 2.5);
      await seedSpent(owner.id, 0.4);

      const overview = await getAccountCostOverview(member.id);
      expect(overview.accountSpend).toBeNull();
      expect(overview.projects).toEqual([]);
      const spend = await getProjectSpend(member.id, project.cuid);
      expect(JSON.stringify(spend)).not.toContain("2.5");
      expect(spend.accountFreeUsedUp).toBeNull();
    });
  });

  it("says reached once the planned rankings stop too", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await account();
      await cap(owner.id, 1);
      await seedSpent(owner.id, 1);

      expect(await getProjectSpend(owner.id, project.cuid)).toMatchObject({
        state: "reached",
        scope: "account_month",
        limitEndsOn: "2026-08-01",
        accountFreeUsedUp: null,
      });
    });
  });
});
