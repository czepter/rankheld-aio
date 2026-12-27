import { beforeEach, describe, expect, it, vi } from "vitest";

import { processPageDiscovery } from "./page-discovery";

const mocks = vi.hoisted(() => {
  const noopLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  noopLogger.child.mockReturnValue(noopLogger);

  return {
    noopLogger,
    loadPropertyForDiscovery: vi.fn(),
    extractUrlsFromGscDailyPage: vi.fn(),
    chooseSitemapsToRead: vi.fn(),
    findPagesByUrls: vi.fn(),
    touchPagesLastSeen: vi.fn(async () => {}),
    upsertDiscoveredPages: vi.fn(),
    linkDiscoveredPagesToGscRows: vi.fn(async () => {}),
    pagesDueForDesktop: vi.fn(async () => []),
    recordSuccessfulSitemapCrawl: vi.fn(async () => {}),
    recordFailedSitemapCrawl: vi.fn(async () => {}),
    recordSitemapCrawl: vi.fn(async () => {}),
    rematchLandingPages: vi.fn(async () => {}),
    publishProjectEvent: vi.fn(async () => {}),
    pageStatusCheckAdd: vi.fn(async () => {}),
    cwvOnDiscoveryAdd: vi.fn(async () => {}),
  };
});

vi.mock("#server/infra/logger", () => ({
  componentLogger: () => mocks.noopLogger,
}));
vi.mock("../lib/job-logger", () => ({
  jobLogger: () => mocks.noopLogger,
}));
vi.mock("#server/services/pages/discovery", () => ({
  loadPropertyForDiscovery: mocks.loadPropertyForDiscovery,
  extractUrlsFromGscDailyPage: mocks.extractUrlsFromGscDailyPage,
  chooseSitemapsToRead: mocks.chooseSitemapsToRead,
  findPagesByUrls: mocks.findPagesByUrls,
  touchPagesLastSeen: mocks.touchPagesLastSeen,
  upsertDiscoveredPages: mocks.upsertDiscoveredPages,
  linkDiscoveredPagesToGscRows: mocks.linkDiscoveredPagesToGscRows,
}));
vi.mock("#server/services/cwv/runs", () => ({
  CWV_DESKTOP_JOB_PRIORITY: 10,
  pagesDueForDesktop: mocks.pagesDueForDesktop,
}));
vi.mock("#server/services/sitemaps/write", () => ({
  recordFailedSitemapCrawl: mocks.recordFailedSitemapCrawl,
  recordSuccessfulSitemapCrawl: mocks.recordSuccessfulSitemapCrawl,
}));
vi.mock("#server/services/indexnow/sitemap-state", () => ({
  recordSitemapCrawl: mocks.recordSitemapCrawl,
}));
vi.mock("#server/services/analytics/sync", () => ({
  rematchLandingPages: mocks.rematchLandingPages,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createPageDiscoveryEvent: (
    totalUrls: number,
    newPages: number,
    existingPages: number,
  ) => ({
    type: "page-discovery",
    timestamp: "2026-07-01T00:00:00.000Z",
    metadata: { totalUrls, newPages, existingPages },
  }),
}));
vi.mock("../queues", () => ({
  queues: {
    pageStatusCheck: { add: mocks.pageStatusCheckAdd },
    cwvOnDiscovery: { add: mocks.cwvOnDiscoveryAdd },
  },
}));

function makePageRow(id: number, projectId: number, url: string) {
  return {
    id,
    cuid: `page_${id}`,
    projectId,
    url,
    firstSeenDate: "2026-01-01",
    lastSeenDate: "2026-06-01",
  };
}

