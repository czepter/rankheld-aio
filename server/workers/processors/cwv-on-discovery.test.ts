import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class MockUrlValidationError extends Error {
    code = "PRIVATE_IP";
  }
  const returning = vi.fn(async () => [{ cuid: "cwv_123" }]);
  const values = vi.fn(() => ({ returning }));
  const insert = vi.fn(() => ({ values }));
  const publishProjectEvent = vi.fn(async () => undefined);
  const validateUrl = vi.fn(async () => undefined);

  // sub-project 5 (workers-onto-service-layer): the processor no longer
  // calls `db.query.pages.findFirst` itself — that moved to
  // `page.repo.ts#findByIdWithProjectId`, a plain `db.select(...).where(...)
  // .limit(1)` chain (the original's `with: { project: true }` join was
  // fetched but never read, so it was dropped rather than ported — see that
  // repo function's doc comment). This select-chain mock replaces the old
  // `db.query.pages.findFirst` mock below, which no code path reads anymore.
  const selectChain = {
    from: vi.fn(() => selectChain),
    where: vi.fn(() => selectChain),
    limit: vi.fn(async () => [{ id: 42, url: "https://example.com/", projectId: 17 }]),
  };
  const select = vi.fn(() => selectChain);

  return {
    db: {
      query: {
        pages: {
          findFirst: vi.fn(async () => ({
            id: 42,
            projectId: 17,
            project: { id: 17 },
          })),
        },
      },
      select,
      insert,
    },
    insert,
    publishProjectEvent,
    returning,
    select,
    selectChain,
    UrlValidationError: MockUrlValidationError,
    validateUrl,
    values,
  };
});

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

vi.mock("#server/db/schema.postgres", () => ({
  cwvRuns: {},
  pages: {
    id: "pages.id",
  },
}));

vi.mock("#server/utils/events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
}));

vi.mock("../lib/url-validator", () => ({
  UrlValidationError: mocks.UrlValidationError,
  validateUrl: mocks.validateUrl,
}));

vi.mock("drizzle-orm", () => ({
  eq: vi.fn((left: unknown, value: unknown) => ({
    operator: "eq",
    left,
    value,
  })),
}));

describe("processCwvOnDiscovery", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.BROWSERLESS_URL = "http://browserless:3000/";
    process.env.BROWSERLESS_TOKEN = "local-token";
    delete process.env.BROWSERLESS_API_KEY;
    mocks.validateUrl.mockResolvedValue(undefined);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          data: {
            metrics: {
              lcp: 1200,
              cls: 0.02,
              inp: 80,
              fcp: 700,
            },
            lighthouse: {
              scores: {
                performance: 0.92,
                accessibility: 0.88,
                "best-practices": 0.97,
                seo: 1,
              },
            },
          },
        }),
      })),
    );
  });

  it("sends Browserless performance requests with ghost blocking payload", async () => {
    const { processCwvOnDiscovery } = await import("./cwv-on-discovery");

    await processCwvOnDiscovery({
      data: {
        pageId: 42,
        pageUrl: "https://example.com/",
      },
    });

    expect(fetch).toHaveBeenCalledWith(
      "http://browserless:3000/performance?stealth=true&blockAds=true&token=local-token",
      expect.objectContaining({
        method: "POST",
        body: expect.any(String),
      }),
    );
    expect(
      JSON.parse(vi.mocked(fetch).mock.calls[0]?.[1]?.body as string),
    ).toMatchObject({
      url: "https://example.com/",
      config: {
        settings: {
          blockedUrlPatterns: expect.arrayContaining([
            "*.google-analytics.com/*",
            "*.googletagmanager.com/*",
          ]),
        },
      },
    });
    expect(
      JSON.parse(vi.mocked(fetch).mock.calls[0]?.[1]?.body as string),
    ).not.toHaveProperty("rejectRequestPattern");
  });

  it("rejects invalid CWV URLs without storing an empty run", async () => {
    mocks.validateUrl.mockRejectedValueOnce(
      new mocks.UrlValidationError("blocked"),
    );
    const { processCwvOnDiscovery } = await import("./cwv-on-discovery");

    await expect(
      processCwvOnDiscovery({
        data: {
          pageId: 42,
          pageUrl: "http://127.0.0.1/",
        },
      }),
    ).rejects.toThrow("blocked");

    expect(mocks.insert).not.toHaveBeenCalled();
    expect(mocks.publishProjectEvent).not.toHaveBeenCalled();
  });

  it.skip("should fetch Browserless performance metrics and store CWV run", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });

  it.skip("should extract Core Web Vitals and Lighthouse scores correctly", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });

  it.skip("should handle SSRF protection via URL validation", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });

  it.skip("should retry on Browserless timeout with exponential backoff", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });
});
