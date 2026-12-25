/*
 * RANKH-155: a run only shows progress it made. A cancelled, blocked or
 * failed run is not compared with the run before it; a run cut off by its
 * page limit counts only what both runs looked at; the next complete run is
 * compared with the last completed one.
 */
import { eq } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { auditRuns } from "#server/db/schema.postgres";
import * as runRepo from "#server/repositories/audit-run.repo";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";
import { fakeSite, type Route, type Routes } from "#server/test/fake-site";
import { describeIntegration, truncateAll } from "#server/test/harness";
import type { AuditSummary } from "~~/shared/types/audit";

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
let projectCuid: string;

/** A page with exactly this title; an empty one is a critical finding. */
function page(title: string, links: string[] = []): Route {
  const anchors = links.map((link) => `<a href="${link}">${link}</a>`).join("");
  return {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: `<!doctype html><html><head><title>${title}</title></head><body><h1>Heading</h1><p>Some words.</p>${anchors}</body></html>`,
  };
}

const challenge: Route = {
  status: 403,
  headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
  body: "<title>Just a moment...</title>",
};

const FILLER = ["/p1", "/p2", "/p3", "/p4", "/p5", "/p6"];

/**
 * Ten pages come first; then a twin of `/dup1` and a page that is gone, which
 * only `/x` links to. A run limited to ten pages reaches neither.
 */
function site(fixedTitle: string): Routes {
  return {
    [url("/")]: page("Start", [...FILLER, "/dup1", "/x", "/fixed", "/dup2"]),
    ...Object.fromEntries(
      FILLER.map((path) => [url(path), page(`Filler ${path}`)]),
    ),
    [url("/dup1")]: page("Twin title"),
    [url("/dup2")]: page("Twin title"),
    [url("/x")]: page("Links to a gone page", ["/gone"]),
    [url("/fixed")]: page(fixedTitle),
  };
}

async function crawl(
  routes: Routes,
  options: Parameters<typeof runs.startAuditRun>[2] = {},
  /** Asks to cancel before the request with this number. */
  cancelAt?: number,
) {
  const view = await runs.startAuditRun(userId, projectCuid, options, {
    renderAvailable: false,
  });
  const [row] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.cuid, view.cuid));
  let requests = 0;
  const ended = await runAudit(row!.id, {
    fetch: fakeSite(routes).fetch,
    waitForSlot: async () => {
      requests += 1;
      if (requests === cancelAt) {
        await runRepo.requestCancel(row!.id, new Date());
      }
    },
    sleep: async () => {},
    publish: async () => {},
  });
  return ended!;
}

/** What the owner sees of a run: its view, its checks and its findings. */
async function shown(cuid: string) {
  const view = await runs.getAuditRun(userId, projectCuid, cuid);
  const checks = await results.listFindingChecks(userId, projectCuid, cuid);
  const titles = await results.listFindingUrls(
    userId,
    projectCuid,
    cuid,
    "missing-title",
    { limit: 50 },
  );
  const fresh = await results.listFindingUrls(
    userId,
    projectCuid,
    cuid,
    "missing-title",
    { limit: 50, change: "new" },
  );
  const exported = await runExport(userId, projectCuid, "audit-issues", {
    format: "csv",
    locale: "en",
    scope: "all",
    filters: { runCuid: cuid, change: "new" },
  });
  return { view, checks, titles, fresh, exported };
}

function expectNoComparison(
  { view, checks, titles, fresh, exported }: Awaited<ReturnType<typeof shown>>,
  previous: { cuid: string; startedAt: Date | null },
) {
  expect(view.summary?.comparison).toBeUndefined();
  expect(view.summary?.skippedComparison).toEqual({
    previousRun: previous.cuid,
    previousStartedAt: previous.startedAt!.toISOString(),
  });
  for (const check of checks.checks) {
    expect(check).toMatchObject({ new: null, open: null, fixed: null });
  }
  // Nothing is new or fixed: every finding is listed, none of them as new.
  expect(titles.findings.length).toBeGreaterThan(0);
  expect(titles.findings.every((finding) => finding.change === null)).toBe(
    true,
  );
  expect(fresh.total).toBe(titles.total);
  expect(exported.total).toBeGreaterThan(0);
}

