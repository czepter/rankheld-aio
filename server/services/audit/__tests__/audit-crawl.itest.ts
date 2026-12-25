import { gzipSync } from "node:zlib";

import { asc, eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditFindings,
  auditFrontier,
  auditLinks,
  auditPages,
  auditRuns,
  gscConnections,
} from "#server/db/schema.postgres";
import {
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { fakeSite, html, redirect, text } from "#server/test/fake-site";
import type { Routes } from "#server/test/fake-site";

const google = vi.hoisted(() => ({
  fetchSites: vi.fn(),
}));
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
const schedules = await import("#server/services/audit/schedule");
const { loadCrawlProperty } = await import("#server/services/audit/coverage");

const ORIGIN = "https://www.example.com";
const url = (path: string) => `${ORIGIN}${path}`;

let userId: string;
let projectId: number;
let projectCuid: string;

async function connect(propertyUrl: string, id = projectId) {
  await makeGscProperty({ projectId: id, userId, propertyUrl });
  google.fetchSites.mockResolvedValue([
    { siteUrl: propertyUrl, verified: true },
  ]);
}

async function setUp(propertyUrl: string | null = "sc-domain:example.com") {
  userId = (await makeUser()).id;
  const project = await makeProject({ userId, rootUrl: url("/") });
  projectId = project.id;
  projectCuid = project.cuid;
  if (propertyUrl) await connect(propertyUrl);
}

type Options = Parameters<typeof runs.startAuditRun>[2];

async function start(options: Options = {}) {
  const view = await runs.startAuditRun(userId, projectCuid, options, {
    renderAvailable: true,
  });
  const [row] = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.cuid, view.cuid));
  return row!;
}

function deps(site: ReturnType<typeof fakeSite>) {
  return {
    fetch: site.fetch,
    waitForSlot: vi.fn(async () => {}),
    sleep: vi.fn(async () => {}),
    publish: vi.fn(async () => {}),
  };
}

async function crawl(
  routes: Routes,
  options: Options = {},
  extra: Parameters<typeof runAudit>[1] = {},
) {
  const site = fakeSite(routes);
  const run = await start(options);
  const injected = { ...deps(site), ...extra };
  const ended = await runAudit(run.id, injected);
  return { site, run: ended!, injected };
}

async function pagesOf(runId: number) {
  return db
    .select()
    .from(auditPages)
    .where(eq(auditPages.runId, runId))
    .orderBy(asc(auditPages.id));
}

const byPath = (pages: Awaited<ReturnType<typeof pagesOf>>) =>
  Object.fromEntries(pages.map((page) => [new URL(page.url).pathname, page]));

/** The start page links to `count` pages. */
function flatSite(count: number): Routes {
  const paths = Array.from({ length: count }, (_, i) => `/p${i + 1}`);
  return {
    [url("/")]: html("Home", paths),
    ...Object.fromEntries(paths.map((path) => [url(path), html(path, ["/"])])),
  };
}

const challenge = {
  status: 403,
  headers: { "content-type": "text/html", "cf-mitigated": "challenge" },
  body: "<title>Just a moment...</title>",
};

