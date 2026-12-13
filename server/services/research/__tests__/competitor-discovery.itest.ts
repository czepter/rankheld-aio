import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  providerCostEntries,
  providerResponseCache,
  researchSearches,
  trackedCompetitors,
  user,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  setDataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { ageAnswers, storedFetchTimes } from "#server/test/age-answers";
import {
  makeProject,
  makeTrackedCompetitor,
  makeTrackedCompetitorDecline,
  makeUser,
} from "#server/test/factories";
import {
  SERP_COMPETITORS_PATH,
  fakeTransport,
  newFake,
  type FakeBehaviour,
} from "#server/test/competitor-fake-transport";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const { setProjectSpendLimit } =
  await import("#server/services/spend/project-spend");
const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const discovery = await import("../competitor-discovery");
const exporter = await import("../competitor-research-export");
const history = await import("../history");

const DE = 2276;
let fake: FakeBehaviour;

const competitor = (
  domain: string,
  keywordsCount: number,
  over: Record<string, unknown> = {},
) => ({
  domain,
  avg_position: 4.5,
  median_position: 4,
  rating: 80,
  etv: 100 * keywordsCount,
  keywords_count: keywordsCount,
  visibility: keywordsCount / 10,
  ...over,
});

const input = (over: Record<string, unknown> = {}) => ({
  keywords: ["wärmepumpe kosten", "Wärmepumpe Preis", "wärmepumpe kosten"],
  locationCode: DE,
  languageCode: "de",
  ...over,
});

async function setup(rootUrl = "https://example.com") {
  await db.insert(dataforseoLocations).values({
    locationCode: DE,
    locationName: "Germany",
    countryIsoCode: "DE",
    locationType: "Country",
    defaultLanguageCode: "de",
    labsLanguageCodes: ["de", "en"],
  });
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id, rootUrl });
  return { owner, project };
}

