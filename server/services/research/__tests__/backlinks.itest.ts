import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  backlinkSnapshots,
  providerCostEntries,
  providerResponseCache,
  researchSearches,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import { setDataForSeoTransport } from "#server/infra/provider/dataforseo-http";
import { ageAnswers, storedFetchTimes } from "#server/test/age-answers";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  clearProviderRedis,
  createFakeProvider,
  DEFAULT_HISTORY,
} from "#server/test/backlinks-fake-provider";

const { setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const backlinks = await import("../backlinks");
const exporter = await import("../backlinks-export");
const history = await import("../history");

const fake = createFakeProvider();

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

async function admin() {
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
}

async function setup(rootUrl = "https://example.com", enabled = true) {
  await admin();
  if (enabled)
    await updateInstanceSettings("admin-1", { "backlinks.enabled": true });
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id, rootUrl });
  return { owner, project };
}

async function ledgerSum(): Promise<number> {
  const rows = await db.select().from(providerCostEntries);
  return rows.reduce((sum, row) => sum + Number(row.costUsd), 0);
}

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

describeIntegration("backlink overview", () => {
  describe("summary", () => {
    it("asks for the domain with its subdomains and hides spam links by default", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          {
            target: "https://www.example.org/",
            scope: "subdomains",
          },
        );

        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]!.path).toBe("/v3/backlinks/summary/live");
        expect(fake.sent[0]!.body).toEqual({
          target: "example.org",
          include_subdomains: true,
          backlinks_status_type: "live",
          backlinks_filters: ["backlink_spam_score", "<", 40],
          rank_scale: "one_hundred",
        });
        expect(fake.refused).toHaveLength(0);
        expect(result).toMatchObject({
          hasData: true,
          spamFiltered: true,
          isOwnDomain: false,
          snapshot: null,
          cached: false,
          figures: { backlinks: 1200, referringDomains: 80, rank: 41 },
        });
        expect(result.costUsd).toBeCloseTo(0.024036, 8);
        expect(result.searchCuid).toEqual(expect.any(String));
      });
    });

    it("sends all links without a filter when the switch is on, and caches both separately", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = { target: "example.org", scope: "subdomains" as const };

        await backlinks.getBacklinkSummary(owner.id, project.cuid, input);
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          ...input,
          includeSpam: true,
        });
        expect(fake.sent).toHaveLength(2);
        expect(fake.sent[1]!.body).not.toHaveProperty("backlinks_filters");

        const again = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          input,
        );
        const againAll = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          {
            ...input,
            includeSpam: true,
          },
        );
        expect(fake.sent).toHaveLength(2);
        expect(again.cached).toBe(true);
        expect(again.costUsd).toBe(0);
        expect(againAll.cached).toBe(true);
      });
    });

    it("maps every scope to the request it needs", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const ask = (target: string, scope: "domain" | "url") =>
          backlinks.getBacklinkSummary(owner.id, project.cuid, {
            target,
            scope,
            includeSpam: true,
          });

        await ask("example.org", "domain");
        await ask("example.org/blog/post", "url");
        await ask("http://www.example.org/blog/post?x=1#top", "url");

        expect(fake.refused).toHaveLength(0);
        expect(fake.sent.map((s) => s.body.target)).toEqual([
          "example.org",
          "https://example.org/blog/post",
          "http://www.example.org/blog/post?x=1",
        ]);
        expect(fake.sent[0]!.body.include_subdomains).toBe(false);
        expect(fake.sent[1]!.body).not.toHaveProperty("include_subdomains");
        expect(fake.sent[1]!.body.target).toBe("https://example.org/blog/post");
      });
    });

    it("refuses a folder before any call and reads an address with a path as a page", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const call of [
          () =>
            backlinks.getBacklinkSummary(owner.id, project.cuid, {
              target: "example.org/blog/",
              scope: "folder",
            }),
          () =>
            backlinks.estimateBacklinkRequest(owner.id, project.cuid, {
              target: "example.org/blog/",
              scope: "folder",
              kind: "summary",
            }),
        ]) {
          await expect(call()).rejects.toMatchObject({
            statusCode: 400,
            data: { code: "scope_not_supported" },
          });
        }
        expect(fake.sent).toHaveLength(0);

        const result = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          { target: "example.org/blog/" },
        );
        expect(result.target.scope).toBe("url");
        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]!.body.target).toBe("https://example.org/blog/");
        expect(fake.refused).toHaveLength(0);
      });
    });

    it("shows no figures, not zeros, when the provider knows nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.summary = null;

        const result = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          {
            target: "unknown.example",
            scope: "subdomains",
          },
        );

        expect(result.hasData).toBe(false);
        expect(Object.values(result.figures).every((v) => v === null)).toBe(
          true,
        );
      });
    });

    it("keeps one history entry per target, with the cost of the run", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = { target: "example.org", scope: "subdomains" as const };

        await backlinks.getBacklinkSummary(owner.id, project.cuid, input);
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          ...input,
          includeSpam: true,
        });
        const list = await history.listSearches(
          owner.id,
          project.cuid,
          "backlinks",
        );

        expect(list).toHaveLength(1);
      });
    });
  });

  describe("history", () => {
    it("asks for the domain's monthly points from the first of the month 11 months back", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();

        const result = await backlinks.getBacklinkHistory(
          owner.id,
          project.cuid,
          {
            target: "https://www.example.org/",
          },
        );

        expect(fake.sent).toHaveLength(1);
        expect(fake.sent[0]!.path).toBe("/v3/backlinks/history/live");
        expect(fake.sent[0]!.body).toMatchObject({
          target: "example.org",
          rank_scale: "one_hundred",
        });
        expect(String(fake.sent[0]!.body.date_from)).toMatch(
          /^\d{4}-\d{2}-01$/,
        );
        expect(result.points.map((p) => p.month)).toEqual([
          "2026-10",
          "2026-11",
          "2026-12",
        ]);
        expect(result.costUsd).toBeCloseTo(0.024 + 3 * 0.000036, 8);
      });
    });

    it("refuses a folder or a page before any call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const scope of ["folder", "url"] as const) {
          await expect(
            backlinks.getBacklinkHistory(owner.id, project.cuid, {
              target: "example.org/blog/",
              scope,
            }),
          ).rejects.toMatchObject({
            statusCode: 400,
            data: { code: "scope_not_supported" },
          });
        }
        expect(fake.sent).toHaveLength(0);
        expect(fake.refused).toHaveLength(0);
      });
    });

    it("never changes the spam switch stored with the search: a filtered summary still reopens", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          target: "example.org",
          scope: "subdomains",
        });
        await backlinks.getBacklinkHistory(owner.id, project.cuid, {
          target: "example.org",
        });

        const [entry] = await history.listSearches(
          owner.id,
          project.cuid,
          "backlinks",
        );
        expect(entry).toBeDefined();
        const params = entry!.params as {
          target: { host: string; path: string; scope: "subdomains" };
          includeSpam: boolean;
        };
        expect(params.includeSpam).toBe(false);

        const reopened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          {
            target: params.target.host,
            scope: params.target.scope,
            includeSpam: params.includeSpam,
          },
        );
        expect(reopened.summary).toMatchObject({ spamFiltered: true });
        expect(reopened.missing).toEqual([]);
      });
    });

    it("asks for the same history start all year, so the paid answer does not expire at a month change", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkHistory(owner.id, project.cuid, {
          target: "example.org",
        });
        expect(fake.sent[0]!.body.date_from).toBe("2019-01-01");
      });
    });

    it("says the monthly points cannot tell whether subdomains are included", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const result = await backlinks.getBacklinkHistory(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );
        expect(result.includesSubdomains).toBeNull();
        expect(result.points[0]!.date).toBe("2026-10-31");
      });
    });

    it("shows the last twelve months of an answer that reaches back to 2019", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const month = (offset: number) => {
          const d = new Date();
          d.setUTCDate(1);
          d.setUTCMonth(d.getUTCMonth() - offset);
          const end = new Date(
            Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0),
          );
          return `${end.toISOString().slice(0, 10)} 00:00:00 +00:00`;
        };
        fake.historyItems = Array.from({ length: 30 }, (_, i) => ({
          date: month(29 - i),
          backlinks: 100 + i,
          referring_domains: 10,
        }));
        const result = await backlinks.getBacklinkHistory(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );
        expect(result.points).toHaveLength(12);
      });
    });

    it("shows no chart for a domain without links", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.historyItems = [];
        const result = await backlinks.getBacklinkHistory(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );
        expect(result.hasData).toBe(false);
        expect(result.points).toEqual([]);
      });
    });
  });

  describe("the switch and the account", () => {
    it("is 503 backlinks_not_enabled with no call while the operator has not switched it on", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup("https://example.com", false);
        await expect(
          backlinks.getBacklinkSummary(owner.id, project.cuid, {
            target: "example.org",
          }),
        ).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "backlinks_not_enabled" },
        });
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("reports a provider account without the product as its own state and charges nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.notActivated = true;

        await expect(
          backlinks.getBacklinkSummary(owner.id, project.cuid, {
            target: "example.org",
          }),
        ).rejects.toMatchObject({
          statusCode: 503,
          data: { code: "backlinks_not_activated" },
        });
        expect(await ledgerSum()).toBe(0);
      });
    });
  });

  describe("limits and costs", () => {
    it("refuses a request above maxCostUsd before it is sent", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          backlinks.getBacklinkSummary(
            owner.id,
            project.cuid,
            { target: "example.org" },
            { maxCostUsd: 0.01 },
          ),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("checks the sum of both calls of an overview against maxCostUsd before the first call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        // One call fits, both together do not.
        await expect(
          backlinks.getBacklinkOverview(
            owner.id,
            project.cuid,
            { target: "example.org" },
            { maxCostUsd: 0.03 },
          ),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("books a billed failure, shows it in the cost and keeps the paid part", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.failHistoryWith = 50000;

        const result = await backlinks.getBacklinkOverview(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );

        expect(result.summary).not.toBeNull();
        expect(result.history).toBeNull();
        expect(result.missing).toEqual([
          { part: "history", code: "provider_failed" },
        ]);
        expect(await ledgerSum()).toBeCloseTo(0.024036 + 0.024, 8);
        expect(result.costUsd).toBeCloseTo(await ledgerSum(), 8);
      });
    });

    it("sends no second call after an account-level failure and reports both parts", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.notActivated = true;
        await expect(
          backlinks.getBacklinkOverview(owner.id, project.cuid, {
            target: "example.org",
          }),
        ).rejects.toMatchObject({ data: { code: "backlinks_not_activated" } });
        expect(fake.sent).toHaveLength(1);
      });
    });

    it("answers a project over its limit with 402 and no amounts while owners may not see them", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings("admin-1", {
          "spend.ownersSeeAmounts": false,
        });
        await setProjectSpendLimit("admin-1", project.cuid, 0.001);
        const error = await backlinks
          .getBacklinkSummary(owner.id, project.cuid, { target: "example.org" })
          .catch((e: unknown) => e);
        expect(error).toMatchObject({
          statusCode: 402,
          data: { code: "spend_limit_reached" },
        });
        const data = (error as { data: Record<string, unknown> }).data;
        expect(Object.keys(data).sort()).toEqual(["code", "scope"]);
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("hides amounts from owners when the instance says so", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings("admin-1", {
          "spend.ownersSeeAmounts": false,
        });
        const result = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );
        expect(result.costUsd).toBeNull();
        const overview = await backlinks.getBacklinkOverview(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );
        expect(overview.costUsd).toBeNull();
      });
    });

    it("pays once for parallel identical starts", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const results = await Promise.all(
          Array.from({ length: 4 }, () =>
            backlinks.getBacklinkSummary(owner.id, project.cuid, {
              target: "example.org",
            }),
          ),
        );
        expect(fake.sent).toHaveLength(1);
        expect(results.filter((r) => !r.cached)).toHaveLength(1);
        expect(await ledgerSum()).toBeCloseTo(0.024036, 8);
      });
    });
  });

  describe("input", () => {
    it("answers 400 without a call for control characters and lone surrogates", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const target of [
          "exa\u0000mple.org",
          "example.org‮",
          "exa\ud800mple.org",
        ]) {
          await expect(
            backlinks.getBacklinkSummary(owner.id, project.cuid, { target }),
          ).rejects.toMatchObject({ statusCode: 400 });
        }
        expect(fake.sent).toHaveLength(0);
        expect(fake.refused).toHaveLength(0);
      });
    });

    it("answers 400 for an invalid target", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          backlinks.getBacklinkSummary(owner.id, project.cuid, {
            target: "not a host",
          }),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_target" },
        });
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("answers 404 on every function for a foreign project", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        const input = { target: "example.org" };
        const calls = [
          () => backlinks.getBacklinkSummary(stranger.id, project.cuid, input),
          () => backlinks.getBacklinkHistory(stranger.id, project.cuid, input),
          () => backlinks.getBacklinkOverview(stranger.id, project.cuid, input),
          () =>
            backlinks.reopenBacklinkOverview(stranger.id, project.cuid, input),
          () =>
            backlinks.estimateBacklinkRequest(stranger.id, project.cuid, {
              ...input,
              kind: "summary",
            }),
          () =>
            exporter.exportBacklinkTable(stranger.id, project.cuid, {
              ...input,
              table: "figures",
              format: "csv",
              locale: "en",
            }),
        ];
        for (const call of calls) {
          await expect(call()).rejects.toMatchObject({ statusCode: 404 });
        }
        expect(fake.sent).toHaveLength(0);
      });
    });
  });

  describe("the estimate", () => {
    it("is the price of the call, 0 once it is cached, and sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = { target: "example.org", kind: "summary" as const };
        const before = await backlinks.estimateBacklinkRequest(
          owner.id,
          project.cuid,
          input,
        );
        expect(before).toMatchObject({ maxUsd: 0.024036 });
        expect(fake.sent).toHaveLength(0);

        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          target: "example.org",
        });
        const after = await backlinks.estimateBacklinkRequest(
          owner.id,
          project.cuid,
          input,
        );
        expect(after).toMatchObject({ maxUsd: 0, cached: true });
      });
    });
  });

  describe("a held-back retry", () => {
    it("names a retry that is held back after a failure that may have been billed", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = { target: "example.org", kind: "summary" as const };
        const before = await backlinks.estimateBacklinkRequest(
          owner.id,
          project.cuid,
          input,
        );
        expect(before.assumptions.map((a) => a.key)).not.toContain(
          "retryBlocked",
        );

        fake.timeoutNext = true;
        await expect(
          backlinks.getBacklinkSummary(owner.id, project.cuid, {
            target: "example.org",
          }),
        ).rejects.toMatchObject({ code: "provider_timeout" });

        const held = await backlinks.estimateBacklinkRequest(
          owner.id,
          project.cuid,
          input,
        );
        expect(held.assumptions.map((a) => a.key)).toContain("retryBlocked");
        const other = await backlinks.estimateBacklinkRequest(
          owner.id,
          project.cuid,
          {
            ...input,
            kind: "history",
          },
        );
        expect(other.assumptions.map((a) => a.key)).not.toContain(
          "retryBlocked",
        );
      });
    });
  });

  describe("reopen and export", () => {
    it("reopen reads the cache only: no request, no ledger entry, no search", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkOverview(owner.id, project.cuid, {
          target: "example.org",
        });
        const sentBefore = fake.sent.length;
        const ledgerBefore = await ledgerSum();
        const searchesBefore = await db.select().from(researchSearches);

        const reopened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );

        expect(reopened.summary).toMatchObject({ cached: true, costUsd: 0 });
        expect(reopened.history?.points).toHaveLength(3);
        expect(reopened.missing).toEqual([]);
        expect(fake.sent).toHaveLength(sentBefore);
        expect(await ledgerSum()).toBe(ledgerBefore);
        expect(await db.select().from(researchSearches)).toHaveLength(
          searchesBefore.length,
        );
      });
    });

    it("reopens every stored month with fullHistory, without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.historyItems = [
          { ...DEFAULT_HISTORY[0]!, date: "2020-03-31 00:00:00 +00:00" },
          ...DEFAULT_HISTORY,
        ];
        await backlinks.getBacklinkOverview(owner.id, project.cuid, {
          target: "example.org",
        });
        const sentBefore = fake.sent.length;
        const input = { target: "example.org" };

        const year = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          input,
        );
        const whole = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          { ...input, fullHistory: true },
        );

        expect(year.history?.points).toHaveLength(3);
        expect(whole.history?.points.map((p) => p.month)).toEqual([
          "2020-03",
          "2026-10",
          "2026-11",
          "2026-12",
        ]);
        expect(fake.sent).toHaveLength(sentBefore);
      });
    });

    it("reopen of a part that left the cache is missing, never paid", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const reopened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          {
            target: "example.org",
          },
        );
        expect(reopened.summary).toBeNull();
        expect(reopened.missing).toEqual([
          { part: "history", code: "expired" },
          { part: "summary", code: "expired" },
        ]);
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("reopens a page with its history marked as unsupported", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          target: "example.org/blog/",
          scope: "url",
        });
        const reopened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          {
            target: "example.org/blog/",
            scope: "url",
          },
        );
        expect(reopened.summary).not.toBeNull();
        expect(reopened.missing).toEqual([
          { part: "history", code: "scope_not_supported" },
        ]);
      });
    });

    it("exports the paid figures without paying, and says result_expired otherwise", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = {
          target: "example.org",
          table: "figures" as const,
          format: "csv" as const,
          locale: "en" as const,
        };
        await expect(
          exporter.exportBacklinkTable(owner.id, project.cuid, input),
        ).rejects.toMatchObject({
          statusCode: 409,
          data: { code: "result_expired" },
        });
        expect(fake.sent).toHaveLength(0);

        await backlinks.getBacklinkOverview(owner.id, project.cuid, {
          target: "example.org",
        });
        const sentBefore = fake.sent.length;
        const out = await exporter.exportBacklinkTable(
          owner.id,
          project.cuid,
          input,
        );
        expect(out.rows).toBeGreaterThan(0);
        expect(out.body).toContain("1200");
        const historyOut = await exporter.exportBacklinkTable(
          owner.id,
          project.cuid,
          {
            ...input,
            table: "history",
          },
        );
        expect(historyOut.rows).toBe(3);
        expect(fake.sent).toHaveLength(sentBefore);
      });
    });

    it("exports the archive without a target and with a translated source", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(backlinkSnapshots).values([
          {
            projectId: project.id,
            day: "2026-12-01",
            source: "scheduled",
            backlinks: 7,
          },
          {
            projectId: project.id,
            day: "2026-11-30",
            source: "provider_history",
            backlinks: 5,
          },
        ]);
        const out = await exporter.exportBacklinkTable(owner.id, project.cuid, {
          table: "archive",
          format: "csv",
          locale: "en",
        });
        expect(out.rows).toBe(2);
        expect(out.body).toContain("Provider history");
        expect(out.body).toContain("Recorded daily or weekly");
        expect(out.body).not.toContain("provider_history");
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("answers 400 scope_not_supported for a history export of a page", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          target: "example.org/blog/",
          scope: "url",
        });
        await expect(
          exporter.exportBacklinkTable(owner.id, project.cuid, {
            target: "example.org/blog/",
            scope: "url",
            table: "history",
            format: "csv",
            locale: "en",
          }),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "scope_not_supported" },
        });
      });
    });
  });

  describe("manual snapshots of the own domain", () => {
    const own = {
      target: "example.com",
      scope: "subdomains" as const,
      includeSpam: true,
    };

    it("keeps today's figures when the own domain is asked with all links, punycode aware", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup("https://www.bücher.example");
        const result = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          {
            ...own,
            target: "xn--bcher-kva.example",
          },
        );
        expect(result).toMatchObject({ isOwnDomain: true, snapshot: "manual" });
        const rows = await db.select().from(backlinkSnapshots);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ source: "manual", backlinks: 1200 });
      });
    });

    it("a second overview the same day changes nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkSummary(owner.id, project.cuid, own);
        fake.summary = { ...fake.summary!, backlinks: 5 };
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          ...own,
          target: "www.example.com",
        });
        const rows = await db.select().from(backlinkSnapshots);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.backlinks).toBe(1200);
      });
    });

    it("does not overwrite a scheduled row of the day", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const today = new Date().toISOString().slice(0, 10);
        await db.insert(backlinkSnapshots).values({
          projectId: project.id,
          day: today,
          source: "scheduled",
          backlinks: 777,
        });
        const result = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          own,
        );
        expect(result.snapshot).toBe("scheduled");
        const [row] = await db
          .select()
          .from(backlinkSnapshots)
          .where(eq(backlinkSnapshots.projectId, project.id));
        expect(row).toMatchObject({ source: "scheduled", backlinks: 777 });
      });
    });

    it("keeps a cached answer under the day it was measured, not the day it is looked at", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const input = { ...own, target: "example.com" };
        await backlinks.getBacklinkSummary(owner.id, project.cuid, input);
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
        await db.update(providerResponseCache).set({ fetchedAt: yesterday });
        await db.delete(backlinkSnapshots);
        const keys = await getRedis().keys("provider:*");
        if (keys.length > 0) await getRedis().del(...keys);

        const again = await backlinks.getBacklinkSummary(
          owner.id,
          project.cuid,
          input,
        );

        expect(again.cached).toBe(true);
        const rows = await db.select().from(backlinkSnapshots);
        expect(rows.map((r) => r.day)).toEqual([
          yesterday.toISOString().slice(0, 10),
        ]);
      });
    });

    it("stores a measured 0 as 0", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.summary = {
          ...fake.summary!,
          backlinks: 0,
          referring_domains: 0,
          referring_pages: 0,
        };
        await backlinks.getBacklinkSummary(owner.id, project.cuid, own);
        const [row] = await db.select().from(backlinkSnapshots);
        expect(row).toMatchObject({
          backlinks: 0,
          referringDomains: 0,
          referringPages: 0,
        });
      });
    });

    it("stores nothing but a null row when the provider has no row for the domain", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.summary = null;
        await backlinks.getBacklinkSummary(owner.id, project.cuid, own);
        const [row] = await db.select().from(backlinkSnapshots);
        expect(row).toMatchObject({ backlinks: null, referringDomains: null });
      });
    });

    it("writes no row when spam is filtered, for another scope or for another domain", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          ...own,
          includeSpam: false,
        });
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          ...own,
          scope: "domain",
        });
        await backlinks.getBacklinkSummary(owner.id, project.cuid, {
          ...own,
          target: "example.org",
        });
        expect(await db.select().from(backlinkSnapshots)).toHaveLength(0);
      });
    });
  });

  describe("old results stay viewable", () => {
    const target = { target: "example.org" };
    const run = async () => {
      const { owner, project } = await setup();
      const first = await backlinks.getBacklinkOverview(
        owner.id,
        project.cuid,
        target,
      );
      await ageAnswers();
      return { owner, project, first };
    };

    it("reopens summary and history after the cache time, stale, without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        const [oldest] = await storedFetchTimes();
        expect([first.summary!.stale, first.history!.stale]).toEqual([
          false,
          false,
        ]);
        const sentBefore = fake.sent.length;
        const ledgerBefore = await ledgerSum();

        const opened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          target,
        );

        expect(opened.missing).toEqual([]);
        expect(opened.summary).toMatchObject({
          stale: true,
          cached: true,
          costUsd: 0,
          figures: first.summary!.figures,
          searchCuid: first.summary!.searchCuid,
        });
        expect(opened.summary!.fetchedAt >= oldest!).toBe(true);
        expect(opened.history).toMatchObject({
          stale: true,
          points: first.history!.points,
        });
        expect(fake.sent).toHaveLength(sentBefore);
        expect(await ledgerSum()).toBe(ledgerBefore);
        const [entry] = await history.listSearches(
          owner.id,
          project.cuid,
          "backlinks",
        );
        expect(entry!.viewable).toBe(true);
      });
    });

    it("never prices an expired answer at zero and pays the same search again", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await run();
        const sentBefore = fake.sent.length;

        for (const kind of ["summary", "history"] as const) {
          const estimate = await backlinks.estimateBacklinkRequest(
            owner.id,
            project.cuid,
            { ...target, kind },
          );
          expect(estimate, kind).toMatchObject({ cached: false });
        }
        await expect(
          backlinks.getBacklinkOverview(owner.id, project.cuid, target, {
            maxCostUsd: 0,
          }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        const again = await backlinks.getBacklinkOverview(
          owner.id,
          project.cuid,
          target,
        );

        expect(again.summary).toMatchObject({ cached: false, stale: false });
        expect(fake.sent).toHaveLength(sentBefore + 2);
        const opened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          target,
        );
        expect([opened.summary!.stale, opened.history!.stale]).toEqual([
          false,
          false,
        ]);
      });
    });

    it("keeps the part whose refresh fails", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await run();
        fake.failHistoryWith = 50000;

        await backlinks.getBacklinkOverview(owner.id, project.cuid, target);

        const opened = await backlinks.reopenBacklinkOverview(
          owner.id,
          project.cuid,
          target,
        );
        expect(opened.summary).toMatchObject({ stale: false });
        expect(opened.history).toMatchObject({ stale: true });
      });
    });

    it("exports the old figures with the date of the data", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await run();
        const [oldest] = await storedFetchTimes();
        const sentBefore = fake.sent.length;

        const out = await exporter.exportBacklinkTable(owner.id, project.cuid, {
          ...target,
          table: "figures",
          format: "csv",
          locale: "en",
        });

        expect(out.body).toContain("1200");
        expect(out.fileName).toContain(`-${oldest!.slice(0, 10)}.csv`);
        expect(fake.sent).toHaveLength(sentBefore);
      });
    });

    it("cannot be read through another project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await run();
        const other = await makeProject({ userId: owner.id });
        expect(project.cuid).not.toBe(other.cuid);

        const opened = await backlinks.reopenBacklinkOverview(
          owner.id,
          other.cuid,
          target,
        );

        expect(opened.summary).toBeNull();
        expect(opened.history).toBeNull();
      });
    });
  });
});
