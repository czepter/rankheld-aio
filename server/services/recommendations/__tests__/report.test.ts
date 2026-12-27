import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RecommendationCardRow } from "#server/repositories/recommendation-card.repo";
import type { RecommendationRuleSummaryRow } from "#server/repositories/recommendation-rule.repo";
import {
  getProjectRecommendations,
  getProjectRecommendationsCount,
} from "../report";
import { MAX_OPEN_CARDS } from "../types";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(),
  gscFindByProjectIds: vi.fn(),
  runFindByProject: vi.fn(),
  ruleListByProject: vi.fn(),
  ruleCountFixByProject: vi.fn(),
  cardListOpenTop: vi.fn(),
  cardCountOpen: vi.fn(),
  cardListDoneSince: vi.fn(),
  stepListByCardIds: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));

vi.mock("#server/utils/db-retry", () => ({
  withDbRetry: <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.gscFindByProjectIds,
}));

vi.mock("#server/repositories/recommendation-run.repo", () => ({
  findByProject: mocks.runFindByProject,
}));

vi.mock("#server/repositories/recommendation-rule.repo", () => ({
  listByProject: mocks.ruleListByProject,
  countFixByProject: mocks.ruleCountFixByProject,
}));

vi.mock("#server/repositories/recommendation-card.repo", () => ({
  listOpenTop: mocks.cardListOpenTop,
  countOpen: mocks.cardCountOpen,
  listDoneSince: mocks.cardListDoneSince,
}));

vi.mock("#server/repositories/recommendation-step.repo", () => ({
  listByCardIds: mocks.stepListByCardIds,
}));

const PROJECT_ID = 42;
const PROJECT_CUID = "proj_test_123";
const ACTOR = "user_1";

function makeRule(
  ruleKey: string,
  section: string,
): RecommendationRuleSummaryRow {
  return {
    projectId: PROJECT_ID,
    ruleKey,
    section,
    source: "audit",
    count: 3,
    clicksAtStake: 120,
    params: {},
    path: "/audit",
    computedAt: new Date("2026-12-10T12:00:00.000Z"),
  };
}

function makeCard(
  id: number,
  state: "open" | "done" = "open",
): RecommendationCardRow {
  return {
    id,
    cuid: `card_${id}`,
    projectId: PROJECT_ID,
    pageUrl: `https://example.com/page-${id}`,
    pageId: id,
    pageCuid: `page_${id}`,
    state,
    windowStart: "2026-11-12",
    windowEnd: "2026-12-09",
    possibleClicks: 100 - id,
    basis: "reach",
    signals: {
      gsc: { clicks: 10, impressions: 500, ctr: 0.02, position: 8 },
      topQuery: "seo",
      serp: null,
      cwv: null,
    },
    firstSeenAt: new Date("2026-12-01T00:00:00.000Z"),
    doneAt: state === "done" ? "2026-12-08" : null,
    effect: null,
    computedAt: new Date("2026-12-10T12:00:00.000Z"),
  };
}

/** Wires repo mocks to a single in-memory snapshot mimicking the SQL predicates. */
function seedFixtures(
  rules: RecommendationRuleSummaryRow[],
  cards: RecommendationCardRow[],
) {
  mocks.gscFindByProjectIds.mockResolvedValue([{ id: 1 }]);
  mocks.runFindByProject.mockResolvedValue({
    projectId: PROJECT_ID,
    computedAt: new Date("2026-12-10T12:00:00.000Z"),
    windowStart: "2026-11-12",
    windowEnd: "2026-12-09",
  });
  mocks.ruleListByProject.mockResolvedValue(rules);
  mocks.ruleCountFixByProject.mockImplementation(
    async () => rules.filter((r) => r.section !== "tidy").length,
  );
  mocks.cardListOpenTop.mockImplementation(
    async (_projectId: number, limit: number) =>
      cards.filter((c) => c.state === "open").slice(0, limit),
  );
  mocks.cardCountOpen.mockImplementation(
    async () => cards.filter((c) => c.state === "open").length,
  );
  mocks.cardListDoneSince.mockResolvedValue(
    cards.filter((c) => c.state === "done"),
  );
  mocks.stepListByCardIds.mockResolvedValue([]);
}

