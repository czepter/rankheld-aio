import mjml2html from "mjml";
import { describe, expect, it, vi } from "vitest";

import type { ProjectNotificationContextRow } from "#server/repositories/project.repo";
import {
  rankingSummary,
  type RankingSummaryProps,
} from "#server/emails/templates/rankingSummary";
import { runRankingSummaryForProject } from "#server/services/notifications/ranking-summary";
import { normalizeProjectPerformanceFilters } from "~/utils/project-performance-filters";

// RANKH-149 (7): every link of the weekly report opens the app in the mail's
// language. The mail is built by the service and rendered by the template, and
// every href in the HTML is checked, so a link added without the prefix fails
// here.

vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => true,
}));
vi.mock("#server/services/serp/trend", () => ({
  loadCarriedPositions: async () => ({
    serpKeywordIds: [1],
    measurements: [],
    measurementDepth: 30,
    rows: [],
  }),
  buildSerpTrend: () => [],
  getProjectSerpTrend: async () => [],
  latestDayDeltas: () => ({ latestAvgPositionDelta: null }),
}));
vi.mock("#server/services/serp/competitor-board", () => ({
  buildCompetitorBoard: async () => ({
    meta: { lastMeasuredAt: null },
    ranking: [],
  }),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async () => [
    {
      id: 1,
      keyword: "kw",
      normalizedKeyword: "kw",
      locationCode: 2276,
      languageCode: "de",
    },
  ],
  findVolumesByNormalizedKeywords: async () => [],
}));
const gscWeek = {
  dayCount: 7,
  totalClicks: 120,
  totalImpressions: 4000,
  avgCtr: 0.03,
  avgPosition: 12.4,
};
vi.mock("#server/repositories/gsc-daily.repo", () => ({
  latestDateByProjectId: async () => "2026-12-18",
  projectWindowAggregate: async () => gscWeek,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: async () => [{ id: 7 }],
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  topQueriesByClicksInWindow: async () => [
    { query: "laufschuhe", clicks: 40, ctr: 0.04, position: 6.2 },
  ],
}));
vi.mock("#server/services/recommendations/report", () => ({
  getProjectRecommendations: async () => ({
    rules: {
      fix: [
        {
          key: "fix-http-errors",
          section: "fix",
          count: 3,
          clicksAtStake: 40,
        },
      ],
      tidy: [],
    },
    cards: [
      {
        pageUrl: "https://meinshop.de/laufschuhe",
        possibleClicks: 12,
        steps: [{ key: "expand-content", status: "open" }],
      },
    ],
  }),
}));
vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn() }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));

const BASE = "https://aio.example.com";
const TODAY = new Date("2026-12-22T07:00:00Z");

const context: ProjectNotificationContextRow = {
  projectId: 1,
  projectCuid: "proj_1",
  projectName: "meinshop.de",
  rootUrl: "https://meinshop.de/",
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  weeklyReportEnabled: true,
  ownerName: "Owner",
  ownerLocale: "de",
};

const keyword = (name: string, position: number, previousPosition: number) => ({
  keyword: name,
  position,
  previousPosition,
  change: previousPosition - position,
  searchVolume: 1000,
});

/**
 * The SERP block with every table filled. The service's own SERP figures come
 * from mocked empty data; the links do not depend on them, and with these the
 * mail renders each of its sections.
 */
const fullSerp: RankingSummaryProps["serp"] = {
  trackedCount: 3,
  visibility: 42.8,
  visibilityDelta: 1.9,
  avgPosition: 14.2,
  avgPositionDelta: -0.8,
  top10: 2,
  top10Delta: 1,
  topRankings: [keyword("laufsocken", 1, 2)],
  winners: [keyword("laufschuhe damen", 6, 18)],
  losers: [keyword("laufschuhe herren", 17, 4)],
  enteredTop10: 1,
  enteredTop3: 1,
  leftTop10: 1,
  quiet: false,
  quietThreshold: 3,
  asOf: "2026-12-20",
};

async function sentMail(
  ownerLocale: ProjectNotificationContextRow["ownerLocale"],
) {
  const send = vi.fn(
    async (_mail: { props: RankingSummaryProps; locale: "de" | "en" }) =>
      undefined,
  );
  const result = await runRankingSummaryForProject(
    { ...context, ownerLocale },
    {
      reserve: async () => true,
      release: async () => undefined,
      send: send as never,
      baseUrl: `${BASE}/`,
      today: "2026-12-21",
    },
  );
  expect(result).toEqual({ status: "sent" });
  const mail = send.mock.calls[0]![0];
  const props = { ...mail.props, serp: fullSerp };
  const { html, errors } = await mjml2html(
    rankingSummary({ ...props, locale: mail.locale }),
    { validationLevel: "strict" },
  );
  expect(errors ?? []).toEqual([]);
  const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((m) =>
    m[1]!.replaceAll("&amp;", "&"),
  );
  return { locale: mail.locale, props: mail.props, html, hrefs };
}

describe("weekly report: links open the app in the mail's language", () => {
  it.each([
    ["de", "de", ""],
    ["en", "en", "/en"],
    // No stored language: the mail goes out in English, and so do its links.
    [null, "en", "/en"],
  ] as const)(
    "account language %j: every link in the %s mail starts with %j",
    async (ownerLocale, mailLocale, prefix) => {
      const { locale, props, html, hrefs } = await sentMail(ownerLocale);

      expect(locale).toBe(mailLocale);
      // Every section, "Diese Woche zuerst" and the switch included.
      expect(props.firstThisWeek).not.toBeNull();
      expect(props.gsc).not.toBeNull();
      expect(html).toContain("laufschuhe damen");
      expect(html).toContain("laufschuhe herren");

      expect(hrefs).toEqual([
        `${BASE}${prefix}/project/proj_1/serp-tracking?startDate=2026-12-14&endDate=2026-12-20&compare=previous`,
        `${BASE}${prefix}/project/proj_1/recommendations`,
        `${BASE}${prefix}/project/proj_1/settings/project?section=weekly-report`,
      ]);
      for (const href of hrefs) {
        const { origin, pathname } = new URL(href);
        expect(origin).toBe(BASE);
        expect(pathname.startsWith(`${prefix}/project/`)).toBe(true);
      }
    },
  );

  it("keeps the reported week on the rankings link in English", async () => {
    const { props } = await sentMail("en");
    const query = Object.fromEntries(new URL(props.link).searchParams);
    expect(normalizeProjectPerformanceFilters(query, TODAY)).toMatchObject({
      startDate: "2026-12-14",
      endDate: "2026-12-20",
      compare: "previous",
    });
  });
});
