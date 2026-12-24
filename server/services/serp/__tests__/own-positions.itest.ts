import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "#server/db";
import { serpOwnPositions, serpRankings } from "#server/db/schema.postgres";
import { __resetEnvCacheForTests } from "#server/infra/env";
import {
  __resetSerpRawStorageForTests,
  getSerpRawStorage,
} from "#server/infra/serp-raw-storage";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import {
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
  getProjectSerpWindowSummary,
} from "#server/services/serp/trend";
import { loadKeywordWeeks } from "#server/services/notifications/ranking-summary";
import {
  loadTrackedMarkets,
  serpPositionsOf,
  trendOfMarket,
} from "#server/services/performance/serp-tracking";
import { importSerpResult } from "#server/services/serp/import";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import {
  backfillOwnPositionsBatch,
  computeOwnPosition,
  fillOwnPositionsForProject,
  ownPositionRowsForRanking,
} from "#server/services/serp/own-positions";
import { reprocessStoredRawPayload } from "#server/services/serp/reprocess";
import { toItems } from "#server/services/serp/ranking-shapes";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedCompetitor,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { spyOnStatements } from "#server/test/statement-spy";
import {
  ownItemForDomain,
  parseSerpPayload,
} from "#server/workers/lib/serp/dataforseo";

const DOMAIN = "meinshop.de";

/** `YYYY-MM-DD`, `ago` days before the real clock (the readers use "the last 90 days"). */
const day = (ago: number) =>
  new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

type Item = { rank: number; url: string; domain: string; title: string };
const item = (rank: number, domain: string, path = "/"): Item => ({
  rank,
  url: `https://${domain}${path}`,
  domain,
  title: `${domain}${path}`,
});
const other = (rank: number) => item(rank, `other${rank}.example`);

const stored = (serpKeywordId: number) =>
  db
    .select()
    .from(serpOwnPositions)
    .where(eq(serpOwnPositions.serpKeywordId, serpKeywordId))
    .orderBy(asc(serpOwnPositions.domain), asc(serpOwnPositions.date));

const countPositions = async () =>
  (await db.select().from(serpOwnPositions)).length;

async function unitWithTracking(
  projectId: number,
  keyword: string,
  extra: { active?: boolean } = {},
) {
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
  });
  await makeTrackedKeyword({
    projectId,
    serpKeywordId: unit.id,
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency: "high",
    ...extra,
  });
  return unit;
}

