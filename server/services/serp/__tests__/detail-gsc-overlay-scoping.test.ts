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
}));

vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  findByProjectAndCuid: mocks.findByProjectAndCuid,
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findById: mocks.findById,
  findVolumeByUnit: mocks.findVolumeByUnit,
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
const FILTERS = { startDate: "2026-06-01", endDate: "2026-06-30", compare: "previous" as const };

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
