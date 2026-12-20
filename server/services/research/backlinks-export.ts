import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { getBacklinkArchive } from "#server/services/backlinks/archive";
import {
  backlinkArchiveTable,
  backlinkFiguresTable,
  backlinkHistoryTable,
  type BacklinkFigureExportRow,
} from "~~/shared/exports/backlinks";
import { BACKLINK_FIGURE_KEYS } from "~~/shared/utils/backlink-figures";
import { translator } from "~~/shared/utils/messages";
import {
  exportFileName,
  serializeCsv,
  serializeTsv,
} from "~~/shared/utils/table-export";

import de from "~~/i18n/locales/de";
import en from "~~/i18n/locales/en";

import { reopenBacklinkOverview, type BacklinkSummaryInput } from "./backlinks";

const LOCALES = { de, en };

type ExportFormat = { format: "csv" | "tsv"; locale: "de" | "en" };

/** The archive is the project's own domain: it has no target. */
export type BacklinkExportInput =
  | (ExportFormat & { table: "archive" })
  | (BacklinkSummaryInput & ExportFormat & { table: "figures" | "history" });

/**
 * Exports what was paid for. The figures and the monthly points are read from
 * the stored answers, expired ones too: no request, no charge, no ledger entry,
 * no credentials. A part that is gone is 409 `result_expired` with the part
 * named, so the user can load it again deliberately. The archive is read from
 * the database. The file name carries the date of the data.
 */
export async function exportBacklinkTable(
  actor: Actor,
  projectCuid: string,
  input: BacklinkExportInput,
): Promise<{ body: string; fileName: string; rows: number }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const t = translator(LOCALES[input.locale]);
  const write = input.format === "csv" ? serializeCsv : serializeTsv;
  const header = (key: string) => t(key);
  let day = new Date().toISOString().slice(0, 10);

  let body: string;
  let rows: number;
  let key: string;
  if (input.table === "archive") {
    const archive = await getBacklinkArchive(actor, projectCuid);
    const snapshots = archive.snapshots.map((snapshot) => ({
      ...snapshot,
      source: t(`research.backlinks.sources.${snapshot.source}`),
    }));
    body = write(backlinkArchiveTable.columns, snapshots, header);
    rows = snapshots.length;
    key = backlinkArchiveTable.key;
  } else {
    // An export is not a visit: it leaves the search where it is in the history.
    const opened = await reopenBacklinkOverview(actor, projectCuid, input, {
      touch: false,
    });
    const part = input.table === "figures" ? "summary" : "history";
    if (
      opened.missing.some(
        (m) => m.part === part && m.code === "scope_not_supported",
      )
    ) {
      throw new ServiceError(400, "This scope has no such table", {
        code: "scope_not_supported",
        part,
      });
    }
    if (opened.missing.some((m) => m.part === part && m.code === "expired")) {
      throw new ServiceError(
        409,
        "The loaded result has expired; load it again",
        {
          code: "result_expired",
          part,
        },
      );
    }
    const shown = part === "summary" ? opened.summary : opened.history;
    if (shown) day = shown.fetchedAt.slice(0, 10);
    if (input.table === "figures") {
      const summary = opened.summary;
      if (!summary) throw new ServiceError(404, "Nothing loaded to export");
      const figureRows: BacklinkFigureExportRow[] = BACKLINK_FIGURE_KEYS.map(
        (figure) => ({
          key: figure,
          label: t(`research.backlinks.figures.${figure}`),
          value: summary.figures[figure],
        }),
      );
      body = write(backlinkFiguresTable.columns, figureRows, header);
      rows = figureRows.length;
      key = backlinkFiguresTable.key;
    } else {
      const points = opened.history?.points ?? [];
      body = write(backlinkHistoryTable.columns, points, header);
      rows = points.length;
      key = backlinkHistoryTable.key;
    }
  }
  return {
    body,
    fileName: exportFileName(project.name, key, day, null, input.format),
    rows,
  };
}
