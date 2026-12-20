import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingSubmissionRepo from "#server/repositories/bing-url-submission.repo";
import type { Actor } from "#server/services/context";
import { isSystemContext } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type { BingUrlSubmissionRow } from "#server/repositories/bing-url-submission.repo";

import { BingClientError } from "./errors";
import { BING_SUBMIT_MAX_URLS } from "./limits";
import { interpretDailyQuota } from "./quota-math";
import {
  bingErrorToServiceError,
  buildQuota,
  defaultBingSubmitDeps,
  fetchQuota,
  loadSubmitContext,
  readLogToday,
  type BingSubmitContext,
  type BingSubmitDeps,
  type BingUrlQuota,
} from "./quota";
import { planBingSubmission, type BingSkippedUrl } from "./submit-plan";
import type { BingTransport } from "./types";

type BingSubmissionSource = BingUrlSubmissionRow["source"];
type BingSubmissionResult = BingUrlSubmissionRow["result"];

/** The skipped list the log keeps; `skippedCount` is the full number. */
const MAX_STORED_SKIPPED = 200;

export type BingSubmissionPreview = {
  accepted: string[];
  skipped: BingSkippedUrl[];
  skippedCount: number;
  quota: BingUrlQuota;
};

export type BingSubmitResult = {
  sent: number;
  skipped: BingSkippedUrl[];
  skippedCount: number;
  quota: BingUrlQuota;
};

async function openTransport(
  ctx: BingSubmitContext,
  deps: BingSubmitDeps,
): Promise<BingTransport> {
  try {
    return await deps.openTransport(ctx.connection);
  } catch (error) {
    throw await bingErrorToServiceError(error, ctx);
  }
}

/**
 * What a submission would send: URLs normalized, other hosts and repeats left
 * out, cut at 500, with today's quota. Costs no quota.
 */
export async function previewBingSubmission(
  actor: Actor,
  projectCuid: string,
  input: { urls: string[] },
  deps: BingSubmitDeps = defaultBingSubmitDeps,
): Promise<BingSubmissionPreview> {
  const ctx = await loadSubmitContext(actor, projectCuid, "project.write");
  const plan = planBingSubmission(
    input.urls,
    ctx.site.siteUrl,
    BING_SUBMIT_MAX_URLS,
  );
  const transport = await openTransport(ctx, deps);
  const { quota } = await fetchQuota(ctx, transport, deps.now());
  return {
    accepted: plan.accepted,
    skipped: plan.skipped.slice(0, MAX_STORED_SKIPPED),
    skippedCount: plan.skipped.length,
    quota,
  };
}

function requestedBy(actor: Actor): string {
  return isSystemContext(actor) ? `system:${actor.reason}` : actor;
}

function resultOfError(error: unknown): BingSubmissionResult {
  if (error instanceof BingClientError) {
    return error.code === "BAD_REQUEST" || error.code === "PERMISSION_ERROR"
      ? "rejected"
      : "error";
  }
  return "error";
}

/**
 * Sends the accepted URLs to Bing in one batch. Refuses with 409
 * `bing_quota_exceeded` when there are more than today's remaining quota, and
 * writes one log row whatever happens.
 */
