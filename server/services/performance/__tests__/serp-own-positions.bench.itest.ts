// Timing of the SERP reads on a realistic project: 300 daily-tracked keywords
// (a third also on mobile) with 90 days of full top-100 rankings each.
//
// Off by default so CI does not pay for the seeding: run it with
//   SERP_BENCH=1 pnpm vitest run --project integration serp-own-positions.bench
// against a throwaway *_test database. SERP_BENCH_RUNS sets the repetitions;
// SERP_BENCH_BACKFILL=0 skips the own-position backfill, which times the
// fallback that computes every day from its items.
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "#server/db";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import {
  loadTrackedMarkets,
  trendOfMarket,
} from "#server/services/performance/serp-tracking";
import { backfillOwnPositionsBatch } from "#server/services/serp/own-positions";
import { getProjectSerpOpportunities } from "#server/services/performance/serp-opportunities";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const DOMAIN = "bench.example.com";
const KEYWORDS = 300;
const DAYS = 90;
const RUNS = Number(process.env.SERP_BENCH_RUNS) || 5;

const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

const time = async (label: string, fn: () => Promise<unknown>) => {
  await fn(); // warm-up: plan cache, connection, JIT
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  const line = `[bench] ${label}: median ${median(samples).toFixed(0)} ms, min ${Math.min(...samples).toFixed(0)} ms, max ${Math.max(...samples).toFixed(0)} ms (n=${RUNS})`;
  process.stderr.write(`${line}\n`);
  return median(samples);
};

/**
 * One project, 300 keywords on desktop and 100 of them also on mobile, every
 * unit measured every day of the last 90 days with a 100-item organic list. The
 * own domain sits at a rank that drifts with the day, is absent on some days
 * and shows up with a second URL on a few.
 */
const seed = async () => {
  const owner = await makeUser({ id: "bench-owner" });
  const project = await makeProject({
    userId: owner.id,
    cuid: "bench-project",
    rootUrl: `https://${DOMAIN}`,
  });

  await db.execute(sql`
    INSERT INTO serp_keywords (cuid, keyword, normalized_keyword, location_code,
      language_code, device, fetch_frequency)
    SELECT 'bench-unit-' || k || '-' || d.device, 'keyword ' || k, 'keyword ' || k,
      2276, 'de', d.device, 'high'
    FROM generate_series(1, ${KEYWORDS}) k
    CROSS JOIN (VALUES ('desktop'), ('mobile')) AS d(device)
    WHERE d.device = 'desktop' OR k % 3 = 0
  `);
  await db.execute(sql`
    INSERT INTO tracked_keywords (cuid, project_id, serp_keyword_id, keyword,
      normalized_keyword, fetch_frequency)
    SELECT 'bench-tracked-' || s.id, ${project.id}, s.id, s.keyword,
      s.normalized_keyword, 'high'
    FROM serp_keywords s
  `);
  await db.execute(sql`
    INSERT INTO serp_rankings (serp_keyword_id, date, top_domain, top_domain_rank,
      items, features, result_count, fetched_at)
    SELECT s.id, (current_date - g.ago)::date, 'site0.example.org', 1,
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'rank', r,
            'url', 'https://' || x.domain || '/page/' || (s.id % 17) || '/' || r,
            'domain', x.domain,
            'title', 'Result ' || r || ' for keyword ' || s.id || ' on ' || x.domain,
            'description', 'A description of about twenty words that a result page carries so that the stored row has a realistic weight for this benchmark.',
            'breadcrumb', x.domain || ' > page > ' || r,
            'rankAbsolute', r + (r / 10),
            'isFeaturedSnippet', false,
            'highlighted', jsonb_build_array('keyword'),
            'links', '[]'::jsonb
          )
          ORDER BY r
        )
        FROM generate_series(1, 100) r
        CROSS JOIN LATERAL (
          SELECT CASE
            WHEN r = own.rank THEN ${DOMAIN}::text
            WHEN r = own.second THEN 'blog.' || ${DOMAIN}::text
            ELSE 'site' || ((r * 7 + s.id) % 400) || '.example.org'
          END AS domain
        ) x
      ),
      ARRAY['people_also_ask'], 100, now() - (g.ago || ' days')::interval
    FROM serp_keywords s
    CROSS JOIN generate_series(0, ${DAYS - 1}) AS g(ago)
    CROSS JOIN LATERAL (
      SELECT
        CASE WHEN (s.id + g.ago) % 11 = 0 THEN 0
             ELSE 1 + ((s.id * 7 + g.ago * 3) % 30) END AS rank,
        CASE WHEN (s.id + g.ago) % 13 = 0 THEN 40 + (s.id % 50) ELSE 0 END AS second
    ) own
  `);
  await db.execute(sql`ANALYZE serp_rankings`);
  return { owner, project };
};

const suite =
  process.env.SERP_BENCH === "1" ? describeIntegration : describe.skip;

suite("SERP reads on 300 keywords x 90 days", () => {
  it("times the Striking Distance SERP part, the SERP-Keywords tab and the tracking list", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await seed();
      if (process.env.SERP_BENCH_BACKFILL !== "0") {
        const started = performance.now();
        let cursor: number | undefined;
        let positions = 0;
        for (;;) {
          const batch = await backfillOwnPositionsBatch({
            dryRun: false,
            units: 50,
            cursor,
          });
          positions += batch.positions;
          if (batch.nextCursor === null) break;
          cursor = batch.nextCursor;
        }
        process.stderr.write(
          `[bench] backfill: ${positions} positions in ${(performance.now() - started).toFixed(0)} ms\n`,
        );
      }
      const loadMarkets = async () => {
        const loaded = await loadTrackedMarkets({
          id: project.id,
          domain: DOMAIN,
        });
        for (const market of loaded.markets) {
          trendOfMarket(market, loaded, "1970-01-01");
        }
        return loaded;
      };

      const loaded = await loadMarkets();
      expect(loaded.markets.length).toBe(KEYWORDS);

      await time(
        "Striking Distance SERP part (loadTrackedMarkets + trend)",
        loadMarkets,
      );
      await time("getProjectSerpOpportunities", () =>
        getProjectSerpOpportunities(owner.id, project.cuid),
      );
      await time("SERP-tracking list (listTrackedKeywordDtos)", () =>
        listTrackedKeywordDtos(project.id, DOMAIN),
      );
    });
  }, 900_000);
});
