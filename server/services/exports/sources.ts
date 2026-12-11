/** Where each exportable table gets its rows. */

import type { AuditPageSort } from "#server/services/audit/results";
import { exportFindings, exportPages } from "#server/services/audit/results";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";

import { auditIssuesTable, auditPagesTable } from "~~/shared/exports/audit";
import { serpPreviewTable } from "~~/shared/exports/serp-preview";
import { exportSerpPreviewRows } from "#server/services/research/serp-preview";
import type { Translate } from "~~/shared/utils/messages";
import {
  serializeCsv,
  serializeTsv,
  type ExportTable,
} from "~~/shared/utils/table-export";

import type { AuditPageQuery, AuditSeverity } from "~~/shared/types/audit";

export type ExportRequest = {
  scope: "all" | "selected";
  ids?: (string | number)[];
  filters: AuditPageQuery & {
    runCuid: string;
    severity?: AuditSeverity;
    change?: "new" | "open";
  };
  sort?: { key: AuditPageSort; direction: "asc" | "desc" };
};

/** A table with its rows, ready to be written in one of the text formats. */
export type FilledTable = {
  key: string;
  rows: number;
  total: number;
  /** What the file is named after. */
  date: Date;
  write: (format: "csv" | "tsv") => string;
};

type Source = (
  actor: Actor,
  projectCuid: string,
  request: ExportRequest,
  cap: number,
  t: Translate,
) => Promise<FilledTable>;

function filled<Row>(
  table: ExportTable<Row>,
  found: { rows: Row[]; total: number; date: Date },
  t: Translate,
): FilledTable {
  return {
    key: table.key,
    rows: found.rows.length,
    total: found.total,
    date: found.date,
    write: (format) =>
      (format === "csv" ? serializeCsv : serializeTsv)(
        table.columns,
        found.rows,
        (key) => t(key),
      ),
  };
}

function selected(request: ExportRequest) {
  if (request.scope !== "selected") return undefined;
  if (!request.ids?.length) throw new ServiceError(400, "Nothing selected");
  return request.ids;
}

export const SOURCES: Record<string, Source | undefined> = {
  /** Selected ids are check ids: every URL of those checks. */
  "audit-issues": async (actor, projectCuid, request, cap, t) =>
    filled(
      auditIssuesTable(t),
      await exportFindings(actor, projectCuid, request.filters.runCuid, {
        checkIds: selected(request)?.map(String),
        severity: request.filters.severity,
        change: request.filters.change,
        limit: cap,
      }),
      t,
    ),
  "audit-pages": async (actor, projectCuid, request, cap, t) => {
    // The first two filter problems, not pages.
    const {
      runCuid,
      severity: _severity,
      change: _change,
      ...filters
    } = request.filters;
    const found = await exportPages(actor, projectCuid, runCuid, {
      filters,
      ids: selected(request)?.map(Number),
      sort: request.sort?.key,
      direction: request.sort?.direction,
      limit: cap,
    });
    return filled(auditPagesTable(t), found, t);
  },
  /**
   * The stored result of one result page preview (RANKH-51); the preview is the
   * first selected id. Reads stored rows only and never calls the provider.
   */
  "serp-preview": async (actor, projectCuid, request, _cap, t) => {
    const previewCuid = request.ids?.[0];
    if (previewCuid === undefined) {
      throw new ServiceError(400, "A preview is required");
    }
    return filled(
      serpPreviewTable(),
      await exportSerpPreviewRows(actor, projectCuid, String(previewCuid)),
      t,
    );
  },
};
