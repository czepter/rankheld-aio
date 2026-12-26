import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  accountQuotas,
  keywordSearchVolume,
  projectSpendLimits,
  serpMeasurements,
  serpOwnPositions,
  serpRankings,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import { buildCompetitorBoard } from "#server/services/serp/competitor-board";
import { newShareToken } from "#server/services/share/token";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeAnnotation,
  makeDataforseoLocation,
  makeKeywordSearchVolume,
  makeProject,
  makeProjectShareLink,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedCompetitor,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeTrackedKeywordGroupRule,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { headlineTiles, sharedHeadline } from "~/utils/serp-headline";
import { serpStrip } from "~/utils/serp-section";
import type { CompetitorBoard } from "~~/server/services/serp/competitor-board";
import type { SerpTrendResponse } from "~~/shared/types/serp-rankings";

import type {
  ShareGroupData,
  ShareKeywordData,
  ShareOverviewData,
  SharePayload,
} from "~~/shared/types/share";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = Parameters<typeof callEndpointWithResponse>[0];
let route: Handler;

beforeAll(async () => {
  route = (await import("../[token].get")).default;
});

beforeEach(async () => {
  await getRedis().flushdb();
});

const get = (token: string, query?: Record<string, string>) =>
  callEndpointWithResponse<SharePayload>(route, {
    method: "GET",
    params: { token },
    ...(query ? { query } : {}),
  });

const day = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

/** One SERP: `[domain, rank]` pairs, the URL naming both and the marker. */
const serp = (...rows: [string, number][]) =>
  rows.map(([domain, rank]) => ({
    rank,
    domain,
    url: `https://${domain}/r${rank}`,
    title: `${domain} at ${rank}`,
    description: "FORBIDDEN-snippet",
  }));

/** Recognisable values that no payload may carry. */
const FORBIDDEN = [
  "FORBIDDEN",
  "9999877", // search volume
  "7777.31", // CPC
  "4444.5", // spend limit
  "86421", // competition
];

/**
 * A project with a group, three keywords and two measured days each, plus one
 * private value of every kind the payload must not carry.
 */
async function seedProject(tag: "a" | "b") {
  const owner = (
    await makeUser({
      id: `sp-owner-${tag}`,
      name: `FORBIDDEN-owner-${tag}`,
      email: `FORBIDDEN-${tag}@example.org`,
    })
  ).id;
  // The fixtures rank down to 40 and measure 100 deep (RANKH-106 cuts below
  // the owner's depth).
  await db.insert(accountQuotas).values({ userId: owner, serpDepth: 100 });
  const own = `own-${tag}.example`;
  const rival = `rival-${tag}.example`;
  const project = await makeProject({
    userId: owner,
    cuid: `sp-project-${tag}`,
    name: `FORBIDDEN-project-${tag}`,
    rootUrl: `https://www.${own}/`,
  });
  await makeAnnotation({
    projectId: project.id,
    userId: owner,
    date: day(1),
    note: `FORBIDDEN-note-${tag}`,
  });
  await db
    .insert(projectSpendLimits)
    .values({ projectId: project.id, monthlyUsd: 4444.5 });
  await makeTrackedCompetitor({
    projectId: project.id,
    domain: rival,
    label: `FORBIDDEN-label-${tag}`,
  });
  await makeTrackedCompetitor({
    projectId: project.id,
    domain: `absent-${tag}.example`,
    label: `FORBIDDEN-absent-${tag}`,
  });
  const group = await makeTrackedKeywordGroup({
    projectId: project.id,
    name: `Group ${tag}`,
  });
  await makeTrackedKeywordGroupRule({
    groupId: group.id,
    mode: "contains",
    term: `shoe-${tag}`,
    normalizedTerm: `shoe-${tag}`,
  });
  await makeTrackedKeywordGroupRule({
    groupId: group.id,
    mode: "contains",
    term: `FORBIDDEN-rule-${tag}`,
    normalizedTerm: `forbidden-rule-${tag}`,
  });

  const track = async (
    keyword: string,
    ranks: [before: number, now: number] | null,
    options: { device?: string } = {},
  ) => {
    const unit = await makeSerpKeyword({
      keyword,
      normalizedKeyword: keyword,
      device: options.device ?? "desktop",
    });
    const tracked = await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
      targetPageUrl: `https://${own}/FORBIDDEN-target`,
      fetchFrequency: "high",
    });
    await makeKeywordSearchVolume({
      normalizedKeyword: keyword,
      searchVolume: 9999877,
      cpc: 7777.31,
      competitionIndex: 86421,
    });
    if (ranks) {
      for (const [index, date] of [day(2), day(1)].entries()) {
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date,
          items: serp(
            [rival, 1],
            [own, ranks[index]!],
            [`other-${tag}.example`, 30],
          ),
          features: ["local_pack"],
          fetchedAt: new Date(`${date}T06:00:00.000Z`),
        });
      }
    }
    return tracked;
  };
  const up = await track(`shoe-${tag} up`, [8, 3]);
  await track(`shoe-${tag} down`, [5, 12], { device: "mobile" });
  const loose = await track(`loose-${tag}`, [2, 4]);

  const link = async (
    input: Partial<Parameters<typeof makeProjectShareLink>[0]>,
  ) => {
    const { token, sha256 } = newShareToken();
    await makeProjectShareLink({
      projectId: project.id,
      tokenSha256: sha256,
      ...input,
    });
    return token;
  };
  return {
    project,
    own,
    rival,
    group,
    up,
    loose,
    track,
    tokens: {
      keyword: await link({
        view: "serp_keyword",
        trackedKeywordId: up.id,
      }),
      group: await link({
        view: "serp_group",
        trackedKeywordGroupId: group.id,
      }),
      overview: await link({}),
    },
  };
}

