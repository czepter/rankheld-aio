import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceError } from "#server/services/errors";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));
vi.mock("#server/services/performance/serp-opportunities", () => ({
  getProjectSerpOpportunities: mocks.list,
  getSerpOpportunityDetail: mocks.detail,
}));

describe("GET …/search-console/opportunities/serp-keywords", () => {
  let handler: typeof import("#server/api/projects/[cuid]/search-console/opportunities/serp-keywords.get").default;

  beforeAll(async () => {
    handler = (
      await import("#server/api/projects/[cuid]/search-console/opportunities/serp-keywords.get")
    ).default;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.list.mockResolvedValue({ rows: [] });
  });

  const call = (query: Record<string, string> = {}) =>
    callEndpoint(handler, { params: { cuid: "p1" }, query });

  it("answers 401 without a session and calls no service", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(call()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("hands the owner, the order, the filters and the page to the service", async () => {
    await call({
      sort: "volume",
      device: "mobile",
      location: "2276",
      group: "g1",
      limit: "20",
      offset: "40",
    });

    expect(mocks.list).toHaveBeenCalledWith("user-1", "p1", {
      sort: "volume",
      device: "mobile",
      location: 2276,
      group: "g1",
      limit: 20,
      offset: 40,
    });
  });

  it("defaults to the score and the first 100", async () => {
    await call();

    expect(mocks.list).toHaveBeenCalledWith("user-1", "p1", {
      sort: "score",
      limit: 100,
      offset: 0,
    });
  });

  it.each<[string, Record<string, string>]>([
    ["an unknown sort", { sort: "clicks" }],
    ["an unknown device", { device: "tablet" }],
    ["a limit above 100", { limit: "101" }],
    ["a negative offset", { offset: "-1" }],
  ])("answers 400 for %s", async (_name, query) => {
    await expect(call(query)).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("answers 404 for a project the user does not own", async () => {
    mocks.list.mockRejectedValue(new ServiceError(404, "Project not found"));

    await expect(call()).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("GET …/search-console/opportunities/serp-keyword", () => {
  let handler: typeof import("#server/api/projects/[cuid]/search-console/opportunities/serp-keyword.get").default;

  beforeAll(async () => {
    handler = (
      await import("#server/api/projects/[cuid]/search-console/opportunities/serp-keyword.get")
    ).default;
  });

  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.detail.mockResolvedValue({ keyword: "a" });
  });

  const call = (query: Record<string, string>) =>
    callEndpoint(handler, { params: { cuid: "p1" }, query });

  it("answers 401 without a session", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expect(call({ keyword: "a" })).rejects.toMatchObject({
      statusCode: 401,
    });
    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("hands the keyword over unchanged, with its market when given", async () => {
    await call({ keyword: "a/b?c=d #", location: "2276", language: "de" });

    expect(mocks.detail).toHaveBeenCalledWith("user-1", "p1", "a/b?c=d #", {
      locationCode: 2276,
      languageCode: "de",
    });

    await call({ keyword: "plain" });
    expect(mocks.detail).toHaveBeenLastCalledWith(
      "user-1",
      "p1",
      "plain",
      undefined,
    );
  });

  it.each<[string, Record<string, string>]>([
    ["no keyword", {}],
    ["an empty keyword", { keyword: "" }],
    ["a NUL byte", { keyword: "a\u0000b" }],
    ["a location without a language", { keyword: "a", location: "1" }],
  ])("answers 400 for %s", async (_name, query) => {
    await expect(call(query)).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.detail).not.toHaveBeenCalled();
  });
});
