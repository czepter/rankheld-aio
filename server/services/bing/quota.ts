import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import type { BingConnectionRow } from "#server/repositories/bing-connection.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import type { BingSiteRow } from "#server/repositories/bing-site.repo";
import * as bingSubmissionRepo from "#server/repositories/bing-url-submission.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type { Capability } from "~~/shared/utils/project-capabilities";

import { assertBingConfigured } from "./config";
import { BingClientError } from "./errors";
import {
  interpretDailyQuota,
  interpretMonthlyQuota,
  nextUtcMidnight,
  utcDayStart,
  type DailyQuota,
  type DailyQuotaHint,
} from "./quota-math";
import { createBingTransportForConnection } from "./token";
import type { BingQuotaRaw, BingTransport } from "./types";

export { interpretDailyQuota } from "./quota-math";

/** The two outside effects, replaceable so tests never reach Bing. */
export type BingSubmitDeps = {
  openTransport: (connection: BingConnectionRow) => Promise<BingTransport>;
  now: () => Date;
};

export const defaultBingSubmitDeps: BingSubmitDeps = {
  openTransport: createBingTransportForConnection,
  now: () => new Date(),
};

export type BingSubmitContext = {
  project: ProjectRow;
  site: BingSiteRow;
  connection: BingConnectionRow;
};

export type BingUrlQuota = {
  /** URLs still allowed today; null when Bing gave no number. */
  remaining: number | null;
  /** The daily limit when it could be told from the answers, else null. */
  limit: number | null;
  monthlyRemaining: number | null;
  /** URLs our own log shows as sent today (UTC day). */
  submittedToday: number;
  /** Next UTC midnight, ISO. */
  resetsAt: string;
  /** False when the grant is known not to allow submissions. */
  canSubmit: boolean;
};

/**
 * Owner check, then the site and a usable connection. 409 when the project has
 * no Bing site or the connection needs the user again.
 */
export async function loadSubmitContext(
  actor: Actor,
  projectCuid: string,
  capability: Capability,
): Promise<BingSubmitContext> {
  assertBingConfigured();
  const project = await requireProjectAccess(actor, projectCuid, capability);
  const found = await bingSiteRepo.findByProjectIdWithConnection(project.id);
  if (!found) throw new ServiceError(409, "bing_not_connected");
  const { site, connection } = found;
  if (!connection || connection.reauthRequiredAt) {
    throw new ServiceError(409, "bing_reauth_required");
  }
  return { project, site, connection };
}

/** What a failed Bing call means for the caller. Never copies Bing's text. */
export async function bingErrorToServiceError(
  error: unknown,
  context: Pick<BingSubmitContext, "connection">,
): Promise<ServiceError> {
  if (error instanceof ServiceError) return error;
  if (!(error instanceof BingClientError)) {
    return new ServiceError(502, "bing_unavailable");
  }
  switch (error.code) {
    case "AUTH_ERROR":
      await bingConnectionRepo.markReauthRequired(
        context.connection.id,
        new Date(),
      );
      return new ServiceError(409, "bing_reauth_required");
    case "PERMISSION_ERROR":
      return new ServiceError(403, "bing_permission_denied");
    case "RATE_LIMIT":
      return new ServiceError(
        429,
        "bing_rate_limited",
        error.retryAfterSeconds === undefined
          ? undefined
          : { retryAfterSeconds: error.retryAfterSeconds },
      );
    case "SITE_NOT_FOUND":
      return new ServiceError(409, "bing_site_not_found");
    case "BAD_REQUEST":
      return new ServiceError(422, "bing_request_rejected");
    default:
      return new ServiceError(502, "bing_unavailable");
  }
}

/** The newest submission today that recorded Bing's number before and after. */
function findHint(
  rows: Awaited<ReturnType<typeof bingSubmissionRepo.listByProject>>,
  siteId: number,
  dayStart: Date,
): DailyQuotaHint | null {
  for (const row of rows) {
    if (row.createdAt < dayStart) break;
    if (row.projectBingSiteId !== siteId || row.result !== "sent") continue;
    if (row.quotaBefore === null || row.quotaAfter === null) continue;
    return {
      before: row.quotaBefore,
      after: row.quotaAfter,
      sent: row.urlCount,
    };
  }
  return null;
}

/** What the log says about today: URLs sent and the last before/after pair. */
export async function readLogToday(
  ctx: BingSubmitContext,
  now: Date,
): Promise<{ submittedToday: number; hint: DailyQuotaHint | null }> {
  const dayStart = utcDayStart(now);
  const [submittedToday, recent] = await Promise.all([
    bingSubmissionRepo.sumSentSince(ctx.site.id, dayStart),
    bingSubmissionRepo.listByProject(ctx.project.id, { limit: 50, offset: 0 }),
  ]);
  return {
    submittedToday,
    hint: findHint(recent, ctx.site.id, dayStart),
  };
}

export function buildQuota(input: {
  raw: BingQuotaRaw;
  daily: DailyQuota;
  submittedToday: number;
  site: Pick<BingSiteRow, "canSubmit">;
  now: Date;
}): BingUrlQuota {
  return {
    remaining: input.daily.remaining,
    limit: input.daily.limit,
    monthlyRemaining: interpretMonthlyQuota(input.raw.monthlyQuota),
    submittedToday: input.submittedToday,
    resetsAt: nextUtcMidnight(input.now).toISOString(),
    canSubmit: input.site.canSubmit !== false,
  };
}

/** Bing's quota for the context, read through the log. */
export async function fetchQuota(
  ctx: BingSubmitContext,
  transport: BingTransport,
  now: Date,
): Promise<{ quota: BingUrlQuota; raw: BingQuotaRaw }> {
  let raw: BingQuotaRaw;
  try {
    raw = await transport.getUrlSubmissionQuota(ctx.site.siteUrl);
  } catch (error) {
    throw await bingErrorToServiceError(error, ctx);
  }
  const { submittedToday, hint } = await readLogToday(ctx, now);
  const daily = interpretDailyQuota({
    dailyQuota: raw.dailyQuota,
    submittedToday,
    hint,
  });
  return {
    raw,
    quota: buildQuota({ raw, daily, submittedToday, site: ctx.site, now }),
  };
}

/** Quota of the project's Bing site, as shown on the submission page. */
export async function getUrlSubmissionQuota(
  actor: Actor,
  projectCuid: string,
  deps: BingSubmitDeps = defaultBingSubmitDeps,
): Promise<BingUrlQuota> {
  const ctx = await loadSubmitContext(actor, projectCuid, "project.read");
  let transport: BingTransport;
  try {
    transport = await deps.openTransport(ctx.connection);
  } catch (error) {
    throw await bingErrorToServiceError(error, ctx);
  }
  const { quota } = await fetchQuota(ctx, transport, deps.now());
  return quota;
}
