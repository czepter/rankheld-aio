import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn() },
}));

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

type QueryBuilder = {
  from: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  then: Promise<unknown>["then"];
  catch: Promise<unknown>["catch"];
  finally: Promise<unknown>["finally"];
};

function queryBuilderFor(result: unknown): QueryBuilder {
  const promise = Promise.resolve(result);
  const builder = {
    from: vi.fn(() => builder),
    where: vi.fn(() => builder),
    orderBy: vi.fn(() => builder),
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return builder;
}

function setSelectResults(results: unknown[]) {
  const queue = [...results];
  mocks.db.select.mockImplementation(() => queryBuilderFor(queue.shift()));
}

const brandGroup = {
  id: 10,
  cuid: "grp_brand",
  name: "Brand",
  createdAt: new Date("2026-01-01"),
};

const genericGroup = {
  id: 20,
  cuid: "grp_generic",
  name: "Generic",
  createdAt: new Date("2026-01-02"),
};

const genericRule = {
  groupId: genericGroup.id,
  mode: "contains",
  term: "seo",
  normalizedTerm: "seo",
};

// Tracked rows: one manually pinned to Brand, one rule-matched into Generic
// (normalizedKeyword contains "seo", no manual groupId), one unmatched.
const trackedManual = {
  id: 1,
  cuid: "kw_manual",
  projectId: 1,
  serpKeywordId: 100,
  keyword: "Acme Rank Tracker",
  normalizedKeyword: "acme rank tracker",
  source: "manual",
  targetPageId: null,
  targetPageUrl: null,
  groupId: brandGroup.id,
  active: true,
  createdAt: new Date("2026-07-01"),
  updatedAt: new Date("2026-07-01"),
};

const trackedRuleMatched = {
  id: 2,
  cuid: "kw_rule",
  projectId: 1,
  serpKeywordId: 100,
  keyword: "best seo tool",
  normalizedKeyword: "best seo tool",
  source: "manual",
  targetPageId: null,
  targetPageUrl: null,
  groupId: null,
  active: true,
  createdAt: new Date("2026-07-02"),
  updatedAt: new Date("2026-07-02"),
};

const trackedUnmatched = {
  id: 3,
  cuid: "kw_none",
  projectId: 1,
  serpKeywordId: 100,
  keyword: "unrelated phrase",
  normalizedKeyword: "unrelated phrase",
  source: "manual",
  targetPageId: null,
  targetPageUrl: null,
  groupId: null,
  active: true,
  createdAt: new Date("2026-07-03"),
  updatedAt: new Date("2026-07-03"),
};

describe("listTrackedKeywordDtos group resolution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves manual pin, rule match, and no-match onto TrackedKeywordDto.groupId/groupName/groupIsManual", async () => {
    setSelectResults([
      [trackedManual, trackedRuleMatched, trackedUnmatched], // tracked
      [brandGroup, genericGroup], // groups
      [genericRule], // rules (only the generic group has one)
      [], // serpKeywords units
      [], // serpRankings
      [], // keywordSearchVolume
    ]);

    const { listTrackedKeywordDtos } = await import("../serp-keywords");
    const dtos = await listTrackedKeywordDtos(1, "acme.de");

    const manual = dtos.find((d) => d.id === "kw_manual");
    expect(manual?.groupId).toBe("grp_brand");
    expect(manual?.groupName).toBe("Brand");
    expect(manual?.groupIsManual).toBe(true);

    const ruleMatched = dtos.find((d) => d.id === "kw_rule");
    expect(ruleMatched?.groupId).toBe("grp_generic");
    expect(ruleMatched?.groupName).toBe("Generic");
    expect(ruleMatched?.groupIsManual).toBe(false);

    const unmatched = dtos.find((d) => d.id === "kw_none");
    expect(unmatched?.groupId).toBeNull();
    expect(unmatched?.groupName).toBeNull();
    expect(unmatched?.groupIsManual).toBe(false);
  });
});
