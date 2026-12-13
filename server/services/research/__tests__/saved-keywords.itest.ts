import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  dataforseoLocations,
  keywordMetricsRefreshes,
  keywordTags,
  projectKeywordMetrics,
  providerCostEntries,
  savedKeywords,
  savedKeywordTags,
  projects,
  researchSearchAnswers,
  researchSearches,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DataForSeoTransportError,
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import type { ServiceError } from "#server/services/errors";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { refusingAnswerLinks } from "#server/test/refuse-answer-links";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(async () => undefined),
}));
vi.mock("#server/emails/send", () => ({ sendEmail: mocks.sendEmail }));

const { updateInstanceSettings } =
  await import("#server/services/settings/instance-settings");
const research = await import("../keyword-research");
const saved = await import("../saved-keywords");
const tags = await import("../keyword-tags");
const importer = await import("../saved-keyword-import");
const refresh = await import("../keyword-metrics-refresh");
const exporter = await import("../saved-keywords-export");
const markers = await import("../saved-markers");
const refreshRepo =
  await import("#server/repositories/keyword-metrics-refresh.repo");

type Sent = { path: string; body: Record<string, unknown> };
let sent: Sent[] = [];
/** How many Google Ads search volume requests time out before one answers. */
let adsTimeouts = 0;
/** How many Google Ads search volume requests the provider answers with HTTP 429. */
let adsRateLimits = 0;
/** The amount the provider bills for a failed Google Ads request; null: requests succeed. */
let adsBilledFailure: number | null = null;

function labsItem(keyword: string, position: number) {
  return {
    keyword,
    keyword_info: {
      search_volume: 1000 - position,
      cpc: 0.3,
      competition: 0.4,
      monthly_searches: [{ year: 2026, month: 1, search_volume: 900 }],
    },
    keyword_properties: { keyword_difficulty: 30 },
    search_intent_info: { main_intent: "informational" },
  };
}

function answer(items: unknown[], cost: number) {
  return {
    status_code: 20000,
    cost,
    tasks: [
      {
        id: `task-${sent.length}`,
        status_code: 20000,
        cost,
        result: [{ items_count: items.length, items }],
      },
    ],
  };
}

const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  const body = (
    JSON.parse(request.body ?? "[]") as Record<string, unknown>[]
  )[0]!;
  sent.push({ path, body });
  if (path.endsWith("/keyword_overview/live")) {
    const keywords = body.keywords as string[];
    return {
      status: 200,
      json: answer(
        keywords.map((k, i) => labsItem(k, i)),
        0.012 + 0.00012 * keywords.length,
      ),
    };
  }
  if (
    path.endsWith("/keyword_suggestions/live") ||
    path.endsWith("/keyword_ideas/live")
  ) {
    const keyword = (body.keyword ?? (body.keywords as string[])[0]) as string;
    const items = Array.from({ length: 5 }, (_, i) =>
      labsItem(`${keyword} idea${i}`, i),
    );
    return { status: 200, json: answer(items, 0.03) };
  }
  if (path.endsWith("/search_volume/live")) {
    if (adsTimeouts > 0) {
      adsTimeouts -= 1;
      throw new DataForSeoTransportError("timeout", "slow", null);
    }
    if (adsRateLimits > 0) {
      adsRateLimits -= 1;
      return {
        status: 429,
        json: { status_code: 42900, status_message: "Too many requests" },
      };
    }
    if (adsBilledFailure !== null) {
      return {
        status: 200,
        json: {
          status_code: 20000,
          cost: adsBilledFailure,
          tasks: [
            {
              id: "failed-task",
              status_code: 40501,
              status_message: "Invalid Field: 'keywords'.",
              cost: adsBilledFailure,
              result: null,
            },
          ],
        },
      };
    }
    const keywords = body.keywords as string[];
    const rows = keywords.map((keyword) => ({
      keyword,
      search_volume: 70,
      cpc: 0.9,
      competition: "LOW",
      competition_index: 20,
      monthly_searches: [{ year: 2026, month: 1, search_volume: 70 }],
    }));
    return {
      status: 200,
      json: {
        status_code: 20000,
        cost: 0.09,
        tasks: [
          {
            id: `vol-${sent.length}`,
            status_code: 20000,
            cost: 0.09,
            result: rows,
          },
        ],
      },
    };
  }
  throw new Error(`unexpected path ${path}`);
};

async function clearRedis() {
  const redis = getRedis();
  const keys = [
    ...(await redis.keys("provider:*")),
    // The account-wide request budget of the Google Ads live endpoints.
    ...(await redis.keys("gsc:rate-limit:provider:*")),
  ];
  if (keys.length > 0) await redis.del(...keys);
}

const DE = 2276;
const JENA = 1003846;

async function setup() {
  await db.insert(dataforseoLocations).values([
    {
      locationCode: DE,
      locationName: "Germany",
      countryIsoCode: "DE",
      locationType: "Country",
      defaultLanguageCode: "de",
      labsLanguageCodes: ["de", "en"],
    },
    {
      locationCode: JENA,
      locationName: "Jena,Thuringia,Germany",
      locationCodeParent: DE,
      countryIsoCode: "DE",
      locationType: "City",
      defaultLanguageCode: "de",
    },
  ]);
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  return { owner, project };
}

const items = (keywords: string[], locationCode = DE, languageCode = "de") =>
  keywords.map((keyword) => ({ keyword, locationCode, languageCode }));

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  sent = [];
  adsTimeouts = 0;
  adsRateLimits = 0;
  adsBilledFailure = null;
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
  await clearRedis();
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

const overviewCalls = () =>
  sent.filter((s) => s.path.endsWith("/keyword_overview/live"));

async function rejection(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as ServiceError;
  }
  throw new Error("expected a rejection");
}

