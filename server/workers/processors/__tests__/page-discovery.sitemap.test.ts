import { beforeEach, describe, expect, it, vi } from "vitest";

import { SITEMAP_MAX_BYTES } from "#server/infra/outbound/safe-fetch";

import { processPageDiscovery } from "../page-discovery";

const mocks = vi.hoisted(() => ({
  safeFetch: vi.fn(),
  loadPropertyForDiscovery: vi.fn(),
  recordSuccessfulSitemapCrawl: vi.fn(async () => undefined),
  recordFailedSitemapCrawl: vi.fn(async () => undefined),
  recordSitemapCrawl: vi.fn(async () => ({ recorded: 0, queued: false })),
}));

vi.mock("#server/infra/outbound/safe-fetch", async (importActual) => {
  const actual =
    await importActual<typeof import("#server/infra/outbound/safe-fetch")>();
  return { ...actual, safeFetch: mocks.safeFetch };
});
vi.mock("#server/services/pages/discovery", () => ({
  chooseSitemapsToRead: vi.fn(async (_projectId, usual, only) => only ?? usual),
  createPage: vi.fn(async () => undefined),
  extractUrlsFromGscDailyPage: vi.fn(async () => []),
  findPageByUrl: vi.fn(async () => null),
  linkDiscoveredPagesToGscRows: vi.fn(async () => undefined),
  loadPropertyForDiscovery: mocks.loadPropertyForDiscovery,
  touchPageLastSeen: vi.fn(async () => undefined),
}));
vi.mock("#server/services/sitemaps/write", () => ({
  recordSuccessfulSitemapCrawl: mocks.recordSuccessfulSitemapCrawl,
  recordFailedSitemapCrawl: mocks.recordFailedSitemapCrawl,
}));
vi.mock("#server/services/indexnow/sitemap-state", () => ({
  recordSitemapCrawl: mocks.recordSitemapCrawl,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: vi.fn(async () => undefined),
  createPageDiscoveryEvent: vi.fn(() => ({})),
}));
vi.mock("../../queues", () => ({
  queues: {
    pageStatusCheck: { add: vi.fn(async () => undefined) },
    cwvOnDiscovery: { add: vi.fn(async () => undefined) },
  },
}));

const sitemapResult = (overrides: Record<string, unknown>) => ({
  error: null,
  finalStatus: 200,
  truncated: false,
  body: Buffer.from(""),
  ...overrides,
});

const discover = () =>
  processPageDiscovery({
    data: { projectGscPropertyId: 7, discoverySources: ["sitemap"] },
  });

describe("processPageDiscovery sitemap fetches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadPropertyForDiscovery.mockResolvedValue({
      projectId: 3,
      propertyUrl: "https://example.com/",
      propertyType: "url_prefix",
      project: { rootUrl: "https://example.com", cwvEnabled: false },
    });
  });

  it("asks for up to SITEMAP_MAX_BYTES and reads the body", async () => {
    mocks.safeFetch.mockResolvedValue(
      sitemapResult({
        body: Buffer.from(
          "<urlset><url><loc>https://example.com/a</loc></url></urlset>",
        ),
      }),
    );

    const result = await discover();

    expect(SITEMAP_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(mocks.safeFetch).toHaveBeenCalledWith(
      "https://example.com/sitemap.xml",
      expect.objectContaining({ maxBytes: SITEMAP_MAX_BYTES }),
    );
    const options = mocks.safeFetch.mock.calls[0]?.[1] as {
      readBody: () => boolean;
    };
    expect(options.readBody()).toBe(true);
    expect(result).toMatchObject({ sitemapUrlsFound: 2, sitemapErrors: [] });
  });

  it("treats a sitemap cut at the limit as failed and records no URLs from it", async () => {
    mocks.safeFetch.mockResolvedValue(
      sitemapResult({
        truncated: true,
        body: Buffer.from(
          "<urlset><url><loc>https://example.com/a</loc></url>",
        ),
      }),
    );

    const result = await discover();

    expect(result).toMatchObject({
      success: true,
      urlsDiscovered: 0,
      sitemapUrlsFound: 0,
      sitemapErrors: [
        "https://example.com/sitemap.xml: Sitemap is larger than 10 MB",
        "https://example.com/sitemap_index.xml: Sitemap is larger than 10 MB",
      ],
    });
    expect(mocks.recordSuccessfulSitemapCrawl).not.toHaveBeenCalled();
    expect(mocks.recordFailedSitemapCrawl).toHaveBeenCalledWith(
      3,
      "https://example.com/sitemap.xml",
      "Sitemap is larger than 10 MB",
    );
  });

  it("keeps each <lastmod> and hands the entries to the sitemap record and to IndexNow", async () => {
    mocks.safeFetch.mockResolvedValue(
      sitemapResult({
        body: Buffer.from(
          "<urlset>" +
            "<url><loc>https://example.com/a</loc><lastmod>2026-12-01</lastmod></url>" +
            "<url><loc>https://example.com/b</loc></url>" +
            "<url><loc>https://other.test/c</loc><lastmod>2026-12-02</lastmod></url>" +
            "</urlset>",
        ),
      }),
    );

    await discover();

    const expected = [
      { url: "https://example.com/a", lastmod: "2026-12-01" },
      { url: "https://example.com/b", lastmod: null },
    ];
    expect(mocks.recordSuccessfulSitemapCrawl).toHaveBeenCalledWith(
      3,
      "https://example.com/sitemap.xml",
      expected.map((entry) => ({
        ...entry,
        sitemap: "https://example.com/sitemap.xml",
      })),
    );
    // Both guessed paths answer with the same body here; the entries are one
    // set, and only URLs of the project's own domain are in it.
    expect(mocks.recordSitemapCrawl).toHaveBeenCalledTimes(1);
    const [, projectId, entries, options] = mocks.recordSitemapCrawl.mock
      .calls[0] as unknown as [
      unknown,
      number,
      Array<(typeof expected)[number] & { sitemap?: string }>,
      { complete: boolean },
    ];
    expect(projectId).toBe(3);
    // Each entry says which sitemap listed it, for the build-stamp check.
    expect(entries.map(({ url, lastmod }) => ({ url, lastmod }))).toEqual(
      expected,
    );
    expect(entries.every((entry) => entry.sitemap)).toBe(true);
    // Both guesses answered with a sitemap, none failed: the crawl is whole.
    expect(options).toEqual({ complete: true });
  });

  it("does not fail the discovery when IndexNow cannot record the entries", async () => {
    mocks.recordSitemapCrawl.mockRejectedValueOnce(new Error("db down"));
    mocks.safeFetch.mockResolvedValue(
      sitemapResult({
        body: Buffer.from(
          "<urlset><url><loc>https://example.com/a</loc></url></urlset>",
        ),
      }),
    );

    await expect(discover()).resolves.toMatchObject({ success: true });
  });
});
