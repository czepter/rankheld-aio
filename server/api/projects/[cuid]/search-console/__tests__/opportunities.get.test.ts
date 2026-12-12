import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getProjectStrikingDistance: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/performance/striking-distance", () => ({
  getProjectStrikingDistance: mocks.getProjectStrikingDistance,
}));

describe("GET /api/projects/:cuid/search-console/opportunities", () => {
  let handler: typeof import("#server/api/projects/[cuid]/search-console/opportunities.get").default;

  beforeAll(async () => {
    handler = (
      await import("#server/api/projects/[cuid]/search-console/opportunities.get")
    ).default;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.getProjectStrikingDistance.mockResolvedValue({ rows: [] });
  });

  it("answers 401 without a session and calls no service", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(
      callEndpoint(handler, { params: { cuid: "p1" } }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.getProjectStrikingDistance).not.toHaveBeenCalled();
  });

  it("passes no dates on, so the service applies its own 28-day default", async () => {
    await callEndpoint(handler, { params: { cuid: "p1" } });

    expect(mocks.getProjectStrikingDistance).toHaveBeenCalledWith(
      "user-1",
      "p1",
      {
        country: "all",
        compare: "previous",
        brand: "all",
        startDate: null,
        endDate: null,
        sort: "score",
        limit: 100,
        offset: 0,
      },
    );
  });

  it("passes a valid range, country and compare mode through", async () => {
    await callEndpoint(handler, {
      params: { cuid: "p1" },
      query: {
        startDate: "2026-10-01",
        endDate: "2026-10-28",
        country: "DEU",
        compare: "year",
      },
    });

    expect(mocks.getProjectStrikingDistance).toHaveBeenCalledWith(
      "user-1",
      "p1",
      {
        country: "deu",
        compare: "year",
        brand: "all",
        startDate: "2026-10-01",
        endDate: "2026-10-28",
        sort: "score",
        limit: 100,
        offset: 0,
      },
    );
  });

  it("passes sort and paging through", async () => {
    await callEndpoint(handler, {
      params: { cuid: "p1" },
      query: { sort: "trend", limit: "25", offset: "50" },
    });

    expect(mocks.getProjectStrikingDistance).toHaveBeenCalledWith(
      "user-1",
      "p1",
      expect.objectContaining({ sort: "trend", limit: 25, offset: 50 }),
    );
  });

  it.each<Record<string, string>>([
    { sort: "query" },
    { limit: "101" },
    { limit: "0" },
    { offset: "-1" },
  ])("answers 400 for %o and calls no service", async (query) => {
    await expect(
      callEndpoint(handler, { params: { cuid: "p1" }, query }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.getProjectStrikingDistance).not.toHaveBeenCalled();
  });

  it("answers 404 for a project the user does not own", async () => {
    mocks.getProjectStrikingDistance.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      callEndpoint(handler, { params: { cuid: "foreign" } }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
