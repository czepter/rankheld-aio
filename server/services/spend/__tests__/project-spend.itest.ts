import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  accountSpendDaily,
  providerActualDaily,
  providerCostDaily,
  serpDayWithheld,
  spendReservations,
  spendSkips,
  user,
} from "#server/db/schema.postgres";
import { instanceSerpDepth } from "#server/infra/serp-depth";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import { getAccountCostOverview } from "#server/services/account/tracking-costs";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { createSkipCollector } from "#server/services/serp/enqueue-spend";
import {
  getTrackedKeywordHistoryResponse,
  listSpendLimitedDays,
} from "#server/services/serp/history";
import {
  makeProject,
  makeProjectMember,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

const {
  getProjectMonthSummaries,
  getProjectSpend,
  setProjectSpendLimit,
  smallestTaskUsd,
} = await import("../project-spend");
const { getAccountStanding, setAccountSpendLimit } =
  await import("../account-spend");
const { spendGuard } = await import("../guard");

const NOW = new Date("2026-12-10T12:00:00Z");
const ADMIN = "ps-admin";
/** No account here has a depth of its own: the instance depth. */
const SMALLEST = smallestTaskUsd(instanceSerpDepth());

async function admin() {
  await db
    .insert(user)
    .values({
      id: ADMIN,
      name: "Admin",
      email: "ps-admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
}

describeIntegration("owner spend state", () => {
  it("clears at once when the limit is raised, whatever the skip rows say", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await setProjectSpendLimit(ADMIN, project.cuid, 5);
      await db.insert(providerCostDaily).values({
        day: "2026-12-10",
        projectId: project.id,
        provider: "dataforseo",
        feature: "rank_tracking",
        chargedUsd: 5,
        calls: 1,
      });
      await spendSkipRepo.recordSkips(
        [
          {
            projectId: project.id,
            feature: "rank_tracking",
            scope: "project_month",
            periodStart: "2026-12-01",
            units: 3,
          },
        ],
        NOW,
      );

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "project_month",
      });

      await setProjectSpendLimit(ADMIN, project.cuid, 50);

      // The skip row from earlier today is still there, the state is not.
      const after = await getProjectSpend(owner.id, project.cuid, NOW);
      expect(after.state).toBe("ok");
      expect(after.scope).toBeNull();
      expect(after.skips).toHaveLength(1);
    });
  });

  it("says reached as soon as the guard would skip the cheapest task, not only at the limit", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await setProjectSpendLimit(ADMIN, project.cuid, 5);
      const spend = async (usd: number) => {
        await db
          .delete(providerCostDaily)
          .where(eq(providerCostDaily.projectId, project.id));
        await db.insert(providerCostDaily).values({
          day: "2026-12-10",
          projectId: project.id,
          provider: "dataforseo",
          feature: "rank_tracking",
          chargedUsd: usd,
          calls: 1,
        });
        return getProjectSpend(owner.id, project.cuid, NOW);
      };

      // Room for exactly one more cheapest task: the guard still posts it.
      expect((await spend(5 - SMALLEST)).state).toBe("warning");
      // A little less room than that: everything is skipped, so say so.
      const blocked = await spend(5 - SMALLEST / 2);
      expect(blocked).toMatchObject({
        state: "reached",
        scope: "project_month",
      });
    });
  });

  it("says reached for an instance limit the cheapest task no longer fits under", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await updateInstanceSettings(ADMIN, {
        "spend.instanceDailyUsd": 1,
      } as never);
      await db.insert(providerActualDaily).values({
        day: "2026-12-10",
        scope: "system",
        provider: "dataforseo",
        feature: "rank_tracking",
        costUsd: 1 - SMALLEST / 2,
        calls: 1,
      });

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "instance_day",
      });
    });
  });

  it("drops an instance day limit with the day, without waiting for a new run", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await updateInstanceSettings(ADMIN, {
        "spend.instanceDailyUsd": 1,
      } as never);
      await db.insert(providerActualDaily).values({
        day: "2026-12-10",
        scope: "system",
        provider: "dataforseo",
        feature: "rank_tracking",
        costUsd: 1,
        calls: 1,
      });
      await spendSkipRepo.recordSkips(
        [
          {
            projectId: project.id,
            feature: "rank_tracking",
            scope: "instance_day",
            periodStart: "2026-12-10",
            units: 2,
          },
        ],
        NOW,
      );

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "instance_day",
        monthLimitUsd: null,
      });

      // Tomorrow the day is empty; yesterday's skip must not keep it "reached".
      const tomorrow = new Date("2026-12-11T01:00:00Z");
      const next = await getProjectSpend(owner.id, project.cuid, tomorrow);
      expect(next.state).toBe("ok");
    });
  });

  it("stores a daily-limit skip under its day and a monthly one under its month", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const skips = createSkipCollector();
      skips.add(project.id, "instance_day", 1);
      skips.add(project.id, "instance_month", 2);
      await skips.flush(NOW);

      const rows = await db
        .select()
        .from(spendSkips)
        .where(eq(spendSkips.projectId, project.id));
      const byScope = Object.fromEntries(
        rows.map((row) => [row.scope, row.periodStart]),
      );
      expect(byScope).toEqual({
        instance_day: "2026-12-10",
        instance_month: "2026-12-01",
      });
    });
  });
});

