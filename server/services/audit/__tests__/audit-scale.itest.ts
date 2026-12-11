/**
 * The two timing targets of a 10,000-page run: judging it takes under 60 s,
 * and a filtered list of its pages comes back in under 500 ms.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { db } from "#server/db";
import { auditFindings, auditRuns } from "#server/db/schema.postgres";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { spyOnStatements } from "#server/test/statement-spy";

const { evaluateRun } = await import("#server/services/audit/checks/evaluate");
const results = await import("#server/services/audit/results");

const PAGES = 10_000;
const LINKS_PER_PAGE = 20;
const ORIGIN = "https://www.example.com";
const AUDIT_TABLES = ["audit_pages", "audit_links", "audit_findings"];

let userId: string;
let projectId: number;
let projectCuid: string;
let propertyId: number;

/**
 * A finished run of a site with something for the page, group, link, redirect
 * and orphan rules to find, written with set statements.
 */
async function seedRun(size = PAGES) {
  const [run] = await db
    .insert(auditRuns)
    .values({
      projectId,
      status: "completed",
      stopReason: "finished",
      trigger: "manual",
      isComplete: true,
      pagesCrawled: size,
      startUrl: `${ORIGIN}/p1`,
      options: {
        startUrl: `${ORIGIN}/p1`,
        maxPages: size,
        renderJavascript: false,
        excludePaths: [],
        lighthouse: "off",
      },
    })
    .returning();

  await db.execute(sql`
    INSERT INTO audit_pages (
      run_id, url, page_id, source, crawl_result, status_code, redirect_to,
      content_type, response_time_ms, title, meta_description, h1_count,
      word_count, content_hash, image_count, images_missing_alt,
      internal_link_count, external_link_count, click_depth,
      inbound_internal_links
    )
    SELECT
      ${run!.id}, ${ORIGIN} || '/p' || n, p.id,
      CASE WHEN n = 1 THEN 'start' ELSE 'link' END,
      CASE WHEN n % 50 = 0 THEN 'redirected'
           WHEN n % 97 = 0 THEN 'error_http' ELSE 'fetched' END,
      CASE WHEN n % 50 = 0 THEN 301 WHEN n % 97 = 0 THEN 404 ELSE 200 END,
      CASE WHEN n % 50 = 0 THEN ${ORIGIN} || '/p' || (n - 1) END,
      'text/html', 100 + n % 2000,
      CASE WHEN n % 101 = 0 THEN '' ELSE 'The title of page ' || n % 4000 END,
      'A description that is long enough to pass the length rules ' || n % 3000,
      CASE WHEN n % 41 = 0 THEN 0 ELSE 1 END,
      n % 700, md5((n % 9000)::text), 5, n % 7 / 6, ${LINKS_PER_PAGE}, 1,
      1 + n % 6, CASE WHEN n % 500 = 0 THEN 0 ELSE 3 END
    FROM generate_series(1, ${size}) AS n
    LEFT JOIN pages p ON p.project_id = ${projectId}
      AND p.url = ${ORIGIN} || '/p' || n
  `);
  await db.execute(sql`
    INSERT INTO audit_links (run_id, from_page_id, to_url, to_page_id, anchor)
    SELECT ${run!.id}, source.id, target.url, target.id, 'a link'
    FROM (
      SELECT id, row_number() OVER (ORDER BY id) AS n
      FROM audit_pages WHERE run_id = ${run!.id}
    ) source
    CROSS JOIN generate_series(1, ${LINKS_PER_PAGE}) AS step
    JOIN (
      SELECT id, url, row_number() OVER (ORDER BY id) AS n
      FROM audit_pages WHERE run_id = ${run!.id}
    ) target ON target.n = 1 + (source.n + step * 37) % ${size}
  `);
  return run!;
}