describeIntegration("saved keywords", () => {
  describe("save", () => {
    it("saves keywords of a cached research result with their metrics and no new provider call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, {
          seeds: "hochzeit",
          locationCode: DE,
          languageCode: "de",
        });
        const callsBefore = sent.length;

        const result = await saved.saveKeywords(owner.id, project.cuid, {
          from: {
            kind: "research",
            searchCuid: run.search.cuid,
            seed: "hochzeit",
          },
          keywords: ["hochzeit idea0", "hochzeit idea1"],
          tags: ["Wedding"],
        });

        expect(sent).toHaveLength(callsBefore);
        expect(result).toEqual({ created: 2, updated: 0, withoutMetrics: 0 });
        const list = await saved.listSavedKeywords(owner.id, project.cuid);
        expect(list.total).toBe(2);
        expect(list.items.map((i) => i.keyword).sort()).toEqual([
          "hochzeit idea0",
          "hochzeit idea1",
        ]);
        expect(list.items[0]!).toMatchObject({
          source: "research",
          locationCode: DE,
          languageCode: "de",
          difficulty: 30,
          intent: "informational",
          tags: [{ name: "Wedding" }],
        });
        expect(list.items.every((i) => i.volume !== null)).toBe(true);
        expect(list.items.every((i) => i.metricsFetchedAt !== null)).toBe(true);
      });
    });

    it("saves from research while no answer link can be written, and reads without keeping or moving the search", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, {
          seeds: "hochzeit",
          locationCode: DE,
          languageCode: "de",
        });
        await db.delete(researchSearchAnswers);
        const [before] = await db.select().from(researchSearches);

        const result = await refusingAnswerLinks(() =>
          saved.saveKeywords(owner.id, project.cuid, {
            from: {
              kind: "research",
              searchCuid: run.search.cuid,
              seed: "hochzeit",
            },
            keywords: ["hochzeit idea0"],
          }),
        );

        expect(result).toEqual({ created: 1, updated: 0, withoutMetrics: 0 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(1);
        await saved.saveKeywords(owner.id, project.cuid, {
          from: {
            kind: "research",
            searchCuid: run.search.cuid,
            seed: "hochzeit",
          },
          keywords: ["hochzeit idea1"],
        });
        expect(await db.select().from(researchSearchAnswers)).toEqual([]);
        const [after] = await db.select().from(researchSearches);
        expect(after!.lastRunAt).toEqual(before!.lastRunAt);
      });
    });

    it("does not let older research replace newer metrics of the project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const run = await research.runKeywordResearch(owner.id, project.cuid, {
          seeds: "hochzeit",
          locationCode: DE,
          languageCode: "de",
        });
        const from = {
          kind: "research",
          searchCuid: run.search.cuid,
          seed: "hochzeit",
        } as const;
        await saved.saveKeywords(owner.id, project.cuid, {
          from,
          keywords: ["hochzeit idea0"],
        });
        // The project has newer numbers than the cached research result.
        const newer = new Date(Date.now() + 3600_000);
        await db
          .update(projectKeywordMetrics)
          .set({ volume: 4242, fetchedAt: newer })
          .where(eq(projectKeywordMetrics.projectId, project.id));

        await saved.saveKeywords(owner.id, project.cuid, {
          from,
          keywords: ["hochzeit idea0"],
        });

        const [row] = await db.select().from(projectKeywordMetrics);
        expect(row).toMatchObject({ volume: 4242 });
        expect(row!.fetchedAt.getTime()).toBe(newer.getTime());
      });
    });

    it("saves the keyword of a city search without metrics while its local volumes are missing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        adsTimeouts = 1;
        const run = await research.runKeywordResearch(owner.id, project.cuid, {
          seeds: "hochzeit",
          locationCode: JENA,
          languageCode: "de",
        });
        expect(run.localVolumeError).toBeTruthy();

        const result = await saved.saveKeywords(owner.id, project.cuid, {
          from: {
            kind: "research",
            searchCuid: run.search.cuid,
            seed: "hochzeit",
          },
          keywords: ["hochzeit idea0"],
        });

        expect(result).toEqual({ created: 1, updated: 0, withoutMetrics: 1 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(0);
        const list = await saved.listSavedKeywords(owner.id, project.cuid);
        expect(list.items).toHaveLength(1);
        expect(list.items[0]).toMatchObject({
          keyword: "hochzeit idea0",
          volume: null,
        });
      });
    });

    it("marks saved keywords of a result as saved (isSaved)", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["Hotel Jena"]),
        });
        const set = await markers.listSavedKeywordSet(project.id, DE, "de", [
          "hotel jena",
          "hotel berlin",
        ]);
        expect([...set]).toEqual(["hotel jena"]);
        // Another market does not count.
        expect(
          await markers.listSavedKeywordSet(project.id, JENA, "de", [
            "hotel jena",
          ]),
        ).toEqual(new Set());
      });
    });

    it("merges an existing keyword and its tags instead of duplicating, and keeps a second market apart", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["Hotel Jena"]),
          tags: ["a"],
        });
        const again = await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["hotel  jena"]),
          tags: ["b"],
        });
        expect(again).toMatchObject({ created: 0, updated: 1 });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["Hotel Jena"], JENA),
        });

        const list = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
        });
        expect(list.total).toBe(2);
        const national = list.items.find((i) => i.locationCode === DE)!;
        expect(national.tags.map((t) => t.name).sort()).toEqual(["a", "b"]);
        expect(list.items.find((i) => i.locationCode === JENA)!.tags).toEqual(
          [],
        );
        // A manual save has no metrics.
        expect(national.metricsFetchedAt).toBeNull();
      });
    });

    it("refuses a save above the limit with the remaining capacity and saves nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings(owner.id, {
          "research.maxSavedKeywordsPerProject": 20,
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(Array.from({ length: 10 }, (_, i) => `first ${i}`)),
        });

        const error = await rejection(
          saved.saveKeywords(owner.id, project.cuid, {
            items: items(Array.from({ length: 15 }, (_, i) => `second ${i}`)),
          }),
        );
        expect(error.statusCode).toBe(422);
        expect(error.data).toMatchObject({
          code: "over_limit",
          remaining: 10,
          limit: 20,
        });
        expect(
          (await saved.listSavedKeywords(owner.id, project.cuid)).total,
        ).toBe(10);

        // Existing keywords cost no capacity.
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items([
            ...Array.from({ length: 10 }, (_, i) => `first ${i}`),
            ...Array.from({ length: 10 }, (_, i) => `third ${i}`),
          ]),
        });
        expect(
          (await saved.listSavedKeywords(owner.id, project.cuid)).total,
        ).toBe(20);
      });
    });

    it("refuses more than 2,000 keywords and an unknown market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const many = await rejection(
          saved.saveKeywords(owner.id, project.cuid, {
            items: items(Array.from({ length: 2001 }, (_, i) => `kw ${i}`)),
          }),
        );
        expect(many.statusCode).toBe(400);
        const market = await rejection(
          saved.saveKeywords(owner.id, project.cuid, {
            items: items(["x"], 999999),
          }),
        );
        expect(market.statusCode).toBe(400);
      });
    });

    it("answers 404 for a project of another user", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        for (const call of [
          () =>
            saved.saveKeywords(stranger.id, project.cuid, {
              items: items(["x"]),
            }),
          () => saved.listSavedKeywords(stranger.id, project.cuid),
          () => tags.listTags(stranger.id, project.cuid),
          () =>
            importer.previewImport(stranger.id, project.cuid, { text: "x" }),
          () =>
            refresh.startMetricsRefresh(stranger.id, project.cuid, {
              target: "saved",
              scope: "all",
            }),
        ]) {
          expect((await rejection(call())).statusCode).toBe(404);
        }
      });
    });
  });

  describe("list", () => {
    it("filters, sorts with empty values last, and pages on the server", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items([
            "alpha shoes",
            "beta shoes",
            "gamma boots",
            "delta hat",
          ]),
          tags: ["shop"],
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["alpha shoes", "Hotel Jena"], JENA),
        });
        await db.insert(projectKeywordMetrics).values(
          [
            ["alpha shoes", 500],
            ["beta shoes", 50],
            ["gamma boots", 5000],
          ].map(([k, v]) => ({
            projectId: project.id,
            normalizedKeyword: k as string,
            locationCode: DE,
            languageCode: "de",
            volume: v as number,
            fetchedAt: new Date(),
          })),
        );

        const byVolume = await saved.listSavedKeywords(owner.id, project.cuid, {
          location: [DE],
          sort: "volume",
        });
        expect(byVolume.items.map((i) => i.keyword)).toEqual([
          "gamma boots",
          "alpha shoes",
          "beta shoes",
          "delta hat",
        ]);
        const ascending = await saved.listSavedKeywords(
          owner.id,
          project.cuid,
          {
            location: [DE],
            sort: "volume",
            dir: "asc",
          },
        );
        expect(ascending.items.at(-1)!.keyword).toBe("delta hat");

        const filtered = await saved.listSavedKeywords(owner.id, project.cuid, {
          include: ["shoes"],
          exclude: ["beta"],
          volumeMin: 100,
        });
        expect(filtered.items.map((i) => i.keyword)).toEqual(["alpha shoes"]);

        const tagged = await tags.listTags(owner.id, project.cuid);
        const byTag = await saved.listSavedKeywords(owner.id, project.cuid, {
          tag: [tagged[0]!.id],
        });
        expect(byTag.total).toBe(4);
        expect(tagged[0]).toMatchObject({
          name: "shop",
          savedCount: 4,
          trackedCount: 0,
        });

        const page = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
          pageSize: 50,
        });
        expect(page).toMatchObject({
          total: 6,
          count: 6,
          limit: 25000,
          pageSize: 50,
        });
        const secondPage = await saved.listSavedKeywords(
          owner.id,
          project.cuid,
          {
            sort: "keyword",
            pageSize: 50,
            page: 2,
          },
        );
        expect(secondPage.items).toEqual([]);
      });
    });

    it("lists keywords without a tag, their count and the markets of the list", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["tagged"]),
          tags: ["a"],
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["bare national"]),
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["bare local"], JENA),
        });

        const all = await saved.listSavedKeywords(owner.id, project.cuid);
        expect(all.count).toBe(3);
        expect(all.untagged).toBe(2);
        expect(all.locations).toEqual([DE, JENA].sort((a, b) => a - b));

        const bare = await saved.listSavedKeywords(owner.id, project.cuid, {
          untagged: true,
          sort: "keyword",
        });
        expect(bare.items.map((item) => item.keyword)).toEqual([
          "bare local",
          "bare national",
        ]);
        expect(bare.total).toBe(2);
      });
    });

    it("flags a keyword that a tracking uses in the same market", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const unit = await makeSerpKeyword({
          keyword: "tracked one",
          normalizedKeyword: "tracked one",
          locationCode: DE,
          languageCode: "de",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "tracked one",
          normalizedKeyword: "tracked one",
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["tracked one", "other"]),
        });
        const list = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
        });
        expect(list.items.map((i) => [i.keyword, i.isTracked])).toEqual([
          ["other", false],
          ["tracked one", true],
        ]);
      });
    });
  });

  describe("tags and bulk actions", () => {
    it("creates, renames and refuses duplicate tag names", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const tag = await tags.createTag(owner.id, project.cuid, {
          name: "Brand",
        });
        expect(tag.color).toBeGreaterThanOrEqual(1);
        const duplicate = await rejection(
          tags.createTag(owner.id, project.cuid, { name: "brand" }),
        );
        expect(duplicate).toMatchObject({
          statusCode: 409,
          data: { code: "tag_exists" },
        });
        const renamed = await tags.updateTag(owner.id, project.cuid, tag.id, {
          name: "Brands",
        });
        expect(renamed.name).toBe("Brands");
      });
    });

    it("refuses to delete a tag in use unless forced, and a force removes it from the keywords", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a", "b"]),
          tags: ["x"],
        });
        const [tag] = await tags.listTags(owner.id, project.cuid);

        const refused = await rejection(
          tags.deleteTag(owner.id, project.cuid, tag!.id),
        );
        expect(refused).toMatchObject({
          statusCode: 409,
          data: { code: "tag_in_use", savedCount: 2, trackedCount: 0 },
        });
        expect(await db.select().from(savedKeywordTags)).toHaveLength(2);

        const done = await tags.deleteTag(owner.id, project.cuid, tag!.id, {
          force: true,
        });
        expect(done.removedFrom.saved).toBe(2);
        expect(await db.select().from(savedKeywordTags)).toHaveLength(0);
        expect(await db.select().from(keywordTags)).toHaveLength(0);
        expect(
          (await saved.listSavedKeywords(owner.id, project.cuid)).total,
        ).toBe(2);
      });
    });

    it("does not touch the tags of another project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const other = await makeProject({ userId: owner.id });
        await saved.saveKeywords(owner.id, other.cuid, {
          items: items(["z"]),
          tags: ["theirs"],
        });
        const [foreign] = await tags.listTags(owner.id, other.cuid);

        expect(
          (await rejection(tags.deleteTag(owner.id, project.cuid, foreign!.id)))
            .statusCode,
        ).toBe(404);
        expect(
          (
            await rejection(
              saved.saveKeywords(owner.id, project.cuid, {
                items: items(["y"]),
                tags: [foreign!.id],
              }),
            )
          ).statusCode,
        ).toBe(400);
      });
    });

    it("adds and removes tags in bulk, ignores foreign ids, and refuses 2,001 ids", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const other = await makeProject({ userId: owner.id });
        await saved.saveKeywords(owner.id, other.cuid, {
          items: items(["foreign"]),
        });
        const [foreign] = await db
          .select({ id: savedKeywords.id })
          .from(savedKeywords)
          .where(eq(savedKeywords.projectId, other.id));

        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a", "b", "c"]),
          tags: ["old"],
        });
        const own = await db
          .select({ id: savedKeywords.id })
          .from(savedKeywords)
          .where(eq(savedKeywords.projectId, project.id));

        const result = await saved.bulkTags(owner.id, project.cuid, {
          ids: [...own.map((r) => r.id), foreign!.id],
          add: ["new"],
          remove: ["old"],
        });
        expect(result.affected).toBe(3);
        const list = await saved.listSavedKeywords(owner.id, project.cuid);
        expect(
          list.items.every((i) => i.tags.map((t) => t.name).join() === "new"),
        ).toBe(true);
        expect(
          await db
            .select()
            .from(savedKeywordTags)
            .where(eq(savedKeywordTags.savedKeywordId, foreign!.id)),
        ).toHaveLength(0);

        const tooMany = await rejection(
          saved.bulkTags(owner.id, project.cuid, {
            ids: Array.from({ length: 2001 }, (_, i) => i + 1),
          }),
        );
        expect(tooMany.statusCode).toBe(400);
      });
    });

    it("deletes in bulk with the kept metrics, except those a tracking still uses", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const unit = await makeSerpKeyword({
          keyword: "kept by tracking",
          normalizedKeyword: "kept by tracking",
          locationCode: DE,
          languageCode: "de",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "kept by tracking",
          normalizedKeyword: "kept by tracking",
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["kept by tracking", "gone"]),
        });
        await db.insert(projectKeywordMetrics).values(
          ["kept by tracking", "gone"].map((k) => ({
            projectId: project.id,
            normalizedKeyword: k,
            locationCode: DE,
            languageCode: "de",
            volume: 10,
            fetchedAt: new Date(),
          })),
        );
        const ids = (
          await db.select({ id: savedKeywords.id }).from(savedKeywords)
        ).map((r) => r.id);

        const result = await saved.bulkDelete(owner.id, project.cuid, { ids });
        expect(result.affected).toBe(2);
        expect(
          (await saved.listSavedKeywords(owner.id, project.cuid)).total,
        ).toBe(0);
        const left = await db.select().from(projectKeywordMetrics);
        expect(left.map((r) => r.normalizedKeyword)).toEqual([
          "kept by tracking",
        ]);
        // The tracking itself stays.
        const again = await saved.bulkDelete(owner.id, project.cuid, { ids });
        expect(again.affected).toBe(0);

        const tooMany = await rejection(
          saved.bulkDelete(owner.id, project.cuid, {
            ids: Array.from({ length: 2001 }, (_, i) => i + 1),
          }),
        );
        expect(tooMany.statusCode).toBe(400);
      });
    });
  });

  describe("import", () => {
    it("previews counts without writing or calling the provider, then imports", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["already here"]),
        });

        const text = [
          "Keyword",
          "new one",
          "New  One",
          "already here",
          "",
          "new two",
        ].join("\n");
        const preview = await importer.previewImport(owner.id, project.cuid, {
          text,
          tag: "imported",
        });
        expect(sent).toHaveLength(0);
        expect(preview.headerSkipped).toBe(true);
        expect(preview.counts).toEqual({
          new: 2,
          existing: 1,
          duplicate: 1,
          invalid: 1,
          over_limit: 0,
        });
        expect(preview.tag).toEqual({
          id: null,
          name: "imported",
          willBeCreated: true,
        });
        expect(preview.estimate.keywords).toBe(2);
        expect(preview.estimate.maxUsd).toBeGreaterThan(0);
        expect(
          (await saved.listSavedKeywords(owner.id, project.cuid)).total,
        ).toBe(1);

        const result = await importer.importKeywords(owner.id, project.cuid, {
          text,
          tag: "imported",
        });
        expect(result.counts).toEqual(preview.counts);
        expect(result.refresh).toBeNull();
        const list = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
        });
        expect(
          list.items.map((i) => [
            i.keyword,
            i.source,
            i.tags.map((t) => t.name),
          ]),
        ).toEqual([
          ["already here", "manual", ["imported"]],
          ["new one", "import", ["imported"]],
          ["new two", "import", ["imported"]],
        ]);
      });
    });

    it("refuses 2,001 rows and more than 1 MiB", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const rows = Array.from({ length: 2001 }, (_, i) => `kw ${i}`).join(
          "\n",
        );
        expect(
          (
            await rejection(
              importer.importKeywords(owner.id, project.cuid, { text: rows }),
            )
          ).data,
        ).toMatchObject({ code: "too_many_rows" });
        expect(
          (
            await rejection(
              importer.previewImport(owner.id, project.cuid, {
                text: "a".repeat(1024 * 1024 + 1),
              }),
            )
          ).data,
        ).toMatchObject({ code: "import_too_large" });
      });
    });

    it("marks rows over the limit and imports the rest", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings(owner.id, {
          "research.maxSavedKeywordsPerProject": 2,
        });
        const result = await importer.importKeywords(owner.id, project.cuid, {
          text: "one\ntwo\nthree",
          format: "csv",
        });
        expect(result.counts).toMatchObject({ new: 2, over_limit: 1 });
        expect(result.rows).toEqual([
          {
            row: 3,
            keyword: "three",
            status: "over_limit",
            reason: "over_limit",
          },
        ]);
      });
    });

    it("writes nothing when the ceiling is below the estimate", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const error = await rejection(
          importer.importKeywords(owner.id, project.cuid, {
            text: "one\ntwo",
            fetchMetrics: true,
            maxCostUsd: 0.0001,
          }),
        );
        expect(error.data).toMatchObject({ code: "cost_above_max" });
        expect(
          (await saved.listSavedKeywords(owner.id, project.cuid)).total,
        ).toBe(0);
        expect(sent).toHaveLength(0);
      });
    });

    it("starts a refresh of the imported rows when asked", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const result = await importer.importKeywords(owner.id, project.cuid, {
          text: "one\ntwo",
          fetchMetrics: true,
        });
        expect(result.refresh).not.toBeNull();
        const [run] = await db.select().from(keywordMetricsRefreshes);
        expect(run).toMatchObject({
          status: "queued",
          total: 2,
          target: "saved",
        });
        expect(sent).toHaveLength(0);
      });
    });
  });

  describe("metric refresh", () => {
    async function saveMany(
      owner: { id: string },
      project: { cuid: string },
      count: number,
    ) {
      for (let from = 0; from < count; from += 1000) {
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(
            Array.from(
              { length: Math.min(1000, count - from) },
              (_, i) => `kw ${from + i}`,
            ),
          ),
        });
      }
    }
    it("does not count figures kept from a table as fetched metrics", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 3);
        const [row] = await db.select({ id: projects.id }).from(projects);
        const kept = {
          projectId: row!.id,
          locationCode: DE,
          languageCode: "de",
          fetchedAt: new Date(),
        };
        await db.insert(projectKeywordMetrics).values([
          // From a domain or gap table: no competition, intent or trend.
          { ...kept, normalizedKeyword: "kw 0", volume: 90, difficulty: 20 },
          // Fetched: has what a fetch brings.
          { ...kept, normalizedKeyword: "kw 1", volume: 90, competition: 0.4 },
          // Fetched, and the provider knew nothing: not asked again today.
          { ...kept, normalizedKeyword: "kw 2" },
        ]);

        expect(
          await refresh.estimateMetricsRefresh(owner.id, project.cuid, {
            target: "saved",
            scope: "all",
          }),
        ).toMatchObject({ keywords: 1, skippedFresh: 2 });
      });
    });

    it("estimates and refreshes 1,500 keywords in three overview calls, then skips the fresh ones", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 1500);

        const estimate = await refresh.estimateMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "all",
          },
        );
        expect(sent).toHaveLength(0);
        expect(estimate).toMatchObject({
          keywords: 1500,
          batches: 3,
          skippedFresh: 0,
        });
        expect(estimate.expectedUsd).toBeCloseTo(3 * 0.012 + 0.00012 * 1500, 6);

        const started = await refresh.startMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "all",
            maxCostUsd: estimate.maxUsd,
          },
        );
        expect(started.started).toBe(true);
        expect(sent).toHaveLength(0);
        const [row] = await db.select().from(keywordMetricsRefreshes);

        const finished = await refresh.runKeywordMetricsRefresh(row!.id);
        expect(finished).toMatchObject({
          status: "completed",
          total: 1500,
          done: 1500,
          failed: 0,
        });
        expect(
          overviewCalls().map((s) => (s.body.keywords as string[]).length),
        ).toEqual([700, 700, 100]);
        const entries = await db.select().from(providerCostEntries);
        expect(
          entries.filter((e) => e.feature === "keyword_metrics"),
        ).toHaveLength(3);
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(
          1500,
        );

        const list = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
        });
        expect(
          list.items.every(
            (i) => i.volume !== null && i.metricsFetchedAt !== null,
          ),
        ).toBe(true);

        const second = await refresh.startMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "all",
          },
        );
        expect(second).toMatchObject({
          started: false,
          run: null,
          skippedFresh: 1500,
        });
        expect(overviewCalls()).toHaveLength(3);
      });
    });

    it("refreshes a selection only, and a city market through Google Ads for the local volume", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a", "b"]),
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["local"], JENA),
        });
        const rows = await db.select().from(savedKeywords);
        const local = rows.find((r) => r.locationCode === JENA)!;

        const started = await refresh.startMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "selection",
            ids: [local.id],
          },
        );
        expect(started.run!.total).toBe(1);
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run!.id);

        // Difficulty and intent from the national overview, volume from the local Ads call.
        expect(sent.map((s) => s.path.split("/").at(-2)).sort()).toEqual([
          "keyword_overview",
          "search_volume",
        ]);
        expect(
          sent.find((s) => s.path.endsWith("/keyword_overview/live"))!.body
            .location_code,
        ).toBe(DE);
        expect(
          sent.find((s) => s.path.endsWith("/search_volume/live"))!.body
            .location_code,
        ).toBe(JENA);
        const [metric] = await db.select().from(projectKeywordMetrics);
        expect(metric).toMatchObject({
          normalizedKeyword: "local",
          locationCode: JENA,
          volume: 70,
          difficulty: 30,
        });
      });
    });

    it("refreshes tracked keywords too", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const unit = await makeSerpKeyword({
          keyword: "tracked one",
          normalizedKeyword: "tracked one",
          locationCode: DE,
          languageCode: "de",
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: "tracked one",
          normalizedKeyword: "tracked one",
        });
        const started = await refresh.startMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "tracked",
            scope: "all",
          },
        );
        expect(started.run).toMatchObject({ target: "tracked", total: 1 });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run!.id);
        expect(
          (await db.select().from(projectKeywordMetrics))[0],
        ).toMatchObject({
          normalizedKeyword: "tracked one",
          volume: 1000,
        });
      });
    });

    it("allows one open refresh per project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 3);
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const second = await rejection(
          refresh.startMetricsRefresh(owner.id, project.cuid, {
            target: "saved",
            scope: "all",
          }),
        );
        expect(second).toMatchObject({
          statusCode: 409,
          data: { code: "refresh_open" },
        });
        const current = await refresh.getMetricsRefresh(owner.id, project.cuid);
        expect(current).toMatchObject({ status: "queued", total: 3 });
      });
    });

    it("closes a run that no job has touched for 30 minutes, so the project is not blocked", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 3);
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        await db
          .update(keywordMetricsRefreshes)
          .set({ updatedAt: new Date(Date.now() - 31 * 60_000) });
        const again = await refresh.startMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "all",
          },
        );
        expect(again.started).toBe(true);
        const runs = await db.select().from(keywordMetricsRefreshes);
        expect(runs.map((r) => [r.status, r.errorCode]).sort()).toEqual([
          ["failed", "abandoned"],
          ["queued", null],
        ]);
      });
    });

    it("refuses a ceiling below the estimate before any call", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 10);
        const error = await rejection(
          refresh.startMetricsRefresh(owner.id, project.cuid, {
            target: "saved",
            scope: "all",
            maxCostUsd: 0.0001,
          }),
        );
        expect(error.data).toMatchObject({ code: "cost_above_max" });
        expect(await db.select().from(keywordMetricsRefreshes)).toHaveLength(0);
        expect(sent).toHaveLength(0);
      });
    });

    it("waits while the Ads request budget is spent and then sends the batch; a held-back call is not a failure", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a", "b", "c", "d", "e"], JENA),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await spendAdsBudget();
        const sleeps: number[] = [];

        const finished = await refresh.runKeywordMetricsRefresh(run!.id, {
          // The minute passes while the run waits.
          sleep: async (ms) => {
            sleeps.push(ms);
            await clearRedis();
          },
        });
        expect(sleeps).toHaveLength(1);
        expect(finished).toMatchObject({
          status: "completed",
          done: 5,
          failed: 0,
        });
        expect(adsCalls()).toHaveLength(1);
        // The overview was paid once and is not paid again for the retry.
        expect(overviewCalls()).toHaveLength(1);
        const [row] = await db.select().from(keywordMetricsRefreshes);
        expect(row!.costUsd).toBeCloseTo(await ledgerSum(), 6);
      });
    });

    it("never sends a batch again that a dead delivery left in flight", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 1500);
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        // A delivery sent batch 0 and died before it recorded the answer.
        await refreshRepo.claim(run!.id, "dead-delivery");
        await refreshRepo.markInFlight(run!.id, "dead-delivery", 0);

        const finished = await refresh.runKeywordMetricsRefresh(run!.id);

        expect(
          overviewCalls().map((s) => (s.body.keywords as string[]).length),
        ).toEqual([700, 100]);
        expect(finished).toMatchObject({
          status: "completed",
          done: 800,
          failed: 700,
        });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(800);
      });
    });

    it("uses the cached answer of the in-flight batch instead of sending it again", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 20);
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run!.id);
        expect(overviewCalls()).toHaveLength(1);

        // The answer is cached; the metrics are gone; a new run died in flight.
        await db.delete(projectKeywordMetrics);
        const rerun = await refreshRepo.insertIfNoneOpen({
          projectId: project.id,
          createdByUserId: owner.id,
          target: "saved",
          maxCostUsd: null,
          batches: run!.batches,
          total: 20,
          skippedFresh: 0,
        });
        await refreshRepo.claim(rerun!.id, "dead-delivery");
        await db
          .update(keywordMetricsRefreshes)
          .set({ startedAt: new Date(Date.now() - 60_000), inFlightBatch: 0 })
          .where(eq(keywordMetricsRefreshes.id, rerun!.id));

        const finished = await refresh.runKeywordMetricsRefresh(rerun!.id);
        expect(overviewCalls()).toHaveLength(1);
        expect(finished).toMatchObject({
          status: "completed",
          done: 20,
          failed: 0,
        });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(20);
      });
    });

    it("fails the rest of the run with the code of an error every batch would hit", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 1500);
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        // The project's ceiling no longer covers a call.
        await db
          .update(keywordMetricsRefreshes)
          .set({ maxCostUsd: 0.0001 })
          .where(eq(keywordMetricsRefreshes.id, run!.id));

        const finished = await refresh.runKeywordMetricsRefresh(run!.id);
        expect(finished).toMatchObject({
          status: "failed",
          done: 0,
          failed: 1500,
          errorCode: "cost_above_max",
        });
        expect(sent).toHaveLength(0);
      });
    });
  });

  describe("export", () => {
    it("exports the filtered list with the tags joined and the location name", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["hotel jena", "cafe"]),
          tags: ["a", "b"],
        });
        const result = await exporter.exportSavedKeywords(
          owner.id,
          project.cuid,
          {
            format: "csv",
            locale: "en",
            query: { include: ["hotel"] },
          },
        );
        expect(result).toMatchObject({ rows: 1, total: 1, truncated: false });
        expect(result.fileName).toMatch(
          /saved-keywords-\d{4}-\d{2}-\d{2}\.csv$/,
        );
        const lines = result.body.trim().split(/\r?\n/);
        expect(lines[0]).toContain("Keyword");
        expect(lines[0]).toContain("Tags");
        expect(lines[1]).toContain("hotel jena");
        expect(lines[1]).toContain("Germany");
        expect(lines[1]).toContain("a | b");
        expect(lines).toHaveLength(2);
      });
    });
  });
});

