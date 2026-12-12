import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fakeAnalyticsServer,
  FAKE_SITE_HOST,
  resetAnalyticsFakes,
  type FakeAnswer,
  type FakeRequest,
} from "#server/test/analytics-fake-server";
import { FAKE_UMAMI_WEBSITE } from "#server/test/analytics-fake-umami";
import type { AnalyticsTokenProviderId } from "~~/shared/utils/analytics-sources";

import { createTokenProvider } from "../providers/factory";

vi.mock("#server/utils/rate-limiter", () => ({ getRateLimiter: vi.fn() }));

const DAY = "2026-07-14";
const WINDOW = { from: DAY, to: DAY };

function providerOf(provider: AnalyticsTokenProviderId) {
  return createTokenProvider({
    provider,
    baseUrl: `https://${provider}.example.test`,
    token: "token",
    budgetKey: "1",
  });
}

function serve(handle: (request: FakeRequest) => FakeAnswer) {
  return fakeAnalyticsServer(handle);
}

afterEach(() => resetAnalyticsFakes());

const site = { siteId: "3", timeZone: "UTC" };
const umamiSite = { siteId: FAKE_UMAMI_WEBSITE, timeZone: "UTC" };
const plausibleSite = { siteId: FAKE_SITE_HOST, timeZone: "UTC" };

describe("page loops", () => {
  const entries = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => ({
      name: `/p${from + i}`,
      visits: 1,
      visitors: 1,
    }));
  const umami = (entryPage: (offset: number) => unknown) =>
    serve(({ url }) =>
      url.pathname.endsWith("/metrics/expanded")
        ? { body: entryPage(Number(url.searchParams.get("offset"))) }
        : { body: { id: FAKE_UMAMI_WEBSITE, domain: FAKE_SITE_HOST } },
    );
  const pageRequests = (server: { requests: FakeRequest[] }) =>
    server.requests.filter((r) => r.url.pathname.endsWith("/expanded")).length;

  it("stops when an Umami page brings no new path", async () => {
    // The offset is ignored: every page is the first one.
    const server = umami(() => entries(0, 500));
    const fetched = await providerOf("umami").fetchLandingPages(
      umamiSite,
      WINDOW,
    );
    expect(fetched.rows).toHaveLength(500);
    expect(fetched.notes.otherRow).toBe(true);
    expect(pageRequests(server)).toBe(2);
  });

  it("stops after a fixed number of Umami pages", async () => {
    const server = umami((offset) => entries(offset, 500));
    const fetched = await providerOf("umami").fetchLandingPages(
      umamiSite,
      WINDOW,
    );
    expect(pageRequests(server)).toBe(40);
    expect(fetched.rows).toHaveLength(20_000);
    expect(fetched.notes.otherRow).toBe(true);
  });

  const plausible = (path: (offset: number) => string) =>
    serve(({ body }) => {
      const { offset } = (
        JSON.parse(body) as { pagination: { offset: number } }
      ).pagination;
      return {
        body: {
          results: [
            {
              dimensions: [DAY, FAKE_SITE_HOST, path(offset)],
              metrics: [1, 1, 0],
            },
          ],
          meta: { total_rows: 1_000_000 },
        },
      };
    });

  it("stops when a Plausible page brings no new path", async () => {
    const server = plausible(() => "/same");
    const fetched = await providerOf("plausible").fetchLandingPages(
      plausibleSite,
      WINDOW,
    );
    expect(fetched.rows).toHaveLength(1);
    expect(fetched.notes.otherRow).toBe(true);
    expect(server.requests).toHaveLength(2);
  });

  it("stops after a fixed number of Plausible pages", async () => {
    const server = plausible((offset) => `/p${offset}`);
    const fetched = await providerOf("plausible").fetchLandingPages(
      plausibleSite,
      WINDOW,
    );
    expect(server.requests).toHaveLength(50);
    expect(fetched.notes.otherRow).toBe(true);
  });
});

describe("a Matomo site the token may not view", () => {
  const refused = {
    status: 401,
    body: { result: "error", message: "You need view access" },
  };
  const serveList = (list: FakeAnswer) =>
    serve(({ params }) =>
      params.get("method") === "SitesManager.getSitesWithAtLeastViewAccess"
        ? list
        : refused,
    );

  it.each([
    ["getSite", () => providerOf("matomo").getSite("3")],
    ["fetchDaily", () => providerOf("matomo").fetchDaily(site, WINDOW)],
    [
      "fetchLandingPages",
      () => providerOf("matomo").fetchLandingPages(site, WINDOW),
    ],
  ])("is a missing site, not a refused token (%s)", async (_name, ask) => {
    const server = serveList({ body: [{ idsite: "4", name: "Other" }] });
    await expect(ask()).rejects.toMatchObject({ code: "PROPERTY_NOT_FOUND" });
    expect(server.requests).toHaveLength(2);
  });

  it("is a refused token when the site list is refused too", async () => {
    serveList(refused);
    await expect(providerOf("matomo").getSite("3")).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
  });

  it("is a refused token when no site is left to view", async () => {
    serveList({ body: [] });
    await expect(providerOf("matomo").getSite("3")).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
  });
});
