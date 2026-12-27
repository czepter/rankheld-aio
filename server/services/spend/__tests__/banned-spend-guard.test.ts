import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  bannedOwners: new Set<string>(),
  monthlyCaps: new Map<string, number>(),
  projectLimits: new Map<number, number | null>(),
  settings: {
    "spend.instanceDailyUsd": null as number | null,
    "spend.instanceMonthlyUsd": null as number | null,
    "spend.projectMonthlyDefaultUsd": null as number | null,
    "spend.adhocCeilingPercent": 90,
    "spend.ownersSeeAmounts": false,
  },
  committed: {
    projectMonth: new Map<number, number>(),
    accountMonth: new Map<string, number>(),
    instanceDay: 0,
    instanceMonth: 0,
  },
  nextReservationId: 1,
  insertedReservations: [] as Record<string, unknown>[],
  sendEmail: vi.fn(async () => undefined),
  reserveNotification: vi.fn(async () => true),
  releaseNotification: vi.fn(async () => undefined),
  listAdminRecipients: vi.fn(async () => [
    { id: "admin-1", email: "admin@example.com", locale: "en" as const },
  ]),
  listIdentityByIds: vi.fn(async (ids: number[]) =>
    ids.map((id) => ({ id, cuid: `proj-${id}`, name: `Project ${id}` })),
  ),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/emails/send", () => ({ sendEmail: state.sendEmail }));
vi.mock("#server/services/events/notification-dedupe", () => ({
  reserveNotification: state.reserveNotification,
  releaseNotification: state.releaseNotification,
}));
vi.mock("#server/repositories/user.repo", () => ({
  listAdminRecipients: state.listAdminRecipients,
}));
vi.mock("#server/repositories/project.repo", () => ({
  listIdentityByIds: state.listIdentityByIds,
}));
vi.mock("#server/repositories/account-deletion.repo", () => ({
  listBlockedSpenders: vi.fn(async (userIds: readonly string[]) =>
    userIds.filter((id) => state.bannedOwners.has(id)),
  ),
}));
vi.mock("#server/repositories/account-quota.repo", () => ({
  findByUserId: vi.fn(async (userId: string) => {
    const cap = state.monthlyCaps.get(userId);
    return cap === undefined ? null : { monthlySpendUsd: cap };
  }),
  findMonthlySpendByUserIds: vi.fn(async (userIds: readonly string[]) => {
    const map = new Map<string, number>();
    for (const id of userIds) {
      const cap = state.monthlyCaps.get(id);
      if (cap !== undefined) map.set(id, cap);
    }
    return map;
  }),
}));
vi.mock("#server/repositories/project-spend-limit.repo", () => ({
  findByProjectIds: vi.fn(async (projectIds: number[]) =>
    projectIds
      .filter((id) => state.projectLimits.has(id))
      .map((projectId) => ({
        projectId,
        monthlyUsd: state.projectLimits.get(projectId) ?? null,
      })),
  ),
}));
vi.mock("#server/repositories/spend-reservation.repo", () => ({
  lockInstance: vi.fn(async () => undefined),
  readCommittedSnapshot: vi.fn(async () => ({
    projectMonth: new Map(state.committed.projectMonth),
    accountMonth: new Map(state.committed.accountMonth),
    instanceDay: state.committed.instanceDay,
    instanceMonth: state.committed.instanceMonth,
  })),
  insert: vi.fn(async (row: Record<string, unknown>) => {
    state.insertedReservations.push(row);
    const id = state.nextReservationId;
    state.nextReservationId += 1;
    return id;
  }),
  markSettled: vi.fn(async () => undefined),
  markReleased: vi.fn(async () => undefined),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listPlannedRankingRows: vi.fn(async () => []),
}));
vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: vi.fn(async <T>(fn: () => Promise<T>) => fn()),
}));
vi.mock("#server/services/settings/instance-settings", () => ({
  getCheckedInstanceSettings: vi.fn(async () => ({
    values: { ...state.settings },
    invalid: new Set<string>(),
  })),
}));

const { spendGuard } = await import("../guard");

const NOW = new Date("2026-12-27T10:00:00.000Z");

const estimate = (maxUsd: number) => ({
  expectedUsd: maxUsd,
  maxUsd,
  units: 1,
  assumptions: [],
});

const ctxFor = (
  projectId: number,
  ownerId: string,
  feature:
    "backlink_archive" | "domain_watch" | "paa_live" = "backlink_archive",
) => ({
  projectId,
  ownerId,
  userId: null,
  actorReason: "cron",
  feature,
});

