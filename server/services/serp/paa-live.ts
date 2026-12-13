import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import { componentLogger } from "#server/infra/logger";
import { getRedis } from "#server/infra/redis";
import * as projectRepo from "#server/repositories/project.repo";
import { getLocationByCode } from "#server/services/dataforseo/reference-data";
import { fetchPaaLive } from "#server/services/provider/calls/serp";
import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import { SpendLimitReachedError } from "#server/services/spend/errors";
import { agreedCeiling } from "#server/services/spend/owner-amounts";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { isOwnSerpSource } from "~~/shared/utils/own-profiles";
import {
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";
import { projectDomain } from "./constants";
import { resolveMcpSerpUnit } from "./mcp-keywords";

const log = componentLogger("paaLive");

/** Billed live lookups per user and UTC day. A cached answer is not billed. */
export const PAA_DAILY_LIMIT = 100;

function lookupKey(userId: string): string {
  return `paa-live:${userId}:${new Date().toISOString().slice(0, 10)}`;
}

/**
 * Takes one lookup out of today's allowance and returns how many are used.
 * Counted before the request, so parallel calls cannot overshoot and a failed
 * request counts too. Without Redis this throws: no counter, no spending.
 */
async function reserveLookup(userId: string): Promise<number> {
  const key = lookupKey(userId);
  const redis = getRedis();
  const used = await redis.incr(key);
  await redis.expire(key, 2 * 24 * 60 * 60);
  return used;
}

/** Puts a lookup back that never reached the provider. */
async function giveBackLookup(userId: string): Promise<void> {
  try {
    await getRedis().decr(lookupKey(userId));
  } catch (error) {
    log.warn({ err: error }, "PAA lookup could not be given back");
  }
}

/** Refused before anything was sent: nothing was billed, so nothing is used. */
function refusedBeforeSending(error: unknown): boolean {
  return (
    error instanceof SpendLimitReachedError ||
    error instanceof CostAboveMaxError ||
    (error instanceof ProviderError && error.code === "provider_not_configured")
  );
}

/** Today's count without using a lookup: what an answer from the cache reports. */
async function readLookups(userId: string): Promise<number> {
  const raw = await getRedis().get(lookupKey(userId));
  return raw === null ? 0 : Number(raw) || 0;
}

/**
 * The "people also ask" questions of one search term, fetched now through the
 * provider gateway: the answer is cached for the project (a repeat inside the
 * lifetime costs nothing and is marked `cached`), and every billed lookup is
 * written to the cost ledger. Nothing is tracked or stored beyond that.
 */
export async function fetchPaaForMcp(input: {
  userId: string;
  projectCuid: string;
  keyword: string;
  locationCode?: number;
  languageCode?: string;
  device?: SerpKeywordDevice;
  clickDepth: number;
  /** Refuse when the estimated worst case is above this amount. */
  maxCostUsd?: number;
}) {
  const project = await requireOwnedProject(input.userId, input.projectCuid);
  const resolved = await resolveMcpSerpUnit(project, input);
  if (resolved.status !== "ok") return resolved;
  const { unit } = resolved;

  const keyword = normalizeSerpKeyword(input.keyword);
  const ctx = {
    actor: input.userId,
    projectCuid: input.projectCuid,
    feature: "paa_live",
  } as const;
  const params = {
    keyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    device: unit.device,
    clickDepth: input.clickDepth,
  };

  // The allowance counts billed lookups. An answer the cache holds is free, so
  // it neither uses a lookup nor is refused by the limit.
  const preview = await fetchPaaLive.estimate(ctx, params);
  let used: number;
  if (preview.cached) {
    used = await readLookups(input.userId);
  } else {
    used = await reserveLookup(input.userId);
    if (used > PAA_DAILY_LIMIT) {
      return {
        status: "daily_limit_reached" as const,
        dailyLimit: PAA_DAILY_LIMIT,
        note: "The allowance resets at 00:00 UTC.",
      };
    }
  }

  let result;
  try {
    const maxCostUsd = await agreedCeiling(
      input.userId,
      { maxCostUsd: input.maxCostUsd },
      () => preview,
    );
    result = await fetchPaaLive(ctx, params, {
      ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
    });
  } catch (error) {
    if (!preview.cached && refusedBeforeSending(error)) {
      await giveBackLookup(input.userId);
    }
    if (error instanceof ProviderError && error.code === "provider_failed") {
      log.warn({ err: error }, "PAA live lookup failed");
      return {
        status: "provider_error" as const,
        providerStatusCode: error.providerStatusCode,
        usedToday: used,
        dailyLimit: PAA_DAILY_LIMIT,
      };
    }
    throw error;
  }

  const serp = result.data;
  log.info(
    {
      userId: input.userId,
      costUsd: result.costUsd,
      cached: result.cached,
      usedToday: used,
    },
    "PAA live lookup",
  );

  const domain = projectDomain(project.rootUrl ?? "");
  const ownProfiles = await projectRepo.findOwnProfileUrlsById(project.id);
  const location =
    resolved.location ?? (await getLocationByCode(unit.locationCode));

  return {
    status: "ok" as const,
    keyword,
    locationCode: unit.locationCode,
    locationName: location?.locationName ?? null,
    languageCode: unit.languageCode,
    device: unit.device,
    questions: serp.featureItems.flatMap((item) => {
      if (item.type !== "people_also_ask" || !item.question) return [];
      const source =
        item.domain || item.url
          ? { domain: item.domain, url: item.url, title: item.title }
          : null;
      return [
        {
          question: item.question,
          source,
          ownSource: source
            ? isOwnSerpSource(source, domain, ownProfiles)
            : null,
        },
      ];
    }),
    // Null while owners may not see amounts.
    costUsd: (await amountsVisibleTo(input.userId)) ? result.costUsd : null,
    cached: result.cached,
    fetchedAt: result.fetchedAt.toISOString(),
    usedToday: used,
    dailyLimit: PAA_DAILY_LIMIT,
  };
}
