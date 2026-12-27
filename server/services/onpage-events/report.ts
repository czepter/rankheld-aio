import * as auditFindingRepo from "#server/repositories/audit-finding.repo";
import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as gscSitemapEventRepo from "#server/repositories/gsc-sitemap-event.repo";
import * as pageInspectionRepo from "#server/repositories/page-inspection-event.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as projectRenderingEventRepo from "#server/repositories/project-rendering-event.repo";
import * as projectSitemapRepo from "#server/repositories/project-sitemap.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import { loadPageGroupsWithRules } from "#server/services/groups/page-group-metrics";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { sitemapUrlKey } from "#server/services/sitemaps/search-console";
import { mapWithConcurrency } from "#server/utils/concurrency";
import {
  filterPagesByRuleNodes,
  toPageGroupRuleNodes,
} from "~~/shared/utils/page-group-match";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";
import { ONPAGE_EVENT_THRESHOLDS as LIMITS } from "~~/shared/utils/onpage-event-thresholds";
import {
  ONPAGE_EVENT_PERIOD_DAYS,
  type OnpageEvent,
  type OnpageEventPeriodDays,
  type OnpageEventsResponse,
} from "~~/shared/types/onpage-events";

import type { Actor } from "#server/services/context";

import { countEvents, deriveEvents, historyStart } from "./derive";
import { deriveSitemapEvents, type SitemapUrlChange } from "./derive-sitemaps";

/** More rows than a reader scrolls; the counts still cover everything. */
export const EVENT_LIMIT = 1000;

/** URLs listed per side of a sitemap change. The counts are exact. */
const SAMPLE_URLS = 8;

/** Changes that get a URL list; older ones show their counts only. */
const EXPANDED_CHANGES = 30;

/** A crawl writes its membership rows within moments of its fetch event. */
const CRAWL_WINDOW_MS = 15 * 60_000;

/** Bound concurrent hypertable scans while preserving per-crawl chunk pruning. */
const MEMBERSHIP_CHANGE_CONCURRENCY = 3;

export type OnpageEventsOptions = {
  days: number;
  /** A page group's cuid; only that group's pages are listed. */
  groupCuid?: string | null;
  /** A page's cuid; only that page's events are listed. */
  pageCuid?: string | null;
  /** 0 returns the counts alone. */
  limit?: number;
  now?: Date;
};

export function parsePeriodDays(value: unknown): OnpageEventPeriodDays {
  const days = Number(value);
  return (ONPAGE_EVENT_PERIOD_DAYS as readonly number[]).includes(days)
    ? (days as OnpageEventPeriodDays)
    : 7;
}

/**
 * The URLs the newest sitemap changes added and removed, read through narrow
 * windows around each crawl. The same lists show on a change row and are set
 * against the pages' latest check.
 */
export async function readUrlChanges(
  projectId: number,
  fetchRows: Parameters<typeof deriveSitemapEvents>[0],
  sitemapCuid: (url: string) => string,
): Promise<SitemapUrlChange[]> {
  const { changes } = deriveSitemapEvents(fetchRows, sitemapCuid);
  const newest = [...changes]
    .sort((a, b) => b.fetchMs - a.fetchMs)
    .slice(0, Math.max(EXPANDED_CHANGES, LIMITS.sitemapConflictCrawls));

  const window = (ms: number) => ({ fromMs: ms, toMs: ms + CRAWL_WINDOW_MS });
  return mapWithConcurrency(
    newest,
    MEMBERSHIP_CHANGE_CONCURRENCY,
    async (source) => {
      const includeAdded = source.addedCount > 0;
      const includeRemoved = source.removedCount > 0;
      const { added, removed } =
        includeAdded || includeRemoved
          ? await sitemapEventRepo.listMembershipChangesForCrawl(
              projectId,
              source.sitemapId,
              window(source.fetchMs),
              source.previousOkMs === null ? null : window(source.previousOkMs),
              LIMITS.sitemapConflictUrls,
              { includeAdded, includeRemoved },
            )
          : { added: [], removed: [] };
      return {
        source,
        sitemapCuid: sitemapCuid(source.sitemapId),
        sitemapUrl: source.sitemapId,
        added,
        removed,
      };
    },
  );
}

/** Puts a sample of each shown change's URLs on its row. */
function attachUrlLists(
  events: OnpageEvent[],
  urlChanges: readonly SitemapUrlChange[],
) {
  const byId = new Map(events.map((event) => [event.id, event]));
  const shown = urlChanges
    .map((change) => ({ change, event: byId.get(change.source.eventId) }))
    .filter(
      (entry): entry is { change: SitemapUrlChange; event: OnpageEvent } =>
        Boolean(entry.event),
    )
    .sort((a, b) => b.change.source.fetchMs - a.change.source.fetchMs)
    .slice(0, EXPANDED_CHANGES);

  for (const { change, event } of shown) {
    event.data = {
      ...event.data,
      addedUrls: change.added.slice(0, SAMPLE_URLS),
      removedUrls: change.removed.slice(0, SAMPLE_URLS),
    };
  }
}

