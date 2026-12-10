import type {
  NewFindingsRow,
  NewStructuredDataRow,
} from "#server/repositories/audit-finding.repo";
import type { OnpageEvent } from "~~/shared/types/onpage-events";
import {
  STRUCTURED_DATA_CHECK_IDS,
  type StructuredDataGroup,
} from "~~/shared/types/structured-data";

/**
 * One row per finished site audit that found something the audit before it
 * did not. "New" is the audit's own judgement, by check and URL; the severity
 * is the worst of the new findings.
 */
export function deriveAuditEvents(
  rows: readonly NewFindingsRow[],
): OnpageEvent[] {
  return rows
    .filter((row) => row.critical + row.warning + row.info > 0)
    .map((row) => ({
      id: `audit-new-findings:${row.runCuid}`,
      kind: "audit-new-findings" as const,
      category: "audit" as const,
      severity:
        row.critical > 0
          ? ("err" as const)
          : row.warning > 0
            ? ("warn" as const)
            : ("info" as const),
      recovery: false,
      at: new Date(row.finishedMs).toISOString(),
      count: row.critical + row.warning + row.info,
      pageCuid: null,
      sitemapCuid: null,
      url: "",
      data: {
        auditRunCuid: row.runCuid,
        newCritical: row.critical,
        newWarning: row.warning,
        newInfo: row.info,
      },
    }));
}

const GROUP_OF_CHECK = new Map(
  (
    Object.entries(STRUCTURED_DATA_CHECK_IDS) as [
      StructuredDataGroup,
      { errors: string },
    ][]
  ).map(([group, ids]) => [ids.errors, group]),
);

/**
 * One row per finished audit and structured data group that has pages newly
 * affected by errors. Notes never make an event.
 */
export function deriveStructuredDataEvents(
  rows: readonly NewStructuredDataRow[],
): OnpageEvent[] {
  return rows.flatMap((row) => {
    const group = GROUP_OF_CHECK.get(row.checkId);
    if (!group || row.pages <= 0) return [];
    return [
      {
        id: `structured-data-new-issues:${row.runCuid}:${group}`,
        kind: "structured-data-new-issues" as const,
        category: "structured-data" as const,
        severity: "warn" as const,
        recovery: false,
        at: new Date(row.finishedMs).toISOString(),
        count: row.pages,
        pageCuid: null,
        sitemapCuid: null,
        url: "",
        data: {
          auditRunCuid: row.runCuid,
          structuredFeature: group,
          pages: row.pages,
        },
      },
    ];
  });
}
