import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  domainKeywordsTable,
  type DomainKeywordExportRow,
} from "~~/shared/exports/domain-keywords";
import {
  domainPagesTable,
  type DomainPageExportRow,
} from "~~/shared/exports/domain-pages";
import type {
  DomainKeywordRow,
  DomainPageRow,
} from "~~/shared/types/domain-research";
import {
  uniqueDomainKeywordRows,
  uniqueDomainPageRows,
} from "~~/shared/utils/domain-research-rows";
import { translator } from "~~/shared/utils/messages";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
} from "~~/shared/utils/table-export";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import {
  loadCachedDomainPages,
  type DomainKeywordsInput,
  type DomainPagesInput,
  type DomainTableName,
} from "./domain";

const LOCALES = { de, en };

/** Pages of 200 rows: 250 of them are the 50,000 rows of every export. */
const MAX_EXPORT_PAGES = 250;

export type DomainExportInput = (DomainKeywordsInput & DomainPagesInput) & {
  table: DomainTableName;
  /** The page numbers the client has loaded for this filter and sort. */
  pages: number[];
  format: "csv" | "tsv";
  locale: "de" | "en";
};

/**
 * The export of the rows already loaded for the current filter and sort. Every
 * loaded page is read from what is stored, expired or not, so an export can
 * never spend money: a page that is gone is 409 `result_expired`. The file
 * name carries the date of the oldest page.
 * `total` is what the filter matches at the provider, so the menu can say
 * "Exportiert die geladenen 300 von 4.812 Zeilen."
 */
export async function exportDomainTable(
  actor: Actor,
  projectCuid: string,
  input: DomainExportInput,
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
  const pages = [...new Set(input.pages)].slice(0, MAX_EXPORT_PAGES);
  const loaded = await loadCachedDomainPages(
    actor,
    projectCuid,
    input.table,
    input,
    pages,
  );
  const market = `${loaded.market.locationName ?? loaded.market.locationCode} (${loaded.market.languageCode})`;
  const t = translator(LOCALES[input.locale]);
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  const header = (key: string) => t(key);

  const rows =
    input.table === "keywords"
      ? uniqueDomainKeywordRows(loaded.rows as DomainKeywordRow[])
      : uniqueDomainPageRows(loaded.rows as DomainPageRow[]);

  const body =
    input.table === "keywords"
      ? write(
          domainKeywordsTable.columns,
          (rows as DomainKeywordRow[]).map((row): DomainKeywordExportRow => ({
            ...row,
            market,
          })),
          header,
        )
      : write(
          domainPagesTable.columns,
          (rows as DomainPageRow[]).map((row): DomainPageExportRow => ({
            ...row,
            market,
          })),
          header,
        );

  return {
    body,
    fileName: exportFileName(
      project.name,
      input.table === "keywords"
        ? domainKeywordsTable.key
        : domainPagesTable.key,
      loaded.fetchedAt.toISOString().slice(0, 10),
      null,
      input.format,
    ),
    rows: rows.length,
    total: loaded.total,
    // Loaded rows only, by design: the menu names the counts itself.
    truncated: false,
  };
}