describeIntegration("month summaries of several projects", () => {
  async function twoProjects() {
    await admin();
    const owner = await makeUser();
    const first = await makeProject({ userId: owner.id });
    const second = await makeProject({ userId: owner.id });
    return { owner, first, second };
  }

  const charge = (projectId: number, day: string, chargedUsd: number) =>
    db.insert(providerCostDaily).values({
      day,
      projectId,
      provider: "dataforseo",
      feature: "rank_tracking",
      chargedUsd,
      calls: 2,
    });

  it("reads all projects in one query: this month's charges and open reservations", async () => {
    await withCleanDb(async () => {
      const { first, second } = await twoProjects();
      await charge(first.id, "2026-12-02", 1.5);
      await charge(first.id, "2026-11-30", 40);
      await db.insert(spendReservations).values(
        [
          { reservedUsd: 0.25, expiresAt: new Date("2026-12-10T12:05:00Z") },
          { reservedUsd: 9, expiresAt: new Date("2026-12-10T11:55:00Z") },
        ].map((row) => ({
          ...row,
          projectId: first.id,
          feature: "rank_tracking",
          class: "adhoc" as const,
          reservedActualUsd: 0,
        })),
      );

      const perProject = vi.spyOn(
        spendReservationRepo,
        "readProjectMonthByFeature",
      );
      const together = vi.spyOn(spendReservationRepo, "readProjectMonthTotals");
      const months = await getProjectMonthSummaries([first.id, second.id], NOW);

      expect(together).toHaveBeenCalledTimes(1);
      expect(perProject).not.toHaveBeenCalled();
      expect(months.get(first.id)).toMatchObject({ spentUsd: 1.75, calls: 2 });
      expect(months.get(second.id)).toMatchObject({
        spentUsd: 0,
        calls: 0,
        reached: false,
      });
      vi.restoreAllMocks();
    });
  });

  it.each([
    ["spend.instanceDailyUsd", "instance_day", "2026-12-11"],
    ["spend.instanceMonthlyUsd", "instance_month", "2027-01-01"],
  ] as const)(
    "says reached under %s, like the project's own page",
    async (key, scope, endsOn) => {
      await withCleanDb(async () => {
        const { owner, first } = await twoProjects();
        await updateInstanceSettings(ADMIN, { [key]: 1 });
        await db.insert(providerActualDaily).values({
          day: "2026-12-10",
          provider: "dataforseo",
          feature: "rank_tracking",
          scope: "system",
          costUsd: 1,
          calls: 1,
        });

        const months = await getProjectMonthSummaries([first.id], NOW);
        const page = await getProjectSpend(owner.id, first.cuid, NOW);

        expect(months.get(first.id)).toMatchObject({
          reached: true,
          reachedScope: scope,
          endsOn,
        });
        expect(page).toMatchObject({
          state: "reached",
          scope,
          limitEndsOn: endsOn,
        });
      });
    },
  );
});

