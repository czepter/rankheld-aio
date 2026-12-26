import {
  confirmedCeiling,
  confirmRequired,
  hidingAmounts,
} from "#server/services/spend/owner-amounts";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  badRequest,
  resolveBacklinkRequest,
} from "#server/services/backlinks/input";
import {
  backlinkLinksTable,
  type BacklinkLinkExportRow,
} from "~~/shared/exports/backlink-links";
import { backlinkReferringDomainsTable } from "~~/shared/exports/backlink-referring-domains";
import {
  backlinkBrokenPagesTable,
  backlinkPagesTable,
} from "~~/shared/exports/backlink-pages";
import {
  BACKLINK_EXPORT_TABLES,
  type BacklinkAnyTableInput,
  type BacklinkDomainRow,
  type BacklinkExportTable,
  type BacklinkLinkRow,
  type BacklinkLoadStop,
  type BacklinkPageRow,
} from "~~/shared/types/backlink-tables";
import { backlinkFlagsOf } from "~~/shared/utils/backlink-flags";
import { maxBacklinkPage } from "~~/shared/utils/backlink-table-limits";
import { uniqueBacklinkRows } from "~~/shared/utils/backlink-table-rows";
import { translator, type Translate } from "~~/shared/utils/messages";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
} from "~~/shared/utils/table-export";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import {
  pageWindow,
  prepareTable,
  type BacklinkTableRow,
  type PreparedTable,
} from "./backlink-table-input";
import {
  estimateLoadAll,
  resolveLoadAll,
  type LoadAllOptions,
  runLoadAll,
} from "./backlink-load-all";
import { keepBacklinkAnswers } from "./backlinks";
import { attachOwnStatus } from "./backlink-fix-list";

const LOCALES = { de, en };

/** Pages of 200 rows: 250 of them are the 50,000 rows of every export. */
const MAX_EXPORT_PAGES = 250;

export type BacklinkTableExportInput = BacklinkAnyTableInput & {
  table: BacklinkExportTable;
  /** `loaded`: the pages already loaded, read from the cache, free. `all`: "Alle laden", paid. */
  load: "loaded" | "all";
  /** `loaded`: the page numbers the client has loaded for this view. */
  pages?: number[];
  /** `all`: the rows the user confirmed. */
  rows?: number;
  maxCostUsd?: number;
  /** `all`, instead of `maxCostUsd`, by a caller who may not see amounts. */
  confirmed?: boolean;
  format: "csv" | "tsv";
  locale: "de" | "en";
};

export type BacklinkTableExportResult = {
  body: string;
  fileName: string;
  rows: number;
  /** What the filter matches at the provider; null when unknown. */
  total: number | null;
  /** The file lacks rows of the filtered set (a failed block, the cap or the offset limit). */
  truncated: boolean;
  /** Rows of the filtered set that are not in the file. */
  missing: number | null;
  stop: BacklinkLoadStop | null;
  costUsd: number | null;
};

function tableDefinition(table: BacklinkExportTable) {
  switch (table) {
    case "links":
      return backlinkLinksTable;
    case "referring_domains":
      return backlinkReferringDomainsTable;
    case "pages":
      return backlinkPagesTable;
    case "broken_pages":
      return backlinkBrokenPagesTable;
  }
}

function linkExportRows(
  rows: BacklinkLinkRow[],
  t: Translate,
): BacklinkLinkExportRow[] {
  return rows.map((row) => ({
    ...row,
    flags: backlinkFlagsOf(row)
      .map((flag) =>
        t(`research.backlinks.tables.flags.${flag.key}`, {
          count: flag.count ?? 0,
        }),
      )
      .join(", "),
  }));
}

/** The note a file carries when it lacks rows, so a reader of the file alone knows. */
function incompleteNote(
  t: Translate,
  rows: number,
  total: number | null,
  missing: number | null,
  stop: BacklinkLoadStop | null,
  cut: boolean,
): string | null {
  if (stop) {
    return t("exports.notice.backlinkIncomplete", {
      rows,
      total: total ?? "?",
      missing: missing ?? "?",
      code: stop.code,
    });
  }
  if (cut || (missing !== null && missing > 0)) {
    return t("exports.notice.backlinkCut", {
      rows,
      total: total ?? "?",
    });
  }
  return null;
}

