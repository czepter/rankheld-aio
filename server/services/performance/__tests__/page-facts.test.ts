import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";

import { getPageFacts } from "../page-facts";

const mocks = vi.hoisted(() => ({
  requireOwnedProject: vi.fn(),
  listByProjectId: vi.fn(),
  getPageCheck: vi.fn(),
  getPageLighthouse: vi.fn(),
  getPageGoogleIndex: vi.fn(),
  loadTrackedMarkets: vi.fn(),
}));

vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: mocks.requireOwnedProject,
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: mocks.listByProjectId,
}));
vi.mock("#server/services/website-check/page-detail", () => ({
  getPageCheck: mocks.getPageCheck,
}));
vi.mock("#server/services/cwv/lighthouse-detail", () => ({
  getPageLighthouse: mocks.getPageLighthouse,
}));
vi.mock("#server/services/performance/google-index", () => ({
  getPageGoogleIndex: mocks.getPageGoogleIndex,
}));
vi.mock("#server/services/performance/serp-tracking", () => ({
  loadTrackedMarkets: mocks.loadTrackedMarkets,
}));

const device = (id: string, rankingUrl: string | null) => ({
  id,
  rankingUrl,
  position: 7,
  change: 2,
});
const market = (keyword: string, rankingUrl: string | null) => ({
  keyword,
  desktop: device(`${keyword}-d`, rankingUrl),
  mobile: null,
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireOwnedProject.mockResolvedValue({
    id: 1,
    cuid: "p1",
    rootUrl: "https://x.test",
  });
  mocks.listByProjectId.mockResolvedValue([
    { id: 5, cuid: "pg1", url: "https://x.test/preise/" },
  ]);
  mocks.getPageCheck.mockResolvedValue({
    startedAt: "2026-12-10T05:00:00Z",
    title: "Preise",
    metaDescription: "m",
    headings: [
      { level: 2, text: "Zwei" },
      { level: 1, text: "Eins" },
    ],
    checks: [
      { checkId: "a", state: "green" },
      { checkId: "b", state: "yellow" },
      { checkId: "c", state: "red" },
    ],
  });
  mocks.getPageLighthouse.mockImplementation(
    async (_u: string, _p: string, _c: string, deviceName: string) =>
      deviceName === "desktop"
        ? {
            device: "desktop",
            measured: true,
            capturedAt: "2026-12-10T05:00:00Z",
            scores: { performance: 90 },
            metrics: { lcp: 1.8, cls: 0.02, tbt: 100 },
            ratings: { lcp: "good" },
          }
        : { device: "mobile", measured: false },
  );
  mocks.getPageGoogleIndex.mockResolvedValue({
    checkedAt: "2026-12-11T05:00:00Z",
    indexed: true,
    coverageState: "Submitted and indexed",
    lastCrawlTime: null,
  });
  mocks.loadTrackedMarkets.mockResolvedValue({
    markets: [
      market("preise", "https://x.test/preise"),
      market("anderes", "https://x.test/anderes/"),
    ],
    rankingRows: new Map(),
  });
});

describe("getPageFacts", () => {
  it("puts the audit, the measured devices, the index and the page's keywords together", async () => {
    const facts = await getPageFacts("u1", "p1", "https://x.test/preise");

    expect(facts.page).toEqual({ cuid: "pg1", url: "https://x.test/preise/" });
    expect(facts.onpage).toMatchObject({
      h1: "Eins",
      checked: 3,
      open: [
        { checkId: "c", state: "red" },
        { checkId: "b", state: "yellow" },
      ],
    });
    expect(facts.lighthouse).toEqual([
      expect.objectContaining({ device: "desktop", performance: 90, lcp: 1.8 }),
    ]);
    expect(facts.googleIndex?.indexed).toBe(true);
    expect(facts.keywords).toEqual([
      { id: "preise-d", keyword: "preise", position: 7, change: 2 },
    ]);
  });

  it("leaves the audit out for a page the last audit did not check", async () => {
    mocks.getPageCheck.mockRejectedValue(new ServiceError(404, "none"));
    const facts = await getPageFacts("u1", "p1", "https://x.test/preise/");
    expect(facts.onpage).toBeNull();
  });

  it("knows only the audit and the keywords of a URL the project does not list", async () => {
    mocks.listByProjectId.mockResolvedValue([]);
    const facts = await getPageFacts("u1", "p1", "https://x.test/anderes");

    expect(facts.page).toBeNull();
    expect(facts.lighthouse).toEqual([]);
    expect(facts.googleIndex).toBeNull();
    expect(mocks.getPageLighthouse).not.toHaveBeenCalled();
    expect(facts.keywords.map((keyword) => keyword.keyword)).toEqual([
      "anderes",
    ]);
  });
});
