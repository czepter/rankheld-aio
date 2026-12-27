/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LiveSitemapMembershipRow,
  SitemapFetchEventRow,
  SitemapUrlMembershipEventRow,
} from "#server/repositories/sitemap-event.repo";

const LOOKBACK_FLOOR = new Date("2026-05-28T00:00:00.000Z");

const state = vi.hoisted(() => ({
  fetchEvents: [] as SitemapFetchEventRow[],
  membershipEvents: [] as SitemapUrlMembershipEventRow[],
  insertedFetches: [] as Array<Record<string, unknown>>,
  insertedMemberships: [] as Array<Record<string, unknown>>,
}));

/** In-memory SQL reference for DISTINCT ON (sitemap_id) ORDER BY sitemap_id, captured_at DESC. */
function evalLatestFetchEvents(
  projectId: number,
  since: Date = LOOKBACK_FLOOR,
): SitemapFetchEventRow[] {
  const filtered = state.fetchEvents
    .filter(
      (row) =>
        row.projectId === projectId &&
        row.capturedAt.getTime() >= since.getTime(),
    )
    .sort(
      (a, b) =>
        a.sitemapId.localeCompare(b.sitemapId) ||
        b.capturedAt.getTime() - a.capturedAt.getTime(),
    );

  const seen = new Set<string>();
  const out: SitemapFetchEventRow[] = [];
  for (const row of filtered) {
    if (seen.has(row.sitemapId)) continue;
    seen.add(row.sitemapId);
    out.push(row);
  }
  return out;
}

/** In-memory SQL reference for SELECT DISTINCT sitemap_id WHERE fetch_status = 'ok' AND captured_at >= since. */
function evalDistinctOkSitemapIds(
  projectId: number,
  since: Date = LOOKBACK_FLOOR,
): string[] {
  return [
    ...new Set(
      state.fetchEvents
        .filter(
          (row) =>
            row.projectId === projectId &&
            row.fetchStatus === "ok" &&
            row.capturedAt.getTime() >= since.getTime(),
        )
        .map((row) => row.sitemapId),
    ),
  ];
}

/**
 * In-memory SQL reference for:
 *   SELECT ... FROM (
 *     SELECT DISTINCT ON (sitemap_id, page_url) sitemap_id, page_url, event, captured_at
 *     FROM sitemap_url_membership_events
 *     WHERE project_id = $1 AND sitemap_id IN (...) AND captured_at >= $since
 *     ORDER BY sitemap_id, page_url, captured_at DESC
 *   ) latest
 *   WHERE event = 'added'
 */
