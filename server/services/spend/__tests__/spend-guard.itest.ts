import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  accountDeletions,
  instanceSettings,
  providerActualDaily,
  providerCostDaily,
  spendReservations,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import { fetchPaaLive } from "#server/services/provider/calls/serp";
import { CostAboveMaxError } from "#server/services/provider/errors";
import { runDailyMaintenance } from "#server/services/provider/maintenance";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const mocks = vi.hoisted(() => ({ sendEmail: vi.fn(async () => undefined) }));
vi.mock("#server/emails/send", () => ({ sendEmail: mocks.sendEmail }));

const { spendGuard } = await import("../guard");
const { notifyThresholds } = await import("../notify");
const { setProjectSpendLimit } = await import("../project-spend");
const { RESERVATION_TTL_MS, resolveProjectLimits } = await import("../limits");

const today = () => new Date().toISOString().slice(0, 10);

const ADMIN_ID = "admin-1";

/** The admin the settings and limits are attributed to (they reference `user`). */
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

async function setLimits(patch: Record<string, number | null | boolean>) {
  await ensureAdmin();
  await updateInstanceSettings(ADMIN_ID, patch as never);
}

async function setProjectLimit(cuid: string, value: number | null | "inherit") {
  await ensureAdmin();
  await setProjectSpendLimit(ADMIN_ID, cuid, value);
}

async function seedCharged(projectId: number, usd: number) {
  await db.insert(providerCostDaily).values({
    day: today(),
    projectId,
    provider: "dataforseo",
    feature: "rank_tracking",
    chargedUsd: usd,
    calls: 1,
  });
}

async function seedActual(usd: number) {
  await db.insert(providerActualDaily).values({
    day: today(),
    scope: "project",
    provider: "dataforseo",
    feature: "rank_tracking",
    costUsd: usd,
    calls: 1,
  });
}

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  return {
    owner,
    project,
    ctx: {
      projectId: project.id,
      ownerId: owner.id,
      userId: owner.id,
      actorReason: null,
      feature: "paa_live" as const,
    },
  };
}

const estimate = (maxUsd: number) => ({
  expectedUsd: maxUsd,
  maxUsd,
  units: 1,
  assumptions: [],
});

async function reservationRows() {
  return db.select().from(spendReservations);
}

async function clearNotifyKeys() {
  const redis = getRedis();
  const keys = await redis.keys("spend:notify:*");
  if (keys.length > 0) await redis.del(...keys);
}

beforeEach(async () => {
  mocks.sendEmail.mockClear();
  await clearNotifyKeys();
  const redis = getRedis();
  const cached = await redis.keys("provider:*");
  if (cached.length > 0) await redis.del(...cached);
});

describeIntegration("spend guard: invalid stored limit", () => {
  async function storeRaw(key: string, value: unknown) {
    await db.insert(instanceSettings).values({ key, value });
  }

  it("refuses ad-hoc spend and keeps scheduled work going when a limit is stored invalid", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      // 0.001 is not a USD amount with two decimals: it no longer fits.
      await storeRaw("spend.instanceDailyUsd", 0.001);

      await expect(
        spendGuard.reserve(ctx, estimate(0.01), { class: "adhoc" }),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached", scope: "instance_day" },
      });
      await expect(
        spendGuard.check(ctx, estimate(0.01), "adhoc"),
      ).rejects.toMatchObject({ data: { scope: "instance_day" } });

      // Scheduled work is not stopped by a data error.
      await expect(
        spendGuard.reserve(ctx, estimate(0.01), { class: "scheduled" }),
      ).resolves.toBeDefined();
    });
  });

  it("treats an invalid project default like a limit for projects without their own", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();
      await storeRaw("spend.projectMonthlyDefaultUsd", "ten");

      await expect(
        spendGuard.check(ctx, estimate(0.01), "adhoc"),
      ).rejects.toMatchObject({ data: { scope: "project_month" } });

      // A project with its own limit does not use the default at all.
      await setProjectLimit(project.cuid, 100);
      await expect(
        spendGuard.check(ctx, estimate(0.01), "adhoc"),
      ).resolves.toBeUndefined();
    });
  });
});