export async function getOnpageEvents(
  actor: Actor,
  projectCuid: string,
  options: OnpageEventsOptions,
): Promise<OnpageEventsResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const days = parsePeriodDays(options.days);
  const now = options.now ?? new Date();
  const limit = Math.min(
    Math.max(options.limit ?? EVENT_LIMIT, 0),
    EVENT_LIMIT,
  );
  const since = historyStart(now, days);

  const [pages, groups, decisions] = await Promise.all([
    pageRepo.listIdentitiesByProjectId(project.id),
    loadPageGroupsWithRules(project.id),
    projectSitemapRepo.findByProjectId(project.id),
  ]);

  let pageCuids: Set<string> | null = null;
  if (options.pageCuid) {
    if (!pages.some((page) => page.cuid === options.pageCuid)) {
      throw new ServiceError(404, "Page not found");
    }
    pageCuids = new Set([options.pageCuid]);
  } else if (options.groupCuid) {
    const group = groups.find((entry) => entry.cuid === options.groupCuid);
    if (!group) throw new ServiceError(404, "Page group not found");
    pageCuids = new Set(
      filterPagesByRuleNodes(
        pages.map((page) => ({
          id: page.cuid,
          url: page.url,
          title: page.title,
        })),
        toPageGroupRuleNodes(group.rules),
      ).matched.map((page) => page.id),
    );
  }

  const [
    statusRows,
    signalRows,
    vitalRows,
    failedRuns,
    responseRows,
    checkCounts,
    recoveryRows,
    renderingRows,
    auditRows,
    structuredDataRows,
    fetchRows,
    inspectionWindowRows,
    inspectionBaselineRows,
    gscSitemapRows,
  ] = await Promise.all([
    pageRepo.listStatusTransitions(project.id, since),
    pageRepo.listSignalTransitions(project.id, since),
    cwvRunRepo.listVitalsTransitions(project.id, since),
    cwvRunRepo.listFailedRuns(project.id, since),
    pageRepo.listResponseTimeShifts(project.id, since),
    pageRepo.listCheckCounts(project.id, since),
    pageRepo.listContentRecoveries(project.id, since),
    projectRenderingEventRepo.listSince(project.id, since),
    auditFindingRepo.listNewFindingCounts(project.id, since),
    auditFindingRepo.listNewStructuredDataCounts(project.id, since),
    sitemapEventRepo.listFetchEventsSince(project.id, since),
    pageInspectionRepo.listReadingsSince(project.id, since),
    pageInspectionRepo.listBaselineReadings(project.id, since),
    gscSitemapEventRepo.listSince(project.id, since),
  ]);

  /*
   * A page inspected less often than the window is long has one reading in
   * it; its last reading from before the window is what it is compared to.
   * Events still need their later reading inside the window.
   */
  const inspectionRows = [...inspectionBaselineRows, ...inspectionWindowRows];

  /* A sitemap the user ignored or removed is no longer theirs to watch. */
  const unwatched = new Set(
    decisions
      .filter((decision) => decision.state !== "active")
      .map((decision) => decision.url),
  );

  /* Search Console paths are matched the way the sitemaps report matches them. */
  const unwatchedKeys = new Set([...unwatched].map(sitemapUrlKey));
  const watchedGscRows = gscSitemapRows.filter(
    (row) => !unwatchedKeys.has(sitemapUrlKey(row.path)),
  );

  const watchedFetches = fetchRows.filter(
    (row) => !unwatched.has(row.sitemapId),
  );
  const sitemapCuid = (url: string) => projectSitemapCuid(projectCuid, url);
  const urlChanges = await readUrlChanges(
    project.id,
    watchedFetches,
    sitemapCuid,
  );
  const stillListed = await sitemapEventRepo.listUrlsStillInSitemaps(
    project.id,
    urlChanges.flatMap((change) => change.removed),
    since,
  );

  const derived = deriveEvents({
    now,
    days,
    pages,
    statusRows,
    signalRows,
    vitalRows,
    failedRuns,
    responseRows,
    checkCounts,
    recoveryRows,
    renderingRows,
    auditRows,
    structuredDataRows,
    fetchRows: watchedFetches,
    inspectionRows,
    gscSitemapRows: watchedGscRows,
    sitemapUrlChanges: urlChanges,
    stillListed,
    sitemapCuid,
    pageCuids,
  });

  const events = derived.current.slice(0, limit);
  attachUrlLists(events, urlChanges);

  return {
    days,
    events,
    counts: countEvents(derived.current),
    previousCounts: countEvents(derived.previous),
    earliestDataDate: derived.earliestDataDate,
    groups: groups.map((group) => ({ cuid: group.cuid, name: group.name })),
    truncated: derived.current.length > events.length && limit > 0,
  };
}