/** Uses up the Google Ads request budget of the minute, as other projects' runs would. */
async function spendAdsBudget() {
  const { takeAdsLiveSlot } =
    await import("#server/services/provider/rate-limit");
  for (let i = 0; i < 12; i += 1) await takeAdsLiveSlot();
}

/** The lock a timed-out call keeps for a minute: the test lets the minute pass. */
async function expireProviderLocks() {
  const redis = getRedis();
  const keys = await redis.keys("provider:lock:*");
  if (keys.length > 0) await redis.del(...keys);
}

const ledgerSum = async () =>
  (await db.select().from(providerCostEntries))
    .filter((e) => e.feature === "keyword_metrics")
    .reduce((sum, e) => sum + e.costUsd, 0);

const adsCalls = () =>
  sent.filter((s) => s.path.endsWith("/search_volume/live"));

/** Holds the project's saved-list lock from another connection until released. */
async function holdProjectLock(projectId: number) {
  const { default: postgres } = await import("postgres");
  const connection = postgres(process.env.TEST_DATABASE_URL!, {
    max: 1,
    prepare: false,
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const ready = new Promise<void>((resolve) => (locked = resolve));
  const done = connection
    .begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(5001, ${projectId})`;
      locked();
      await gate;
    })
    .finally(() => connection.end());
  await ready;
  return async () => {
    release();
    await done;
  };
}

/** True when the promise settles within `ms`. */
async function settlesWithin(promise: Promise<unknown>, ms: number) {
  let settled = false;
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  );
  await new Promise((resolve) => setTimeout(resolve, ms));
  return settled;
}

describeIntegration("saved keywords: review fixes", () => {
  describe("what a refresh costs when answers are cached", () => {
    it("does not pay the overview again after the Ads call timed out, and stores the cached answer's own time", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["local kw"], JENA),
        });
        const input = { target: "saved", scope: "all" } as const;

        const first = await refresh.estimateMetricsRefresh(
          owner.id,
          project.cuid,
          input,
        );
        adsTimeouts = 1;
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          ...input,
          maxCostUsd: first.maxUsd,
        });
        const [run1] = await db.select().from(keywordMetricsRefreshes);
        const failed = await refresh.runKeywordMetricsRefresh(run1!.id);
        expect(failed).toMatchObject({ status: "failed", done: 0, failed: 1 });
        expect(overviewCalls()).toHaveLength(1);
        expect(adsCalls()).toHaveLength(1);

        // An identical request right after a timeout is refused, not paid again.
        await refresh.startMetricsRefresh(owner.id, project.cuid, input);
        const [immediate] = (
          await db.select().from(keywordMetricsRefreshes)
        ).filter((r) => r.status === "queued");
        expect(
          await refresh.runKeywordMetricsRefresh(immediate!.id),
        ).toMatchObject({
          status: "failed",
        });
        expect(adsCalls()).toHaveLength(1);
        await expireProviderLocks();

        // The paid overview is cached: the next estimate leaves it out.
        const second = await refresh.estimateMetricsRefresh(
          owner.id,
          project.cuid,
          input,
        );
        expect(second.expectedUsd).toBeLessThan(first.expectedUsd);
        expect(second.expectedUsd).toBeGreaterThan(0);

        await refresh.startMetricsRefresh(owner.id, project.cuid, input);
        const run2 = (await db.select().from(keywordMetricsRefreshes)).find(
          (r) => r.status === "queued",
        )!;
        const done = await refresh.runKeywordMetricsRefresh(run2.id);
        expect(done).toMatchObject({ status: "completed", done: 1, failed: 0 });
        expect(overviewCalls()).toHaveLength(1);
        expect(adsCalls()).toHaveLength(2);
        const [metric] = await db.select().from(projectKeywordMetrics);
        expect(metric).toMatchObject({ volume: 70, difficulty: 30 });
      });
    });

    it("counts what the batch spent when a later call of it fails, so the run cost is the ledger and the ceiling holds", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        for (const from of [0, 1]) {
          await saved.saveKeywords(owner.id, project.cuid, {
            items: items(
              Array.from(
                { length: from === 0 ? 700 : 1 },
                (_, i) => `city ${from}-${i}`,
              ),
              JENA,
            ),
          });
        }
        const input = { target: "saved", scope: "all" } as const;
        const estimate = await refresh.estimateMetricsRefresh(
          owner.id,
          project.cuid,
          input,
        );
        expect(estimate.batches).toBe(2);

        adsTimeouts = 1;
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          ...input,
          maxCostUsd: estimate.maxUsd,
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        const finished = await refresh.runKeywordMetricsRefresh(run!.id);

        expect(finished).toMatchObject({
          status: "completed",
          done: 1,
          failed: 700,
        });
        const [row] = await db.select().from(keywordMetricsRefreshes);
        expect(row!.costUsd).toBeGreaterThan(0);
        expect(row!.costUsd).toBeCloseTo(await ledgerSum(), 6);
        expect(row!.costUsd).toBeLessThanOrEqual(estimate.maxUsd + 1e-9);
      });
    });

    it("imports a keyword whose answer is cached with a ceiling of 0 and spends nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["hochzeit"]),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run1] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run1!.id);
        const [first] = await db.select().from(projectKeywordMetrics);
        const paid = await ledgerSum();
        const callsBefore = sent.length;
        await db.delete(projectKeywordMetrics);

        const preview = await importer.previewImport(owner.id, project.cuid, {
          text: "hochzeit",
        });
        // Saved already: nothing new, so nothing to fetch.
        expect(preview.counts.existing).toBe(1);

        const result = await importer.importKeywords(owner.id, project.cuid, {
          text: "hochzeit\nhochzeit nr 2",
          fetchMetrics: true,
          maxCostUsd: 0.5,
        });
        expect(result.refresh).not.toBeNull();

        // The seed itself again, cached, with a ceiling of 0.
        await db
          .delete(savedKeywords)
          .where(eq(savedKeywords.normalizedKeyword, "hochzeit nr 2"));
        await db
          .update(keywordMetricsRefreshes)
          .set({ status: "failed", finishedAt: new Date() });
        const estimate = await refresh.estimateMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "all",
          },
        );
        expect(estimate.expectedUsd).toBe(0);
        const started = await refresh.startMetricsRefresh(
          owner.id,
          project.cuid,
          {
            target: "saved",
            scope: "all",
            maxCostUsd: 0,
          },
        );
        expect(started.started).toBe(true);
        const [open] = (await db.select().from(keywordMetricsRefreshes)).filter(
          (r) => r.status === "queued",
        );
        await refresh.runKeywordMetricsRefresh(open!.id);
        expect(sent.length).toBe(callsBefore);
        expect(await ledgerSum()).toBeCloseTo(paid, 8);
        const [again] = await db.select().from(projectKeywordMetrics);
        expect(again!.fetchedAt.getTime()).toBe(first!.fetchedAt.getTime());
      });
    });

    it("checks the provider and the limits even when everything is cached", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a"]),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run1] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run1!.id);
        await db.delete(projectKeywordMetrics);

        Reflect.deleteProperty(process.env, "DATAFORSEO_LOGIN");
        const error = await rejection(
          refresh.startMetricsRefresh(owner.id, project.cuid, {
            target: "saved",
            scope: "all",
          }),
        );
        expect(error.data).toMatchObject({ code: "provider_not_configured" });
      });
    });
  });

  describe("the run", () => {
    it("leaves out keywords that became fresh since the plan, and writes no row for a deleted keyword", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["one", "two", "three", "four", "five"]),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        // Another run finished in between: "one" and "two" are fresh now.
        await db.insert(projectKeywordMetrics).values(
          ["one", "two"].map((k) => ({
            projectId: project.id,
            normalizedKeyword: k,
            locationCode: DE,
            languageCode: "de",
            volume: 1,
            fetchedAt: new Date(),
          })),
        );
        // "five" is deleted while its batch waits.
        const [five] = await db
          .select()
          .from(savedKeywords)
          .where(eq(savedKeywords.normalizedKeyword, "five"));
        await saved.bulkDelete(owner.id, project.cuid, { ids: [five!.id] });

        const finished = await refresh.runKeywordMetricsRefresh(run!.id);
        expect(finished).toMatchObject({
          status: "completed",
          done: 5,
          failed: 0,
        });
        expect(
          overviewCalls().map((s) => [...(s.body.keywords as string[])].sort()),
        ).toEqual([["five", "four", "three"]]);
        const kept = await db.select().from(projectKeywordMetrics);
        expect(kept.map((r) => r.normalizedKeyword).sort()).toEqual([
          "four",
          "one",
          "three",
          "two",
        ]);
        // The fresh rows were not overwritten.
        expect(kept.find((r) => r.normalizedKeyword === "one")!.volume).toBe(1);
      });
    });

    it("ends the whole run with the busy code when the waits are used up, and keeps what the overview cost", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(
            Array.from({ length: 800 }, (_, i) => `kw ${i}`),
            JENA,
          ),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await spendAdsBudget();
        const sleeps: number[] = [];

        const finished = await refresh.runKeywordMetricsRefresh(run!.id, {
          maxBusyWaits: 2,
          sleep: async (ms) => void sleeps.push(ms),
        });
        expect(sleeps).toHaveLength(2);
        expect(finished).toMatchObject({
          status: "failed",
          done: 0,
          failed: 800,
          errorCode: "provider_busy",
        });
        // The first batch paid its overview and no Ads request went out; the
        // second batch was never tried.
        expect(overviewCalls()).toHaveLength(1);
        expect(adsCalls()).toHaveLength(0);
        const [row] = await db.select().from(keywordMetricsRefreshes);
        expect(row!.costUsd).toBeGreaterThan(0);
        expect(row!.costUsd).toBeCloseTo(await ledgerSum(), 6);
      });
    });

    it("counts what the provider billed for a failed Ads request, at the amount it reported", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a", "b"], JENA),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        adsBilledFailure = 0.0123;

        const finished = await refresh.runKeywordMetricsRefresh(run!.id);

        expect(finished).toMatchObject({
          status: "failed",
          done: 0,
          failed: 2,
        });
        const ledger = (await db.select().from(providerCostEntries)).filter(
          (e) => e.feature === "keyword_metrics",
        );
        expect(ledger.map((e) => e.costUsd)).toContain(0.0123);
        const [row] = await db.select().from(keywordMetricsRefreshes);
        expect(row!.costUsd).toBeCloseTo(await ledgerSum(), 6);
      });
    });

    it("refreshes a market without known coverage through Google Ads only, like a basic one", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const PERU = 2604;
        await db.insert(dataforseoLocations).values({
          locationCode: PERU,
          locationName: "Peru",
          countryIsoCode: "PE",
          locationType: "Country",
          defaultLanguageCode: "es",
          // The locations sync has not loaded this country's coverage.
          labsLanguageCodes: null,
        });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["uno", "dos"], PERU, "es"),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        expect(run!.batches[0]).toMatchObject({ coverage: "basic" });

        const finished = await refresh.runKeywordMetricsRefresh(run!.id);

        expect(finished).toMatchObject({
          status: "completed",
          done: 2,
          failed: 0,
        });
        expect(overviewCalls()).toHaveLength(0);
        expect(adsCalls()).toHaveLength(1);
        expect(adsCalls()[0]!.body).toMatchObject({
          location_code: PERU,
          language_code: "es",
        });
        const rows = await db.select().from(projectKeywordMetrics);
        expect(rows.map((r) => r.volume)).toEqual([70, 70]);
      });
    });

    it("waits on a provider rate limit as it does on a busy provider", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a", "b"], JENA),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        adsRateLimits = 1;
        const sleeps: number[] = [];
        const finished = await refresh.runKeywordMetricsRefresh(run!.id, {
          sleep: async (ms) => void sleeps.push(ms),
        });
        expect(sleeps).toHaveLength(1);
        expect(finished).toMatchObject({
          status: "completed",
          done: 2,
          failed: 0,
        });
        expect(adsCalls()).toHaveLength(2);
        expect(overviewCalls()).toHaveLength(1);
      });
    });

    it("keeps no plan once a run is finished, and polling never reads it", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a"]),
        });
        await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        expect(run!.batches).toHaveLength(1);

        const open = await refreshRepo.findCurrent(project.id);
        expect(open).not.toHaveProperty("batches");
        await refresh.runKeywordMetricsRefresh(run!.id);
        const [after] = await db.select().from(keywordMetricsRefreshes);
        expect(after!.batches).toEqual([]);
        expect(
          await refresh.getMetricsRefresh(owner.id, project.cuid),
        ).toMatchObject({
          status: "completed",
          done: 1,
        });
      });
    });
  });

  describe("parallel writers", () => {
    it("serialises tag creation, tag edits, bulk tags and saves on the project lock", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a"]),
        });
        const tag = await tags.createTag(owner.id, project.cuid, {
          name: "first",
        });
        const [row] = await db.select().from(savedKeywords);

        const release = await holdProjectLock(project.id);
        const writers = [
          tags.createTag(owner.id, project.cuid, { name: "second" }),
          tags.updateTag(owner.id, project.cuid, tag.id, { name: "renamed" }),
          saved.bulkTags(owner.id, project.cuid, {
            ids: [row!.id],
            add: ["third"],
          }),
          saved.saveKeywords(owner.id, project.cuid, { items: items(["b"]) }),
        ];
        for (const writer of writers) writer.catch(() => undefined);
        expect(await settlesWithin(Promise.all(writers), 400)).toBe(false);
        await release();
        await Promise.all(writers);
        expect(
          (await tags.listTags(owner.id, project.cuid))
            .map((t) => t.name)
            .sort(),
        ).toEqual(["renamed", "second", "third"]);
      });
    });

    it("never lets a keyword pass 20 tags or a project pass 200 when many requests run at once", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["a"]),
        });
        const [row] = await db.select().from(savedKeywords);

        const results = await Promise.allSettled(
          Array.from({ length: 30 }, (_, i) =>
            saved.bulkTags(owner.id, project.cuid, {
              ids: [row!.id],
              add: [`tag ${i}`],
            }),
          ),
        );
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(
          20,
        );
        expect(
          await db
            .select()
            .from(savedKeywordTags)
            .where(eq(savedKeywordTags.savedKeywordId, row!.id)),
        ).toHaveLength(20);

        const created = await Promise.allSettled(
          Array.from({ length: 190 }, (_, i) =>
            tags.createTag(owner.id, project.cuid, { name: `extra ${i}` }),
          ),
        );
        expect(created.filter((r) => r.status === "fulfilled")).toHaveLength(
          180,
        );
        expect(await db.select().from(keywordTags)).toHaveLength(200);
      });
    });
  });

  describe("import details", () => {
    it("leaves the tag off an existing keyword at 20 tags, counts it, and imports the rest", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["capped", "roomy"]),
        });
        const [capped] = await db
          .select()
          .from(savedKeywords)
          .where(eq(savedKeywords.normalizedKeyword, "capped"));
        await saved.bulkTags(owner.id, project.cuid, {
          ids: [capped!.id],
          add: Array.from({ length: 20 }, (_, i) => `t${i}`),
        });

        const text = "capped\nroomy\nbrand new";
        const preview = await importer.previewImport(owner.id, project.cuid, {
          text,
          tag: "wave",
        });
        expect(preview.tagLinksSkipped).toBe(1);
        expect(preview.newSample).toEqual([{ row: 3, keyword: "brand new" }]);

        const result = await importer.importKeywords(owner.id, project.cuid, {
          text,
          tag: "wave",
        });
        expect(result.tagLinksSkipped).toBe(1);
        expect(result.counts).toMatchObject({ new: 1, existing: 2 });
        const list = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
        });
        const byKeyword = new Map(
          list.items.map((i) => [i.keyword, i.tags.map((t) => t.name)]),
        );
        expect(byKeyword.get("capped")).toHaveLength(20);
        expect(byKeyword.get("capped")).not.toContain("wave");
        expect(byKeyword.get("roomy")).toEqual(["wave"]);
        expect(byKeyword.get("brand new")).toEqual(["wave"]);
      });
    });

    it("keeps updated_at of an existing keyword the import changes nothing on", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(["same"]),
        });
        const [before] = await db.select().from(savedKeywords);
        await new Promise((resolve) => setTimeout(resolve, 20));

        const result = await importer.importKeywords(owner.id, project.cuid, {
          text: "same",
          fetchMetrics: true,
        });
        expect(result.refreshSkipped).toBe("nothing_to_fetch");
        const [after] = await db.select().from(savedKeywords);
        expect(after!.updatedAt.getTime()).toBe(before!.updatedAt.getTime());
      });
    });

    it("reports rows with control characters as invalid and refuses them elsewhere", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const text = [
          "fine",
          "bad\u0000row",
          "lone \uD800 surrogate",
          "ok too",
        ].join("\n");
        const result = await importer.importKeywords(owner.id, project.cuid, {
          text,
        });
        expect(result.counts).toMatchObject({ new: 2, invalid: 2 });
        expect(result.rows.map((r) => r.reason)).toEqual([
          "invalid_characters",
          "invalid_characters",
        ]);

        for (const keyword of ["bad\u0000", "lone \uDC00"]) {
          expect(
            (
              await rejection(
                saved.saveKeywords(owner.id, project.cuid, {
                  items: items([keyword]),
                }),
              )
            ).statusCode,
          ).toBe(400);
        }
        expect(
          (
            await rejection(
              tags.createTag(owner.id, project.cuid, { name: "bad\u0000" }),
            )
          ).statusCode,
        ).toBe(400);
      });
    });

    it("shows the first 20 new keywords in the preview", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const text = Array.from({ length: 25 }, (_, i) => `kw ${i}`).join("\n");
        const preview = await importer.previewImport(owner.id, project.cuid, {
          text,
        });
        expect(preview.counts.new).toBe(25);
        expect(preview.newSample).toHaveLength(20);
        expect(preview.newSample[0]).toEqual({ row: 1, keyword: "kw 0" });
      });
    });
  });
});
