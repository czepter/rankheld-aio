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
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { ServiceError } from "#server/services/errors";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const mocks = vi.hoisted(() => ({
  sendEmail: vi.fn(async () => undefined),
  busyFailures: { overview: 0 },
}));
vi.mock("#server/emails/send", () => ({ sendEmail: mocks.sendEmail }));

// The overview call throws `provider_busy` while `busyFailures.overview` is
// above zero, as the gateway will when the provider throttles live Ads calls.
vi.mock("#server/services/provider/calls/keyword-research", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("#server/services/provider/calls/keyword-research")
    >();
  const real = original.fetchKeywordOverview;
  const wrapped = Object.assign(
    async (...args: Parameters<typeof real>) => {
      if (mocks.busyFailures.overview > 0) {
        mocks.busyFailures.overview -= 1;
        throw new ServiceError(503, "The provider is busy", { code: "provider_busy" });
      }
      return real(...args);
    },
    { estimate: real.estimate, peek: real.peek },
  );
  return { ...original, fetchKeywordOverview: wrapped };
});

const { updateInstanceSettings } = await import(
  "#server/services/settings/instance-settings"
);
const research = await import("../keyword-research");
const saved = await import("../saved-keywords");
const tags = await import("../keyword-tags");
const importer = await import("../saved-keyword-import");
const refresh = await import("../keyword-metrics-refresh");
const exporter = await import("../saved-keywords-export");
const markers = await import("../saved-markers");
const refreshRepo = await import("#server/repositories/keyword-metrics-refresh.repo");

type Sent = { path: string; body: Record<string, unknown> };
let sent: Sent[] = [];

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
  const body = (JSON.parse(request.body ?? "[]") as Record<string, unknown>[])[0]!;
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
  if (path.endsWith("/keyword_suggestions/live") || path.endsWith("/keyword_ideas/live")) {
    const keyword = (body.keyword ?? (body.keywords as string[])[0]) as string;
    const items = Array.from({ length: 5 }, (_, i) => labsItem(`${keyword} idea${i}`, i));
    return { status: 200, json: answer(items, 0.03) };
  }
  if (path.endsWith("/search_volume/live")) {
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
        tasks: [{ id: `vol-${sent.length}`, status_code: 20000, cost: 0.09, result: rows }],
      },
    };
  }
  throw new Error(`unexpected path ${path}`);
};

