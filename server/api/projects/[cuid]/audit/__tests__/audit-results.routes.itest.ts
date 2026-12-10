import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditFindings,
  auditPages,
  auditRuns,
  gscDailyPage,
} from "#server/db/schema.postgres";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

import { pagesSearch, pagesView, PAGE_SORTS } from "~/utils/audit-results";
import type {
  AuditCheckList,
  AuditFindingList,
  AuditPageList,
} from "~~/shared/types/audit";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = Parameters<typeof callEndpoint>[0];

const url = (path: string) => `https://www.example.com${path}`;

let userId: string;
let projectCuid: string;
let projectId: number;
let ids: Record<string, number>;

/** A completed, judged run of four pages; one is known to Search Console. */
async function seed() {
  userId = (await makeUser()).id;
  const project = await makeProject({ userId, rootUrl: url("/") });
  projectCuid = project.cuid;
  projectId = project.id;
  const property = await makeGscProperty({ projectId: project.id, userId });
  const known = await makePage({ projectId: project.id, url: url("/long") });
  await db.insert(gscDailyPage).values({
    projectGscPropertyId: property.id,
    date: new Date().toISOString().slice(0, 10),
    pageUrl: url("/long"),
    pageId: known.id,
    clicks: 25,
    impressions: 50,
    ctr: 0.5,
    position: 2,
  });

  const [run] = await db
    .insert(auditRuns)
    .values({
      cuid: "run-routes",
      projectId: project.id,
      status: "completed",
      trigger: "manual",
      options: {
        startUrl: url("/"),
        maxPages: 50,
        lighthouse: "off",
        renderJavascript: false,
        excludePaths: [],
      },
      startUrl: url("/"),
      startedAt: new Date("2026-07-15T10:00:00Z"),
      finishedAt: new Date("2026-07-15T10:05:00Z"),
      isComplete: true,
      pagesCrawled: 4,
      summary: {
        pages: 4,
        pagesFailed: 1,
        byResult: {},
        byStatusClass: {},
        maxClickDepth: 1,
        renderedPages: 0,
        durationMs: 300_000,
        findings: {
          total: 3,
          bySeverity: { critical: 1, warning: 2, info: 0 },
          byCheck: {},
        },
      },
    })
    .returning({ id: auditRuns.id });

  const page = (path: string, values: object) => ({
    runId: run!.id,
    url: url(path),
    source: "link" as const,
    crawlResult: "fetched" as const,
    statusCode: 200,
    ...values,
  });
  const rows = await db
    .insert(auditPages)
    .values([
      page("/", {
        title: "Start",
        h1Count: 1,
        wordCount: 300,
        imageCount: 2,
        imagesMissingAlt: 0,
        responseTimeMs: 200,
      }),
      page("/long", {
        pageId: known.id,
        title: "A long read",
        h1Count: 2,
        wordCount: 900,
        imageCount: 5,
        imagesMissingAlt: 3,
        responseTimeMs: 2_000,
      }),
      page("/short", {
        title: "100% short",
        h1Count: 0,
        wordCount: 40,
        imageCount: 0,
        imagesMissingAlt: 0,
        responseTimeMs: 100,
      }),
      page("/gone", {
        crawlResult: "error_http",
        statusCode: 404,
        responseTimeMs: 50,
      }),
    ])
    .returning({ id: auditPages.id, url: auditPages.url });
  ids = Object.fromEntries(
    rows.map((row) => [new URL(row.url).pathname, row.id]),
  );

  const finding = (
    checkId: string,
    severity: "critical" | "warning",
    path: string,
    isNew: boolean,
  ) => ({
    runId: run!.id,
    projectId: project.id,
    checkId,
    severity,
    auditPageId: ids[path]!,
    url: url(path),
    value: {},
    isNew,
  });
  await db
    .insert(auditFindings)
    .values([
      finding("missing-title", "critical", "/gone", true),
      finding("thin-content", "warning", "/short", false),
      finding("thin-content", "warning", "/long", true),
    ]);
}

