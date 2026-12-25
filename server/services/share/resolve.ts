/**
 * The public side of share links: token to link, link to payload. The only
 * writes are the visit stamp; no job and no provider call starts here.
 */
import { getRedis } from "#server/infra/redis";
import * as shareLinkRepo from "#server/repositories/project-share-link.repo";
import { ServiceError } from "#server/services/errors";
import {
  MILESTONE_CACHE_WAIT_MS,
  withinWait,
} from "#server/services/milestones/cache";
import { projectDomain } from "#server/services/serp/constants";
import { SHARE_AREAS } from "~~/shared/types/share";
import { buildGroupView } from "./group-view";
import { buildKeywordView } from "./keyword-view";
import { buildOnpageView } from "./onpage-view";
import { buildOverviewView } from "./overview-view";
import { buildSearchPerformanceView } from "./search-performance-view";
import { hashShareToken, isShareToken } from "./token";

import type { ResolvedShareLink } from "#server/repositories/project-share-link.repo";
import type {
  ShareArea,
  SharePayload,
  ShareProjectData,
} from "~~/shared/types/share";
import type { ShareViewContext } from "./context";

export const SHARE_CACHE_SECONDS = 60;
/** A visit is stamped at most once in this time. */
export const SHARE_STAMP_INTERVAL_MS = 60_000;

export type { ResolvedShareLink };

/**
 * The open link behind a token, or null for every dead state alike. Asked on
 * every request and never cached, so a revoke holds from the next one on.
 */
export async function findShareLink(
  token: string,
  now: Date = new Date(),
): Promise<ResolvedShareLink | null> {
  if (!isShareToken(token)) return null;
  return shareLinkRepo.findOpenByTokenSha256(hashShareToken(token), now);
}

/** Where built payloads are kept. Redis in production. */
export interface ShareCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

const redisShareCache: ShareCache = {
  get: (key) => getRedis().get(key),
  async set(key, value, ttlSeconds) {
    await getRedis().set(key, value, "EX", ttlSeconds);
  },
};

