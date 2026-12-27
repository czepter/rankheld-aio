import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import {
  buildTrackedKeywordDtos,
  pickLatestTwo,
  type PickRankingPair,
  type RankingRow,
} from "#server/services/serp/list";
import { subtractDaysIso } from "#server/utils/date-window";
import { isLossConfirmable } from "~~/shared/utils/serp-coverage";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import {
  ALERT_LOOKBACK_DAYS,
  decideAlertComparison,
  type AlertDecision,
  type AlertRow,
} from "./alert-freshness";
import { ALERT_MAX_POSITION } from "./alert-rules";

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
   * `evaluate`. Ineligible days are left out: a missing rank in a list that
   * ended early is unknown, not a loss, and would read as a jump.
   */
  history: (number | null)[];
};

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
    // Alert rules read position/change/competitors and `searchVolume`, never
    // keyword groups, page rows, or DataForSEO location names.
    includeGroups: false,
    includePages: false,
    includeLocations: false,
    includeVolumes: true,
    // Competitor overtake alerts only fire for evaluated rows ranked within
    // `ALERT_MAX_POSITION` that also have a previous rank to confirm the
    // crossing (`alert-rules.ts`). Skip top-100 JSONB reads for all others.
    competitorPairFilter: (tracked, pair) =>
      decisions.get(tracked.id)?.kind === "evaluate" &&
      pair.current?.own.rank != null &&
      pair.current.own.rank <= ALERT_MAX_POSITION &&
      pair.previous?.own.rank != null,
    pick: async (serpKeywordIds) => {
      const openTasks =
        await serpTaskLogRepo.findOpenSerpKeywordIds(serpKeywordIds);
      const busyUnits = new Set(openTasks.map((t) => t.serpKeywordId));

      const pick: PickRankingPair = (rowsNewestFirst, tracked) => {
        const rows: AlertRankingRow[] = rowsNewestFirst.map((row) => ({
          ...row,
          // Strict: a list short of the measurement depth gets no recheck,
          // so a loss read from it would be unconfirmed (RANKH-169).
          eligible: isLossConfirmable(row.own.rank, row.coverage),
        }));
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