describe("processPageDiscovery batched persistence", () => {
  const projectId = 42;
  const projectGscPropertyId = 7;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadPropertyForDiscovery.mockResolvedValue({
      id: projectGscPropertyId,
      projectId,
      propertyUrl: "https://example.com/",
      propertyType: "url_prefix",
      project: {
        id: projectId,
        rootUrl: "https://example.com/",
        cwvEnabled: true,
      },
    });
    mocks.pagesDueForDesktop.mockResolvedValue([]);
  });

  it("persists 100 mixed URLs in 3 DB calls instead of 400 and reuses urlToPageId for GSC linking and follow-up jobs", async () => {
    const urls = Array.from(
      { length: 100 },
      (_, i) => `https://example.com/page-${i + 1}`,
    );
    const existingUrls = urls.slice(0, 60);
    const newUrls = urls.slice(60);

    mocks.extractUrlsFromGscDailyPage.mockResolvedValue(urls);
    mocks.findPagesByUrls.mockResolvedValue(
      new Map(
        existingUrls.map((url, idx) => [
          url,
          makePageRow(idx + 1, projectId, url),
        ]),
      ),
    );
    mocks.upsertDiscoveredPages.mockImplementation(
      async (rows: Array<{ url: string }>) =>
        rows.map((row, idx) => ({
          id: 1001 + idx,
          url: row.url,
          inserted: true,
        })),
    );
    mocks.pagesDueForDesktop.mockResolvedValue([1, 1001]);

    const result = await processPageDiscovery({
      data: {
        projectGscPropertyId,
        discoverySources: ["gsc"],
      },
    });

    // Exactly 3 page-table DB calls (1 SELECT + 1 UPDATE + 1 INSERT) for 100 URLs
    expect(mocks.findPagesByUrls).toHaveBeenCalledTimes(1);
    expect(mocks.touchPagesLastSeen).toHaveBeenCalledTimes(1);
    expect(mocks.upsertDiscoveredPages).toHaveBeenCalledTimes(1);

    const today = new Date().toISOString().slice(0, 10);
    expect(mocks.findPagesByUrls).toHaveBeenCalledWith(projectId, urls);
    expect(mocks.touchPagesLastSeen).toHaveBeenCalledWith(
      projectId,
      existingUrls.map((_, idx) => idx + 1),
      today,
    );
    expect(mocks.upsertDiscoveredPages).toHaveBeenCalledWith(
      newUrls.map((url) => ({
        projectId,
        url,
        firstSeenDate: today,
        lastSeenDate: today,
      })),
    );

    // Accurate counts and result
    expect(result).toMatchObject({
      success: true,
      projectGscPropertyId,
      urlsDiscovered: 100,
      newPagesCreated: 40,
      existingPagesUpdated: 60,
    });

    // Complete urlToPageId passed to GSC linking without re-querying
    expect(mocks.linkDiscoveredPagesToGscRows).toHaveBeenCalledTimes(1);
    const [linkedPropertyId, urlToPageId] =
      mocks.linkDiscoveredPagesToGscRows.mock.calls[0]!;
    expect(linkedPropertyId).toBe(projectGscPropertyId);
    expect(urlToPageId.size).toBe(100);
    expect(urlToPageId.get(existingUrls[0]!)).toBe(1);
    expect(urlToPageId.get(existingUrls[59]!)).toBe(60);
    expect(urlToPageId.get(newUrls[0]!)).toBe(1001);
    expect(urlToPageId.get(newUrls[39]!)).toBe(1040);

    // Identical follow-up jobs enqueued from in-memory map
    expect(mocks.pageStatusCheckAdd).toHaveBeenCalledTimes(100);
    expect(mocks.pageStatusCheckAdd).toHaveBeenCalledWith(
      "page-status-check-1",
      { pageId: 1 },
    );
    expect(mocks.pageStatusCheckAdd).toHaveBeenCalledWith(
      "page-status-check-1040",
      { pageId: 1040 },
    );

    // 100 mobile CWV jobs + 2 due desktop CWV jobs
    expect(mocks.cwvOnDiscoveryAdd).toHaveBeenCalledTimes(102);
    expect(mocks.cwvOnDiscoveryAdd).toHaveBeenCalledWith("cwv-on-discovery-1", {
      pageId: 1,
      pageUrl: existingUrls[0],
      device: "mobile",
    });
    expect(mocks.cwvOnDiscoveryAdd).toHaveBeenCalledWith(
      "cwv-on-discovery-1040",
      {
        pageId: 1040,
        pageUrl: newUrls[39],
        device: "mobile",
      },
    );
    expect(mocks.cwvOnDiscoveryAdd).toHaveBeenCalledWith(
      "cwv-on-discovery-desktop-1",
      { pageId: 1, pageUrl: existingUrls[0], device: "desktop" },
      { jobId: "cwv-desktop-1", priority: 10 },
    );
    expect(mocks.cwvOnDiscoveryAdd).toHaveBeenCalledWith(
      "cwv-on-discovery-desktop-1001",
      { pageId: 1001, pageUrl: newUrls[0], device: "desktop" },
      { jobId: "cwv-desktop-1001", priority: 10 },
    );

    expect(mocks.rematchLandingPages).toHaveBeenCalledWith(projectId);
  });

  it("counts concurrent-insert races as existingPagesUpdated while keeping their returned page IDs", async () => {
    const urls = [
      "https://example.com/already-there",
      "https://example.com/raced",
      "https://example.com/truly-new",
    ];
    mocks.extractUrlsFromGscDailyPage.mockResolvedValue(urls);
    mocks.findPagesByUrls.mockResolvedValue(
      new Map([[urls[0]!, makePageRow(10, projectId, urls[0]!)]]),
    );
    mocks.upsertDiscoveredPages.mockResolvedValue([
      { id: 11, url: urls[1]!, inserted: false },
      { id: 12, url: urls[2]!, inserted: true },
    ]);

    const result = await processPageDiscovery({
      data: { projectGscPropertyId, discoverySources: ["gsc"] },
    });

    expect(result.newPagesCreated).toBe(1);
    expect(result.existingPagesUpdated).toBe(2);

    const [, urlToPageId] = mocks.linkDiscoveredPagesToGscRows.mock.calls[0]!;
    expect(urlToPageId).toEqual(
      new Map([
        [urls[0]!, 10],
        [urls[1]!, 11],
        [urls[2]!, 12],
      ]),
    );
  });

  it("skips page DB queries when no URLs are discovered", async () => {
    mocks.extractUrlsFromGscDailyPage.mockResolvedValue([]);

    const result = await processPageDiscovery({
      data: { projectGscPropertyId, discoverySources: ["gsc"] },
    });

    expect(result).toMatchObject({
      success: true,
      urlsDiscovered: 0,
      newPagesCreated: 0,
      existingPagesUpdated: 0,
    });
    expect(mocks.findPagesByUrls).not.toHaveBeenCalled();
    expect(mocks.touchPagesLastSeen).not.toHaveBeenCalled();
    expect(mocks.upsertDiscoveredPages).not.toHaveBeenCalled();
    expect(mocks.pageStatusCheckAdd).not.toHaveBeenCalled();
    expect(mocks.cwvOnDiscoveryAdd).not.toHaveBeenCalled();
    expect(mocks.rematchLandingPages).not.toHaveBeenCalled();
  });

  it("does not enqueue CWV jobs when project.cwvEnabled is false", async () => {
    mocks.loadPropertyForDiscovery.mockResolvedValue({
      id: projectGscPropertyId,
      projectId,
      propertyUrl: "https://example.com/",
      propertyType: "url_prefix",
      project: {
        id: projectId,
        rootUrl: "https://example.com/",
        cwvEnabled: false,
      },
    });
    const urls = ["https://example.com/a", "https://example.com/b"];
    mocks.extractUrlsFromGscDailyPage.mockResolvedValue(urls);
    mocks.findPagesByUrls.mockResolvedValue(
      new Map([
        [urls[0]!, makePageRow(1, projectId, urls[0]!)],
        [urls[1]!, makePageRow(2, projectId, urls[1]!)],
      ]),
    );

    await processPageDiscovery({
      data: { projectGscPropertyId, discoverySources: ["gsc"] },
    });

    expect(mocks.findPagesByUrls).toHaveBeenCalledTimes(1);
    expect(mocks.touchPagesLastSeen).toHaveBeenCalledTimes(1);
    expect(mocks.upsertDiscoveredPages).not.toHaveBeenCalled();
    expect(mocks.pageStatusCheckAdd).toHaveBeenCalledTimes(2);
    expect(mocks.cwvOnDiscoveryAdd).not.toHaveBeenCalled();
    expect(mocks.pagesDueForDesktop).not.toHaveBeenCalled();
  });
});