describeIntegration("spend guard: limits", () => {
  it("refuses nothing on a fresh instance and holds nothing", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      const reservation = await spendGuard.reserve(ctx, estimate(500), {
        class: "adhoc",
      });
      expect(reservation.id).toBeNull();
      expect(await reservationRows()).toHaveLength(0);
      await expect(
        spendGuard.check(ctx, estimate(500), "adhoc"),
      ).resolves.toBeUndefined();
    });
  });

  it("refuses an ad-hoc request that passes the project limit: limit 1.00, spent 0.95, asks 0.06", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 1 });
      await seedCharged(project.id, 0.95);

      await expect(
        spendGuard.reserve(ctx, estimate(0.06), { class: "adhoc" }),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: {
          code: "spend_limit_reached",
          scope: "project_month",
          limitUsd: 0.9,
          committedUsd: 0.95,
          requestedUsd: 0.06,
        },
      });
      expect(await reservationRows()).toHaveLength(0);
    });
  });

  it("holds ad-hoc work to 90 % and lets scheduled work use the rest: limit 10.00, committed 8.99, asks 0.02", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 10 });
      await seedCharged(project.id, 8.99);

      await expect(
        spendGuard.reserve(ctx, estimate(0.02), { class: "adhoc" }),
      ).rejects.toMatchObject({ data: { scope: "project_month" } });
      const scheduled = await spendGuard.reserve(ctx, estimate(0.02), {
        class: "scheduled",
      });
      expect(scheduled.id).not.toBeNull();
    });
  });

  it("lets exactly one of two parallel requests through when only one fits", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 1 });
      await seedCharged(project.id, 0.94); // 0.06 left for scheduled work

      const outcomes = await Promise.allSettled([
        spendGuard.reserve(ctx, estimate(0.05), { class: "scheduled" }),
        spendGuard.reserve(ctx, estimate(0.05), { class: "scheduled" }),
      ]);
      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      expect(outcomes.filter((o) => o.status === "rejected")).toHaveLength(1);
      expect(
        (await reservationRows()).filter((row) => row.state === "open"),
      ).toHaveLength(1);
    });
  });

  it("gives a released reservation back and ignores one that is older than its expiry", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 1 });

      const held = await spendGuard.reserve(ctx, estimate(0.9), {
        class: "scheduled",
      });
      // The whole limit is held: a second request does not fit.
      await expect(
        spendGuard.reserve(ctx, estimate(0.2), { class: "scheduled" }),
      ).rejects.toMatchObject({ statusCode: 402 });

      await spendGuard.release(held);
      const again = await spendGuard.reserve(ctx, estimate(0.9), {
        class: "scheduled",
      });
      expect(again.id).not.toBeNull();

      // A reservation that has run past its expiry no longer counts, and the
      // nightly maintenance sweeps it.
      const sixteenMinutesAgo = new Date(Date.now() - 16 * 60 * 1000);
      await db
        .update(spendReservations)
        .set({
          createdAt: sixteenMinutesAgo,
          expiresAt: new Date(sixteenMinutesAgo.getTime() + RESERVATION_TTL_MS),
        })
        .where(eq(spendReservations.id, again.id!));
      const third = await spendGuard.reserve(ctx, estimate(0.9), {
        class: "scheduled",
      });
      expect(third.id).not.toBeNull();
      const swept = await runDailyMaintenance();
      expect(swept.expiredReservations).toBe(1);
      expect(project.id).toBeGreaterThan(0);
    });
  });

  it("deletes closed reservations after their retention and never an open one", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 100 });
      const open = await spendGuard.reserve(ctx, estimate(0.5), {
        class: "scheduled",
      });
      const released = await spendGuard.reserve(ctx, estimate(0.5), {
        class: "scheduled",
      });
      await spendGuard.release(released);
      const old = new Date(Date.now() - 40 * 24 * 3600 * 1000);
      await db
        .update(spendReservations)
        .set({ closedAt: old })
        .where(eq(spendReservations.id, released.id!));
      // Open for 40 days (a stuck one): the sweep expires it, the prune keeps
      // it until its own closing is old enough.
      await db
        .update(spendReservations)
        .set({ createdAt: old, expiresAt: new Date(old.getTime() + 1000) })
        .where(eq(spendReservations.id, open.id!));

      const summary = await runDailyMaintenance();

      expect(summary).toMatchObject({
        expiredReservations: 1,
        prunedReservations: 1,
      });
      const left = await reservationRows();
      expect(left.map((row) => row.id)).toEqual([open.id]);
      expect(left[0]?.state).toBe("expired");
    });
  });

  it("counts the provider cost against the instance day limit once for a task shared by two projects", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const a = await makeProject({ userId: owner.id });
      const b = await makeProject({ userId: owner.id });
      // Limits are whole cents, so the task is priced at 0.006: counted twice
      // (once per tracker) it would be 0.012 and not fit under 0.01.
      await setLimits({ "spend.instanceDailyUsd": 0.01 });

      const first = await spendGuard.reserveRankChecks([
        {
          unitId: 1,
          actualUsd: 0.006,
          charges: [
            { projectId: a.id, ownerId: owner.id, chargedUsd: 0.006 },
            { projectId: b.id, ownerId: owner.id, chargedUsd: 0.006 },
          ],
        },
      ]);
      expect(first.decisions.get(1)?.payers.sort()).toEqual(
        [a.id, b.id].sort(),
      );

      // 0.006 is held once, so a second unit of the same price does not fit
      // under 0.01 even though the first did.
      const second = await spendGuard.reserveRankChecks([
        {
          unitId: 2,
          actualUsd: 0.006,
          charges: [{ projectId: a.id, ownerId: owner.id, chargedUsd: 0.006 }],
        },
      ]);
      expect(second.decisions.get(2)).toMatchObject({
        payers: [],
        instanceScope: "instance_day",
      });
    });
  });

  it("decides each tracker of a rank check on its own limit", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const a = await makeProject({ userId: owner.id });
      const b = await makeProject({ userId: owner.id });
      await setProjectLimit(a.cuid, 0.01);
      await seedCharged(a.id, 0.01);

      const reservation = await spendGuard.reserveRankChecks([
        {
          unitId: 1,
          actualUsd: 0.0018,
          charges: [
            { projectId: a.id, ownerId: owner.id, chargedUsd: 0.0018 },
            { projectId: b.id, ownerId: owner.id, chargedUsd: 0.0018 },
          ],
        },
      ]);
      expect(reservation.decisions.get(1)).toEqual({
        unitId: 1,
        admitted: true,
        payers: [b.id],
        refused: [{ projectId: a.id, scope: "project_month" }],
        instanceScope: null,
      });
      expect(reservation.projectReservations.has(a.id)).toBe(false);
      expect(reservation.projectReservations.has(b.id)).toBe(true);
    });
  });

  it("uses the instance default for a project without a row, null as unlimited and inherit to go back", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 5 });
      const limitOf = async () =>
        (await resolveProjectLimits([project.id], 5)).get(project.id);

      expect(await limitOf()).toEqual({ limitUsd: 5, source: "default" });

      await setProjectLimit(project.cuid, 2.5);
      expect(await limitOf()).toEqual({ limitUsd: 2.5, source: "own" });

      await setProjectLimit(project.cuid, null);
      expect(await limitOf()).toEqual({ limitUsd: null, source: "none" });

      await setProjectLimit(project.cuid, "inherit");
      expect(await limitOf()).toEqual({ limitUsd: 5, source: "default" });
    });
  });
});