function withNote(
  body: string,
  note: string | null,
  format: "csv" | "tsv",
): string {
  if (note === null) return body;
  if (format === "tsv") return `${body}\n${note.replace(/[\t\r\n]/g, " ")}`;
  const quoted = /[",\r\n]/.test(note)
    ? `"${note.replaceAll('"', '""')}"`
    : note;
  return `${body.replace(/\r\n$/, "")}\r\n${quoted}\r\n`;
}

/**
 * The pages named by the client, read from what is stored, expired or not: a
 * page that is gone is 409. A row a later page repeats is dropped, as the
 * table on the page drops it, so the file holds the rows that were shown.
 */
async function readLoadedPages(
  r: Awaited<ReturnType<typeof resolveBacklinkRequest>>,
  table: BacklinkExportTable,
  prepared: PreparedTable,
  pages: unknown,
): Promise<{
  rows: BacklinkTableRow[];
  total: number | null;
  /** The oldest of the pages. */
  fetchedAt: Date;
}> {
  if (
    !Array.isArray(pages) ||
    pages.length === 0 ||
    pages.length > MAX_EXPORT_PAGES ||
    pages.some((page) => !Number.isInteger(page) || (page as number) < 1)
  ) {
    throw badRequest("nothing_loaded", "No loaded page to export");
  }
  const wanted = [...new Set(pages as number[])].sort((a, b) => a - b);
  const maxPage = maxBacklinkPage(prepared.pageSize);
  if (wanted.some((page) => page > maxPage)) {
    throw badRequest("page_too_deep", "A page is beyond the provider's limit", {
      maxPage,
    });
  }
  const rows: BacklinkTableRow[] = [];
  let total: number | null = null;
  const answerKeys: (string | null)[] = [];
  let oldest = Number.POSITIVE_INFINITY;
  for (const page of wanted) {
    const hit = await prepared.peek(r.ctx, pageWindow(prepared, page), {
      allowExpired: true,
    });
    if (!hit) {
      throw new ServiceError(409, "A loaded page has expired; load it again", {
        code: "result_expired",
        page,
      });
    }
    rows.push(...hit.data.rows);
    total = hit.data.total ?? total;
    answerKeys.push(hit.answerKey);
    oldest = Math.min(oldest, hit.fetchedAt.getTime());
  }
  await keepBacklinkAnswers(r, answerKeys, { touch: false });
  return {
    rows: uniqueBacklinkRows(table, prepared, rows),
    total,
    fetchedAt: new Date(oldest),
  };
}

/**
 * Exports a backlink table.
 *
 * - `loaded` (default, free): the pages already loaded for the current view,
 *   read from the stored answers, expired ones too. No request, no ledger
 *   entry, no credentials. A page that is gone is 409 `result_expired`.
 * - `all` (paid): "Alle laden", up to 50,000 rows, with the running budget and
 *   spend guard of `runLoadAll`. A block that fails or a limit reached halfway
 *   gives the rows loaded so far, `truncated`, the number missing, and a last
 *   line in the file that says so; the blocks already paid stay in the cache.
 *
 * The fix list (`broken_pages`) exists only for the project's own domain.
 */
export async function exportBacklinkTable(
  actor: Actor,
  projectCuid: string,
  input: BacklinkTableExportInput,
  options: Pick<LoadAllOptions, "clientGone"> = {},
): Promise<BacklinkTableExportResult> {
  const r = await resolveBacklinkRequest(actor, projectCuid, input);
  if (!(BACKLINK_EXPORT_TABLES as readonly unknown[]).includes(input.table)) {
    throw badRequest("invalid_table", "Unknown table");
  }
  const t = translator(LOCALES[input.locale]);
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  const header = (key: string) => t(key);

  let rows: BacklinkTableRow[];
  let total: number | null;
  let missing: number | null = null;
  let stop: BacklinkLoadStop | null = null;
  let cut = false;
  let costUsd: number | null = null;
  /** When the data of the file was fetched. */
  let fetchedAt: Date | null;

  if (input.load === "all") {
    const plan = resolveLoadAll(r, input);
    /* A named ceiling counts only from a caller who sees amounts. */
    const estimate =
      input.maxCostUsd === undefined || !r.showAmounts
        ? await estimateLoadAll(r, plan)
        : null;
    const ceiling = estimate
      ? confirmedCeiling(input, estimate, r.showAmounts)
      : input.maxCostUsd;
    if (ceiling === undefined) {
      throw confirmRequired(
        "Confirm the cost of loading first",
        estimate!,
        r.showAmounts,
      );
    }
    const run = await hidingAmounts(actor, () =>
      runLoadAll(r, plan, {
        maxCostUsd: ceiling,
        clientGone: options.clientGone,
      }),
    );
    rows = run.rows;
    total = run.total;
    missing = run.missing;
    stop = run.stop;
    cut = run.cut;
    costUsd = run.costUsd;
    fetchedAt = run.fetchedAt;
  } else {
    // The fix list is the top pages of one fixed view; the loaded pages are that view's.
    const prepared =
      input.table === "broken_pages"
        ? resolveLoadAll(r, { ...input, rows: 1 }).prepared
        : prepareTable(r, input.table, input);
    const loaded = await readLoadedPages(r, input.table, prepared, input.pages);
    rows = loaded.rows;
    total = loaded.total;
    fetchedAt = loaded.fetchedAt;
  }

  const definition = tableDefinition(input.table);
  let body: string;
  switch (input.table) {
    case "links":
      body = write(
        backlinkLinksTable.columns,
        linkExportRows(rows as BacklinkLinkRow[], t),
        header,
      );
      break;
    case "referring_domains":
      body = write(
        backlinkReferringDomainsTable.columns,
        rows as BacklinkDomainRow[],
        header,
      );
      break;
    case "pages":
      body = write(
        backlinkPagesTable.columns,
        rows as BacklinkPageRow[],
        header,
      );
      break;
    case "broken_pages":
      body = write(
        backlinkBrokenPagesTable.columns,
        await attachOwnStatus(r.project.id, rows as BacklinkPageRow[]),
        header,
      );
      break;
  }

  const truncated =
    input.load === "all" &&
    (stop !== null || cut || (missing !== null && missing > 0));
  const note =
    input.load === "all"
      ? incompleteNote(t, rows.length, total, missing, stop, cut)
      : null;
  return {
    body: withNote(body, note, input.format),
    fileName: exportFileName(
      r.project.name,
      definition.key,
      (fetchedAt ?? new Date()).toISOString().slice(0, 10),
      null,
      input.format,
    ),
    rows: rows.length,
    total,
    truncated,
    missing,
    stop,
    costUsd,
  };
}
