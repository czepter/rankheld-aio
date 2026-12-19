import { describe, expect, it } from "vitest";

import { serializeCsv, type ExportTable } from "../utils/table-export";
import { bingCrawlIssuesTable, bingLinkCountsTable } from "./bing";

const csv = <Row>(table: ExportTable<Row>, rows: Row[]) =>
  serializeCsv(table.columns, rows, (key) => key)
    .slice(1)
    .split("\r\n");

describe("Bing exports", () => {
  it("writes issues and link counts", () => {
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