describeIntegration("spend guard: what a refusal tells the reader", () => {
  const refusal = async (
    ctx: Awaited<ReturnType<typeof setup>>["ctx"],
    max: number,
  ) =>
    spendGuard.reserve(ctx, estimate(max), { class: "adhoc" }).then(
      () => null,
      (error: unknown) => error as Error & { data: object },
    );

  it("never puts an instance amount into the message or data an owner reads, whatever the setting says", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const { ctx } = await setup();
      await setLimits({
        "spend.instanceDailyUsd": 7.77,
        "spend.ownersSeeAmounts": true,
      });

      const error = await refusal(ctx, 9);

      expect(error).toMatchObject({ statusCode: 402 });
      expect(error!.message).not.toMatch(/7\.77|\d+ USD/);
      expect(error!.data).toEqual({
        code: "spend_limit_reached",
        scope: "instance_day",
      });
    });
  });

  it("shows an owner the project's own figures only while the setting is on", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const { ctx } = await setup();
      await setLimits({
        "spend.projectMonthlyDefaultUsd": 4.25,
        "spend.ownersSeeAmounts": false,
      });

      const hidden = await refusal(ctx, 9);
      expect(hidden!.message).not.toMatch(/4\.25/);
      expect(hidden!.data).toEqual({
        code: "spend_limit_reached",
        scope: "project_month",
      });

      await setLimits({ "spend.ownersSeeAmounts": true });
      const shown = await refusal(ctx, 9);
      expect(shown!.data).toMatchObject({
        scope: "project_month",
        limitUsd: expect.any(Number),
      });
    });
  });

  it("tells an admin on the product's pages no more than an owner", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const { ctx } = await setup();
      await setLimits({
        "spend.instanceDailyUsd": 7.77,
        "spend.ownersSeeAmounts": false,
      });

      const error = await refusal({ ...ctx, userId: ADMIN_ID }, 9);

      expect(error!.message).not.toMatch(/7\.77|\d+ USD/);
      expect(error!.data).toEqual({
        code: "spend_limit_reached",
        scope: "instance_day",
      });
    });
  });
});

