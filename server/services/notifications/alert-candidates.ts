import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import {
  buildTrackedKeywordDtos,
  pickLatestTwo,
  type PickRankingPair,
  type RankingRow,
} from "#server/services/serp/list";
import { subtractDaysIso } from "#server/utils/date-window";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import {
  ALERT_LOOKBACK_DAYS,
  decideAlertComparison,
  type AlertDecision,
  type AlertRow,
} from "./alert-freshness";

/** A ranking row with what the freshness rule needs to know about it. */
export type AlertRankingRow = RankingRow & AlertRow;

export type AlertCandidate = {
  trackedKeywordId: number;
  decision: AlertDecision<AlertRankingRow>;
  /**
   * Built from the decision's pair (`current` against `baseline`) when the
   * decision is `evaluate`; otherwise the listing's pair, and not used.
   */
  dto: TrackedKeywordDto;
  /**
   * Own ranks (null: not found) of the eligible rows up to and including the
   * decision's current measurement, newest first. Empty unless the decision is
   * `evaluate`. Ineligible days are left out: a `partial` row's missing rank
   * is a shallow fetch, not a loss, and would read as a jump.
   */
  history: (number | null)[];
};

/** Measurement statuses whose ranking row may be compared. */
const ELIGIBLE_STATUSES = new Set(["ok", "unknown_legacy"]);

/**
 * Every tracking of a project with its alert decision (alert-freshness.ts) and
 * the DTO the alert rules run on. The DTO comes from the same builder as the
 * listing, only the pair differs, so position, change and competitor state
 * mean the same thing in the mail as on the page.
 */
export async function loadAlertCandidates(
  projectId: number,
  domain: string,
  now: Date,
): Promise<AlertCandidate[]> {
  const runDay = now.toISOString().slice(0, 10);
  const sinceDate = subtractDaysIso(runDay, ALERT_LOOKBACK_DAYS);
  const decisions = new Map<number, AlertDecision<AlertRankingRow>>();
  const histories = new Map<number, (number | null)[]>();

  const built = await buildTrackedKeywordDtos(projectId, domain, {
    sinceDate,
    pick: async (serpKeywordIds) => {
      const [measurements, openTasks] = await Promise.all([
        serpMeasurementRepo.listByUnitsInRange(
          serpKeywordIds,
          sinceDate,
          runDay,
          projectId,
        ),
        serpTaskLogRepo.findOpenSerpKeywordIds(serpKeywordIds),
      ]);
      const statusByUnitDay = new Map(
        measurements.map((m) => [`${m.serpKeywordId}:${m.date}`, m.status]),
      );
      const busyUnits = new Set(openTasks.map((t) => t.serpKeywordId));

      const pick: PickRankingPair = (rowsNewestFirst, tracked) => {
        const rows: AlertRankingRow[] = rowsNewestFirst.map((row) => {
          const status = statusByUnitDay.get(
            `${row.serpKeywordId}:${row.date}`,
          );
          return {
            ...row,
            eligible: status === undefined || ELIGIBLE_STATUSES.has(status),
          };
        });
        const decision = decideAlertComparison({
          rowsNewestFirst: rows,
          marker: tracked.alertEvaluatedThrough,
          active: tracked.active,
          activatedAt: tracked.activatedAt,
          unitBusy: busyUnits.has(tracked.serpKeywordId),
          now,
        });
        decisions.set(tracked.id, decision);
        if (decision.kind === "evaluate") {
          const currentDate = decision.current.date;
          histories.set(
            tracked.id,
            rows
              .filter((row) => row.eligible && row.date <= currentDate)
              .map((row) => row.own.rank),
          );
        }
        return decision.kind === "evaluate"
          ? { current: decision.current, previous: decision.baseline }
          : pickLatestTwo(rowsNewestFirst, tracked);
      };
      return pick;
    },
  });

  return built.map(({ tracked, dto }) => ({
    trackedKeywordId: tracked.id,
    decision: decisions.get(tracked.id) ?? { kind: "none" },
    dto,
    history: histories.get(tracked.id) ?? [],
  }));
}
