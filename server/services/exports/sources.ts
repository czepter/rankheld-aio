/** Where each exportable table gets its rows. */

import { z } from "zod";

import {
  AUDIT_PAGE_SORTS,
  exportFindings,
  exportPages,
} from "#server/services/audit/results";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";

import { auditPageQuerySchema } from "#server/utils/audit-query";

import { auditIssuesTable, auditPagesTable } from "~~/shared/exports/audit";
import { serpPreviewTable } from "~~/shared/exports/serp-preview";
import { exportSerpPreviewRows } from "#server/services/research/serp-preview";
import type { Translate } from "~~/shared/utils/messages";
import {
  serializeCsv,
  serializeTsv,
  type ExportTable,
} from "~~/shared/utils/table-export";

/** Every source brings its own request schema; the route only reads the format and the locale. */
const auditRequestSchema = z
  .object({
    scope: z.enum(["all", "selected"]),
    ids: z
      .array(z.union([z.string(), z.number().int()]))
      .max(50_000)
      .optional(),
    filters: auditPageQuerySchema.extend({
      runCuid: z.string().min(1),
      severity: z.enum(["critical", "warning", "info"]).optional(),
      change: z.enum(["new", "open"]).optional(),
    }),
    search: z.string().max(200).optional(),
    sort: z
      .object({
        key: z.enum(AUDIT_PAGE_SORTS),
        direction: z.enum(["asc", "desc"]),
      })
      .optional(),
  })
  .strict()
  .transform(({ search, ...request }) => ({
    ...request,
    filters: search ? { ...request.filters, q: search } : request.filters,
  }));
type AuditExportRequest = z.output<typeof auditRequestSchema>;

/** The result page preview export: the preview alone. */
const serpPreviewRequestSchema = z
  .object({ previewCuid: z.string().min(1).max(64) })
  .strict();

/** A table with its rows, ready to be written in one of the text formats. */
export type FilledTable = {
  key: string;
  rows: number;
  total: number;
  /** What the file is named after. */
  date: Date;
  write: (format: "csv" | "tsv") => string;
};

/** A source reads its own request out of the body; a body that does not fit is a 400. */
export type ExportSource = {
  run: (
    actor: Actor,
    projectCuid: string,
    body: unknown,
    cap: number,
    t: Translate,
  ) => Promise<FilledTable>;
};

function defineSource<Request>(
  schema: z.ZodType<Request>,
  run: (
    actor: Actor,
    projectCuid: string,
    request: Request,
    cap: number,
    t: Translate,
  ) => Promise<FilledTable>,
): ExportSource {
  return {
    run: (actor, projectCuid, body, cap, t) => {
      const request = schema.safeParse(body);
      if (!request.success) {
        throw new ServiceError(400, "Invalid export request");
      }
      return run(actor, projectCuid, request.data, cap, t);
    },
  };
}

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

function selected(request: AuditExportRequest) {
  if (request.scope !== "selected") return undefined;
  if (!request.ids?.length) throw new ServiceError(400, "Nothing selected");
  return request.ids;
}

export const SOURCES: Record<string, ExportSource | undefined> = {
  /** Selected ids are check ids: every URL of those checks. */
  "audit-issues": defineSource(
    auditRequestSchema,
    async (actor, projectCuid, request, cap, t) =>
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
  ),
  "audit-pages": defineSource(
    auditRequestSchema,
    async (actor, projectCuid, request, cap, t) => {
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
  ),
  /**
   * The stored result of one result page preview (RANKH-51). Reads stored rows
   * only and never calls the provider.
   */
  "serp-preview": defineSource(
    serpPreviewRequestSchema,
    async (actor, projectCuid, request, _cap, t) =>
      filled(
        serpPreviewTable(),
        await exportSerpPreviewRows(actor, projectCuid, request.previewCuid),
        t,
      ),
  ),
};
