import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { UnrecoverableError } from "bullmq";
import { eq, and } from "drizzle-orm";

import { db } from "#server/db";
import {
  pages,
  gscDailyPage,
  gscDailyQueryPage,
  gscDailyPageCountry,
  sitemapFetchEvents,
  sitemapUrlMembershipEvents,
  syncEvents,
  projects,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeDailyPage,
  makeDailyPageCountry,
  makeDailyQueryPage,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processPageDiscovery before it is rewired onto the service layer. Do not
 * "fix" anything found here; a bug pinned as-is is reported separately for a
 * sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. `globalThis.fetch` — the ONLY network boundary for the sitemap source
 *    (`fetchUrl` inside the processor). Stubbed via `vi.stubGlobal("fetch",
 *    ...)`, routed by URL per test, hand-built as plain `Response`/`htmlResponse`-
 *    style objects. An unmatched URL throws loudly so a test can't silently
 *    pass on the wrong request. The GSC source does NOT call any network
 *    client — it reads directly from the `gsc_daily_page` table via `db`, so
 *    seeding that table (via `makeDailyPage`) is the entire "GSC source"
 *    stub surface; nothing needs to be mocked for it.
 *
 * 2. "#server/infra/outbound/url-policy" — `checkUrl` does a real `dns/promises`
 *    lookup (a real network call under plain Node/Vitest, forbidden by the
 *    task brief). Replaced with a `vi.fn()` that resolves
 *    `{ valid: true, pinnedIp: "203.0.113.10" }` by default; individual
 *    tests reconfigure it to reject with the mocked `UrlValidationError`
 *    class (re-exported from this same mock, so the processor's
 *    `error instanceof UrlValidationError` check still matches) to exercise
 *    the SSRF-rejection branch on the sitemap boundary without touching DNS.
 *
 * 3. "ioredis" — module-wide shared mock (`redisMocks`), identical rationale
 *    to the sibling processor suites: `#server/services/events/project-events`
 *    (`publishProjectEvent`, real, NOT mocked) constructs its own
 *    `new Redis()` at module load; the mock constructor always returns this
 *    same object, so `redisMocks.publish` proves the pub/sub side.
 *    `#server/services/events/project-events` is deliberately NOT mocked — its write to
 *    `sync_events` runs for real against the test database, which is what
 *    lets these tests assert on persisted rows instead of a mock's call
 *    args.
 *
 * 4. "../../queues" — `queues.pageStatusCheck.add` and
 *    `queues.cwvOnDiscovery.add` are `vi.fn()`s (the only two queue members
 *    this processor touches). A real BullMQ `Queue` needs a working ioredis
 *    connection surface (`duplicate()`, blocking clients, etc.) the plain
 *    "ioredis" mock above does not provide, so mocking `../../queues`
 *    directly (like the sibling processor/scheduler suites) is the boundary.
 *
 * Nothing else is mocked: `db`, `#server/db/schema`, `xml2js`, and `tldts`
 * (registrable-domain extraction) all run for real.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })` pins
 * `new Date()` to 2026-07-15T12:00:00.000Z. The processor stamps
 * `pages.firstSeenDate`/`lastSeenDate` from
 * `new Date().toISOString().split("T")[0]`, so this pins those to
 * "2026-07-15" deterministically. TZ=UTC.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");
const TODAY = "2026-07-15";

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const validateUrlMock = vi.hoisted(() =>
  vi.fn(async (_url: string) => ({ valid: true, pinnedIp: "203.0.113.10" })),
);

const pageStatusCheckAddMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "job" })),
);
const cwvOnDiscoveryAddMock = vi.hoisted(() =>
  vi.fn(async () => ({ id: "job" })),
);

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => {
    await validateUrlMock(url);
    return { url: new URL(url), address: "93.184.216.34" };
  },
}));

vi.mock("#server/infra/outbound/safe-fetch", async (importActual) => {
  const actual =
    await importActual<typeof import("#server/infra/outbound/safe-fetch")>();
  const { connectViaGlobalFetch } = await import("#server/test/outbound");
  return {
    ...actual,
    safeFetch: actual.createSafeFetch({ connect: connectViaGlobalFetch }),
  };
});

vi.mock("../../queues", () => ({
  queues: {
    pageStatusCheck: { add: pageStatusCheckAddMock },
    cwvOnDiscovery: { add: cwvOnDiscoveryAddMock },
  },
}));

const { processPageDiscovery } = await import("../page-discovery");
const { UrlValidationError: MockUrlValidationError } =
  await import("#server/infra/outbound/url-policy");

function xmlResponse(xml: string, status = 200) {
  return new Response(xml, {
    status,
    headers: { "content-type": "application/xml" },
  });
}

function urlset(locs: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${locs.map((loc) => `  <url><loc>${loc}</loc></url>`).join("\n")}
</urlset>`;
}