describeIntegration(
  "free room in the project's and the account's limit",
  () => {
    /** An owner with one project; `spent` was spent in other projects of theirs. */
    async function arrange(options: {
      project?: number | null;
      cap?: number | null;
      spent?: number;
    }) {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      if (options.project != null) {
        await setProjectSpendLimit(ADMIN, project.cuid, options.project);
      }
      if (options.cap != null) {
        await setAccountSpendLimit(ADMIN, owner.id, options.cap);
      }
      if (options.spent) {
        await db.insert(accountSpendDaily).values({
          day: "2026-12-02",
          userId: owner.id,
          chargedUsd: options.spent,
        });
      }
      return { owner, project };
    }

    it.each([
      ["project limit below the cap", 1, 2, 0, 1, "project"],
      ["both equal", 2, 2, 0, 2, "project"],
      ["project limit above the cap", 2, 1, 0, 1, "account"],
      ["only a project limit", 2, null, 0, 2, "project"],
      ["only a cap", null, 1, 0, 1, "account"],
      ["neither", null, null, 0, null, null],
      ["cap partly used elsewhere", 2, 5, 4.5, 0.5, "account"],
      ["cap used up elsewhere", 2, 1, 1, 0, "account"],
    ] as const)(
      "%s",
      async (_, projectLimit, cap, spent, freeUsd, freeLimit) => {
        await withCleanDb(async () => {
          const { owner, project } = await arrange({
            project: projectLimit,
            cap,
            spent,
          });
          const read = () => getProjectSpend(owner.id, project.cuid, NOW);

          expect(await read()).toMatchObject({
            monthFreeUsd: freeUsd,
            freeLimit,
            limitSource: projectLimit === null ? "none" : "own",
          });
          const overview = await getAccountCostOverview(owner.id);
          expect(overview.projects[0]!.month.freeLimit).toBeDefined();

          await updateInstanceSettings(ADMIN, {
            "spend.ownersSeeAmounts": false,
          });
          expect(await read()).toMatchObject({
            monthFreeUsd: null,
            monthLimitUsd: null,
            freeLimit,
          });
        });
      },
    );

    /* RANKH-135: both limits are broken into with real bookings, and the cap
       leaves less than the project's own limit. */
    it("is the rest of the cap when project and cap are both partly used and the cap leaves less", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await arrange({ project: 2, cap: 1 });
        const other = await makeProject({ userId: owner.id });
        const book = async (projectId: number, usd: number, day: string) => {
          await db.insert(providerCostDaily).values({
            day,
            projectId,
            provider: "dataforseo",
            feature: "paa_live",
            chargedUsd: usd,
            calls: 1,
          });
          await db.insert(accountSpendDaily).values({
            day,
            userId: owner.id,
            chargedUsd: usd,
          });
        };
        // 0.30 $ in this project, 0.20 $ in another project of the owner, and
        // 0.10 $ held for a request that is still running in this one.
        await book(project.id, 0.3, "2026-12-04");
        await book(other.id, 0.2, "2026-12-05");
        await spendGuard.reserve(
          {
            projectId: project.id,
            ownerId: owner.id,
            userId: owner.id,
            actorReason: null,
            feature: "paa_live",
          },
          { expectedUsd: 0.1, maxUsd: 0.1, units: 1, assumptions: [] },
          { class: "adhoc" },
        );

        // The project has 2 - 0.40 = 1.60 $ left, the cap 1 - 0.60 = 0.40 $.
        expect(await getAccountStanding(owner.id, NOW)).toMatchObject({
          spentUsd: 0.6,
          freeUsd: 0.4,
        });
        expect(
          await getProjectSpend(owner.id, project.cuid, NOW),
        ).toMatchObject({
          monthSpentUsd: 0.4,
          monthLimitUsd: 2,
          monthFreeUsd: 0.4,
          freeLimit: "account",
        });

        // A cap of 3 $ leaves 2.40 $: now the project's 1.60 $ is the rest.
        await setAccountSpendLimit(ADMIN, owner.id, 3);
        expect(
          await getProjectSpend(owner.id, project.cuid, NOW),
        ).toMatchObject({ monthFreeUsd: 1.6, freeLimit: "project" });

        // A member of the project reads neither the cap nor what is left of it.
        await setAccountSpendLimit(ADMIN, owner.id, 1);
        const member = await makeUser();
        await makeProjectMember({
          projectId: project.id,
          userId: member.id,
          role: "editor",
        });
        const seen = await getProjectSpend(member.id, project.cuid, NOW);
        expect(seen).toMatchObject({
          monthFreeUsd: null,
          freeLimit: "project",
        });
        expect(JSON.stringify(seen)).not.toMatch(/0\.6\b|"account"/);
      });
    });

    it("says when the limit is the instance default", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await arrange({});
        await updateInstanceSettings(ADMIN, {
          "spend.projectMonthlyDefaultUsd": 4,
        });

        expect(
          await getProjectSpend(owner.id, project.cuid, NOW),
        ).toMatchObject({
          monthFreeUsd: 4,
          freeLimit: "project",
          limitSource: "default",
        });
      });
    });

    it("names the limit on the account overview, with and without amounts", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await arrange({ project: 2, cap: 1 });
        const month = async () =>
          (await getAccountCostOverview(owner.id)).projects[0]!.month;

        expect(await month()).toMatchObject({ freeLimit: "account" });
        await updateInstanceSettings(ADMIN, {
          "spend.ownersSeeAmounts": false,
        });
        expect(await month()).toMatchObject({
          freeLimit: "account",
          limitUsd: null,
        });
        await setProjectSpendLimit(ADMIN, project.cuid, 0.5);
        expect(await month()).toMatchObject({ freeLimit: "project" });
      });
    });

    it.each([
      ["a member", "user"],
      ["an instance admin in someone else's project", "admin"],
    ])("tells %s nothing about the owner's cap", async (_, role) => {
      await withCleanDb(async () => {
        /* Figures that occur nowhere else: cap, spent elsewhere, free. */
        const { owner, project } = await arrange({
          project: 7,
          cap: 1.23,
          spent: 0.1111,
        });
        const member = await makeUser();
        if (role === "admin") {
          await db
            .update(user)
            .set({ role: "admin" })
            .where(eq(user.id, member.id));
        }
        await makeProjectMember({
          projectId: project.id,
          userId: member.id,
          role: "editor",
        });

        expect(
          await getProjectSpend(owner.id, project.cuid, NOW),
        ).toMatchObject({
          monthFreeUsd: 1.1189,
          freeLimit: "account",
        });
        const seen = await getProjectSpend(member.id, project.cuid, NOW);
        expect(seen).toMatchObject({
          monthLimitUsd: 7,
          monthFreeUsd: null,
          freeLimit: "project",
        });
        expect(JSON.stringify(seen)).not.toMatch(
          /1\.23|1\.1189|0\.1111|"account"/,
        );

        /* Without a project limit there is nothing to name at all. */
        await setProjectSpendLimit(ADMIN, project.cuid, null);
        expect(
          await getProjectSpend(member.id, project.cuid, NOW),
        ).toMatchObject({ monthFreeUsd: null, freeLimit: null });
        /* The project's own, smaller limit is theirs to read. */
        await setProjectSpendLimit(ADMIN, project.cuid, 0.5);
        expect(
          await getProjectSpend(member.id, project.cuid, NOW),
        ).toMatchObject({ monthFreeUsd: 0.5, freeLimit: "project" });
      });
    });
  },
);

