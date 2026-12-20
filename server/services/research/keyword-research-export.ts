import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  filterRows,
  keywordResearchTable,
  sortRows,
} from "~~/shared/exports/keyword-research";
import type {
  KeywordResearchFilter,
  KeywordResearchRow,
  KeywordResearchSortKey,
} from "~~/shared/types/keyword-research";
import { translator } from "~~/shared/utils/messages";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
} from "~~/shared/utils/table-export";
import { normalizeSeed } from "~~/shared/utils/keyword-research";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import { openResearchSearch } from "./keyword-research";

const LOCALES = { de, en };

export type KeywordResearchExportInput = {
  searchCuid: string;
  seed: string;
  format: "csv" | "tsv";
  locale: "de" | "en";
  filter?: KeywordResearchFilter;
  sort?: KeywordResearchSortKey;
  direction?: "asc" | "desc";
  /** Only these keywords (a selection). */
  keywords?: string[];
};

/** Variants are rows of their own in a file. */
function expand(rows: readonly KeywordResearchRow[]): KeywordResearchRow[] {
  return rows.flatMap((row) => {
    const { variants, ...top } = row;
    return [top, ...expand(variants ?? [])];
  });
}

/**
 * The export of one seed's table: the cached result run through the same
 * `filterRows` and `sortRows` as the page. It reads stored answers only, also
 * expired ones, so an export never pays: when the result is gone it answers
 * 409 `result_expired`. The file name carries the date of the data.
 */
export async function exportKeywordResearch(
  actor: Actor,
  projectCuid: string,
  input: KeywordResearchExportInput,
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
  // Only this seed's answers are needed; another seed of the search that
  // failed or expired does not stop the export.
  const seedKey = normalizeSeed(input.seed);
  const opened = await openResearchSearch(
    actor,
    projectCuid,
    input.searchCuid,
    {
      onlySeed: seedKey,
    },
  );
  if (opened.expired) {
    throw new ServiceError(409, "The result has expired; search again", {
      code: "result_expired",
    });
  }
  const seed = opened.result.seeds.find(
    (candidate) => candidate.seed === seedKey,
  );
  if (!seed) throw new ServiceError(404, "Seed not found in this search");

  let rows = expand(seed.rows);
  if (input.keywords) {
    const selected = new Set(input.keywords.map(normalizeSerpKeyword));
    rows = rows.filter((row) => selected.has(row.normalizedKeyword));
  }
  const total = rows.length;
  rows = sortRows(
    filterRows(rows, input.filter ?? {}),
    input.sort,
    input.direction,
  );

  const t = translator(LOCALES[input.locale]);
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  return {
    body: write(keywordResearchTable.columns, rows, (key) => t(key)),
    fileName: exportFileName(
      project.name,
      keywordResearchTable.key,
      (seed.fetchedAt ?? new Date().toISOString()).slice(0, 10),
      null,
      input.format,
    ),
    rows: rows.length,
    total,
    truncated: false,
  };
}
