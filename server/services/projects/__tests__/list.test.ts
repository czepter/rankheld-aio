/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LatestFetchedRow,
  ProjectMetricsTotalsRow,
  PropertyDateTotalsRow,
} from "#server/repositories/gsc-daily.repo";
import type { GscPropertyRow } from "#server/repositories/gsc-property.repo";
import type { OnpageSignalRow } from "#server/repositories/onpage-daily.repo";
import type { LatestCompletedSyncRow } from "#server/repositories/sync-job.repo";
import type { AnalyticsAccess } from "#server/services/settings/analytics-gate";
import { subtractDaysIso } from "#server/utils/date-window";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";

const FIXED_NOW = new Date("2026-08-26T12:00:00.000Z");
const TODAY = "2026-08-26";

type MockProjectRow = {
  id: number;
  cuid: string;
  userId: string;
  teamId: number | null;
  name: string;
  rootUrl: string;
  createdAt: Date;
  role: ProjectRole;
};

type CountRow = { projectId: number; total: number };
type TeamWithRoleRow = { team: { id: number; cuid: string; name: string } };
type UserNameRow = { id: string; name: string };

const mocks = vi.hoisted(() => ({
  projectRepo: {
    listForMember: vi.fn<(userId: string) => Promise<MockProjectRow[]>>(),
    listForMemberAfterId:
      vi.fn<
        (
          userId: string,
          cursor: number | null,
          limit: number,
          onlyCuids?: readonly string[] | null,
        ) => Promise<MockProjectRow[]>
      >(),
  },
  gscPropertyRepo: {
    findByProjectIds:
      vi.fn<(projectIds: number[]) => Promise<GscPropertyRow[]>>(),
  },
  syncJobRepo: {
    latestCompletedByPropertyIds:
      vi.fn<(propertyIds: number[]) => Promise<LatestCompletedSyncRow[]>>(),
  },
  gscDailyRepo: {
    latestFetchedAtByPropertyIds:
      vi.fn<
        (
          propertyIds: number[],
          sinceIsoDate: string,
        ) => Promise<LatestFetchedRow[]>
      >(),
    sumMetricsByPropertyIds:
      vi.fn<
        (
          propertyIds: number[],
          sinceIsoDate: string,
        ) => Promise<ProjectMetricsTotalsRow[]>
      >(),
    sumByPropertyAndDate:
      vi.fn<
        (
          propertyIds: number[],
          startDate: string,
          endDate?: string,
        ) => Promise<PropertyDateTotalsRow[]>
      >(),
  },
  trackedKeywordRepo: {
    countActiveGroupedByProject:
      vi.fn<(projectIds: number[]) => Promise<CountRow[]>>(),
  },
  pageRepo: {
    countGroupedByProject:
      vi.fn<(projectIds: number[]) => Promise<CountRow[]>>(),
  },
  trackedCompetitorRepo: {
    countGroupedByProject:
      vi.fn<(projectIds: number[]) => Promise<CountRow[]>>(),
  },
  onpageDailyRepo: {
    findLatestSignalsByProjectIds:
      vi.fn<
        (projectIds: number[], sinceDate: string) => Promise<OnpageSignalRow[]>
      >(),
  },
  analyticsGate: {
    listAnalyticsAccess:
      vi.fn<
        (
          userId: string,
          projectIds: number[],
        ) => Promise<Map<number, AnalyticsAccess>>
      >(),
  },
  teamsGate: {
    isTeamsEnabled: vi.fn<() => Promise<boolean>>(),
  },
  aiVisibilityGate: {
    ownersWithAiVisibility:
      vi.fn<
        (actor: string, ownerIds: readonly string[]) => Promise<Set<string>>
      >(),
  },
  teamRepo: {
    listForUser: vi.fn<(userId: string) => Promise<TeamWithRoleRow[]>>(),
  },
  userRepo: {
    findNamesByIds: vi.fn<(ids: readonly string[]) => Promise<UserNameRow[]>>(),
  },
}));

