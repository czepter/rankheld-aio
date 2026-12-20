import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  competitorDiscoveryTable,
  filterRows as filterDiscovery,
  type DiscoveryExportRow,
  type DiscoveryFilter,
} from "~~/shared/exports/competitor-discovery";
import {
  DOMAIN_HEADER_PREFIX,
  filterRows as filterGap,
  keywordGapTable,
  sortRows,
  type GapExportRow,
} from "~~/shared/exports/keyword-gap";
import type {
  GapFilter,
  GapSortKey,
  GapView,
} from "~~/shared/types/competitor-research";
import { translator } from "~~/shared/utils/messages";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
} from "~~/shared/utils/table-export";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import { openCompetitorDiscovery } from "./competitor-discovery";
import { openKeywordGap } from "./keyword-gap";

const LOCALES = { de, en };

type Exported = {
  body: string;
  fileName: string;
  rows: number;
  total: number;
  truncated: boolean;
  /** Domains whose list is not complete: what the file holds of them is what was loaded. */
  missing: string[];
};

export type DiscoveryExportInput = {
  searchCuid: string;
  format: "csv" | "tsv";
  locale: "de" | "en";
  filter?: DiscoveryFilter;
  /** Only these domains (a selection). */
  domains?: string[];
};

/**
 * The export of the discovered domains: the stored answer, expired or not, run
 * through the same `filterRows` as the page. It only reads, so an export never
 * pays, writes no ledger entry and needs no credentials; when the answer is
 * gone it is 409 `result_expired`. The file name carries the date of the data.
 */
export async function exportCompetitorDiscovery(
  actor: Actor,
  projectCuid: string,
  input: DiscoveryExportInput,
): Promise<Exported> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  // An export is not a visit: it leaves the search where it is in the history.
  const opened = await openCompetitorDiscovery(
    actor,
    projectCuid,
    input.searchCuid,
    { touch: false },
  );
  if (opened.expired) {
    throw new ServiceError(409, "The result has expired; search again", {
      code: "result_expired",
    });
  }
  const t = translator(LOCALES[input.locale]);
  let rows = opened.result.domains;
  if (input.domains) {
    const selected = new Set(input.domains.map((d) => d.trim().toLowerCase()));
    rows = rows.filter((row) => selected.has(row.domain));
  }
  const total = rows.length;
  const filtered = filterDiscovery(rows, input.filter ?? {}).map(
    (row): DiscoveryExportRow => ({
      ...row,
      statusLabel: t(`exports.values.discoveryStatus.${row.status}`),
    }),
  );
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  return {
    body: write(competitorDiscoveryTable.columns, filtered, (key) => t(key)),
    fileName: exportFileName(
      project.name,
      competitorDiscoveryTable.key,
      opened.result.fetchedAt.slice(0, 10),
      null,
      input.format,
    ),
    rows: filtered.length,
    total,
    truncated: false,
    missing: [],
  };
}

export type GapExportInput = {
  searchCuid: string;
  format: "csv" | "tsv";
  locale: "de" | "en";
  /** The tab; the file name carries it. All rows when left out. */
  view?: GapView;
  filter?: GapFilter;
  sort?: GapSortKey;
  direction?: "asc" | "desc";
  /** Only these keywords (a selection). */
  keywords?: string[];
};

/**
 * The export of the keyword gap: the stored blocks run through the same
 * `filterRows` and `sortRows` as the page, with the state and one rank column
 * per compared domain. It only reads, expired blocks included, so an export never
 * pays. What was paid stays exportable per domain: a domain that is incomplete
 * is exported as far as it is loaded and named in `missing`; only when nothing
 * is left it is 409 `result_expired`.
 */
export async function exportKeywordGap(
  actor: Actor,
  projectCuid: string,
  input: GapExportInput,
): Promise<Exported> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  // An export is not a visit: it leaves the search where it is in the history.
  const opened = await openKeywordGap(actor, projectCuid, input.searchCuid, {
    touch: false,
  });
  if (opened.expired) {
    throw new ServiceError(409, "The result has expired; search again", {
      code: "result_expired",
    });
  }
  const { result } = opened;
  const t = translator(LOCALES[input.locale]);

  let rows = result.rows;
  if (input.keywords) {
    const selected = new Set(input.keywords.map(normalizeSerpKeyword));
    rows = rows.filter((row) => selected.has(row.normalizedKeyword));
  }
  const total = rows.length;
  const filtered = sortRows(
    filterGap(rows, input.filter ?? {}, input.view),
    input.sort,
    input.direction,
  ).map((row): GapExportRow => ({
    ...row,
    certaintyLabel: t(
      `exports.values.certainty.${row.certain ? "certain" : "uncertain"}`,
    ),
    stateLabel:
      row.state === null
        ? ""
        : t(
            `exports.values.gapState.${row.state === "shared" && row.weak ? "weak" : row.state}`,
          ),
  }));

  const own = result.domains.find((domain) => domain.role === "own")!;
  const table = keywordGapTable(
    own.domain,
    result.domains
      .filter((domain) => domain.role === "competitor")
      .map((domain) => domain.domain),
    input.view ?? "all",
  );
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  return {
    body: write(table.columns, filtered, (key) =>
      key.startsWith(DOMAIN_HEADER_PREFIX)
        ? key.slice(DOMAIN_HEADER_PREFIX.length)
        : t(key),
    ),
    fileName: exportFileName(
      project.name,
      table.key,
      (result.fetchedAt ?? new Date().toISOString()).slice(0, 10),
      null,
      input.format,
    ),
    rows: filtered.length,
    total,
    truncated: result.domains.some((domain) => domain.truncated),
    missing: result.missing.map((entry) => entry.domain),
  };
}
