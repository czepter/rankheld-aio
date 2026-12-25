import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectNotificationContextRow } from "#server/repositories/project.repo";
import { runRankingSummaryForProject } from "#server/services/notifications/ranking-summary";

// RANKH-150: the owner switched only the weekly report off. Nothing is read,
// reserved or sent, so switching it on again in the same week still sends it.

const teams = vi.hoisted(() => ({ enabled: true }));
vi.mock("#server/services/teams/gate", () => ({
  isTeamsEnabled: async () => teams.enabled,
}));
const trend = vi.hoisted(() => ({
  loadCarriedPositions: vi.fn(async () => ({
    serpKeywordIds: [1],
    measurements: [],
    measurementDepth: 30,
    rows: [],
  })),
  buildSerpTrend: () => [],
  getProjectSerpTrend: async () => [],
  latestDayDeltas: () => ({ latestAvgPositionDelta: null }),
}));
vi.mock("#server/services/serp/trend", () => trend);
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
vi.mock("#server/repositories/gsc-daily.repo", () => ({
  latestDateByProjectId: async () => null,
}));
vi.mock("#server/emails/send", () => ({ sendEmail: vi.fn() }));
vi.mock("#server/infra/redis", () => ({ getRedis: vi.fn() }));

const context: ProjectNotificationContextRow = {
  projectId: 1,
  projectCuid: "proj_1",
  projectName: "meinshop.de",
  rootUrl: "https://meinshop.de/",
  ownerEmail: "owner@example.com",
  mailsEnabled: true,
  weeklyReportEnabled: false,
  ownerName: "Owner",
  ownerLocale: "de",
};

function deps() {
  return {
    reserve: vi.fn(async () => true),
    release: vi.fn(async () => undefined),
    send: vi.fn(async (_mail: { props: object }) => undefined),
    loadFirstThisWeek: async () => null,
    baseUrl: "https://aio.example.com",
    today: "2026-12-21",
  };
}

const run = (
  d: ReturnType<typeof deps>,
  over: Partial<ProjectNotificationContextRow> = {},
) => runRankingSummaryForProject({ ...context, ...over }, d as never);

beforeEach(() => {
  teams.enabled = true;
  trend.loadCarriedPositions.mockClear();
});

describe("runRankingSummaryForProject: the weekly report is switched off", () => {
  it.each([true, false])(
    "reads, reserves and sends nothing (teams on: %s)",
    async (enabled) => {
      teams.enabled = enabled;
      const d = deps();

      expect(await run(d)).toEqual({
        status: "skipped",
        reason: "weekly_report_off",
      });
      expect(d.reserve).not.toHaveBeenCalled();
      expect(d.send).not.toHaveBeenCalled();
      expect(trend.loadCarriedPositions).not.toHaveBeenCalled();
    },
  );

  it("sends nothing with the report on but all mails off", async () => {
    const d = deps();

    expect(
      await run(d, { weeklyReportEnabled: true, mailsEnabled: false }),
    ).toEqual({ status: "skipped", reason: "mails_off" });
    expect(d.send).not.toHaveBeenCalled();
  });

  it("sends once when switched on again in the same week", async () => {
    const d = deps();

    await run(d);
    expect(await run(d, { weeklyReportEnabled: true })).toEqual({
      status: "sent",
    });
    expect(d.reserve).toHaveBeenCalledTimes(1);
    expect(d.send).toHaveBeenCalledTimes(1);
    expect(d.send.mock.calls[0]![0].props).toMatchObject({
      reportSettingsLink:
        "https://aio.example.com/project/proj_1/settings/project?section=weekly-report",
    });
  });
});