vi.mock("#server/repositories/project.repo", () => mocks.projectRepo);
vi.mock("#server/repositories/gsc-property.repo", () => mocks.gscPropertyRepo);
vi.mock("#server/repositories/sync-job.repo", () => mocks.syncJobRepo);
vi.mock("#server/repositories/gsc-daily.repo", () => mocks.gscDailyRepo);
vi.mock(
  "#server/repositories/tracked-keyword.repo",
  () => mocks.trackedKeywordRepo,
);
vi.mock("#server/repositories/page.repo", () => mocks.pageRepo);
vi.mock(
  "#server/repositories/tracked-competitor.repo",
  () => mocks.trackedCompetitorRepo,
);
vi.mock("#server/repositories/onpage-daily.repo", () => mocks.onpageDailyRepo);
vi.mock("#server/services/settings/analytics-gate", () => mocks.analyticsGate);
vi.mock("#server/services/teams/gate", () => mocks.teamsGate);
vi.mock(
  "#server/services/settings/ai-visibility-gate",
  () => mocks.aiVisibilityGate,
);
vi.mock("#server/repositories/team.repo", () => mocks.teamRepo);
vi.mock("#server/repositories/user.repo", () => mocks.userRepo);

import {
  CARD_WINDOW_DAYS,
  listProjectsForUser,
  listProjectsPageForUser,
  type ProjectListItem,
} from "#server/services/projects/list";

const FIXTURE_PROJECTS: MockProjectRow[] = [
  {
    id: 1,
    cuid: "proj-alpha",
    userId: "user-owner-1",
    teamId: 10,
    name: "Alpha Site",
    rootUrl: "https://alpha.example",
    createdAt: new Date("2026-01-10T00:00:00.000Z"),
    role: "owner",
  },
  {
    id: 2,
    cuid: "proj-beta",
    userId: "user-owner-2",
    teamId: 20,
    name: "Beta Site",
    rootUrl: "https://beta.example",
    createdAt: new Date("2026-02-15T00:00:00.000Z"),
    role: "editor",
  },
  {
    id: 3,
    cuid: "proj-gamma",
    userId: "user-owner-1",
    teamId: null,
    name: "Gamma No GSC",
    rootUrl: "https://gamma.example",
    createdAt: new Date("2026-03-20T00:00:00.000Z"),
    role: "viewer",
  },
];

const FIXTURE_PROPERTIES: GscPropertyRow[] = [
  {
    id: 101,
    projectId: 1,
    propertyUrl: "sc-domain:alpha.example",
    lastSyncAt: new Date("2026-08-24T06:00:00.000Z"),
    lastSyncStatus: "completed",
  },
  {
    id: 102,
    projectId: 2,
    propertyUrl: "https://beta.example/",
    lastSyncAt: new Date("2026-08-20T06:00:00.000Z"),
    lastSyncStatus: null,
  },
];

const FIXTURE_SYNC_JOBS: LatestCompletedSyncRow[] = [
  { projectId: 1, lastSyncAt: new Date("2026-08-23T00:00:00.000Z") },
  { projectId: 2, lastSyncAt: new Date("2026-08-25T11:00:00.000Z") },
];

const FIXTURE_LATEST_FETCH: LatestFetchedRow[] = [
  { projectId: 1, lastFetchedAt: new Date("2026-08-26T04:00:00.000Z") },
  { projectId: 2, lastFetchedAt: new Date("2026-08-21T00:00:00.000Z") },
];

const FIXTURE_METRICS: ProjectMetricsTotalsRow[] = [
  {
    projectId: 1,
    clicks: 123,
    impressions: 4567,
    positionTotal: 42.5,
    positionCount: 5,
  },
  {
    projectId: 2,
    clicks: 0,
    impressions: 0,
    positionTotal: 0,
    positionCount: 0,
  },
];

const FIXTURE_DAILY_ROWS: PropertyDateTotalsRow[] = [
  // Project 1 current 28d window
  {
    projectGscPropertyId: 101,
    date: subtractDaysIso(TODAY, 0),
    clicks: 15,
    impressions: 300,
  },
  {
    projectGscPropertyId: 101,
    date: subtractDaysIso(TODAY, 27),
    clicks: 5,
    impressions: 100,
  },
  // Project 1 previous 28d window
  {
    projectGscPropertyId: 101,
    date: subtractDaysIso(TODAY, 28),
    clicks: 12,
    impressions: 200,
  },
  {
    projectGscPropertyId: 101,
    date: subtractDaysIso(TODAY, 50),
    clicks: 8,
    impressions: 150,
  },
  // Project 2 current window only (clicksPrevious28 must remain null)
  {
    projectGscPropertyId: 102,
    date: subtractDaysIso(TODAY, 2),
    clicks: 7,
    impressions: 90,
  },
];