function evalLiveMembership(
  projectId: number,
  sitemapIds: string[],
  since: Date = LOOKBACK_FLOOR,
): LiveSitemapMembershipRow[] {
  if (sitemapIds.length === 0) return [];
  const allowed = new Set(sitemapIds);
  const sorted = state.membershipEvents
    .filter(
      (row) =>
        row.projectId === projectId &&
        allowed.has(row.sitemapId) &&
        row.capturedAt.getTime() >= since.getTime(),
    )
    .sort(
      (a, b) =>
        a.sitemapId.localeCompare(b.sitemapId) ||
        a.pageUrl.localeCompare(b.pageUrl) ||
        b.capturedAt.getTime() - a.capturedAt.getTime(),
    );

  const seen = new Set<string>();
  const live: LiveSitemapMembershipRow[] = [];
  for (const row of sorted) {
    const key = `${row.sitemapId}\0${row.pageUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (row.event === "added") {
      live.push({
        sitemapId: row.sitemapId,
        pageUrl: row.pageUrl,
        capturedAt: row.capturedAt,
      });
    }
  }
  return live;
}

function evalCountLiveUrlsBySitemapIds(
  projectId: number,
  sitemapIds: string[],
  since: Date = LOOKBACK_FLOOR,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of evalLiveMembership(projectId, sitemapIds, since)) {
    counts.set(row.sitemapId, (counts.get(row.sitemapId) ?? 0) + 1);
  }
  return counts;
}

const sitemapEventRepoMocks = vi.hoisted(() => ({
  findFetchEventsByProjectId: vi.fn(),
  findLatestFetchEventsByProjectId: vi.fn(),
  findDistinctOkSitemapIdsByProjectId: vi.fn(),
  findMembershipEventsByProjectAndSitemapIds: vi.fn(),
  countLiveUrlsBySitemapIds: vi.fn(),
  findLiveMembershipByProjectAndSitemapIds: vi.fn(),
  insertFetchEvent: vi.fn(),
  insertMembershipEvents: vi.fn(),
}));

vi.mock("#server/repositories/sitemap-event.repo", () => sitemapEventRepoMocks);

vi.mock("#server/repositories/project-sitemap.repo", () => ({
  findByProjectId: vi.fn(async () => []),
}));

vi.mock("#server/repositories/gsc-sitemap-event.repo", () => ({
  listLatestListing: vi.fn(async () => []),
}));

vi.mock("#server/repositories/indexnow-key.repo", () => ({
  findByProjectId: vi.fn(async () => null),
  clearBaselinePending: vi.fn(async () => undefined),
}));

vi.mock("#server/repositories/indexnow-url-state.repo", () => ({
  upsertSitemapEntries: vi.fn(async () => undefined),
  deleteNotSeenSince: vi.fn(async () => undefined),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: vi.fn(async () => ({
    id: 101,
    cuid: "proj-101",
    rootUrl: "https://example.com",
  })),
  findProjectByIdAsSystem: vi.fn(async () => ({
    id: 101,
    cuid: "proj-101",
    rootUrl: "https://example.com",
  })),
}));

vi.mock("#server/workers/queues", () => ({
  queues: {
    indexnowAutoSubmit: {
      add: vi.fn(async () => undefined),
    },
  },
}));

import { listLiveSitemapUrls } from "#server/services/indexnow/sitemap-state";
import {
  findSitemapUrlByCuid,
  getSitemapsReport,
  getStoredSitemapsReport,
} from "#server/services/sitemaps/report";
import { recordSuccessfulSitemapCrawl } from "#server/services/sitemaps/write";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

function makeFetch(
  sitemapId: string,
  capturedAt: string,
  fetchStatus: "ok" | "error",
  urlCount: number | null = 10,
): SitemapFetchEventRow {
  return {
    projectId: 101,
    sitemapId,
    capturedAt: new Date(capturedAt),
    fetchStatus,
    urlCount,
    newUrls: fetchStatus === "ok" ? 0 : null,
    removedUrls: fetchStatus === "ok" ? 0 : null,
    errorMessage: fetchStatus === "error" ? "HTTP 503" : null,
  };
}

function makeMembership(
  sitemapId: string,
  pageUrl: string,
  event: "added" | "removed",
  capturedAt: string,
): SitemapUrlMembershipEventRow {
  return {
    projectId: 101,
    sitemapId,
    pageUrl,
    event,
    capturedAt: new Date(capturedAt),
  };
}

describe("SQL DISTINCT ON sitemap callers: parity & edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.fetchEvents = [];
    state.membershipEvents = [];
    state.insertedFetches = [];
    state.insertedMemberships = [];

    sitemapEventRepoMocks.findLatestFetchEventsByProjectId.mockImplementation(
      async (projectId: number, since?: Date) =>
        evalLatestFetchEvents(projectId, since),
    );
    sitemapEventRepoMocks.findDistinctOkSitemapIdsByProjectId.mockImplementation(
      async (projectId: number, since?: Date) =>
        evalDistinctOkSitemapIds(projectId, since),
    );
    sitemapEventRepoMocks.countLiveUrlsBySitemapIds.mockImplementation(
      async (projectId: number, sitemapIds: string[], since?: Date) =>
        evalCountLiveUrlsBySitemapIds(projectId, sitemapIds, since),
    );
    sitemapEventRepoMocks.findLiveMembershipByProjectAndSitemapIds.mockImplementation(
      async (projectId: number, sitemapIds: string[], since?: Date) =>
        evalLiveMembership(projectId, sitemapIds, since),
    );
    sitemapEventRepoMocks.insertFetchEvent.mockImplementation(
      async (row: Record<string, unknown>) => {
        state.insertedFetches.push(row);
      },
    );
    sitemapEventRepoMocks.insertMembershipEvents.mockImplementation(
      async (rows: Array<Record<string, unknown>>) => {
        state.insertedMemberships.push(...rows);
      },
    );
  });

  it("indexnow/sitemap-state STILL includes a sitemap whose latest fetch was 'error' after an earlier 'ok' fetch within 90 days", async () => {
    const flakySitemap = "https://example.com/sitemap-flaky.xml";
    const neverOkSitemap = "https://example.com/sitemap-broken.xml";

    state.fetchEvents = [
      // Earlier "ok" fetch followed by newer "error" fetch within 90 days
      makeFetch(flakySitemap, "2026-08-20T10:00:00.000Z", "ok", 2),
      makeFetch(flakySitemap, "2026-08-25T10:00:00.000Z", "error", null),
      // Only "error" fetches — must NOT be included
      makeFetch(neverOkSitemap, "2026-08-24T10:00:00.000Z", "error", null),
    ];

    state.membershipEvents = [
      makeMembership(
        flakySitemap,
        "https://example.com/keep",
        "added",
        "2026-08-20T10:00:00.000Z",
      ),
      // Added -> removed -> added transition: MUST remain live
      makeMembership(
        flakySitemap,
        "https://example.com/readded",
        "added",
        "2026-08-10T10:00:00.000Z",
      ),
      makeMembership(
        flakySitemap,
        "https://example.com/readded",
        "removed",
        "2026-08-15T10:00:00.000Z",
      ),
      makeMembership(
        flakySitemap,
        "https://example.com/readded",
        "added",
        "2026-08-20T10:00:00.000Z",
      ),
      // Added -> removed: MUST NOT be live
      makeMembership(
        flakySitemap,
        "https://example.com/gone",
        "added",
        "2026-08-10T10:00:00.000Z",
      ),
      makeMembership(
        flakySitemap,
        "https://example.com/gone",
        "removed",
        "2026-08-20T10:00:00.000Z",
      ),
      // Belongs to never-ok sitemap
      makeMembership(
        neverOkSitemap,
        "https://example.com/never-ok",
        "added",
        "2026-08-24T10:00:00.000Z",
      ),
    ];

    const urls = await listLiveSitemapUrls(101);

    expect(
      sitemapEventRepoMocks.findDistinctOkSitemapIdsByProjectId,
    ).toHaveBeenCalledWith(101);
    expect(
      sitemapEventRepoMocks.findLiveMembershipByProjectAndSitemapIds,
    ).toHaveBeenCalledWith(101, [flakySitemap]);
    expect(
      sitemapEventRepoMocks.findFetchEventsByProjectId,
    ).not.toHaveBeenCalled();
    expect(
      sitemapEventRepoMocks.findLatestFetchEventsByProjectId,
    ).not.toHaveBeenCalled();
    expect(
      sitemapEventRepoMocks.findMembershipEventsByProjectAndSitemapIds,
    ).not.toHaveBeenCalled();

    expect(urls.sort()).toEqual([
      "https://example.com/keep",
      "https://example.com/readded",
    ]);
  });

  it("sitemaps/report uses findLatestFetchEventsByProjectId + countLiveUrlsBySitemapIds and handles added -> removed -> added transitions", async () => {
    const smA = "https://example.com/sitemap-a.xml";
    const smB = "https://example.com/sitemap-b.xml";

    state.fetchEvents = [
      makeFetch(smA, "2026-08-20T10:00:00.000Z", "ok", 5),
      makeFetch(smA, "2026-08-25T10:00:00.000Z", "ok", 2),
      makeFetch(smB, "2026-08-20T10:00:00.000Z", "ok", 3),
      makeFetch(smB, "2026-08-25T10:00:00.000Z", "error", null),
    ];

    state.membershipEvents = [
      // smA: url-1 added -> removed -> added (live)
      makeMembership(
        smA,
        "https://example.com/1",
        "added",
        "2026-08-01T10:00:00.000Z",
      ),
      makeMembership(
        smA,
        "https://example.com/1",
        "removed",
        "2026-08-10T10:00:00.000Z",
      ),
      makeMembership(
        smA,
        "https://example.com/1",
        "added",
        "2026-08-25T10:00:00.000Z",
      ),
      // smA: url-2 added -> removed (not live)
      makeMembership(
        smA,
        "https://example.com/2",
        "added",
        "2026-08-01T10:00:00.000Z",
      ),
      makeMembership(
        smA,
        "https://example.com/2",
        "removed",
        "2026-08-25T10:00:00.000Z",
      ),
      // smA: url-3 added (live) -> total live = 2 == discovered 2 => status "ok"
      makeMembership(
        smA,
        "https://example.com/3",
        "added",
        "2026-08-25T10:00:00.000Z",
      ),
      // smB: latest fetch is "error" => status "error"
      makeMembership(
        smB,
        "https://example.com/b1",
        "added",
        "2026-08-20T10:00:00.000Z",
      ),
    ];

    const report = await getSitemapsReport("user-1", "proj-101");
    const stored = await getStoredSitemapsReport("user-1", "proj-101");

    expect(report).toEqual(stored);
    expect(
      sitemapEventRepoMocks.findFetchEventsByProjectId,
    ).not.toHaveBeenCalled();
    expect(
      sitemapEventRepoMocks.findMembershipEventsByProjectAndSitemapIds,
    ).not.toHaveBeenCalled();
    expect(
      sitemapEventRepoMocks.findLatestFetchEventsByProjectId,
    ).toHaveBeenCalledWith(101);
    expect(
      sitemapEventRepoMocks.countLiveUrlsBySitemapIds,
    ).toHaveBeenCalledWith(101, [smA, smB]);

    expect(report.sitemaps).toEqual([
      expect.objectContaining({
        url: smA,
        discovered: 2,
        indexed: 2,
        status: "ok",
        lastRead: "2026-08-25",
      }),
      expect.objectContaining({
        url: smB,
        discovered: 0,
        indexed: 1,
        status: "error",
        lastRead: "2026-08-25",
      }),
    ]);

    const resolvedUrl = await findSitemapUrlByCuid(
      { id: 101, rootUrl: "https://example.com" },
      "proj-101",
      projectSitemapCuid("proj-101", smB),
    );
    expect(resolvedUrl).toBe(smB);
    expect(
      sitemapEventRepoMocks.findFetchEventsByProjectId,
    ).not.toHaveBeenCalled();
  });

  it("sitemaps/write uses findLiveMembershipByProjectAndSitemapIds and computes exact newUrls/removedUrls across added -> removed -> added transitions", async () => {
    const sitemapId = "https://example.com/sitemap.xml";

    state.membershipEvents = [
      // Stayed live
      makeMembership(
        sitemapId,
        "https://example.com/stay",
        "added",
        "2026-08-20T10:00:00.000Z",
      ),
      // Was added then removed -> NOT prior live (re-appearing counts as new!)
      makeMembership(
        sitemapId,
        "https://example.com/readded",
        "added",
        "2026-08-10T10:00:00.000Z",
      ),
      makeMembership(
        sitemapId,
        "https://example.com/readded",
        "removed",
        "2026-08-20T10:00:00.000Z",
      ),
      // Was added -> removed -> added -> IS prior live; absent now => removed!
      makeMembership(
        sitemapId,
        "https://example.com/dropped-now",
        "added",
        "2026-08-05T10:00:00.000Z",
      ),
      makeMembership(
        sitemapId,
        "https://example.com/dropped-now",
        "removed",
        "2026-08-10T10:00:00.000Z",
      ),
      makeMembership(
        sitemapId,
        "https://example.com/dropped-now",
        "added",
        "2026-08-20T10:00:00.000Z",
      ),
    ];

    const summary = await recordSuccessfulSitemapCrawl(101, sitemapId, [
      { url: "https://example.com/stay", lastmod: null },
      { url: "https://example.com/readded", lastmod: null },
      { url: "https://example.com/brand-new", lastmod: null },
    ]);

    expect(
      sitemapEventRepoMocks.findLiveMembershipByProjectAndSitemapIds,
    ).toHaveBeenCalledWith(101, [sitemapId]);
    expect(
      sitemapEventRepoMocks.findMembershipEventsByProjectAndSitemapIds,
    ).not.toHaveBeenCalled();

    expect(summary.newUrls).toBe(2); // readded + brand-new
    expect(summary.removedUrls).toBe(1); // dropped-now
    expect(state.insertedFetches).toEqual([
      {
        projectId: 101,
        sitemapId,
        fetchStatus: "ok",
        urlCount: 3,
        newUrls: 2,
        removedUrls: 1,
      },
    ]);
    expect(state.insertedMemberships).toEqual([
      {
        projectId: 101,
        sitemapId,
        pageUrl: "https://example.com/stay",
        event: "added",
      },
      {
        projectId: 101,
        sitemapId,
        pageUrl: "https://example.com/readded",
        event: "added",
      },
      {
        projectId: 101,
        sitemapId,
        pageUrl: "https://example.com/brand-new",
        event: "added",
      },
      {
        projectId: 101,
        sitemapId,
        pageUrl: "https://example.com/dropped-now",
        event: "removed",
      },
    ]);
  });

  it("scale simulation: 2,000 URLs x 90 daily crawls reduces transferred rows by 98.89%-99.997%", async () => {
    const sitemapId = "https://example.com/sitemap.xml";
    const totalUrls = 2_000;
    const totalDays = 90;

    for (let day = 0; day < totalDays; day += 1) {
      const capturedAt = new Date(Date.UTC(2026, 4, 28 + day, 6, 0, 0));
      state.fetchEvents.push({
        projectId: 101,
        sitemapId,
        capturedAt,
        fetchStatus: "ok",
        urlCount: totalUrls,
        newUrls: day === 0 ? totalUrls : 0,
        removedUrls: 0,
        errorMessage: null,
      });
      for (let u = 0; u < totalUrls; u += 1) {
        state.membershipEvents.push({
          projectId: 101,
          sitemapId,
          pageUrl: `https://example.com/p/${u}`,
          event: "added",
          capturedAt,
        });
      }
    }

    expect(state.fetchEvents).toHaveLength(90);
    expect(state.membershipEvents).toHaveLength(180_000);

    // Report receives 1 fetch row + 1 count row instead of 90 + 180,000 rows
    const latestFetches = evalLatestFetchEvents(101);
    const liveCounts = evalCountLiveUrlsBySitemapIds(101, [sitemapId]);
    const liveMembership = evalLiveMembership(101, [sitemapId]);

    expect(latestFetches).toHaveLength(1);
    expect(liveCounts.size).toBe(1);
    expect(liveCounts.get(sitemapId)).toBe(2_000);
    expect(liveMembership).toHaveLength(2_000);

    const report = await getSitemapsReport("user-1", "proj-101");
    expect(report.sitemaps).toHaveLength(1);
    expect(report.sitemaps[0]!.discovered).toBe(2_000);
    expect(report.sitemaps[0]!.indexed).toBe(2_000);
    expect(report.sitemaps[0]!.status).toBe("ok");
  });
});
