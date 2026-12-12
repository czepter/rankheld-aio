import { afterEach, describe, expect, it } from "vitest";

import { fakeMatomo } from "#server/test/analytics-fake-matomo";
import { fakePlausible } from "#server/test/analytics-fake-plausible";
import {
  FAKE_SITE_HOST,
  fakeAnalyticsServer,
  resetAnalyticsFakes,
  type FakeRequest,
  type FakeSourceOptions,
} from "#server/test/analytics-fake-server";
import {
  FAKE_UMAMI_WEBSITE,
  fakeUmami,
} from "#server/test/analytics-fake-umami";

import { createTokenProvider } from "../providers/factory";

/**
 * Only aggregates are asked for: no visitor, session or event record of any
 * source. A new request has to be added to the list here to pass.
 */

const options: FakeSourceOptions = {
  token: "allow-list-token",
  days: {
    "2026-07-13": {
      visits: 5,
      visitors: 4,
      bounces: 1,
      pages: [{ path: "/a", visits: 5, visitors: 4, bounces: 1 }],
    },
  },
};

/** What one request reads, without the values that differ per call. */
const SOURCES = [
  {
    provider: "matomo" as const,
    fake: fakeMatomo,
    siteId: "3",
    describe: (r: FakeRequest) => r.params.get("method")!,
    allowed: [
      "SitesManager.getSitesWithAtLeastViewAccess",
      "SitesManager.getSiteFromId",
      "VisitsSummary.get",
      "Goals.get",
      "Actions.getEntryPageUrls",
    ],
  },
  {
    provider: "plausible" as const,
    fake: fakePlausible,
    siteId: FAKE_SITE_HOST,
    describe: (r: FakeRequest) =>
      r.url.pathname === "/api/v2/query"
        ? [
            "query",
            ...((JSON.parse(r.body) as { dimensions?: string[] }).dimensions ??
              []),
          ].join(" ")
        : r.url.pathname.replace(FAKE_SITE_HOST, ":site"),
    allowed: [
      "/api/v1/sites",
      "/api/v1/sites/:site",
      // The check of a typed domain: one total, no dimension.
      "query",
      "query time:day",
      "query time:day visit:entry_page_hostname visit:entry_page",
    ],
  },
  {
    provider: "umami" as const,
    fake: fakeUmami,
    siteId: FAKE_UMAMI_WEBSITE,
    describe: (r: FakeRequest) =>
      [
        r.url.pathname.replace(FAKE_UMAMI_WEBSITE, ":id"),
        r.url.searchParams.get("type"),
      ]
        .filter(Boolean)
        .join(" "),
    allowed: [
      "/api/websites",
      "/api/websites/:id",
      "/api/websites/:id/stats",
      "/api/websites/:id/metrics/expanded entry",
    ],
  },
];

afterEach(() => resetAnalyticsFakes());

describe.each(SOURCES)("$provider reads aggregates only", (source) => {
  it("asks nothing outside the list", async () => {
    const server = fakeAnalyticsServer(source.fake(options));
    const provider = createTokenProvider({
      provider: source.provider,
      baseUrl: "https://stats.example.test",
      token: options.token,
      budgetKey: "1",
    });
    const site = { siteId: source.siteId, timeZone: "Europe/Berlin" };
    const window = { from: "2026-07-13", to: "2026-07-14" };

    await provider.listSites();
    await provider.getSite(source.siteId);
    await provider.fetchDaily(site, window, { probeEmptySegment: true });
    await provider.fetchLandingPages(site, window);

    const asked = [...new Set(server.requests.map(source.describe))];
    expect(asked.filter((one) => !source.allowed.includes(one))).toEqual([]);
    expect(asked.length).toBeGreaterThan(1);
  });
});