const FIXTURE_KEYWORD_COUNTS: CountRow[] = [
  { projectId: 1, total: 42 },
  { projectId: 2, total: 7 },
];

const FIXTURE_PAGE_COUNTS: CountRow[] = [
  { projectId: 1, total: 120 },
  { projectId: 3, total: 3 },
];

const FIXTURE_COMPETITOR_COUNTS: CountRow[] = [{ projectId: 1, total: 4 }];

const FIXTURE_SIGNALS: OnpageSignalRow[] = [
  {
    projectId: 1,
    validForDate: "2026-08-25",
    http4xx: 3,
    http5xx: 2,
    cwvGood: 8,
    cwvTotal: 11,
    sitemapMissing: 6,
  },
  {
    projectId: 2,
    validForDate: "2026-08-24",
    http4xx: 0,
    http5xx: 0,
    cwvGood: 5,
    cwvTotal: 4, // clamps cwvPoor to 0
    sitemapMissing: 0,
  },
];

const FIXTURE_ANALYTICS = new Map<number, AnalyticsAccess>([
  [1, { canConnect: true, visible: true, connected: true }],
  [2, { canConnect: true, visible: true, connected: false }],
  [3, { canConnect: false, visible: false, connected: false }],
]);

const FIXTURE_OWN_TEAMS: TeamWithRoleRow[] = [
  { team: { id: 10, cuid: "team-studio", name: "Studio" } },
];

const FIXTURE_OWNER_NAMES: UserNameRow[] = [
  { id: "user-owner-1", name: "Alex" },
  { id: "user-owner-2", name: "Alex" },
];

function setupFixtureMocks(options: {
  teamsEnabled: boolean;
  properties?: GscPropertyRow[];
}) {
  const properties = options.properties ?? FIXTURE_PROPERTIES;
  mocks.projectRepo.listForMember.mockResolvedValue(FIXTURE_PROJECTS);
  mocks.gscPropertyRepo.findByProjectIds.mockResolvedValue(properties);
  mocks.syncJobRepo.latestCompletedByPropertyIds.mockResolvedValue(
    properties.length > 0 ? FIXTURE_SYNC_JOBS : [],
  );
  mocks.gscDailyRepo.latestFetchedAtByPropertyIds.mockResolvedValue(
    properties.length > 0 ? FIXTURE_LATEST_FETCH : [],
  );
  mocks.gscDailyRepo.sumMetricsByPropertyIds.mockResolvedValue(
    properties.length > 0 ? FIXTURE_METRICS : [],
  );
  mocks.gscDailyRepo.sumByPropertyAndDate.mockResolvedValue(
    properties.length > 0 ? FIXTURE_DAILY_ROWS : [],
  );
  mocks.trackedKeywordRepo.countActiveGroupedByProject.mockResolvedValue(
    FIXTURE_KEYWORD_COUNTS,
  );
  mocks.pageRepo.countGroupedByProject.mockResolvedValue(FIXTURE_PAGE_COUNTS);
  mocks.trackedCompetitorRepo.countGroupedByProject.mockResolvedValue(
    FIXTURE_COMPETITOR_COUNTS,
  );
  mocks.onpageDailyRepo.findLatestSignalsByProjectIds.mockResolvedValue(
    FIXTURE_SIGNALS,
  );
  mocks.analyticsGate.listAnalyticsAccess.mockResolvedValue(FIXTURE_ANALYTICS);
  mocks.teamsGate.isTeamsEnabled.mockResolvedValue(options.teamsEnabled);
  mocks.aiVisibilityGate.ownersWithAiVisibility.mockResolvedValue(
    new Set(["user-owner-1"]),
  );
  mocks.teamRepo.listForUser.mockResolvedValue(FIXTURE_OWN_TEAMS);
  mocks.userRepo.findNamesByIds.mockResolvedValue(FIXTURE_OWNER_NAMES);
}

