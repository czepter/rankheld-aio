import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as projectSitemapRepo from "#server/repositories/project-sitemap.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import { loadPageGroupsWithRules } from "#server/services/groups/page-group-metrics";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  filterPagesByRuleNodes,
  toPageGroupRuleNodes,
} from "~~/shared/utils/page-group-match";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";
import {
  ONPAGE_EVENT_PERIOD_DAYS,
  type OnpageEvent,
  type OnpageEventPeriodDays,
  type OnpageEventsResponse,
} from "~~/shared/types/onpage-events";

import type { Actor } from "#server/services/context";

import { countEvents, deriveEvents, historyStart } from "./derive";
import type { SitemapChangeSource } from "./derive-sitemaps";

/** More rows than a reader scrolls; the counts still cover everything. */
export const EVENT_LIMIT = 1000;

/** URLs listed per side of a sitemap change. The counts are exact. */
const SAMPLE_URLS = 8;

/** Changes that get a URL list; older ones show their counts only. */
const EXPANDED_CHANGES = 30;

/** A crawl writes its membership rows within moments of its fetch event. */
const CRAWL_WINDOW_MS = 15 * 60_000;

export type OnpageEventsOptions = {
  days: number;
  /** A page group's cuid; only that group's pages are listed. */
  groupCuid?: string | null;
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

async function attachUrlLists(
  projectId: number,
  events: OnpageEvent[],
  changes: readonly SitemapChangeSource[],
) {
  const byId = new Map(events.map((event) => [event.id, event]));
  const wanted = changes
    .map((change) => ({ change, event: byId.get(change.eventId) }))
    .filter(
      (entry): entry is { change: SitemapChangeSource; event: OnpageEvent } =>
        Boolean(entry.event),
    )
    .sort((a, b) => b.change.fetchMs - a.change.fetchMs)
    .slice(0, EXPANDED_CHANGES);

  await Promise.all(
    wanted.map(async ({ change, event }) => {
      const window = (ms: number) => ({
        fromMs: ms,
        toMs: ms + CRAWL_WINDOW_MS,
      });
      const { added, removed } =
        await sitemapEventRepo.listMembershipChangesForCrawl(
          projectId,
          change.sitemapId,
          window(change.fetchMs),
          change.previousOkMs === null ? null : window(change.previousOkMs),
          SAMPLE_URLS,
        );
      event.data = { ...event.data, addedUrls: added, removedUrls: removed };
    }),
  );
}

export async function getOnpageEvents(
  actor: Actor,
  projectCuid: string,
  options: OnpageEventsOptions,
): Promise<OnpageEventsResponse> {
  const project = await requireOwnedProject(actor, projectCuid);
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
  if (options.groupCuid) {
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

  const [statusRows, signalRows, vitalRows, fetchRows] = await Promise.all([
    pageRepo.listStatusTransitions(project.id, since),
    pageRepo.listSignalTransitions(project.id, since),
    cwvRunRepo.listVitalsTransitions(project.id, since),
    sitemapEventRepo.listFetchEventsSince(project.id, since),
  ]);

  /* A sitemap the user ignored or removed is no longer theirs to watch. */
  const unwatched = new Set(
    decisions
      .filter((decision) => decision.state !== "active")
      .map((decision) => decision.url),
  );

  const derived = deriveEvents({
    now,
    days,
    pages,
    statusRows,
    signalRows,
    vitalRows,
    fetchRows: fetchRows.filter((row) => !unwatched.has(row.sitemapId)),
    sitemapCuid: (url) => projectSitemapCuid(projectCuid, url),
    pageCuids,
  });

  const events = derived.current.slice(0, limit);
  await attachUrlLists(project.id, events, derived.changes);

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
