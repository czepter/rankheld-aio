import { afterEach, describe, expect, it, vi } from "vitest";

import {
  cleanupPages,
  mountPage,
  refusal,
  type Call,
} from "../test/domain-page";
import { click, findAll, textOf } from "../test/mount";
import type {
  DomainKeywordRow,
  DomainKeywordsResult,
  DomainOverviewResult,
  DomainPageRow,
  DomainPagesResult,
} from "~~/shared/types/domain-research";

const TARGET = {
  host: "rival.example",
  path: "",
  scope: "subdomains" as const,
  display: "rival.example",
};

const MARKET = {
  locationCode: 2276,
  locationName: "Germany",
  languageCode: "de",
  nationalLocationCode: 2276,
  nationalLocationName: "Germany",
  isLocal: false,
  coverage: "full" as const,
};

const OVERVIEW: DomainOverviewResult = {
  target: TARGET,
  market: MARKET,
  totalsScope: "subdomains",
  estimatedTraffic: 4200,
  organicKeywords: 120,
  hasData: true,
  isOwnDomain: false,
  isCompetitor: false,
  costUsd: 0.01,
  amountsVisible: true,
  cached: false,
  fetchedAt: "2026-12-10T10:00:00Z",
  stale: false,
  searchCuid: "s1",
};

