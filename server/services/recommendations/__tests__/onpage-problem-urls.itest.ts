import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import {
  auditLinks,
  auditPages,
  pageInspectionEvents,
  pages,
  recommendationRules,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";
import {
  makeAuditRunWithFindings,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

const ROOT = "https://www.example.com";
const NOW = new Date();

let userId: string;
let projectId: number;
let projectCuid: string;

async function auditPage(runId: number, path: string, values: object = {}) {
  const [row] = await db
    .insert(auditPages)
    .values({
      runId,
      url: `${ROOT}${path}`,
      source: "link",
      crawlResult: "fetched",
      statusCode: 200,
      ...values,
    })
    .returning();
  return row!;
}

async function link(
  runId: number,
  from: { id: number },
  path: string,
  anchor = "",
) {
  await db.insert(auditLinks).values({
    runId,
    fromPageId: from.id,
    toUrl: `${ROOT}${path}`,
    anchor,
  });
}

/** Seven 4xx, one 5xx and one healthy page. */
async function seedPages() {
  for (let index = 1; index <= 6; index++) {
    await makePage({
      projectId,
      url: `${ROOT}/gone-${index}`,
      statusCode: 404,
    });
  }
  await makePage({ projectId, url: `${ROOT}/forbidden`, statusCode: 410 });
  await makePage({
    projectId,
    url: `${ROOT}/broken`,
    statusCode: 500,
    lastStatusCheckAt: new Date("2026-12-01T08:30:00.000Z"),
  });
  await makePage({ projectId, url: `${ROOT}/fine`, statusCode: 200 });
}

describeIntegration("on-page problem URLs", () => {
  let compute: typeof import("../compute").computeProjectRecommendations;
  let list: typeof import("../onpage-problem-urls").listOnpageProblemUrls;
  let report: typeof import("../report").getProjectRecommendations;

  beforeAll(async () => {
    compute = (await import("../compute")).computeProjectRecommendations;
    list = (await import("../onpage-problem-urls")).listOnpageProblemUrls;
    report = (await import("../report")).getProjectRecommendations;
  });

  beforeEach(async () => {
    await truncateAll();
    userId = (await makeUser()).id;
    const project = await makeProject({ userId, rootUrl: `${ROOT}/` });
    projectId = project.id;
    projectCuid = project.cuid;
  });

  const httpRule = async () =>
    (await report(userId, projectCuid)).rules.fix.find(
      (rule) => rule.key === "fix-http-errors",
    )!;

  it("lists as many URLs as the recommendation counts, also after pages changed", async () => {
    await seedPages();
    await compute(projectId, NOW);

    // Later checks: one page recovers, another one breaks.
    await db
      .update(pages)
      .set({ statusCode: 200 })
      .where(eq(pages.url, `${ROOT}/gone-1`));
    await db
      .update(pages)
      .set({ statusCode: 404 })
      .where(eq(pages.url, `${ROOT}/fine`));

    const rule = await httpRule();
    const all = await list(userId, projectCuid, { problem: "httpError" });
    expect(all).toMatchObject({
      basis: "recommendation",
      computedAt: NOW.toISOString(),
      recommendation: { rule: "fix-http-errors", count: 8 },
      total: 8,
      nextOffset: null,
    });
    expect(rule.count).toBe(8);
    expect(all.urls.map((row) => row.url)).toContain(`${ROOT}/gone-1`);
    expect(all.urls.map((row) => row.url)).not.toContain(`${ROOT}/fine`);

    const client = await list(userId, projectCuid, { problem: "clientError" });
    expect(client.total).toBe(rule.params.clientErrors);
    expect(client.recommendation?.count).toBe(7);
    const server = await list(userId, projectCuid, { problem: "serverError" });
    expect(server.total).toBe(rule.params.serverErrors);
    expect(server.urls[0]).toMatchObject({
      url: `${ROOT}/broken`,
      statusCode: 500,
      checkedAt: "2026-12-01T08:30:00.000Z",
    });
    expect(
      (await list(userId, projectCuid, { problem: "notFound" })).total,
    ).toBe(6);
  });

  it("pages through the whole list", async () => {
    await seedPages();
    await compute(projectId, NOW);

    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page: Awaited<ReturnType<typeof list>> = await list(
        userId,
        projectCuid,
        { problem: "httpError", limit: 3, offset },
      );
      seen.push(...page.urls.map((row) => row.url));
      offset = page.nextOffset;
    }
    expect(new Set(seen).size).toBe(8);
    expect(seen).toHaveLength(8);
  });

  it("names where each URL comes from and marks the ones without a source", async () => {
    await seedPages();
    await compute(projectId, NOW);
    const run = await makeAuditRunWithFindings({
      projectId,
      finishedAt: new Date("2026-12-01T10:00:00Z"),
    });
    const home = await auditPage(run.id, "/");
    const story = await auditPage(run.id, "/story");
    await auditPage(run.id, "/old", {
      crawlResult: "redirected",
      statusCode: 301,
      redirectTo: `${ROOT}/gone-2`,
    });
    await link(run.id, home, "/gone-1", "Galerie");
    await link(run.id, story, "/gone-1");
    await link(run.id, home, "/old", "Alt");
    await db.insert(sitemapUrlMembershipEvents).values({
      projectId,
      sitemapId: `${ROOT}/sitemap.xml`,
      pageUrl: `${ROOT}/gone-3`,
      event: "added",
      capturedAt: NOW,
    });
    const [inspected] = await db
      .select()
      .from(pages)
      .where(eq(pages.url, `${ROOT}/gone-4`));
    await db.insert(pageInspectionEvents).values({
      pageId: inspected!.id,
      projectId,
      capturedAt: NOW,
      source: "mcp",
      referringUrls: ["https://elsewhere.example.org/post"],
    });

    const result = await list(userId, projectCuid, { problem: "httpError" });
    expect(result.linkSources).toEqual({
      status: "ok",
      auditRunDate: "2026-12-01",
    });
    const of = (path: string) =>
      result.urls.find((row) => row.url === `${ROOT}${path}`)!;

    expect(of("/gone-1")).toMatchObject({
      statusCode: 404,
      linkedFrom: [
        { url: `${ROOT}/`, anchor: "Galerie" },
        { url: `${ROOT}/story`, anchor: "" },
      ],
      linkedFromCount: 2,
      sourceKnown: true,
    });
    expect(of("/gone-2")).toMatchObject({
      redirectedFrom: [`${ROOT}/old`],
      linkedFrom: [{ url: `${ROOT}/`, anchor: "Alt", via: `${ROOT}/old` }],
      sourceKnown: true,
    });
    expect(of("/gone-3")).toMatchObject({
      inSitemaps: [`${ROOT}/sitemap.xml`],
      sourceKnown: true,
    });
    expect(of("/gone-4")).toMatchObject({
      googleReferringUrls: ["https://elsewhere.example.org/post"],
      sourceKnown: true,
    });
    expect(of("/gone-5")).toMatchObject({
      linkedFrom: [],
      linkedFromCount: 0,
      redirectedFrom: [],
      inSitemaps: [],
      googleReferringUrls: [],
      sourceKnown: false,
    });
  });

  it("reads live until the project was computed with URL lists", async () => {
    await seedPages();

    const before = await list(userId, projectCuid, { problem: "httpError" });
    expect(before).toMatchObject({
      basis: "live",
      computedAt: null,
      recommendation: null,
      total: 8,
      linkSources: { status: "no_audit", auditRunDate: null },
    });

    // A row written before the URLs were stored.
    await compute(projectId, NOW);
    await db.update(recommendationRules).set({ urls: null });
    const legacy = await list(userId, projectCuid, { problem: "httpError" });
    expect(legacy).toMatchObject({
      basis: "live",
      recommendation: { rule: "fix-http-errors", count: 8 },
      total: 8,
    });
  });

  it("answers zero for a computed project without such a problem", async () => {
    await makePage({ projectId, url: `${ROOT}/fine`, statusCode: 200 });
    await compute(projectId, NOW);

    await expect(
      list(userId, projectCuid, { problem: "httpError" }),
    ).resolves.toMatchObject({
      basis: "recommendation",
      computedAt: NOW.toISOString(),
      recommendation: { rule: "fix-http-errors", count: 0 },
      total: 0,
      urls: [],
    });
  });

  it("matches the sitemap row and judges live problems like the pages list", async () => {
    await seedPages();
    await compute(projectId, NOW);

    const tidy = (await report(userId, projectCuid)).rules.tidy.find(
      (rule) => rule.key === "tidy-sitemap-missing",
    )!;
    const missing = await list(userId, projectCuid, {
      problem: "notInSitemap",
    });
    expect(missing.total).toBe(tidy.count);

    const notOk = await list(userId, projectCuid, { problem: "httpNot2xx" });
    expect(notOk).toMatchObject({ basis: "live", total: 8 });
  });

  it("hides a project from other users", async () => {
    await seedPages();
    const stranger = (await makeUser()).id;

    await expect(
      list(stranger, projectCuid, { problem: "httpError" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
