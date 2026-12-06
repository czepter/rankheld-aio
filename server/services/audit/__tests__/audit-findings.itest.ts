import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditFindings,
  auditRuns,
  gscDailyPage,
  pages,
} from "#server/db/schema.postgres";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { fakeSite, redirect } from "#server/test/fake-site";
import type { Route, Routes } from "#server/test/fake-site";
import { describeIntegration, truncateAll } from "#server/test/harness";

const google = vi.hoisted(() => ({ fetchSites: vi.fn() }));
vi.mock("#server/services/gsc/connections", () => google);

const queue = vi.hoisted(() => ({
  enqueueRun: vi.fn(async () => {}),
  removeRunJob: vi.fn(async () => {}),
  hasRunJob: vi.fn(async () => false),
}));
vi.mock("#server/services/audit/queue", () => queue);

const { runAudit } = await import("#server/services/audit/crawler");
const runs = await import("#server/services/audit/runs");
const results = await import("#server/services/audit/results");
const { runExport } = await import("#server/services/exports/run-export");

const ORIGIN = "https://www.example.com";
const url = (path: string) => `${ORIGIN}${path}`;

let userId: string;
let projectId: number;
let projectCuid: string;
let propertyId: number;

async function setUp() {
  userId = (await makeUser()).id;
  const project = await makeProject({ userId, rootUrl: url("/") });
  projectId = project.id;
  projectCuid = project.cuid;
  const property = await makeGscProperty({
    projectId,
    userId,
    propertyUrl: "sc-domain:example.com",
  });
  propertyId = property.id;
  google.fetchSites.mockResolvedValue([
    { siteUrl: "sc-domain:example.com", verified: true },
  ]);
}

