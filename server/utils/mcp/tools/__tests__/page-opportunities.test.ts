import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock("#server/services/performance/search-opportunities", () => ({
  getProjectSearchOpportunities: mocks.get,
}));

const {
  rankheldListPageOpportunities,
  PAGE_OPPORTUNITIES_EXTERNAL_DATA_NOTICE,
} = await import("../page-opportunities");

const auth = { userId: "u1" } as never;

describe("rankheld_list_page_opportunities", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue({ rows: [], total: 0 });
  });

  it("defaults to 50 rows from the first one and marks the data as external", async () => {
    const result = await rankheldListPageOpportunities(
      { project_cuid: "p1" },
      auth,
    );
    expect(mocks.get).toHaveBeenCalledWith("u1", "p1", {
      limit: 50,
      offset: 0,
      valueMissingOnly: false,
    });
    expect(result.externalDataNotice).toBe(
      PAGE_OPPORTUNITIES_EXTERNAL_DATA_NOTICE,
    );
  });

  it("never asks for more than 100 rows", async () => {
    await rankheldListPageOpportunities(
      { project_cuid: "p1", limit: 5000, offset: 100 },
      auth,
    );
    expect(mocks.get).toHaveBeenCalledWith("u1", "p1", {
      limit: 100,
      offset: 100,
      valueMissingOnly: false,
    });
  });
});