async function makeAdmin() {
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

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  fake = newFake();
  fake.competitors = [
    competitor("small.de", 1),
    competitor("rivale.de", 5),
    competitor("example.com", 3),
    competitor("www.tracked.de", 2),
    competitor("declined.de", 2),
    competitor("wikipedia.org", 9),
    competitor("blocked-by-me.de", 4),
    competitor("shop.blocked-by-me.de", 4),
  ];
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(fakeTransport(fake));
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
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

const calls = () => fake.sent.filter((c) => c.path === SERP_COMPETITORS_PATH);

describeIntegration("competitor discovery", () => {
  it("sends one request with the normalised, de-duplicated keywords and sorts by shared keywords", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const result = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input(),
      );

      expect(calls()).toHaveLength(1);
      expect(calls()[0]!.body).toMatchObject({
        keywords: ["wärmepumpe kosten", "wärmepumpe preis"],
        location_code: DE,
        language_code: "de",
        item_types: ["local_pack", "organic"],
        limit: 100,
      });
      expect(result.keywordsUsed).toEqual([
        "wärmepumpe kosten",
        "wärmepumpe preis",
      ]);
      // wikipedia.org is a known platform: hidden by the block list
      expect(result.domains.map((d) => d.domain)).toEqual([
        "rivale.de",
        "blocked-by-me.de",
        "shop.blocked-by-me.de",
        "example.com",
        "declined.de",
        "tracked.de",
        "small.de",
      ]);
      expect(result.hiddenByBlocklist).toBe(1);
      expect(result.costUsd).toBeCloseTo(0.012 + 0.00012 * 8, 8);
      expect(result.cached).toBe(false);
      expect(result.searchCuid).toEqual(expect.any(String));
    });
  });

  it("marks own, tracked, declined and new domains, punycode-aware", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("https://www.example.com");
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "tracked.de",
      });
      await makeTrackedCompetitorDecline({
        projectId: project.id,
        domain: "DECLINED.de",
      });
      const result = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input(),
      );
      const status = Object.fromEntries(
        result.domains.map((d) => [d.domain, d.status]),
      );
      expect(status).toMatchObject({
        "example.com": "own",
        "tracked.de": "tracked",
        "declined.de": "declined",
        "rivale.de": "new",
      });
    });
  });

  it("compares umlaut domains with their punycode form", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("https://bücher.de");
      fake.competitors = [
        competitor("xn--bcher-kva.de", 3),
        competitor("a.de", 1),
      ];
      const result = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input({ excludeDomains: ["A.DE"] }),
      );
      expect(result.domains.map((d) => [d.domain, d.status])).toEqual([
        ["xn--bcher-kva.de", "own"],
      ]);
      expect(result.hiddenByExclusion).toBe(1);
    });
  });

  it("changes the block list and the exclusions without a second paid call", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await discovery.runCompetitorDiscovery(owner.id, project.cuid, input());
      const showAll = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input({ useBlocklist: false }),
      );
      const excluded = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input({ excludeDomains: ["blocked-by-me.de"] }),
      );
      expect(calls()).toHaveLength(1);
      expect(showAll.domains.map((d) => d.domain)).toContain("wikipedia.org");
      expect(showAll.cached).toBe(true);
      expect(showAll.costUsd).toBe(0);
      // an excluded domain hides the domains below it too
      expect(excluded.domains.map((d) => d.domain)).not.toContain(
        "shop.blocked-by-me.de",
      );
      expect(excluded.hiddenByExclusion).toBe(2);
    });
  });

  it("keeps a tracked or declined domain visible although the block list names it", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      await makeTrackedCompetitor({
        projectId: project.id,
        domain: "wikipedia.org",
      });
      const result = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input(),
      );
      expect(
        result.domains.find((d) => d.domain === "wikipedia.org"),
      ).toMatchObject({
        status: "tracked",
      });
      expect(result.hiddenByBlocklist).toBe(0);
    });
  });

  describe("checks before any paid call", () => {
    const refused = async (
      body: Record<string, unknown>,
      code: string,
      status = 400,
    ) => {
      const { owner, project } = await setup();
      await expect(
        discovery.runCompetitorDiscovery(owner.id, project.cuid, input(body)),
      ).rejects.toMatchObject({ statusCode: status, data: { code } });
      expect(fake.sent).toHaveLength(0);
    };

    it("0 keywords", async () => {
      await withCleanDb(() => refused({ keywords: [] }, "invalid_keywords"));
    });
    it("101 keywords", async () => {
      await withCleanDb(() =>
        refused(
          { keywords: Array.from({ length: 101 }, (_, i) => `keyword ${i}`) },
          "too_many_keywords",
        ),
      );
    });
    it("a keyword of 201 characters", async () => {
      await withCleanDb(() =>
        refused({ keywords: ["a".repeat(201)] }, "keyword_too_long"),
      );
    });
    it("control characters", async () => {
      await withCleanDb(() =>
        refused({ keywords: ["a\u0000b"] }, "invalid_keyword"),
      );
    });
    it("51 excluded domains", async () => {
      await withCleanDb(() =>
        refused(
          {
            excludeDomains: Array.from({ length: 51 }, (_, i) => `site${i}.de`),
          },
          "too_many_excluded_domains",
        ),
      );
    });
    it("an unknown result type", async () => {
      await withCleanDb(() =>
        refused({ resultTypes: ["images"] }, "invalid_result_types"),
      );
    });
    it("a market the provider does not cover: 422", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await db.insert(dataforseoLocations).values({
          locationCode: 2000,
          locationName: "Nowhere",
          countryIsoCode: "XX",
          locationType: "Country",
          defaultLanguageCode: "xx",
          labsLanguageCodes: ["en"],
        });
        await expect(
          discovery.runCompetitorDiscovery(
            owner.id,
            project.cuid,
            input({ locationCode: 2000, languageCode: "xx" }),
          ),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "market_not_covered" },
        });
        expect(fake.sent).toHaveLength(0);
      });
    });
    it("a project that is not the user's: 404 on every service", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        for (const run of [
          () =>
            discovery.runCompetitorDiscovery(
              stranger.id,
              project.cuid,
              input(),
            ),
          () =>
            discovery.estimateCompetitorDiscovery(
              stranger.id,
              project.cuid,
              input(),
            ),
          () =>
            discovery.openCompetitorDiscovery(stranger.id, project.cuid, "x"),
          () =>
            discovery.addDiscoveredCompetitors(stranger.id, project.cuid, [
              "a.de",
            ]),
          () =>
            exporter.exportCompetitorDiscovery(stranger.id, project.cuid, {
              searchCuid: "x",
              format: "csv",
              locale: "en",
            }),
        ]) {
          await expect(run()).rejects.toMatchObject({ statusCode: 404 });
        }
        expect(fake.sent).toHaveLength(0);
      });
    });
  });

  describe("money", () => {
    it("estimates without a call, 0 once the answer is cached", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const before = await discovery.estimateCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(before).toMatchObject({
          units: 1,
          cached: false,
          amountsVisible: true,
        });
        expect(before.maxUsd).toBeCloseTo(0.012 + 0.00012 * 100, 8);
        expect(fake.sent).toHaveLength(0);

        await discovery.runCompetitorDiscovery(owner.id, project.cuid, input());
        const after = await discovery.estimateCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(after).toMatchObject({ units: 0, cached: true, maxUsd: 0 });
      });
    });

    it("refuses with 422 cost_above_max and sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          discovery.runCompetitorDiscovery(owner.id, project.cuid, input(), {
            maxCostUsd: 0.001,
          }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        expect(fake.sent).toHaveLength(0);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      });
    });

    it("refuses with 402 spend_limit_reached, leaks no instance figures and sends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await makeAdmin();
        await setProjectSpendLimit("admin-1", project.cuid, 0.001);
        const error = (await discovery
          .runCompetitorDiscovery(owner.id, project.cuid, input())
          .catch((e: unknown) => e)) as {
          statusCode: number;
          data: Record<string, unknown>;
        };
        expect(error.statusCode).toBe(402);
        expect(error.data).toEqual({
          code: "spend_limit_reached",
          scope: expect.any(String),
        });
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("shows no amount while owners may not see amounts, and the ceiling error names none", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await makeAdmin();
        await updateInstanceSettings("admin-1", {
          "spend.ownersSeeAmounts": false,
        });

        const estimate = await discovery.estimateCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(estimate).toMatchObject({
          expectedUsd: null,
          maxUsd: null,
          amountsVisible: false,
        });
        await expect(
          discovery.runCompetitorDiscovery(owner.id, project.cuid, input(), {
            maxCostUsd: 0.001,
          }),
        ).rejects.toMatchObject({
          statusCode: 422,
          data: { code: "cost_above_max" },
        });
        const error = (await discovery
          .runCompetitorDiscovery(owner.id, project.cuid, input(), {
            maxCostUsd: 0.001,
          })
          .catch((e: unknown) => e)) as { data: Record<string, unknown> };
        expect(JSON.stringify(error.data)).not.toMatch(/\d+\.\d+/);

        const result = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(result.costUsd).toBeNull();
        expect(result.amountsVisible).toBe(false);
      });
    });

    it("records a billed failure with its cost, and the ledger agrees", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.failWhen = () => ({ statusCode: 50000, cost: 0.012 });
        await expect(
          discovery.runCompetitorDiscovery(owner.id, project.cuid, input()),
        ).rejects.toMatchObject({ code: expect.any(String) });
        const entries = await db.select().from(providerCostEntries);
        const ledger = entries.reduce((sum, e) => sum + e.costUsd, 0);
        expect(ledger).toBeCloseTo(0.012, 8);
        const searches = await db.select().from(researchSearches);
        expect(searches).toHaveLength(1);
        expect(searches[0]!.costUsd).toBeCloseTo(ledger, 8);
      });
    });

    it("pays once for identical starts at the same time", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const results = await Promise.all([
          discovery.runCompetitorDiscovery(owner.id, project.cuid, input()),
          discovery.runCompetitorDiscovery(owner.id, project.cuid, input()),
        ]);
        expect(calls()).toHaveLength(1);
        expect(results.filter((r) => !r.cached)).toHaveLength(1);
        const entries = await db.select().from(providerCostEntries);
        expect(entries.filter((e) => !e.cached)).toHaveLength(1);
      });
    });
  });

  it("names a held-back retry in the estimate after a timeout, and only then", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup();
      const keys = async () =>
        (
          await discovery.estimateCompetitorDiscovery(
            owner.id,
            project.cuid,
            input(),
          )
        ).assumptions.map((a) => a.key);
      expect(await keys()).not.toContain("retryBlocked");
      setDataForSeoTransport(async () => {
        throw new DataForSeoTransportError("timeout", "slow", null);
      });
      await expect(
        discovery.runCompetitorDiscovery(owner.id, project.cuid, input()),
      ).rejects.toMatchObject({ code: expect.stringMatching(/^provider_/) });
      expect(await keys()).toContain("retryBlocked");
    });
  });

  describe("history, reopen and export", () => {
    it("records a search with the parameters, keeps one per identity and reopens it for free", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        const again = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input({ excludeDomains: ["small.de"] }),
        );
        // exclusions are not part of the identity: one history entry
        expect(again.searchCuid).toBe(first.searchCuid);
        expect(await db.select().from(researchSearches)).toHaveLength(1);

        const entriesBefore = await db.select().from(providerCostEntries);
        const opened = await discovery.openCompetitorDiscovery(
          owner.id,
          project.cuid,
          first.searchCuid!,
        );
        expect(opened.expired).toBe(false);
        if (!opened.expired) {
          expect(opened.result.cached).toBe(true);
          expect(opened.result.costUsd).toBe(0);
          expect(opened.result.domains.map((d) => d.domain)).not.toContain(
            "small.de",
          );
        }
        expect(calls()).toHaveLength(1);
        expect(await db.select().from(providerCostEntries)).toHaveLength(
          entriesBefore.length,
        );
      });
    });

    it("answers expired with the price when the cache is gone, and pays nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        const redis = getRedis();
        const keys = await redis.keys("provider:*");
        if (keys.length > 0) await redis.del(...keys);
        await db.delete(providerResponseCache);
        const opened = await discovery.openCompetitorDiscovery(
          owner.id,
          project.cuid,
          first.searchCuid!,
        );
        expect(opened.expired).toBe(true);
        if (opened.expired) expect(opened.estimate.units).toBe(1);
        expect(calls()).toHaveLength(1);
      });
    });

    it("exports the cached answer with the filter, never paying", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const first = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        process.env.DATAFORSEO_LOGIN = "";
        const file = await exporter.exportCompetitorDiscovery(
          owner.id,
          project.cuid,
          {
            searchCuid: first.searchCuid!,
            format: "csv",
            locale: "en",
            domains: ["rivale.de"],
          },
        );
        expect(file.rows).toBe(1);
        expect(file.body).toContain("rivale.de");
        expect(file.body).not.toContain("small.de");
        expect(calls()).toHaveLength(1);
      });
    });
  });

  describe("merging and marks", () => {
    it("merges a.de and www.a.de exactly from the positions per keyword", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.competitors = [
          competitor("a.de", 2, {
            etv: 100,
            visibility: 0.1,
            keywords_positions: {
              "wärmepumpe kosten": [8],
              "wärmepumpe preis": [3],
            },
          }),
          competitor("www.a.de", 2, {
            etv: 50,
            visibility: 0.05,
            keywords_positions: {
              "wärmepumpe kosten": [2],
              "wärmepumpe test": [10],
            },
          }),
        ];
        const result = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(result.domains).toHaveLength(1);
        expect(result.domains[0]).toMatchObject({
          domain: "a.de",
          sharedKeywords: 3,
          estimatedTraffic: 150,
          // best position per keyword: (2 + 3 + 10) / 3
          avgPosition: 5,
        });
        expect(result.domains[0]!.providerVisibility).toBeCloseTo(0.15, 8);
        expect(result.providerTotal).toBe(2);
      });
    });

    it("never shows more than the full visibility after the merge", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.competitors = [
          competitor("a.de", 1, {
            visibility: 0.7,
            keywords_positions: { "wärmepumpe kosten": [1] },
          }),
          competitor("www.a.de", 1, {
            visibility: 0.6,
            keywords_positions: { "wärmepumpe kosten": [2] },
          }),
        ];
        const result = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(result.domains[0]!.providerVisibility).toBe(1);
      });
    });

    it("keeps the larger row, not a guess, when the positions are missing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.competitors = [competitor("a.de", 2), competitor("www.a.de", 5)];
        const result = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(result.domains).toHaveLength(1);
        expect(result.domains[0]!.sharedKeywords).toBe(5);
      });
    });

    it("keeps a subdomain of a tracked competitor as its own row and names the parent", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "rivale.de",
        });
        fake.competitors = [
          competitor("rivale.de", 5),
          competitor("shop.rivale.de", 3),
          competitor("other.de", 2),
        ];
        const result = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        const by = Object.fromEntries(result.domains.map((d) => [d.domain, d]));
        expect(by["rivale.de"]).toMatchObject({
          status: "tracked",
          trackedParent: null,
        });
        expect(by["shop.rivale.de"]).toMatchObject({
          status: "new",
          trackedParent: "rivale.de",
        });
        expect(by["other.de"]).toMatchObject({ trackedParent: null });
      });
    });

    it("marks general sites instead of removing them", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        fake.competitors = [
          competitor("reddit.com", 5),
          competitor("google.de", 4),
          competitor("ebay.co.uk", 3),
          competitor("rivale.de", 2),
        ];
        const result = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        const marks = Object.fromEntries(
          result.domains.map((d) => [d.domain, d.generalSite]),
        );
        expect(marks).toEqual({
          "reddit.com": true,
          "google.de": true,
          "ebay.co.uk": true,
          "rivale.de": false,
        });
      });
    });

    it("is not moved up the history by an export", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        const lastRun = async () =>
          (await db.select().from(researchSearches))[0]!.lastRunAt.getTime();
        const first = await lastRun();
        await new Promise((resolve) => setTimeout(resolve, 15));
        await exporter.exportCompetitorDiscovery(owner.id, project.cuid, {
          searchCuid: run.searchCuid!,
          format: "csv",
          locale: "en",
        });
        expect(await lastRun()).toBe(first);
      });
    });

    it("treats de and DE as one market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input({ languageCode: "DE" }),
        );
        await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input({ languageCode: "de" }),
        );
        expect(calls()).toHaveLength(1);
        expect(calls()[0]!.body.language_code).toBe("de");
      });
    });
  });

  describe("add to the board at the same time", () => {
    it("holds the limit of 100 when two adds start at the same time", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (let i = 0; i < 98; i += 1) {
          await makeTrackedCompetitor({
            projectId: project.id,
            domain: `tracked${i}.de`,
          });
        }
        const [a, b] = await Promise.all([
          discovery.addDiscoveredCompetitors(owner.id, project.cuid, [
            "x1.de",
            "x2.de",
          ]),
          discovery.addDiscoveredCompetitors(owner.id, project.cuid, [
            "y1.de",
            "y2.de",
          ]),
        ]);
        expect(a.added.length + b.added.length).toBe(2);
        const skipped = [...a.skipped, ...b.skipped];
        expect(skipped).toHaveLength(2);
        expect(skipped.every((s) => s.reason === "limit_reached")).toBe(true);
        expect(await db.select().from(trackedCompetitors)).toHaveLength(100);
      });
    });

    it("does not fail the bulk when a domain was added by hand in the meantime", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const results = await Promise.all([
          discovery.addDiscoveredCompetitors(owner.id, project.cuid, [
            "same.de",
          ]),
          discovery.addDiscoveredCompetitors(owner.id, project.cuid, [
            "same.de",
          ]),
        ]);
        expect(results.flatMap((r) => r.added)).toHaveLength(1);
        expect(results.flatMap((r) => r.skipped)).toEqual([
          { domain: "same.de", reason: "already_tracked" },
        ]);
      });
    });
  });

  describe("add to the board", () => {
    it("adds one competitor per domain, skips what cannot be added and says why", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup("https://www.example.com");
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "tracked.de",
        });
        await makeTrackedCompetitorDecline({
          projectId: project.id,
          domain: "declined.de",
        });
        const result = await discovery.addDiscoveredCompetitors(
          owner.id,
          project.cuid,
          [
            "rivale.de",
            "WWW.Example.com",
            "tracked.de",
            "declined.de",
            "not a domain",
            "rivale.de/blog",
          ],
        );
        expect(result.added.map((a) => a.domain)).toEqual(["rivale.de"]);
        expect(result.skipped).toEqual(
          expect.arrayContaining([
            { domain: "example.com", reason: "own" },
            { domain: "tracked.de", reason: "already_tracked" },
            { domain: "declined.de", reason: "declined" },
            { domain: "not a domain", reason: "invalid" },
            { domain: "rivale.de/blog", reason: "invalid" },
          ]),
        );
        const rows = await db.select().from(trackedCompetitors);
        expect(rows.filter((r) => r.domain === "rivale.de")).toHaveLength(1);
        expect(fake.sent).toHaveLength(0);
      });
    });

    it("refuses an empty list and more than 100 domains", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await expect(
          discovery.addDiscoveredCompetitors(owner.id, project.cuid, []),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "invalid_domains" },
        });
        await expect(
          discovery.addDiscoveredCompetitors(
            owner.id,
            project.cuid,
            Array.from({ length: 101 }, (_, i) => `d${i}.de`),
          ),
        ).rejects.toMatchObject({
          statusCode: 400,
          data: { code: "too_many_domains" },
        });
      });
    });
  });

  describe("old results stay viewable", () => {
    const run = async () => {
      const { owner, project } = await setup();
      const first = await discovery.runCompetitorDiscovery(
        owner.id,
        project.cuid,
        input(),
      );
      await ageAnswers();
      return { owner, project, first };
    };
    const reopen = async (
      owner: { id: string },
      projectCuid: string,
      searchCuid: string,
    ) => {
      const opened = await discovery.openCompetitorDiscovery(
        owner.id,
        projectCuid,
        searchCuid,
      );
      if (opened.expired) throw new Error("expected a result");
      return opened.result;
    };

    it("reopens a search after its cache time, stale, with the original date and without a call", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        const [fetchedAt] = await storedFetchTimes();
        expect(first.stale).toBe(false);

        const result = await reopen(owner, project.cuid, first.searchCuid!);

        expect(result).toMatchObject({
          stale: true,
          fetchedAt,
          costUsd: 0,
          cached: true,
        });
        expect(result.domains).toEqual(first.domains);
        expect(calls()).toHaveLength(1);
        const [entry] = await history.listSearches(
          owner.id,
          project.cuid,
          "competitors",
        );
        expect(entry!.viewable).toBe(true);
      });
    });

    it("prices and pays the same search again, then reopens it fresh", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();

        const estimate = await discovery.estimateCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );
        expect(estimate.cached).toBe(false);
        expect(estimate.expectedUsd).toBeGreaterThan(0);
        const again = await discovery.runCompetitorDiscovery(
          owner.id,
          project.cuid,
          input(),
        );

        expect(again).toMatchObject({ cached: false, stale: false });
        expect(calls()).toHaveLength(2);
        expect(
          (await reopen(owner, project.cuid, first.searchCuid!)).stale,
        ).toBe(false);
      });
    });

    it("keeps the old result readable when the refresh fails", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        setDataForSeoTransport(async () => {
          throw new DataForSeoTransportError(
            "connection",
            "offline",
            null,
            "/",
          );
        });

        await expect(
          discovery.runCompetitorDiscovery(owner.id, project.cuid, input()),
        ).rejects.toThrow();

        const result = await reopen(owner, project.cuid, first.searchCuid!);
        expect(result.stale).toBe(true);
        expect(result.domains).toEqual(first.domains);
      });
    });

    it("exports an old result with the date of its data", async () => {
      await withCleanDb(async () => {
        const { owner, project, first } = await run();
        const [fetchedAt] = await storedFetchTimes();

        const file = await exporter.exportCompetitorDiscovery(
          owner.id,
          project.cuid,
          {
            searchCuid: first.searchCuid!,
            format: "csv",
            locale: "en",
          },
        );

        expect(file.rows).toBe(first.domains.length);
        expect(file.fileName).toContain(`-${fetchedAt!.slice(0, 10)}.csv`);
        expect(calls()).toHaveLength(1);
      });
    });
  });
});