/* RANKH-133: "used up" is wrong for a cap that nothing fits under to begin with. */
describeIntegration("an account cap too small for any task", () => {
  async function arrange(cap: number, spent = 0) {
    await admin();
    const owner = await makeUser();
    const project = await makeProject({ userId: owner.id });
    await setAccountSpendLimit(ADMIN, owner.id, cap);
    if (spent > 0) {
      await db.insert(accountSpendDaily).values({
        day: "2026-12-02",
        userId: owner.id,
        chargedUsd: spent,
      });
    }
    const member = await makeUser();
    await makeProjectMember({
      projectId: project.id,
      userId: member.id,
      role: "editor",
    });
    return { owner, project, member };
  }

  it.each([
    ["0 $", 0],
    ["less than the cheapest task", SMALLEST / 2],
  ])("says so for the owner at %s with nothing spent", async (_, cap) => {
    await withCleanDb(async () => {
      const { owner, project } = await arrange(cap);

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "account_month",
        limitEndsOn: null,
        accountTooSmall: true,
      });
      expect(
        (await getProjectMonthSummaries([project.id], NOW, null)).get(
          project.id,
        )?.accountTooSmall,
      ).toBe(false);
    });
  });

  it("reports it on the account overview from the owner's own standing", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await arrange(0);
      const standing = await getAccountStanding(owner.id, NOW);

      expect(
        (await getProjectMonthSummaries([project.id], NOW, standing)).get(
          project.id,
        ),
      ).toMatchObject({
        reached: true,
        reachedScope: "account_month",
        accountTooSmall: true,
      });
    });
  });

  it("keeps the used-up wording when the cap was reached by spending", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await arrange(1, 1);
      const standing = await getAccountStanding(owner.id, NOW);

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "account_month",
        limitEndsOn: "2027-01-01",
        accountTooSmall: false,
      });
      expect(
        (await getProjectMonthSummaries([project.id], NOW, standing)).get(
          project.id,
        )?.accountTooSmall,
      ).toBe(false);
    });
  });

  it("keeps the used-up wording for an owner who spent before the cap was lowered", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await arrange(0, 0.5);

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        scope: "account_month",
        accountTooSmall: false,
      });
    });
  });

  /* RANKH-133: the table the screens are built on. The two facts a screen reads
     are `accountTooSmall` and `limitEndsOn`; a member's facts never carry the
     owner's amount or use beyond what the refusal itself says. */
  it.each([
    {
      row: "limit 0 $, nothing used",
      cap: 0,
      spent: 0,
      owner: { accountTooSmall: true, limitEndsOn: null },
      member: { accountTooSmall: true, limitEndsOn: null },
    },
    {
      row: "limit 0 $, 0.50 $ used",
      cap: 0,
      spent: 0.5,
      owner: { accountTooSmall: false, limitEndsOn: null },
      member: { accountTooSmall: true, limitEndsOn: null },
    },
    {
      row: "limit 1 $, 1 $ used",
      cap: 1,
      spent: 1,
      owner: { accountTooSmall: false, limitEndsOn: "2027-01-01" },
      member: { accountTooSmall: false, limitEndsOn: "2027-01-01" },
    },
  ])("table: $row", async ({ cap, spent, owner, member }) => {
    await withCleanDb(async () => {
      const set = await arrange(cap, spent);
      const ownerView = await getProjectSpend(
        set.owner.id,
        set.project.cuid,
        NOW,
      );
      const memberView = await getProjectSpend(
        set.member.id,
        set.project.cuid,
        NOW,
      );

      expect(ownerView).toMatchObject({
        state: "reached",
        scope: "account_month",
        ...owner,
      });
      expect(memberView).toMatchObject({
        state: "reached",
        scope: "account_month",
        ...member,
      });
      /* Nothing in the member's view gives the owner's cap or use away. */
      expect(memberView.monthFreeUsd).toBeNull();
      expect(memberView.freeLimit).not.toBe("account");
      expect(Object.keys(memberView).sort()).toEqual(
        Object.keys(ownerView).sort(),
      );
    });
  });

  it("gives a member the same answer whether or not the owner spent anything", async () => {
    await withCleanDb(async () => {
      const unused = await arrange(0);
      const used = await arrange(0, 0.5);
      const seen = async ({ member, project }: typeof unused) =>
        getProjectSpend(member.id, project.cuid, NOW);

      expect((await seen(unused)).accountTooSmall).toBe(true);
      expect((await seen(used)).accountTooSmall).toBe(true);
      // A cap that was reached by spending is not too small: still no difference
      // between the two readers' views of the owner's use.
      const reached = await arrange(1, 1);
      expect((await seen(reached)).accountTooSmall).toBe(false);
      const memberView = JSON.stringify(await seen(used));
      expect(memberView).not.toMatch(/0\.5\b/);
    });
  });

  it("does not change the block: nothing paid starts at 0 $", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await arrange(0);

      await expect(
        spendGuard.check(
          {
            projectId: project.id,
            ownerId: owner.id,
            userId: owner.id,
            actorReason: null,
            feature: "paa_live",
          },
          { maxUsd: 0.01 },
          "adhoc",
        ),
      ).rejects.toMatchObject({
        statusCode: 402,
        data: { code: "spend_limit_reached", scope: "account_month" },
      });
    });
  });
});

