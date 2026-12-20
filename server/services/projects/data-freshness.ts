import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import type { ProjectDataFreshness } from "#shared/types/data-freshness";

import type { Actor } from "#server/services/context";

/**
 * The lookup is bounded so it never scans the whole GSC hypertable; data older
 * than this counts as no data.
 */
const FRESHNESS_LOOKBACK_DAYS = 30;

/**
 * The newest Search Console data day of a project. This is deliberately not the
 * last sync time: Search Console lags by several days, so a sync from today says
 * nothing about how far the data reaches.
 */
export async function getProjectDataFreshness(
  actor: Actor,
  projectCuid: string,
  now = new Date(),
): Promise<ProjectDataFreshness> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  if (properties.length === 0) {
    return { gscDataThrough: null, gscConnected: false };
  }

  const today = now.toISOString().slice(0, 10);
  const gscDataThrough = await gscDailyRepo.latestDateInRange(
    properties.map((property) => property.id),
    subtractDaysIso(today, FRESHNESS_LOOKBACK_DAYS),
    today,
  );

  return { gscDataThrough, gscConnected: true };
}
