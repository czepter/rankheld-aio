import { describe, expect, it } from "vitest";

import { serializeCsv, type ExportTable } from "../utils/table-export";
import {
  bingCrawlIssuesTable,
  bingLinkCountsTable,
  bingPagesTable,
  bingQueriesTable,
} from "./bing";

const csv = <Row>(table: ExportTable<Row>, rows: Row[]) =>
  serializeCsv(table.columns, rows, (key) => key)
    .slice(1)
    .split("\r\n");

describe("Bing exports", () => {
  it("writes both positions and keeps a missing one empty", () => {
    const rows = csv(bingQueriesTable, [
      {
        query: "wasser",
        clicks: 3,
        impressions: 40,
        ctr: 7.5,
        position: 4.25,
        clickPosition: null,
        change: null,
        firstSeenDate: "2026-09-05",
        lastSeenDate: "2026-12-05",
      },
    ]);

    expect(rows[0]).toBe(
      "exports.columns.query,exports.columns.clicks,exports.columns.impressions,exports.columns.ctr,exports.columns.position,exports.columns.clickPosition,exports.columns.change,exports.columns.firstSeen,exports.columns.lastSeen",
    );
    expect(rows[1]).toBe("wasser,3,40,7.5,4.25,,,2026-09-05,2026-12-05");
  });

  it("guards text that a spreadsheet would run as a formula", () => {
    const rows = csv(bingQueriesTable, [
      {
        query: "=1+1",
        clicks: 0,
        impressions: 0,
        ctr: 0,
        position: null,
        clickPosition: null,
        change: null,
        firstSeenDate: null,
        lastSeenDate: null,
      },
    ]);
    expect(rows[1]?.startsWith("'=1+1")).toBe(true);
  });

  it("writes pages, issues and link counts", () => {
    expect(
      csv(bingPagesTable, [
        {
          url: "https://example.com/a",
          clicks: 1,
          impressions: 2,
          ctr: 50,
          position: 3,
          clickPosition: 2,
          change: 0.5,
        },
      ])[1],
    ).toBe("https://example.com/a,1,2,50,3,2,0.5");
    expect(
      csv(bingCrawlIssuesTable, [
        {
          url: "https://example.com/x",
          httpCode: 404,
          issues: "4xx",
          inLinks: 2,
        },
      ])[1],
    ).toBe("https://example.com/x,404,4xx,2");
    expect(
      csv(bingLinkCountsTable, [
        { url: "https://example.com/y", linkCount: 9 },
      ])[1],
    ).toBe("https://example.com/y,9");
  });
});
