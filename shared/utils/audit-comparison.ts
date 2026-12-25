/*
 * Whether a run is compared with the one before it. Only a completed run is:
 * a cancelled, blocked or failed one saw too little to call anything new or
 * fixed. Runs evaluated before this rule may still carry a comparison; it is
 * read as skipped.
 */
import type {
  AuditComparison,
  AuditRunStatus,
  AuditSkippedComparison,
  AuditSummary,
} from "~~/shared/types/audit";

type RunWithSummary = {
  status: AuditRunStatus;
  summary: AuditSummary | null | undefined;
};

export const isComparableRun = (run: { status: AuditRunStatus }) =>
  run.status === "completed";

export function auditComparisonOf(run: RunWithSummary): AuditComparison | null {
  return isComparableRun(run) ? (run.summary?.comparison ?? null) : null;
}

/** The earlier run an ended, incomplete run is not compared with. */
export function skippedComparisonOf(
  run: RunWithSummary,
): AuditSkippedComparison | null {
  if (
    isComparableRun(run) ||
    run.status === "queued" ||
    run.status === "running"
  ) {
    return null;
  }
  const summary = run.summary;
  if (summary?.skippedComparison) return summary.skippedComparison;
  if (!summary?.comparison) return null;
  return {
    previousRun: summary.comparison.previousRun,
    previousStartedAt: summary.comparison.previousStartedAt,
  };
}

/** The summary as it is shown: a comparison only where there is one. */
export function readableSummary<S extends AuditSummary | null>(
  run: RunWithSummary & { summary: S },
): S {
  const summary = run.summary;
  if (!summary || isComparableRun(run)) return summary;
  const { comparison: _hidden, skippedComparison: _skipped, ...rest } = summary;
  const skipped = skippedComparisonOf(run);
  return { ...rest, ...(skipped && { skippedComparison: skipped }) } as S;
}