describeIntegration("stored own positions", () => {
  describe("the stored value is what ownItemForDomain gives", () => {
    const cases: [string, Item[]][] = [
      ["a plain hit", [other(1), item(4, DOMAIN, "/a")]],
      ["www on the SERP side", [item(3, `www.${DOMAIN}`, "/w")]],
      ["a subdomain of the project", [item(6, `shop.${DOMAIN}`, "/s")]],
      ["not ranking", [other(1), other(2)]],
      ["an empty list", []],
      [
        "two own URLs: the better rank wins, both are listed",
        [other(1), item(9, DOMAIN, "/second"), item(5, DOMAIN, "/first")],
      ],
      [
        "a google goto link is not the own domain",
        [
          {
            rank: 2,
            url: "https://www.google.com/goto?url=https%3A%2F%2Fmeinshop.de%2F",
            domain: "google.com",
            title: "goto",
          },
        ],
      ],
      ["a domain that only ends alike", [item(2, `not${DOMAIN}`)]],
      ["upper case domain on the SERP", [item(7, DOMAIN.toUpperCase(), "/u")]],
    ];

    it.each(cases)("%s", async (_name, items) => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://www.${DOMAIN}/`,
        });
        const unit = await unitWithTracking(project.id, "k");
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: day(1),
          items,
        });

        await backfillOwnPositionsBatch({ dryRun: false, units: 10 });

        const [row] = await stored(unit.id);
        const expected = ownItemForDomain(toItems(items), DOMAIN);
        expect(row).toMatchObject({
          domain: DOMAIN,
          date: day(1),
          rank: expected?.rank ?? null,
          url: expected?.url ?? null,
          title: expected?.title ?? null,
          duplicateUrls: computeOwnPosition(toItems(items), DOMAIN)
            .duplicateUrls,
        });
      });
    });

    it("keeps 'measured, not ranking' (a null rank) as a row of its own", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}`,
        });
        const unit = await unitWithTracking(project.id, "k");
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: day(1),
          items: [other(1)],
        });

        await backfillOwnPositionsBatch({ dryRun: false, units: 10 });

        expect(await stored(unit.id)).toHaveLength(1);
        expect((await stored(unit.id))[0]!.rank).toBeNull();
        // Nothing is "missing" any more, so a second run finds nothing.
        expect(
          await backfillOwnPositionsBatch({ dryRun: true, units: 10 }),
        ).toMatchObject({ positions: 0 });
      });
    });
  });

  describe("when a measurement is stored", () => {
    let storageDir: string;
    beforeAll(async () => {
      storageDir = await mkdtemp(join(tmpdir(), "serp-own-positions-"));
      process.env.SERP_RAW_STORAGE_PATH = storageDir;
      __resetEnvCacheForTests();
      __resetSerpRawStorageForTests();
    });
    afterAll(async () => {
      delete process.env.SERP_RAW_STORAGE_PATH;
      __resetEnvCacheForTests();
      __resetSerpRawStorageForTests();
      await rm(storageDir, { recursive: true, force: true });
    });

    const organic = (rank: number, domain: string, path = "/") => ({
      type: "organic",
      rank_group: rank,
      url: `https://${domain}${path}`,
      domain,
      title: `${domain}${path}`,
    });
    const body = (
      taskId: string,
      serpKeywordId: number,
      items: ReturnType<typeof organic>[],
    ) => ({
      tasks: [
        {
          id: taskId,
          status_code: 20000,
          data: { tag: `run:${serpKeywordId}`, depth: 10 },
          result: [{ datetime: `${day(0)} 04:10:00 +00:00`, items }],
        },
      ],
    });

    it("stores one position for every distinct domain of the projects tracking the unit, paused ones included", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const a = await makeProject({
          userId: owner.id,
          rootUrl: `https://www.${DOMAIN}/`,
        });
        const sameDomain = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}/shop`,
        });
        const b = await makeProject({
          userId: owner.id,
          rootUrl: "https://second.example/",
        });
        const paused = await makeProject({
          userId: owner.id,
          rootUrl: "https://paused.example/",
        });
        const unit = await makeSerpKeyword({
          keyword: "k",
          normalizedKeyword: "k",
        });
        for (const [project, active] of [
          [a, true],
          [sameDomain, true],
          [b, true],
          [paused, false],
        ] as const) {
          await makeTrackedKeyword({
            projectId: project.id,
            serpKeywordId: unit.id,
            keyword: "k",
            normalizedKeyword: "k",
            active,
          });
        }

        const payload = body("task-1", unit.id, [
          organic(1, "other.example"),
          organic(3, `www.${DOMAIN}`, "/a"),
          organic(5, DOMAIN, "/b"),
          organic(8, "second.example", "/x"),
        ]);
        const result = await importSerpResult(payload, JSON.stringify(payload));
        expect(result.ok).toBe(true);

        const rows = await stored(unit.id);
        expect(rows.map((row) => [row.domain, row.rank])).toEqual([
          [DOMAIN, 3],
          ["paused.example", null],
          ["second.example", 8],
        ]);
        const own = rows.find((row) => row.domain === DOMAIN)!;
        expect(own.duplicateUrls).toHaveLength(2);
        // The ranking and its positions were written together.
        expect(
          await db
            .select()
            .from(serpRankings)
            .where(eq(serpRankings.serpKeywordId, unit.id)),
        ).toHaveLength(1);
      });
    });

    it("stores nothing when a better measurement of the day keeps the ranking", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}/`,
        });
        const unit = await unitWithTracking(project.id, "k");
        const ranking = (rank: number, task: string) => ({
          serpKeywordId: unit.id,
          date: day(0),
          items: [item(rank, DOMAIN)],
          features: [],
          featureItems: [],
          aiOverviewSections: null,
          resultCount: 1,
          seResultsCount: null,
          checkUrl: null,
          itemTypes: [],
          spellCorrection: null,
          refinementChips: [],
          topDomain: DOMAIN,
          topDomainRank: rank,
          providerTaskId: task,
          rawStorageKey: null,
        });
        const measurement = (status: string, task: string) => ({
          serpKeywordId: unit.id,
          date: day(0),
          status,
          depthRequested: 20,
          depthFetched: 20,
          pagesRequested: 2,
          pagesOk: 2,
          failedPages: [],
          provider: "dataforseo",
          providerTaskId: task,
          retryCount: 0,
          startedAt: new Date(),
          finishedAt: new Date(),
        });
        const record = async (status: string, rank: number, task: string) => {
          const r = ranking(rank, task);
          await serpMeasurementRepo.recordMeasuredResult({
            ranking: r,
            ownPositions: await ownPositionRowsForRanking(r),
            measurement: measurement(status, task),
            providerTaskId: null,
            measuredAt: new Date(),
          });
        };

        await record("ok", 4, "first");
        await record("partial", 12, "second");

        const rows = await stored(unit.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.rank).toBe(4);
      });
    });

    it("a reprocessed raw payload replaces the stored position, and a stale copy writes nothing", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}/`,
        });
        const unit = await unitWithTracking(project.id, "k");
        const date = day(2);
        const rawStorageKey = `${unit.id}/${date}/task-1.json`;
        const raw = body("task-1", unit.id, [
          organic(1, "other.example"),
          organic(2, DOMAIN, "/new"),
        ]);
        await getSerpRawStorage().setItem(rawStorageKey, JSON.stringify(raw));
        // Stored before the parser read the own result.
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date,
          items: [item(1, "other.example")],
          rawStorageKey,
        });
        await backfillOwnPositionsBatch({ dryRun: false, units: 10 });
        expect((await stored(unit.id))[0]!.rank).toBeNull();

        // Another crawl owns the day: the position stays.
        await reprocessStoredRawPayload({
          serpKeywordId: unit.id,
          date,
          rawStorageKey: "someone-else.json",
        });
        expect((await stored(unit.id))[0]!.rank).toBeNull();

        await reprocessStoredRawPayload({
          serpKeywordId: unit.id,
          date,
          rawStorageKey,
        });
        const [row] = await stored(unit.id);
        expect(row).toMatchObject({ rank: 2, url: `https://${DOMAIN}/new` });
        expect(parseSerpPayload(raw).items).toHaveLength(2);
      });
    });
  });

  describe("filling history", () => {
    it("a project that starts tracking a unit gets the positions of its domain for the stored history", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const first = await makeProject({
          userId: owner.id,
          rootUrl: "https://first.example/",
        });
        const unit = await unitWithTracking(first.id, "k");
        for (const ago of [1, 2, 3]) {
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: day(ago),
            items: [other(1), item(ago + 4, DOMAIN), item(2, "first.example")],
          });
        }
        await backfillOwnPositionsBatch({ dryRun: false, units: 10 });
        expect(await countPositions()).toBe(3);

        const second = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}/`,
        });
        await makeTrackedKeyword({
          projectId: second.id,
          serpKeywordId: unit.id,
          keyword: "k",
          normalizedKeyword: "k",
        });

        expect(await fillOwnPositionsForProject(second.id)).toBe(3);

        const rows = (await stored(unit.id)).filter(
          (row) => row.domain === DOMAIN,
        );
        expect(rows.map((row) => [row.date, row.rank])).toEqual([
          [day(3), 7],
          [day(2), 6],
          [day(1), 5],
        ]);
        // Nothing left, and the first project's rows were not touched.
        expect(await fillOwnPositionsForProject(second.id)).toBe(0);
        expect(await countPositions()).toBe(6);
      });
    });

    it("the backfill is resumable, idempotent and counts without writing in a dry run", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}/`,
        });
        const units = [];
        for (const keyword of ["a", "b", "c"]) {
          const unit = await unitWithTracking(project.id, keyword);
          units.push(unit.id);
          for (const ago of [1, 2]) {
            await makeSerpRanking({
              serpKeywordId: unit.id,
              date: day(ago),
              items: [item(3, DOMAIN)],
            });
          }
        }

        const dry = await backfillOwnPositionsBatch({
          dryRun: true,
          units: 10,
        });
        expect(dry).toEqual({
          dryRun: true,
          units: 3,
          positions: 6,
          nextCursor: null,
        });
        expect(await countPositions()).toBe(0);

        const first = await backfillOwnPositionsBatch({
          dryRun: false,
          units: 2,
        });
        expect(first).toMatchObject({ units: 2, positions: 4 });
        expect(first.nextCursor).toBe(units[1]);
        const second = await backfillOwnPositionsBatch({
          dryRun: false,
          units: 2,
          cursor: first.nextCursor!,
        });
        expect(second).toMatchObject({ units: 1, positions: 2 });
        expect(second.nextCursor).toBeNull();
        expect(await countPositions()).toBe(6);

        const again = await backfillOwnPositionsBatch({
          dryRun: false,
          units: 10,
        });
        expect(again.positions).toBe(0);
        expect(await countPositions()).toBe(6);
      });
    });
  });

  describe("the readers give the same answer before and after the backfill", () => {
    it("listing, trend, window summary, latest day, weekly ranks, positions of a keyword and market trends", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://www.${DOMAIN}/`,
        });
        await makeTrackedCompetitor({
          projectId: project.id,
          domain: "rival.example",
        });

        const ranksByKeyword: Record<string, (number | null)[]> = {
          alpha: [5, 7, null, 9, 9],
          beta: [12, 12, 15, null, null],
          gamma: [3, 3, 4, 4, 2],
        };
        const units: Record<string, number> = {};
        for (const [keyword, ranks] of Object.entries(ranksByKeyword)) {
          const unit = await unitWithTracking(project.id, keyword);
          units[keyword] = unit.id;
          for (const [ago, rank] of ranks.entries()) {
            await makeSerpRanking({
              serpKeywordId: unit.id,
              date: day(ago),
              items: [
                other(1),
                item(2, "rival.example"),
                ...(rank === null
                  ? []
                  : [
                      item(rank, ago % 2 ? `www.${DOMAIN}` : DOMAIN, `/${ago}`),
                      ...(ago === 0 ? [item(rank + 5, DOMAIN, "/dup")] : []),
                    ]),
              ],
              features: ago === 0 ? ["people_also_ask"] : [],
              fetchedAt: new Date(Date.now() - ago * 86_400_000),
            });
          }
        }

        const window = { startDate: day(30), endDate: day(0) };
        const readAll = async () => {
          const markets = await loadTrackedMarkets({
            id: project.id,
            domain: DOMAIN,
          });
          return {
            listing: await listTrackedKeywordDtos(project.id, DOMAIN),
            trend: await getProjectSerpTrend(
              project.id,
              DOMAIN,
              window.startDate,
              window.endDate,
            ),
            summary: await getProjectSerpWindowSummary(
              project.id,
              DOMAIN,
              window.startDate,
              window.endDate,
            ),
            latest: await getProjectSerpLatestDayBreakdown(
              project.id,
              DOMAIN,
              window.startDate,
              window.endDate,
            ),
            weeks: await loadKeywordWeeks(
              project.id,
              DOMAIN,
              { startDate: day(3), endDate: day(0) },
              { startDate: day(7), endDate: day(4) },
            ),
            positions: await serpPositionsOf(
              { id: project.id, domain: DOMAIN },
              "alpha",
              window,
              null,
            ),
            marketTrends: markets.markets.map((market) =>
              trendOfMarket(market, markets, day(30)),
            ),
          };
        };

        const before = await readAll();
        expect(await countPositions()).toBe(0);
        // Not vacuous: positions, a competitor and a duplicate URL are in it.
        expect(before.listing.find((k) => k.keyword === "alpha")).toMatchObject(
          { position: 5, previousPosition: 7, change: 2 },
        );
        expect(
          before.listing.find((k) => k.keyword === "alpha")!
            .cannibalizationUrls,
        ).toHaveLength(2);
        expect(
          before.listing.find((k) => k.keyword === "alpha")!.competitors,
        ).toMatchObject({ onSerp: 1 });

        await backfillOwnPositionsBatch({ dryRun: false, units: 10 });
        expect(await countPositions()).toBe(15);

        const spy = spyOnStatements();
        let after: Awaited<ReturnType<typeof readAll>>;
        try {
          after = await readAll();
        } finally {
          spy.stop();
        }
        expect(after).toEqual(before);

        // With the positions stored, the top 100 is read for the competitor
        // view of the two newest days only, never for the rest of the window.
        const itemReads = spy.statements.filter(
          (statement) =>
            statement.includes('"items"') &&
            statement.includes('from "serp_rankings"'),
        );
        expect(itemReads.length).toBeGreaterThan(0);
        for (const statement of itemReads) {
          expect(statement).toContain("IN (");
        }
      });
    });
  });

  describe("a day without a stored position", () => {
    it("is computed from its items for exactly that day, the others are read as stored", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        // Rank 99 below is only visible to an account measured that deep.
        await quotaRepo.upsertSerpDepth(owner.id, 100, owner.id);
        const project = await makeProject({
          userId: owner.id,
          rootUrl: `https://${DOMAIN}/`,
        });
        const unit = await unitWithTracking(project.id, "k");
        for (const [ago, rank] of [
          [0, 3],
          [1, 4],
        ] as const) {
          await makeSerpRanking({
            serpKeywordId: unit.id,
            date: day(ago),
            items: [item(rank, DOMAIN)],
          });
        }
        await backfillOwnPositionsBatch({ dryRun: false, units: 10 });
        // A day stored after the backfill, before its positions were written.
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date: day(2),
          items: [item(8, DOMAIN)],
        });
        // The stored value wins over the items for a day that has one.
        await db
          .update(serpOwnPositions)
          .set({ rank: 99 })
          .where(
            and(
              eq(serpOwnPositions.serpKeywordId, unit.id),
              eq(serpOwnPositions.date, day(1)),
            ),
          );

        const [dto] = await listTrackedKeywordDtos(project.id, DOMAIN);
        expect(dto).toMatchObject({ position: 3, previousPosition: 99 });
        const positions = await serpPositionsOf(
          { id: project.id, domain: DOMAIN },
          "k",
          { startDate: day(5), endDate: day(0) },
          null,
        );
        expect(positions.desktop).toEqual([
          { date: day(2), position: 8 },
          { date: day(1), position: 99 },
          { date: day(0), position: 3 },
        ]);
      });
    });
  });
});