describe("getProjectRecommendationsCount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
    });
  });

  it("matches getProjectRecommendations and clamps open cards at MAX_OPEN_CARDS", async () => {
    const rules = [
      makeRule("fix-http-errors", "fix"),
      makeRule("fix-noindex-with-traffic", "fix"),
      makeRule("tidy-sitemap-missing", "tidy"),
    ];
    const openCards = Array.from({ length: MAX_OPEN_CARDS + 7 }, (_, i) =>
      makeCard(i + 1, "open"),
    );
    const doneCards = [makeCard(999, "done")];
    seedFixtures(rules, [...openCards, ...doneCards]);

    const report = await getProjectRecommendations(ACTOR, PROJECT_CUID);
    const badge = await getProjectRecommendationsCount(ACTOR, PROJECT_CUID);

    expect(report.cards).toHaveLength(MAX_OPEN_CARDS);
    expect(badge.count).toBe(2 + MAX_OPEN_CARDS);
    expect(badge.count).toBe(report.rules.fix.length + report.cards.length);
  });

  it("matches getProjectRecommendations for fix, tidy, and other non-tidy sections", async () => {
    const rules = [
      makeRule("fix-http-errors", "fix"),
      makeRule("tidy-sitemap-missing", "tidy"),
      makeRule("tidy-untracked-top-queries", "tidy"),
      makeRule("legacy-other-section", "other"),
    ];
    const cards = [
      makeCard(1, "open"),
      makeCard(2, "open"),
      makeCard(3, "done"),
    ];
    seedFixtures(rules, cards);

    const report = await getProjectRecommendations(ACTOR, PROJECT_CUID);
    const badge = await getProjectRecommendationsCount(ACTOR, PROJECT_CUID);

    expect(report.rules.fix).toHaveLength(2);
    expect(report.rules.tidy).toHaveLength(2);
    expect(badge.count).toBe(4);
    expect(badge.count).toBe(report.rules.fix.length + report.cards.length);
  });

  it("returns 0 and matches getProjectRecommendations when there are no fix rules or open cards", async () => {
    seedFixtures(
      [makeRule("tidy-sitemap-missing", "tidy")],
      [makeCard(1, "done")],
    );

    const report = await getProjectRecommendations(ACTOR, PROJECT_CUID);
    const badge = await getProjectRecommendationsCount(ACTOR, PROJECT_CUID);

    expect(badge.count).toBe(0);
    expect(badge.count).toBe(report.rules.fix.length + report.cards.length);
  });

  it("issues only 2 COUNT(*) repo queries instead of the 6 full-report queries", async () => {
    seedFixtures([makeRule("fix-http-errors", "fix")], [makeCard(1, "open")]);

    await getProjectRecommendations(ACTOR, PROJECT_CUID);
    const reportQueryCalls =
      mocks.gscFindByProjectIds.mock.calls.length +
      mocks.runFindByProject.mock.calls.length +
      mocks.ruleListByProject.mock.calls.length +
      mocks.cardListOpenTop.mock.calls.length +
      mocks.cardListDoneSince.mock.calls.length +
      mocks.stepListByCardIds.mock.calls.length;
    expect(reportQueryCalls).toBe(6);

    vi.clearAllMocks();
    mocks.requireProjectAccess.mockResolvedValue({
      id: PROJECT_ID,
      cuid: PROJECT_CUID,
    });
    seedFixtures([makeRule("fix-http-errors", "fix")], [makeCard(1, "open")]);

    const badge = await getProjectRecommendationsCount(ACTOR, PROJECT_CUID);
    expect(badge).toEqual({ count: 2 });

    expect(mocks.requireProjectAccess).toHaveBeenCalledWith(
      ACTOR,
      PROJECT_CUID,
      "project.read",
    );
    expect(mocks.ruleCountFixByProject).toHaveBeenCalledTimes(1);
    expect(mocks.ruleCountFixByProject).toHaveBeenCalledWith(PROJECT_ID);
    expect(mocks.cardCountOpen).toHaveBeenCalledTimes(1);
    expect(mocks.cardCountOpen).toHaveBeenCalledWith(PROJECT_ID);

    expect(mocks.gscFindByProjectIds).not.toHaveBeenCalled();
    expect(mocks.runFindByProject).not.toHaveBeenCalled();
    expect(mocks.ruleListByProject).not.toHaveBeenCalled();
    expect(mocks.cardListOpenTop).not.toHaveBeenCalled();
    expect(mocks.cardListDoneSince).not.toHaveBeenCalled();
    expect(mocks.stepListByCardIds).not.toHaveBeenCalled();
  });
});
