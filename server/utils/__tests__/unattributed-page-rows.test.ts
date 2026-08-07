import { describe, expect, it } from "vitest";

import {
  aggregateProjectPages,
  summarizeUnattributedProjectPageRows,
  type DailyProjectPageRow,
  type ProjectPageIdentity,
} from "../project-pages";

/**
 * Spec 6.3 finding 2.
 *
 * `aggregateProjectPages` drops every GSC row it cannot attribute to a `pages`
 * identity, with a bare `continue`. The clicks do not move to an "other"
 * bucket — they leave the response, so the pages screen adds up to less than
 * the property's real traffic and nothing says why. A GSC backfill lands rows
 * for URLs discovery has not reached yet, so this is a routine state, not a
 * corrupt one.
 *
 * The counting is not the fragile part; keeping the counter and the drop in
 * agreement is. Both go through the same `matchProjectPageIdentity`, and the
 * first test below is what holds that: it asserts the two partitions of the
 * SAME input add back up to it, so a counter that judged attribution even
 * slightly differently would fail rather than quietly report the wrong number.
 */

const IDENTITIES: ProjectPageIdentity[] = [
  { id: 1, cuid: "page-alpha", url: "https://example.com/alpha" },
  { id: 2, cuid: "page-beta", url: "https://example.com/beta" },
];

function row(overrides: Partial<DailyProjectPageRow>): DailyProjectPageRow {
  return {
    pageUrl: "https://example.com/alpha",
    clicks: 0,
    impressions: 0,
    position: null,
    ...overrides,
  };
}

describe("summarizeUnattributedProjectPageRows", () => {
  it("accounts for every click — what is aggregated plus what is unattributed equals the input", () => {
    const rows = [
      row({
        pageUrl: "https://example.com/alpha",
        clicks: 10,
        impressions: 100,
      }),
      row({ pageUrl: "https://example.com/beta", clicks: 5, impressions: 50 }),
      // Matched by id, NOT by URL — included here on purpose, so a counter
      // that only checked the URL would break the conservation identity below
      // rather than merely disagreeing on a case nobody tests.
      row({
        pageId: 1,
        pageUrl: "https://example.com/alpha?utm_source=x",
        clicks: 8,
        impressions: 80,
      }),
      row({
        pageUrl: "https://example.com/orphan",
        clicks: 42,
        impressions: 420,
      }),
      row({
        pageUrl: "https://other-property.example/x",
        clicks: 3,
        impressions: 9,
      }),
    ];

    const aggregated = aggregateProjectPages(rows, IDENTITIES);
    const unattributed = summarizeUnattributedProjectPageRows(rows, IDENTITIES);

    const shownClicks = aggregated.reduce((sum, page) => sum + page.clicks, 0);
    const inputClicks = rows.reduce((sum, r) => sum + r.clicks, 0);

    expect(shownClicks).toBe(23);
    expect(unattributed).toEqual({ rows: 2, clicks: 45, impressions: 429 });
    expect(shownClicks + unattributed.clicks).toBe(inputClicks);
  });

  it("reports nothing when every row matches a page", () => {
    const rows = [
      row({
        pageUrl: "https://example.com/alpha",
        clicks: 10,
        impressions: 100,
      }),
      row({ pageUrl: "https://example.com/beta", clicks: 5, impressions: 50 }),
    ];

    expect(summarizeUnattributedProjectPageRows(rows, IDENTITIES)).toEqual({
      rows: 0,
      clicks: 0,
      impressions: 0,
    });
  });

  it("counts a row matched by pageId even when its URL is not in the identity list", () => {
    // gsc_daily_page.page_id is the stronger signal — a page whose URL was
    // later normalized still has the id. Counting such a row as unattributed
    // would over-report, and the aggregator does attribute it.
    const rows = [
      row({
        pageId: 1,
        pageUrl: "https://example.com/alpha?utm_source=x",
        clicks: 7,
        impressions: 70,
      }),
    ];

    expect(summarizeUnattributedProjectPageRows(rows, IDENTITIES).rows).toBe(0);
    expect(aggregateProjectPages(rows, IDENTITIES)[0]?.clicks).toBe(7);
  });

  it("counts a row whose pageId is unknown and whose URL is unknown too", () => {
    // A page_id pointing at a row that is not in this response's identity set
    // falls back to the URL, and when that misses as well the row is dropped.
    const rows = [
      row({
        pageId: 99,
        pageUrl: "https://example.com/gone",
        clicks: 4,
        impressions: 40,
      }),
    ];

    expect(summarizeUnattributedProjectPageRows(rows, IDENTITIES)).toEqual({
      rows: 1,
      clicks: 4,
      impressions: 40,
    });
    expect(aggregateProjectPages(rows, IDENTITIES)).toEqual([]);
  });

  it("counts rows, not clicks, so a silent-but-harmless case is still visible", () => {
    // Many unattributed rows carrying zero clicks is discovery lagging behind
    // GSC; few rows carrying many clicks is real traffic going unreported.
    // Reporting only clicks would make the first invisible.
    const rows = [
      row({ pageUrl: "https://example.com/orphan-1" }),
      row({ pageUrl: "https://example.com/orphan-2" }),
      row({ pageUrl: "https://example.com/orphan-3" }),
    ];

    expect(summarizeUnattributedProjectPageRows(rows, IDENTITIES)).toEqual({
      rows: 3,
      clicks: 0,
      impressions: 0,
    });
  });

  it("does not count a row that resolves through a canonical equivalent", () => {
    // http/https and trailing-slash variants collapse onto one canonical page.
    // The aggregator attributes them, so the counter must not claim they were
    // dropped — this is the case a naive `identityByUrl.has(row.pageUrl)`
    // counter would get wrong while looking correct.
    const identities: ProjectPageIdentity[] = [
      { id: 1, cuid: "page-home", url: "https://example.com/home" },
    ];
    // Deliberately a URL that is in NO identity: it reaches the page only
    // through the canonical key (host + path, scheme and trailing slash
    // normalized away). A `byUrl.has(row.pageUrl)` counter reports this as
    // dropped while the aggregator counts it — the two would disagree about
    // the same row.
    const rows = [
      row({ pageUrl: "http://example.com/home/", clicks: 6, impressions: 60 }),
    ];

    expect(summarizeUnattributedProjectPageRows(rows, identities).rows).toBe(0);
    expect(aggregateProjectPages(rows, identities)).toHaveLength(1);
  });
});
