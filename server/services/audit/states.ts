/**
 * The traffic light per page and check (RANKH-91): how a recorded row reads,
 * and which of a run's states are worse than the last time they were judged.
 */

import * as stateRepo from "#server/repositories/audit-page-state.repo";

import type { CheckState } from "~~/shared/types/check-state";

/** Earlier runs searched for the last judged state of a page. */
export const WORSENING_LOOKBACK = 10;

type StateLists = { red: string[]; yellow: string[]; unchecked: string[] };

export function stateOf(
  row: StateLists,
  judgedChecks: readonly string[],
  checkId: string,
): CheckState {
  if (row.red.includes(checkId)) return "red";
  if (row.yellow.includes(checkId)) return "yellow";
  if (row.unchecked.includes(checkId)) return "unchecked";
  // A check this run did not know about was not judged.
  return judgedChecks.includes(checkId) ? "green" : "unchecked";
}

export type Worsened = {
  url: string;
  checkId: string;
  state: "red" | "yellow";
  /** `null`: the page was never judged by this check before. */
  previous: "green" | "yellow" | null;
};

const RANK = { green: 0, yellow: 1, red: 2 } as const;

export type RecordedRun = {
  judgedChecks: readonly string[];
  rows: ReadonlyMap<string, StateLists>;
};

/**
 * `earlier` is newest first. A state is worse when it ranks above the last one
 * the same page had for the same check. Without any earlier state only a red
 * one counts: a critical problem on a new page is news, a hint is not.
 */
export function findWorsened(
  current: RecordedRun,
  earlier: RecordedRun[],
): Worsened[] {
  if (earlier.length === 0) return [];
  const worsened: Worsened[] = [];

  for (const [url, row] of current.rows) {
    for (const state of ["red", "yellow"] as const) {
      for (const checkId of row[state]) {
        let previous: "green" | "yellow" | "red" | null = null;
        for (const run of earlier) {
          const old = run.rows.get(url);
          if (!old) continue;
          const found = stateOf(old, run.judgedChecks, checkId);
          if (found !== "unchecked") {
            previous = found;
            break;
          }
        }
        if (previous === "red") continue;
        if (
          previous === null ? state === "red" : RANK[state] > RANK[previous]
        ) {
          worsened.push({ url, checkId, state, previous });
        }
      }
    }
  }
  return worsened;
}

const byUrl = (rows: stateRepo.AuditPageStateRow[], runId: number) =>
  new Map(rows.filter((row) => row.runId === runId).map((r) => [r.url, r]));

/** What `run` made worse, compared with the recorded runs before it. */
export async function worsenedInRun(run: {
  id: number;
  projectId: number;
  judgedChecks: string[] | null;
}): Promise<Worsened[]> {
  if (!run.judgedChecks) return [];
  const rows = (await stateRepo.listByRuns([run.id])).filter(
    (row) => row.red.length > 0 || row.yellow.length > 0,
  );
  if (rows.length === 0) return [];

  const before = await stateRepo.listRecordedRuns({
    projectId: run.projectId,
    beforeRunId: run.id,
    limit: WORSENING_LOOKBACK,
  });
  const old = await stateRepo.listByRuns(
    before.map((entry) => entry.id),
    rows.map((row) => row.url),
  );

  return findWorsened(
    { judgedChecks: run.judgedChecks, rows: byUrl(rows, run.id) },
    before.map((entry) => ({
      judgedChecks: entry.judgedChecks,
      rows: byUrl(old, entry.id),
    })),
  );
}
