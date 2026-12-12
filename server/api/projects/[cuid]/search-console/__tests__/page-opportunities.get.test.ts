import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getProjectSearchOpportunities: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/performance/search-opportunities", () => ({
  getProjectSearchOpportunities: mocks.getProjectSearchOpportunities,
}));

describe("GET /api/projects/:cuid/search-console/page-opportunities", () => {
  let handler: typeof import("#server/api/projects/[cuid]/search-console/page-opportunities.get").default;

  beforeAll(async () => {
    handler = (
      await import("#server/api/projects/[cuid]/search-console/page-opportunities.get")
    ).default;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.getProjectSearchOpportunities.mockResolvedValue({ rows: [] });
  });

  it("answers 401 without a session and calls no service", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(
      callEndpoint(handler, { params: { cuid: "p1" } }),
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.getProjectSearchOpportunities).not.toHaveBeenCalled();
  });

  it("defaults to 50 rows from the start", async () => {
    await callEndpoint(handler, { params: { cuid: "p1" } });

    expect(mocks.getProjectSearchOpportunities).toHaveBeenCalledWith(
      "user-1",
      "p1",
      { limit: 50, offset: 0, valueMissingOnly: false },
    );
  });

  it("passes limit, offset and the value filter on", async () => {
    await callEndpoint(handler, {
      params: { cuid: "p1" },
      query: { limit: "100", offset: "100", valueMissing: "true" },
    });

    expect(mocks.getProjectSearchOpportunities).toHaveBeenCalledWith(
      "user-1",
      "p1",
      { limit: 100, offset: 100, valueMissingOnly: true },
    );
  });

  it.each([
    { limit: "101" },
    { limit: "0" },
    { limit: "abc" },
    { offset: "-1" },
    { valueMissing: "yes" },
  ])("answers 400 for the query %j", async (query) => {
    await expect(
      callEndpoint(handler, { params: { cuid: "p1" }, query }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.getProjectSearchOpportunities).not.toHaveBeenCalled();
  });

  it("answers 404 for a project the user does not own", async () => {
    mocks.getProjectSearchOpportunities.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(
      callEndpoint(handler, { params: { cuid: "foreign" } }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
