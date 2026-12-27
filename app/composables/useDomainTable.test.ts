import { describe, expect, it } from "vitest";

import { useDomainTable } from "./useDomainTable";
import {
  defaultView,
  type DomainSearch,
  type DomainView,
} from "~/utils/research-domain";
import type {
  DomainKeywordRow,
  DomainKeywordsResult,
  DomainPageRow,
  DomainPagesResult,
} from "~~/shared/types/domain-research";

const SEARCH: DomainSearch = {
  target: "example.com",
  scope: "subdomains",
  locationCode: 2276,
  languageCode: "de",
};

const kw = (
  keyword: string,
  extra: Partial<DomainKeywordRow> = {},
): DomainKeywordRow => ({
  keyword,
  rank: 10,
  volume: 100,
  estimatedTraffic: 50,
  cpc: 1,
  rankingUrl: `https://example.com/${keyword}`,
  difficulty: 30,
  tracked: false,
  saved: false,
  ...extra,
});

const pg = (
  url: string,
  extra: Partial<DomainPageRow> = {},
): DomainPageRow => ({
  url,
  estimatedTraffic: 50,
  keywordCount: 10,
  ...extra,
});

const kwAnswer = (
  rows: DomainKeywordRow[],
  extra: Partial<DomainKeywordsResult> = {},
): DomainKeywordsResult => ({
  target: {
    host: "example.com",
    path: "",
    scope: "subdomains",
    display: "example.com",
  },
  market: {
    locationCode: 2276,
    locationName: "Germany",
    languageCode: "de",
    nationalLocationCode: 2276,
    nationalLocationName: "Germany",
    isLocal: false,
    coverage: "full",
  },
  rows,
  total: 120,
  page: 1,
  pageSize: 50,
  costUsd: 0.02,
  amountsVisible: true,
  cached: false,
  fetchedAt: "2026-12-10T10:00:00Z",
  stale: false,
  searchCuid: "s1",
  ...extra,
});

const pgAnswer = (
  rows: DomainPageRow[],
  extra: Partial<DomainPagesResult> = {},
): DomainPagesResult => ({
  target: {
    host: "example.com",
    path: "",
    scope: "subdomains",
    display: "example.com",
  },
  market: {
    locationCode: 2276,
    locationName: "Germany",
    languageCode: "de",
    nationalLocationCode: 2276,
    nationalLocationName: "Germany",
    isLocal: false,
    coverage: "full",
  },
  rows,
  total: 80,
  page: 1,
  pageSize: 50,
  costUsd: 0.02,
  amountsVisible: true,
  cached: false,
  fetchedAt: "2026-12-10T10:00:00Z",
  stale: false,
  searchCuid: "s1",
  ...extra,
});

const fullKwPage = (prefix: string, count = 50, startVol = 100) =>
  Array.from({ length: count }, (_, i) =>
    kw(`${prefix}-${i}`, { volume: startVol + i, estimatedTraffic: 500 - i }),
  );

