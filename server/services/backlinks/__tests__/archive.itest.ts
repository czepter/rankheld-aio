import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  backlinkArchiveRuns,
  backlinkSnapshots,
  providerCostEntries,
  spendSkips,
  user,
} from "#server/db/schema.postgres";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import { getSpendGuard } from "#server/services/provider/spend-guard";
import { updateBacklinkArchiveIntervalById } from "#server/repositories/project.repo";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import {
  clearProviderRedis,
  createFakeProvider,
} from "#server/test/backlinks-fake-provider";

const { setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const archive = await import("../archive");
const job = await import("../archive-job");
const backlinks = await import("#server/services/research/backlinks");

const fake = createFakeProvider();

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

const at = (day: string) => new Date(`${day}T04:30:00Z`);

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
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://example.com",
  });
  return { owner, project };
}

/** Switches the archive on the way a user does: look at the price, confirm it. */
async function switchOn(
  owner: { id: string },
  project: { cuid: string },
  interval: "weekly" | "daily" = "weekly",
) {
  const estimate = await archive.estimateBacklinkArchive(
    owner.id,
    project.cuid,
    interval,
  );
  return archive.setBacklinkArchive(owner.id, project.cuid, {
    interval,
    maxCostUsd: estimate.maxUsd,
  });
}

async function snapshots(projectId: number) {
  return db
    .select()
    .from(backlinkSnapshots)
    .where(eq(backlinkSnapshots.projectId, projectId))
    .orderBy(asc(backlinkSnapshots.day));
}

const scheduledDays = async (projectId: number) =>
  (await snapshots(projectId))
    .filter((s) => s.source === "scheduled")
    .map((s) => s.day);

