import {
  checkUrl,
  UrlValidationError,
} from "#server/infra/outbound/url-policy";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { Actor } from "#server/services/context";
import { isUniqueViolation, ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import type { PageComparisonListItemDto } from "~~/shared/types/page-comparison";
import {
  comparisonHost,
  isSameOrSubdomain,
  normalizeComparisonUrl,
  sameUrl,
} from "~~/shared/utils/page-comparison-url";
import { SCORE_VERSION } from "~~/shared/utils/page-comparison-score";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";

import { COMPARISON_EXTRACTION_VERSION } from "./analysis/extract";
import { toListItem } from "./dto";
import { ComparisonUnavailableError } from "./errors";
import {
  MAX_QUEUED_COMPARISONS,
  PAGE_COMPARISON_DAILY_CAP,
  startOfUtcDay,
} from "./limits";
import { enqueuePageComparison, hasComparisonJob } from "./queue";
import {
  failStaleComparisons,
  failTimedOutComparisons,
  isPastEnqueueGrace,
  releaseComparisons,
} from "./stale";
import { buildSerpContext, loadLatestSerp, serpPageFor } from "./serp-context";

export type CreateComparisonInput = { ownUrl: string; rivalUrls: string[] };

const DAY_MS = 24 * 60 * 60_000;

function invalidUrl(field: string): ServiceError {
  return new ServiceError(400, "Invalid URL", { code: "invalid_url", field });
}

/** Normalises and checks the three kinds of URL refusal; throws a 400 `ServiceError` with a `code`. */
export async function validateComparisonUrls(
  project: { rootUrl: string },
  input: CreateComparisonInput,
  check: typeof checkUrl = checkUrl,
): Promise<{ own: string; rivals: string[] }> {
  const own = normalizeComparisonUrl(input.ownUrl);
  if (!own) throw invalidUrl("ownUrl");
  const rivals = input.rivalUrls.map((url, index) => {
    const normalized = normalizeComparisonUrl(url);
    if (!normalized) throw invalidUrl(`rivalUrls.${index}`);
    return normalized;
  });

  if (!isSameOrSubdomain(comparisonHost(own), projectDomain(project.rootUrl))) {
    throw new ServiceError(400, "The own page is not on the project domain", {
      code: "own_url_foreign_domain",
      field: "ownUrl",
    });
  }

  const all = [own, ...rivals];
  if (
    all.some((url, i) => all.slice(0, i).some((seen) => sameUrl(seen, url)))
  ) {
    throw new ServiceError(400, "The same page is listed twice", {
      code: "duplicate_url",
    });
  }
  if (rivals.length < 1 || rivals.length > 2) {
    throw new ServiceError(400, "One or two rival pages are needed", {
      code: "rivals_count",
    });
  }

  for (const [index, url] of all.entries()) {
    try {
      await check(url);
    } catch (error) {
      if (!(error instanceof UrlValidationError)) throw error;
      throw new ServiceError(400, "URL is not allowed", {
        code: "url_not_allowed",
        field: index === 0 ? "ownUrl" : `rivalUrls.${index - 1}`,
        reason: error.code,
      });
    }
  }
  return { own, rivals };
}

/** Frees the keyword's running slot when its job is gone, so a lost run never blocks new ones. */
async function releaseStaleRun(
  projectId: number,
  trackedKeywordId: number,
  now: Date,
): Promise<void> {
  const running = await comparisonRepo.findRunningByTrackedKeyword(
    projectId,
    trackedKeywordId,
  );
  if (
    running &&
    isPastEnqueueGrace(running.createdAt, now) &&
    !(await hasComparisonJob(running.id))
  ) {
    await releaseComparisons([running.id], now);
  }
  await failTimedOutComparisons(now, trackedKeywordId);
}

export async function createPageComparison(
  actor: Actor,
  projectCuid: string,
  keywordCuid: string,
  input: CreateComparisonInput,
  deps: { now?: () => Date; check?: typeof checkUrl } = {},
): Promise<PageComparisonListItemDto> {
  const now = (deps.now ?? (() => new Date()))();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    project.id,
    keywordCuid,
  );
  if (!tracked) throw new ServiceError(404, "Keyword not found");
  const unit = await serpKeywordRepo.findById(tracked.serpKeywordId);
  if (!unit) throw new ServiceError(404, "Keyword not found");

  const { own, rivals } = await validateComparisonUrls(
    project,
    input,
    deps.check,
  );

  await releaseStaleRun(project.id, tracked.id, now);

  const dayStart = startOfUtcDay(now);
  const created = await comparisonRepo.countCreatedSince(project.id, dayStart);
  if (created >= PAGE_COMPARISON_DAILY_CAP) {
    throw new ServiceError(429, "Daily limit of comparisons reached", {
      code: "daily_cap_reached",
      cap: PAGE_COMPARISON_DAILY_CAP,
      resetsAt: new Date(dayStart.getTime() + DAY_MS).toISOString(),
    });
  }
  // Orphans of other keywords (a lost Redis) must not fill the instance-wide bound.
  await failStaleComparisons(now);
  if ((await comparisonRepo.countRunning()) >= MAX_QUEUED_COMPARISONS) {
    throw new ComparisonUnavailableError("The comparison queue is full", {
      code: "queue_busy",
      retryAfterSeconds: 300,
    });
  }

  const serp = await loadLatestSerp(project.id, tracked.serpKeywordId);
  const context = serp ? buildSerpContext(serp) : null;
  const pages = [own, ...rivals].map((url, slot) => {
    const serpPage = serpPageFor(url, serp, context);
    return {
      slot: slot as 0 | 1 | 2,
      role: slot === 0 ? ("own" as const) : ("rival" as const),
      url,
      domain: comparisonHost(url),
      rank: serpPage?.rank ?? null,
      serp: serpPage,
      extractionVersion: COMPARISON_EXTRACTION_VERSION,
      scoreVersion: SCORE_VERSION,
    };
  });

  let comparison;
  try {
    comparison = await comparisonRepo.createWithPages({
      projectId: project.id,
      trackedKeywordId: tracked.id,
      keyword: tracked.keyword,
      device: unit.device as SerpKeywordDevice,
      locationCode: unit.locationCode,
      languageCode: unit.languageCode,
      serpDate: serp?.date ?? null,
      serpContext: context,
      pages,
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const running = await comparisonRepo.findRunningByTrackedKeyword(
      project.id,
      tracked.id,
    );
    throw new ServiceError(409, "A comparison for this keyword is running", {
      code: "comparison_running",
      comparisonId: running?.cuid ?? null,
    });
  }

  try {
    await enqueuePageComparison(comparison.id, project.id);
  } catch {
    await comparisonRepo.finish(comparison.id, "failed", now);
    throw new ComparisonUnavailableError("Queue unavailable", {
      code: "queue_unavailable",
    });
  }

  return toListItem(comparison, await pageRepo.listByComparison(comparison.id));
}

export type PageComparisonStartPreview = {
  ownUrl: string;
  rivalUrls: string[];
  dailyCap: { used: number; max: number; resetsAt: string };
  queueBusy: boolean;
  /** The keyword's comparison that is still running, if any; starting would be refused. */
  running: { id: string } | null;
};

/**
 * What starting a comparison would do, without doing it: the checked and
 * normalised URLs (same refusals as `createPageComparison`) and the limits at
 * this moment. Writes nothing; an orphaned running comparison is only freed by
 * the real start, so `running` may be stale here.
 */
export async function previewPageComparison(
  actor: Actor,
  projectCuid: string,
  keywordCuid: string,
  input: CreateComparisonInput,
  deps: { now?: () => Date; check?: typeof checkUrl } = {},
): Promise<PageComparisonStartPreview> {
  const now = (deps.now ?? (() => new Date()))();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    project.id,
    keywordCuid,
  );
  if (!tracked) throw new ServiceError(404, "Keyword not found");

  const { own, rivals } = await validateComparisonUrls(
    project,
    input,
    deps.check,
  );
  const dayStart = startOfUtcDay(now);
  const [used, queued, running] = await Promise.all([
    comparisonRepo.countCreatedSince(project.id, dayStart),
    comparisonRepo.countRunning(),
    comparisonRepo.findRunningByTrackedKeyword(project.id, tracked.id),
  ]);
  return {
    ownUrl: own,
    rivalUrls: rivals,
    dailyCap: {
      used,
      max: PAGE_COMPARISON_DAILY_CAP,
      resetsAt: new Date(dayStart.getTime() + DAY_MS).toISOString(),
    },
    queueBusy: queued >= MAX_QUEUED_COMPARISONS,
    running: running ? { id: running.cuid } : null,
  };
}
