/** Builds the file of one table export. */

import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";

import { translator } from "~~/shared/utils/messages";
import { exportFileName } from "~~/shared/utils/table-export";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import { SOURCES } from "./sources";

export const EXPORT_ROW_CAP = 50_000;

export type ExportFormat = "csv" | "tsv" | "json";

const LOCALES = { de, en };

export type ExportResult = {
  body: string;
  fileName: string;
  rows: number;
  total: number;
  truncated: boolean;
};

export async function runExport(
  actor: Actor,
  projectCuid: string,
  tableKey: string,
  input: { format: ExportFormat; locale: "de" | "en" } & Record<
    string,
    unknown
  >,
): Promise<ExportResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const source = SOURCES[tableKey];
  if (!source) throw new ServiceError(404, "Unknown table");
  // JSON is for nested tables; none of these is.
  if (input.format === "json") {
    throw new ServiceError(400, "This table has no JSON export");
  }

  const t = translator(LOCALES[input.locale]);
  // Everything but the format and the locale is the table's own request.
  const { format: _format, locale: _locale, ...request } = input;
  const table = await source.run(
    actor,
    projectCuid,
    request,
    EXPORT_ROW_CAP,
    t,
  );
  return {
    body: table.write(input.format),
    fileName: exportFileName(
      project.name,
      table.key,
      table.date.toISOString().slice(0, 10),
      null,
      input.format,
    ),
    rows: table.rows,
    total: table.total,
    truncated: table.total > table.rows,
  };
}