const kw = (
  keyword: string,
  extra: Partial<DomainKeywordRow> = {},
): DomainKeywordRow => ({
  keyword,
  rank: 10,
  volume: 100,
  estimatedTraffic: 50,
  cpc: 1.2,
  rankingUrl: `https://rival.example/${keyword}`,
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

const kwResult = (
  rows: DomainKeywordRow[],
  extra: Partial<DomainKeywordsResult> = {},
): DomainKeywordsResult => ({
  target: TARGET,
  market: MARKET,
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

const pgResult = (
  rows: DomainPageRow[],
  extra: Partial<DomainPagesResult> = {},
): DomainPagesResult => ({
  target: TARGET,
  market: MARKET,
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

const PAID_ESTIMATE = {
  expectedUsd: 0.02,
  maxUsd: 0.02,
  units: 1,
  cached: false,
  assumptions: [],
};

/** Returns the order in which `labels` first appear inside the desktop table. */
function rowOrder(
  root: Parameters<typeof findAll>[0],
  tableAttr: string,
  labels: string[],
) {
  const [table] = findAll(root, (n) => n.props[tableAttr] !== undefined);
  const text = table ? textOf(table) : "";
  return [...labels].sort((a, b) => text.indexOf(a) - text.indexOf(b));
}

function fullKeywordPage(prefix: string, count = 50, offset = 0) {
  return Array.from({ length: count }, (_, i) =>
    kw(`${prefix}-${String(i).padStart(2, "0")}`, {
      estimatedTraffic: 1000 - (offset + i),
      volume: 100 + i,
      rank: 20 + i,
    }),
  );
}

function fullPageRows(prefix: string, count = 50, offset = 0) {
  return Array.from({ length: count }, (_, i) =>
    pg(`https://rival.example/${prefix}-${String(i).padStart(2, "0")}`, {
      estimatedTraffic: 1000 - (offset + i),
      keywordCount: 10 + i,
    }),
  );
}

async function mountOpened(
  handlers: (call: Call) => unknown,
  options: {
    query?: Record<string, string>;
    locale?: "de" | "en";
  } = {},
) {
  const page = await mountPage(
    "domain",
    (call) => {
      const answered = handlers(call);
      if (answered !== undefined) return answered;
      if (
        call.url.endsWith("/domain/reopen") &&
        call.body?.kind === "overview"
      ) {
        return OVERVIEW;
      }
      if (call.url.endsWith("/domain/estimate")) {
        return PAID_ESTIMATE;
      }
      return undefined;
    },
    { target: "rival.example", size: "50", ...options.query },
    { locale: options.locale ?? "de" },
  );
  const posts = (suffix: string) =>
    page.calls.filter((c) => c.method === "POST" && c.url.endsWith(suffix));
  return { ...page, posts };
}

afterEach(cleanupPages);

describe("Domain research client-side sorting (RANKH-171)", () => {
  it("reorders loaded keywords immediately in the browser with no estimate or provider calls, nulls last in both directions", async () => {
    const rows = [
      kw("alpha", { estimatedTraffic: 300, volume: 100, rank: 8, cpc: 1.0 }),
      kw("missing", {
        estimatedTraffic: 200,
        volume: null,
        rank: null,
        cpc: null,
      }),
      kw("gamma", { estimatedTraffic: 100, volume: 900, rank: 2, cpc: 5.5 }),
    ];
    const page = await mountOpened((call) => {
      if (
        call.url.endsWith("/domain/reopen") &&
        call.body?.kind === "keywords"
      ) {
        return kwResult(rows, { total: 3 });
      }
    });

    const estimatesBefore = page.posts("/domain/estimate").length;
    const fetchesBefore = page.posts("/domain/keywords").length;

    // Initial order: traffic desc
    expect(
      rowOrder(page.root, "data-domain-keywords", [
        "alpha",
        "missing",
        "gamma",
      ]),
    ).toEqual(["alpha", "missing", "gamma"]);

    // Click Volume -> desc, nulls last
    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "volume")!,
    );
    expect(
      rowOrder(page.root, "data-domain-keywords", [
        "alpha",
        "missing",
        "gamma",
      ]),
    ).toEqual(["gamma", "alpha", "missing"]);

    // Click Volume again -> asc, nulls STILL last
    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "volume")!,
    );
    expect(
      rowOrder(page.root, "data-domain-keywords", [
        "alpha",
        "missing",
        "gamma",
      ]),
    ).toEqual(["alpha", "gamma", "missing"]);

    // Click Rank -> asc first, nulls last
    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "rank")!,
    );
    expect(
      rowOrder(page.root, "data-domain-keywords", [
        "alpha",
        "missing",
        "gamma",
      ]),
    ).toEqual(["gamma", "alpha", "missing"]);

    // No estimate and no provider call happened
    expect(page.posts("/domain/estimate")).toHaveLength(estimatesBefore);
    expect(page.posts("/domain/keywords")).toHaveLength(fetchesBefore);
    // All rows loaded -> no partial notice and no load-top button
    expect(page.byAttribute("data-partial-notice")).toHaveLength(0);
    expect(page.byAttribute("data-load-top-for-sort")).toHaveLength(0);
    expect(page.byAttribute("data-load-more")).toHaveLength(0);
  });

  it("reorders loaded pages immediately in the browser with no estimate or provider calls, nulls last in both directions", async () => {
    const rows = [
      pg("https://rival.example/first", {
        estimatedTraffic: 500,
        keywordCount: 12,
      }),
      pg("https://rival.example/empty", {
        estimatedTraffic: 200,
        keywordCount: null,
      }),
      pg("https://rival.example/rich", {
        estimatedTraffic: 50,
        keywordCount: 80,
      }),
    ];
    const page = await mountOpened(
      (call) => {
        if (
          call.url.endsWith("/domain/reopen") &&
          call.body?.kind === "pages"
        ) {
          return pgResult(rows, { total: 3 });
        }
      },
      { query: { tab: "pages" } },
    );

    const estimatesBefore = page.posts("/domain/estimate").length;
    const fetchesBefore = page.posts("/domain/pages").length;

    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "keywordCount")!,
    );
    expect(
      rowOrder(page.root, "data-domain-pages", ["/first", "/empty", "/rich"]),
    ).toEqual(["/rich", "/first", "/empty"]);

    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "keywordCount")!,
    );
    expect(
      rowOrder(page.root, "data-domain-pages", ["/first", "/empty", "/rich"]),
    ).toEqual(["/first", "/rich", "/empty"]);

    expect(page.posts("/domain/estimate")).toHaveLength(estimatesBefore);
    expect(page.posts("/domain/pages")).toHaveLength(fetchesBefore);
  });

  it("shows partial notice in de and en, and offers cost-confirmed load-top with replacement warning, safe cancel, safe failure, and full replacement", async () => {
    let failNextFetch = false;
    const page1 = fullKeywordPage("old", 50);
    const topByVolumePage1 = fullKeywordPage("topvol", 50, 0).map((r, i) => ({
      ...r,
      volume: 50000 - i * 100,
    }));
    const topByVolumePage2 = fullKeywordPage("topvol2", 50, 50).map((r, i) => ({
      ...r,
      volume: 40000 - i * 100,
    }));

    const page = await mountOpened((call) => {
      if (
        call.url.endsWith("/domain/reopen") &&
        call.body?.kind === "keywords"
      ) {
        return kwResult(page1, { total: 120, page: 1, pageSize: 50 });
      }
      if (call.url.endsWith("/domain/keywords")) {
        if (failNextFetch) throw refusal(500, { code: "provider_failed" });
        if (call.body?.page === 1) {
          return kwResult(topByVolumePage1, {
            total: 120,
            page: 1,
            pageSize: 50,
          });
        }
        return kwResult(topByVolumePage2, {
          total: 120,
          page: 2,
          pageSize: 50,
        });
      }
    });

    // Partial notice shown in German; load-top hidden until sort differs
    expect(textOf(page.one("data-partial-notice"))).toBe(
      "Sortiert innerhalb der 50 geladenen von 120 Zeilen",
    );
    expect(page.byAttribute("data-load-top-for-sort")).toHaveLength(0);

    // Client-side sort by Volume -> instant, free, button appears
    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "volume")!,
    );
    expect(page.posts("/domain/keywords")).toHaveLength(0);
    expect(textOf(page.one("data-load-top-for-sort"))).toBe(
      "Top 50 nach Volumen ↓ aus allen laden",
    );

    // Click dedicated button -> confirm bar mentions BOTH cost AND replacing loaded rows
    await page.press(page.one("data-load-top-for-sort"));
    expect(page.text()).toContain("Top 50 nach Volumen ↓ aus allen laden");
    expect(page.text()).toContain(
      "Startet eine neue Liste in dieser Sortierung und ersetzt die aktuell 50 geladenen Zeilen.",
    );
    expect(page.text()).toContain("Für 0,02 $ laden");

    // Cancel -> nothing fetched, loaded rows stay intact
    await page.press(page.one("data-paid-cancel"));
    expect(page.posts("/domain/keywords")).toHaveLength(0);
    expect(page.text()).toContain("old-49");
    expect(page.text()).not.toContain("topvol-00");

    // Open again, confirm, and simulate failure -> previously loaded rows stay intact!
    failNextFetch = true;
    await page.press(page.one("data-load-top-for-sort"));
    await page.press(page.one("data-paid-confirm-button"));
    expect(page.posts("/domain/keywords")).toHaveLength(1);
    expect(page.text()).toContain("old-49");
    expect(page.byAttribute("data-paid-retry")).toHaveLength(1);

    // Retry and succeed -> replaces loaded rows & updates server loadedSort
    failNextFetch = false;
    await page.press(page.one("data-paid-retry"));
    await page.press(page.one("data-paid-confirm-button"));
    expect(page.posts("/domain/keywords")[1]!.body).toMatchObject({
      sort: { key: "volume", dir: "desc" },
      page: 1,
      pageSize: 50,
    });
    expect(page.text()).toContain("topvol-00");
    expect(page.text()).not.toContain("old-49");
    // Now loadedSort matches displaySort -> load-top button hides
    expect(page.byAttribute("data-load-top-for-sort")).toHaveLength(0);

    // Subsequent Load more follows the NEW server sort (volume desc), page 2
    await page.press(page.one("data-load-more"));
    expect(page.text()).toContain("Weitere 50 Zeilen laden");
    await page.press(page.one("data-paid-confirm-button"));
    expect(page.posts("/domain/keywords")[2]!.body).toMatchObject({
      sort: { key: "volume", dir: "desc" },
      page: 2,
      pageSize: 50,
    });
    expect(textOf(page.one("data-partial-notice"))).toBe(
      "Sortiert innerhalb der 100 geladenen von 120 Zeilen",
    );
  });

  it("supports load-top confirmation and partial notice in English and on the Pages tab", async () => {
    const page1 = fullPageRows("old", 50);
    const topByKw = fullPageRows("topkw", 50).map((r, i) => ({
      ...r,
      keywordCount: 900 - i,
    }));

    const page = await mountOpened(
      (call) => {
        if (
          call.url.endsWith("/domain/reopen") &&
          call.body?.kind === "pages"
        ) {
          return pgResult(page1, { total: 120, page: 1, pageSize: 50 });
        }
        if (call.url.endsWith("/domain/pages")) {
          return pgResult(topByKw, { total: 120, page: 1, pageSize: 50 });
        }
      },
      { query: { tab: "pages" }, locale: "en" },
    );

    expect(textOf(page.one("data-partial-notice"))).toBe(
      "Sorted within the 50 loaded of 120 rows",
    );

    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "keywordCount")!,
    );
    expect(textOf(page.one("data-load-top-for-sort"))).toBe(
      "Load top 50 by Keywords ↓ from all",
    );

    await page.press(page.one("data-load-top-for-sort"));
    expect(page.text()).toContain(
      "Starts a new list in this sort order and replaces the 50 currently loaded rows.",
    );
    expect(page.text()).toContain("$0.02");

    await page.press(page.one("data-paid-confirm-button"));
    expect(page.posts("/domain/pages")[0]!.body).toMatchObject({
      sort: { key: "keywordCount", dir: "desc" },
      page: 1,
      pageSize: 50,
    });
    expect(page.text()).toContain("/topkw-00");
    expect(page.text()).not.toContain("/old-00");
  });

  it("loads more in the server loadedSort after client re-sort, deduplicates, sorts across all loaded pages, paginates locally for free, and exports free in current order", async () => {
    const page1 = [
      kw("alpha", { estimatedTraffic: 900, volume: 10 }),
      kw("missing-vol", { estimatedTraffic: 850, volume: null }),
      ...fullKeywordPage("p1", 48, 2),
    ];
    const page2 = [
      // Duplicate of alpha from page 1 because provider data shifted
      kw("alpha", { estimatedTraffic: 900, volume: 10 }),
      kw("mega-vol", { estimatedTraffic: 10, volume: 99999 }),
      ...fullKeywordPage("p2", 48, 52),
    ];

    const page = await mountOpened((call) => {
      if (
        call.url.endsWith("/domain/reopen") &&
        call.body?.kind === "keywords"
      ) {
        return kwResult(page1, { total: 120, page: 1, pageSize: 50 });
      }
      if (call.url.endsWith("/domain/keywords")) {
        return kwResult(page2, { total: 120, page: 2, pageSize: 50 });
      }
    });

    // Re-sort client-side by volume desc (free)
    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "volume")!,
    );
    expect(page.posts("/domain/keywords")).toHaveLength(0);

    // Load more -> uses server loadedSort (traffic desc), page 2
    await page.press(page.one("data-load-more"));
    await page.press(page.one("data-paid-confirm-button"));
    expect(page.posts("/domain/keywords")[0]!.body).toMatchObject({
      sort: { key: "traffic", dir: "desc" },
      page: 2,
      pageSize: 50,
    });

    // 50 + 50 minus 1 duplicate = 99 unique loaded rows
    expect(textOf(page.one("data-partial-notice"))).toBe(
      "Sortiert innerhalb der 99 geladenen von 120 Zeilen",
    );
    // mega-vol from page 2 is now FIRST on display page 1 because displaySort is volume desc
    const [desktopTable] = page.byAttribute("data-domain-keywords");
    expect(textOf(desktopTable!)).toContain("mega-vol");
    // missing-vol has null volume -> last of the 99 rows -> on display page 2, NOT page 1
    expect(textOf(desktopTable!)).not.toContain("missing-vol");

    // Client-side pagination to page 2 -> FREE (0 calls)
    const callsBeforePaging = page.calls.length;
    click(page.one("data-domain-footer"), "2");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.calls).toHaveLength(callsBeforePaging);
    const [desktopTablePage2] = page.byAttribute("data-domain-keywords");
    expect(textOf(desktopTablePage2!)).toContain("missing-vol");
    // alpha appears in exactly 1 row across all 99 rows (not duplicated)
    const alphaRows = findAll(
      desktopTablePage2!,
      (n) => n.tag === "tr" && textOf(n).includes("alpha"),
    );
    expect(alphaRows).toHaveLength(1);

    // Client-side page size change -> FREE (0 calls)
    await page.type(page.one("data-page-size"), "100");
    expect(page.calls).toHaveLength(callsBeforePaging);
    const [desktopTable100] = page.byAttribute("data-domain-keywords");
    expect(textOf(desktopTable100!)).toContain("mega-vol");
    expect(textOf(desktopTable100!)).toContain("missing-vol");

    // Free export of loaded rows in current order (volume desc) & deduplicated
    let downloadedBlob: Blob | null = null;
    vi.stubGlobal("document", {
      activeElement: null,
      createElement: () => ({ click: () => {} }),
    });
    URL.createObjectURL = (blob: Blob | MediaSource) => {
      downloadedBlob = blob as Blob;
      return "blob:export";
    };
    URL.revokeObjectURL = () => {};

    const callsBeforeExport = page.calls.length;
    await page.press(page.one("data-export-csv"));
    expect(page.calls).toHaveLength(callsBeforeExport);
    expect(downloadedBlob).not.toBeNull();

    const csv = await downloadedBlob!.text();
    const lines = csv
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    // 1 header + 99 unique rows
    expect(lines).toHaveLength(100);
    // First data row is mega-vol (highest volume), last data row is missing-vol (null volume)
    expect(lines[1]).toContain("mega-vol");
    expect(lines[99]).toContain("missing-vol");
    expect(lines.filter((line) => line.startsWith("alpha,"))).toHaveLength(1);
  });

  it("preserves the chosen display sort across a filter change and fetches in that sort", async () => {
    const page1 = [
      kw("alpha", { estimatedTraffic: 300, rank: 8 }),
      kw("beta", { estimatedTraffic: 100, rank: 2 }),
    ];
    const filtered = [kw("beta", { estimatedTraffic: 100, rank: 2 })];

    const page = await mountOpened((call) => {
      if (
        call.url.endsWith("/domain/reopen") &&
        call.body?.kind === "keywords"
      ) {
        return kwResult(page1, { total: 2 });
      }
      if (call.url.endsWith("/domain/keywords")) {
        return kwResult(filtered, { total: 1 });
      }
    });

    // Sort client-side by rank asc
    await page.press(
      page
        .byAttribute("data-sort")
        .find((n) => n.props["data-sort"] === "rank")!,
    );
    expect(page.posts("/domain/keywords")).toHaveLength(0);

    // Apply filters (submit the filter form)
    const filterForm = findAll(page.root, (n) => n.tag === "form")[1]!;
    (filterForm.props.onSubmit as (event: object) => void)({
      preventDefault: () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await page.press(page.one("data-paid-confirm-button"));

    expect(page.posts("/domain/keywords")[0]!.body).toMatchObject({
      sort: { key: "rank", dir: "asc" },
      page: 1,
    });
    const rankHead = findAll(page.root, (n) => n.tag === "th").find((n) =>
      textOf(n).startsWith("Rang"),
    )!;
    expect(textOf(rankHead)).toBe("Rang ↑");
  });
});
