/**
 * The traffic light over time (RANKH-91): the latest state of every reached
 * page, one page's states run by run, and one check's counts run by run.
 * States outlive the pruning of a run's pages and findings.
 */
import * as stateRepo from "#server/repositories/audit-page-state.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { stateOf } from "#server/services/audit/states";
import { PAGE_STATE_CHECKS } from "#server/services/audit/checks/registry";
import type {
  CheckHistory,
  PageHistory,
  PageStates,
  WebsiteCheckStates,
} from "~~/shared/types/check-state";

export const HISTORY_RUNS = 30;

export const runView = (run: { cuid: string; startedAt: Date | null }) => ({
  runId: run.cuid,
  startedAt: run.startedAt?.toISOString() ?? null,
});

/** `states` names every judged check; the light is its worst one. */
export function pageStates(
  row: stateRepo.AuditPageStateRow,
  judgedChecks: string[],
): PageStates {
  const states = Object.fromEntries(
    judgedChecks.map((id) => [id, stateOf(row, judgedChecks, id)]),
  );
  const light =
    row.red.length > 0
      ? "red"
      : row.yellow.length > 0
        ? "yellow"
        : judgedChecks.some((id) => states[id] === "green")
          ? "green"
          : "unchecked";
  return { url: row.url, light, states };
}

/** Every page of the last recorded run with its states. */
export async function getLatestStates(
  actor: Actor,
  projectCuid: string,
): Promise<WebsiteCheckStates> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const [run] = await stateRepo.listRecordedRuns({
    projectId: project.id,
    limit: 1,
  });
  if (!run) return { run: null, pages: [] };

  const rows = await stateRepo.listByRuns([run.id]);
  return {
    run: runView(run),
    pages: rows.map((row) => pageStates(row, run.judgedChecks)),
  };
}

/** One page over the recorded runs, newest first. Runs that missed it are left out. */
export async function getPageHistory(
  actor: Actor,
  projectCuid: string,
  url: string,
): Promise<PageHistory> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const runs = await stateRepo.listRecordedRuns({
    projectId: project.id,
    limit: HISTORY_RUNS,
  });
  const rows = new Map(
    (
      await stateRepo.listByRuns(
        runs.map((run) => run.id),
        [url],
      )
    ).map((row) => [row.runId, row]),
  );

  return {
    url,
    runs: runs.flatMap((run) => {
      const row = rows.get(run.id);
      return row
        ? [{ ...runView(run), ...pageStates(row, run.judgedChecks) }]
        : [];
    }),
  };
}

/** How many pages stood where for one check, per recorded run, newest first. */
export async function getCheckHistory(
  actor: Actor,
  projectCuid: string,
  checkId: string,
): Promise<CheckHistory> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  if (!PAGE_STATE_CHECKS.includes(checkId)) {
    throw new ServiceError(404, "Unknown check");
  }
  const runs = (
    await stateRepo.listRecordedRuns({
      projectId: project.id,
      limit: HISTORY_RUNS,
    })
  ).filter((run) => run.judgedChecks.includes(checkId));
  const counts = new Map(
    (
      await stateRepo.countByCheck(
        runs.map((run) => run.id),
        checkId,
      )
    ).map((row) => [row.runId, row]),
  );

  return {
    checkId,
    runs: runs.map((run) => {
      const { pages, red, yellow, unchecked } = counts.get(run.id) ?? {
        pages: 0,
        red: 0,
        yellow: 0,
        unchecked: 0,
      };
      return {
        ...runView(run),
        red,
        yellow,
        unchecked,
        green: pages - red - yellow - unchecked,
      };
    }),
  };
}
