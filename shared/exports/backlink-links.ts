/**
 * The exportable Links table (RANKH-55). Addresses, titles and anchors come
 * from pages Rankheld does not control: they are `text` and `url` cells, so the
 * formula guard of the serializer applies, and the cell holds the same
 * characters the table shows (the server cleaned control characters and
 * direction overrides, nothing else). A missing value is an empty cell.
 */

import type { BacklinkLinkRow } from "../types/backlink-tables";
import type { ExportColumn, ExportTable } from "../utils/table-export";

/** A row with its flags already written in the export's language. */
export type BacklinkLinkExportRow = BacklinkLinkRow & { flags: string };

function column(
  key: string,
  type: ExportColumn<BacklinkLinkExportRow>["type"],
  value: ExportColumn<BacklinkLinkExportRow>["value"],
): ExportColumn<BacklinkLinkExportRow> {
  return { key, headerKey: `exports.columns.${key}`, type, value };
}

export const backlinkLinksTable: ExportTable<BacklinkLinkExportRow> = {
  key: "backlink-links",
  columns: [
    column("sourceTitle", "text", (row) => row.sourceTitle),
    column("sourceUrl", "url", (row) => row.sourceUrl),
    column("targetUrl", "url", (row) => row.targetUrl),
    column("anchor", "text", (row) => row.anchor),
    column("flags", "text", (row) => row.flags),
    column("linkAuthority", "integer", (row) => row.linkAuthority),
    column("sourceDomainRank", "integer", (row) => row.sourceDomainRank),
    column("spamScore", "integer", (row) => row.spamScore),
    column("linkFirstSeen", "date", (row) => row.firstSeen),
    // Beyond the table: what a work list needs.
    column("rel", "text", (row) =>
      row.rel.length > 0 ? row.rel.join(", ") : null,
    ),
    column("linkRank", "integer", (row) => row.linkRank),
    column("linkLastSeen", "date", (row) => row.lastSeen),
    column("linksCount", "integer", (row) => row.linksCount),
  ],
};
