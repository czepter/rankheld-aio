import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { extractFnBody } from "#server/test/source-scope";

/**
 * Replaces the guard that serp-keywords-detail.test.ts lost, rather than
 * repointing it.
 *
 * The dropped test asserted two literal `inArray(gscDailyQuery
 * .projectGscPropertyId, propertyIds)` occurrences inside the old inlined
 * `getTrackedKeywordDetail`. That shape no longer exists — the service calls
 * `gscDailyQueryRepo.queryDetailTrendRows` twice instead — and the file it
 * would have been repointed at contains eighteen structurally identical
 * `inArray(...projectGscPropertyId, propertyIds)` calls in unrelated
 * functions, so a mechanical repoint would have matched one of those and
 * passed regardless of the regression it was named for. That is why it was
 * deliberately dropped and flagged.
 *
 * The guarantee it was named for is real and worth keeping: `gsc_daily_query`
 * rows are keyed by `project_gsc_property_id`, not `project_id`, so matching
 * a keyword by query text alone would overlay another tenant's clicks and
 * position onto this project's tracked keyword. Nothing in the GSC row itself
 * says which project it belongs to.
 *
 * So this guard is behavioural where it can be. The first three tests run the
 * real service against mocked repositories and inspect the arguments it
 * actually passes — a leak means a property id that is not this project's
 * reaching the query, and that is exactly what is asserted. Only the last
 * test is a source-grep, because the repository's half of the guarantee is
 * SQL that cannot be exercised without a database; it is scoped to the one
 * function that owns it.
 */

const mocks = vi.hoisted(() => ({
  findByProjectAndCuid: vi.fn(),
  findById: vi.fn(),
  findLatestBySerpKeywordId: vi.fn(),
  listBySerpKeywordIdInRange: vi.fn(),
  findVolumeByUnit: vi.fn(),
  findKeywordQueryByProjectAndNormalizedQuery: vi.fn(),
  findByProjectIds: vi.fn(),
  queryDetailTrendRows: vi.fn(),
  listByProject: vi.fn(),
  listRulesByGroupIds: vi.fn(),
}));

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  findByProjectAndCuid: mocks.findByProjectAndCuid,
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: mocks.listByProject,
  listRulesByGroupIds: mocks.listRulesByGroupIds,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findById: mocks.findById,
  findVolumeByUnit: mocks.findVolumeByUnit,
}));
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  listDates: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  findLatestBySerpKeywordId: mocks.findLatestBySerpKeywordId,
  listBySerpKeywordIdInRange: mocks.listBySerpKeywordIdInRange,
}));
vi.mock("#server/repositories/keyword-target-page.repo", () => ({
  findKeywordQueryByProjectAndNormalizedQuery:
    mocks.findKeywordQueryByProjectAndNormalizedQuery,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: mocks.findByProjectIds,
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  queryDetailTrendRows: mocks.queryDetailTrendRows,
}));

const { getTrackedKeywordDetail } = await import("../detail");

const PROJECT_ID = 11;
const OWN_PROPERTY_IDS = [101, 102];
const FILTERS = {
  startDate: "2026-06-01",
  endDate: "2026-06-30",
  compare: "previous" as const,
};

function read(rel: string) {
  return readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
}

