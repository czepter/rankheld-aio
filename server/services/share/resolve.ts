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
import { buildGroupView } from "./group-view";
import { buildKeywordView } from "./keyword-view";
import { buildOverviewView } from "./overview-view";
import { hashShareToken, isShareToken } from "./token";

import type { ResolvedShareLink } from "#server/repositories/project-share-link.repo";
import type { SharePayload } from "~~/shared/types/share";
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

export const shareCacheKey = (linkCuid: string) => `share:payload:${linkCuid}`;

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

async function buildPayload(
  { link, projectCuid, rootUrl }: ResolvedShareLink,
  now: Date,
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
    default:
      throw new ServiceError(404, "Share link not found");
  }
}

/**
 * Builds under way, per link. Visitors who miss the cache together share one
 * build: the route is public and a build is expensive, also while Redis is down.
 */
const runningBuilds = new Map<string, Promise<SharePayload | null>>();

function buildAndCache(
  resolved: ResolvedShareLink,
  now: Date,
  cache: ShareCache,
): Promise<SharePayload | null> {
  const { cuid } = resolved.link;
  const running = runningBuilds.get(cuid);
  if (running) return running;

  const build = (async () => {
    let payload: SharePayload;
    try {
      payload = await buildPayload(resolved, now);
    } catch (error) {
      if (error instanceof ServiceError && error.statusCode === 404) {
        return null;
      }
      throw error;
    }
    const text = JSON.stringify(payload);
    void withinWait(
      () => cache.set(shareCacheKey(cuid), text, SHARE_CACHE_SECONDS),
      MILESTONE_CACHE_WAIT_MS,
    );
    return payload;
  })().finally(() => runningBuilds.delete(cuid));
  runningBuilds.set(cuid, build);
  return build;
}

/**
 * The payload of an open link, from a 60 second cache per link when Redis
 * answers, else built now. Stamps the visit. Null when the target vanished
 * while the payload was built (a builder's 404).
 */
export async function getSharePayload(
  resolved: ResolvedShareLink,
  deps: { now?: Date; cache?: ShareCache } = {},
): Promise<SharePayload | null> {
  const now = deps.now ?? new Date();
  const cache = deps.cache ?? redisShareCache;
  const key = shareCacheKey(resolved.link.cuid);

  let payload: SharePayload | null = null;
  const hit = await withinWait(() => cache.get(key), MILESTONE_CACHE_WAIT_MS);
  if (hit !== null) {
    try {
      payload = JSON.parse(hit) as SharePayload;
    } catch {
      // Read as a miss.
    }
  }
  payload ??= await buildAndCache(resolved, now, cache);
  if (!payload) return null;

  await shareLinkRepo.touchLastAccessed(
    resolved.link.id,
    now,
    new Date(now.getTime() - SHARE_STAMP_INTERVAL_MS),
  );
  return payload;
}