/** Every key path of a value; array elements are merged under `[]`. */
function keyPaths(value: unknown, path = ""): string[] {
  const paths = new Set<string>();
  const walk = (node: unknown, prefix: string) => {
    if (Array.isArray(node)) {
      for (const entry of node) walk(entry, `${prefix}[]`);
    } else if (node && typeof node === "object") {
      for (const [key, child] of Object.entries(node)) {
        const next = prefix ? `${prefix}.${key}` : key;
        paths.add(next);
        walk(child, next);
      }
    }
  };
  walk(value, path);
  return [...paths].sort();
}

const under = (prefix: string, keys: string[]) =>
  keys.map((key) => `${prefix}.${key}`);
const BUCKETS = [
  "top1",
  "top2to3",
  "top4to10",
  "top11to20",
  "top21to50",
  "top51to100",
  "unranked",
];
const ENVELOPE = [
  "data",
  "from",
  "locale",
  "periodDays",
  "projectDomain",
  "to",
  "updatedAt",
  "view",
];
const KEYS = {
  keyword: [
    ...ENVELOPE,
    ...under("data", [
      "bestPosition",
      "change",
      "device",
      "features",
      "history",
      "keyword",
      "language",
      "lastMeasuredOn",
      "location",
      "measurementDepth",
      "position",
      "positionUnknown",
      "rankingUrl",
      "results",
      "checkedDepth",
    ]),
    ...under("data.history[]", ["checkedDepth", "date", "position", "unknown"]),
    ...under("data.features[]", ["flag", "owned", "rank"]),
    ...under("data.results[]", ["isOwn", "position", "title", "url"]),
  ].sort(),
  group: [
    ...ENVELOPE,
    ...under("data", ["measurementDepth", "name", "rows", "summary"]),
    ...under("data.summary", [
      "averagePosition",
      "keywordCount",
      "top10",
      "top100",
      "top20",
      "top3",
    ]),
    ...under("data.rows[]", [
      "change",
      "checkedDepth",
      "device",
      "keyword",
      "lastMeasuredOn",
      "location",
      "position",
      "positionUnknown",
      "rankingUrl",
    ]),
  ].sort(),
  overview: [
    ...ENVELOPE,
    ...under("data", [
      "asOf",
      "changes",
      "competitors",
      "counts",
      "distribution",
      "losers",
      "losersAsOf",
      "measurementDepth",
      "trend",
      "winners",
      "winnersAsOf",
    ]),
    ...under("data.trend[]", ["averagePosition", "date", "visibility"]),
    ...under("data.changes", [
      "averagePosition",
      "top10",
      "top3",
      "visibility",
    ]),
    ...under("data.distribution", ["checkedDepth", "current", "previous"]),
    ...under("data.distribution.current", BUCKETS),
    ...under("data.counts", ["keywordCount", "top10", "top3"]),
    ...under("data.winners[]", [
      "change",
      "crossed",
      "keyword",
      "measuredOn",
      "position",
    ]),
    ...under("data.winnersAsOf", ["from", "to"]),
    ...under("data.losers[]", [
      "change",
      "crossed",
      "keyword",
      "measuredOn",
      "position",
    ]),
    ...under("data.losersAsOf", ["from", "to"]),
    ...under("data.competitors[]", ["domain", "isOwn", "visibility"]),
  ].sort(),
};