describeIntegration("a 10,000-page audit", () => {
  let first: typeof auditRuns.$inferSelect;
  let second: typeof auditRuns.$inferSelect;

  beforeAll(async () => {
    await truncateAll();
    userId = (await makeUser()).id;
    const project = await makeProject({ userId, rootUrl: `${ORIGIN}/` });
    projectId = project.id;
    projectCuid = project.cuid;
    propertyId = (await makeGscProperty({ projectId, userId })).id;
    // Half the pages are known to Rankheld, with four weeks of clicks.
    await db.execute(sql`
      INSERT INTO pages (cuid, project_id, url)
      SELECT 'scale-page-' || n, ${projectId}, ${ORIGIN} || '/p' || n
      FROM generate_series(1, ${PAGES / 2}) AS n
    `);
    await db.execute(sql`
      INSERT INTO gsc_daily_page (
        project_gsc_property_id, date, page_url, page_id, clicks,
        impressions, ctr, position
      )
      SELECT ${propertyId}, current_date - day, p.url, p.id, 1, 10, 0.1, 5
      FROM pages p CROSS JOIN generate_series(1, 28) AS day
      WHERE p.project_id = ${projectId}
    `);

    // The planner at its worst: its statistics know an older run and nothing of
    // the two that follow, as before the next automatic analyze.
    for (const table of AUDIT_TABLES) {
      await db.execute(
        sql.raw(`ALTER TABLE ${table} SET (autovacuum_enabled = false)`),
      );
    }
    await evaluateRun(await seedRun(500));
    await db.execute(sql.raw(`ANALYZE ${AUDIT_TABLES.join(", ")}`));

    // The run before, so the timed one also has something to compare with.
    first = await seedRun();
    const { findings } = await evaluateRun(first);
    await db
      .update(auditRuns)
      .set({ summary: { findings } as never })
      .where(eq(auditRuns.id, first.id));
    second = await seedRun();
  }, 300_000);

  afterAll(async () => {
    for (const table of AUDIT_TABLES) {
      await db.execute(
        sql.raw(`ALTER TABLE ${table} RESET (autovacuum_enabled)`),
      );
    }
  }, 60_000);

  it("is judged and compared within 60 s", async () => {
    const spy = spyOnStatements();
    const started = performance.now();
    const evaluation = await evaluateRun(second);
    const seconds = (performance.now() - started) / 1000;
    spy.stop();

    process.stdout.write(
      `[scale] evaluateRun: ${seconds.toFixed(1)} s, ${evaluation.findings.total} findings\n`,
    );
    expect(seconds).toBeLessThan(60);
    expect(evaluation.findings.total).toBeGreaterThan(1_000);
    expect(evaluation.comparison?.totals.open).toBe(evaluation.findings.total);
    // Nothing reads the pages, links or findings of every run.
    const unbound = spy.statements.filter(
      (statement) =>
        /\baudit_(pages|links|findings)\b/.test(statement) &&
        !/^analyze\b/i.test(statement.trim()) &&
        !/\brun_id\b/.test(statement),
    );
    expect(unbound).toEqual([]);
    const [{ total }] = (await db
      .select({ total: sql<number>`count(*)::int` })
      .from(auditFindings)
      .where(eq(auditFindings.runId, second.id))) as [{ total: number }];
    expect(total).toBe(evaluation.findings.total);
  }, 180_000);

  it("lists the pages under 150 words within 500 ms", async () => {
    const times: number[] = [];
    let page;
    // The median of five: one slow answer on a busy machine says nothing.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const started = performance.now();
      page = await results.listAuditPages(userId, projectCuid, second.cuid, {
        limit: 50,
        filters: { words: "thin" },
      });
      times.push(performance.now() - started);
    }
    const median = [...times].sort((a, b) => a - b)[2]!;

    process.stdout.write(
      `[scale] pages filter: median ${median.toFixed(0)} ms, runs ${times.map((ms) => ms.toFixed(0)).join(", ")} ms\n`,
    );
    expect(page!.pages).toHaveLength(50);
    expect(page!.pages.every((row) => row.wordCount! < 150)).toBe(true);
    expect(page!.total).toBeGreaterThan(1_000);
    expect(median).toBeLessThan(500);
  }, 60_000);
});
