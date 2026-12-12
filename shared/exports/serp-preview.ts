/** The exportable table of a result page preview (RANKH-51). */

import type { SerpPreviewRowDto } from "../types/serp-preview";
import type { ExportColumn, ExportTable } from "../utils/table-export";

const column = (
  key: string,
  type: ExportColumn<SerpPreviewRowDto>["type"],
  value: ExportColumn<SerpPreviewRowDto>["value"],
): ExportColumn<SerpPreviewRowDto> => ({
  key,
  headerKey: `exports.columns.${key}`,
  type,
  value,
});

/** Rank, title, URL and domain of the stored result. Reads it; never pays. */
export const serpPreviewTable = (): ExportTable<SerpPreviewRowDto> => ({
  key: "serp-preview",
  columns: [
    column("rank", "integer", (row) => row.rank),
    column("title", "text", (row) => row.title),
    column("url", "url", (row) => row.url),
    column("domain", "text", (row) => row.domain),
  ],
});