async function clearRedis() {
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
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
  mocks.busyFailures.overview = 0;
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

const overviewCalls = () => sent.filter((s) => s.path.endsWith("/keyword_overview/live"));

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
          from: { kind: "research", searchCuid: run.search.cuid, seed: "hochzeit" },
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

    it("marks saved keywords of a result as saved (isSaved)", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, { items: items(["Hotel Jena"]) });
        const set = await markers.listSavedKeywordSet(project.id, DE, "de", [
          "hotel jena",
          "hotel berlin",
        ]);
        expect([...set]).toEqual(["hotel jena"]);
        // Another market does not count.
        expect(await markers.listSavedKeywordSet(project.id, JENA, "de", ["hotel jena"])).toEqual(
          new Set(),
        );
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

        const list = await saved.listSavedKeywords(owner.id, project.cuid, { sort: "keyword" });
        expect(list.total).toBe(2);
        const national = list.items.find((i) => i.locationCode === DE)!;
        expect(national.tags.map((t) => t.name).sort()).toEqual(["a", "b"]);
        expect(list.items.find((i) => i.locationCode === JENA)!.tags).toEqual([]);
        // A manual save has no metrics.
        expect(national.metricsFetchedAt).toBeNull();
      });
    });

    it("refuses a save above the limit with the remaining capacity and saves nothing", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings(owner.id, { "research.maxSavedKeywordsPerProject": 20 });
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(Array.from({ length: 10 }, (_, i) => `first ${i}`)),
        });

        const error = await rejection(
          saved.saveKeywords(owner.id, project.cuid, {
            items: items(Array.from({ length: 15 }, (_, i) => `second ${i}`)),
          }),
        );
        expect(error.statusCode).toBe(422);
        expect(error.data).toMatchObject({ code: "over_limit", remaining: 10, limit: 20 });
        expect((await saved.listSavedKeywords(owner.id, project.cuid)).total).toBe(10);

        // Existing keywords cost no capacity.
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items([
            ...Array.from({ length: 10 }, (_, i) => `first ${i}`),
            ...Array.from({ length: 10 }, (_, i) => `third ${i}`),
          ]),
        });
        expect((await saved.listSavedKeywords(owner.id, project.cuid)).total).toBe(20);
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
          saved.saveKeywords(owner.id, project.cuid, { items: items(["x"], 999999) }),
        );
        expect(market.statusCode).toBe(400);
      });
    });

    it("answers 404 for a project of another user", async () => {
      await withCleanDb(async () => {
        const { project } = await setup();
        const stranger = await makeUser();
        for (const call of [
          () => saved.saveKeywords(stranger.id, project.cuid, { items: items(["x"]) }),
          () => saved.listSavedKeywords(stranger.id, project.cuid),
          () => tags.listTags(stranger.id, project.cuid),
          () => importer.previewImport(stranger.id, project.cuid, { text: "x" }),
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
          items: items(["alpha shoes", "beta shoes", "gamma boots", "delta hat"]),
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
        const ascending = await saved.listSavedKeywords(owner.id, project.cuid, {
          location: [DE],
          sort: "volume",
          dir: "asc",
        });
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
        expect(tagged[0]).toMatchObject({ name: "shop", savedCount: 4, trackedCount: 0 });

        const page = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
          pageSize: 50,
        });
        expect(page).toMatchObject({ total: 6, count: 6, limit: 25000, pageSize: 50 });
        const secondPage = await saved.listSavedKeywords(owner.id, project.cuid, {
          sort: "keyword",
          pageSize: 50,
          page: 2,
        });
        expect(secondPage.items).toEqual([]);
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
        const list = await saved.listSavedKeywords(owner.id, project.cuid, { sort: "keyword" });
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
        const tag = await tags.createTag(owner.id, project.cuid, { name: "Brand" });
        expect(tag.color).toBeGreaterThanOrEqual(1);
        const duplicate = await rejection(
          tags.createTag(owner.id, project.cuid, { name: "brand" }),
        );
        expect(duplicate).toMatchObject({ statusCode: 409, data: { code: "tag_exists" } });
        const renamed = await tags.updateTag(owner.id, project.cuid, tag.id, { name: "Brands" });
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

        const refused = await rejection(tags.deleteTag(owner.id, project.cuid, tag!.id));
        expect(refused).toMatchObject({
          statusCode: 409,
          data: { code: "tag_in_use", savedCount: 2, trackedCount: 0 },
        });
        expect(await db.select().from(savedKeywordTags)).toHaveLength(2);

        const done = await tags.deleteTag(owner.id, project.cuid, tag!.id, { force: true });
        expect(done.removedFrom.saved).toBe(2);
        expect(await db.select().from(savedKeywordTags)).toHaveLength(0);
        expect(await db.select().from(keywordTags)).toHaveLength(0);
        expect((await saved.listSavedKeywords(owner.id, project.cuid)).total).toBe(2);
      });
    });

    it("does not touch the tags of another project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const other = await makeProject({ userId: owner.id });
        await saved.saveKeywords(owner.id, other.cuid, { items: items(["z"]), tags: ["theirs"] });
        const [foreign] = await tags.listTags(owner.id, other.cuid);

        expect(
          (await rejection(tags.deleteTag(owner.id, project.cuid, foreign!.id))).statusCode,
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
        await saved.saveKeywords(owner.id, other.cuid, { items: items(["foreign"]) });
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
        expect(list.items.every((i) => i.tags.map((t) => t.name).join() === "new")).toBe(true);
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
        expect((await saved.listSavedKeywords(owner.id, project.cuid)).total).toBe(0);
        const left = await db.select().from(projectKeywordMetrics);
        expect(left.map((r) => r.normalizedKeyword)).toEqual(["kept by tracking"]);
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
        await saved.saveKeywords(owner.id, project.cuid, { items: items(["already here"]) });

        const text = ["Keyword", "new one", "New  One", "already here", "", "new two"].join("\n");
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
        expect(preview.tag).toEqual({ id: null, name: "imported", willBeCreated: true });
        expect(preview.estimate.keywords).toBe(2);
        expect(preview.estimate.maxUsd).toBeGreaterThan(0);
        expect((await saved.listSavedKeywords(owner.id, project.cuid)).total).toBe(1);

        const result = await importer.importKeywords(owner.id, project.cuid, {
          text,
          tag: "imported",
        });
        expect(result.counts).toEqual(preview.counts);
        expect(result.refresh).toBeNull();
        const list = await saved.listSavedKeywords(owner.id, project.cuid, { sort: "keyword" });
        expect(list.items.map((i) => [i.keyword, i.source, i.tags.map((t) => t.name)])).toEqual([
          ["already here", "manual", ["imported"]],
          ["new one", "import", ["imported"]],
          ["new two", "import", ["imported"]],
        ]);
      });
    });

    it("refuses 2,001 rows and more than 1 MiB", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        const rows = Array.from({ length: 2001 }, (_, i) => `kw ${i}`).join("\n");
        expect(
          (await rejection(importer.importKeywords(owner.id, project.cuid, { text: rows }))).data,
        ).toMatchObject({ code: "too_many_rows" });
        expect(
          (
            await rejection(
              importer.previewImport(owner.id, project.cuid, { text: "a".repeat(1024 * 1024 + 1) }),
            )
          ).data,
        ).toMatchObject({ code: "import_too_large" });
      });
    });

    it("marks rows over the limit and imports the rest", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await updateInstanceSettings(owner.id, { "research.maxSavedKeywordsPerProject": 2 });
        const result = await importer.importKeywords(owner.id, project.cuid, {
          text: "one\ntwo\nthree",
          format: "csv",
        });
        expect(result.counts).toMatchObject({ new: 2, over_limit: 1 });
        expect(result.rows).toEqual([
          { row: 3, keyword: "three", status: "over_limit", reason: "over_limit" },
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
        expect((await saved.listSavedKeywords(owner.id, project.cuid)).total).toBe(0);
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
        expect(run).toMatchObject({ status: "queued", total: 2, target: "saved" });
        expect(sent).toHaveLength(0);
      });
    });
  });

  describe("metric refresh", () => {
    async function saveMany(owner: { id: string }, project: { cuid: string }, count: number) {
      for (let from = 0; from < count; from += 1000) {
        await saved.saveKeywords(owner.id, project.cuid, {
          items: items(
            Array.from({ length: Math.min(1000, count - from) }, (_, i) => `kw ${from + i}`),
          ),
        });
      }
    }
    it("estimates and refreshes 1,500 keywords in three overview calls, then skips the fresh ones", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 1500);

        const estimate = await refresh.estimateMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        expect(sent).toHaveLength(0);
        expect(estimate).toMatchObject({ keywords: 1500, batches: 3, skippedFresh: 0 });
        expect(estimate.expectedUsd).toBeCloseTo(3 * 0.012 + 0.00012 * 1500, 6);

        const started = await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
          maxCostUsd: estimate.maxUsd,
        });
        expect(started.started).toBe(true);
        expect(sent).toHaveLength(0);
        const [row] = await db.select().from(keywordMetricsRefreshes);

        const finished = await refresh.runKeywordMetricsRefresh(row!.id);
        expect(finished).toMatchObject({ status: "completed", total: 1500, done: 1500, failed: 0 });
        expect(overviewCalls().map((s) => (s.body.keywords as string[]).length)).toEqual([
          700, 700, 100,
        ]);
        const entries = await db.select().from(providerCostEntries);
        expect(entries.filter((e) => e.feature === "keyword_metrics")).toHaveLength(3);
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(1500);

        const list = await saved.listSavedKeywords(owner.id, project.cuid, { sort: "keyword" });
        expect(list.items.every((i) => i.volume !== null && i.metricsFetchedAt !== null)).toBe(true);

        const second = await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
        expect(second).toMatchObject({ started: false, run: null, skippedFresh: 1500 });
        expect(overviewCalls()).toHaveLength(3);
      });
    });

    it("refreshes a selection only, and a city market through Google Ads for the local volume", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saved.saveKeywords(owner.id, project.cuid, { items: items(["a", "b"]) });
        await saved.saveKeywords(owner.id, project.cuid, { items: items(["local"], JENA) });
        const rows = await db.select().from(savedKeywords);
        const local = rows.find((r) => r.locationCode === JENA)!;

        const started = await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "selection",
          ids: [local.id],
        });
        expect(started.run!.total).toBe(1);
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run!.id);

        // Difficulty and intent from the national overview, volume from the local Ads call.
        expect(sent.map((s) => s.path.split("/").at(-2)).sort()).toEqual([
          "keyword_overview",
          "search_volume",
        ]);
        expect(
          sent.find((s) => s.path.endsWith("/keyword_overview/live"))!.body.location_code,
        ).toBe(DE);
        expect(
          sent.find((s) => s.path.endsWith("/search_volume/live"))!.body.location_code,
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
        const started = await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "tracked",
          scope: "all",
        });
        expect(started.run).toMatchObject({ target: "tracked", total: 1 });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        await refresh.runKeywordMetricsRefresh(run!.id);
        expect((await db.select().from(projectKeywordMetrics))[0]).toMatchObject({
          normalizedKeyword: "tracked one",
          volume: 1000,
        });
      });
    });

    it("allows one open refresh per project", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 3);
        await refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" });
        const second = await rejection(
          refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" }),
        );
        expect(second).toMatchObject({ statusCode: 409, data: { code: "refresh_open" } });
        const current = await refresh.getMetricsRefresh(owner.id, project.cuid);
        expect(current).toMatchObject({ status: "queued", total: 3 });
      });
    });

    it("closes a run that no job has touched for 30 minutes, so the project is not blocked", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 3);
        await refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" });
        await db
          .update(keywordMetricsRefreshes)
          .set({ updatedAt: new Date(Date.now() - 31 * 60_000) });
        const again = await refresh.startMetricsRefresh(owner.id, project.cuid, {
          target: "saved",
          scope: "all",
        });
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

    it("waits while the provider is busy and sends the batch again; a busy call is not a failure", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 5);
        await refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        mocks.busyFailures.overview = 2;
        const sleeps: number[] = [];

        const finished = await refresh.runKeywordMetricsRefresh(run!.id, {
          sleep: async (ms) => void sleeps.push(ms),
        });
        expect(sleeps).toHaveLength(2);
        expect(finished).toMatchObject({ status: "completed", done: 5, failed: 0 });
        expect(overviewCalls()).toHaveLength(1);
      });
    });

    it("never sends a batch again that a dead delivery left in flight", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 1500);
        await refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" });
        const [run] = await db.select().from(keywordMetricsRefreshes);
        // A delivery sent batch 0 and died before it recorded the answer.
        await refreshRepo.claim(run!.id, "dead-delivery");
        await refreshRepo.markInFlight(run!.id, "dead-delivery", 0);

        const finished = await refresh.runKeywordMetricsRefresh(run!.id);

        expect(overviewCalls().map((s) => (s.body.keywords as string[]).length)).toEqual([700, 100]);
        expect(finished).toMatchObject({ status: "completed", done: 800, failed: 700 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(800);
      });
    });

    it("uses the cached answer of the in-flight batch instead of sending it again", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 20);
        await refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" });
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
        expect(finished).toMatchObject({ status: "completed", done: 20, failed: 0 });
        expect(await db.select().from(projectKeywordMetrics)).toHaveLength(20);
      });
    });

    it("fails the rest of the run with the code of an error every batch would hit", async () => {
      await withCleanDb(async () => {
        const { owner, project } = await setup();
        await saveMany(owner, project, 1500);
        await refresh.startMetricsRefresh(owner.id, project.cuid, { target: "saved", scope: "all" });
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
        const result = await exporter.exportSavedKeywords(owner.id, project.cuid, {
          format: "csv",
          locale: "en",
          query: { include: ["hotel"] },
        });
        expect(result).toMatchObject({ rows: 1, total: 1, truncated: false });
        expect(result.fileName).toMatch(/saved-keywords-\d{4}-\d{2}-\d{2}\.csv$/);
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

