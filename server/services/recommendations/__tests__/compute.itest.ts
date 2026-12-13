import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditFindings,
  auditPages,
  gscDailyPage,
  gscDailyQueryPage,
  pages,
  recommendationCards,
  recommendationSteps,
} from "#server/db/schema.postgres";
import {
  makeAuditRunWithFindings,
  makeCwvRun,
  makeDaily,
  makeDailyPage,
  makeDailyQueryPage,
  makeGscProperty,
  makePage,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { spyOnStatements } from "#server/test/statement-spy";
import type { RecommendationsResponse } from "~~/shared/types/recommendations";

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const NOW = new Date("2026-12-10T12:00:00.000Z");
const LAST_DATA_DAY = "2026-12-09";
const ROOT = "https://www.example.com";

let userId: string;
let projectId: number;
let projectCuid: string;
let propertyId: number;

const day = (offset: number) =>
  new Date(Date.UTC(2026, 11, 9) - offset * 86_400_000)
    .toISOString()
    .slice(0, 10);

async function seedProject() {
  userId = (await makeUser()).id;
  const project = await makeProject({ userId, rootUrl: `${ROOT}/` });
  projectId = project.id;
  projectCuid = project.cuid;
  propertyId = (await makeGscProperty({ projectId, userId })).id;
  await makeDaily({
    propertyId,
    date: LAST_DATA_DAY,
    clicks: 5,
    impressions: 500,
  });
}

/** One audit page the way a completed run stores a fetched content page. */
async function auditPage(runId: number, path: string, values: object = {}) {
  await db.insert(auditPages).values({
    runId,
    url: `${ROOT}${path}`,
    source: "link",
    crawlResult: "fetched",
    statusCode: 200,
    title: "Sehr langer Titel ohne das gesuchte Wort",
    h1Texts: ["Willkommen"],
    wordCount: 120,
    ...values,
  });
}

const loadReport = async () => {
  const { getProjectRecommendations } =
    await import("#server/services/recommendations/report");
  return (await getProjectRecommendations(
    userId,
    projectCuid,
  )) as RecommendationsResponse;
};

describeIntegration("recommendations job", () => {
  let compute: typeof import("../compute").computeProjectRecommendations;

  beforeAll(async () => {
    compute = (await import("../compute")).computeProjectRecommendations;
  });

  beforeEach(async () => {
    await truncateAll();
    await seedProject();
  });

  it("builds cards and steps from Search Console, audit, CWV and SERP data", async () => {
    const pageUrl = `${ROOT}/a`;
    const page = await makePage({ projectId, url: pageUrl, statusCode: 200 });

    // 28 days of impressions at position 8 with no clicks: a reach candidate.
    for (let offset = 0; offset < 28; offset++) {
      await makeDailyQueryPage({
        propertyId,
        date: day(offset),
        query: "schuhe kaufen",
        pageUrl,
        pageId: page.id,
        impressions: 10,
        position: 8,
      });
      await makeDailyPage({
        propertyId,
        date: day(offset),
        pageUrl,
        pageId: page.id,
        clicks: 1,
        impressions: 10,
        position: 8,
      });
    }

    const auditRun = await makeAuditRunWithFindings({
      projectId,
      cuid: "audit-1",
      finishedAt: new Date("2026-12-01T10:00:00Z"),
      findings: [
        {
          checkId: "title-too-long",
          url: pageUrl,
          severity: "warning",
          isNew: true,
        },
        {
          checkId: "thin-content",
          url: pageUrl,
          severity: "warning",
          isNew: true,
        },
        {
          checkId: "missing-title",
          url: `${ROOT}/x`,
          severity: "critical",
          isNew: true,
        },
      ],
    });
    await auditPage(auditRun.id, "/a");

    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-12-05T09:00:00Z"),
      lcp: 4500,
      cls: 0.02,
    });

    // A tracked keyword that fell out of the top 10 between two measurements.
    const serpKeyword = await makeSerpKeyword({
      keyword: "wanderschuhe",
      normalizedKeyword: "wanderschuhe",
    });
    const item = (rank: number) => ({
      rank,
      url: `${ROOT}/wandern`,
      domain: "www.example.com",
      title: "Wandern",
    });
    await makeSerpRanking({
      serpKeywordId: serpKeyword.id,
      date: "2026-12-08",
      items: [item(5)],
    });
    await makeSerpRanking({
      serpKeywordId: serpKeyword.id,
      date: LAST_DATA_DAY,
      items: [item(14)],
    });
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: serpKeyword.id,
      keyword: "wanderschuhe",
      normalizedKeyword: "wanderschuhe",
    });

    const summary = await compute(projectId, NOW);
    expect(summary).toMatchObject({
      hasWindow: true,
      openCards: 1,
      inserted: 1,
    });

    const report = await loadReport();
    expect(report.computedAt).toBe(NOW.toISOString());
    expect(report.window).toEqual({
      startDate: day(27),
      endDate: LAST_DATA_DAY,
    });
    expect(report.hasSearchConsole).toBe(true);

    expect(report.cards).toHaveLength(1);
    const card = report.cards[0]!;
    expect(card).toMatchObject({
      pageUrl,
      pageId: page.cuid,
      basis: "reach",
      possibleClicks: 17,
    });
    expect(card.signals.gsc.queries[0]).toMatchObject({
      query: "schuhe kaufen",
      kind: "reach",
      impressions: 280,
      position: 8,
    });
    expect(card.signals.gsc).toMatchObject({ clicks: 28, impressions: 280 });
    expect(card.signals.serp).toEqual({
      status: "untracked",
      keyword: "schuhe kaufen",
    });
    expect(card.signals.audit).toMatchObject({
      status: "ok",
      runCuid: "audit-1",
      runDate: "2026-12-01",
    });
    expect(card.signals.cwv).toMatchObject({
      status: "ok",
      lcp: { value: 4500, status: "poor" },
    });

    const steps = Object.fromEntries(
      card.steps.map((step) => [step.key, step.status]),
    );
    expect(steps).toEqual({
      "track-top-query": "open",
      "query-in-title": "open",
      "shorten-title": "open",
      "more-internal-links": "open",
      "expand-content": "open",
      "fix-lcp": "open",
    });

    expect(report.rules.fix.map((rule) => rule.key)).toEqual(
      expect.arrayContaining(["fix-left-top-10", "fix-audit-critical"]),
    );
    const leftTop10 = report.rules.fix.find(
      (rule) => rule.key === "fix-left-top-10",
    );
    expect(leftTop10).toMatchObject({
      count: 1,
      params: { keyword: "wanderschuhe", from: 5, to: 14 },
    });
  });

  it("marks shorten-title done with the date of the later audit run", async () => {
    const pageUrl = `${ROOT}/a`;
    await makePage({ projectId, url: pageUrl, statusCode: 200 });
    for (let offset = 0; offset < 14; offset++) {
      await makeDailyQueryPage({
        propertyId,
        date: day(offset),
        query: "schuhe kaufen",
        pageUrl,
        impressions: 10,
        position: 8,
      });
    }
    const first = await makeAuditRunWithFindings({
      projectId,
      finishedAt: new Date("2026-12-01T10:00:00Z"),
      findings: [
        {
          checkId: "title-too-long",
          url: pageUrl,
          severity: "warning",
          isNew: true,
        },
      ],
    });
    await auditPage(first.id, "/a");

    await compute(projectId, new Date("2026-12-09T12:00:00Z"));
    let card = (await loadReport()).cards[0]!;
    expect(
      card.steps.find((step) => step.key === "shorten-title"),
    ).toMatchObject({
      status: "open",
      doneAt: null,
    });

    // A newer run reads the page again and no longer finds the long title.
    const second = await makeAuditRunWithFindings({
      projectId,
      finishedAt: new Date("2026-12-10T08:00:00Z"),
      findings: [],
    });
    await auditPage(second.id, "/a");

    await compute(projectId, NOW);
    card = (await loadReport()).cards[0]!;
    expect(
      card.steps.find((step) => step.key === "shorten-title"),
    ).toMatchObject({
      status: "done",
      doneAt: "2026-12-10",
    });
    // Other steps stay open, so the card is still in "Chancen".
    expect(card.steps.some((step) => step.status === "open")).toBe(true);
  });

  it("leaves a retired step out of open and done cards", async () => {
    const pageUrl = `${ROOT}/a`;
    await makePage({ projectId, url: pageUrl, statusCode: 200 });
    for (let offset = 0; offset < 14; offset++) {
      await makeDailyQueryPage({
        propertyId,
        date: day(offset),
        query: "schuhe kaufen",
        pageUrl,
        impressions: 10,
        position: 8,
      });
    }
    await compute(projectId, NOW);
    const [stored] = await db.select().from(recommendationCards);

    // A card from before the step was retired still holds an open fix-inp, and
    // a done one a done fix-inp.
    await db.insert(recommendationSteps).values({
      cardId: stored!.id,
      stepKey: "fix-inp",
      source: "cwv",
      status: "open",
    });
    const open = (await loadReport()).cards[0]!;
    expect(open.steps.length).toBeGreaterThan(0);
    expect(open.steps.map((step) => step.key)).not.toContain("fix-inp");

    await db
      .update(recommendationSteps)
      .set({ status: "done", doneAt: "2026-12-01" })
      .where(eq(recommendationSteps.cardId, stored!.id));
    await db
      .update(recommendationCards)
      .set({ state: "done", doneAt: "2026-12-01" })
      .where(eq(recommendationCards.id, stored!.id));
    const done = (await loadReport()).done[0]!;
    expect(done.steps.length).toBeGreaterThan(0);
    expect(done.steps.map((step) => step.key)).not.toContain("fix-inp");
  });

  it("creates no reach candidate just outside the position and impression bands", async () => {
    const outside = [
      { path: "/pos-4-9", position: 4.9, impressions: 40 },
      { path: "/pos-20-1", position: 20.1, impressions: 500 },
      { path: "/imp-9", position: 8, impressions: 9 },
    ];
    const inside = [
      { path: "/pos-5", position: 5, impressions: 40 },
      { path: "/pos-20", position: 20, impressions: 500 },
      { path: "/imp-10", position: 8, impressions: 10 },
    ];
    for (const row of [...outside, ...inside]) {
      await makeDailyQueryPage({
        propertyId,
        date: LAST_DATA_DAY,
        query: `query ${row.path}`,
        pageUrl: `${ROOT}${row.path}`,
        impressions: row.impressions,
        position: row.position,
      });
    }

    await compute(projectId, NOW);
    const urls = (await loadReport()).cards.map((card) => card.pageUrl);

    for (const row of outside) expect(urls).not.toContain(`${ROOT}${row.path}`);
    for (const row of inside) expect(urls).toContain(`${ROOT}${row.path}`);
  });

  it("keeps open cards that fall below the cap and adds no more than the cap", async () => {
    const seed = async (index: number, impressions: number) => {
      const url = `${ROOT}/cap${index}`;
      await makePage({ projectId, url, statusCode: 200 });
      await makeDailyQueryPage({
        propertyId,
        date: LAST_DATA_DAY,
        query: `cap query ${index}`,
        pageUrl: url,
        impressions,
        position: 8,
      });
      return url;
    };
    const urls: string[] = [];
    for (let index = 0; index < 20; index++) urls.push(await seed(index, 100));

    await compute(projectId, NOW);
    expect((await loadReport()).cards).toHaveLength(20);

    // A better page pushes one of them out of the top 20 of the candidates.
    const better = await seed(99, 100_000);
    const summary = await compute(projectId, NOW);
    const report = await loadReport();

    expect(summary).toMatchObject({ deleted: 0, doneCards: 0, inserted: 0 });
    expect(report.cards.map((card) => card.pageUrl).sort()).toEqual(
      [...urls].sort(),
    );
    expect(report.cards.map((card) => card.pageUrl)).not.toContain(better);
  });

  it("does not open a card when no step applies", async () => {
    const pageUrl = `${ROOT}/tracked`;
    await makePage({ projectId, url: pageUrl, statusCode: 200 });
    await makeDailyQueryPage({
      propertyId,
      date: LAST_DATA_DAY,
      query: "schon verfolgt",
      pageUrl,
      impressions: 100,
      position: 8,
    });
    const serpKeyword = await makeSerpKeyword({
      keyword: "schon verfolgt",
      normalizedKeyword: "schon verfolgt",
    });
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: serpKeyword.id,
      keyword: "schon verfolgt",
      normalizedKeyword: "schon verfolgt",
    });

    const summary = await compute(projectId, NOW);

    expect(summary).toMatchObject({ openCards: 0, inserted: 0 });
    expect((await loadReport()).cards).toEqual([]);
  });

  it("does not report a top-10 loss for a day without organic results", async () => {
    const serpKeyword = await makeSerpKeyword({
      keyword: "leerer abruf",
      normalizedKeyword: "leerer abruf",
    });
    await makeSerpRanking({
      serpKeywordId: serpKeyword.id,
      date: "2026-12-08",
      items: [
        {
          rank: 3,
          url: `${ROOT}/x`,
          domain: "www.example.com",
          title: "X",
        },
      ],
    });
    await makeSerpRanking({
      serpKeywordId: serpKeyword.id,
      date: LAST_DATA_DAY,
      items: [],
    });
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: serpKeyword.id,
      keyword: "leerer abruf",
      normalizedKeyword: "leerer abruf",
    });

    await compute(projectId, NOW);

    expect(
      (await loadReport()).rules.fix.map((rule) => rule.key),
    ).not.toContain("fix-left-top-10");
  });

  it("keeps judging the stored top query when the top query changes", async () => {
    const pageUrl = `${ROOT}/a`;
    await makePage({ projectId, url: pageUrl, statusCode: 200 });
    const run = await makeAuditRunWithFindings({
      projectId,
      finishedAt: new Date("2026-12-01T10:00:00Z"),
      findings: [],
    });
    await auditPage(run.id, "/a", { title: "Schuhe kaufen im Shop" });
    await makeDailyQueryPage({
      propertyId,
      date: LAST_DATA_DAY,
      query: "wanderstiefel guenstig",
      pageUrl,
      impressions: 100,
      position: 8,
    });

    await compute(projectId, NOW);
    const first = (await loadReport()).cards[0]!;
    expect(
      first.steps.find((step) => step.key === "query-in-title"),
    ).toMatchObject({
      status: "open",
      params: { query: "wanderstiefel guenstig" },
    });

    // Another query takes the lead, one the title already contains.
    await makeDailyQueryPage({
      propertyId,
      date: LAST_DATA_DAY,
      query: "schuhe kaufen",
      pageUrl,
      impressions: 100_000,
      position: 8,
    });
    await compute(projectId, NOW);

    const second = (await loadReport()).cards[0]!;
    expect(
      second.steps.find((step) => step.key === "query-in-title"),
    ).toMatchObject({
      status: "open",
      params: { query: "wanderstiefel guenstig" },
    });
  });

  it("issues the same number of statements for 10 and 1,000 candidate pages", async () => {
    async function seedPages(count: number) {
      const rows = Array.from({ length: count }, (_, index) => {
        const path = `/p${index}`;
        return { path, url: `${ROOT}${path}` };
      });
      const inserted = await db
        .insert(pages)
        .values(
          rows.map((row, index) => ({
            projectId,
            cuid: `bulk-page-${count}-${index}`,
            url: row.url,
            statusCode: 200,
          })),
        )
        .returning({ id: pages.id, url: pages.url });
      const idByUrl = new Map(inserted.map((row) => [row.url, row.id]));
      await db.insert(gscDailyQueryPage).values(
        rows.map((row, index) => ({
          projectGscPropertyId: propertyId,
          date: LAST_DATA_DAY,
          query: `query ${index}`,
          pageUrl: row.url,
          pageId: idByUrl.get(row.url)!,
          clicks: 0,
          impressions: 100 + index,
          ctr: 0,
          position: 8,
          fetchedAt: NOW,
        })),
      );
      await db.insert(gscDailyPage).values(
        rows.map((row) => ({
          projectGscPropertyId: propertyId,
          date: LAST_DATA_DAY,
          pageUrl: row.url,
          pageId: idByUrl.get(row.url)!,
          clicks: 0,
          impressions: 100,
          ctr: 0,
          position: 8,
        })),
      );
      const run = await makeAuditRunWithFindings({
        projectId,
        finishedAt: new Date("2026-12-01T10:00:00Z"),
        findings: [],
      });
      await db.insert(auditPages).values(
        rows.map((row) => ({
          runId: run.id,
          url: row.url,
          source: "link" as const,
          crawlResult: "fetched" as const,
          statusCode: 200,
          title: "Titel",
          h1Texts: ["Titel"],
          wordCount: 500,
        })),
      );
      await db.insert(auditFindings).values(
        rows.map((row) => ({
          runId: run.id,
          projectId,
          checkId: "title-too-long",
          severity: "warning" as const,
          url: row.url,
          value: {},
          isNew: true,
        })),
      );
    }

    async function measure(count: number) {
      await truncateAll();
      await seedProject();
      await seedPages(count);
      const spy = spyOnStatements();
      try {
        const summary = await compute(projectId, NOW);
        return {
          statements: spy.statements.length,
          openCards: summary.openCards,
        };
      } finally {
        spy.stop();
      }
    }

    const small = await measure(10);
    const large = await measure(1000);

    expect(small.openCards).toBe(10);
    expect(large.openCards).toBe(20);
    expect(small.statements).toBeGreaterThan(5);
    expect(large.statements).toBe(small.statements);
  }, 120_000);

  it("computes without Search Console data and removes cards that lost their page", async () => {
    await truncateAll();
    userId = (await makeUser()).id;
    const project = await makeProject({ userId, rootUrl: `${ROOT}/` });
    projectId = project.id;
    projectCuid = project.cuid;

    const summary = await compute(projectId, NOW);
    expect(summary).toMatchObject({ hasWindow: false, openCards: 0 });
    const report = await loadReport();
    expect(report).toMatchObject({
      hasSearchConsole: false,
      window: null,
      cards: [],
      done: [],
    });
    expect(report.computedAt).toBe(NOW.toISOString());
  });
});
