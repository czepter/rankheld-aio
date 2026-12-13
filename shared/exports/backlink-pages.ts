/**
 * The exportable Top pages table and the fix list of the own domain
 * (RANKH-55). The fix list is the top pages the provider last saw as 4xx or
 * 5xx, with the status Rankheld measured itself and when; the own fields are
 * empty for a page Rankheld does not know.
 */

import type { BacklinkPageRow } from "../types/backlink-tables";
import type { ExportColumn, ExportTable } from "../utils/table-export";

export type BacklinkBrokenPageExportRow = BacklinkPageRow & {
  ownStatus: number | null;
  ownCheckedAt: string | null;
};

function make<Row extends BacklinkPageRow>() {
  return (
    key: string,
    type: ExportColumn<Row>["type"],
    value: ExportColumn<Row>["value"],
  ): ExportColumn<Row> => ({
    key,
    headerKey: `exports.columns.${key}`,
    type,
    value,
  });
}

const pageColumn = make<BacklinkPageRow>();
export const backlinkPagesTable: ExportTable<BacklinkPageRow> = {
  key: "backlink-pages",
  columns: [
    pageColumn("url", "url", (row) => row.url),
    pageColumn("providerStatus", "integer", (row) => row.providerStatus),
    pageColumn("backlinks", "integer", (row) => row.backlinks),
    pageColumn("referringDomains", "integer", (row) => row.referringDomains),
    pageColumn("rank", "integer", (row) => row.rank),
    pageColumn("brokenBacklinks", "integer", (row) => row.brokenBacklinks),
    pageColumn("linkFirstSeen", "date", (row) => row.firstSeen),
  ],
};

const brokenColumn = make<BacklinkBrokenPageExportRow>();
export const backlinkBrokenPagesTable: ExportTable<BacklinkBrokenPageExportRow> =
  {
    key: "backlink-broken-pages",
    columns: [
      brokenColumn("url", "url", (row) => row.url),
      brokenColumn("providerStatus", "integer", (row) => row.providerStatus),
      brokenColumn("ownStatus", "integer", (row) => row.ownStatus),
      brokenColumn("ownCheckedAt", "date", (row) => row.ownCheckedAt),
      brokenColumn("backlinks", "integer", (row) => row.backlinks),
      brokenColumn(
        "referringDomains",
        "integer",
        (row) => row.referringDomains,
      ),
    ],
  };