describeIntegration("spend guard: mails", () => {
  const makeAdmin = ensureAdmin;

  it("mails once at 80 % and once at 100 % per scope and period, and ten more settles send nothing", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      const { project, ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 10 });

      await seedCharged(project.id, 7);
      await notifyThresholds(project.id);
      expect(mocks.sendEmail).not.toHaveBeenCalled();

      await db
        .update(providerCostDaily)
        .set({ chargedUsd: 8.5 })
        .where(eq(providerCostDaily.projectId, project.id));
      for (let i = 0; i < 10; i += 1) await notifyThresholds(project.id);
      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
      expect(mocks.sendEmail.mock.calls[0]![0]).toMatchObject({
        template: "SpendLimit",
        to: "admin@example.com",
        props: { threshold: 80, scope: "project_month" },
      });

      // The guard never lets spend reach 100 %: the 100 % mail comes with the
      // first refusal in the period, and only with that one.
      const refuse = () =>
        spendGuard.reserve(ctx, estimate(1.6), { class: "scheduled" });
      await expect(refuse()).rejects.toMatchObject({
        code: "spend_limit_reached",
      });
      await expect(refuse()).rejects.toMatchObject({
        code: "spend_limit_reached",
      });
      expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
      expect(mocks.sendEmail.mock.calls[1]![0]).toMatchObject({
        props: { threshold: 100, scope: "project_month" },
      });
    });
  });

  it("sends the 100 % mail on the first refusal even when spend never got near the limit", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      const { ctx } = await setup();
      await setLimits({ "spend.projectMonthlyDefaultUsd": 1 });

      // Ad-hoc work stops at the ceiling, far below 100 %.
      await expect(
        spendGuard.reserve(ctx, estimate(0.95), { class: "adhoc" }),
      ).rejects.toMatchObject({ code: "spend_limit_reached" });

      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
      expect(mocks.sendEmail.mock.calls[0]![0]).toMatchObject({
        props: { threshold: 100, scope: "project_month" },
      });
    });
  });

  it("does not mail the other admins a second time when one address fails", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      await db
        .insert(user)
        .values({
          id: "admin-2",
          name: "Admin 2",
          email: "admin2@example.com",
          emailVerified: true,
          role: "admin",
        })
        .onConflictDoNothing();
      await seedActual(9);
      await setLimits({ "spend.instanceMonthlyUsd": 10 });
      mocks.sendEmail.mockImplementationOnce(async () => {
        throw new Error("mailbox full");
      });

      await notifyThresholds(null);
      await notifyThresholds(null);

      // One address failed, the other got the mail once; the second run sends nothing.
      expect(mocks.sendEmail).toHaveBeenCalledTimes(2);
    });
  });

  it("sends one mail naming 100 % when a single settle jumps over both thresholds", async () => {
    await withCleanDb(async () => {
      await makeAdmin();
      await seedActual(12);
      await setLimits({ "spend.instanceMonthlyUsd": 10 });

      await notifyThresholds(null);
      await notifyThresholds(null);

      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
      expect(mocks.sendEmail.mock.calls[0]![0]).toMatchObject({
        props: { threshold: 100, scope: "instance_month" },
      });
    });
  });
});

