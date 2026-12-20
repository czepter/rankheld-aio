import * as pageComparisonRepo from "#server/repositories/page-comparison.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  listDirectoryDomains,
  normalizeDomain,
} from "#server/services/serp/competitors";
import { projectDomain } from "#server/services/serp/constants";
import { annotateOwnProfiles } from "#server/services/serp/ranking-shapes";
import type {
  ComparisonCandidatesDto,
  ComparisonOwnOption,
  ComparisonSerpCandidate,
} from "~~/shared/types/page-comparison";
import { MAX_COMPARISON_RIVALS } from "~~/shared/types/page-comparison";
import { AGGREGATOR_DOMAIN_BLOCKLIST } from "~~/shared/utils/aggregator-domain-blocklist";
import {
  isSameOrSubdomain,
  sameUrl,
} from "~~/shared/utils/page-comparison-url";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

import {
  MAX_QUEUED_COMPARISONS,
  PAGE_COMPARISON_DAILY_CAP,
  startOfUtcDay,
} from "./limits";
import { loadLatestSerp } from "./serp-context";

type RivalCandidate = Pick<
  ComparisonSerpCandidate,
  "rank" | "url" | "tracked" | "aggregator" | "directory" | "own"
>;

/**
 * The pages to offer as rivals: the best-ranked pages of tracked competitors,
 * filled up with the best-ranked pages that are neither own, an aggregator nor
 * a directory. Returns urls, at most MAX_COMPARISON_RIVALS.
 */
export function selectRivals(items: readonly RivalCandidate[]): string[] {
  const ordered = [...items].sort((a, b) => a.rank - b.rank);
  const chosen: string[] = [];

  for (const item of ordered) {
    if (chosen.length >= MAX_COMPARISON_RIVALS) break;
    if (item.tracked !== null && !item.own) chosen.push(item.url);
  }
  for (const item of ordered) {
    if (chosen.length >= MAX_COMPARISON_RIVALS) break;
    if (item.own || item.aggregator || item.directory) continue;
    if (chosen.includes(item.url)) continue;
    chosen.push(item.url);
  }
  return chosen;
}

type OwnItem = { url: string; rank: number; title: string };

/** Own pages of the SERP in rank order (the best is the ranking one), plus the keyword's target page. */
export function buildOwnOptions(
  ownItems: readonly OwnItem[],
  targetUrl: string | null,
): { options: ComparisonOwnOption[]; defaultUrl: string | null } {
  const options: ComparisonOwnOption[] = [];
  const isTarget = (url: string) =>
    targetUrl !== null && sameUrl(url, targetUrl);

  for (const item of [...ownItems].sort((a, b) => a.rank - b.rank)) {
    if (options.some((option) => sameUrl(option.url, item.url))) continue;
    options.push({
      url: item.url,
      source: options.length === 0 ? "ranking" : "duplicate",
      rank: item.rank,
      title: item.title,
      isTarget: isTarget(item.url),
    });
  }
  if (targetUrl && !options.some((option) => sameUrl(option.url, targetUrl))) {
    options.push({
      url: targetUrl,
      source: "target",
      rank: null,
      title: null,
      isTarget: true,
    });
  }

  const ranking = options.find((option) => option.source === "ranking");
  const target = options.find((option) => option.source === "target");
  return { options, defaultUrl: ranking?.url ?? target?.url ?? null };
}

export async function getComparisonCandidates(
  actor: Actor,
  projectCuid: string,
  keywordCuid: string,
  now: Date = new Date(),
): Promise<ComparisonCandidatesDto> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    project.id,
    keywordCuid,
  );
  if (!tracked) throw new ServiceError(404, "Keyword not found");
  const unit = await serpKeywordRepo.findById(tracked.serpKeywordId);
  if (!unit) throw new ServiceError(404, "Keyword not found");

  const [serp, ownProfiles, competitors, directories, used, queued, running] =
    await Promise.all([
      loadLatestSerp(project.id, tracked.serpKeywordId),
      projectRepo.findOwnProfileUrlsById(project.id),
      trackedCompetitorRepo.listByProject(project.id),
      listDirectoryDomains(project.id, project.rootUrl),
      pageComparisonRepo.countCreatedSince(project.id, startOfUtcDay(now)),
      pageComparisonRepo.countRunning(),
      pageComparisonRepo.findRunningByTrackedKeyword(project.id, tracked.id),
    ]);

  const ownDomain = projectDomain(project.rootUrl);
  const items = serp ? annotateOwnProfiles(serp.items, ownProfiles) : [];
  const trackedLabels = new Map(
    competitors.map((c) => [normalizeDomain(c.domain), c.label]),
  );
  const isListed = (domain: string, list: ReadonlySet<string>) =>
    [...list].some((entry) => isSameOrSubdomain(domain, entry));
  const aggregators = new Set<string>(AGGREGATOR_DOMAIN_BLOCKLIST);

  const candidates: ComparisonSerpCandidate[] = items.map((item) => {
    const domain = normalizeDomain(item.domain);
    return {
      rank: item.rank,
      url: item.url,
      domain,
      title: item.title,
      description: item.description ?? null,
      tracked: trackedLabels.has(domain)
        ? { label: trackedLabels.get(domain) ?? null }
        : null,
      directory: isListed(domain, directories),
      aggregator: isListed(domain, aggregators),
      own: isSameOrSubdomain(domain, ownDomain) || !!item.ownProfile,
      preselected: false,
    };
  });
  const preselected = new Set(selectRivals(candidates));
  for (const candidate of candidates) {
    candidate.preselected = preselected.has(candidate.url);
  }

  const ownItems = items
    .filter((item) =>
      isSameOrSubdomain(normalizeDomain(item.domain), ownDomain),
    )
    .map((item) => ({ url: item.url, rank: item.rank, title: item.title }));

  return {
    keyword: tracked.keyword,
    device: unit.device as SerpKeywordDevice,
    serpDate: serp?.date ?? null,
    own: buildOwnOptions(ownItems, tracked.targetPageUrl),
    serp: candidates,
    maxRivals: MAX_COMPARISON_RIVALS,
    dailyCap: { used, max: PAGE_COMPARISON_DAILY_CAP },
    queueBusy: queued >= MAX_QUEUED_COMPARISONS,
    running: running ? { id: running.cuid } : null,
  };
}