/** A page with exactly this title; an empty one is a missing title. */
function page(title: string, links: string[] = []): Route {
  const anchors = links.map((link) => `<a href="${link}">${link}</a>`).join("");
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>${title}</title></head><body><h1>Heading</h1><p>Some words.</p>${anchors}</body></html>`,
  };
}

const sitemap = (...paths: string[]): Route => ({
  status: 200,
  headers: { "content-type": "application/xml" },
  body: `<urlset>${paths.map((path) => `<url><loc>${url(path)}</loc></url>`).join("")}</urlset>`,
});

async function crawl(
  routes: Routes,
  options: Parameters<typeof runs.startAuditRun>[2] = {},
) {
  const view = await runs.startAuditRun(userId, projectCuid, options, {
    renderAvailable: true,
  });
  const [row] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.cuid, view.cuid));
  const ended = await runAudit(row!.id, {
    fetch: fakeSite(routes).fetch,
    waitForSlot: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
    publish: vi.fn(async () => {}),
  });
  return ended!;
}

/** "check-id /path" for every finding of a run. */
async function findingsOf(runId: number) {
  const rows = await db
    .select()
    .from(auditFindings)
    .where(eq(auditFindings.runId, runId));
  return rows.map((row) => `${row.checkId} ${new URL(row.url).pathname}`);
}

const SITE: Routes = {
  [url("/")]: page("The start page", ["/a", "/b", "/gone", "/old"]),
  [url("/a")]: page("The same title", ["/"]),
  [url("/b")]: page("The same title", ["/"]),
  [url("/old")]: redirect("/older"),
  [url("/older")]: redirect("/a"),
  [url("/orphan")]: page("Nothing links here", ["/"]),
  [url("/sitemap.xml")]: sitemap("/orphan"),
};

describeIntegration("site audit findings", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
    await setUp();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("judges pages, groups, links, redirects and orphans", async () => {
    const run = await crawl(SITE);
    const found = await findingsOf(run.id);

    expect(found).toContain("duplicate-title /a");
    expect(found).toContain("duplicate-title /b");
    expect(found).toContain("broken-page /gone");
    expect(found).toContain("broken-internal-link /");
    expect(found).toContain("redirect-chain /old");
    expect(found).toContain("orphan-page /orphan");
    expect(run.summary?.findings?.total).toBe(found.length);
    expect(run.summary?.findings?.byCheck["duplicate-title"]).toBe(2);
    expect(run.summary?.findings?.bySeverity.critical).toBe(1);
    expect(run.summary?.avgResponseTimeMs).toBeTypeOf("number");
    expect(run.summary?.comparison).toBeUndefined();
  });

  it("tells new, open, fixed and not looked at again apart", async () => {
    await crawl({
      [url("/")]: page("The start page", ["/open", "/fixed", "/unseen"]),
      [url("/open")]: page(""),
      [url("/fixed")]: page(""),
      [url("/unseen")]: page(""),
    });
    const second = await crawl({
      [url("/")]: page("The start page", ["/open", "/fixed", "/new"]),
      [url("/open")]: page(""),
      [url("/fixed")]: page("It has a title now"),
      [url("/new")]: page(""),
    });

    expect(second.summary?.comparison?.byCheck["missing-title"]).toEqual({
      new: 1,
      open: 1,
      fixed: 1,
      notRechecked: 1,
    });
    expect(second.summary?.comparison?.previousPages).toBe(4);

    const exported = await runExport(userId, projectCuid, "audit-issues", {
      format: "csv",
      locale: "en",
      scope: "all",
      filters: { runCuid: second.cuid, severity: "critical", change: "new" },
    });
    expect(exported.total).toBe(1);
    expect(exported.body).toContain(url("/new"));

    const fresh = await results.listFindingUrls(
      userId,
      projectCuid,
      second.cuid,
      "missing-title",
      { limit: 10, change: "new" },
    );
    expect(fresh.findings.map((finding) => finding.url)).toEqual([url("/new")]);
    expect(fresh.total).toBe(1);

    const list = await results.listFindingChecks(
      userId,
      projectCuid,
      second.cuid,
    );
    expect(
      list.checks.find((check) => check.checkId === "missing-title"),
    ).toMatchObject({ count: 2, new: 1, open: 1, fixed: 1 });
  });

  it("claims no orphans where paths were excluded", async () => {
    await crawl(SITE);
    const second = await crawl(SITE, { excludePaths: ["/nothing/*"] });

    expect(await findingsOf(second.id)).not.toContain("orphan-page /orphan");
    expect(second.summary?.comparison?.byCheck["orphan-page"]).toMatchObject({
      fixed: 0,
      notRechecked: 1,
    });
  });

  it("adds clicks, notices later answers and filters the pages", async () => {
    const known = await makePage({ projectId, url: url("/gone") });
    await db.insert(gscDailyPage).values({
      projectGscPropertyId: propertyId,
      date: new Date().toISOString().slice(0, 10),
      pageUrl: url("/gone"),
      pageId: known.id,
      clicks: 40,
      impressions: 100,
      ctr: 0.4,
      position: 3,
    });
    const run = await crawl(SITE);
    const urlsOf = () =>
      results.listFindingUrls(userId, projectCuid, run.cuid, "broken-page", {
        limit: 10,
      });

    expect((await urlsOf()).findings[0]).toMatchObject({
      clicks28d: 40,
      pageCuid: known.cuid,
      resolved: null,
    });
    await db
      .update(pages)
      .set({
        statusCode: 200,
        lastStatusCheckAt: new Date(Date.now() + 60_000),
      })
      .where(eq(pages.id, known.id));
    expect((await urlsOf()).findings[0]!.resolved).toMatchObject({
      status: 200,
    });

    const byClicks = await results.listFindingChecks(
      userId,
      projectCuid,
      run.cuid,
      { sort: "clicks" },
    );
    expect(byClicks.checks[0]).toMatchObject({
      checkId: "broken-page",
      clicks28d: 40,
    });
    expect(await results.openCriticalFindings(projectId)).toEqual({
      runCuid: run.cuid,
      count: 1,
    });

    const sorted = await results.listAuditPages(userId, projectCuid, run.cuid, {
      sort: "clicks",
      order: "desc",
      limit: 2,
    });
    expect(sorted.pages[0]).toMatchObject({
      url: url("/gone"),
      clicks28d: 40,
    });
    expect(sorted.pages[0]!.findings.map((f) => f.checkId)).toContain(
      "broken-page",
    );
    expect(sorted.nextCursor).toBe(2);

    const failed = await results.listAuditPages(userId, projectCuid, run.cuid, {
      filters: { status: 4 },
      limit: 10,
    });
    expect(failed.pages.map((entry) => entry.url)).toEqual([url("/gone")]);
    expect(failed.total).toBe(1);

    const searched = await results.listAuditPages(
      userId,
      projectCuid,
      run.cuid,
      { filters: { q: "same title" }, limit: 10 },
    );
    expect(searched.total).toBe(2);
  });

  it("exports what is selected or filtered, to its owner only", async () => {
    const run = await crawl(SITE);
    const base = {
      format: "csv" as const,
      locale: "de" as const,
      filters: { runCuid: run.cuid },
    };

    const issues = await runExport(userId, projectCuid, "audit-issues", {
      ...base,
      scope: "selected",
      ids: ["duplicate-title"],
    });
    expect(issues).toMatchObject({ rows: 2, total: 2, truncated: false });
    expect(issues.body).toContain(url("/a"));

    const pageRows = await runExport(userId, projectCuid, "audit-pages", {
      ...base,
      scope: "all",
      filters: { runCuid: run.cuid, status: 4 },
    });
    expect(pageRows).toMatchObject({ rows: 1, total: 1 });
    expect(pageRows.fileName).toMatch(/-audit-pages-\d{4}-\d{2}-\d{2}\.csv$/);

    const stranger = (await makeUser()).id;
    await expect(
      runExport(stranger, projectCuid, "audit-pages", {
        ...base,
        scope: "all",
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      results.listFindingChecks(stranger, projectCuid, run.cuid),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("removes the findings of old runs and keeps their counts", async () => {
    vi.stubEnv("AUDIT_FULL_RUNS_KEPT", "1");
    const first = await crawl(SITE);

    const second = await crawl(SITE);
    expect(await findingsOf(first.id)).toEqual([]);
    expect((await findingsOf(second.id)).length).toBeGreaterThan(0);

    const list = await results.listFindingChecks(
      userId,
      projectCuid,
      first.cuid,
    );
    expect(list).toMatchObject({ pruned: true, evaluated: true, checks: [] });
    const [row] = await db
      .select()
      .from(auditRuns)
      .where(eq(auditRuns.id, first.id));
    expect(row!.summary?.findings?.total).toBeGreaterThan(0);
  });
});