export async function submitBingUrls(
  actor: Actor,
  projectCuid: string,
  input: { urls: string[]; source: BingSubmissionSource },
  deps: BingSubmitDeps = defaultBingSubmitDeps,
): Promise<BingSubmitResult> {
  const ctx = await loadSubmitContext(actor, projectCuid, "project.write");
  const plan = planBingSubmission(
    input.urls,
    ctx.site.siteUrl,
    BING_SUBMIT_MAX_URLS,
  );
  const skippedStored = plan.skipped.slice(0, MAX_STORED_SKIPPED);
  const transport = await openTransport(ctx, deps);
  const now = deps.now();
  const { quota: before, raw: rawBefore } = await fetchQuota(
    ctx,
    transport,
    now,
  );

  const base = {
    projectId: ctx.project.id,
    projectBingSiteId: ctx.site.id,
    source: input.source,
    skippedCount: plan.skipped.length,
    skipped: skippedStored,
    quotaBefore: rawBefore.dailyQuota,
    requestedBy: requestedBy(actor),
  };

  if (plan.accepted.length === 0) {
    await bingSubmissionRepo.insert({
      ...base,
      urlCount: 0,
      quotaAfter: null,
      result: "rejected",
      errorCode: "no_valid_urls",
    });
    throw new ServiceError(422, "bing_no_valid_urls", {
      skippedCount: plan.skipped.length,
    });
  }

  if (before.remaining !== null && plan.accepted.length > before.remaining) {
    await bingSubmissionRepo.insert({
      ...base,
      urlCount: plan.accepted.length,
      quotaAfter: null,
      result: "quota_exceeded",
      errorCode: "bing_quota_exceeded",
    });
    throw new ServiceError(409, "bing_quota_exceeded", {
      remaining: before.remaining,
      requested: plan.accepted.length,
    });
  }

  try {
    await transport.submitUrlBatch(ctx.site.siteUrl, plan.accepted);
  } catch (error) {
    if (error instanceof BingClientError && error.code === "PERMISSION_ERROR") {
      await bingSiteRepo.setCanSubmit(ctx.site.id, false);
    }
    await bingSubmissionRepo.insert({
      ...base,
      urlCount: plan.accepted.length,
      quotaAfter: null,
      result: resultOfError(error),
      errorCode: error instanceof BingClientError ? error.code : "unknown",
    });
    throw await bingErrorToServiceError(error, ctx);
  }

  if (ctx.site.canSubmit !== true) {
    await bingSiteRepo.setCanSubmit(ctx.site.id, true);
  }

  // The answer after the batch tells a remaining-reading from a limit-reading.
  let rawAfter: number | null;
  try {
    rawAfter = (await transport.getUrlSubmissionQuota(ctx.site.siteUrl))
      .dailyQuota;
  } catch {
    rawAfter = null;
  }

  await bingSubmissionRepo.insert({
    ...base,
    urlCount: plan.accepted.length,
    quotaAfter: rawAfter,
    result: "sent",
    errorCode: null,
  });

  const { submittedToday, hint } = await readLogToday(ctx, deps.now());
  const daily = interpretDailyQuota({
    dailyQuota: rawAfter ?? rawBefore.dailyQuota,
    submittedToday,
    hint,
  });
  return {
    sent: plan.accepted.length,
    skipped: skippedStored,
    skippedCount: plan.skipped.length,
    quota: buildQuota({
      raw: { dailyQuota: rawAfter, monthlyQuota: rawBefore.monthlyQuota },
      daily,
      submittedToday,
      site: { canSubmit: true },
      now: deps.now(),
    }),
  };
}

export type BingSubmissionLogItem = {
  id: string;
  createdAt: string;
  source: BingSubmissionSource;
  urlCount: number;
  skippedCount: number;
  skipped: BingSkippedUrl[];
  quotaBefore: number | null;
  quotaAfter: number | null;
  result: BingSubmissionResult;
  errorCode: string | null;
};

/** The submission log of the project, newest first. */
export async function listBingSubmissions(
  actor: Actor,
  projectCuid: string,
  page: { limit: number; offset: number },
): Promise<{ total: number; items: BingSubmissionLogItem[] }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const [rows, total] = await Promise.all([
    bingSubmissionRepo.listByProject(project.id, page),
    bingSubmissionRepo.countByProject(project.id),
  ]);
  return {
    total,
    items: rows.map((row) => ({
      id: row.cuid,
      createdAt: row.createdAt.toISOString(),
      source: row.source,
      urlCount: row.urlCount,
      skippedCount: row.skippedCount,
      skipped: row.skipped,
      quotaBefore: row.quotaBefore,
      quotaAfter: row.quotaAfter,
      result: row.result,
      errorCode: row.errorCode,
    })),
  };
}