describe("spendGuard: banned accounts", () => {
  beforeEach(() => {
    state.bannedOwners.clear();
    state.monthlyCaps.clear();
    state.projectLimits.clear();
    state.settings["spend.instanceDailyUsd"] = null;
    state.settings["spend.instanceMonthlyUsd"] = null;
    state.settings["spend.projectMonthlyDefaultUsd"] = null;
    state.committed.projectMonth.clear();
    state.committed.accountMonth.clear();
    state.committed.instanceDay = 0;
    state.committed.instanceMonth = 0;
    state.nextReservationId = 1;
    state.insertedReservations.length = 0;
    state.sendEmail.mockClear();
    state.reserveNotification.mockClear();
    state.releaseNotification.mockClear();
  });

  it("refuses reserve() and check() for a banned owner without limits set and sends no email", async () => {
    state.bannedOwners.add("owner-banned");

    for (const feature of ["backlink_archive", "domain_watch"] as const) {
      await expect(
        spendGuard.reserve(ctxFor(1, "owner-banned", feature), estimate(0.02), {
          class: "scheduled",
        }),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached", scope: "account_month" },
      });
    }

    await expect(
      spendGuard.check(
        ctxFor(1, "owner-banned", "paa_live"),
        estimate(0.004),
        "adhoc",
      ),
    ).rejects.toMatchObject({
      statusCode: 402,
      data: { code: "spend_limit_reached", scope: "account_month" },
    });

    expect(state.insertedReservations).toEqual([]);
    expect(state.sendEmail).not.toHaveBeenCalled();
  });

  it("skips a SERP or search-volume unit owned only by a banned account without emailing or touching instance limits", async () => {
    state.bannedOwners.add("owner-banned");
    // Even if both project_month and instance_day are already exhausted, a
    // banned-only unit must be refused quietly as account_month (no 100% mail).
    state.projectLimits.set(1, 0.01);
    state.committed.projectMonth.set(1, 0.01);
    state.settings["spend.instanceDailyUsd"] = 0.01;
    state.committed.instanceDay = 0.01;

    const serp = await spendGuard.reserveRankChecks(
      [
        {
          unitId: 101,
          actualUsd: 0.0018,
          charges: [
            { projectId: 1, ownerId: "owner-banned", chargedUsd: 0.0018 },
          ],
        },
      ],
      NOW,
      { feature: "rank_tracking" },
    );
    await spendGuard.notifyRankChecks(serp);

    expect(serp.decisions.get(101)).toEqual({
      unitId: 101,
      admitted: false,
      payers: [],
      refused: [{ projectId: 1, scope: "account_month" }],
      instanceScope: null,
    });
    expect(serp.reservationIds).toEqual([]);

    const volume = await spendGuard.reserveRankChecks(
      [
        {
          unitId: 0,
          actualUsd: 0.06,
          charges: [
            { projectId: 1, ownerId: "owner-banned", chargedUsd: 0.06 },
          ],
        },
      ],
      NOW,
      { feature: "search_volume" },
    );
    await spendGuard.notifyRankChecks(volume);

    expect(volume.decisions.get(0)).toEqual({
      unitId: 0,
      admitted: false,
      payers: [],
      refused: [{ projectId: 1, scope: "account_month" }],
      instanceScope: null,
    });
    expect(state.insertedReservations).toEqual([]);
    expect(state.sendEmail).not.toHaveBeenCalled();
  });

  it("excludes a banned owner from a shared SERP unit without disrupting the non-banned owner or emailing", async () => {
    state.bannedOwners.add("owner-banned");
    // Banned owner's project was also at its project limit before ban; still
    // must report account_month so notifyRankChecks does not fire a 100% mail.
    state.projectLimits.set(1, 0.01);
    state.committed.projectMonth.set(1, 0.01);

    const reservation = await spendGuard.reserveRankChecks(
      [
        {
          unitId: 202,
          actualUsd: 0.0018,
          charges: [
            { projectId: 1, ownerId: "owner-banned", chargedUsd: 0.0018 },
            { projectId: 2, ownerId: "owner-active", chargedUsd: 0.0018 },
          ],
        },
      ],
      NOW,
      { feature: "rank_tracking" },
    );
    await spendGuard.notifyRankChecks(reservation);

    expect(reservation.decisions.get(202)).toEqual({
      unitId: 202,
      admitted: true,
      payers: [2],
      refused: [{ projectId: 1, scope: "account_month" }],
      instanceScope: null,
    });
    expect(reservation.projectReservations.has(1)).toBe(false);
    expect(reservation.projectReservations.has(2)).toBe(true);
    expect(reservation.systemReservationId).not.toBeNull();
    expect(state.sendEmail).not.toHaveBeenCalled();
  });

  it("admits a previously banned owner again after unban", async () => {
    // owner-active is not in state.bannedOwners
    const held = await spendGuard.reserve(
      ctxFor(2, "owner-active", "backlink_archive"),
      estimate(0.02),
      { class: "scheduled" },
    );
    expect(held).toEqual({ id: null, projectId: 2 });

    const batch = await spendGuard.reserveRankChecks(
      [
        {
          unitId: 303,
          actualUsd: 0.0018,
          charges: [
            { projectId: 2, ownerId: "owner-active", chargedUsd: 0.0018 },
          ],
        },
      ],
      NOW,
    );
    expect(batch.decisions.get(303)).toEqual({
      unitId: 303,
      admitted: true,
      payers: [2],
      refused: [],
      instanceScope: null,
    });
  });
});
