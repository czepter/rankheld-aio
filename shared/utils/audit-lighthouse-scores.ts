import type { AuditSummary } from "../types/audit";
import type { LighthouseDevice } from "../types/lighthouse";

type ScoredRun = { summary: AuditSummary | null };

/** Mean performance score of a device, from the averages or the older field. */
export const performanceScore = (
  run: ScoredRun | null,
  device: LighthouseDevice,
): number | null => {
  const lighthouse = run?.summary?.lighthouse;
  return (
    lighthouse?.averages?.[device]?.performance ??
    lighthouse?.averageScore?.[device] ??
    null
  );
};

/** The newest run with a score on either device. */
export const measuredRun = <T extends ScoredRun>(runs: readonly T[]) =>
  runs.find(
    (run) =>
      performanceScore(run, "mobile") !== null ||
      performanceScore(run, "desktop") !== null,
  ) ?? null;