describeIntegration("site audit comparison (RANKH-155)", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
    userId = (await makeUser()).id;
    const project = await makeProject({ userId, rootUrl: url("/") });
    projectCuid = project.cuid;
    await makeGscProperty({
      projectId: project.id,
      userId,
      propertyUrl: "sc-domain:example.com",
    });
    google.fetchSites.mockResolvedValue([
      { siteUrl: "sc-domain:example.com", verified: true },
    ]);
  });

  it("does not compare a cancelled run, and the next run skips it", async () => {
    const first = await crawl(site(""));
    expect(first.isComplete).toBe(true);

    // Every page lacks a title: the cancelled run's findings would all look
    // fixed if it were compared with the first run.
    const cancelled = await crawl(
      Object.fromEntries(
        Object.keys(site("")).map((key) => [key, page("", ["/p1", "/p2"])]),
      ),
      {},
      4,
    );
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.pagesCrawled).toBeLessThan(first.pagesCrawled);
    expect(cancelled.summary?.comparison).toBeUndefined();
    expectNoComparison(await shown(cancelled.cuid), first);

    const next = await crawl(site(""));
    expect(next.summary?.comparison?.previousRun).toBe(first.cuid);
    expect(next.summary?.comparison?.totals.fixed).toBe(0);
    expect(next.summary?.comparison?.totals.new).toBe(0);
  });

  it("does not compare a blocked run, and the next run skips it", async () => {
    const first = await crawl(site(""));
    const blocked = await crawl({
      ...site("A title"),
      [url("/p2")]: challenge,
      [url("/p3")]: challenge,
      [url("/p4")]: challenge,
    });
    expect(blocked.status).toBe("blocked");
    expect(blocked.summary?.comparison).toBeUndefined();
    const seen = await shown(blocked.cuid);
    expect(seen.view.summary?.skippedComparison?.previousRun).toBe(first.cuid);
    for (const check of seen.checks.checks) {
      expect(check).toMatchObject({ new: null, open: null, fixed: null });
    }

    const next = await crawl(site("A title"));
    expect(next.summary?.comparison).toMatchObject({
      previousRun: first.cuid,
      byCheck: { "missing-title": { fixed: 1 } },
    });
  });

  it("reads a comparison stored on an incomplete run as skipped", async () => {
    const first = await crawl(site(""));
    const cancelled = await crawl(site("A title"), {}, 4);
    // As runs ended before RANKH-155 were stored: with a comparison.
    const stored: AuditSummary = {
      ...cancelled.summary!,
      skippedComparison: undefined,
      comparison: {
        previousRun: first.cuid,
        previousStartedAt: first.startedAt!.toISOString(),
        previousPages: first.pagesCrawled,
        previousBySeverity: first.summary!.findings!.bySeverity,
        totals: { new: 0, open: 0, fixed: 2, notRechecked: 0 },
        byCheck: {
          "missing-title": { new: 0, open: 0, fixed: 2, notRechecked: 0 },
        },
      },
    };
    await db
      .update(auditRuns)
      .set({ summary: stored })
      .where(eq(auditRuns.id, cancelled.id));

    const seen = await shown(cancelled.cuid);
    expect(seen.view.summary?.comparison).toBeUndefined();
    expect(seen.view.summary?.skippedComparison).toEqual({
      previousRun: first.cuid,
      previousStartedAt: first.startedAt!.toISOString(),
    });
    expect(seen.checks.checks.some((check) => (check.fixed ?? 0) > 0)).toBe(
      false,
    );
    const listed = await runs.listAuditRuns(userId, projectCuid, { limit: 20 });
    const inList = listed.runs.find((run) => run.cuid === cancelled.cuid);
    expect(inList?.summary?.comparison).toBeUndefined();
  });

  it("at the page limit, calls fixed only what both runs looked at", async () => {
    const first = await crawl(site(""));
    expect(first.pagesCrawled).toBe(12);
    const limited = await crawl(site("Now with a title"), { maxPages: 10 });
    expect(limited).toMatchObject({
      status: "completed",
      stopReason: "page_limit",
      isComplete: false,
      pagesCrawled: 10,
    });

    const comparison = limited.summary?.comparison;
    // Really fixed: the page was looked at again.
    expect(comparison?.byCheck["missing-title"]).toMatchObject({ fixed: 1 });
    // `/x` was looked at, the page it links to was not.
    expect(comparison?.byCheck["broken-internal-link"]).toEqual({
      new: 0,
      open: 0,
      fixed: 0,
      notRechecked: 1,
    });
    // `/dup1` was looked at, its twin was not.
    expect(comparison?.byCheck["duplicate-title"]).toEqual({
      new: 0,
      open: 0,
      fixed: 0,
      notRechecked: 2,
    });
    expect(comparison?.byCheck["broken-page"]).toMatchObject({
      fixed: 0,
      notRechecked: 1,
    });
    // The tiles: one critical finding less, not every one that was not seen;
    // the one new warning says the run stopped at its limit.
    expect(comparison?.byCheck["crawl-page-limit"]).toMatchObject({ new: 1 });
    expect(comparison?.changeBySeverity).toEqual({
      critical: -1,
      warning: 1,
      info: 0,
    });
    expect(
      limited.summary!.findings!.bySeverity.critical -
        first.summary!.findings!.bySeverity.critical,
    ).toBeLessThan(-1);

    // The complete run after it: what the limited run did not look at, the
    // page or the other page a finding depends on, is neither new nor open.
    const full = await crawl(site("Now with a title"));
    expect(full.summary?.comparison?.previousRun).toBe(limited.cuid);
    const byCheck = full.summary?.comparison?.byCheck ?? {};
    expect(byCheck["broken-page"]).toBeUndefined();
    expect(byCheck["broken-internal-link"]).toBeUndefined();
    expect(byCheck["duplicate-title"]).toBeUndefined();
    expect(full.summary?.comparison?.totals.new).toBe(0);
    const links = await results.listFindingUrls(
      userId,
      projectCuid,
      full.cuid,
      "broken-internal-link",
      { limit: 10 },
    );
    expect(links.findings).toMatchObject([{ url: url("/x"), change: null }]);
  });
});