describe("useDomainTable", () => {
  it("separates loadedSort and displaySort, and enables load-top only when partial and differing", () => {
    const state = useDomainTable();
    const view: DomainView = defaultView("keywords", 50);

    state.applyAnswer(SEARCH, view, kwAnswer(fullKwPage("p1"), { total: 120 }));
    expect(state.partial).toBe(true);
    expect(state.canLoadMore).toBe(true);
    expect(state.moreSize).toBe(50);
    expect(state.sortDiffers).toBe(false);
    expect(state.canLoadTopForSort).toBe(false);

    state.resort({ key: "volume", dir: "desc" });
    expect(state.loadedSort).toEqual({ key: "traffic", dir: "desc" });
    expect(state.displaySort).toEqual({ key: "volume", dir: "desc" });
    expect(state.sortDiffers).toBe(true);
    expect(state.canLoadTopForSort).toBe(true);
    expect((state.visibleRows[0] as DomainKeywordRow).keyword).toBe("p1-49");

    // Replacing with a new server sort clears sortDiffers
    const nextView: DomainView = {
      ...view,
      sort: { key: "volume", dir: "desc" },
    };
    state.applyAnswer(
      SEARCH,
      nextView,
      kwAnswer(fullKwPage("top", 50, 5000), { total: 120 }),
      "replace",
    );
    expect(state.loadedSort).toEqual({ key: "volume", dir: "desc" });
    expect(state.displaySort).toEqual({ key: "volume", dir: "desc" });
    expect(state.sortDiffers).toBe(false);
    expect(state.canLoadTopForSort).toBe(false);
  });

  it("appends pages on loadMore, deduplicates repeats, sorts across all loaded pages, and paginates locally", () => {
    const state = useDomainTable();
    const view: DomainView = defaultView("keywords", 50);

    const page1 = fullKwPage("p1", 50, 100);
    state.applyAnswer(SEARCH, view, kwAnswer(page1, { page: 1, total: 120 }));
    state.resort({ key: "volume", dir: "desc" });

    // Page 2 repeats p1-0 and adds 49 new rows with higher volume
    const page2 = [kw("p1-0", { volume: 100 }), ...fullKwPage("p2", 49, 2000)];
    state.applyAnswer(
      SEARCH,
      { ...view, page: 2 },
      kwAnswer(page2, {
        page: 2,
        total: 120,
        fetchedAt: "2026-12-10T09:00:00Z",
        stale: true,
        costUsd: 0.03,
      }),
      "more",
    );

    expect(state.loadedPages).toEqual([1, 2]);
    expect(state.rows).toHaveLength(99);
    expect(state.displaySort).toEqual({ key: "volume", dir: "desc" });
    expect(state.loadedSort).toEqual({ key: "traffic", dir: "desc" });
    expect(state.displayPages).toBe(2);
    expect((state.visibleRows[0] as DomainKeywordRow).keyword).toBe("p2-48");

    // Local paging & page size
    state.setPage(2);
    expect(state.visibleRows).toHaveLength(49);
    expect((state.visibleRows[48] as DomainKeywordRow).keyword).toBe("p1-0");

    state.setPageSize(100);
    expect(state.displayPage).toBe(1);
    expect(state.displayPages).toBe(1);
    expect(state.visibleRows).toHaveLength(99);

    // Combined metadata
    expect(state.loadedMeta).toEqual({
      costUsd: 0.05,
      cached: false,
      stale: true,
      fetchedAt: "2026-12-10T09:00:00Z",
    });
  });

  it("hides partial and loadMore when all rows are loaded", () => {
    const state = useDomainTable();
    const view: DomainView = defaultView("pages", 50);

    state.applyAnswer(
      SEARCH,
      view,
      pgAnswer(
        [
          pg("https://example.com/a", { keywordCount: 5 }),
          pg("https://example.com/b", { keywordCount: 20 }),
        ],
        { total: 2 },
      ),
    );
    expect(state.partial).toBe(false);
    expect(state.canLoadMore).toBe(false);
    expect(state.moreSize).toBe(0);
    expect(state.canLoadTopForSort).toBe(false);

    state.resort({ key: "keywordCount", dir: "desc" });
    expect((state.visibleRows[0] as DomainPageRow).url).toBe(
      "https://example.com/b",
    );
    expect(state.canLoadTopForSort).toBe(false);
  });

  it("marks saved keywords across all loaded pages", () => {
    const state = useDomainTable();
    const view: DomainView = defaultView("keywords", 50);

    state.applyAnswer(
      SEARCH,
      view,
      kwAnswer(fullKwPage("p1", 50), { page: 1, total: 120 }),
    );
    state.applyAnswer(
      SEARCH,
      { ...view, page: 2 },
      kwAnswer(fullKwPage("p2", 50), { page: 2, total: 120 }),
      "more",
    );

    state.markKeywordsSaved(["p1-0", "p2-1"]);
    const saved = (state.rows as DomainKeywordRow[])
      .filter((r) => r.saved)
      .map((r) => r.keyword);
    expect(saved).toEqual(["p1-0", "p2-1"]);
  });
});