describe("getTrackedKeywordDetail — GSC overlay stays inside the project", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByProjectAndCuid.mockResolvedValue({
      id: 1,
      cuid: "tk_1",
      serpKeywordId: 7,
      fetchFrequency: "daily",
      groupId: null,
      normalizedKeyword: "seo tool",
    });
    mocks.findById.mockResolvedValue({
      id: 7,
      normalizedKeyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop" as const,
      keyword: "seo tool",
    });
    mocks.findLatestBySerpKeywordId.mockResolvedValue(undefined);
    mocks.listBySerpKeywordIdInRange.mockResolvedValue([]);
    mocks.findVolumeByUnit.mockResolvedValue(null);
    mocks.findKeywordQueryByProjectAndNormalizedQuery.mockResolvedValue({
      id: 3,
      query: "seo tool",
    });
    mocks.findByProjectIds.mockResolvedValue(
      OWN_PROPERTY_IDS.map((id) => ({ id, projectId: PROJECT_ID })),
    );
    mocks.queryDetailTrendRows.mockResolvedValue([]);
    mocks.listByProject.mockResolvedValue([]);
    mocks.listRulesByGroupIds.mockResolvedValue([]);
  });

  it("resolves the property ids from this project and no other", async () => {
    await getTrackedKeywordDetail(PROJECT_ID, "example.com", "tk_1", FILTERS);

    expect(mocks.findByProjectIds).toHaveBeenCalledWith([PROJECT_ID]);
  });

  it("passes only this project's property ids into every GSC overlay read", async () => {
    await getTrackedKeywordDetail(PROJECT_ID, "example.com", "tk_1", FILTERS);

    // Both windows — the recent one and the comparison one. If either lost
    // its scoping the overlay would silently mix in another tenant's data,
    // and the returned numbers would still look perfectly plausible.
    expect(mocks.queryDetailTrendRows).toHaveBeenCalledTimes(2);
    for (const call of mocks.queryDetailTrendRows.mock.calls) {
      expect(call[0]).toEqual(OWN_PROPERTY_IDS);
    }
  });

  it("does not read GSC at all when the project owns no properties", async () => {
    mocks.findByProjectIds.mockResolvedValue([]);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.com",
      "tk_1",
      FILTERS,
    );

    // An empty id list must short-circuit rather than reach the query: an
    // unscoped read there is precisely the leak.
    expect(mocks.queryDetailTrendRows).not.toHaveBeenCalled();
    expect(detail?.gscClicks ?? null).toBeNull();
  });

  it("applies the property-id predicate in both of queryDetailTrendRows' branches", () => {
    // The repository half, scoped to the one function that owns it — the same
    // file has eighteen other `inArray(...projectGscPropertyId, propertyIds)`
    // calls, which is what made a file-wide assertion here worthless.
    const body = extractFnBody(
      read("../../../repositories/gsc-daily-query.repo.ts"),
      "export async function queryDetailTrendRows",
    );

    // country === "all" reads gsc_daily_query; anything else reads
    // gsc_daily_query_country. Both are reachable and both must be scoped.
    expect(body).toContain(
      "inArray(gscDailyQuery.projectGscPropertyId, propertyIds)",
    );
    expect(body).toContain(
      "inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds)",
    );
    expect(body).toContain("if (propertyIds.length === 0) return [];");
  });
});