function buildExpectedDtos(teamsEnabled: boolean): ProjectListItem[] {
  const alphaDaily = Array.from({ length: CARD_WINDOW_DAYS }, () => 0);
  alphaDaily[0] = 5; // today - 27
  alphaDaily[27] = 15; // today - 0

  const betaDaily = Array.from({ length: CARD_WINDOW_DAYS }, () => 0);
  betaDaily[25] = 7; // today - 2

  const gammaDaily = Array.from({ length: CARD_WINDOW_DAYS }, () => 0);

  return [
    {
      cuid: "proj-alpha",
      name: "Alpha Site",
      rootUrl: "https://alpha.example",
      createdAt: new Date("2026-01-10T00:00:00.000Z"),
      clicks: 123,
      impressions: 4567,
      avgCtr: 2.69,
      avgPosition: 8.5,
      latestSyncAt: new Date("2026-08-26T04:00:00.000Z"),
      signals: {
        httpErrors: 5,
        cwvPoor: 3,
        sitemapMissing: 6,
        asOf: "2026-08-25",
      },
      card: {
        dailyClicks: alphaDaily,
        clicks28: 20,
        clicksPrevious28: 20,
        keywords: 42,
        pages: 120,
        competitors: 4,
      },
      analytics: { canConnect: true, visible: true, connected: true },
      aiVisibility: true,
      team: teamsEnabled
        ? {
            role: "owner",
            ownerName: "Alex",
            ownerKey: "owner-1",
            team: { cuid: "team-studio", name: "Studio" },
          }
        : null,
    },
    {
      cuid: "proj-beta",
      name: "Beta Site",
      rootUrl: "https://beta.example",
      createdAt: new Date("2026-02-15T00:00:00.000Z"),
      clicks: 0,
      impressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      latestSyncAt: new Date("2026-08-25T11:00:00.000Z"),
      signals: {
        httpErrors: 0,
        cwvPoor: 0,
        sitemapMissing: 0,
        asOf: "2026-08-24",
      },
      card: {
        dailyClicks: betaDaily,
        clicks28: 7,
        clicksPrevious28: null,
        keywords: 7,
        pages: 0,
        competitors: 0,
      },
      analytics: { canConnect: true, visible: true, connected: false },
      aiVisibility: false,
      team: teamsEnabled
        ? {
            role: "editor",
            ownerName: "Alex",
            ownerKey: "owner-2",
            // Team 20 is not in ownTeams -> caller learns nothing about it.
            team: null,
          }
        : null,
    },
    {
      cuid: "proj-gamma",
      name: "Gamma No GSC",
      rootUrl: "https://gamma.example",
      createdAt: new Date("2026-03-20T00:00:00.000Z"),
      clicks: 0,
      impressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      latestSyncAt: null,
      signals: null,
      card: {
        dailyClicks: gammaDaily,
        clicks28: 0,
        clicksPrevious28: null,
        keywords: 0,
        pages: 3,
        competitors: 0,
      },
      analytics: { canConnect: false, visible: false, connected: false },
      aiVisibility: true,
      team: teamsEnabled
        ? {
            role: "viewer",
            ownerName: "Alex",
            ownerKey: "owner-1",
            team: null,
          }
        : null,
    },
  ];
}

/**
 * Deterministic wave harness: every mocked async query registers itself into a
 * pending queue instead of resolving immediately. Flushing all currently
 * pending queries completes one sequential round-trip wave, letting tests
 * assert the exact wave count, wave membership, and peak concurrency.
 */
