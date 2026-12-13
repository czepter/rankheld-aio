/** The exportable table of the saved keyword list. */

import type { SavedKeywordDto } from "../types/saved-keywords";
import type { ExportColumn, ExportTable } from "../utils/table-export";

/** A saved keyword with the readable name of its location. */
export type SavedKeywordExportRow = SavedKeywordDto & { locationName: string };

const column = (
  key: string,
  type: ExportColumn<SavedKeywordExportRow>["type"],
  value: ExportColumn<SavedKeywordExportRow>["value"],
): ExportColumn<SavedKeywordExportRow> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

export const savedKeywordsTable: ExportTable<SavedKeywordExportRow> = {
  key: "saved-keywords",
  columns: [
    column("keyword", "text", (row) => row.keyword),
    column("location", "text", (row) => row.locationName),
    column("language", "text", (row) => row.languageCode),
    column("volume", "integer", (row) => row.volume),
    column("cpc", "decimal", (row) => row.cpc),
    column("competition", "decimal", (row) => row.competition),
    column("difficulty", "integer", (row) => row.difficulty),
    column("intent", "text", (row) => row.intent),
    column("tags", "text", (row) =>
      row.tags.map((tag) => tag.name).join(" | "),
    ),
    column("metricsUpdated", "datetime", (row) =>
      row.metricsFetchedAt ? new Date(row.metricsFetchedAt) : null,
    ),
    // 1 or 0: a value that reads the same in every language.
    column("tracked", "integer", (row) => (row.isTracked ? 1 : 0)),
  ],
};
