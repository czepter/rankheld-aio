import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  striking: vi.fn(),
  pages: vi.fn(),
  serp: vi.fn(),
}));

vi.mock("#server/services/performance/striking-distance", () => ({
  getProjectStrikingDistance: mocks.striking,
}));
vi.mock("#server/services/performance/serp-opportunities", () => ({
  getProjectSerpOpportunities: mocks.serp,
}));
vi.mock("#server/services/performance/search-opportunities", () => ({
  getProjectSearchOpportunities: mocks.pages,
}));
vi.mock("#server/services/audit/results", () => ({
  AUDIT_PAGE_SORTS: ["url"],
  exportFindings: vi.fn(),
  exportPages: vi.fn(),
}));
vi.mock("#server/services/research/serp-preview", () => ({
  exportSerpPreviewRows: vi.fn(),
}));
vi.mock("#server/utils/audit-query", async () => {
  const { z } = await import("zod");
  return { auditPageQuerySchema: z.object({}) };
});

const { SOURCES } = await import("../sources");

const row = (query: string) => ({
  query,
  score: 50,
  impressions: 10,
  clicks: 1,
  ctr: 10,
  position: 8,
  change: null,
  bestPage: null,
  value: { raw: null, basis: null },
});

beforeEach(() => {
  mocks.striking.mockReset();
  mocks.pages.mockReset();
  mocks.serp.mockReset();
});

describe("striking-distance export", () => {
  it("asks for the whole list with the filters and order on screen", async () => {
    mocks.striking.mockResolvedValue({
      rows: [row("foto jena"), row("passbild")],
      totalMatches: 2,
      dataThrough: "2026-12-09",
    });

    const table = await SOURCES["striking-distance"]!.run(
      "user-1",
      "cuid-1",
      {
        scope: "all",
        filters: {
          country: "deu",
          startDate: "2026-11-12",
          endDate: "2026-12-09",
          brand: "non_branded",
          search: "FOTO",
        },
        sort: { key: "impressions", direction: "desc" },
      },
      50_000,
      (key) => key,
    );

    expect(mocks.striking).toHaveBeenCalledWith("user-1", "cuid-1", {
      country: "deu",
      compare: "previous",
      brand: "non_branded",
      startDate: "2026-11-12",
      endDate: "2026-12-09",
      sort: "impressions",
      limit: 100,
      offset: 0,
    });
    // The search text cuts the rows, as it does on screen.
    expect(table.rows).toBe(1);
    expect(table.total).toBe(1);
    expect(table.write("tsv")).toContain("foto jena");
    expect(table.write("tsv")).not.toContain("passbild");
    expect(table.date.toISOString().slice(0, 10)).toBe("2026-12-09");
  });

  it("refuses a request with unknown fields", () => {
    expect(() =>
      SOURCES["striking-distance"]!.run(
        "user-1",
        "cuid-1",
        { scope: "all", filters: { device: "mobile" } },
        50_000,
        (key) => key,
      ),
    ).toThrow("Invalid export request");
  });
});

describe("serp-keywords export", () => {
  it("asks for the whole list with the filters and order on screen and cuts it by the search text", async () => {
    const keyword = (text: string) => ({
      keyword: text,
      score: 50,
      searchVolume: 100,
      desktop: { position: 6 },
      mobile: null,
      rankingUrl: null,
      locationName: null,
      groupName: null,
      value: { raw: null, basis: null },
    });
    mocks.serp.mockResolvedValue({
      rows: [keyword("foto jena"), keyword("passbild")],
      totalMatches: 2,
      lastMeasuredAt: "2026-12-10T05:00:00.000Z",
    });

    const table = await SOURCES["serp-keywords"]!.run(
      "user-1",
      "cuid-1",
      {
        scope: "all",
        filters: { device: "mobile", location: 2276, search: "FOTO" },
        sort: { key: "volume", direction: "desc" },
      },
      50_000,
      (key) => key,
    );

    expect(mocks.serp).toHaveBeenCalledWith("user-1", "cuid-1", {
      device: "mobile",
      location: 2276,
      sort: "volume",
      limit: 100,
      offset: 0,
    });
    expect(table.key).toBe("serp-keywords");
    expect(table.rows).toBe(1);
    expect(table.write("tsv")).toContain("foto jena");
    expect(table.write("tsv")).not.toContain("passbild");
    expect(table.date.toISOString().slice(0, 10)).toBe("2026-12-10");
  });
});

describe("page-opportunities export", () => {
  it("exports the stored ranking with the chosen mapping filter", async () => {
    mocks.pages.mockResolvedValue({
      rows: [],
      total: 0,
      valueBasis: null,
      computedAt: null,
    });

    const table = await SOURCES["page-opportunities"]!.run(
      "user-1",
      "cuid-1",
      { scope: "all", filters: { valueMissing: true } },
      50_000,
      (key) => key,
    );

    expect(mocks.pages).toHaveBeenCalledWith("user-1", "cuid-1", {
      limit: 50_000,
      offset: 0,
      valueMissingOnly: true,
    });
    expect(table.key).toBe("page-opportunities");
  });
});