describeIntegration("spend guard: through the gateway", () => {
  type Sent = { url: string };
  let sent: Sent[] = [];
  const transport: DataForSeoTransport = async (request) => {
    sent.push({ url: request.url });
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.004,
        tasks: [
          {
            id: "live-1",
            status_code: 20000,
            status_message: "Ok.",
            cost: 0.004,
            result: [{ items: [] }],
          },
        ],
      },
    };
  };
  const savedEnv = {
    login: process.env.DATAFORSEO_LOGIN,
    password: process.env.DATAFORSEO_PASSWORD,
  };

  beforeEach(() => {
    sent = [];
    process.env.DATAFORSEO_LOGIN = "test-login";
    process.env.DATAFORSEO_PASSWORD = "test-password";
    setDataForSeoTransport(transport);
  });
  afterEach(() => {
    setDataForSeoTransport(null);
    for (const [name, value] of [
      ["DATAFORSEO_LOGIN", savedEnv.login],
      ["DATAFORSEO_PASSWORD", savedEnv.password],
    ] as const) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  });

  const params = {
    keyword: "hochzeitslocation thüringen",
    locationCode: 2276,
    languageCode: "de",
    clickDepth: 0,
  };

  it("sends nothing when the limit refuses the call", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await setProjectLimit(project.cuid, 0.01);
      await seedCharged(project.id, 0.0055);

      await expect(
        fetchPaaLive(
          { actor: owner.id, projectCuid: project.cuid, feature: "paa_live" },
          params,
        ),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached", scope: "project_month" },
      });
      expect(sent).toHaveLength(0);
    });
  });

  it("refuses a call above the caller's maxCostUsd before anything is sent", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await expect(
        fetchPaaLive(
          { actor: owner.id, projectCuid: project.cuid, feature: "paa_live" },
          params,
          { maxCostUsd: 0.001 },
        ),
      ).rejects.toBeInstanceOf(CostAboveMaxError);
      expect(sent).toHaveLength(0);
    });
  });

  it("settles the reservation with the call and mails an admin who crosses 80 %", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const { owner, project } = await setup();
      // 0.0145 + 0.004 = 0.0185 of 0.02: 92.5 %, over the 90 % ad-hoc ceiling,
      // so lift the ceiling for this check.
      await setLimits({ "spend.adhocCeilingPercent": 100 });
      await setProjectLimit(project.cuid, 0.02);
      await seedCharged(project.id, 0.0145);

      await fetchPaaLive(
        { actor: owner.id, projectCuid: project.cuid, feature: "paa_live" },
        params,
      );

      expect(sent).toHaveLength(1);
      const rows = await reservationRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ state: "settled" });
      expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
      expect(mocks.sendEmail.mock.calls[0]![0]).toMatchObject({
        props: { threshold: 80, scope: "project_month" },
      });
      expect(
        await db.execute(
          sql`select 1 from spend_reservations where state='open'`,
        ),
      ).toHaveLength(0);
      expect(spendReservationRepo).toBeDefined();
    });
  });
});

describeIntegration("spend guard: an account being deleted", () => {
  it("starts no paid work for it, without a limit set", async () => {
    await withCleanDb(async () => {
      const { ctx, owner, project } = await setup();
      await db.insert(accountDeletions).values({
        userId: owner.id,
        status: "failed",
      });

      await expect(
        spendGuard.reserve(ctx, estimate(0.01), { class: "adhoc" }),
      ).rejects.toMatchObject({ statusCode: 402, scope: "account_month" });
      const batch = await spendGuard.reserveRankChecks([
        {
          unitId: 1,
          actualUsd: 0.01,
          charges: [
            { projectId: project.id, ownerId: owner.id, chargedUsd: 0.01 },
          ],
        },
      ]);
      expect(batch.decisions.get(1)).toMatchObject({
        admitted: false,
        payers: [],
      });
      expect(await reservationRows()).toEqual([]);
    });
  });
});