/* RANKH-133 (15): "Ausgabenlimit ändern" opens where the binding limit is
   changed. Only an admin's answer says which limit that is and whose account
   it is; the owner's and a member's answers do not carry the key at all. */
describeIntegration("the binding limit, for admins only", () => {
  async function arrange() {
    await admin();
    const owner = await makeUser();
    const project = await makeProject({ userId: owner.id });
    const member = await makeUser();
    for (const userId of [member.id, ADMIN]) {
      await makeProjectMember({
        projectId: project.id,
        userId,
        role: "editor",
      });
    }
    return { owner, project, member };
  }

  it("names the owner's account cap to an admin, to nobody else", async () => {
    await withCleanDb(async () => {
      const { owner, project, member } = await arrange();
      await setAccountSpendLimit(ADMIN, owner.id, 1);
      await db.insert(accountSpendDaily).values({
        day: "2026-12-02",
        userId: owner.id,
        chargedUsd: 1,
      });

      const seen = (userId: string) =>
        getProjectSpend(userId, project.cuid, NOW);
      expect((await seen(ADMIN)).adminLimit).toEqual({
        binding: "account",
        ownerId: owner.id,
      });
      for (const reader of [owner.id, member.id]) {
        const view = await seen(reader);
        expect(view).toMatchObject({ scope: "account_month" });
        expect("adminLimit" in view).toBe(false);
        expect(JSON.stringify(view)).not.toContain(owner.id);
      }
    });
  });

  it("names the project's limit when that one binds", async () => {
    await withCleanDb(async () => {
      const { owner, project, member } = await arrange();
      await setProjectSpendLimit(ADMIN, project.cuid, 0);

      expect(
        (await getProjectSpend(ADMIN, project.cuid, NOW)).adminLimit,
      ).toEqual({ binding: "project", ownerId: owner.id });
      for (const reader of [owner.id, member.id]) {
        expect(
          "adminLimit" in (await getProjectSpend(reader, project.cuid, NOW)),
        ).toBe(false);
      }
    });
  });

  it("decides by the role in the database: a demoted admin gets no key", async () => {
    await withCleanDb(async () => {
      const { project } = await arrange();
      await db.update(user).set({ role: "user" }).where(eq(user.id, ADMIN));

      expect(
        "adminLimit" in (await getProjectSpend(ADMIN, project.cuid, NOW)),
      ).toBe(false);
    });
  });
});

