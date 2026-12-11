import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { db } from "#server/db";
import { serpRankings } from "#server/db/schema.postgres";
import { __resetEnvCacheForTests } from "#server/infra/env";
import {
  __resetSerpRawStorageForTests,
  getSerpRawStorage,
} from "#server/infra/serp-raw-storage";
import {
  reprocessRawBatch,
  reprocessStoredRawPayload,
} from "#server/services/serp/reprocess";
import { makeSerpKeyword, makeSerpRanking } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { parseSerpPayload } from "#server/workers/lib/serp/dataforseo";

const payload = {
  tasks: [
    {
      id: "task-1",
      status_code: 20000,
      result: [
        {
          items: [
            {
              type: "organic",
              rank_group: 1,
              url: "https://mine.example/a",
              domain: "mine.example",
              title: "Mine",
            },
            {
              type: "compare_sites",
              rank_group: 1,
              rank_absolute: 2,
              items: [
                {
                  type: "compare_sites_element",
                  title: "Rival",
                  url: "https://www.rival.example/",
                  source: "rival.example",
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

/** A row as the parser from before the block stored it: no featureItems. */
async function storedRow(
  serpKeywordId: number,
  date: string,
  raw: unknown = payload,
) {
  const rawStorageKey = `${serpKeywordId}/${date}/task-1.json`;
  if (raw !== null) {
    await getSerpRawStorage().setItem(rawStorageKey, JSON.stringify(raw));
  }
  await makeSerpRanking({
    serpKeywordId,
    date,
    items: parseSerpPayload(payload).items,
    providerTaskId: "task-1",
    rawStorageKey,
    fetchedAt: new Date(`${date}T04:12:34.567Z`),
  });
  return { serpKeywordId, date, rawStorageKey };
}

async function snapshot(serpKeywordId: number) {
  return db
    .select({
      date: serpRankings.date,
      items: sql<string>`${serpRankings.items}::text`,
      fetchedAt: sql<string>`${serpRankings.fetchedAt}::text`,
      featureItems: serpRankings.featureItems,
      features: serpRankings.features,
    })
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, serpKeywordId))
    .orderBy(serpRankings.date);
}

const unit = () => makeSerpKeyword({ keyword: "k", normalizedKeyword: "k" });

describeIntegration("reprocess stored raw SERP payloads", () => {
  let base: string;
  const previousBase = process.env.SERP_RAW_BASE;

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), "serp-raw-"));
    process.env.SERP_RAW_BASE = base;
    __resetEnvCacheForTests();
    __resetSerpRawStorageForTests();
  });

  afterAll(async () => {
    if (previousBase === undefined) delete process.env.SERP_RAW_BASE;
    else process.env.SERP_RAW_BASE = previousBase;
    __resetEnvCacheForTests();
    __resetSerpRawStorageForTests();
    await rm(base, { recursive: true, force: true });
  });

  it("fills in compare_sites and leaves items and fetchedAt byte-identical", async () => {
    await withCleanDb(async () => {
      const { id } = await unit();
      const row = await storedRow(id, "2026-09-01");
      const [before] = await snapshot(id);

      await expect(reprocessStoredRawPayload(row)).resolves.toMatchObject({
        ok: true,
      });

      const [after] = await snapshot(id);
      expect(after!.features).toContain("compare_sites");
      expect(after!.featureItems).toEqual([
        expect.objectContaining({
          type: "compare_sites",
          domain: "rival.example",
        }),
      ]);
      expect(after!.items).toBe(before!.items);
      expect(after!.fetchedAt).toBe(before!.fetchedAt);
    });
  });

  it("fills in the AI overview's wording from the stored copy", async () => {
    await withCleanDb(async () => {
      const { id } = await unit();
      const withOverview = structuredClone(payload);
      (withOverview.tasks[0]!.result[0]!.items as unknown[]).push({
        type: "ai_overview",
        items: [
          {
            type: "ai_overview_element",
            text: "Antwort",
            references: [
              {
                url: "https://rival.example/p",
                domain: "rival.example",
                text: "Passage",
              },
            ],
          },
        ],
      });
      const row = await storedRow(id, "2026-09-01", withOverview);

      await reprocessStoredRawPayload(row);

      const [after] = await db
        .select({
          sections: serpRankings.aiOverviewSections,
          featureItems: serpRankings.featureItems,
        })
        .from(serpRankings)
        .where(eq(serpRankings.serpKeywordId, id));
      expect(after!.sections).toEqual([
        {
          title: null,
          text: "Antwort",
          sourceUrls: ["https://rival.example/p"],
        },
      ]);
      expect(after!.featureItems).toContainEqual(
        expect.objectContaining({ type: "ai_overview", passage: "Passage" }),
      );
    });
  });

  it("writes nothing in a dry run and reports what it would do", async () => {
    await withCleanDb(async () => {
      const { id } = await unit();
      await storedRow(id, "2026-09-01");
      await storedRow(id, "2026-09-02", null);
      await storedRow(id, "2026-09-03", { tasks: [] });
      const before = await snapshot(id);

      await expect(
        reprocessRawBatch({ dryRun: true, limit: 10 }),
      ).resolves.toEqual({
        dryRun: true,
        processed: 3,
        updated: 1,
        withCompareSites: 1,
        rawMissing: 1,
        parseError: 0,
        noResults: 1,
        nextCursor: null,
      });
      expect(await snapshot(id)).toEqual(before);
    });
  });

  it("leaves a day alone that a newer crawl has taken over", async () => {
    await withCleanDb(async () => {
      const { id } = await unit();
      const row = await storedRow(id, "2026-09-01");
      await db
        .update(serpRankings)
        .set({ rawStorageKey: `${id}/2026-09-01/task-2.json` })
        .where(eq(serpRankings.serpKeywordId, id));
      const before = await snapshot(id);

      await reprocessStoredRawPayload(row);

      expect(await snapshot(id)).toEqual(before);
    });
  });

  it("never blanks a stored SERP from a copy without results", async () => {
    await withCleanDb(async () => {
      const { id } = await unit();
      const row = await storedRow(id, "2026-09-01", { tasks: [] });
      const before = await snapshot(id);

      await expect(reprocessStoredRawPayload(row)).resolves.toEqual({
        ok: false,
        reason: "no-results",
      });
      expect(await snapshot(id)).toEqual(before);
    });
  });

  it("works through the rows from since in batches with a resume cursor", async () => {
    await withCleanDb(async () => {
      const { id } = await unit();
      for (const date of [
        "2026-08-31",
        "2026-09-01",
        "2026-09-02",
        "2026-09-03",
      ]) {
        await storedRow(id, date);
      }
      const options = { dryRun: false, since: "2026-09-01", limit: 2 };

      const first = await reprocessRawBatch(options);
      expect(first).toMatchObject({
        processed: 2,
        updated: 2,
        nextCursor: `${id}:2026-09-02`,
      });

      const second = await reprocessRawBatch({
        ...options,
        cursor: first.nextCursor!,
      });
      expect(second).toMatchObject({
        processed: 1,
        updated: 1,
        nextCursor: null,
      });

      const enriched = (await snapshot(id)).map((row) =>
        row.features.includes("compare_sites"),
      );
      expect(enriched).toEqual([false, true, true, true]);
    });
  });
});
