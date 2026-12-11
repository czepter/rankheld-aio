import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { translator } from "../utils/messages";
import { serializeCsv, type ExportTable } from "../utils/table-export";
import {
  gscPagesTable,
  gscQueriesTable,
  gscQueryGroupsTable,
} from "./search-console";

const csv = <Row>(table: ExportTable<Row>, rows: Row[], messages = de) => {
  const t = translator(messages);
  return serializeCsv(table.columns, rows, (key) => t(key))
    .slice(1)
    .split("\r\n");
};

describe("Search Console exports", () => {
  it("writes the query table's columns with plain numbers and days", () => {
    const rows = csv(gscQueriesTable, [
      {
        query: "=größe, ändern",
        clicks: 1234,
        impressions: 20000,
        ctr: 6.17,
        position: 3.5,
        change: -1.2,
        targetPageUrl: "https://example.com/a",
        targetStatus: "Passt",
        firstSeenDate: "2026-09-01",
        lastSeenDate: null,
      },
    ]);

    expect(rows[0]).toBe(
      "Suchanfrage,Klicks,Impressionen,CTR (%),Ø Position,Veränderung (7 T),Ziel-Seite,Zielstatus,Erste Daten,Letzte Daten",
    );
    expect(rows[1]).toBe(
      `"'=größe, ändern",1234,20000,6.17,3.5,-1.2,https://example.com/a,Passt,2026-09-01,`,
    );
  });

  it("writes pages with their title and address, unknowns left empty", () => {
    const rows = csv(
      gscPagesTable,
      [
        {
          title: "Start",
          url: "https://example.com/",
          clicks: 0,
          impressions: 4,
          ctr: 0,
          position: null,
          change: null,
        },
      ],
      en,
    );

    expect(rows[0]).toBe(
      "Page,URL,Clicks,Impressions,CTR (%),Avg. position,Change (7 d)",
    );
    expect(rows[1]).toBe("Start,https://example.com/,0,4,0,,");
  });

  it("writes the grouped table", () => {
    const rows = csv(gscQueryGroupsTable, [
      {
        name: "Marke",
        keywords: 3,
        clicks: 10,
        impressions: 100,
        ctr: 10,
        position: 2,
        change: null,
      },
    ]);

    expect(rows[0]).toBe(
      "Gruppe,Keywords,Klicks,Impressionen,CTR (%),Ø Position,Veränderung (7 T)",
    );
    expect(rows[1]).toBe("Marke,3,10,100,10,2,");
  });

  it.each(["queries.vue", "pages/index.vue"])(
    "%s builds a file instead of linking to the list API",
    (file) => {
      const page = readFileSync(
        `app/pages/project/[project]/search-console/${file}`,
        "utf8",
      );
      expect(page).not.toMatch(/ExportPath/);
      expect(page).toContain("serializeCsv(");
      expect(page).toContain("listTable.value?.sortedRows()");
    },
  );
});
