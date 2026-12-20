import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  savedKeywordsTable,
  type SavedKeywordExportRow,
} from "~~/shared/exports/saved-keywords";
import type { SavedKeywordListQuery } from "~~/shared/types/saved-keywords";
import { translator } from "~~/shared/utils/messages";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
} from "~~/shared/utils/table-export";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import { listAllSavedKeywords } from "./saved-keywords";

const LOCALES = { de, en };

export type SavedKeywordsExportInput = {
  format: "csv" | "tsv";
  locale: "de" | "en";
  /** The page's filter and sort, without pagination. */
  query?: SavedKeywordListQuery;
  /** Only these saved keywords (a selection). */
  ids?: number[];
};

/**
 * The export of the saved list: the page's filter and sort, without
 * pagination, up to 50,000 rows (`X-Export-Truncated` says when there are
 * more). Reads the stored metrics only; an export never pays.
 */
export async function exportSavedKeywords(
  actor: Actor,
  projectCuid: string,
  input: SavedKeywordsExportInput,
): Promise<{
  body: string;
  fileName: string;
  rows: number;
  total: number;
  truncated: boolean;
}> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const listed = await listAllSavedKeywords(
    actor,
    projectCuid,
    input.query ?? {},
  );
  let rows = listed.rows;
  let total = listed.total;
  if (input.ids) {
    const selected = new Set(input.ids);
    rows = rows.filter((row) => selected.has(row.id));
    total = rows.length;
  }

  const locations = await dataforseoLocationRepo.listByCodes([
    ...new Set(rows.map((row) => row.locationCode)),
  ]);
  const names = new Map(
    locations.map((row) => [row.locationCode, row.locationName]),
  );
  const exportRows: SavedKeywordExportRow[] = rows.map((row) => ({
    ...row,
    locationName: names.get(row.locationCode) ?? String(row.locationCode),
  }));

  const t = translator(LOCALES[input.locale]);
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  return {
    body: write(savedKeywordsTable.columns, exportRows, (key) => t(key)),
    fileName: exportFileName(
      project.name,
      savedKeywordsTable.key,
      new Date().toISOString().slice(0, 10),
      null,
      input.format,
    ),
    rows: exportRows.length,
    total,
    truncated: input.ids ? false : listed.truncated,
  };
}
