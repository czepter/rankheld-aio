import { sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { spendReservations, user } from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

// The integration setup pins every file to ONE connection, which turns
// "parallel" requests into a queue and proves nothing about the instance lock
// or the snapshot read. This file asks for a real pool before #server/db loads.
vi.hoisted(() => {
  process.env.DB_POOL_MAX = "8";
});

const { spendGuard } = await import("../guard");
const { loadCommitted } = await import("../limits");

const today = () => new Date().toISOString().slice(0, 10);
const ADMIN_ID = "admin-1";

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

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  return {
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

describeIntegration("spend guard on a real connection pool", () => {
  it("has more than one connection, otherwise nothing here proves anything", async () => {
    const backends = await Promise.all(
      Array.from({ length: 6 }, () =>
        // pg_sleep holds each connection long enough that they overlap.
        db.execute<{ pid: number }>(
          sql`select pg_backend_pid() as pid, pg_sleep(0.2)`,
        ),
      ),
    );
    const pids = new Set(backends.map((rows) => rows[0]!.pid));
    expect(pids.size).toBeGreaterThan(1);
  });

  it("lets exactly as many parallel requests through as fit", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const { ctx } = await setup();
      await updateInstanceSettings(ADMIN_ID, {
        "spend.projectMonthlyDefaultUsd": 1,
      });

      // 0.3 each against a limit of 1: three fit, seven do not.
      const outcomes = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          spendGuard.reserve(ctx, estimate(0.3), { class: "scheduled" }),
        ),
      );

      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(3);
      const rows = await db.select().from(spendReservations);
      expect(rows.filter((row) => row.state === "open")).toHaveLength(3);
    });
  });

  it("lets parallel requests of one owner through only up to the account cap", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      await quotaRepo.upsertMonthlySpend(ctx.userId, 1, ctx.userId);

      const outcomes = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          spendGuard.reserve(ctx, estimate(0.3), { class: "adhoc" }),
        ),
      );

      expect(outcomes.filter((o) => o.status === "fulfilled")).toHaveLength(3);
    });
  });

  it("never loses money between a reservation and its settlement while both are read", async () => {
    await withCleanDb(async () => {
      await ensureAdmin();
      const { project, ctx } = await setup();
      await updateInstanceSettings(ADMIN_ID, {
        "spend.projectMonthlyDefaultUsd": 1000,
      });

      for (let round = 1; round <= 60; round += 1) {
        const reservation = await spendGuard.reserve(ctx, estimate(0.5), {
          class: "scheduled",
        });

        let settling = true;
        const settle = (async () => {
          try {
            await inTransaction(async () => {
              const entryId = await providerCostRepo.insertEntry({
                scope: "project",
                userId: null,
                actorReason: null,
                provider: "dataforseo",
                feature: "paa_live",
                endpoint: "/test",
                units: 1,
                costUsd: 0.5,
                cached: false,
                externalTaskId: `t-${round}`,
                createdAt: new Date(),
              });
              await providerCostRepo.addCostDaily({
                day: today(),
                projectId: project.id,
                provider: "dataforseo",
                feature: "paa_live",
                chargedUsd: 0.5,
                calls: 1,
                cachedCalls: 0,
              });
              await spendGuard.settle(
                reservation,
                { chargedUsd: 0.5, actualUsd: 0.5 },
                entryId!,
              );
            });
          } finally {
            settling = false;
          }
        })();

        const seen: number[] = [];
        while (settling) {
          const committed = await loadCommitted([project.id], new Date());
          seen.push(committed.projectMonth.get(project.id) ?? 0);
        }
        await settle;
        const after = await loadCommitted([project.id], new Date());
        seen.push(after.projectMonth.get(project.id) ?? 0);

        // Reserved or spent, never both and never neither: round * 0.5 always.
        for (const value of seen) {
          expect(value).toBeCloseTo(round * 0.5, 6);
        }
      }
    });
  }, 60_000);
});