function createWaveHarness(options: {
  teamsEnabled: boolean;
  properties?: GscPropertyRow[];
}) {
  const properties = options.properties ?? FIXTURE_PROPERTIES;
  const pending: Array<{ name: string; release: () => void }> = [];
  const waves: string[][] = [];

  let inFlightGscDaily = 0;
  let peakInFlightGscDaily = 0;

  const schedule = <T>(
    name: string,
    value: T,
    { isGscDaily = false } = {},
  ): Promise<T> => {
    if (isGscDaily) {
      inFlightGscDaily += 1;
      peakInFlightGscDaily = Math.max(peakInFlightGscDaily, inFlightGscDaily);
    }
    return new Promise<T>((resolve) => {
      pending.push({
        name,
        release: () => {
          if (isGscDaily) inFlightGscDaily -= 1;
          resolve(value);
        },
      });
    });
  };

  mocks.projectRepo.listForMember.mockImplementation(() =>
    schedule("projectRepo.listForMember", FIXTURE_PROJECTS),
  );
  mocks.gscPropertyRepo.findByProjectIds.mockImplementation(() =>
    schedule("gscPropertyRepo.findByProjectIds", properties),
  );
  mocks.trackedKeywordRepo.countActiveGroupedByProject.mockImplementation(() =>
    schedule(
      "trackedKeywordRepo.countActiveGroupedByProject",
      FIXTURE_KEYWORD_COUNTS,
    ),
  );
  mocks.pageRepo.countGroupedByProject.mockImplementation(() =>
    schedule("pageRepo.countGroupedByProject", FIXTURE_PAGE_COUNTS),
  );
  mocks.trackedCompetitorRepo.countGroupedByProject.mockImplementation(() =>
    schedule(
      "trackedCompetitorRepo.countGroupedByProject",
      FIXTURE_COMPETITOR_COUNTS,
    ),
  );
  mocks.onpageDailyRepo.findLatestSignalsByProjectIds.mockImplementation(() =>
    schedule("onpageDailyRepo.findLatestSignalsByProjectIds", FIXTURE_SIGNALS),
  );
  mocks.analyticsGate.listAnalyticsAccess.mockImplementation(() =>
    schedule("listAnalyticsAccess", FIXTURE_ANALYTICS),
  );
  mocks.teamsGate.isTeamsEnabled.mockImplementation(() =>
    schedule("isTeamsEnabled", options.teamsEnabled),
  );
  mocks.aiVisibilityGate.ownersWithAiVisibility.mockImplementation(() =>
    schedule("ownersWithAiVisibility", new Set(["user-owner-1"])),
  );
  mocks.syncJobRepo.latestCompletedByPropertyIds.mockImplementation(() =>
    schedule(
      "syncJobRepo.latestCompletedByPropertyIds",
      properties.length > 0 ? FIXTURE_SYNC_JOBS : [],
    ),
  );
  mocks.gscDailyRepo.latestFetchedAtByPropertyIds.mockImplementation(() =>
    schedule(
      "gscDailyRepo.latestFetchedAtByPropertyIds",
      properties.length > 0 ? FIXTURE_LATEST_FETCH : [],
      { isGscDaily: true },
    ),
  );
  mocks.gscDailyRepo.sumMetricsByPropertyIds.mockImplementation(() =>
    schedule(
      "gscDailyRepo.sumMetricsByPropertyIds",
      properties.length > 0 ? FIXTURE_METRICS : [],
      { isGscDaily: true },
    ),
  );
  mocks.gscDailyRepo.sumByPropertyAndDate.mockImplementation(() =>
    schedule(
      "gscDailyRepo.sumByPropertyAndDate",
      properties.length > 0 ? FIXTURE_DAILY_ROWS : [],
      { isGscDaily: true },
    ),
  );
  mocks.teamRepo.listForUser.mockImplementation(() =>
    schedule("teamRepo.listForUser", FIXTURE_OWN_TEAMS),
  );
  mocks.userRepo.findNamesByIds.mockImplementation(() =>
    schedule("userRepo.findNamesByIds", FIXTURE_OWNER_NAMES),
  );

  async function flushMicrotasks() {
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
  }

  async function drainAllWaves<T>(runPromise: Promise<T>): Promise<T> {
    await flushMicrotasks();
    while (pending.length > 0) {
      const batch = pending.splice(0, pending.length);
      waves.push(batch.map((item) => item.name));
      for (const item of batch) {
        item.release();
      }
      await flushMicrotasks();
    }
    return runPromise;
  }

  return {
    waves,
    pending,
    flushMicrotasks,
    drainAllWaves,
    getPeakInFlightGscDaily: () => peakInFlightGscDaily,
  };
}