describeIntegration("spend-limited days of a keyword", () => {
  it("lists the withheld days without the rank of that day", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({
        userId: owner.id,
        rootUrl: "https://a.de/",
      });
      const unit = await makeSerpKeyword({
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
      });
      const tracked = await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
      });
      const row = (rank: number) => [
        { rank, url: "https://a.de/x", domain: "a.de", title: "A" },
      ];
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-08",
        items: row(3),
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-09",
        items: row(9),
      });
      await db.insert(serpDayWithheld).values({
        projectId: project.id,
        serpKeywordId: unit.id,
        date: "2026-12-09",
      });

      expect(
        await listSpendLimitedDays(
          project.id,
          tracked.cuid,
          "2026-12-01",
          "2026-12-10",
        ),
      ).toEqual(["2026-12-09"]);
      expect(
        await listSpendLimitedDays(
          project.id,
          tracked.cuid,
          "2026-12-10",
          "2026-12-10",
        ),
      ).toEqual([]);

      const response = await getTrackedKeywordHistoryResponse(
        project.id,
        "a.de",
        tracked.cuid,
        "2026-12-01",
        "2026-12-10",
      );
      expect(response?.spendLimitedDays).toEqual(["2026-12-09"]);
      // The withheld day carries no point, so its rank cannot leak.
      expect(JSON.stringify(response?.history)).not.toContain("2026-12-09");
    });
  });
});
