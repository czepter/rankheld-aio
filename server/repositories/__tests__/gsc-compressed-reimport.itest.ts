import { afterAll, beforeAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";

import { db } from "#server/db";
import { upsertGscLevelRows } from "#server/services/gsc/level-upsert";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";

import type { GscLevel } from "#shared/types/gsc";

/**
 * A backfill window is imported again when a job repeats or a property is
 * reconnected, possibly after TimescaleDB compressed its chunks (30 days).
 */

const DAY = "2024-03-05";
const PAGE = "https://example.com/";

const LEVELS: { level: GscLevel; table: string; keys: (n: number) => string[] }[] =
  [
    { level: "daily", table: "gsc_daily", keys: () => [] },
    { level: "daily_query", table: "gsc_daily_query", keys: (n) => [`q${n}`] },
    {
      level: "daily_page",
      table: "gsc_daily_page",
      keys: (n) => [`${PAGE}${n}`],
    },
    {
      level: "daily_query_page",
      table: "gsc_daily_query_page",
      keys: (n) => [`q${n}`, PAGE],
    },
    {
      level: "daily_country",
      table: "gsc_daily_country",
      keys: (n) => [`c${n}`],
    },
    {
      level: "daily_query_country",
      table: "gsc_daily_query_country",
      keys: (n) => [`q${n}`, "deu"],
    },
    {
      level: "daily_page_country",
      table: "gsc_daily_page_country",
      keys: (n) => [`${PAGE}${n}`, "deu"],
    },
  ];

describeIntegration("re-import into compressed chunks", () => {
  let propertyId: number;

  beforeAll(async () => {
    await truncateAll();
    await makeUser({ id: "compress-user", email: "compress@example.com" });
    const project = await makeProject({
      userId: "compress-user",
      cuid: "test-compress",
    });
    propertyId = (await makeGscProperty({ projectId: project.id })).id;
  });

  afterAll(async () => {
    await truncateAll();
  });

  it.each(LEVELS)(
    "updates and adds rows of $level in a compressed chunk",
    async ({ level, table, keys }) => {
      // `daily` has one row per day, so its rows differ by the day.
      const row = (n: number, clicks: number) => ({
        keys: [level === "daily" ? `2024-03-0${5 + n}` : DAY, ...keys(n)],
        clicks,
        impressions: 10,
        ctr: 0.1,
        position: 2,
      });
      await upsertGscLevelRows(level, propertyId, [row(0, 1), row(1, 1)]);
      await db.execute(
        sql.raw(
          `select compress_chunk(chunk, true) from show_chunks('${table}') as chunk`,
        ),
      );
      const [compressed] = await db.execute(
        sql`select count(*)::int as count from timescaledb_information.chunks where hypertable_name = ${table} and is_compressed`,
      );
      expect(compressed!.count).toBeGreaterThan(0);

      await upsertGscLevelRows(level, propertyId, [
        row(0, 5),
        row(1, 5),
        row(2, 5),
      ]);

      const [result] = await db.execute(
        sql.raw(
          `select count(*)::int as rows, sum(clicks)::int as clicks from ${table} where project_gsc_property_id = ${propertyId}`,
        ),
      );
      expect(result).toEqual({ rows: 3, clicks: 15 });
    },
  );
});
