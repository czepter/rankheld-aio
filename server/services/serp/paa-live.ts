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
import { ServiceError } from "#server/services/errors";
import {
  agreedCeiling,
  shownEstimate,
} from "#server/services/spend/owner-amounts";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";
import { projectDomain } from "./constants";
import { paaQuestionsOf } from "./paa-answer";
import { recordPaaLookup } from "./paa-lookups";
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

type LookupInput = {
  userId: string;
  projectCuid: string;
  keyword: string;
  locationCode?: number;
  languageCode?: string;
  device?: SerpKeywordDevice;
  clickDepth: number;
};

/**
 * What a lookup would cost, and whether the cache already holds it. No
 * provider call, no write, no lookup used. A market the reference lists do
 * not know is a 400, as the paid route would refuse it.
 */
export async function estimatePaaLookup(input: LookupInput) {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.spend",
  );
  const resolved = await resolveMcpSerpUnit(project, input);
  if (resolved.status !== "ok") {
    throw new ServiceError(400, "Unknown market", { code: resolved.status });
  }
  const { unit } = resolved;
  const preview = await fetchPaaLive.estimate(
    {
      actor: input.userId,
      projectCuid: input.projectCuid,
      feature: "paa_live",
    },
    {
      keyword: normalizeSerpKeyword(input.keyword),
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
      device: unit.device,
      clickDepth: input.clickDepth,
    },
  );
  return {
    ...(await shownEstimate(input.userId, preview)),
    cached: preview.cached,
    usedToday: await readLookups(input.userId),
    dailyLimit: PAA_DAILY_LIMIT,
  };
}

/**
 * The "people also ask" questions of one search term, fetched now through the
 * provider gateway: the answer is cached for the project (a repeat inside the
 * lifetime costs nothing and is marked `cached`), and every billed lookup is
 * written to the cost ledger. Nothing is tracked or stored beyond that.
 */
export async function fetchPaaLookup(
  input: LookupInput & {
    /** Refuse when the estimated worst case is above this amount. */
    maxCostUsd?: number;
    /** From a caller who may not see amounts: the server's estimate is the ceiling. */
    confirmed?: boolean;
  },
) {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.spend",
  );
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
      { maxCostUsd: input.maxCostUsd, confirmed: input.confirmed },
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

  const questions = paaQuestionsOf(serp.featureItems, domain, ownProfiles);
  // A repeat from the cache adds nothing to what the lookup cost.
  const searchCuid = await recordPaaLookup({
    projectId: project.id,
    userId: input.userId,
    params,
    locationName: location?.locationName ?? null,
    questionCount: questions.length,
    costUsd: result.cached ? 0 : result.costUsd,
    answerKey: result.answerKey,
  });

  return {
    status: "ok" as const,
    keyword,
    locationCode: unit.locationCode,
    locationName: location?.locationName ?? null,
    languageCode: unit.languageCode,
    device: unit.device,
    questions,
    searchCuid,
    // Null while owners may not see amounts.
    costUsd: (await amountsVisibleTo(input.userId)) ? result.costUsd : null,
    cached: result.cached,
    fetchedAt: result.fetchedAt.toISOString(),
    usedToday: used,
    dailyLimit: PAA_DAILY_LIMIT,
  };
}
