import type { NewFindingsRow } from "#server/repositories/audit-finding.repo";
import type { OnpageEvent } from "~~/shared/types/onpage-events";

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
