/** The exportable Referring domains table (RANKH-55). Missing values are empty cells. */

import type { BacklinkDomainRow } from "../types/backlink-tables";
import type { ExportColumn, ExportTable } from "../utils/table-export";

function column(
  key: string,
  type: ExportColumn<BacklinkDomainRow>["type"],
  value: ExportColumn<BacklinkDomainRow>["value"],
): ExportColumn<BacklinkDomainRow> {
  return { key, headerKey: `exports.columns.${key}`, type, value };
}

export const backlinkReferringDomainsTable: ExportTable<BacklinkDomainRow> = {
  key: "backlink-referring-domains",
  columns: [
    column("domain", "text", (row) => row.domain),
    column("backlinks", "integer", (row) => row.backlinks),
    column("referringPages", "integer", (row) => row.referringPages),
    column("rank", "integer", (row) => row.rank),
    column("spamScore", "integer", (row) => row.spamScore),
    column("linkFirstSeen", "date", (row) => row.firstSeen),
    column("brokenBacklinks", "integer", (row) => row.brokenBacklinks),
    column("brokenPages", "integer", (row) => row.brokenPages),
  ],
};