/** Per link and, for a project link, per area. */
export const shareCacheKey = (linkCuid: string, area?: ShareArea) =>
  area ? `share:payload:${linkCuid}:${area}` : `share:payload:${linkCuid}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

type AreaSelection = { areas: ShareArea[]; area: ShareArea };

/**
 * The area a project link answers: the asked one when it is shared, else the
 * first shared one. Null for the other views, which ignore what is asked.
 */
function selectArea(
  { link }: ResolvedShareLink,
  asked: string | undefined,
): AreaSelection | null {
  if (link.view !== "project") return null;
  const areas = SHARE_AREAS.filter((area) => link.areas?.includes(area));
  const area = areas.find((entry) => entry === asked) ?? areas[0];
  return area ? { areas, area } : null;
}

/**
 * What a project link still says when building its area fails, so that the page
 * can draw its tabs. Null for the other views.
 */
export function shareFailureData(
  resolved: ResolvedShareLink,
  asked: string | undefined,
): (AreaSelection & { projectDomain: string }) | null {
  const selection = selectArea(resolved, asked);
  return (
    selection && {
      areas: selection.areas,
      area: selection.area,
      projectDomain: projectDomain(resolved.rootUrl),
    }
  );
}

async function buildProjectArea(
  context: ShareViewContext,
  { areas, area }: AreaSelection,
): Promise<{ updatedAt: string | null; data: ShareProjectData }> {
  switch (area) {
    case "search_performance": {
      const view = await buildSearchPerformanceView(context);
      return {
        updatedAt: view.updatedAt,
        data: { areas, area, search: view.data },
      };
    }
    case "serp_tracking": {
      const view = await buildOverviewView(context);
      return {
        updatedAt: view.updatedAt,
        data: { areas, area, serp: view.data },
      };
    }
    case "onpage": {
      const view = await buildOnpageView(context);
      return {
        updatedAt: view.updatedAt,
        data: { areas, area, onpage: view.data },
      };
    }
  }
}

async function buildPayload(
  { link, projectCuid, rootUrl }: ResolvedShareLink,
  now: Date,
  selection: AreaSelection | null,
): Promise<SharePayload> {
  const context: ShareViewContext = {
    projectId: link.projectId,
    projectCuid,
    rootUrl,
    domain: projectDomain(rootUrl),
    periodDays: link.periodDays,
    from: isoDay(new Date(now.getTime() - (link.periodDays - 1) * DAY_MS)),
    to: isoDay(now),
    now,
  };
  const envelope = (updatedAt: string | null) => ({
    projectDomain: context.domain,
    periodDays: context.periodDays,
    from: context.from,
    to: context.to,
    updatedAt,
    locale: link.locale,
  });

  /* The table's check keeps the target column in step with the view. */
  switch (link.view) {
    case "serp_keyword": {
      const view = await buildKeywordView(context, link.trackedKeywordId!);
      return {
        view: link.view,
        ...envelope(view.updatedAt),
        data: view.data,
      };
    }
    case "serp_group": {
      const view = await buildGroupView(context, link.trackedKeywordGroupId!);
      return {
        view: link.view,
        ...envelope(view.updatedAt),
        data: view.data,
      };
    }
    case "serp_overview": {
      const view = await buildOverviewView(context);
      return {
        view: link.view,
        ...envelope(view.updatedAt),
        data: view.data,
      };
    }
    case "project": {
      if (!selection) throw new ServiceError(404, "Share link not found");
      const view = await buildProjectArea(context, selection);
      return {
        view: link.view,
        ...envelope(view.updatedAt),
        data: view.data,
      };
    }
    default:
      throw new ServiceError(404, "Share link not found");
  }
}

/**
 * Builds under way, per cache key. Visitors who miss the cache together share one
 * build: the route is public and a build is expensive, also while Redis is down.
 */
const runningBuilds = new Map<string, Promise<SharePayload | null>>();

function buildAndCache(
  resolved: ResolvedShareLink,
  now: Date,
  cache: ShareCache,
  selection: AreaSelection | null,
  key: string,
): Promise<SharePayload | null> {
  const running = runningBuilds.get(key);
  if (running) return running;

  const build = (async () => {
    let payload: SharePayload;
    try {
      payload = await buildPayload(resolved, now, selection);
    } catch (error) {
      if (error instanceof ServiceError && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
    const text = JSON.stringify(payload);
    void withinWait(
      () => cache.set(key, text, SHARE_CACHE_SECONDS),
      MILESTONE_CACHE_WAIT_MS,
    );
    return payload;
  })().finally(() => runningBuilds.delete(key));
  runningBuilds.set(key, build);
  return build;
}

/**
 * The payload of an open link, from a 60 second cache per link (and area) when
 * Redis answers, else built now. Stamps the visit. Null when the target vanished
 * while the payload was built (a builder's 404).
 */
export async function getSharePayload(
  resolved: ResolvedShareLink,
  deps: { now?: Date; cache?: ShareCache; area?: string } = {},
): Promise<SharePayload | null> {
  const now = deps.now ?? new Date();
  const cache = deps.cache ?? redisShareCache;
  const selection = selectArea(resolved, deps.area);
  const key = shareCacheKey(resolved.link.cuid, selection?.area);

  let payload: SharePayload | null = null;
  const hit = await withinWait(() => cache.get(key), MILESTONE_CACHE_WAIT_MS);
  if (hit !== null) {
    try {
      payload = JSON.parse(hit) as SharePayload;
    } catch {
      // Read as a miss.
    }
  }
  payload ??= await buildAndCache(resolved, now, cache, selection, key);
  if (!payload) return null;

  await shareLinkRepo.touchLastAccessed(
    resolved.link.id,
    now,
    new Date(now.getTime() - SHARE_STAMP_INTERVAL_MS),
  );
  return payload;
}
