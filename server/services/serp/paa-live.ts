import { componentLogger } from "#server/infra/logger";
import { getRedis } from "#server/infra/redis";
import * as projectRepo from "#server/repositories/project.repo";
import { getLocationByCode } from "#server/services/dataforseo/reference-data";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  DataForSeoSerpProvider,
  applyGotoResolutions,
  collectGotoUrls,
  getTaskStatus,
  parseSerpPayload,
} from "#server/workers/lib/serp/dataforseo";
import { isOwnSerpSource } from "~~/shared/utils/own-profiles";
import {
  normalizeSerpKeyword,
  type SerpKeywordDevice,
} from "~~/shared/utils/serp-keyword-normalize";
import { projectDomain } from "./constants";
import { resolveMcpSerpUnit } from "./mcp-keywords";

const log = componentLogger("paaLive");

/** Billed live lookups per user and UTC day. */
export const PAA_DAILY_LIMIT = 100;

const TASK_OK = 20000;
const TASK_NO_RESULTS = 40102;

/**
 * Takes one lookup out of today's allowance and returns how many are used.
 * Counted before the request, so parallel calls cannot overshoot and a failed
 * request counts too. Without Redis this throws: no counter, no spending.
 */
async function reserveLookup(userId: string): Promise<number> {
  const key = `paa-live:${userId}:${new Date().toISOString().slice(0, 10)}`;
  const redis = getRedis();
  const used = await redis.incr(key);
  await redis.expire(key, 2 * 24 * 60 * 60);
  return used;
}

/** Google's redirect links name google.com as the source; resolving is free. */
async function resolveRedirects(
  provider: DataForSeoSerpProvider,
  payload: unknown,
): Promise<unknown> {
  const urls = collectGotoUrls(payload);
  if (urls.length === 0) return payload;
  try {
    return applyGotoResolutions(payload, await provider.resolveGotoUrls(urls))
      .payload;
  } catch (error) {
    // The questions are paid for; unresolved sources are better than none.
    log.warn({ err: error }, "could not resolve PAA source redirects");
    return payload;
  }
}

/**
 * The "people also ask" questions of one search term, fetched now. Nothing is
 * tracked or stored.
 */
export async function fetchPaaForMcp(input: {
  userId: string;
  projectCuid: string;
  keyword: string;
  locationCode?: number;
  languageCode?: string;
  device?: SerpKeywordDevice;
  clickDepth: number;
}) {
  const project = await requireOwnedProject(input.userId, input.projectCuid);
  const resolved = await resolveMcpSerpUnit(project, input);
  if (resolved.status !== "ok") return resolved;
  const { unit } = resolved;

  const used = await reserveLookup(input.userId);
  if (used > PAA_DAILY_LIMIT) {
    return {
      status: "daily_limit_reached" as const,
      dailyLimit: PAA_DAILY_LIMIT,
      note: "The allowance resets at 00:00 UTC.",
    };
  }

  const keyword = normalizeSerpKeyword(input.keyword);
  const provider = new DataForSeoSerpProvider();
  const payload = await provider.fetchPaaLive({
    keyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    device: unit.device,
    clickDepth: input.clickDepth,
  });

  const task = getTaskStatus(payload);
  if (task.statusCode !== TASK_OK && task.statusCode !== TASK_NO_RESULTS) {
    log.warn({ ...task }, "PAA live lookup failed");
    return {
      status: "provider_error" as const,
      providerStatusCode: task.statusCode,
      usedToday: used,
      dailyLimit: PAA_DAILY_LIMIT,
    };
  }

  const serp = parseSerpPayload(await resolveRedirects(provider, payload));
  log.info(
    { userId: input.userId, costUsd: serp.cost, usedToday: used },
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
    costUsd: serp.cost,
    usedToday: used,
    dailyLimit: PAA_DAILY_LIMIT,
  };
}
