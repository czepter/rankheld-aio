import * as projectRepo from "#server/repositories/project.repo";
import * as syncEventRepo from "#server/repositories/sync-event.repo";
import { resolveTeamScope } from "#server/services/teams/access";
import type {
  UserActivityArea,
  UserActivityItem,
  UserActivityResponse,
} from "~~/shared/types/user-activity";

export const ACTIVITY_LIMIT = 5;

/** Event type to what the start page says; any other type is not listed. */
export const ACTIVITY_PHRASES: Record<
  string,
  { area: UserActivityArea; what: string }
> = {
  "gsc-backfill-complete": {
    area: "search-console",
    what: "Verlauf abgerufen",
  },
  "gsc-incremental-complete": {
    area: "search-console",
    what: "Daten aktualisiert",
  },
  "serp-measurement-complete": { area: "serp", what: "Rankings aktualisiert" },
  "serp-measurement-failed": { area: "serp", what: "Messung fehlgeschlagen" },
  "page-discovery": { area: "onpage", what: "Seiten erfasst" },
  "page-status-check-complete": { area: "onpage", what: "Seiten geprüft" },
  "cwv-run": { area: "onpage", what: "Core Web Vitals gemessen" },
  "cwv-scheduled-complete": {
    area: "onpage",
    what: "Core Web Vitals gemessen",
  },
};

/**
 * The user's newest events over their accessible properties (or one team's
 * properties when `teamCuid` is given), never anyone else's.
 */
export async function getUserActivity(
  userId: string,
  teamCuid?: string,
): Promise<UserActivityResponse> {
  const teamId = await resolveTeamScope(userId, teamCuid);
  const projects = await projectRepo.listForMember(userId, teamId);
  if (projects.length === 0) return { items: [] };

  const byId = new Map(
    projects.map((project) => [
      project.id,
      { id: project.cuid, name: project.name },
    ]),
  );
  const rows = await syncEventRepo.listRecentByProjectIds(
    [...byId.keys()],
    Object.keys(ACTIVITY_PHRASES),
    ACTIVITY_LIMIT,
  );

  const items: UserActivityItem[] = [];
  for (const row of rows) {
    const phrase = ACTIVITY_PHRASES[row.type];
    const project = byId.get(row.projectId);
    if (!phrase || !project) continue;
    items.push({
      at: row.createdAt.toISOString(),
      project,
      area: phrase.area,
      what: phrase.what,
    });
  }
  return { items };
}
