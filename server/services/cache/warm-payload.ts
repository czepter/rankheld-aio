import * as snapshotRepo from "#server/repositories/snapshot.repo";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";

import type { SystemContext } from "#server/services/context";
import type { ProjectRow } from "#server/repositories/project.repo";

const TOP_N = 10;

/**
 * Local-date-parts formatter, moved verbatim from cache-warm.ts.
 *
 * It reads getFullYear/getMonth/getDate, i.e. the *host* timezone, not UTC.
 * That matters: this programme has already had a bug from mixing host-local
 * and UTC clocks, worth -7,200,000 ms under Europe/Berlin. The behavior is
 * preserved rather than corrected here, and the integration project pins
 * TZ=UTC so the characterization test cannot drift with the developer's
 * machine.
 */
function toDateOnlyString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

/**
 * Midnight-local of `now`, formatted date-only — the `valid_for_date` the
 * snapshot reads below filter on.
 */
function validForDateOf(now: Date): string {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return toDateOnlyString(today);
}

/**
 * These are exposed as three separate loaders rather than one payload builder
 * on purpose. The processor publishes a progress event *between* the snapshot
 * read and the query read, and again before the page read; collapsing the
 * reads into a single call would reorder the observable effects its
 * characterization test asserts. The reads stay individually callable so the
 * processor keeps its original sequence, and the events stay in the processor,
 * where they belong.
 */
export async function findProjectForCacheWarm(
  system: SystemContext,
  projectId: number,
): Promise<ProjectRow | null> {
  return findProjectByIdAsSystem(system, projectId);
}

export async function loadLatestProjectSnapshots(
  projectId: number,
): Promise<snapshotRepo.ProjectSnapshotRow[]> {
  return snapshotRepo.latestProjectSnapshot(projectId);
}

export async function loadTopQueries(
  projectId: number,
  now: Date,
): Promise<snapshotRepo.QuerySnapshotRow[]> {
  return snapshotRepo.topQueriesByClicks(projectId, validForDateOf(now), TOP_N);
}

export async function loadTopPages(
  projectId: number,
  now: Date,
): Promise<snapshotRepo.PageSnapshotRow[]> {
  return snapshotRepo.topPagesByClicks(projectId, validForDateOf(now), TOP_N);
}
