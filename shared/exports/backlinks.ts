/**
 * The exportable tables of the backlink overview (RANKH-54): the figures of a
 * search, its monthly points and the own-domain archive. Every missing value
 * stays an empty cell (null is not 0).
 */

import type {
  BacklinkHistoryPoint,
  BacklinkSnapshot,
} from "../types/backlinks";
import type { BacklinkFigureKey } from "../utils/backlink-figures";
import type { ExportColumn, ExportTable } from "../utils/table-export";

function make<Row>() {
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

export type BacklinkFigureExportRow = {
  key: BacklinkFigureKey;
  label: string;
  value: number | null;
};

const figureColumn = make<BacklinkFigureExportRow>();
export const backlinkFiguresTable: ExportTable<BacklinkFigureExportRow> = {
  key: "backlink-figures",
  columns: [
    figureColumn("figure", "text", (row) => row.label),
    figureColumn("value", "integer", (row) => row.value),
  ],
};

const historyColumn = make<BacklinkHistoryPoint>();
export const backlinkHistoryTable: ExportTable<BacklinkHistoryPoint> = {
  key: "backlink-history",
  columns: [
    historyColumn("month", "text", (row) => row.month),
    historyColumn("backlinks", "integer", (row) => row.backlinks),
    historyColumn("referringDomains", "integer", (row) => row.referringDomains),
    historyColumn("newBacklinks", "integer", (row) => row.newBacklinks),
    historyColumn("lostBacklinks", "integer", (row) => row.lostBacklinks),
    historyColumn(
      "newReferringDomains",
      "integer",
      (row) => row.newReferringDomains,
    ),
    historyColumn(
      "lostReferringDomains",
      "integer",
      (row) => row.lostReferringDomains,
    ),
  ],
};

/** An archive row with its source already translated for the file. */
export type BacklinkArchiveExportRow = Omit<BacklinkSnapshot, "source"> & {
  source: string;
};

const snapshotColumn = make<BacklinkArchiveExportRow>();
export const backlinkArchiveTable: ExportTable<BacklinkArchiveExportRow> = {
  key: "backlink-archive",
  columns: [
    snapshotColumn("day", "date", (row) => row.day),
    snapshotColumn("source", "text", (row) => row.source),
    snapshotColumn("backlinks", "integer", (row) => row.backlinks),
    snapshotColumn(
      "referringDomains",
      "integer",
      (row) => row.referringDomains,
    ),
    snapshotColumn("referringPages", "integer", (row) => row.referringPages),
    snapshotColumn("rank", "integer", (row) => row.rank),
    snapshotColumn(
      "backlinksSpamScore",
      "integer",
      (row) => row.backlinksSpamScore,
    ),
    snapshotColumn("targetSpamScore", "integer", (row) => row.targetSpamScore),
    snapshotColumn("brokenBacklinks", "integer", (row) => row.brokenBacklinks),
    snapshotColumn("brokenPages", "integer", (row) => row.brokenPages),
    snapshotColumn("newBacklinks", "integer", (row) => row.newBacklinks),
    snapshotColumn("lostBacklinks", "integer", (row) => row.lostBacklinks),
    snapshotColumn(
      "newReferringDomains",
      "integer",
      (row) => row.newReferringDomains,
    ),
    snapshotColumn(
      "lostReferringDomains",
      "integer",
      (row) => row.lostReferringDomains,
    ),
  ],
};