function sitemapIndex(locs: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${locs.map((loc) => `  <sitemap><loc>${loc}</loc></sitemap>`).join("\n")}
</sitemapindex>`;
}

function notFound() {
  return new Response("Not Found", { status: 404 });
}

describeIntegration("processPageDiscovery", () => {
  const testUserId = "test-user-page-discovery";
  let projectId: number;
  let propertyId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.set.mockClear();
    redisMocks.del.mockClear();
    redisMocks.get.mockClear();
    redisMocks.publish.mockClear();
    validateUrlMock.mockReset().mockResolvedValue({
      valid: true,
      pinnedIp: "203.0.113.10",
    });
    pageStatusCheckAddMock.mockReset().mockResolvedValue({ id: "job" });
    cwvOnDiscoveryAddMock.mockReset().mockResolvedValue({ id: "job" });

    await makeUser({ id: testUserId, email: "page-discovery@example.com" });
    const project = await makeProject({
      userId: testUserId,
      cuid: "test-page-discovery-project",
      rootUrl: "https://example.com",
    });
    projectId = project.id;
    const property = await makeGscProperty({
      projectId,
      propertyUrl: "sc-domain:example.com",
      propertyType: "domain",
    });
    propertyId = property.id;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  afterAll(async () => {
    await truncateAll();
  });

  function job(
    overrides: {
      projectGscPropertyId?: number;
      discoverySources?: string[];
    } = {},
  ) {
    return {
      data: { projectGscPropertyId: propertyId, ...overrides },
    };
  }

  // -------------------------------------------------------------------
  // Rows written: happy path across both sources, incl. cross-source dedup
  // and an "already known" page that is updated, not re-created.
  // -------------------------------------------------------------------

  it("gsc+sitemap happy path: writes pages (new + updated), links pageId back into gsc_daily_page/query_page/page_country, emits status-check+cwv jobs per page, persists+publishes a discovery event, and returns the exact counts", async () => {
    // GSC source: "pricing" (also present in sitemap -> cross-source dedup)
    // and "from-gsc" (pre-existing page -> update path, not insert).
    await makeDailyPage({
      propertyId,
      date: "2026-07-10",
      pageUrl: "https://example.com/pricing",
    });
    await makeDailyPage({
      propertyId,
      date: "2026-07-10",
      pageUrl: "https://example.com/from-gsc",
    });
    await makeDailyQueryPage({
      propertyId,
      date: "2026-07-10",
      query: "rankheld",
      pageUrl: "https://example.com/pricing",
    });
    await makeDailyPageCountry({
      propertyId,
      date: "2026-07-10",
      pageUrl: "https://example.com/pricing",
      country: "deu",
    });

    const existingPage = await makePage({
      projectId,
      url: "https://example.com/from-gsc",
      firstSeenDate: "2026-01-01",
      lastSeenDate: "2026-01-01",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/sitemap.xml") {
          return xmlResponse(
            urlset([
              "https://example.com/pricing",
              "https://example.com/from-sitemap",
            ]),
          );
        }
        if (url === "https://example.com/sitemap_index.xml") return notFound();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const result = await processPageDiscovery(job());

    expect(result).toEqual({
      success: true,
      projectGscPropertyId: propertyId,
      urlsDiscovered: 3, // pricing (deduped across sources), from-gsc, from-sitemap
      urlsRejected: 0, // reported now instead of being dropped silently
      // ADDITIVE: `urlsDiscovered` merges both sources, so it could never
      // answer "did the sitemap step find anything" — which is the question
      // when every page reports "not in sitemap".
      sitemapUrlsFound: 2,
      // The `/sitemap_index.xml` candidate 404s here, and a miss on a guessed
      // path is not an error — only a sitemap that answers and still yields
      // nothing (403, parse failure, dead sub-sitemap) lands in this list.
      sitemapErrors: [],
      newPagesCreated: 2, // pricing, from-sitemap
      existingPagesUpdated: 1, // from-gsc
      sourcesProcessed: ["gsc", "sitemap"],
    });

    const allPages = await db
      .select()
      .from(pages)
      .where(eq(pages.projectId, projectId));
    expect(allPages).toHaveLength(3); // NOT 4 -- the cross-source duplicate collapsed to one row
    const byUrl = Object.fromEntries(allPages.map((p) => [p.url, p]));

    expect(byUrl["https://example.com/pricing"]).toEqual(
      expect.objectContaining({ firstSeenDate: TODAY, lastSeenDate: TODAY }),
    );
    expect(byUrl["https://example.com/from-sitemap"]).toEqual(
      expect.objectContaining({ firstSeenDate: TODAY, lastSeenDate: TODAY }),
    );
    // Already-known page: NOT re-created (still the same row id), firstSeenDate
    // untouched, lastSeenDate advanced to today.
    expect(byUrl["https://example.com/from-gsc"]).toEqual(
      expect.objectContaining({
        id: existingPage.id,
        firstSeenDate: "2026-01-01",
        lastSeenDate: TODAY,
      }),
    );

    const pricingPage = byUrl["https://example.com/pricing"]!;
    const [gscDailyPageRow] = await db
      .select()
      .from(gscDailyPage)
      .where(
        and(
          eq(gscDailyPage.projectGscPropertyId, propertyId),
          eq(gscDailyPage.pageUrl, "https://example.com/pricing"),
        ),
      );
    expect(gscDailyPageRow!.pageId).toBe(pricingPage.id);
    const [gscDailyQueryPageRow] = await db
      .select()
      .from(gscDailyQueryPage)
      .where(
        and(
          eq(gscDailyQueryPage.projectGscPropertyId, propertyId),
          eq(gscDailyQueryPage.pageUrl, "https://example.com/pricing"),
        ),
      );
    expect(gscDailyQueryPageRow!.pageId).toBe(pricingPage.id);
    const [gscDailyPageCountryRow] = await db
      .select()
      .from(gscDailyPageCountry)
      .where(
        and(
          eq(gscDailyPageCountry.projectGscPropertyId, propertyId),
          eq(gscDailyPageCountry.pageUrl, "https://example.com/pricing"),
        ),
      );
    expect(gscDailyPageCountryRow!.pageId).toBe(pricingPage.id);

    // Status-check + CWV jobs fan out per discovered page (project cwvEnabled defaults true).
    expect(pageStatusCheckAddMock).toHaveBeenCalledTimes(3);
    // RE-RECORDED (RANKH-61): a page without a desktop run in the last 28 days
    // also gets a desktop job, so three pages make six.
    expect(cwvOnDiscoveryAddMock).toHaveBeenCalledTimes(6);
    expect(pageStatusCheckAddMock).toHaveBeenCalledWith(
      `page-status-check-${pricingPage.id}`,
      { pageId: pricingPage.id },
      // RE-RECORDED: the fan-out no longer restates retry/retention. Both are
      // the target queue's defaultJobOptions now (server/workers/queues.ts),
      // which is also where the fan-out's retry semantics are now asserted.
    );
    expect(cwvOnDiscoveryAddMock).toHaveBeenCalledWith(
      `cwv-on-discovery-${pricingPage.id}`,
      {
        pageId: pricingPage.id,
        pageUrl: "https://example.com/pricing",
        device: "mobile",
      },
      // RE-RECORDED: the fan-out no longer restates retry/retention. Both are
      // the target queue's defaultJobOptions now (server/workers/queues.ts),
      // which is also where the fan-out's retry semantics are now asserted.
    );

    expect(cwvOnDiscoveryAddMock).toHaveBeenCalledWith(
      `cwv-on-discovery-desktop-${pricingPage.id}`,
      {
        pageId: pricingPage.id,
        pageUrl: "https://example.com/pricing",
        device: "desktop",
      },
      // One desktop job per page at a time, however often discovery runs.
      { jobId: `cwv-desktop-${pricingPage.id}`, priority: 10 },
    );

    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual(
      expect.objectContaining({
        type: "page-discovery",
        metadata: expect.objectContaining({
          count_discovered: 3,
          count_new: 2,
          count_updated: 1,
        }),
      }),
    );
    expect(redisMocks.publish).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      expect.stringContaining("page-discovery"),
    );

    // Real sitemap-membership tracking: the successfully-fetched candidate
    // (sitemap.xml) gets a fetch event + one "added" membership row per
    // domain-validated URL it contributed. The 404'd candidate
    // (sitemap_index.xml) gets neither -- it was never a real sitemap.
    const fetchEventRows = await db
      .select()
      .from(sitemapFetchEvents)
      .where(eq(sitemapFetchEvents.projectId, projectId));
    expect(fetchEventRows).toHaveLength(1);
    expect(fetchEventRows[0]).toEqual(
      expect.objectContaining({
        sitemapId: "https://example.com/sitemap.xml",
        fetchStatus: "ok",
        urlCount: 2,
        newUrls: 2,
        removedUrls: 0,
      }),
    );

    const membershipRows = await db
      .select()
      .from(sitemapUrlMembershipEvents)
      .where(eq(sitemapUrlMembershipEvents.projectId, projectId));
    const membershipByUrl = Object.fromEntries(
      membershipRows.map((row) => [row.pageUrl, row]),
    );
    expect(membershipRows).toHaveLength(2);
    expect(membershipByUrl["https://example.com/pricing"]).toEqual(
      expect.objectContaining({
        sitemapId: "https://example.com/sitemap.xml",
        event: "added",
      }),
    );
    expect(membershipByUrl["https://example.com/from-sitemap"]).toEqual(
      expect.objectContaining({
        sitemapId: "https://example.com/sitemap.xml",
        event: "added",
      }),
    );
  });

  // NEW: a sitemap that answers but yields nothing used to leave no trace at
  // all — `fetchAllSitemapUrls` swallowed the reason and returned `[]`, and
  // the caller only wrote an event when that array was non-empty. The whole
  // symptom was "every page reads: not in sitemap", with nothing anywhere
  // saying why.
  it("a sitemap that answers but yields no URLs is recorded as a failed crawl, with the reason on the row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        // The index resolves, its only child is forbidden — a bot filter in
        // front of the sub-sitemap, which is what a 403 usually is.
        if (url === "https://example.com/sitemap.xml") {
          return xmlResponse(
            sitemapIndex(["https://example.com/sitemap_pages.xml"]),
          );
        }
        if (url === "https://example.com/sitemap_pages.xml") {
          return new Response("Forbidden", { status: 403 });
        }
        if (url === "https://example.com/sitemap_index.xml") return notFound();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const result = await processPageDiscovery(
      job({ discoverySources: ["sitemap"] }),
    );

    expect(result).toMatchObject({
      sitemapUrlsFound: 0,
      sitemapErrors: [
        "https://example.com/sitemap.xml: https://example.com/sitemap_pages.xml: HTTP 403",
      ],
    });

    const fetchEvents = await db
      .select()
      .from(sitemapFetchEvents)
      .where(eq(sitemapFetchEvents.projectId, projectId));

    // One row for the sitemap that failed; nothing for the 404 candidate,
    // which is only ever a guess.
    expect(fetchEvents).toHaveLength(1);
    expect(fetchEvents[0]).toEqual(
      expect.objectContaining({
        sitemapId: "https://example.com/sitemap.xml",
        fetchStatus: "error",
        urlCount: null,
      }),
    );
    expect(fetchEvents[0]?.errorMessage).toContain("HTTP 403");

    // No membership events: a failed fetch says nothing about whether the
    // sitemap's URLs still exist.
    const membership = await db
      .select()
      .from(sitemapUrlMembershipEvents)
      .where(eq(sitemapUrlMembershipEvents.projectId, projectId));
    expect(membership).toHaveLength(0);
  });

  it('second sitemap crawl: a URL missing from the new fetch gets a "removed" membership event, a URL still present does not get re-added', async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/sitemap.xml") {
          return xmlResponse(
            urlset([
              "https://example.com/pricing",
              "https://example.com/from-sitemap",
            ]),
          );
        }
        if (url === "https://example.com/sitemap_index.xml") return notFound();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );
    await processPageDiscovery(job());

    // Second crawl: "from-sitemap" has dropped out of the sitemap.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        if (url === "https://example.com/sitemap.xml") {
          return xmlResponse(urlset(["https://example.com/pricing"]));
        }
        if (url === "https://example.com/sitemap_index.xml") return notFound();
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );
    await processPageDiscovery(job());

    const membershipRows = await db
      .select()
      .from(sitemapUrlMembershipEvents)
      .where(eq(sitemapUrlMembershipEvents.projectId, projectId));

    const pricingEvents = membershipRows.filter(
      (row) => row.pageUrl === "https://example.com/pricing",
    );
    // Present in both crawls: "added" every run, never "removed".
    expect(pricingEvents).toHaveLength(2);
    expect(pricingEvents.every((row) => row.event === "added")).toBe(true);

    const fromSitemapEvents = membershipRows.filter(
      (row) => row.pageUrl === "https://example.com/from-sitemap",
    );
    // Present in crawl 1 ("added"), absent from crawl 2 ("removed").
    expect(fromSitemapEvents).toHaveLength(2);
    expect(fromSitemapEvents.map((row) => row.event).sort()).toEqual([
      "added",
      "removed",
    ]);

    const fetchEventRows = await db
      .select()
      .from(sitemapFetchEvents)
      .where(eq(sitemapFetchEvents.projectId, projectId))
      .orderBy(sitemapFetchEvents.capturedAt);
    expect(fetchEventRows).toHaveLength(2);
    expect(fetchEventRows[1]).toEqual(
      expect.objectContaining({ urlCount: 1, newUrls: 0, removedUrls: 1 }),
    );
  });

  it("cwvEnabled:false on the project: enqueues page-status-check but NEVER cwv-on-discovery", async () => {
    const noCwvProject = await makeProject({
      userId: testUserId,
      cuid: "test-page-discovery-no-cwv",
      rootUrl: "https://nocwv-corp.com",
    });
    // cwvEnabled has no dedicated factory field; set it directly.
    await db
      .update(projects)
      .set({ cwvEnabled: false })
      .where(eq(projects.id, noCwvProject.id));
    const noCwvProperty = await makeGscProperty({
      projectId: noCwvProject.id,
      propertyUrl: "sc-domain:nocwv-corp.com",
    });
    await makeDailyPage({
      propertyId: noCwvProperty.id,
      date: "2026-07-10",
      pageUrl: "https://nocwv-corp.com/a",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFound()),
    );

    await processPageDiscovery(job({ projectGscPropertyId: noCwvProperty.id }));

    expect(pageStatusCheckAddMock).toHaveBeenCalledTimes(1);
    expect(cwvOnDiscoveryAddMock).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------
  // Deduplication and URL normalization: dedup is LITERAL string equality
  // on the discovered URL. Nothing is normalized before insert.
  // -------------------------------------------------------------------

  describe("URL normalization / dedup", () => {
    it("(pinned as-is) trailing slash, scheme, www, query string, fragment, path case, and percent-encoding all produce SEPARATE pages -- only byte-identical strings collapse", async () => {
      const variants = [
        "https://example.com/story",
        "https://example.com/story/", // trailing slash
        "http://example.com/story", // scheme
        "https://www.example.com/story", // www (same registrable domain, different string)
        "https://example.com/story?x=1", // query string
        "https://example.com/story#frag", // fragment
        "https://EXAMPLE.com/Story", // hostname case differs AND path case differs
        "https://example.com/caf%C3%A9", // percent-encoded
        "https://example.com/café", // raw unicode (distinct string from the percent-encoded one)
      ];
      for (const url of variants) {
        await makeDailyPage({ propertyId, date: "2026-07-10", pageUrl: url });
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => notFound()),
      );

      const result = await processPageDiscovery(
        job({ discoverySources: ["gsc"] }),
      );

      expect(result.newPagesCreated).toBe(variants.length);
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages).toHaveLength(variants.length);
      expect(new Set(allPages.map((p) => p.url))).toEqual(new Set(variants));
    });

    it("the SAME string discovered from both gsc and sitemap collapses to exactly one page (Set-based dedup)", async () => {
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://example.com/dup",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/sitemap.xml") {
            return xmlResponse(urlset(["https://example.com/dup"]));
          }
          if (url === "https://example.com/sitemap_index.xml")
            return notFound();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      const result = await processPageDiscovery(job());

      expect(result.urlsDiscovered).toBe(1);
      expect(result.newPagesCreated).toBe(1);
      const rows = await db
        .select()
        .from(pages)
        .where(
          and(
            eq(pages.projectId, projectId),
            eq(pages.url, "https://example.com/dup"),
          ),
        );
      expect(rows).toHaveLength(1);
    });
  });

  // -------------------------------------------------------------------
  // Per-source behaviour, including the accounting gap: a URL rejected for
  // domain mismatch is dropped with NO counter anywhere in the observable
  // output (return value, db rows, or events).
  // -------------------------------------------------------------------

  describe("per-source behaviour", () => {
    it("discoverySources:['gsc'] only: sitemap is never fetched and no sitemap-only URL is created", async () => {
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://example.com/gsc-only",
      });
      const fetchSpy = vi.fn(async () => {
        throw new Error("fetch must not be called");
      });
      vi.stubGlobal("fetch", fetchSpy);

      const result = await processPageDiscovery(
        job({ discoverySources: ["gsc"] }),
      );

      expect(result.sourcesProcessed).toEqual(["gsc"]);
      expect(fetchSpy).not.toHaveBeenCalled();
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/gsc-only",
      ]);
    });

    it("discoverySources:['sitemap'] only: gsc_daily_page rows are never read, even though matching rows exist", async () => {
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://example.com/gsc-ignored",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/sitemap.xml") {
            return xmlResponse(urlset(["https://example.com/only-page"]));
          }
          if (url === "https://example.com/sitemap_index.xml")
            return notFound();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      const result = await processPageDiscovery(
        job({ discoverySources: ["sitemap"] }),
      );

      expect(result.sourcesProcessed).toEqual(["sitemap"]);
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/only-page",
      ]);
    });

    it("gsc source with a URL fetch/network error on the sitemap side does not stop the gsc side: both sources still contribute, job still succeeds", async () => {
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://example.com/gsc-survives",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new Error("ECONNREFUSED");
        }),
      );

      const result = await processPageDiscovery(job());

      expect(result.success).toBe(true);
      expect(result.sourcesProcessed).toEqual(["gsc", "sitemap"]);
      expect(result.urlsDiscovered).toBe(1); // only the gsc URL; sitemap contributed 0, silently
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/gsc-survives",
      ]);
    });

    it("sitemap URL fails SSRF validation: sitemap contributes 0 urls, no throw, gsc side unaffected", async () => {
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://example.com/gsc-ok",
      });
      validateUrlMock.mockRejectedValue(
        new MockUrlValidationError(
          "Resolved IP 10.0.0.5 is in a private or reserved range",
          "PRIVATE_IP_DETECTED",
        ),
      );
      const fetchSpy = vi.fn(async () => {
        throw new Error("fetch must not be called once validateUrl rejects");
      });
      vi.stubGlobal("fetch", fetchSpy);

      const result = await processPageDiscovery(job());

      expect(result.success).toBe(true);
      expect(result.urlsDiscovered).toBe(1);
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("(pinned as-is) BUG: a gsc URL rejected for registrable-domain mismatch is silently dropped -- not counted in urlsDiscovered, not visible in newPagesCreated/existingPagesUpdated, not present in sourcesProcessed as a distinct signal, and no page/event/row records the rejection anywhere", async () => {
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://example.com/allowed",
      });
      await makeDailyPage({
        propertyId,
        date: "2026-07-10",
        pageUrl: "https://totally-different.example/rejected",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => notFound()),
      );

      const result = await processPageDiscovery(job());

      // The rejected URL vanishes from every observable count: urlsDiscovered
      // reflects only the allowed URL, and sourcesProcessed still claims "gsc"
      // ran successfully with no indication one of its two candidates was
      // dropped.
      expect(result).toEqual(
        expect.objectContaining({
          urlsDiscovered: 1,
          newPagesCreated: 1,
          existingPagesUpdated: 0,
          sourcesProcessed: ["gsc", "sitemap"],
        }),
      );
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/allowed",
      ]);

      const events = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId));
      expect(events[0]!.metadata).toEqual(
        expect.objectContaining({ count_discovered: 1, count_new: 1 }),
      );
      // Nothing in sync_events, pages, gsc_daily_page, or the return value
      // records that a second URL was ever seen and rejected.
    });

    it("(pinned as-is) a sitemap URL rejected for registrable-domain mismatch is silently dropped the same way", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/sitemap.xml") {
            return xmlResponse(
              urlset([
                "https://example.com/allowed-sitemap",
                "https://other-domain.example/rejected",
              ]),
            );
          }
          if (url === "https://example.com/sitemap_index.xml")
            return notFound();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      const result = await processPageDiscovery(job());

      expect(result.urlsDiscovered).toBe(1);
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/allowed-sitemap",
      ]);
    });
  });

  // -------------------------------------------------------------------
  // Job state: throw vs UnrecoverableError. RE-RECORDED (spec 3.1): both
  // branches below named a row or a stored value that can never become valid
  // by waiting, and both were retried three times regardless. They now
  // dead-letter via `missingRow` (server/workers/lib/job-failures.ts).
  // Messages are unchanged and `UnrecoverableError extends Error`, so only
  // the retry behaviour moved; every side-effect assertion is untouched.
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    it("property not found: throws UnrecoverableError so BullMQ dead-letters instead of retrying", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => notFound()),
      );
      await expect(
        processPageDiscovery(job({ projectGscPropertyId: 999_999 })),
      ).rejects.toThrow("Property 999999 not found");

      try {
        await processPageDiscovery(job({ projectGscPropertyId: 999_999 }));
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(UnrecoverableError);
      }
    });

    it("propertyUrl that fails registrable-domain extraction entirely: throws UnrecoverableError, no page/event side effects", async () => {
      const badProject = await makeProject({
        userId: testUserId,
        cuid: "test-page-discovery-bad-domain",
      });
      const badProperty = await makeGscProperty({
        projectId: badProject.id,
        propertyUrl: "http://", // new URL("http://") throws -> extractRegistrableDomain returns null
        propertyType: "url",
      });
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => notFound()),
      );

      await expect(
        processPageDiscovery(job({ projectGscPropertyId: badProperty.id })),
      ).rejects.toThrow(
        "Invalid property URL: cannot extract registrable domain from http://",
      );

      const events = await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, badProject.id));
      expect(events).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------
  // Idempotency: running the same job twice must not duplicate pages, even
  // though it DOES re-enqueue downstream jobs both times (no run-level dedup
  // guard exists in this processor).
  // -------------------------------------------------------------------

  it("running the same job twice: page rows are NOT duplicated (second run is all updates), but status-check/cwv jobs ARE enqueued again", async () => {
    await makeDailyPage({
      propertyId,
      date: "2026-07-10",
      pageUrl: "https://example.com/idem",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFound()),
    );

    const first = await processPageDiscovery(job());
    expect(first).toEqual(
      expect.objectContaining({ newPagesCreated: 1, existingPagesUpdated: 0 }),
    );

    const second = await processPageDiscovery(job());
    expect(second).toEqual(
      expect.objectContaining({ newPagesCreated: 0, existingPagesUpdated: 1 }),
    );

    const allPages = await db
      .select()
      .from(pages)
      .where(
        and(
          eq(pages.projectId, projectId),
          eq(pages.url, "https://example.com/idem"),
        ),
      );
    expect(allPages).toHaveLength(1); // no duplicate row

    expect(pageStatusCheckAddMock).toHaveBeenCalledTimes(2); // once per run, no dedup guard
    // One mobile and one desktop job per run; no desktop run was stored in between.
    expect(cwvOnDiscoveryAddMock).toHaveBeenCalledTimes(4);
  });

  // -------------------------------------------------------------------
  // Limits and chunking: no numeric cap on URLs discovered/inserted per run;
  // the only cap in this file is the hardcoded sitemap recursion depth (3),
  // pinned at both edges.
  // -------------------------------------------------------------------

  describe("limits and chunking", () => {
    it("no per-run cap: 15 distinct gsc URLs all become 15 pages in a single run", async () => {
      const urls = Array.from(
        { length: 15 },
        (_, i) => `https://example.com/bulk-${i}`,
      );
      for (const url of urls) {
        await makeDailyPage({ propertyId, date: "2026-07-10", pageUrl: url });
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => notFound()),
      );

      const result = await processPageDiscovery(
        job({ discoverySources: ["gsc"] }),
      );

      expect(result.newPagesCreated).toBe(15);
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages).toHaveLength(15);
    });

    it("sitemap recursion edge (allowed): a 2-level sitemap index (index -> leaf urlset) resolves into real page URLs", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/sitemap.xml") {
            return xmlResponse(
              sitemapIndex(["https://example.com/level1.xml"]),
            );
          }
          if (url === "https://example.com/level1.xml") {
            return xmlResponse(urlset(["https://example.com/leaf-page"]));
          }
          if (url === "https://example.com/sitemap_index.xml")
            return notFound();
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      const result = await processPageDiscovery(
        job({ discoverySources: ["sitemap"] }),
      );

      expect(result.urlsDiscovered).toBe(1);
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/leaf-page",
      ]);
    });

    it("(pinned as-is) BUG: sitemap recursion edge (cap hit before the leaf): a 3-level-deep sitemap index chain hits the hardcoded maxDepth=3 cutoff BEFORE reaching the leaf urlset, and the still-unresolved sitemap-index URL is inserted into `pages` verbatim, as if it were content", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL) => {
          const url = input.toString();
          if (url === "https://example.com/sitemap.xml") {
            return xmlResponse(
              sitemapIndex(["https://example.com/level1.xml"]),
            );
          }
          if (url === "https://example.com/level1.xml") {
            return xmlResponse(
              sitemapIndex(["https://example.com/level2.xml"]),
            );
          }
          if (url === "https://example.com/level2.xml") {
            // Depth cap (currentDepth=2, maxDepth-1=2) stops recursion HERE --
            // level3.xml is returned as a "page" URL, never fetched.
            return xmlResponse(
              sitemapIndex(["https://example.com/level3.xml"]),
            );
          }
          if (url === "https://example.com/sitemap_index.xml")
            return notFound();
          throw new Error(
            `Unexpected fetch (level3 must never be fetched): ${url}`,
          );
        }),
      );

      const result = await processPageDiscovery(
        job({ discoverySources: ["sitemap"] }),
      );

      expect(result.urlsDiscovered).toBe(1);
      const allPages = await db
        .select()
        .from(pages)
        .where(eq(pages.projectId, projectId));
      // The sitemap-index URL itself, unresolved, becomes a "discovered page".
      expect(allPages.map((p) => p.url)).toEqual([
        "https://example.com/level3.xml",
      ]);
    });
  });

  // -------------------------------------------------------------------
  // Events emitted: the discovery event fires even when zero pages are
  // found, and no downstream jobs are enqueued in that case.
  // -------------------------------------------------------------------

  it("zero URLs discovered from either source: still returns success, still emits a discovery event with all-zero counts, enqueues nothing downstream", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => notFound()),
    );

    const result = await processPageDiscovery(job());

    expect(result).toEqual({
      success: true,
      projectGscPropertyId: propertyId,
      urlsDiscovered: 0,
      urlsRejected: 0,
      // Both candidate paths 404: a miss on a guessed path, not a failure, so
      // no `sitemap_fetch_events` error row is written for it either.
      sitemapUrlsFound: 0,
      sitemapErrors: [],
      newPagesCreated: 0,
      existingPagesUpdated: 0,
      sourcesProcessed: ["gsc", "sitemap"],
    });
    expect(pageStatusCheckAddMock).not.toHaveBeenCalled();
    expect(cwvOnDiscoveryAddMock).not.toHaveBeenCalled();

    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    expect(events[0]).toEqual(
      expect.objectContaining({
        type: "page-discovery",
        metadata: expect.objectContaining({
          count_discovered: 0,
          count_new: 0,
          count_updated: 0,
        }),
      }),
    );
  });
});
