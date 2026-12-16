import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";

const mocks = vi.hoisted(() => ({
  estimate: vi.fn(),
  fetch: vi.fn(),
  open: vi.fn(),
}));

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/services/serp/paa-live", () => ({
  estimatePaaLookup: mocks.estimate,
  fetchPaaLookup: mocks.fetch,
}));
vi.mock("#server/services/serp/paa-lookups", () => ({
  listPaaLookups: mocks.open,
}));

installNitroGlobals();

const body = {
  keyword: "hochzeitsfotografie jena",
  locationCode: 2276,
  languageCode: "de",
  device: "desktop",
  clickDepth: 4,
};
const params = { cuid: "p1" };

beforeEach(() => {
  vi.resetAllMocks();
});

describe("POST research/questions/estimate", () => {
  const run = async (options: Parameters<typeof callEndpoint>[1]) =>
    callEndpoint(
      (await import("../[cuid]/research/questions/estimate.post")).default,
      options,
    );

  it("prices the lookup for the signed-in user", async () => {
    await mockSession("user-1");
    mocks.estimate.mockResolvedValue({ maxUsd: 0.0046 });
    await expect(run({ params, body })).resolves.toEqual({ maxUsd: 0.0046 });
    expect(mocks.estimate).toHaveBeenCalledWith({
      userId: "user-1",
      projectCuid: "p1",
      ...body,
    });
  });

  it("refuses more than four opened questions and a ceiling it does not take", async () => {
    await mockSession("user-1");
    await expect(
      run({ params, body: { ...body, clickDepth: 5 } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      run({ params, body: { ...body, maxCostUsd: 1 } }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mocks.estimate).not.toHaveBeenCalled();
  });

  it("needs a session", async () => {
    await mockSession(null);
    await expect(run({ params, body })).rejects.toMatchObject({
      statusCode: 401,
    });
  });
});

describe("POST research/questions", () => {
  const run = async (options: Parameters<typeof callEndpoint>[1]) =>
    callEndpoint(
      (await import("../[cuid]/research/questions/index.post")).default,
      options,
    );

  it("passes the confirmed ceiling on", async () => {
    await mockSession("user-1");
    mocks.fetch.mockResolvedValue({ status: "ok" });
    await run({ params, body: { ...body, maxCostUsd: 0.0046 } });
    expect(mocks.fetch).toHaveBeenCalledWith({
      userId: "user-1",
      projectCuid: "p1",
      ...body,
      maxCostUsd: 0.0046,
    });
  });

  it("passes `confirmed` on for an owner who sees no amounts", async () => {
    await mockSession("user-1");
    mocks.fetch.mockResolvedValue({ status: "ok" });
    await run({ params, body: { ...body, confirmed: true } });
    expect(mocks.fetch).toHaveBeenCalledWith(
      expect.objectContaining({ confirmed: true }),
    );
  });

  it("refuses an empty term", async () => {
    await mockSession("user-1");
    await expect(
      run({ params, body: { ...body, keyword: "   " } }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe("GET research/questions/searches/:searchCuid", () => {
  it("reopens one stored lookup", async () => {
    await mockSession("user-1");
    mocks.open.mockResolvedValue({ status: "ok" });
    const handler = (
      await import("../[cuid]/research/questions/searches/[searchCuid].get")
    ).default;
    await callEndpoint(handler, {
      params: { cuid: "p1", searchCuid: "s1" },
    });
    expect(mocks.open).toHaveBeenCalledWith({
      userId: "user-1",
      projectCuid: "p1",
      searchCuid: "s1",
      limit: 1,
    });
  });
});