describeIntegration("audit result routes", () => {
  let pagesRoute: Handler;
  let checksRoute: Handler;
  let findingsRoute: Handler;
  let exportRoute: Handler;

  beforeAll(async () => {
    pagesRoute = (
      await import("#server/api/projects/[cuid]/audit/runs/[runCuid]/pages.get")
    ).default;
    checksRoute = (
      await import("#server/api/projects/[cuid]/audit/runs/[runCuid]/findings/index.get")
    ).default;
    findingsRoute = (
      await import("#server/api/projects/[cuid]/audit/runs/[runCuid]/findings/[checkId].get")
    ).default;
    exportRoute = (
      await import("#server/api/projects/[cuid]/exports/[table].post")
    ).default;
  });

  beforeEach(async () => {
    await truncateAll();
    await seed();
    await mockSession(userId);
  });

  const params = (extra: Record<string, string> = {}) => ({
    cuid: projectCuid,
    runCuid: "run-routes",
    ...extra,
  });

  /** The pages for the URL of the pages tab, asked the way the tab asks. */
  const pagesFor = (query: Record<string, string>, cursor?: number) =>
    callEndpoint<AuditPageList>(pagesRoute, {
      params: params(),
      query: Object.fromEntries(
        new URLSearchParams(pagesSearch(pagesView(query), cursor ?? null)),
      ),
    });
  const paths = (list: AuditPageList) =>
    list.pages.map((page) => new URL(page.url).pathname);

  it("sorts by every column in both directions, unknown values last", async () => {
    for (const sort of PAGE_SORTS) {
      for (const dir of ["asc", "desc"]) {
        const list = await pagesFor({ sort, dir });
        expect(list.total, `${sort} ${dir}`).toBe(4);
        expect(list.pages, `${sort} ${dir}`).toHaveLength(4);
      }
    }
    expect(paths(await pagesFor({ sort: "words", dir: "desc" }))).toEqual([
      "/long",
      "/",
      "/short",
      "/gone",
    ]);
    expect(paths(await pagesFor({ sort: "words", dir: "asc" }))).toEqual([
      "/short",
      "/",
      "/long",
      "/gone",
    ]);
    expect(paths(await pagesFor({ sort: "clicks" }))[0]).toBe("/long");
  });

  it("filters the way the controls of the tab say", async () => {
    const only = async (query: Record<string, string>) =>
      paths(await pagesFor(query)).sort();

    expect(await only({ status: "4" })).toEqual(["/gone"]);
    expect(await only({ result: "error_http" })).toEqual(["/gone"]);
    expect(await only({ missingAlt: "true" })).toEqual(["/long"]);
    expect(await only({ slow: "true" })).toEqual(["/long"]);
    expect(await only({ words: "thin" })).toEqual(["/short"]);
    expect(await only({ words: "medium" })).toEqual(["/"]);
    expect(await only({ words: "long" })).toEqual(["/long"]);
    // A percent sign is text, not a wildcard.
    expect(await only({ q: "100%" })).toEqual(["/short"]);
    expect(await only({ q: "LONG read" })).toEqual(["/long"]);
    expect(await only({ q: "long", status: "4" })).toEqual([]);
  });

  it("carries the findings of each page and pages through them", async () => {
    const list = await pagesFor({});
    expect(paths(list)).toEqual(["/", "/long", "/short", "/gone"]);
    expect(list.pages[1]).toMatchObject({
      clicks28d: 25,
      findings: [{ checkId: "thin-content", severity: "warning" }],
    });
    expect(list.pages[0]).toMatchObject({ clicks28d: null, findings: [] });

    const first = await callEndpoint<AuditPageList>(pagesRoute, {
      params: params(),
      query: { limit: "3" },
    });
    expect(first.nextCursor).toBe(ids["/short"]);
    const rest = await callEndpoint<AuditPageList>(pagesRoute, {
      params: params(),
      query: { limit: "3", cursor: String(first.nextCursor) },
    });
    expect(paths(rest)).toEqual(["/gone"]);
    expect(rest.nextCursor).toBeNull();
  });

  it("lists the checks and the places of one", async () => {
    const checks = await callEndpoint<AuditCheckList>(checksRoute, {
      params: params(),
    });
    expect(checks.checks.map((check) => check.checkId)).toEqual([
      "missing-title",
      "thin-content",
    ]);
    const byClicks = await callEndpoint<AuditCheckList>(checksRoute, {
      params: params(),
      query: { sort: "clicks" },
    });
    expect(byClicks.checks[0]).toMatchObject({
      checkId: "thin-content",
      clicks28d: 25,
    });

    const places = (query: Record<string, string>) =>
      callEndpoint<AuditFindingList>(findingsRoute, {
        params: params({ checkId: "thin-content" }),
        query,
      });
    const first = await places({ sort: "clicks", limit: "1" });
    expect(first).toMatchObject({ total: 2, nextCursor: 1 });
    expect(first.findings[0]).toMatchObject({
      url: url("/long"),
      change: "new",
    });
    const second = await places({ sort: "clicks", limit: "1", cursor: "1" });
    expect(second.findings[0]!.url).toBe(url("/short"));
    expect(second.nextCursor).toBeNull();
    expect((await places({ change: "open" })).total).toBe(1);
    await expect(
      callEndpoint(findingsRoute, {
        params: params({ checkId: "no-such-check" }),
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("exports the ticked pages as a file with its counts", async () => {
    const send = (body: Record<string, unknown>, table = "audit-pages") =>
      callEndpointWithResponse<string>(exportRoute, {
        params: { cuid: projectCuid, table },
        body: {
          format: "csv",
          scope: "all",
          filters: { runCuid: "run-routes" },
          locale: "de",
          ...body,
        },
      });

    const picked = await send({
      scope: "selected",
      ids: [ids["/long"], ids["/short"]],
      sort: { key: "words", direction: "asc" },
    });
    expect(picked.headers).toMatchObject({
      "content-type": "text/csv; charset=utf-8",
      "x-export-rows": "2",
      "x-export-total": "2",
      "x-export-truncated": "false",
    });
    expect(picked.body.indexOf(url("/short"))).toBeLessThan(
      picked.body.indexOf(url("/long")),
    );
    expect(picked.body).not.toContain(url("/gone"));

    const filtered = await send({
      format: "tsv",
      filters: { runCuid: "run-routes", missingAlt: true, status: 2 },
    });
    expect(filtered.headers["x-export-rows"]).toBe("1");

    await expect(send({ format: "json" })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(send({ unknown: true })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(send({}, "no-such-table")).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("answers neither a visitor nor a stranger", async () => {
    await mockSession(null);
    await expect(
      callEndpoint(checksRoute, { params: params() }),
    ).rejects.toMatchObject({ statusCode: 401 });

    await mockSession((await makeUser()).id);
    for (const route of [pagesRoute, checksRoute]) {
      await expect(
        callEndpoint(route, { params: params() }),
      ).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it("raises critical findings as a fix row of Maßnahmen", async () => {
    const { openCriticalFindings } =
      await import("#server/services/audit/results");
    const { fixAuditCritical } =
      await import("#server/services/recommendations/rules/fix-audit-critical");
    const critical = await openCriticalFindings(projectId);
    expect(critical?.runCuid).toBe("run-routes");

    const rule = fixAuditCritical({ auditCritical: critical } as never);
    expect(rule?.path).toBe(
      "/onpage/audit/run-routes?tab=issues&severity=critical",
    );
  });
});
