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

describe("answers of an unexpected shape", () => {
  const matomo = (answers: Record<string, unknown>) =>
    serve(({ params }) => ({
      body: answers[params.get("method")!] ?? { [DAY]: [] },
    }));
  const daily = () => providerOf("matomo").fetchDaily(site, WINDOW);
  const pages = () => providerOf("matomo").fetchLandingPages(site, WINDOW);

  it.each([
    ["no day at all", { value: 3 }],
    ["an empty answer", {}],
    ["a key that is no day", { [DAY]: [], total: 3 }],
    ["a day without the visit count", { [DAY]: { visits: 3 } }],
    ["a visit count that is no number", { [DAY]: { nb_visits: "many" } }],
    ["a day of two entries", { [DAY]: [{}, {}] }],
    ["a day that is a text", { [DAY]: "none" }],
  ])("Matomo with %s is not a day without visits", async (_name, answer) => {
    matomo({ "VisitsSummary.get": answer });
    await expect(daily()).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });

  it.each([
    ["an empty list", []],
    ["null", null],
    ["an empty record", {}],
    ["a count of zero", { nb_visits: 0 }],
    ["a count of null", { nb_visits: null }],
    ["an empty count", { nb_visits: "" }],
  ])("Matomo with %s is a day without visits", async (_name, value) => {
    matomo({ "VisitsSummary.get": { [DAY]: value } });
    await expect(daily()).resolves.toMatchObject({ rows: [] });
  });

  const visits = { [DAY]: { nb_visits: 5, nb_uniq_visitors: 4 } };

  it.each([
    ["revenue that is no number", { nb_conversions: 2, revenue: "12,50 €" }],
    ["no revenue field", { nb_conversions: 2 }],
  ])("stores Matomo %s as unknown", async (_name, goals) => {
    matomo({ "VisitsSummary.get": visits, "Goals.get": { [DAY]: goals } });
    const { rows } = await daily();
    expect(rows[0]).toMatchObject({ keyEvents: 2, revenue: null });
  });

  it("stores Matomo goals as unknown when Matomo refuses the report", async () => {
    matomo({
      "VisitsSummary.get": visits,
      "Goals.get": { result: "error", message: "The plugin is not on" },
    });
    const { rows } = await daily();
    expect(rows[0]).toMatchObject({ keyEvents: null, revenue: null });
  });

  it("stores Matomo goals as unknown when only that report is forbidden", async () => {
    serve(({ params }) => {
      const method = params.get("method");
      if (method === "Goals.get") return { status: 403 };
      if (method === "SitesManager.getSitesWithAtLeastViewAccess") {
        return { body: [{ idsite: "3", name: "Shop" }] };
      }
      return { body: visits };
    });
    const { rows } = await daily();
    expect(rows[0]).toMatchObject({
      sessions: 5,
      keyEvents: null,
      revenue: null,
    });
  });

  it.each([
    ["of an unexpected shape", { body: { value: 1 } }],
    ["that is not JSON", { body: "<html>" }],
    ["with status 503", { status: 503 }],
    ["with status 500", { status: 500, body: { result: "error" } }],
  ])("fails on a Matomo goals answer %s", async (_name, goals) => {
    serve(({ params }) =>
      params.get("method") === "Goals.get" ? goals : { body: visits },
    );
    await expect(daily()).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });

  it("reads a day without goals as none", async () => {
    matomo({ "VisitsSummary.get": visits });
    const { rows } = await daily();
    expect(rows[0]).toMatchObject({ keyEvents: 0, revenue: 0 });
  });

  it.each([
    ["without the visit count", { url: "https://a.test/x", visits: 3 }],
    ["with a count that is no number", { url: "x", entry_nb_visits: {} }],
  ])("refuses a Matomo entry page %s", async (_name, row) => {
    matomo({ "Actions.getEntryPageUrls": { [DAY]: [row] } });
    await expect(pages()).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });

  const umami = (stats: unknown, entries: unknown = []) =>
    serve(({ url }) => {
      if (url.pathname.endsWith("/stats")) return { body: stats };
      if (url.pathname.endsWith("/expanded")) return { body: entries };
      return { body: { id: FAKE_UMAMI_WEBSITE, domain: FAKE_SITE_HOST } };
    });

  it.each([
    ["an object", { visits: { value: 3 }, visitors: 2 }],
    ["a text", { visits: "many", visitors: 2 }],
    ["missing", { pageviews: 3 }],
  ])("refuses an Umami visit count that is %s", async (_name, stats) => {
    umami(stats);
    await expect(
      providerOf("umami").fetchDaily(umamiSite, WINDOW),
    ).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });

  it("reads an Umami day of nulls as one without visits", async () => {
    umami({ visits: null, visitors: null });
    await expect(
      providerOf("umami").fetchDaily(umamiSite, WINDOW),
    ).resolves.toMatchObject({ rows: [] });
  });

  it("refuses an Umami entry page without a name", async () => {
    umami({}, [{ x: "/a", visits: 3, visitors: 2 }]);
    await expect(
      providerOf("umami").fetchLandingPages(umamiSite, WINDOW),
    ).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });

  const plausible = (dimensions: string[], metrics: unknown[] = [3, 2, 0]) =>
    serve(() => ({
      body: {
        results: [{ dimensions, metrics }],
        meta: { total_rows: 1 },
      },
    }));

  it.each([
    ["no day", () => plausible([])],
    ["a day that is none", () => plausible(["total"])],
    ["a visit count of null", () => plausible([DAY], [null, 2, 0])],
  ])("refuses a Plausible row with %s", async (_name, arrange) => {
    arrange();
    await expect(
      providerOf("plausible").fetchDaily(plausibleSite, WINDOW),
    ).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });

  it("refuses a Plausible entry page row without its page", async () => {
    plausible([DAY]);
    await expect(
      providerOf("plausible").fetchLandingPages(plausibleSite, WINDOW),
    ).rejects.toMatchObject({ code: "QUERY_ERROR" });
  });
});

describe("Matomo entry pages that are too large", () => {
  /** Answers over the size cap for ranges longer than `fits` days. */
  const serveUpTo = (fits: number) =>
    serve(({ params }) => {
      const [from, to] = params.get("date")!.split(",") as [string, string];
      const days: string[] = [];
      for (
        let time = Date.parse(from);
        time <= Date.parse(to);
        time += 86_400_000
      ) {
        days.push(new Date(time).toISOString().slice(0, 10));
      }
      if (days.length > fits) {
        return { body: " ".repeat(10 * 1024 * 1024 + 1) };
      }
      return {
        body: Object.fromEntries(
          days.map((date) => [
            date,
            [
              {
                url: `https://${FAKE_SITE_HOST}/a`,
                entry_nb_visits: 1,
                entry_nb_uniq_visitors: 1,
              },
            ],
          ]),
        ),
      };
    });
  const week = { from: "2026-07-01", to: "2026-07-07" };

  it("are asked for in halves, down to what fits", async () => {
    serveUpTo(2);
    const { rows } = await providerOf("matomo").fetchLandingPages(site, week);
    expect(rows.map((row) => row.date)).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((day) => `2026-07-0${day}`),
    );
  });

  it("fail when a single day is too large", async () => {
    serveUpTo(0);
    await expect(
      providerOf("matomo").fetchLandingPages(site, week),
    ).rejects.toMatchObject({ code: "TOO_LARGE" });
  });
});