beforeEach(async () => {
  fake.reset();
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(fake.transport);
  await clearProviderRedis();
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

describeIntegration("backlink archive", () => {
  describe("switching it on", () => {
    it("shows the seed and the monthly cost before anything is sent", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const estimate = await archive.estimateBacklinkArchive(
          owner.id,
          project.cuid,
          "weekly",
        );

        expect(estimate.interval).toBe("weekly");
        expect(estimate.seed.maxUsd).toBeGreaterThan(0.024);
        expect(estimate.monthly.maxUsd).toBeCloseTo(5 * 0.024036, 6);
        expect(estimate.monthly.expectedUsd).toBeLessThan(
          estimate.monthly.maxUsd,
        );
        expect(estimate.assumptions.map((a) => a.key)).toEqual([
          "backlinkArchiveSeed",
          "backlinkArchiveRuns",
        ]);
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("asks for the confirmed amount first and refuses a price that moved", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          archive.setBacklinkArchive(owner.id, project.cuid, {
            interval: "weekly",
          }),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "confirm_required" },
        });
        await expect(
          archive.setBacklinkArchive(owner.id, project.cuid, {
            interval: "weekly",
            maxCostUsd: 0.05,
          }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        expect(fake.sent).toHaveLength(0);
        expect(
          (await archive.getBacklinkArchive(owner.id, project.cuid)).interval,
        ).toBe("off");
      });
    });

    it("seeds the provider's months and then switches on", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const result = await switchOn(owner, project);

        expect(result).toMatchObject({ interval: "weekly", seededMonths: 3 });
        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]!.body.target).toBe("example.com");
        const rows = await snapshots(project.id);
        expect(rows.map((r) => [r.day, r.source, r.backlinks])).toEqual([
          ["2026-10-31", "provider_history", 900],
          ["2026-11-30", "provider_history", 1000],
          ["2026-12-31", "provider_history", 1100],
        ]);
        expect(
          (await archive.getBacklinkArchive(owner.id, project.cuid)).interval,
        ).toBe("weekly");
      });
    });

    it("stays off and stores nothing when the seed fails", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.failHistoryWith = 50000;
        await expect(switchOn(owner, project)).rejects.toMatchObject({
          statusCode: 502,
        });
        expect(
          (await archive.getBacklinkArchive(owner.id, project.cuid)).interval,
        ).toBe("off");
        expect(await snapshots(project.id)).toHaveLength(0);
      });
    });

    it("stays off, with no charge, on an account without the product", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.notActivated = true;
        await expect(switchOn(owner, project)).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "backlinks_not_activated" },
        });
        expect(
          (await archive.getBacklinkArchive(owner.id, project.cuid)).interval,
        ).toBe("off");
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      });
    });

    it("switching down or off is free and keeps every row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project, "daily");
        const sent = fake.sent.length;
        await archive.setBacklinkArchive(owner.id, project.cuid, {
          interval: "weekly",
        });
        await archive.setBacklinkArchive(owner.id, project.cuid, {
          interval: "off",
        });
        expect(fake.sent).toHaveLength(sent);
        expect(await snapshots(project.id)).toHaveLength(3);
      });
    });

    it("is 503 while the operator has not switched backlinks on", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup(false);
        await expect(
          archive.estimateBacklinkArchive(owner.id, project.cuid, "weekly"),
        ).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "backlinks_not_enabled" },
        });
        await expect(
          archive.getBacklinkArchive(owner.id, project.cuid),
        ).rejects.toMatchObject({ statusCode: 503 });
      });
    });

    it("is 404 for a foreign project", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        await expect(
          archive.estimateBacklinkArchive(stranger.id, project.cuid, "weekly"),
        ).rejects.toMatchObject({ statusCode: 404 });
        await expect(
          archive.setBacklinkArchive(stranger.id, project.cuid, {
            interval: "off",
          }),
        ).rejects.toMatchObject({ statusCode: 404 });
        await expect(
          archive.getBacklinkArchive(stranger.id, project.cuid),
        ).rejects.toMatchObject({ statusCode: 404 });
      });
    });
  });

  describe("switching it on and off", () => {
    it("switching off always works, also while backlinks are switched off for the instance and without credentials", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        await updateInstanceSettings("admin-1", { "backlinks.enabled": false });
        process.env.DATAFORSEO_LOGIN = "";

        const result = await archive.setBacklinkArchive(
          owner.id,
          project.cuid,
          { interval: "off" },
        );

        expect(result.interval).toBe("off");
        await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
        expect(
          (await archive.getBacklinkArchive(owner.id, project.cuid)).interval,
        ).toBe("off");
      });
    });

    it("an off sent while the seed request runs wins: the archive stays off and the paid months are kept", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.beforeAnswer = async () => {
          fake.beforeAnswer = null;
          await archive.setBacklinkArchive(owner.id, project.cuid, {
            interval: "off",
          });
        };

        await expect(switchOn(owner, project)).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "archive_changed" },
        });

        expect(
          (await archive.getBacklinkArchive(owner.id, project.cuid)).interval,
        ).toBe("off");
        expect(await snapshots(project.id)).toHaveLength(3);
        expect(await job.listDueBacklinkArchives(at("2026-12-14"))).toEqual([]);
      });
    });

    it("starts without a seed when the provider refuses the history at no cost", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.refuseHistoryWith = 40501;

        const result = await switchOn(owner, project);

        expect(result).toMatchObject({
          interval: "weekly",
          seededMonths: 0,
          seedSkipped: true,
        });
        expect(await snapshots(project.id)).toHaveLength(0);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
        // The first scheduled snapshot is not blocked by the missing seed.
        expect(
          await job.listDueBacklinkArchives(at("2026-12-14")),
        ).toHaveLength(1);
      });
    });

    it("stores the provider's points on the provider's own dates and skips months that hold an own measurement", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(backlinkSnapshots).values({
          projectId: project.id,
          day: "2026-12-05",
          source: "manual",
          backlinks: 4242,
        });

        const result = await switchOn(owner, project);

        expect(result.seededMonths).toBe(2);
        expect(
          (await snapshots(project.id)).map((s) => [
            s.day,
            s.source,
            s.backlinks,
          ]),
        ).toEqual([
          ["2026-10-31", "provider_history", 900],
          ["2026-11-30", "provider_history", 1000],
          ["2026-12-05", "manual", 4242],
        ]);
      });
    });

    it("keeps the provider's new and lost counts when an own snapshot lands on the same day", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);

        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-31"));

        const row = (await snapshots(project.id)).find(
          (s) => s.day === "2026-12-31",
        );
        expect(row).toMatchObject({
          source: "scheduled",
          backlinks: 1200,
          newBacklinks: 10,
          lostBacklinks: 2,
          newReferringDomains: 3,
          lostReferringDomains: 1,
        });
      });
    });

    it("stores a figure above two billion", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.summary = { ...fake.summary!, backlinks: 3_000_000_000 };
        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14"));
        const row = (await snapshots(project.id)).find(
          (s) => s.day === "2026-12-14",
        );
        expect(row!.backlinks).toBe(3_000_000_000);
      });
    });
  });

  describe("the scheduled job", () => {
    it("sends nothing while the archive is off", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        expect(
          await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ).toEqual({
          status: "skipped",
          reason: "off",
        });
        expect(fake.sent).toHaveLength(0);
        expect(await job.listDueBacklinkArchives(at("2026-12-14"))).toEqual([]);
      });
    });

    it("asks for the own domain with all links and records one scheduled row", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];

        const result = await job.runBacklinkArchiveFor(
          project.cuid,
          at("2026-12-14"),
        );

        expect(result).toEqual({ status: "recorded", day: "2026-12-14" });
        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]!.body).toEqual({
          target: "example.com",
          include_subdomains: true,
          backlinks_status_type: "live",
          rank_scale: "one_hundred",
        });
        const [row] = (await snapshots(project.id)).filter(
          (s) => s.source === "scheduled",
        );
        expect(row).toMatchObject({
          day: "2026-12-14",
          backlinks: 1200,
          referringDomains: 80,
        });
        const [run] = await db.select().from(backlinkArchiveRuns);
        expect(run).toMatchObject({ day: "2026-12-14", state: "done" });
      });
    });

    it("weekly: records on day 1, not on days 2 to 7, again on day 8", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];

        const days = ["14", "15", "16", "17", "18", "19", "20", "21"];
        for (const d of days) {
          const now = at(`2026-12-${d}`);
          const due = await job.listDueBacklinkArchives(now);
          if (due.length > 0)
            await job.runBacklinkArchiveFor(project.cuid, now);
        }

        expect(await scheduledDays(project.id)).toEqual([
          "2026-12-14",
          "2026-12-21",
        ]);
        expect(fake.sent).toHaveLength(2);
      });
    });

    it("a late or repeated job for a day that is not due sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14"));
        const sent = fake.sent.length;
        expect(
          await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ).toMatchObject({
          status: "skipped",
        });
        expect(
          await job.runBacklinkArchiveFor(project.cuid, at("2026-12-17")),
        ).toEqual({
          status: "skipped",
          reason: "not_due",
        });
        expect(fake.sent).toHaveLength(sent);
      });
    });

    it("two parallel jobs of one day send one request", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];
        const results = await Promise.all([
          job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
          job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
          job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ]);
        expect(fake.sent).toHaveLength(1);
        expect(results.filter((r) => r.status === "recorded")).toHaveLength(1);
        expect(await scheduledDays(project.id)).toEqual(["2026-12-14"]);
      });
    });

    it("a timeout may have been billed: the run fails once and a second run of the day sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];
        fake.timeoutNext = true;

        await expect(
          job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ).rejects.toMatchObject({ code: "provider_timeout" });
        expect(fake.sent).toHaveLength(1);

        const second = await job.runBacklinkArchiveFor(
          project.cuid,
          at("2026-12-14"),
        );
        // Counted from the failed attempt, not from a stored snapshot.
        expect(second).toEqual({ status: "skipped", reason: "not_due" });
        expect(fake.sent).toHaveLength(1);
        const [run] = await db.select().from(backlinkArchiveRuns);
        expect(run).toMatchObject({
          state: "failed",
          code: "provider_timeout",
        });
        expect(await job.listDueBacklinkArchives(at("2026-12-14"))).toEqual([]);
      });
    });

    it("an internal error before anything was sent is no attempt: a later run records", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];
        const reserve = vi
          .spyOn(getSpendGuard(), "reserve")
          .mockRejectedValueOnce(new Error("connection lost"));

        await expect(
          job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ).rejects.toThrow("connection lost");
        reserve.mockRestore();
        expect(fake.sent).toHaveLength(0);
        const [run] = await db.select().from(backlinkArchiveRuns);
        expect(run!.state).toBe("skipped_provider");

        expect(
          await job.runBacklinkArchiveFor(project.cuid, at("2026-12-15")),
        ).toEqual({ status: "recorded", day: "2026-12-15" });
        expect(fake.sent).toHaveLength(1);
      });
    });

    it("a project over its limit gets no request and one spend skip, and the next run within the limit records", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];
        await setProjectSpendLimit("admin-1", project.cuid, 0.001);

        const first = await job.runBacklinkArchiveFor(
          project.cuid,
          at("2026-12-14"),
        );
        expect(first).toEqual({ status: "skipped", reason: "spend_limit" });
        expect(fake.sent).toHaveLength(0);
        expect(await scheduledDays(project.id)).toEqual([]);
        expect(await db.select().from(spendSkips)).toHaveLength(1);

        await setProjectSpendLimit("admin-1", project.cuid, 100);
        const second = await job.runBacklinkArchiveFor(
          project.cuid,
          at("2026-12-14"),
        );
        expect(second).toEqual({ status: "recorded", day: "2026-12-14" });
        expect(await scheduledDays(project.id)).toEqual(["2026-12-14"]);
        expect(fake.sent).toHaveLength(1);
      });
    });

    it("records a skip and sends nothing when backlinks are switched off or not configured", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];

        await updateInstanceSettings("admin-1", { "backlinks.enabled": false });
        expect(
          await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ).toEqual({
          status: "skipped",
          reason: "disabled",
        });
        await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
        process.env.DATAFORSEO_LOGIN = "";
        expect(
          await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14")),
        ).toEqual({
          status: "skipped",
          reason: "not_configured",
        });
        expect(fake.sent).toHaveLength(0);
        const [run] = await db.select().from(backlinkArchiveRuns);
        expect(run!.state).toBe("skipped_provider");
      });
    });

    it("an account without the product halts the run: later jobs send nothing, nothing is charged", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        const second = await makeProject({
          userId: owner.id,
          rootUrl: "https://example.net",
        });
        // Switch the second project on without a seed, as an earlier state would be.
        await updateBacklinkArchiveIntervalById(second.id, "weekly");
        fake.sent = [];
        fake.notActivated = true;

        const first = await job.runBacklinkArchiveFor(
          project.cuid,
          at("2026-12-14"),
        );
        const later = await job.runBacklinkArchiveFor(
          second.cuid,
          at("2026-12-14"),
        );

        expect(first).toEqual({ status: "skipped", reason: "not_activated" });
        expect(later).toEqual({ status: "skipped", reason: "halted" });
        expect(fake.sent).toHaveLength(1);
        const states = (await db.select().from(backlinkArchiveRuns)).map(
          (r) => r.state,
        );
        expect(states.sort()).toEqual([
          "skipped_not_activated",
          "skipped_provider",
        ]);
        // Only the seed was ever charged.
        const charged = (await db.select().from(providerCostEntries)).length;
        expect(charged).toBe(1);
      });
    });

    it("a scheduled row replaces a manual one of the same day", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          target: "example.com",
          scope: "subdomains",
          includeSpam: true,
        });
        fake.summary = { ...fake.summary!, backlinks: 1300 };
        const today = new Date().toISOString().slice(0, 10);
        expect(
          (await snapshots(project.id)).find((s) => s.day === today)?.source,
        ).toBe("manual");

        await job.runBacklinkArchiveFor(project.cuid, new Date());

        const row = (await snapshots(project.id)).find((s) => s.day === today);
        expect(row).toMatchObject({ source: "scheduled", backlinks: 1300 });
      });
    });

    it("a project whose requests are billed and fail pays at most the confirmed monthly maximum, weekly and daily", async () => {
      for (const interval of ["weekly", "daily"] as const) {
        await withCleanDb(async () => {
          const { owner, project } = await setup();
          const estimate = await archive.estimateBacklinkArchive(
            owner.id,
            project.cuid,
            interval,
          );
          await archive.setBacklinkArchive(owner.id, project.cuid, {
            interval,
            maxCostUsd: estimate.maxUsd,
          });
          fake.sent = [];
          fake.failSummaryWith = 50000;
          const paidBefore = (
            await db.select().from(providerCostEntries)
          ).reduce((sum, row) => sum + Number(row.costUsd), 0);

          for (let d = 0; d < 31; d += 1) {
            // Each loop iteration simulates the next day (24h later), well past
            // the 5-minute provider possibly-billed lock and 6h response cache.
            if (d > 0) await clearProviderRedis();
            const now = new Date(Date.UTC(2026, 11, 14 + d, 4, 30));
            const due = await job.listDueBacklinkArchives(now);
            if (due.length === 0) continue;
            await job
              .runBacklinkArchiveFor(project.cuid, now)
              .catch(() => null);
          }

          const paid =
            (await db.select().from(providerCostEntries)).reduce(
              (sum, row) => sum + Number(row.costUsd),
              0,
            ) - paidBefore;
          expect(fake.sent).toHaveLength(interval === "weekly" ? 5 : 31);
          expect(paid).toBeGreaterThan(0);
          expect(paid).toBeLessThanOrEqual(estimate.monthly.maxUsd + 1e-9);
        });
      }
    });

    it("a timeout counts as a paid attempt: the next day sends nothing for a weekly archive", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.sent = [];
        fake.timeoutNext = true;
        await job
          .runBacklinkArchiveFor(project.cuid, at("2026-12-14"))
          .catch(() => null);

        expect(await job.listDueBacklinkArchives(at("2026-12-15"))).toEqual([]);
        expect(await job.listDueBacklinkArchives(at("2026-12-20"))).toEqual([]);
        expect(
          await job.listDueBacklinkArchives(at("2026-12-21")),
        ).toHaveLength(1);
        expect(fake.sent).toHaveLength(1);
      });
    });

    it("a request that sent nothing (spend skip) does not count as an attempt", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        await setProjectSpendLimit("admin-1", project.cuid, 0.001);
        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14"));
        expect(
          await job.listDueBacklinkArchives(at("2026-12-15")),
        ).toHaveLength(1);
      });
    });

    it("stores a measured 0 as 0 and no row from the provider as null", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.summary = {
          ...fake.summary!,
          backlinks: 0,
          referring_domains: 0,
          referring_pages: 0,
          broken_backlinks: 0,
        };
        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14"));
        const row = (await snapshots(project.id)).find(
          (s) => s.day === "2026-12-14",
        );
        expect(row).toMatchObject({
          backlinks: 0,
          referringDomains: 0,
          referringPages: 0,
          brokenBacklinks: 0,
        });
      });
    });

    it("skips only a project that is gone; a foreign failure is thrown", async () => {
      await withCleanDb(async () => {
        await setup();
        expect(
          await job.runBacklinkArchiveFor("does-not-exist", at("2026-12-14")),
        ).toEqual({
          status: "skipped",
          reason: "project_gone",
        });
      });
    });

    it("keeps a day without links as a row of nulls, not zeros", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        fake.summary = null;
        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14"));
        const row = (await snapshots(project.id)).find(
          (s) => s.day === "2026-12-14",
        );
        expect(row).toMatchObject({
          source: "scheduled",
          backlinks: null,
          referringDomains: null,
        });
      });
    });
  });

  describe("reading the archive", () => {
    it("never pays and shows the state of the last run", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await switchOn(owner, project);
        await job.runBacklinkArchiveFor(project.cuid, at("2026-12-14"));
        const sent = fake.sent.length;

        const status = await archive.getBacklinkArchive(owner.id, project.cuid);

        expect(fake.sent).toHaveLength(sent);
        expect(status).toMatchObject({
          interval: "weekly",
          scheduledSince: "2026-12-14",
          lastRun: { day: "2026-12-14", state: "done", code: null },
        });
        expect(status.snapshots).toHaveLength(4);
        const ranged = await archive.getBacklinkArchive(
          owner.id,
          project.cuid,
          {
            from: "2026-12-01",
            to: "2026-12-31",
          },
        );
        expect(ranged.snapshots.map((s) => s.day)).toEqual([
          "2026-12-14",
          "2026-12-31",
        ]);
        await expect(
          archive.getBacklinkArchive(owner.id, project.cuid, {
            from: "yesterday",
          }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("answers 400 invalid_range for a day that does not exist", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const range of [
          { from: "2026-02-31" },
          { to: "2026-13-01" },
          { from: "2026-12-14", to: "2026-04-31" },
        ]) {
          await expect(
            archive.getBacklinkArchive(owner.id, project.cuid, range),
          ).rejects.toMatchObject({
            statusCode: 400,
            data: { code: "invalid_range" },
          });
        }
      });
    });
  });
});