describe("listProjectsForUser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns [] immediately after Wave 1 when the user has no projects", async () => {
    mocks.projectRepo.listForMember.mockResolvedValue([]);

    const result = await listProjectsForUser("user-empty", FIXED_NOW);

    expect(result).toEqual([]);
    expect(mocks.projectRepo.listForMember).toHaveBeenCalledTimes(1);
    expect(mocks.gscPropertyRepo.findByProjectIds).not.toHaveBeenCalled();
    expect(
      mocks.trackedKeywordRepo.countActiveGroupedByProject,
    ).not.toHaveBeenCalled();
    expect(mocks.pageRepo.countGroupedByProject).not.toHaveBeenCalled();
    expect(
      mocks.trackedCompetitorRepo.countGroupedByProject,
    ).not.toHaveBeenCalled();
    expect(
      mocks.onpageDailyRepo.findLatestSignalsByProjectIds,
    ).not.toHaveBeenCalled();
    expect(mocks.analyticsGate.listAnalyticsAccess).not.toHaveBeenCalled();
    expect(mocks.teamsGate.isTeamsEnabled).not.toHaveBeenCalled();
    expect(
      mocks.aiVisibilityGate.ownersWithAiVisibility,
    ).not.toHaveBeenCalled();
    expect(
      mocks.syncJobRepo.latestCompletedByPropertyIds,
    ).not.toHaveBeenCalled();
    expect(
      mocks.gscDailyRepo.latestFetchedAtByPropertyIds,
    ).not.toHaveBeenCalled();
    expect(mocks.gscDailyRepo.sumMetricsByPropertyIds).not.toHaveBeenCalled();
    expect(mocks.gscDailyRepo.sumByPropertyAndDate).not.toHaveBeenCalled();
    expect(mocks.teamRepo.listForUser).not.toHaveBeenCalled();
    expect(mocks.userRepo.findNamesByIds).not.toHaveBeenCalled();
  });

  it("produces bit-for-bit identical output DTOs with teams enabled and queries gsc_properties once", async () => {
    setupFixtureMocks({ teamsEnabled: true });

    const result = await listProjectsForUser("user-owner-1", FIXED_NOW);

    expect(result).toEqual(buildExpectedDtos(true));
    expect(mocks.gscPropertyRepo.findByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.gscPropertyRepo.findByProjectIds).toHaveBeenCalledWith([
      1, 2, 3,
    ]);
    expect(mocks.teamRepo.listForUser).toHaveBeenCalledWith("user-owner-1");
    expect(mocks.userRepo.findNamesByIds).toHaveBeenCalledWith([
      "user-owner-1",
      "user-owner-2",
    ]);
  });

  it("produces bit-for-bit identical output DTOs with teams disabled and skips team/user lookups", async () => {
    setupFixtureMocks({ teamsEnabled: false });

    const result = await listProjectsForUser("user-owner-1", FIXED_NOW);

    expect(result).toEqual(buildExpectedDtos(false));
    expect(mocks.gscPropertyRepo.findByProjectIds).toHaveBeenCalledTimes(1);
    expect(mocks.teamRepo.listForUser).not.toHaveBeenCalled();
    expect(mocks.userRepo.findNamesByIds).not.toHaveBeenCalled();
  });

  it("collapses 13 sequential waves to 4 waves (teams enabled) while capping gsc_daily concurrency at <= 2", async () => {
    const harness = createWaveHarness({ teamsEnabled: true });

    const result = await harness.drainAllWaves(
      listProjectsForUser("user-owner-1", FIXED_NOW),
    );

    expect(result).toEqual(buildExpectedDtos(true));
    expect(mocks.gscPropertyRepo.findByProjectIds).toHaveBeenCalledTimes(1);

    // Peak concurrent gsc_daily hypertable scans must never exceed 2.
    expect(harness.getPeakInFlightGscDaily()).toBe(2);

    // 4 sequential waves total (down from 13 when teamsEnabled = true):
    // Wave 1: listForMember
    // Wave 2: 8 non-hypertable projectIds/userId reads
    // Wave 3: syncJobRepo + teamRepo + userRepo + first 2 gsc_daily scans
    // Wave 4: 3rd gsc_daily scan (queued behind concurrency cap of 2)
    expect(harness.waves).toHaveLength(4);
    expect(harness.waves[0]).toEqual(["projectRepo.listForMember"]);
    expect(new Set(harness.waves[1])).toEqual(
      new Set([
        "gscPropertyRepo.findByProjectIds",
        "trackedKeywordRepo.countActiveGroupedByProject",
        "pageRepo.countGroupedByProject",
        "trackedCompetitorRepo.countGroupedByProject",
        "onpageDailyRepo.findLatestSignalsByProjectIds",
        "listAnalyticsAccess",
        "isTeamsEnabled",
        "ownersWithAiVisibility",
      ]),
    );
    expect(new Set(harness.waves[2])).toEqual(
      new Set([
        "syncJobRepo.latestCompletedByPropertyIds",
        "gscDailyRepo.latestFetchedAtByPropertyIds",
        "gscDailyRepo.sumMetricsByPropertyIds",
        "teamRepo.listForUser",
        "userRepo.findNamesByIds",
      ]),
    );
    expect(harness.waves[3]).toEqual(["gscDailyRepo.sumByPropertyAndDate"]);
  });

  it("collapses 11 sequential waves to 4 waves (teams disabled) and enforces gsc_daily concurrency <= 2 on staggered completion", async () => {
    const harness = createWaveHarness({ teamsEnabled: false });

    const run = listProjectsForUser("user-owner-1", FIXED_NOW);
    await harness.flushMicrotasks();

    // Release Wave 1 (listForMember).
    expect(harness.pending.map((p) => p.name)).toEqual([
      "projectRepo.listForMember",
    ]);
    harness.pending.splice(0).forEach((item) => item.release());
    await harness.flushMicrotasks();

    // Release Wave 2 (8 non-hypertable queries).
    expect(harness.pending).toHaveLength(8);
    harness.pending.splice(0).forEach((item) => item.release());
    await harness.flushMicrotasks();

    // Wave 3 starts syncJob + ONLY 2 of the 3 gsc_daily queries (3rd is held back).
    expect(new Set(harness.pending.map((p) => p.name))).toEqual(
      new Set([
        "syncJobRepo.latestCompletedByPropertyIds",
        "gscDailyRepo.latestFetchedAtByPropertyIds",
        "gscDailyRepo.sumMetricsByPropertyIds",
      ]),
    );
    expect(mocks.gscDailyRepo.sumByPropertyAndDate).not.toHaveBeenCalled();
    expect(harness.getPeakInFlightGscDaily()).toBe(2);

    // Finish ONLY the 2nd gsc_daily query while the 1st is still running.
    const secondGscIndex = harness.pending.findIndex(
      (p) => p.name === "gscDailyRepo.sumMetricsByPropertyIds",
    );
    harness.pending.splice(secondGscIndex, 1)[0]!.release();
    await harness.flushMicrotasks();

    // Now the 3rd gsc_daily query starts while the 1st is still running -> peak remains 2.
    expect(mocks.gscDailyRepo.sumByPropertyAndDate).toHaveBeenCalledTimes(1);
    expect(harness.getPeakInFlightGscDaily()).toBe(2);

    // Release remaining in-flight queries.
    harness.pending.splice(0).forEach((item) => item.release());
    const result = await run;

    expect(result).toEqual(buildExpectedDtos(false));
    expect(harness.getPeakInFlightGscDaily()).toBe(2);
    expect(mocks.gscPropertyRepo.findByProjectIds).toHaveBeenCalledTimes(1);
  });

  it("completes in 3 waves without touching gsc_daily or sync_jobs when no project has a GSC property", async () => {
    const harness = createWaveHarness({ teamsEnabled: true, properties: [] });

    const result = await harness.drainAllWaves(
      listProjectsForUser("user-owner-1", FIXED_NOW),
    );

    expect(result).toHaveLength(3);
    expect(result.every((item) => item.latestSyncAt === null)).toBe(true);
    expect(harness.waves).toHaveLength(3);
    expect(harness.getPeakInFlightGscDaily()).toBe(0);
    expect(
      mocks.syncJobRepo.latestCompletedByPropertyIds,
    ).not.toHaveBeenCalled();
    expect(
      mocks.gscDailyRepo.latestFetchedAtByPropertyIds,
    ).not.toHaveBeenCalled();
    expect(mocks.gscDailyRepo.sumMetricsByPropertyIds).not.toHaveBeenCalled();
    expect(mocks.gscDailyRepo.sumByPropertyAndDate).not.toHaveBeenCalled();
  });

  it("keeps listProjectsPageForUser working with getProjectSyncStatuses", async () => {
    mocks.projectRepo.listForMemberAfterId.mockResolvedValue([
      FIXTURE_PROJECTS[0]!,
      FIXTURE_PROJECTS[1]!,
    ]);
    mocks.gscPropertyRepo.findByProjectIds.mockResolvedValue([
      FIXTURE_PROPERTIES[0]!,
    ]);
    mocks.syncJobRepo.latestCompletedByPropertyIds.mockResolvedValue([]);
    mocks.gscDailyRepo.latestFetchedAtByPropertyIds.mockResolvedValue([]);

    const page = await listProjectsPageForUser(
      "user-owner-1",
      { limit: 1, cursor: null },
      FIXED_NOW,
    );

    expect(page).toEqual({
      items: [
        {
          cuid: "proj-alpha",
          name: "Alpha Site",
          rootUrl: "https://alpha.example",
          syncStatus: "completed",
          role: "owner",
        },
      ],
      nextCursor: 1,
    });
    expect(mocks.gscPropertyRepo.findByProjectIds).toHaveBeenCalledTimes(1);
  });
});