async function payload<D>(token: string) {
  const result = await get(token);
  expect(result.statusCode).toBe(200);
  return result.body as unknown as Omit<SharePayload, "data"> & { data: D };
}

/** Row count and content hash of every table, the visit stamp left out. */
async function databaseState() {
  const tables = await db.execute<{ name: string }>(sql`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name`);
  const state: Record<string, string> = {};
  for (const { name } of tables) {
    const row =
      name === "project_share_links"
        ? sql`(to_jsonb(t) - 'last_accessed_at')::text`
        : sql`t::text`;
    const [found] = await db.execute<{ hash: string }>(sql`
      SELECT count(*) || ':' || md5(coalesce(
        string_agg(${row}, '|' ORDER BY ${row}), '')) AS hash
      FROM ${sql.identifier(name)} AS t`);
    state[name] = found!.hash;
  }
  return state;
}

describeIntegration("shared view payloads", () => {
  it("shows one keyword with its history and result page", async () => {
    await withCleanDb(async () => {
      await makeDataforseoLocation({
        locationCode: 2276,
        locationName: "Germany",
        countryIsoCode: "DE",
        locationType: "Country",
      });
      const a = await seedProject("a");
      const body = await payload<ShareKeywordData>(a.tokens.keyword);
      expect(keyPaths(body)).toEqual(KEYS.keyword);
      expect(body.updatedAt).toBe(`${day(1)}T06:00:00.000Z`);
      expect(body.data).toMatchObject({
        keyword: "shoe-a up",
        location: "Germany",
        language: "de",
        device: "desktop",
        position: 3,
        change: 5,
        bestPosition: 3,
        rankingUrl: `https://${a.own}/r3`,
        lastMeasuredOn: day(1),
        history: [
          { date: day(2), position: 8, unknown: false, checkedDepth: null },
          { date: day(1), position: 3, unknown: false, checkedDepth: null },
        ],
        /* The row carries no feature items: presence only. */
        features: [{ flag: "local_pack", owned: null, rank: null }],
      });
      /* A tracked competitor stands on the page, but the link does not name it. */
      expect(JSON.stringify(body.data)).not.toContain('"competitors"');
      expect(body.data.results.map((row) => [row.position, row.isOwn])).toEqual(
        [
          [1, false],
          [3, true],
          [30, false],
        ],
      );
    });
  });

  it("shows a group and follows its membership", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const body = await payload<ShareGroupData>(a.tokens.group);
      expect(keyPaths(body)).toEqual(KEYS.group);
      expect(body.data.name).toBe("Group a");
      expect(body.data.summary).toEqual({
        keywordCount: 2,
        averagePosition: 7.5,
        top3: 1,
        top10: 1,
        top20: 2,
        top100: 2,
      });
      expect(
        body.data.rows.map((row) => [row.keyword, row.position, row.change]),
      ).toEqual([
        ["shoe-a up", 3, 5],
        ["shoe-a down", 12, -7],
      ]);

      await a.track("shoe-a new", null);
      await getRedis().flushdb();
      const later = await payload<ShareGroupData>(a.tokens.group);
      expect(later.data.summary.keywordCount).toBe(3);
      expect(later.data.rows[2]).toEqual({
        keyword: "shoe-a new",
        location: null,
        device: "desktop",
        position: null,
        positionUnknown: false,
        checkedDepth: null,
        change: null,
        rankingUrl: null,
        lastMeasuredOn: null,
      });
    });
  });

  it("shows the overview with the app's visibility figures", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      /* Unequal volumes: a mean over keywords would give another figure. */
      await db
        .update(keywordSearchVolume)
        .set({ searchVolume: 100 })
        .where(eq(keywordSearchVolume.normalizedKeyword, "shoe-a down"));
      /* The subdomain is not the domain, for the board and so for the trend. */
      await makeSerpRanking({
        serpKeywordId: a.loose.serpKeywordId,
        date: day(3),
        items: serp([`blog.${a.own}`, 1], [a.own, 9]),
      });
      /* A period before this one, for the comparison. */
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(40),
        items: serp([a.own, 15]),
      });
      const body = await payload<ShareOverviewData>(a.tokens.overview);
      expect(keyPaths(body)).toEqual(
        [
          ...KEYS.overview,
          ...under("data.distribution.previous", BUCKETS),
        ].sort(),
      );
      expect(body.data.trend.map((point) => point.date)).toEqual([
        day(3),
        day(2),
        day(1),
      ]);
      expect(body.data.counts).toEqual({
        keywordCount: 3,
        top3: 1,
        top10: 2,
      });
      expect(body.data.distribution.current).toMatchObject({
        top2to3: 1,
        top4to10: 1,
        top11to20: 1,
      });
      /* The two keywords not measured then are not "unranked" then. */
      expect(body.data.distribution.previous).toMatchObject({
        top11to20: 1,
        unranked: 0,
      });
      expect(body.data.winners).toEqual([
        {
          keyword: "shoe-a up",
          position: 3,
          change: 5,
          crossed: null,
          measuredOn: day(1),
        },
      ]);
      expect(body.data.losers).toEqual([
        {
          keyword: "shoe-a down",
          position: 12,
          change: -7,
          crossed: null,
          measuredOn: day(1),
        },
        {
          keyword: "loose-a",
          position: 4,
          change: -2,
          crossed: null,
          measuredOn: day(1),
        },
      ]);
      expect(body.data.winnersAsOf).toEqual({ from: day(1), to: day(1) });
      expect(body.data.losersAsOf).toEqual({ from: day(1), to: day(1) });

      const board = await buildCompetitorBoard(
        a.project.id,
        `https://www.${a.own}/`,
        { startDate: body.from, endDate: body.to, compare: "previous" },
      );
      expect(
        body.data.trend.map((point) => [point.date, point.visibility]),
      ).toEqual(
        board.series
          .find((series) => series.own)!
          .points.map((point) => [point.date, point.visibility]),
      );
      expect(body.data.competitors).toEqual(
        board.ranking.map((row) => ({
          domain: row.domain,
          isOwn: row.own,
          visibility: row.visibility,
        })),
      );
      expect(body.data.competitors[0]).toEqual({
        domain: a.rival,
        isOwn: false,
        visibility: 100,
      });

      /* The one keyword measured 40 days ago stood at 15: every change is
         against that period, by the definition of the value beside it. */
      const trendBefore = 15;
      expect(body.data.changes).toEqual({
        visibility: board.ranking.find((row) => row.own)!.visibilityDelta,
        averagePosition:
          Math.round(
            (body.data.trend.at(-1)!.averagePosition! - trendBefore) * 10,
          ) / 10,
        top3: 1,
        top10: 2,
      });
      expect(body.data.changes.visibility).not.toBeNull();
    });
  });

  it("gives the app's own strip the figures of the shared one", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      /* A period before this one, then a day with an unknown result: it is
         no basis of the counts, while its position is the newest one. */
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(40),
        items: serp([a.own, 15]),
      });
      await makeSerpRanking({
        serpKeywordId: a.loose.serpKeywordId,
        date: day(0),
        items: serp([a.own, 9]),
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        status: "failed",
        depthRequested: 100,
        pagesRequested: 10,
        pagesOk: 0,
        startedAt: new Date(),
        finishedAt: new Date(),
      });
      const shared = await payload<ShareOverviewData>(a.tokens.overview);

      /* The app page's own requests for the same period. */
      await mockSession("sp-owner-a");
      const request = {
        params: { cuid: a.project.cuid },
        query: {
          startDate: shared.from,
          endDate: shared.to,
          compare: "previous",
        },
      };
      const trend = await callEndpoint<SerpTrendResponse>(
        (await import("#server/api/projects/[cuid]/serp-trend.get")).default,
        request,
      );
      const board = await callEndpoint<CompetitorBoard>(
        (await import("#server/api/projects/[cuid]/competitors/board.get"))
          .default,
        request,
      );

      const t = (key: string, named?: Record<string, unknown>) =>
        `${key} ${String(named?.value ?? "")}`;
      const app = serpStrip(t, {
        trendState: "ready",
        trend: trend.trend,
        latestDay: trend.latestDay,
        deltas: trend.deltas,
        boardState: "ready",
        board,
      });
      const page = headlineTiles(t, sharedHeadline(shared.data));
      const figures = (tiles: typeof page | typeof app) =>
        tiles.map(({ key, value, change, tone }) => ({
          key,
          value,
          change,
          tone,
        }));

      expect(figures(app)).toEqual(figures(page));
      /* Not equal by being empty: every figure but Keywords is compared. */
      expect(page.map((tile) => tile.value)).not.toContain("—");
      expect(page.slice(1).map((tile) => tile.change)).not.toContain(null);
    });
  });

  it("states no change without a measured period before", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const body = await payload<ShareOverviewData>(a.tokens.overview);
      expect(body.data.changes).toEqual({
        visibility: null,
        averagePosition: null,
        top3: null,
        top10: null,
      });
    });
  });

  it("compares the app's strip with the chosen comparison period", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const today = day(0);
      const lastYear = new Date(`${today}T00:00:00.000Z`);
      lastYear.setUTCFullYear(lastYear.getUTCFullYear() - 1);
      lastYear.setUTCDate(lastYear.getUTCDate() - 1);
      /* 40 days ago it stood at 2, a year ago at 40. */
      for (const [date, rank] of [
        [day(40), 2],
        [lastYear.toISOString().slice(0, 10), 40],
      ] as const) {
        await makeSerpRanking({
          serpKeywordId: a.up.serpKeywordId,
          date,
          items: serp([a.own, rank]),
        });
      }
      await mockSession("sp-owner-a");
      const trendRoute = (
        await import("#server/api/projects/[cuid]/serp-trend.get")
      ).default;
      const boardRoute = (
        await import("#server/api/projects/[cuid]/competitors/board.get")
      ).default;
      const ask = async (compare: "previous" | "year") => {
        const request = {
          params: { cuid: a.project.cuid },
          query: { startDate: day(27), endDate: today, compare },
        };
        const trend = await callEndpoint<SerpTrendResponse>(
          trendRoute,
          request,
        );
        const board = await callEndpoint<CompetitorBoard>(boardRoute, request);
        return {
          ...trend.deltas,
          visibility: board.ranking.find((row) => row.own)!.visibilityDelta!,
        };
      };
      /* Now: 3 keywords at 3, 12 and 4. */
      const previous = await ask("previous");
      expect(previous).toMatchObject({
        latestAvgPositionDelta: 4.3,
        top1Delta: 0,
        top3Delta: 0,
        top10Delta: 1,
        pagesTop10Delta: 1,
      });
      const year = await ask("year");
      expect(year).toMatchObject({
        latestAvgPositionDelta: -33.7,
        top1Delta: 0,
        top3Delta: 1,
        top10Delta: 2,
        pagesTop10Delta: 2,
      });
      expect(year.visibility).toBeGreaterThan(previous.visibility);
    });
  });

  it("dates an overview by any measurement, however old", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      await db.update(trackedKeywords).set({ active: false });
      const paused = await payload<ShareOverviewData>(a.tokens.overview);
      expect(paused.updatedAt).toBe(`${day(1)}T06:00:00.000Z`);
      expect(paused.data.competitors).toEqual([]);

      /* The last measurement is older than the 90 days positions look back. */
      await db.delete(serpOwnPositions);
      await db.delete(serpRankings);
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(100),
        items: serp([a.own, 3]),
        fetchedAt: new Date(`${day(100)}T06:00:00.000Z`),
      });
      await getRedis().flushdb();
      for (const token of [a.tokens.overview, a.tokens.group]) {
        const body = await payload(token);
        expect(body.updatedAt).toBe(`${day(100)}T06:00:00.000Z`);
      }
    });
  });

  it("names no movement measured before the period", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      await db.delete(serpOwnPositions);
      await db.delete(serpRankings);
      for (const [ago, rank] of [
        [41, 9],
        [40, 3],
      ] as const) {
        await makeSerpRanking({
          serpKeywordId: a.up.serpKeywordId,
          date: day(ago),
          items: serp([a.own, rank]),
        });
      }
      const { token, sha256 } = newShareToken();
      await makeProjectShareLink({
        projectId: a.project.id,
        tokenSha256: sha256,
        periodDays: 28,
      });
      const body = await payload<ShareOverviewData>(token);
      expect(body.data.winners).toEqual([]);
      expect(body.data.losers).toEqual([]);
      expect(body.updatedAt).not.toBeNull();
    });
  });

  it("names the own place in a feature block", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const item = (type: string, domain: string, at: number) => ({
        type,
        rank: 1,
        domain,
        url: `https://${domain}/`,
        title: "FORBIDDEN-item",
        blockRankAbsolute: at,
        rating: null,
        phone: "FORBIDDEN-phone",
        cid: null,
      });
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        items: serp([a.own, 3]),
        features: ["local_pack", "images", "video"],
        featureItems: [
          item("local_pack", a.own, 2),
          item("images", "other.example", 5),
        ],
      });
      const body = await payload<ShareKeywordData>(a.tokens.keyword);
      expect(body.data.features).toEqual([
        { flag: "local_pack", owned: true, rank: 2 },
        { flag: "images", owned: false, rank: null },
        { flag: "video", owned: null, rank: null },
      ]);
      expect(JSON.stringify(body)).not.toContain("FORBIDDEN");
    });
  });

  it("lists the own domain and the four most visible competitors", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const others = [2, 3, 4, 5, 6].map((n) => `more-${n}.example`);
      for (const domain of others) {
        await makeTrackedCompetitor({ projectId: a.project.id, domain });
      }
      await makeSerpRanking({
        serpKeywordId: a.loose.serpKeywordId,
        date: day(0),
        items: serp(
          [a.rival, 1],
          ...others.map((domain, index): [string, number] => [
            domain,
            index + 2,
          ]),
          [a.own, 20],
        ),
      });
      const body = await payload<ShareOverviewData>(a.tokens.overview);
      const board = await buildCompetitorBoard(
        a.project.id,
        `https://www.${a.own}/`,
        { startDate: body.from, endDate: body.to, compare: "previous" },
      );
      expect(board.ranking.length).toBeGreaterThan(5);
      const four = board.ranking.filter((row) => !row.own).slice(0, 4);
      expect(body.data.competitors.map((row) => row.domain).sort()).toEqual(
        [a.own, ...four.map((row) => row.domain)].sort(),
      );
    });
  });

  it("counts as of the newest day without an unknown result", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      await makeSerpRanking({
        serpKeywordId: a.loose.serpKeywordId,
        date: day(0),
        items: serp([a.own, 4]),
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        status: "failed",
        depthRequested: 100,
        pagesRequested: 10,
        pagesOk: 0,
        startedAt: new Date(),
        finishedAt: new Date(),
      });
      const body = await payload<ShareOverviewData>(a.tokens.overview);
      expect(body.data.counts).toEqual({
        keywordCount: 3,
        top3: 1,
        top10: 2,
      });
      /* The unknown day is no basis of the changes either: top 3 compares
         the day before it, 1 keyword, with the period before, 0. */
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(40),
        items: serp([a.own, 15]),
      });
      await getRedis().flushdb();
      const compared = await payload<ShareOverviewData>(a.tokens.overview);
      expect(compared.data.changes).toMatchObject({ top3: 1, top10: 2 });
    });
  });

  it("leaves a gap for an incomplete newest day and dates the one before", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      /* The list of 20 results ends before the 100 measured and lacks the
         domain: the keyword's position is unknown on that day. A list that
         reaches 30 would count as measured (RANKH-169). */
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        items: serp(
          ...Array.from({ length: 20 }, (_, i): [string, number] => [
            `other-${i}.example`,
            i + 1,
          ]),
        ),
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        status: "partial",
        depthRequested: 100,
        depthFetched: 20,
        pagesRequested: 10,
        pagesOk: 2,
        startedAt: new Date(),
        finishedAt: new Date(),
      });

      const body = await payload<ShareOverviewData>(a.tokens.overview);

      expect(body.data.asOf).toBe(day(1));
      expect(body.data.trend.at(-1)).toEqual({
        date: day(0),
        visibility: null,
        averagePosition: null,
      });
      expect(body.data.trend.at(-2)).toEqual({
        date: day(1),
        visibility: expect.any(Number),
        averagePosition: expect.any(Number),
      });
    });
  });

  it("says why a day has no value, by kind and count, without a keyword", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      await makeSerpRanking({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        items: serp(
          ...Array.from({ length: 20 }, (_, i): [string, number] => [
            `other-${i}.example`,
            i + 1,
          ]),
        ),
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: a.up.serpKeywordId,
        date: day(0),
        status: "partial",
        depthRequested: 100,
        depthFetched: 20,
        pagesRequested: 10,
        pagesOk: 2,
        startedAt: new Date(),
        finishedAt: new Date(),
      });

      const body = await payload<ShareOverviewData>(a.tokens.overview);
      const shortList = {
        kind: "shortList",
        count: 1,
        checkedDepth: 20,
        measuredOn: null,
        of: "own",
      };

      expect(body.data.trendGaps).toEqual([
        { date: day(0), visibility: [shortList], averagePosition: [shortList] },
      ]);
      expect(keyPaths(body.data.trendGaps, "trendGaps")).toEqual(
        [
          ...under("trendGaps[]", ["averagePosition", "date", "visibility"]),
          ...["averagePosition", "visibility"].flatMap((metric) =>
            under(`trendGaps[].${metric}[]`, [
              "checkedDepth",
              "count",
              "kind",
              "measuredOn",
              "of",
            ]),
          ),
        ].sort(),
      );
      const text = JSON.stringify(body.data.trendGaps);
      for (const keyword of ["shoe-a", "loose-a"]) {
        expect(text).not.toContain(keyword);
      }
      /* Every point without a value says why; every other says nothing. */
      for (const point of body.data.trend) {
        const found = body.data.trendGaps!.find(
          (gap) => gap.date === point.date,
        );
        expect((found?.visibility.length ?? 0) > 0).toBe(
          point.visibility === null,
        );
      }
    });
  });

  it("states a keyword's change as its page does, within the period", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const track = async (name: string, days: [number, number | null][]) => {
        const tracked = await a.track(name, null);
        for (const [ago, rank] of days) {
          await makeSerpRanking({
            serpKeywordId: tracked.serpKeywordId,
            date: day(ago),
            items: serp(rank === null ? ["x.example", 1] : [a.own, rank]),
          });
        }
        const { token, sha256 } = newShareToken();
        await makeProjectShareLink({
          projectId: a.project.id,
          tokenSha256: sha256,
          view: "serp_keyword",
          trackedKeywordId: tracked.id,
        });
        return (await payload<ShareKeywordData>(token)).data;
      };
      /* An unranked day in between is skipped. */
      expect(
        await track("gap", [
          [3, 8],
          [2, null],
          [1, 3],
        ]),
      ).toMatchObject({ change: 5, bestPosition: 3 });
      /* A measurement before the period is no part of its change. */
      expect(
        await track("monthly", [
          [30, 8],
          [1, 3],
        ]),
      ).toMatchObject({ change: null, bestPosition: 3 });
    });
  });

  it("carries no private value and nothing of another project", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const b = await seedProject("b");
      for (const token of Object.values(a.tokens)) {
        const text = JSON.stringify(await payload(token));
        for (const value of FORBIDDEN) expect(text).not.toContain(value);
        for (const value of ["shoe-b", "loose-b", "-b.example", "Group b"]) {
          expect(text).not.toContain(value);
        }
        for (const value of [a.up.cuid, a.group.cuid, a.project.cuid]) {
          expect(text).not.toContain(value);
        }
      }
      expect(JSON.stringify(await payload(b.tokens.group))).toContain("shoe-b");
    });
  });

  it("ignores every query parameter", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const b = await seedProject("b");
      for (const token of Object.values(a.tokens)) {
        const plain = await get(token);
        await getRedis().flushdb();
        const queried = await get(token, {
          view: "serp_overview",
          periodDays: "365",
          from: "2000-01-01",
          locale: "en",
          targetId: b.up.cuid,
          project: b.project.cuid,
        });
        expect(queried.body).toEqual(plain.body);
      }
    });
  });

  it("writes only the visit stamp, queues nothing and calls nobody", async () => {
    await withCleanDb(async () => {
      const a = await seedProject("a");
      const before = await databaseState();
      const fetch = vi.spyOn(globalThis, "fetch");
      try {
        for (const token of Object.values(a.tokens)) await payload(token);
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        fetch.mockRestore();
      }
      expect(await databaseState()).toEqual(before);
      const [stamped] = await db.execute<{ n: number }>(sql`
        SELECT count(last_accessed_at)::int AS n FROM project_share_links`);
      expect(stamped!.n).toBe(3);
      /* BullMQ keeps every job under `bull:`. */
      expect(await getRedis().keys("bull:*")).toEqual([]);
    });
  });

  it("answers a valid payload before the first measurement", async () => {
    await withCleanDb(async () => {
      const owner = (await makeUser({ id: "sp-empty" })).id;
      const project = await makeProject({ userId: owner });
      const group = await makeTrackedKeywordGroup({
        projectId: project.id,
        name: "Empty",
      });
      const link = async (
        input: Partial<Parameters<typeof makeProjectShareLink>[0]>,
      ) => {
        const { token, sha256 } = newShareToken();
        await makeProjectShareLink({
          projectId: project.id,
          tokenSha256: sha256,
          ...input,
        });
        return token;
      };
      const overview = await link({});
      const bare = await payload<ShareOverviewData>(overview);
      expect(bare.updatedAt).toBeNull();
      expect(bare.data).toEqual({
        measurementDepth: expect.any(Number),
        asOf: null,
        trend: [],
        changes: {
          visibility: null,
          averagePosition: null,
          top3: null,
          top10: null,
        },
        distribution: {
          checkedDepth: expect.any(Number),
          current: null,
          previous: null,
        },
        counts: {
          keywordCount: 0,
          top3: null,
          top10: null,
        },
        winners: [],
        losers: [],
        winnersAsOf: null,
        losersAsOf: null,
        competitors: [],
      });
      const emptyGroup = await payload<ShareGroupData>(
        await link({
          view: "serp_group",
          trackedKeywordGroupId: group.id,
        }),
      );
      expect(emptyGroup.data).toEqual({
        name: "Empty",
        measurementDepth: expect.any(Number),
        summary: {
          keywordCount: 0,
          averagePosition: null,
          top3: 0,
          top10: 0,
          top20: 0,
          top100: 0,
        },
        rows: [],
      });

      const unit = await makeSerpKeyword({
        keyword: "new",
        normalizedKeyword: "new",
      });
      const tracked = await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "new",
        normalizedKeyword: "new",
      });
      const keyword = await payload<ShareKeywordData>(
        await link({ view: "serp_keyword", trackedKeywordId: tracked.id }),
      );
      expect(keyword.updatedAt).toBeNull();
      expect(keyword.data).toEqual({
        keyword: "new",
        location: null,
        language: "de",
        device: "desktop",
        position: null,
        positionUnknown: false,
        checkedDepth: null,
        measurementDepth: expect.any(Number),
        change: null,
        bestPosition: null,
        rankingUrl: null,
        lastMeasuredOn: null,
        history: [],
        features: [],
        results: [],
      });
      await getRedis().flushdb();
      const tracking = await payload<ShareOverviewData>(overview);
      expect(tracking.data.counts.keywordCount).toBe(1);
      /* Tracked but never measured is not "outside the top 100". */
      expect(tracking.data.distribution.current).toBeNull();
      expect(tracking.data.competitors).toEqual([]);
    });
  });
});