describeIntegration("site audit crawl", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
    await setUp();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("stores the structured data of a page and raises its findings", async () => {
    const ld = (value: unknown) =>
      `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
    const { run } = await crawl({
      [url("/")]: html("Home", ["/a", "/b"]),
      [url("/a")]: html(
        "A",
        ["/"],
        ld({ "@type": "BreadcrumbList", itemListElement: [] }) +
          `<script type="application/ld+json">{ nope</script>`,
      ),
      [url("/b")]: html("B", ["/"]),
    });
    const pages = byPath(await pagesOf(run.id));
    // Read and judged, with nothing to find: not the same as never judged.
    expect(pages["/b"]?.structuredData).toEqual({
      blocks: 0,
      parseErrors: 0,
      types: [],
      features: [],
    });
    expect(pages["/a"]?.structuredData).toEqual({
      blocks: 2,
      parseErrors: 1,
      types: ["BreadcrumbList"],
      features: [
        {
          feature: "breadcrumb",
          items: 1,
          errors: ["missing:itemListElement"],
          warnings: [],
        },
      ],
    });
    const found = await db
      .select({ checkId: auditFindings.checkId, value: auditFindings.value })
      .from(auditFindings)
      .where(eq(auditFindings.runId, run.id));
    expect(
      found.filter((f) => f.checkId.startsWith("structured-data-")),
    ).toEqual(
      expect.arrayContaining([
        {
          checkId: "structured-data-breadcrumb-errors",
          value: { codes: ["missing:itemListElement"], items: 1 },
        },
        {
          checkId: "structured-data-invalid-json",
          value: { count: 1, blocks: 2 },
        },
      ]),
    );
  });

  it("crawls a small site completely and reports each URL", async () => {
    const { site, run, injected } = await crawl(flatSite(9));

    expect(run).toMatchObject({
      status: "completed",
      stopReason: "finished",
      isComplete: true,
      pagesCrawled: 10,
      pagesFailed: 0,
      frontierRemaining: 0,
      scopeHosts: ["example.com", "www.example.com"],
    });
    const pages = await pagesOf(run.id);
    expect(pages).toHaveLength(10);
    expect(pages[0]).toMatchObject({
      url: url("/"),
      source: "start",
      crawlResult: "fetched",
      title: "Home",
      h1Count: 1,
      clickDepth: 0,
      inboundInternalLinks: 9,
      internalLinkCount: 9,
    });
    expect(byPath(pages)["/p3"]).toMatchObject({
      source: "link",
      clickDepth: 1,
      inboundInternalLinks: 1,
    });
    expect(run.summary).toMatchObject({
      pages: 10,
      byResult: { fetched: 10 },
      byStatusClass: { "2xx": 10 },
      maxClickDepth: 1,
    });
    // robots.txt, the sitemap and ten pages, each with the audit's own name.
    expect(site.requests).toHaveLength(12);
    expect(new Set(site.requests.map((r) => r.userAgent))).toEqual(
      new Set(["RankheldAudit/1.0 (+https://rankheld.de)"]),
    );
    expect(injected.waitForSlot).toHaveBeenCalledTimes(12);
    expect(await db.select().from(auditFrontier)).toEqual([]);

    const types = injected.publish.mock.calls.map(
      (call: unknown[]) => (call[1] as { type: string }).type,
    );
    expect(types[0]).toBe("audit-run-progress");
    expect(types.at(-1)).toBe("audit-run-finished");
  });

  it("keeps the counters of a running audit up to date", async () => {
    const seen: unknown[] = [];
    let time = Date.now();
    await crawl(
      {
        [url("/robots.txt")]: text("User-agent: *\nDisallow: /private/"),
        [url("/")]: html("Home", ["/private/a", "/tag/one", "/missing"]),
      },
      { excludePaths: ["/tag/*"] },
      {
        // Far enough apart that every page reports its progress.
        now: () => (time += 10_000),
        publish: vi.fn(async () => {
          const [row] = await db.select().from(auditRuns);
          if (row!.status === "running") seen.push(row);
        }),
      },
    );

    expect(seen.at(-1)).toMatchObject({
      pagesCrawled: 2,
      pagesFailed: 1,
      urlsSkippedRobots: 1,
      urlsSkippedExcluded: 1,
      frontierRemaining: 0,
    });
  });

  it("never requests disallowed or excluded URLs and counts both", async () => {
    const { site, run } = await crawl(
      {
        [url("/robots.txt")]: text("User-agent: *\nDisallow: /private/"),
        [url("/")]: html("Home", [
          "/private/a",
          "/private/b",
          "/tag/one",
          "/open",
          "/logo.png",
          "/cdn-cgi/trace",
          "/open?utm_source=x#part",
          "https://other.test/",
        ]),
        [url("/open")]: html("Open"),
      },
      { excludePaths: ["/tag/*"] },
    );

    expect(site.paths()).toEqual(["/robots.txt", "/", "/sitemap.xml", "/open"]);
    expect(run).toMatchObject({
      status: "completed",
      urlsSkippedRobots: 2,
      urlsSkippedExcluded: 1,
      pagesCrawled: 2,
    });
    const pages = await pagesOf(run.id);
    expect(pages[0]).toMatchObject({ externalLinkCount: 1 });
    const links = await db.select().from(auditLinks);
    expect(links.filter((link) => link.toUrl === url("/open"))).toHaveLength(1);
    expect(links.some((link) => link.toUrl.includes("other.test"))).toBe(false);
  });

  it("prefers its own robots group", async () => {
    const { run } = await crawl({
      [url("/robots.txt")]: text(
        "User-agent: *\nDisallow: /\n\nUser-agent: RankheldAudit\nDisallow: /x",
      ),
      [url("/")]: html("Home", ["/x", "/y"]),
      [url("/y")]: html("Y"),
    });
    expect(run).toMatchObject({ pagesCrawled: 2, urlsSkippedRobots: 1 });
  });

  it("stops exactly at the page limit and says so", async () => {
    const { site, run } = await crawl(flatSite(199), { maxPages: 50 });

    expect(run).toMatchObject({
      status: "completed",
      stopReason: "page_limit",
      pagesCrawled: 50,
      frontierRemaining: 150,
      isComplete: false,
    });
    expect(await pagesOf(run.id)).toHaveLength(50);
    expect(
      site.paths().filter((path) => path === "/" || path.startsWith("/p")),
    ).toHaveLength(50);
  });

  it("counts URLs beyond the frontier cap", async () => {
    const { run } = await crawl(flatSite(600), { maxPages: 10 });
    // The cap is 500 URLs, the start page one of them.
    expect(run).toMatchObject({ urlsDropped: 101, frontierRemaining: 490 });
  });

  it("takes sitemap URLs first and reads indexes and compressed files", async () => {
    const { run } = await crawl(
      {
        [url("/robots.txt")]: text(`Sitemap: ${url("/index.xml")}`),
        [url("/index.xml")]: {
          headers: { "content-type": "application/xml" },
          body: `<sitemapindex><sitemap><loc>${url("/deep.xml.gz")}</loc></sitemap><sitemap><loc>https://other.test/s.xml</loc></sitemap></sitemapindex>`,
        },
        [url("/deep.xml.gz")]: {
          headers: { "content-type": "application/gzip" },
          body: gzipSync(
            `<urlset><url><loc>${url("/orphan?a=1&amp;b=2")}</loc></url><url><loc>${url("/p2")}</loc></url></urlset>`,
          ),
        },
        ...flatSite(12),
        [url("/orphan?a=1&b=2")]: html("Orphan"),
      },
      { maxPages: 10 },
    );

    const pages = await pagesOf(run.id);
    expect(pages.slice(1, 3).map((page) => page.url)).toEqual([
      url("/orphan?a=1&b=2"),
      url("/p2"),
    ]);
    expect(pages[1]).toMatchObject({
      source: "sitemap",
      inSitemap: true,
      clickDepth: null,
      inboundInternalLinks: 0,
    });
    // Listed in the sitemap and linked: one row, reachable by a click.
    expect(pages[2]).toMatchObject({ inSitemap: true, clickDepth: 1 });
  });

  it("records redirects as their own URLs without adding a click", async () => {
    const { site, run } = await crawl({
      [url("/")]: html("Home", ["/old", "/away", "/gone", "/file"]),
      [url("/old")]: redirect("/older"),
      [url("/older")]: redirect(url("/new"), 302),
      [url("/new")]: html("New", ["/deep"]),
      [url("/deep")]: html("Deep"),
      [url("/away")]: redirect("https://other.test/page"),
      [url("/file")]: {
        headers: { "content-type": "application/pdf" },
        body: "%PDF",
      },
    });

    const pages = byPath(await pagesOf(run.id));
    expect(pages["/old"]).toMatchObject({
      crawlResult: "redirected",
      statusCode: 301,
      redirectTo: url("/older"),
      clickDepth: 1,
    });
    expect(pages["/new"]).toMatchObject({ source: "redirect", clickDepth: 1 });
    expect(pages["/deep"]).toMatchObject({ clickDepth: 2 });
    expect(pages["/away"]).toMatchObject({
      redirectTo: "https://other.test/page",
    });
    expect(pages["/gone"]).toMatchObject({
      crawlResult: "error_http",
      statusCode: 404,
      title: null,
    });
    expect(pages["/file"]).toMatchObject({ crawlResult: "non_html" });
    expect(run).toMatchObject({ pagesCrawled: 8, pagesFailed: 1 });
    expect(site.requests.some((r) => r.url.includes("other.test"))).toBe(false);
  });

  it("links audit pages to the project's pages", async () => {
    const page = await makePage({ projectId, url: url("/p1") });
    const { run } = await crawl(flatSite(1));
    expect(byPath(await pagesOf(run.id))["/p1"]!.pageId).toBe(page!.id);
  });

  it("starts at the final URL of a redirecting start URL", async () => {
    const { run } = await crawl(
      {
        "https://example.com/": redirect(url("/")),
        ...flatSite(1),
      },
      { startUrl: "https://example.com/" },
    );
    const pages = await pagesOf(run.id);
    expect(pages[0]).toMatchObject({ url: url("/"), source: "start" });
    expect(run.pagesCrawled).toBe(2);
  });

  it("asks nothing of a host a start redirect leads to without cover", async () => {
    const { site, run } = await crawl({
      [url("/")]: redirect("https://foreign.test/"),
    });

    expect(run).toMatchObject({
      status: "failed",
      blockReason: "host_not_covered",
      pagesCrawled: 0,
    });
    expect(site.requests.some((r) => r.url.includes("foreign"))).toBe(false);
  });

  it.each([
    ["a challenge", challenge, "challenge"],
    ["a refusal", { status: 401 }, "forbidden"],
  ])("ends as blocked on %s for the start URL", async (_, answer, reason) => {
    const { run } = await crawl({ [url("/")]: answer });
    expect(run).toMatchObject({
      status: "blocked",
      stopReason: "blocked",
      blockReason: reason,
      pagesCrawled: 1,
    });
  });

  it("ends as blocked after three blocked pages in a row", async () => {
    const { run } = await crawl({
      ...flatSite(10),
      [url("/p2")]: challenge,
      [url("/p3")]: challenge,
      [url("/p4")]: challenge,
    });
    expect(run).toMatchObject({ status: "blocked", pagesCrawled: 5 });
    // What was crawled before stays.
    expect(await pagesOf(run.id)).toHaveLength(5);
  });

  it("carries on past a single blocked page", async () => {
    const { run } = await crawl({ ...flatSite(19), [url("/p5")]: challenge });
    expect(run).toMatchObject({
      status: "completed",
      pagesCrawled: 20,
      pagesFailed: 1,
    });
  });

  it("treats an unreachable robots.txt as disallow", async () => {
    const { site, run } = await crawl({
      [url("/robots.txt")]: { status: 503 },
    });
    expect(run).toMatchObject({
      status: "blocked",
      blockReason: "robots_unreachable",
    });
    expect(site.paths()).toEqual(["/robots.txt"]);
  });

  it("waits out a 429 once and counts a second one as one refusal", async () => {
    const limited = { status: 429, headers: { "retry-after": "500" } };
    const { run, injected } = await crawl({
      ...flatSite(6),
      [url("/p2")]: limited,
      [url("/p4")]: limited,
    });

    expect(run).toMatchObject({
      status: "completed",
      stopReason: "finished",
      pagesCrawled: 7,
      pagesFailed: 2,
      waitedMs: 240_000,
    });
    expect(injected.sleep.mock.calls.map((call: unknown[]) => call[0])).toEqual(
      [120_000, 120_000],
    );
    expect(byPath(await pagesOf(run.id))["/p2"]).toMatchObject({
      crawlResult: "rate_limited",
      statusCode: 429,
    });
  });

  it("stops after three refused URLs in a row", async () => {
    const limited = { status: 429 };
    const { run } = await crawl({
      ...flatSite(8),
      [url("/p1")]: limited,
      [url("/p2")]: limited,
      [url("/p3")]: limited,
    });
    expect(run).toMatchObject({
      status: "completed",
      stopReason: "rate_limited",
      pagesCrawled: 4,
      isComplete: false,
    });
  });

  it("keeps to the property's hosts", async () => {
    await truncateAll();
    await setUp("https://www.example.com/");
    const routes = {
      [url("/")]: html("Home", [
        "https://example.com/apex",
        "https://shop.example.com/",
      ]),
      "https://example.com/apex": html("Apex"),
    };
    const narrow = await crawl(routes);
    expect(narrow.run.scopeHosts).toEqual(["www.example.com"]);
    expect(narrow.run.pagesCrawled).toBe(1);
    expect((await pagesOf(narrow.run.id))[0]).toMatchObject({
      externalLinkCount: 2,
    });

    await truncateAll();
    await setUp("sc-domain:example.com");
    const wide = await crawl(routes);
    expect(wide.run.pagesCrawled).toBe(2);
  });

  it("renders pages up to the limit and reads links from the result", async () => {
    vi.stubEnv("AUDIT_MAX_RENDERED_PAGES", "1");
    const render = vi.fn(async () => ({
      html: '<html><head><title>Rendered</title></head><body><a href="/js">js</a></body></html>',
    }));
    const { run } = await crawl(
      { [url("/")]: html("Home"), [url("/js")]: html("Script") },
      { renderJavascript: true },
      { render },
    );

    const pages = await pagesOf(run.id);
    expect(pages.map((page) => [page.title, page.rendered])).toEqual([
      ["Rendered", true],
      ["Script", false],
    ]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(run).toMatchObject({
      status: "completed",
      stopReason: "render_limit",
      renderedPages: 1,
      isComplete: false,
    });
  });

  it("renders under the audit's name and drops a page that left the site", async () => {
    const render = vi.fn(
      async (
        page: string,
        options: {
          userAgent: string;
          mayNavigate: (url: string) => Promise<boolean>;
        },
      ) => {
        await expect(options.mayNavigate(url("/other"))).resolves.toBe(true);
        for (const refusedUrl of [
          "https://elsewhere.test/",
          url("/private/x"),
          url("/skip"),
          "chrome-error://chromewebdata/",
        ]) {
          await expect(options.mayNavigate(refusedUrl)).resolves.toBe(false);
        }
        return {
          html: "<title>Somewhere else</title>",
          url: "https://elsewhere.test/",
        };
      },
    );
    const { run } = await crawl(
      {
        [url("/robots.txt")]: text("User-agent: *\nDisallow: /private/"),
        [url("/")]: html("Home"),
      },
      { renderJavascript: true, excludePaths: ["/skip"] },
      { render },
    );

    expect((await pagesOf(run.id))[0]).toMatchObject({
      title: "Home",
      rendered: false,
    });
    expect(render.mock.calls[0]![1].userAgent).toMatch(/^RankheldAudit\//);
  });

  it("stops reading sitemaps at the time limit and keeps the start page", async () => {
    const locations = (paths: string[], tag: string) =>
      paths.map((path) => `<${tag}><loc>${url(path)}</loc></${tag}>`).join("");
    const site = fakeSite({
      [url("/")]: html("Home"),
      [url("/sitemap.xml")]: text(
        `<sitemapindex>${locations(["/a.xml", "/b.xml"], "sitemap")}</sitemapindex>`,
      ),
      [url("/a.xml")]: text(`<urlset>${locations(["/a"], "url")}</urlset>`),
      [url("/b.xml")]: text(`<urlset>${locations(["/b"], "url")}</urlset>`),
    });
    const run = await start();
    // Seven hours pass once the first child sitemap has been asked for.
    const ended = await runAudit(run.id, {
      ...deps(site),
      now: () =>
        Date.now() +
        (site.requests.some((request) => request.url.includes("/a.xml"))
          ? 7 * 3_600_000
          : 0),
    });

    expect(ended).toMatchObject({
      status: "completed",
      stopReason: "time_limit",
      pagesCrawled: 1,
      isComplete: false,
    });
    expect(
      site.requests.filter((request) => request.url.includes("/b.xml")),
    ).toEqual([]);
  });

  it("stops requesting when the run is cancelled", async () => {
    const site = fakeSite(flatSite(200));
    const run = await start({ maxPages: 200 });
    const crawling = runAudit(run.id, {
      ...deps(site),
      waitForSlot: async (_host, signal) => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        signal.throwIfAborted();
      },
    });
    await vi.waitFor(() => expect(site.requests.length).toBeGreaterThan(5), {
      timeout: 5_000,
    });
    const cancelledAt = Date.now();
    await db
      .update(auditRuns)
      .set({ heartbeatAt: new Date() })
      .where(eq(auditRuns.id, run.id));
    await runs.cancelAuditRun(userId, projectCuid, run.cuid);
    const ended = await crawling;

    expect(ended).toMatchObject({
      status: "cancelled",
      stopReason: "cancelled",
    });
    expect(Date.now() - cancelledAt).toBeLessThan(5_000);
    expect(site.requests.at(-1)!.at - cancelledAt).toBeLessThan(2_000);
    expect(await db.select().from(auditFrontier)).toEqual([]);
  });

  it("goes on after a lost worker and gives up the third time", async () => {
    const site = fakeSite(flatSite(9));
    const run = await start();
    let dead = false;
    // The first worker stops answering in the middle of a request.
    const first = runAudit(run.id, {
      ...deps(site),
      fetch: (target, options) => {
        if (!target.endsWith("/p4")) return site.fetch(target, options);
        dead = true;
        return new Promise((_, reject) =>
          options!.signal!.addEventListener("abort", () =>
            reject(options!.signal!.reason),
          ),
        );
      },
    });
    await vi.waitFor(() => expect(dead).toBe(true), { timeout: 5_000 });

    const second = await runAudit(run.id, deps(site));
    expect(await first).toBeNull();
    expect(second).toMatchObject({
      status: "completed",
      pagesCrawled: 10,
      resumeCount: 1,
    });
    const asked = site.paths().filter((path) => path.startsWith("/p"));
    expect(new Set(asked).size).toBe(asked.length);

    const again = await start();
    await db
      .update(auditRuns)
      .set({ status: "running", resumeCount: 2 })
      .where(eq(auditRuns.id, again.id));
    const third = await runAudit(again.id, deps(site));
    expect(third).toMatchObject({
      status: "failed",
      stopReason: "worker_restart",
    });
  });

  it("fails a run on an internal error without telling its cause", async () => {
    const run = await start();
    await expect(
      runAudit(run.id, {
        ...deps(fakeSite({})),
        waitForSlot: async () => {
          throw new Error("redis password is hunter2");
        },
      }),
    ).rejects.toThrow("hunter2");
    const view = await runs.getAuditRun(userId, projectCuid, run.cuid);
    expect(view).toMatchObject({
      status: "failed",
      errorMessage: "INTERNAL_ERROR",
    });
  });

  it("keeps the pages of the last three runs and every summary", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      ids.push((await crawl(flatSite(2))).run.id);
    }
    const rows = await db.select().from(auditRuns).orderBy(asc(auditRuns.id));

    expect(rows.map((row) => row.prunedAt !== null)).toEqual([
      true,
      false,
      false,
      false,
    ]);
    expect(await pagesOf(ids[0]!)).toEqual([]);
    expect(
      await db.select().from(auditLinks).where(eq(auditLinks.runId, ids[0]!)),
    ).toEqual([]);
    expect(rows[0]!.summary).toMatchObject({ pages: 3 });
  });

  it("paginates runs and pages and deletes a run", async () => {
    const first = await crawl(flatSite(3));
    const second = await crawl(flatSite(3));

    const page1 = await runs.listAuditRuns(userId, projectCuid, { limit: 1 });
    expect(page1.runs.map((run) => run.cuid)).toEqual([second.run.cuid]);
    const page2 = await runs.listAuditRuns(userId, projectCuid, {
      limit: 1,
      cursor: page1.nextCursor!,
    });
    expect(page2.runs.map((run) => run.cuid)).toEqual([first.run.cuid]);
    expect(page2.nextCursor).toBeNull();

    const some = await results.listAuditPages(
      userId,
      projectCuid,
      first.run.cuid,
      {
        limit: 3,
      },
    );
    expect(some.pages).toHaveLength(3);
    expect(some.pages[0]).not.toHaveProperty("runId");
    const rest = await results.listAuditPages(
      userId,
      projectCuid,
      first.run.cuid,
      {
        limit: 3,
        cursor: some.nextCursor!,
      },
    );
    expect(rest).toMatchObject({ nextCursor: null });
    expect(rest.pages).toHaveLength(1);

    const newest = await results.listAuditPages(
      userId,
      projectCuid,
      first.run.cuid,
      { limit: 3, order: "desc" },
    );
    expect(newest.pages.map((page) => page.url)).toEqual(
      [...rest.pages, ...some.pages.slice().reverse()]
        .slice(0, 3)
        .map((page) => page.url),
    );
    const older = await results.listAuditPages(
      userId,
      projectCuid,
      first.run.cuid,
      { limit: 3, order: "desc", cursor: newest.nextCursor! },
    );
    expect(older.pages.map((page) => page.url)).toEqual([some.pages[0]!.url]);

    await runs.deleteAuditRun(userId, projectCuid, first.run.cuid);
    expect(await pagesOf(first.run.id)).toEqual([]);
    await expect(
      runs.getAuditRun(userId, projectCuid, first.run.cuid),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("allows one active run per project and cancels a queued one", async () => {
    const run = await start();
    await expect(start()).rejects.toMatchObject({
      statusCode: 409,
      message: "AUDIT_RUN_ACTIVE",
    });

    const view = await runs.cancelAuditRun(userId, projectCuid, run.cuid);
    expect(view).toMatchObject({ status: "cancelled" });
    expect(queue.removeRunJob).toHaveBeenCalledWith(run.id);
    expect(await runAudit(run.id, deps(fakeSite({})))).toBeNull();
    await expect(
      runs.cancelAuditRun(userId, projectCuid, run.cuid),
    ).rejects.toMatchObject({ statusCode: 409 });

    const again = await runs.rerunAuditRun(userId, projectCuid, run.cuid, {
      renderAvailable: true,
    });
    expect(again.options).toEqual(run.options);
  });

  it("answers 404 for another project's run", async () => {
    const run = await start();
    const other = await makeProject({ userId });
    await expect(
      runs.getAuditRun(userId, other.cuid, run.cuid),
    ).rejects.toMatchObject({ statusCode: 404 });
    const stranger = await makeUser();
    await expect(
      runs.getAuditRun(stranger.id, projectCuid, run.cuid),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("fails a run that could not be queued", async () => {
    queue.enqueueRun.mockRejectedValueOnce(new Error("redis down"));
    await expect(start()).rejects.toMatchObject({ statusCode: 503 });
    const [row] = await db.select().from(auditRuns);
    expect(row).toMatchObject({ status: "failed" });
  });

  it("starts due schedules and stores why one was skipped", async () => {
    const context = { renderAvailable: false };
    await schedules.putAuditSchedule(
      userId,
      projectCuid,
      { enabled: true, frequency: "weekly", options: {} },
      context,
    );
    const later = (days: number) => new Date(Date.now() + days * 86_400_000);

    expect(
      await schedules.runDueAuditSchedules({ now: later(1), ...context }),
    ).toEqual({ started: 0, skipped: 0 });
    expect(
      await schedules.runDueAuditSchedules({ now: later(8), ...context }),
    ).toEqual({ started: 1, skipped: 0 });
    const [row] = await db.select().from(auditRuns);
    expect(row).toMatchObject({ trigger: "schedule", createdBy: null });

    await schedules.runDueAuditSchedules({ now: later(16), ...context });
    expect(
      (await schedules.getAuditSchedule(userId, projectCuid)).schedule,
    ).toMatchObject({ lastSkipReason: "AUDIT_RUN_ACTIVE" });

    google.fetchSites.mockResolvedValue([]);
    await schedules.runDueAuditSchedules({ now: later(24), ...context });
    expect(
      (await schedules.getAuditSchedule(userId, projectCuid)).schedule,
    ).toMatchObject({ lastSkipReason: "no_property" });
  });

  it("ends runs that have neither worker nor job", async () => {
    const run = await start();
    expect(await schedules.failSilentRuns(new Date())).toBe(0);
    const later = new Date(Date.now() + 11 * 60_000);
    queue.hasRunJob.mockResolvedValueOnce(true);
    expect(await schedules.failSilentRuns(later)).toBe(0);
    expect(await schedules.failSilentRuns(later)).toBe(1);
    expect(await runs.getAuditRun(userId, projectCuid, run.cuid)).toMatchObject(
      { status: "failed", stopReason: "worker_restart" },
    );
  });
});

describeIntegration("who may be audited", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.clearAllMocks();
  });

  const refusal = (reason: string) => ({
    statusCode: 422,
    message: "AUDIT_HOST_NOT_ALLOWED",
    data: expect.objectContaining({ reason }),
  });

  it("refuses a project without a property before asking the site", async () => {
    await setUp(null);
    await expect(start()).rejects.toMatchObject(refusal("no_property"));
    expect(queue.enqueueRun).not.toHaveBeenCalled();
    expect(await db.select().from(auditRuns)).toEqual([]);
  });

  it("refuses a connection that needs to be renewed", async () => {
    await setUp();
    await db.update(gscConnections).set({ reauthRequiredAt: new Date() });
    await expect(start()).rejects.toMatchObject(refusal("no_property"));
  });

  it.each([
    ["the account cannot see", []],
    [
      "the account has not verified",
      [{ siteUrl: "sc-domain:example.com", verified: false }],
    ],
  ])("refuses a property %s", async (_, sites) => {
    await setUp();
    google.fetchSites.mockResolvedValue(sites);
    await expect(start()).rejects.toMatchObject(refusal("no_property"));
  });

  it("refuses another user's connection", async () => {
    await setUp();
    const other = await makeUser();
    await db.update(gscConnections).set({ userId: other.id });
    await expect(start()).rejects.toMatchObject(refusal("no_property"));
  });

  it("says when Google cannot be asked", async () => {
    await setUp();
    google.fetchSites.mockRejectedValue(new Error("ETIMEDOUT"));
    await expect(start()).rejects.toMatchObject({ statusCode: 503 });
    google.fetchSites.mockRejectedValue(
      Object.assign(new Error("invalid_grant"), {}),
    );
    expect(await loadCrawlProperty(projectId)).toBeNull();
  });

  it("fails a queued run when Google cannot be asked in the worker", async () => {
    await setUp();
    const run = await start();
    google.fetchSites.mockRejectedValue(new Error("ETIMEDOUT"));
    expect(await runAudit(run.id, deps(fakeSite({})))).toMatchObject({
      status: "failed",
      errorMessage: "SEARCH_CONSOLE_UNAVAILABLE",
    });
  });

  it("covers a domain property's subdomains but no other host", async () => {
    await setUp("sc-domain:example.com");
    await expect(
      start({ startUrl: "https://example.org/" }),
    ).rejects.toMatchObject(refusal("host_not_covered"));
    await expect(
      start({ startUrl: "https://blog.example.com/" }),
    ).resolves.toBeTruthy();
  });

  it("covers a URL-prefix property's host only", async () => {
    await setUp("https://www.example.com/");
    await expect(
      start({ startUrl: "https://shop.example.com/" }),
    ).rejects.toMatchObject(refusal("host_not_covered"));
  });

  it("checks again in the worker, before any request", async () => {
    await setUp();
    const run = await start();
    google.fetchSites.mockResolvedValue([]);
    const site = fakeSite(flatSite(2));
    expect(await runAudit(run.id, deps(site))).toMatchObject({
      status: "failed",
      blockReason: "no_property",
    });
    expect(site.requests).toEqual([]);
  });
});

describeIntegration("request slots", () => {
  it("starts at most one request a second per host", async () => {
    const { waitForSlot } = await import("#server/services/audit/politeness");
    const signal = new AbortController().signal;
    const host = `slot-${Date.now()}.test`;
    const startedAt = Date.now();
    await waitForSlot(host, signal);
    await waitForSlot("other.test", signal);
    expect(Date.now() - startedAt).toBeLessThan(500);
    await waitForSlot(host, signal);
    await waitForSlot(host, signal);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_900);
  });
});
