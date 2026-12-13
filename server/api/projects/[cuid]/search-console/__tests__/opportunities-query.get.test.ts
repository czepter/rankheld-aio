import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getStrikingDistanceQueryDetail: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/performance/striking-distance", () => ({
  getStrikingDistanceQueryDetail: mocks.getStrikingDistanceQueryDetail,
}));

describe("GET /api/projects/:cuid/search-console/opportunities/query", () => {
  let handler: typeof import("#server/api/projects/[cuid]/search-console/opportunities/query.get").default;

  beforeAll(async () => {
    handler = (
      await import("#server/api/projects/[cuid]/search-console/opportunities/query.get")
    ).default;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.getStrikingDistanceQueryDetail.mockResolvedValue({ pages: [] });
  });

  const call = (query: Record<string, string>) =>
    callEndpoint(handler, { params: { cuid: "p1" }, query });

  it("answers 401 without a session and calls no service", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(call({ query: "a" })).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(mocks.getStrikingDistanceQueryDetail).not.toHaveBeenCalled();
  });

  it.each([
    "a/b?c=d&e=f#g",
    "50% off + more",
    "%zz %00 %2F",
    '  "quoted" O\'Reilly ;-- ',
    "tab\there",
    "müller straße 🎉",
    "__proto__",
    "..",
  ])("hands the query text %j over unchanged", async (text) => {
    await call({ query: text });

    expect(mocks.getStrikingDistanceQueryDetail).toHaveBeenCalledWith(
      "user-1",
      "p1",
      text,
      expect.objectContaining({ country: "all" }),
    );
  });

  it.each<[string, Record<string, string>]>([
    ["no query", {}],
    ["an empty query", { query: "" }],
    ["a NUL byte", { query: "a\u0000b" }],
    ["an over-long query", { query: "a".repeat(3001) }],
  ])("answers 400 for %s", async (_name, query) => {
    await expect(call(query)).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.getStrikingDistanceQueryDetail).not.toHaveBeenCalled();
  });

  it("answers 404 for a project the user does not own", async () => {
    mocks.getStrikingDistanceQueryDetail.mockRejectedValue(
      new ServiceError(404, "Project not found"),
    );

    await expect(call({ query: "a" })).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});