describe("getTrackedKeywordDetail — group resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByProjectAndCuid.mockResolvedValue({
      id: 1,
      cuid: "tk_1",
      serpKeywordId: 7,
      fetchFrequency: "daily",
      groupId: 55,
      normalizedKeyword: "seo tool",
    });
    mocks.findById.mockResolvedValue({
      id: 7,
      normalizedKeyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop" as const,
      keyword: "seo tool",
    });
    mocks.findLatestBySerpKeywordId.mockResolvedValue(undefined);
    mocks.listBySerpKeywordIdInRange.mockResolvedValue([]);
    mocks.findVolumeByUnit.mockResolvedValue(null);
    mocks.findKeywordQueryByProjectAndNormalizedQuery.mockResolvedValue(null);
    mocks.findByProjectIds.mockResolvedValue([]);
    mocks.queryDetailTrendRows.mockResolvedValue([]);
  });

  it("resolves the keyword's group the same way the listing does", async () => {
    mocks.listByProject.mockResolvedValue([
      {
        id: 55,
        cuid: "grp_shoes",
        name: "Schuhe",
        createdAt: new Date("2026-01-01"),
      },
    ]);
    mocks.listRulesByGroupIds.mockResolvedValue([]);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.com",
      "tk_1",
      FILTERS,
    );

    expect(detail?.groupId).toBe("grp_shoes");
    expect(detail?.groupName).toBe("Schuhe");
    expect(detail?.groupIsManual).toBe(true);
  });

  it("reports groupId: null, groupName: null, groupIsManual: false for an ungrouped keyword", async () => {
    mocks.findByProjectAndCuid.mockResolvedValue({
      id: 1,
      cuid: "tk_1",
      serpKeywordId: 7,
      fetchFrequency: "daily",
      groupId: null,
      normalizedKeyword: "seo tool",
    });
    mocks.listByProject.mockResolvedValue([]);
    mocks.listRulesByGroupIds.mockResolvedValue([]);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.com",
      "tk_1",
      FILTERS,
    );

    expect(detail?.groupId).toBeNull();
    expect(detail?.groupName).toBeNull();
    expect(detail?.groupIsManual).toBe(false);
  });

  it("reports groupIsManual: false when the pinned group no longer exists", async () => {
    // Manual pin priority means resolveTrackedKeywordGroup returns null when the
    // pinned group was deleted (groups list won't contain id 55) — groupIsManual
    // must follow resolvedGroup, not just the raw groupId, mirroring list.ts.
    mocks.listByProject.mockResolvedValue([]);
    mocks.listRulesByGroupIds.mockResolvedValue([]);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.com",
      "tk_1",
      FILTERS,
    );

    expect(detail?.groupId).toBeNull();
    expect(detail?.groupIsManual).toBe(false);
  });

  it("resolves a rule-matched (not pinned) group with groupIsManual: false", async () => {
    // tracked.groupId stays null — no manual pin — so resolveTrackedKeywordGroup
    // must fall through to its rule-matching loop (group-resolve.ts:68-71) to find
    // this group at all. A rule that fails to match would leave resolvedGroup
    // null and groupId would assert null too, so asserting groupId is non-null
    // here rules out "matched by accident/didn't match" as a false pass.
    mocks.findByProjectAndCuid.mockResolvedValue({
      id: 1,
      cuid: "tk_1",
      serpKeywordId: 7,
      fetchFrequency: "daily",
      groupId: null,
      normalizedKeyword: "seo tool",
    });
    mocks.listByProject.mockResolvedValue([
      {
        id: 77,
        cuid: "grp_rule",
        name: "Tools",
        createdAt: new Date("2026-01-01"),
      },
    ]);
    mocks.listRulesByGroupIds.mockResolvedValue([
      { groupId: 77, mode: "contains", term: "tool", normalizedTerm: "tool" },
    ]);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.com",
      "tk_1",
      FILTERS,
    );

    expect(detail?.groupId).not.toBeNull();
    expect(detail?.groupId).toBe("grp_rule");
    expect(detail?.groupName).toBe("Tools");
    expect(detail?.groupIsManual).toBe(false);
  });
});

describe("getTrackedKeywordDetail — found rate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByProjectAndCuid.mockResolvedValue({
      id: 1,
      cuid: "tk_1",
      serpKeywordId: 7,
      fetchFrequency: "daily",
      groupId: null,
      normalizedKeyword: "seo tool",
    });
    mocks.findById.mockResolvedValue({
      id: 7,
      normalizedKeyword: "seo tool",
      locationCode: 2276,
      languageCode: "de",
      device: "desktop" as const,
      keyword: "seo tool",
    });
    mocks.findLatestBySerpKeywordId.mockResolvedValue(undefined);
    mocks.findVolumeByUnit.mockResolvedValue(null);
    mocks.findKeywordQueryByProjectAndNormalizedQuery.mockResolvedValue(null);
    mocks.listByProject.mockResolvedValue([]);
    mocks.listRulesByGroupIds.mockResolvedValue([]);
  });

  it("takes measuredDays and foundDays from the selected window, not the comparison one", async () => {
    const hit = [
      {
        type: "organic",
        rank: 4,
        domain: "example.com",
        url: "https://example.com/",
        title: "Example",
      },
    ];
    // First call is the selected window (1 find on 3 days), second the
    // comparison window (2 finds on 2 days).
    mocks.listBySerpKeywordIdInRange
      .mockResolvedValueOnce([
        { date: "2026-06-01", items: [] },
        { date: "2026-06-02", items: hit },
        { date: "2026-06-03", items: [] },
      ])
      .mockResolvedValueOnce([
        { date: "2026-05-01", items: hit },
        { date: "2026-05-02", items: hit },
      ]);

    const detail = await getTrackedKeywordDetail(
      PROJECT_ID,
      "example.com",
      "tk_1",
      FILTERS,
    );

    expect(mocks.listBySerpKeywordIdInRange).toHaveBeenNthCalledWith(
      1,
      7,
      FILTERS.startDate,
      FILTERS.endDate,
      PROJECT_ID,
    );
    expect(detail?.measuredDays).toBe(3);
    expect(detail?.foundDays).toBe(1);
  });
});
